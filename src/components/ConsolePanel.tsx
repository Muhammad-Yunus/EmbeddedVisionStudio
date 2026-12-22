import React, { useEffect, useRef, useState } from 'react';
import {
  Terminal,
  FileText,
  AlertTriangle,
  Trash2,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { ResizeHandle } from './ResizeHandle';
import { GraphProblem, LogEntry } from '../types/studio';

interface ConsolePanelProps {
  logs: LogEntry[];
  problems: GraphProblem[];
  baudRate: number;
  onChangeBaudRate: (baud: number) => void;
  onClearLogs: () => void;
  onSendSerialCommand: (cmd: string, lineEnding: string) => void | Promise<void>;
  onSelectProblemNode: (nodeId?: string) => void;
  isConnected: boolean;
  connectionMode?: 'disconnected' | 'openmv-vcp' | 'micropython-repl' | 'uvc-camera';
  onSendInterrupt?: () => void;
  heightPx?: number;
  isCollapsed?: boolean;
  isMaximized?: boolean;
  onToggleCollapse?: () => void;
  onToggleMaximize?: () => void;
  onExpandFromTab?: () => void;
  onResizeStart?: () => void;
  onResizeDelta?: (deltaY: number) => void;
  onResizeEnd?: () => void;
}

export const ConsolePanel: React.FC<ConsolePanelProps> = ({
  logs,
  problems,
  baudRate,
  onChangeBaudRate,
  onClearLogs,
  onSendSerialCommand,
  onSelectProblemNode,
  isConnected,
  connectionMode = 'disconnected',
  onSendInterrupt,
  heightPx = 238,
  isCollapsed: controlledCollapsed,
  isMaximized = false,
  onToggleCollapse,
  onToggleMaximize,
  onExpandFromTab,
  onResizeStart,
  onResizeDelta,
  onResizeEnd,
}) => {
  const [activeTab, setActiveTab] = useState<'system' | 'serial' | 'problems'>('serial');
  const [autoScroll, setAutoScroll] = useState(true);
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const collapsed = controlledCollapsed ?? internalCollapsed;
  const [commandInput, setCommandInput] = useState('');
  const [lineEnding, setLineEnding] = useState<'CRLF' | 'LF' | 'CR' | 'NONE'>('CRLF');
  const [isSending, setIsSending] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const handleTabClick = (tab: 'system' | 'serial' | 'problems') => {
    setActiveTab(tab);
    if (collapsed) {
      if (onExpandFromTab) onExpandFromTab();
      else setInternalCollapsed(false);
    }
  };

  const handleToggleCollapseClick = () => {
    if (onToggleCollapse) onToggleCollapse();
    else setInternalCollapsed((c) => !c);
  };

  const visibleLogs = logs.filter((entry) =>
    activeTab === 'system' ? entry.channel === 'system' : entry.channel === 'serial'
  );

  useEffect(() => {
    if (autoScroll && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [visibleLogs.length, autoScroll, activeTab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim() || isSending) return;
    const endingMap = {
      CRLF: '\r\n',
      LF: '\n',
      CR: '\r',
      NONE: '',
    };
    const cmd = commandInput;
    setCommandInput('');
    setIsSending(true);
    try {
      await onSendSerialCommand(cmd, endingMap[lineEnding]);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      style={
        collapsed || isMaximized
          ? undefined
          : { height: `${Math.round(heightPx)}px` }
      }
      className={`bg-[#FAF9F5] border-t border-[#E5E1D8] flex flex-col relative ${
        isMaximized
          ? 'flex-1 min-h-0'
          : collapsed
            ? 'shrink-0 h-[40px]'
            : 'shrink-0'
      }`}
    >
      {/* Top Drag-to-Resize Sash (VS Code style) */}
      {onResizeDelta && (
        <ResizeHandle
          direction="horizontal"
          label="Resize bottom panel"
          onDragStart={onResizeStart}
          onDragDelta={onResizeDelta}
          onDragEnd={onResizeEnd}
          onDoubleClick={onToggleMaximize}
          className="absolute top-0 left-0 right-0"
        />
      )}

      {/* Top Tab & Controls Bar matching mockup */}
      <div className="h-[40px] px-3 border-b border-[#E8E4DA] flex items-center justify-between gap-3 shrink-0 select-none">
        {/* Left Tabs */}
        <div className="flex items-center gap-4 h-full">
          <button
            type="button"
            onClick={() => handleTabClick('system')}
            className={`h-full inline-flex items-center gap-1.5 text-[12.5px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'system'
                ? 'border-[#C99513] text-[#B8860B]'
                : 'border-transparent text-[#374151] hover:text-[#1F2328]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>System Log</span>
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('serial')}
            className={`h-full inline-flex items-center gap-1.5 text-[12.5px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'serial'
                ? 'border-[#C99513] text-[#B8860B]'
                : 'border-transparent text-[#374151] hover:text-[#1F2328]'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Serial Monitor</span>
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('problems')}
            className={`h-full inline-flex items-center gap-1.5 text-[12.5px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'problems'
                ? 'border-[#C99513] text-[#B8860B]'
                : 'border-transparent text-[#374151] hover:text-[#1F2328]'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 ${
                problems.some((p) => p.severity === 'error')
                  ? 'text-[#DC2626]'
                  : problems.length > 0
                    ? 'text-[#D97706]'
                    : ''
              }`}
            />
            <span>Problems [{problems.length}]</span>
          </button>
        </div>

        {/* Right Controls: Baud rate, Clear, Auto-scroll, Collapse */}
        <div className="flex items-center gap-2">
          <select
            aria-label="Serial Baud Rate"
            value={baudRate}
            onChange={(e) => onChangeBaudRate(Number(e.target.value))}
            className="h-7 px-2 rounded-md border border-[#DCD7CC] bg-white text-[11.5px] font-mono text-[#1F2328] focus:outline-none focus:border-[#C99513]"
          >
            <option value={115200}>115200 baud</option>
            <option value={230400}>230400 baud</option>
            <option value={460800}>460800 baud</option>
            <option value={921600}>921600 baud</option>
            <option value={9600}>9600 baud</option>
          </select>

          <button
            type="button"
            onClick={onClearLogs}
            className="h-7 px-2.5 rounded-md border border-[#DCD7CC] bg-white hover:bg-[#F3EFE6] text-[11.5px] font-medium text-[#374151] inline-flex items-center gap-1 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-[#6B7280]" />
            <span>Clear</span>
          </button>

          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#374151] cursor-pointer ml-1">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-[#C99513]"
            />
            <span className="whitespace-nowrap">Auto-scroll</span>
          </label>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore panel size' : 'Maximize panel size'}
              aria-label={isMaximized ? 'Restore panel size' : 'Maximize panel size'}
              className={`p-1 rounded hover:bg-[#EDE8DC] transition-colors ${
                isMaximized ? 'text-[#B8860B] bg-[#FEF6D0]' : 'text-[#5F6672]'
              }`}
            >
              {isMaximized ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleCollapseClick}
            title={collapsed ? 'Expand Console' : 'Collapse Console'}
            aria-label={collapsed ? 'Expand Console' : 'Collapse Console'}
            className="p-1 rounded hover:bg-[#EDE8DC] text-[#5F6672]"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Console Output Area */}
      {!collapsed && (
        <>
          <div
            ref={scrollContainerRef}
            className="flex-1 overflow-y-auto bg-white px-3.5 py-2 font-mono text-[11.5px] leading-[1.55] text-[#1F2328] tabular-nums"
          >
            {activeTab === 'problems' ? (
              problems.length === 0 ? (
                <div className="text-[#6B7280] py-2">
                  No execution graph or STM32H743 pinout conflicts detected.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {problems.map((prob) => {
                    const isError = prob.severity === 'error';
                    return (
                      <button
                        key={prob.id}
                        type="button"
                        onClick={() => onSelectProblemNode(prob.nodeId)}
                        className={`w-full text-left px-2.5 py-1.5 rounded border flex items-center gap-2 text-[11.5px] ${
                          isError
                            ? 'border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2]'
                            : 'border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7]'
                        }`}
                      >
                        <AlertTriangle
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isError ? 'text-[#DC2626]' : 'text-[#D97706]'
                          }`}
                        />
                        <span
                          className={`font-semibold uppercase text-[10px] ${
                            isError ? 'text-[#991B1B]' : 'text-[#92400E]'
                          }`}
                        >
                          {prob.severity}
                        </span>
                        <span className="text-[#1F2328]">{prob.message}</span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : visibleLogs.length === 0 ? (
              <div className="text-[#6B7280] py-1">
                {activeTab === 'serial'
                  ? 'Serial Monitor idle. Connect a WeAct STM32H743 via USB to receive live OpenMV stdout / MicroPython REPL output.'
                  : 'System log ready.'}
              </div>
            ) : (
              visibleLogs.map((entry) => {
                const textColorClass =
                  entry.direction === 'error'
                    ? 'text-[#DC2626]'
                    : entry.direction === 'success'
                      ? 'text-[#15803D]'
                      : entry.direction === 'info'
                        ? 'text-[#2563EB]'
                        : entry.direction === 'tx'
                          ? 'text-[#B45309]'
                          : 'text-[#1F2328]';
                return (
                  <div key={entry.id} className="whitespace-pre-wrap break-all">
                    <span className="text-[#6B7280] mr-2">[{entry.timestamp}]</span>
                    <span className={textColorClass}>
                      {entry.direction === 'tx' ? `> ${entry.text}` : entry.text}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Serial Command Bar (only visible on Serial Monitor tab) */}
          {activeTab === 'serial' && (
            <form
              onSubmit={handleSubmit}
              className="px-3 py-2 bg-[#FAF9F5] border-t border-[#E8E4DA] flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder={
                  connectionMode === 'openmv-vcp'
                    ? 'Run Python via OpenMV USBDBG (e.g. print(1+1))...'
                    : connectionMode === 'micropython-repl'
                      ? 'Send Python to MicroPython REPL...'
                      : isConnected
                        ? 'Send serial command...'
                        : 'Send serial command (connect STM32H743 USB first)...'
                }
                className="flex-1 h-8 px-3 rounded-md bg-white border border-[#DCD7CC] text-[12px] font-mono text-[#1F2328] placeholder-[#9CA3AF] focus:outline-none focus:border-[#C99513]"
              />
              {connectionMode === 'micropython-repl' && onSendInterrupt && (
                <button
                  type="button"
                  onClick={onSendInterrupt}
                  title="Send Ctrl-C to stop running main.py"
                  className="h-8 px-2.5 rounded-md border border-[#DCD7CC] bg-white hover:bg-[#FEF2F2] hover:border-[#FCA5A5] text-[#374151] hover:text-[#B91C1C] text-[11.5px] font-mono font-semibold transition-colors whitespace-nowrap"
                >
                  Ctrl-C
                </button>
              )}
              <button
                type="submit"
                disabled={isSending}
                className="h-8 px-4 rounded-md bg-[#C99513] hover:bg-[#B3830E] disabled:opacity-60 disabled:cursor-wait text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
              >
                {isSending ? 'Sending...' : 'Send'}
              </button>
              <select
                aria-label="Line Ending"
                value={lineEnding}
                onChange={(e) => setLineEnding(e.target.value as 'CRLF' | 'LF' | 'CR' | 'NONE')}
                className="h-8 px-2.5 rounded-md bg-white border border-[#DCD7CC] text-[12px] text-[#374151] focus:outline-none focus:border-[#C99513]"
              >
                <option value="CRLF">NL &amp; CR</option>
                <option value="LF">NL</option>
                <option value="CR">CR</option>
                <option value="NONE">None</option>
              </select>
            </form>
          )}
        </>
      )}
    </section>
  );
};
