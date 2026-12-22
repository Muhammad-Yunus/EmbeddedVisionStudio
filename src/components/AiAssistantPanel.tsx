import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  X,
  Trash2,
  Workflow,
  Cpu,
  Terminal,
  Rocket,
  Play,
  Square,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sliders,
  Eye,
  Zap,
  MessageSquarePlus,
  Undo2,
  Redo2,
} from 'lucide-react';
import {
  AiActionExecutionRecord,
  AiChatApiResponse,
  AiChatMessage,
  AiStudioAction,
  StudioLiveContext,
} from '../ai/studioKnowledge';
import { ResizeHandle } from './ResizeHandle';

interface AiAssistantPanelProps {
  studioContext: StudioLiveContext;
  onExecuteAction: (action: AiStudioAction) => Promise<{ ok: boolean; message: string }>;
  onClose: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  undoCount?: number;
  redoCount?: number;
  lastUndoLabel?: string;
  lastRedoLabel?: string;
  onUndo?: () => void;
  onRedo?: () => void;
  widthPx?: number;
  onResizeStart?: () => void;
  onResizeDelta?: (deltaX: number) => void;
  onResizeEnd?: () => void;
  onToggleWideWidth?: () => void;
}

const QUICK_STARTER_PROMPTS = [
  {
    label: 'FOMO + Tracker + Counting Line',
    prompt:
      'Desain pipeline OpenMV 4.4.1 lengkap untuk Object Detection (FOMO) + Multi-Object Tracker + Counting Line + ST7735 Display + USB VCP Telemetry + PWM Buzzer saat objek melintasi garis.',
  },
  {
    label: 'Face Detection + LBP Recognition',
    prompt:
      'Buatkan flow pipeline Face Detection (Haar) -> Face Recognition (LBP) -> OSD Annotator -> ST7735 Display & USB VCP untuk WeAct STM32H743 (pastikan pixformat optimal).',
  },
  {
    label: 'Audit Graph & Pin STM32H743',
    prompt:
      'Audit flow graph, wiring antar port, dan konflik pin STM32H743VIT6 saat ini. Jelaskan bottleneck performa dan usulkan perbaikan langsung jika ada.',
  },
  {
    label: 'Cek Serial & Siapkan Flash',
    prompt:
      'Periksa log serial monitor terakhir, siapkan perintah REPL untuk cek free RAM (gc.mem_free) & sensor ID, serta aksi deploy main.py ke flash STM32H743.',
  },
];

function formatTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

function isNonDestructiveGraphAction(action: AiStudioAction): boolean {
  return (
    action.type === 'replace_flow_graph' ||
    action.type === 'add_nodes_and_edges' ||
    action.type === 'update_node_params' ||
    action.type === 'remove_nodes' ||
    action.type === 'update_pin_config' ||
    action.type === 'read_serial_snapshot' ||
    action.type === 'undo' ||
    action.type === 'redo'
  );
}

function requiresHardwareConnection(action: AiStudioAction): boolean {
  return (
    action.type === 'send_serial' ||
    action.type === 'flash_deploy_main_py' ||
    action.type === 'run_script' ||
    action.type === 'stop_script' ||
    action.type === 'reset_board' ||
    action.type === 'hardware_peripheral_io'
  );
}

/**
 * Safe React JSX renderer for assistant technical text (supports fenced code blocks,
 * inline `code`, bold **text**, and bullet lists without any raw HTML injection).
 */
function renderSafeFormattedText(text: string): React.ReactNode {
  const segments = text.split(/(```[\s\S]*?```)/g);
  return segments.map((seg, segIdx) => {
    if (seg.startsWith('```') && seg.endsWith('```')) {
      const inner = seg.slice(3, -3);
      const firstNewline = inner.indexOf('\n');
      const lang = firstNewline > 0 ? inner.slice(0, firstNewline).trim() : '';
      const code = firstNewline > 0 ? inner.slice(firstNewline + 1) : inner;
      return (
        <div
          key={segIdx}
          className="my-2 rounded-lg border border-[#DCD6C8] bg-[#1E1F23] text-[#F4F2EB] overflow-hidden"
        >
          {lang && (
            <div className="px-2.5 py-1 bg-[#2A2B30] text-[10px] font-mono text-[#F3CC38] uppercase tracking-wider border-b border-[#34363C]">
              {lang}
            </div>
          )}
          <pre className="p-2.5 text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre">
            {code.trimEnd()}
          </pre>
        </div>
      );
    }

    const lines = seg.split('\n');
    return (
      <div key={segIdx} className="space-y-1">
        {lines.map((line, lineIdx) => {
          if (!line.trim()) return <div key={lineIdx} className="h-1" />;
          const isBullet = /^[-*•]\s+/.test(line.trim());
          const content = isBullet ? line.trim().replace(/^[-*•]\s+/, '') : line;

          // Tokenize inline `code` and **bold** safely
          const tokens = content.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
          const renderedTokens = tokens.map((tok, tokIdx) => {
            if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
              return (
                <code
                  key={tokIdx}
                  className="px-1 py-0.5 rounded bg-[#F5F1E3] border border-[#E5DEC9] font-mono text-[10.5px] text-[#1F2328]"
                >
                  {tok.slice(1, -1)}
                </code>
              );
            }
            if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
              return (
                <strong key={tokIdx} className="font-semibold text-[#181A1E]">
                  {tok.slice(2, -2)}
                </strong>
              );
            }
            return <React.Fragment key={tokIdx}>{tok}</React.Fragment>;
          });

          if (isBullet) {
            return (
              <div key={lineIdx} className="flex items-start gap-1.5 pl-1">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#C99616] shrink-0" />
                <div className="flex-1 min-w-0">{renderedTokens}</div>
              </div>
            );
          }

          return (
            <p key={lineIdx} className="leading-relaxed">
              {renderedTokens}
            </p>
          );
        })}
      </div>
    );
  });
}

function getActionMeta(action: AiStudioAction): {
  icon: React.ReactNode;
  badge: string;
  badgeStyle: string;
  buttonLabel: string;
  details: string;
} {
  switch (action.type) {
    case 'replace_flow_graph': {
      const types = action.nodes.map((n) => n.nodeType).join(' → ');
      return {
        icon: <Workflow className="w-3.5 h-3.5 text-[#9A6F00]" />,
        badge: 'DESIGN FLOW',
        badgeStyle: 'bg-[#FEF6D0] text-[#7A5900] border-[#E7C95B]',
        buttonLabel: 'Apply Pipeline',
        details: `${action.nodes.length} nodes · ${action.edges.length} links (${types})`,
      };
    }
    case 'add_nodes_and_edges':
      return {
        icon: <Workflow className="w-3.5 h-3.5 text-[#0369A1]" />,
        badge: 'ADD BLOCKS',
        badgeStyle: 'bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]',
        buttonLabel: 'Add to Canvas',
        details: `+${action.nodes.length} nodes · +${action.edges.length} links`,
      };
    case 'update_node_params':
      return {
        icon: <Sliders className="w-3.5 h-3.5 text-[#6D28D9]" />,
        badge: 'NODE PARAMS',
        badgeStyle: 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]',
        buttonLabel: 'Update Node',
        details: `${action.nodeId}: ${Object.entries(action.params)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(', ')}`,
      };
    case 'remove_nodes':
      return {
        icon: <Trash2 className="w-3.5 h-3.5 text-[#B91C1C]" />,
        badge: 'REMOVE',
        badgeStyle: 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]',
        buttonLabel: 'Remove Nodes',
        details: `Delete: ${action.nodeIds.join(', ')}`,
      };
    case 'update_pin_config':
      return {
        icon: <Cpu className="w-3.5 h-3.5 text-[#15803D]" />,
        badge: 'STM32 PINOUT',
        badgeStyle: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
        buttonLabel: 'Set Pin',
        details: `${action.pinId} → ${action.activeFunction} (${action.category})`,
      };
    case 'send_serial':
      return {
        icon: <Terminal className="w-3.5 h-3.5 text-[#1F2328]" />,
        badge: 'SERIAL TX',
        badgeStyle: 'bg-[#F3F4F6] text-[#1F2937] border-[#D1D5DB]',
        buttonLabel: 'Send Serial',
        details: action.command,
      };
    case 'read_serial_snapshot':
      return {
        icon: <Eye className="w-3.5 h-3.5 text-[#0369A1]" />,
        badge: 'SERIAL RX',
        badgeStyle: 'bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]',
        buttonLabel: 'Read Serial',
        details: `Capture latest ${action.maxLines ?? 30} lines from Serial Monitor`,
      };
    case 'flash_deploy_main_py':
      return {
        icon: <Rocket className="w-3.5 h-3.5 text-[#9A6F00]" />,
        badge: 'FLASH DEPLOY',
        badgeStyle: 'bg-[#FEF6D0] text-[#7A5900] border-[#E7C95B]',
        buttonLabel: action.rebootAfterDeploy ? 'Flash & Reboot' : 'Flash & Run',
        details: action.rebootAfterDeploy
          ? 'Write compiled main.py to STM32H743 flash and reboot standalone'
          : 'Write compiled main.py to STM32H743 flash and start live execution',
      };
    case 'run_script':
      return {
        icon: <Play className="w-3.5 h-3.5 text-[#15803D]" />,
        badge: 'RUN SCRIPT',
        badgeStyle: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
        buttonLabel: 'Run on Board',
        details: 'Execute compiled MicroPython script via USBDBG / REPL',
      };
    case 'stop_script':
      return {
        icon: <Square className="w-3.5 h-3.5 text-[#B91C1C]" />,
        badge: 'STOP SCRIPT',
        badgeStyle: 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]',
        buttonLabel: 'Stop Script',
        details: 'Interrupt active script execution on STM32H743',
      };
    case 'reset_board':
      return {
        icon: <RotateCcw className="w-3.5 h-3.5 text-[#B45309]" />,
        badge: 'SOFT RESET',
        badgeStyle: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]',
        buttonLabel: 'Soft Reset',
        details: 'Issue USBDBG_SYS_RESET / Ctrl-D to WeAct STM32H743',
      };
    case 'undo': {
      const steps = action.steps ?? 1;
      return {
        icon: <Undo2 className="w-3.5 h-3.5 text-[#9A6F00]" />,
        badge: 'UNDO',
        badgeStyle: 'bg-[#FEF6D0] text-[#7A5900] border-[#E7C95B]',
        buttonLabel: steps > 1 ? `Undo ${steps}×` : 'Undo',
        details: `Revert ${steps} step${steps > 1 ? 's' : ''} of graph/pin/code history`,
      };
    }
    case 'redo': {
      const steps = action.steps ?? 1;
      return {
        icon: <Redo2 className="w-3.5 h-3.5 text-[#0369A1]" />,
        badge: 'REDO',
        badgeStyle: 'bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]',
        buttonLabel: steps > 1 ? `Redo ${steps}×` : 'Redo',
        details: `Re-apply ${steps} undone step${steps > 1 ? 's' : ''}`,
      };
    }
    case 'hardware_peripheral_io': {
      const desc =
        action.operation === 'read_gpio'
          ? `Read GPIO ${action.pin ?? 'PC13'}`
          : action.operation === 'write_gpio'
            ? `Write GPIO ${action.pin ?? 'PE3'} = ${action.value ?? 1}`
            : action.operation === 'read_adc'
              ? `Read 16-bit ADC ${action.pin ?? 'PA0'}`
              : action.operation === 'write_pwm'
                ? `PWM ${action.pin ?? 'PB13'} TIM${action.timer ?? 1}CH${action.channel ?? 1} @ ${action.freqHz ?? 2400}Hz ${action.dutyPct ?? 50}%`
                : action.operation === 'scan_i2c'
                  ? `Scan I2C Bus ${action.bus ?? 1}`
                  : `List MicroSD ${action.path ?? '/sd'}`;
      return {
        icon: <Zap className="w-3.5 h-3.5 text-[#B45309]" />,
        badge: 'HW I/O',
        badgeStyle: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]',
        buttonLabel: 'Execute I/O',
        details: desc,
      };
    }
  }
}

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  studioContext,
  onExecuteAction,
  onClose,
  canUndo = false,
  canRedo = false,
  undoCount = 0,
  redoCount = 0,
  lastUndoLabel,
  lastRedoLabel,
  onUndo,
  onRedo,
  widthPx = 380,
  onResizeStart,
  onResizeDelta,
  onResizeEnd,
  onToggleWideWidth,
}) => {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [autoApplyGraph, setAutoApplyGraph] = useState(true);
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<{
    checked: boolean;
    configured: boolean;
    model: string;
    blockCount: number;
  }>({ checked: false, configured: true, model: 'gemini-4-hydrogen', blockCount: 56 });

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/ai/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setBackendStatus({
          checked: true,
          configured: Boolean(data.configured),
          model: String(data.model ?? 'gemini-4-hydrogen'),
          blockCount: Number(data.blockCount ?? 56),
        });
      })
      .catch(() => {
        if (active) {
          setBackendStatus((prev) => ({ ...prev, checked: true }));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const isHardwareConnected =
    studioContext.connectionMode === 'openmv-vcp' ||
    studioContext.connectionMode === 'micropython-repl';

  const serialLineCount = studioContext.recentLogs.filter((l) => l.channel === 'serial').length;

  const runActionAt = async (msgId: string, actionIndex: number, action: AiStudioAction) => {
    const key = `${msgId}:${actionIndex}`;
    setExecutingKey(key);
    try {
      const res = await onExecuteAction(action);
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.actions) return m;
          const nextActions = m.actions.map((rec, idx) =>
            idx === actionIndex
              ? {
                  ...rec,
                  status: res.ok ? ('executed' as const) : ('error' as const),
                  resultMessage: res.message,
                }
              : rec
          );
          return { ...m, actions: nextActions };
        })
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.actions) return m;
          const nextActions = m.actions.map((rec, idx) =>
            idx === actionIndex ? { ...rec, status: 'error' as const, resultMessage: errMsg } : rec
          );
          return { ...m, actions: nextActions };
        })
      );
    } finally {
      setExecutingKey(null);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isLoading) return;

    const userMsg: AiChatMessage = {
      id: `user_${Date.now().toString(36)}`,
      role: 'user',
      text,
      timestamp: formatTime(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) setInput('');
    setIsLoading(true);

    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({
            role: m.role,
            text:
              m.role === 'assistant' && m.actions && m.actions.length > 0
                ? `${m.text}\n[Executed/Proposed Actions: ${m.actions
                    .map((a) => `${a.action.type}(${a.status}${a.resultMessage ? ': ' + a.resultMessage : ''})`)
                    .join('; ')}]`
                : m.text,
          })),
          studioContext,
        }),
      });

      const payload = (await resp.json()) as Partial<AiChatApiResponse> & { error?: string };
      if (!resp.ok) {
        throw new Error(payload.error || `HTTP ${resp.status}`);
      }

      const rawActions = Array.isArray(payload.actions) ? payload.actions : [];
      const actionRecords: AiActionExecutionRecord[] = rawActions.map((action) => ({
        action,
        status: 'pending',
      }));

      const assistantMsgId = `ai_${Date.now().toString(36)}`;

      // Auto-execute ONLY non-destructive graph/read actions when toggle is ON
      if (autoApplyGraph && actionRecords.length > 0) {
        for (let i = 0; i < actionRecords.length; i++) {
          const act = actionRecords[i].action;
          if (isNonDestructiveGraphAction(act)) {
            const execRes = await onExecuteAction(act);
            actionRecords[i] = {
              action: act,
              status: execRes.ok ? 'executed' : 'error',
              resultMessage: execRes.message,
            };
          }
        }
      }

      const assistantMsg: AiChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        text: payload.reply ?? 'Respons kosong dari AI Assistant.',
        timestamp: formatTime(),
        actions: actionRecords,
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now().toString(36)}`,
          role: 'assistant',
          text: '',
          error: errMsg,
          timestamp: formatTime(),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <aside
      style={{ width: `${Math.round(widthPx)}px` }}
      className="relative shrink-0 h-full bg-[#FBF9F1] border-l border-[#E6E0D2] flex flex-col overflow-hidden"
    >
      {onResizeDelta && (
        <ResizeHandle
          direction="vertical"
          label="Resize AI assistant panel"
          onDragStart={onResizeStart}
          onDragDelta={onResizeDelta}
          onDragEnd={onResizeEnd}
          onDoubleClick={onToggleWideWidth}
          className="absolute top-0 bottom-0 left-0"
        />
      )}
      {/* Header Bar */}
      <div className="h-[40px] px-3 bg-[#F6F1DF] border-b border-[#E6E0D2] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-[#2B2B2E] flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[#F3CC38]" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[12.5px] font-semibold text-[#1F2328] truncate">
              AI Pipeline Assistant
            </div>
            <div className="text-[10px] text-[#6B6656] truncate">
              OpenMV v4.4.1 · STM32H743
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setAutoApplyGraph((v) => !v)}
            title="Otomatis terapkan desain flow graph ke canvas (aksi flash/serial/GPIO tetap butuh konfirmasi manual)"
            className={`px-2 py-1 rounded text-[10px] font-semibold border transition-colors ${
              autoApplyGraph
                ? 'bg-[#FEF6D0] border-[#D9B643] text-[#5C4400]'
                : 'bg-white border-[#DDD6C5] text-[#6B7280]'
            }`}
          >
            Auto-Apply {autoApplyGraph ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => setMessages([])}
            disabled={messages.length === 0}
            title="Clear Conversation"
            className="p-1.5 rounded hover:bg-[#ECE5D0] disabled:opacity-35 text-[#4B473C] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close AI Assistant Panel"
            className="p-1.5 rounded hover:bg-[#ECE5D0] text-[#4B473C] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Knowledge Graph & Hardware Context Strip */}
      <div className="px-3 py-2 bg-[#F8F4E6] border-b border-[#E6E0D2] flex flex-wrap items-center gap-1.5 text-[10px] font-medium shrink-0">
        <span className="px-2 py-0.5 rounded bg-white border border-[#E2DAC7] text-[#37332A] font-mono">
          KG: {backendStatus.blockCount} Blocks
        </span>
        <span
          className={`px-2 py-0.5 rounded border font-mono inline-flex items-center gap-1 ${
            studioContext.isGraphValid
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              studioContext.isGraphValid ? 'bg-[#10B981]' : 'bg-[#EF4444]'
            }`}
          />
          {studioContext.nodes.length}N · {studioContext.edges.length}E
        </span>
        <span
          className={`px-2 py-0.5 rounded border font-mono inline-flex items-center gap-1 ${
            isHardwareConnected
              ? 'bg-[#FEF6D0] border-[#E4C24D] text-[#5C4400]'
              : 'bg-white border-[#E2DAC7] text-[#6B7280]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isHardwareConnected ? 'bg-[#16A34A]' : 'bg-[#9CA3AF]'
            }`}
          />
          {isHardwareConnected ? studioContext.deviceInfo.portLabel : 'STM32H7 Standby'}
        </span>
        <span className="px-2 py-0.5 rounded bg-white border border-[#E2DAC7] text-[#4B5563] font-mono">
          Serial: {serialLineCount}L
        </span>
        {(onUndo || onRedo) && (
          <div className="ml-auto inline-flex items-center rounded border border-[#E2DAC7] bg-white overflow-hidden">
            <button
              type="button"
              disabled={!canUndo || !onUndo}
              onClick={() => onUndo?.()}
              title={canUndo ? `Undo (${undoCount}) — ${lastUndoLabel ?? 'Last change'} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
              className="px-1.5 py-0.5 inline-flex items-center gap-1 text-[#37332A] hover:bg-[#FEF6D0] disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
            >
              <Undo2 className="w-3 h-3" />
              <span>{undoCount > 0 ? undoCount : ''}</span>
            </button>
            <span className="w-px h-3 bg-[#E2DAC7]" />
            <button
              type="button"
              disabled={!canRedo || !onRedo}
              onClick={() => onRedo?.()}
              title={canRedo ? `Redo (${redoCount}) — ${lastRedoLabel ?? 'Next change'} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
              className="px-1.5 py-0.5 inline-flex items-center gap-1 text-[#37332A] hover:bg-[#FEF6D0] disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
            >
              <Redo2 className="w-3 h-3" />
              <span>{redoCount > 0 ? redoCount : ''}</span>
            </button>
          </div>
        )}
      </div>

      {/* Warning Banner if Server API Key is Not Yet Configured */}
      {backendStatus.checked && !backendStatus.configured && (
        <div className="mx-3 mt-2.5 p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#991B1B] flex items-start gap-2 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">GEMINI_API_KEY belum aktif di server</div>
            <div className="text-[10.5px] opacity-90">
              Tambahkan <code className="font-mono">GEMINI_API_KEY</code> pada Settings &gt; Secrets agar AI Assistant dapat merespons.
            </div>
          </div>
        </div>
      )}

      {/* Scrollable Chat History */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-white border border-[#E6E0D2] space-y-2 shadow-2xs">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[#1F2328]">
                <Workflow className="w-4 h-4 text-[#C99616]" />
                <span>OpenMV v4.4.1 Vision &amp; Hardware Copilot</span>
              </div>
              <p className="text-[11.5px] text-[#4B5563] leading-relaxed">
                Terhubung langsung ke <strong>56 blok OpenMV v4.4.1</strong>, aturan interkoneksi port DAG, pinout{' '}
                <strong>WeAct STM32H743VIT6</strong>, compiler 1:1 MicroPython, flash <code className="font-mono">main.py</code>, serta Serial Monitor &amp; peripheral I/O.
              </p>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10.5px] text-[#374151]">
                <div className="px-2 py-1 rounded bg-[#FBF9F1] border border-[#EAE4D4]">
                  • Desain &amp; wire flow canvas
                </div>
                <div className="px-2 py-1 rounded bg-[#FBF9F1] border border-[#EAE4D4]">
                  • Audit konflik pin DCMI/SPI
                </div>
                <div className="px-2 py-1 rounded bg-[#FBF9F1] border border-[#EAE4D4]">
                  • Flash deploy &amp; run script
                </div>
                <div className="px-2 py-1 rounded bg-[#FBF9F1] border border-[#EAE4D4]">
                  • Kirim/baca Serial &amp; GPIO
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B6656] px-0.5">
                Quick Engineering Prompts
              </div>
              {QUICK_STARTER_PROMPTS.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => void handleSend(item.prompt)}
                  className="w-full text-left p-2.5 rounded-lg bg-white hover:bg-[#FEF6D0]/70 border border-[#E6E0D2] hover:border-[#D9B643] transition-colors group"
                >
                  <div className="text-[11.5px] font-semibold text-[#1F2328] flex items-center justify-between">
                    <span>{item.label}</span>
                    <Send className="w-3 h-3 text-[#9CA3AF] group-hover:text-[#7A5900]" />
                  </div>
                  <div className="text-[10.5px] text-[#5F6672] line-clamp-2 mt-0.5 leading-snug">
                    {item.prompt}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex flex-col items-end">
                  <div className="max-w-[88%] rounded-xl rounded-tr-xs bg-[#2B2B2E] text-[#FBF9F1] px-3 py-2 text-[12px] leading-relaxed shadow-xs">
                    {msg.text}
                  </div>
                  <span className="text-[9.5px] font-mono text-[#8A8475] mt-1 pr-1">
                    {msg.timestamp}
                  </span>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex flex-col items-start space-y-2">
                <div className="w-full rounded-xl rounded-tl-xs bg-white border border-[#E6E0D2] px-3 py-2.5 text-[11.8px] text-[#24292F] shadow-2xs">
                  {msg.error ? (
                    <div className="flex items-start gap-2 text-[#B91C1C]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="text-[11.5px] leading-relaxed">{msg.error}</div>
                    </div>
                  ) : (
                    renderSafeFormattedText(msg.text)
                  )}
                </div>

                {/* Executable Action Cards */}
                {msg.actions && msg.actions.length > 0 && (
                  <div className="w-full space-y-1.5">
                    {msg.actions.map((rec, idx) => {
                      const meta = getActionMeta(rec.action);
                      const key = `${msg.id}:${idx}`;
                      const isBusy = executingKey === key;
                      const needsUsb = requiresHardwareConnection(rec.action);
                      const usbUnavailable = needsUsb && !isHardwareConnected;

                      return (
                        <div
                          key={key}
                          className="rounded-lg bg-[#FDFCF7] border border-[#E2DAC7] p-2.5 space-y-2 shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <div className="mt-0.5 shrink-0">{meta.icon}</div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border ${meta.badgeStyle}`}
                                  >
                                    {meta.badge}
                                  </span>
                                  <span className="text-[11.5px] font-semibold text-[#1F2328] truncate">
                                    {rec.action.title}
                                  </span>
                                </div>
                                <div className="text-[10.5px] font-mono text-[#5F6672] mt-1 break-all">
                                  {meta.details}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={isBusy || usbUnavailable}
                              onClick={() => void runActionAt(msg.id, idx, rec.action)}
                              title={
                                usbUnavailable
                                  ? 'Hubungkan WeAct STM32H743 via USB VCP / REPL terlebih dahulu'
                                  : meta.buttonLabel
                              }
                              className={`shrink-0 px-2.5 py-1 rounded-md text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                rec.status === 'executed'
                                  ? 'bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] hover:bg-[#D1FAE5]'
                                  : usbUnavailable
                                    ? 'bg-[#F3F4F6] border border-[#E5E7EB] text-[#9CA3AF] cursor-not-allowed'
                                    : 'bg-[#2B2B2E] hover:bg-[#19191B] text-white'
                              }`}
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : rec.status === 'executed' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : null}
                              <span>{rec.status === 'executed' ? 'Re-run' : meta.buttonLabel}</span>
                            </button>
                          </div>

                          {usbUnavailable && rec.status === 'pending' && (
                            <div className="text-[10px] text-[#92400E] bg-[#FEF3C7]/70 border border-[#FDE68A] rounded px-2 py-1">
                              Board belum terhubung. Klik <strong>Connect → OpenMV USB VCP / REPL</strong> di header untuk mengeksekusi langsung ke STM32H743.
                            </div>
                          )}

                          {rec.resultMessage && (
                            <div
                              className={`text-[10.5px] font-mono rounded px-2 py-1.5 border flex items-start justify-between gap-2 ${
                                rec.status === 'executed'
                                  ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#065F46]'
                                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                              }`}
                            >
                              <span className="whitespace-pre-wrap break-words flex-1">
                                {rec.resultMessage}
                              </span>
                              {rec.status === 'executed' &&
                                canUndo &&
                                onUndo &&
                                (rec.action.type === 'replace_flow_graph' ||
                                  rec.action.type === 'add_nodes_and_edges' ||
                                  rec.action.type === 'update_node_params' ||
                                  rec.action.type === 'remove_nodes' ||
                                  rec.action.type === 'update_pin_config') && (
                                  <button
                                    type="button"
                                    onClick={() => onUndo()}
                                    title={`Undo last change (${lastUndoLabel ?? 'Ctrl+Z'})`}
                                    className="shrink-0 px-1.5 py-0.5 rounded bg-white border border-[#A7F3D0] text-[#065F46] hover:bg-[#FEF6D0] hover:border-[#D9B643] hover:text-[#5C4400] text-[9.5px] font-sans font-semibold inline-flex items-center gap-1"
                                  >
                                    <Undo2 className="w-3 h-3" />
                                    <span>Undo</span>
                                  </button>
                                )}
                              {rec.status === 'executed' &&
                                (rec.action.type === 'read_serial_snapshot' ||
                                  rec.action.type === 'hardware_peripheral_io' ||
                                  rec.action.type === 'send_serial') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleSend(
                                        `Analisis hasil eksekusi ${rec.action.type} berikut:\n${rec.resultMessage}`
                                      )
                                    }
                                    title="Kirim output ini kembali ke AI untuk dianalisis"
                                    className="shrink-0 px-1.5 py-0.5 rounded bg-white border border-[#A7F3D0] text-[#065F46] hover:bg-[#D1FAE5] text-[9.5px] font-sans font-semibold inline-flex items-center gap-1"
                                  >
                                    <MessageSquarePlus className="w-3 h-3" />
                                    <span>Analyze</span>
                                  </button>
                                )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <span className="text-[9.5px] font-mono text-[#8A8475] pl-1">{msg.timestamp}</span>
              </div>
            );
          })
        )}

        {isLoading && (
          <div className="rounded-xl bg-white border border-[#E6E0D2] px-3 py-2.5 inline-flex items-center gap-2 text-[11.5px] text-[#4B5563]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C99616]" />
            <span>Menganalisis knowledge graph OpenMV &amp; STM32H743...</span>
          </div>
        )}
      </div>

      {/* Hardware Quick-Action Strip + Input Composer */}
      <div className="p-2.5 bg-[#F6F1DF] border-t border-[#E6E0D2] space-y-2 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            disabled={isLoading}
            onClick={() =>
              void handleSend(
                'Baca dan analisis log Serial Monitor / REPL terbaru dari board STM32H743, deteksi error jika ada, dan beri saran perbaikan.'
              )
            }
            className="px-2 py-1 rounded-md bg-white hover:bg-[#FEF6D0] border border-[#DDD6C5] text-[10px] font-medium text-[#24292F] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3 h-3 text-[#0369A1]" />
            <span>Read Serial</span>
          </button>

          <button
            type="button"
            disabled={isLoading || !isHardwareConnected}
            title={
              isHardwareConnected
                ? 'Flash compiled main.py ke STM32H743'
                : 'Hubungkan STM32H743 via USB terlebih dahulu'
            }
            onClick={() =>
              void onExecuteAction({
                type: 'flash_deploy_main_py',
                title: 'Deploy main.py to STM32H743 Flash',
                rebootAfterDeploy: false,
              })
            }
            className="px-2 py-1 rounded-md bg-white hover:bg-[#FEF6D0] disabled:opacity-45 border border-[#DDD6C5] text-[10px] font-medium text-[#24292F] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Rocket className="w-3 h-3 text-[#C99616]" />
            <span>Flash main.py</span>
          </button>

          <button
            type="button"
            disabled={isLoading || !isHardwareConnected}
            title={isHardwareConnected ? 'Scan I2C1 (PB8/PB9)' : 'Hubungkan STM32H743 via USB terlebih dahulu'}
            onClick={() =>
              void onExecuteAction({
                type: 'hardware_peripheral_io',
                title: 'Scan I2C1 Bus',
                operation: 'scan_i2c',
                bus: 1,
              })
            }
            className="px-2 py-1 rounded-md bg-white hover:bg-[#FEF6D0] disabled:opacity-45 border border-[#DDD6C5] text-[10px] font-medium text-[#24292F] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Cpu className="w-3 h-3 text-[#15803D]" />
            <span>Scan I2C1</span>
          </button>

          <button
            type="button"
            disabled={isLoading || !isHardwareConnected}
            title={isHardwareConnected ? 'List file di /sd MicroSD' : 'Hubungkan STM32H743 via USB terlebih dahulu'}
            onClick={() =>
              void onExecuteAction({
                type: 'hardware_peripheral_io',
                title: 'List /sd MicroSD',
                operation: 'list_sd',
                path: '/sd',
              })
            }
            className="px-2 py-1 rounded-md bg-white hover:bg-[#FEF6D0] disabled:opacity-45 border border-[#DDD6C5] text-[10px] font-medium text-[#24292F] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Zap className="w-3 h-3 text-[#B45309]" />
            <span>List /sd</span>
          </button>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder="Minta desain flow OpenMV, audit pin STM32H7, kirim serial, atau flash main.py..."
            className="flex-1 resize-none rounded-lg bg-white border border-[#DCD4C0] focus:border-[#C99616] focus:outline-none px-2.5 py-2 text-[12px] text-[#1F2328] placeholder:text-[#8A8475]"
          />
          <button
            type="button"
            disabled={isLoading || !input.trim()}
            onClick={() => void handleSend()}
            className="h-[52px] px-3 rounded-lg bg-[#2B2B2E] hover:bg-[#19191B] disabled:opacity-45 text-[#F3CC38] flex items-center justify-center transition-colors shrink-0"
            title="Send Message (Enter)"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
