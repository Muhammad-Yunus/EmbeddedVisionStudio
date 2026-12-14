import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Download, RefreshCw, Upload, Rocket } from 'lucide-react';
import { NodeCodeRange } from '../compiler/micropythonCompiler';
import { ConnectionMode } from '../types/studio';

interface CodeEditorPanelProps {
  code: string;
  isCustomCode: boolean;
  onChangeCode: (nextCode: string) => void;
  onResetToCompiled: () => void;
  onDeployMainPy: (rebootAfterDeploy: boolean) => void;
  isDeploying: boolean;
  connectionMode: ConnectionMode;
  selectedNodeId: string | null;
  nodeLineRanges: Record<string, NodeCodeRange>;
}

export const CodeEditorPanel: React.FC<CodeEditorPanelProps> = ({
  code,
  isCustomCode,
  onChangeCode,
  onResetToCompiled,
  onDeployMainPy,
  isDeploying,
  connectionMode,
  selectedNodeId,
  nodeLineRanges,
}) => {
  const [copied, setCopied] = useState(false);
  const [rebootAfterDeploy, setRebootAfterDeploy] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const canDeploy = connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl';
  const highlightedRange =
    !isCustomCode && selectedNodeId ? nodeLineRanges[selectedNodeId] ?? null : null;

  useEffect(() => {
    if (!highlightedRange || !scrollContainerRef.current) return;
    const lineHeightPx = 19.2;
    const targetTop = Math.max(0, (highlightedRange.start - 4) * lineHeightPx);
    scrollContainerRef.current.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, [highlightedRange]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadPy = () => {
    const blob = new Blob([code], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'main.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  const lines = code.split('\n');

  const isLineHighlighted = (lineNumber: number): boolean => {
    if (!highlightedRange) return false;
    const inLoop = lineNumber >= highlightedRange.start && lineNumber <= highlightedRange.end;
    const inInit =
      highlightedRange.initStart !== undefined &&
      highlightedRange.initEnd !== undefined &&
      lineNumber >= highlightedRange.initStart &&
      lineNumber <= highlightedRange.initEnd;
    return inLoop || inInit;
  };

  return (
    <div className="flex-1 h-full bg-[#1C1F26] text-[#E6EDF3] flex flex-col overflow-hidden border-l border-[#E5E1D8]">
      {/* Editor Header */}
      <div className="h-10 px-3 bg-[#242832] border-b border-[#323846] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-[12px] min-w-0">
          <span className="font-mono font-semibold text-[#F5C726]">main.py</span>
          <span className="text-[#8B949E] text-[11px] truncate">
            {isCustomCode
              ? 'Manual Override'
              : highlightedRange
                ? `1:1 Node Lines ${highlightedRange.start}–${highlightedRange.end}`
                : '1:1 Synced from Flow Graph'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isCustomCode && (
            <button
              type="button"
              onClick={onResetToCompiled}
              className="px-2 py-1 rounded bg-[#323846] hover:bg-[#3F4657] text-[11px] text-[#E6EDF3] inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Resync 1:1</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="px-2 py-1 rounded bg-[#323846] hover:bg-[#3F4657] text-[11px] text-[#E6EDF3] inline-flex items-center gap-1"
          >
            {copied ? <Check className="w-3 h-3 text-[#4ADE80]" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPy}
            className="px-2 py-1 rounded bg-[#323846] hover:bg-[#3F4657] text-[11px] text-[#E6EDF3] inline-flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            <span>.py</span>
          </button>

          <label
            title="Soft-reset STM32H743 immediately after writing main.py so board boots standalone"
            className="inline-flex items-center gap-1 px-1.5 text-[10.5px] text-[#CBD5E1] cursor-pointer select-none"
          >
            <input
              type="checkbox"
              checked={rebootAfterDeploy}
              onChange={(e) => setRebootAfterDeploy(e.target.checked)}
              className="w-3 h-3 accent-[#F5C726]"
            />
            <span>Reboot</span>
          </label>

          <button
            type="button"
            onClick={() => onDeployMainPy(rebootAfterDeploy)}
            disabled={!canDeploy || isDeploying}
            title={
              canDeploy
                ? 'Deploy main.py directly to STM32H743 onboard flash'
                : 'Connect STM32H743 via OpenMV VCP or MicroPython REPL to deploy'
            }
            className="px-2.5 py-1 rounded bg-[#F5C726] hover:bg-[#E5B81A] disabled:opacity-45 text-[#1F2328] text-[11px] font-semibold inline-flex items-center gap-1"
          >
            {isDeploying ? <Upload className="w-3 h-3 animate-pulse" /> : <Rocket className="w-3 h-3" />}
            <span>{isDeploying ? 'Deploying...' : 'Deploy main.py'}</span>
          </button>
        </div>
      </div>

      {/* Line-numbered 1:1 Code Area with Synchronized Node Line Highlight */}
      <div
        ref={scrollContainerRef}
        className="flex-1 flex overflow-auto font-mono text-[12px] leading-[1.6] relative"
      >
        <div className="py-3 px-2.5 text-right bg-[#181B21] border-r border-[#2B303B] select-none tabular-nums shrink-0">
          {lines.map((_, idx) => {
            const lineNum = idx + 1;
            const hl = isLineHighlighted(lineNum);
            return (
              <div
                key={idx}
                className={
                  hl
                    ? 'text-[#F5C726] font-bold bg-[#F5C726]/15 -mx-2.5 px-2.5 border-r-2 border-[#F5C726]'
                    : 'text-[#6E7681]'
                }
              >
                {lineNum}
              </div>
            );
          })}
        </div>

        <div className="relative flex-1 min-w-0">
          {/* Synchronized highlight backdrop behind editable textarea */}
          {highlightedRange && (
            <div className="pointer-events-none absolute inset-0 py-3" aria-hidden="true">
              {lines.map((_, idx) => {
                const hl = isLineHighlighted(idx + 1);
                return (
                  <div
                    key={idx}
                    className={`h-[19.2px] ${hl ? 'bg-[#F5C726]/10' : ''}`}
                  />
                );
              })}
            </div>
          )}

          <textarea
            value={code}
            onChange={(e) => onChangeCode(e.target.value)}
            spellCheck={false}
            rows={Math.max(lines.length + 2, 24)}
            className="relative z-10 w-full min-h-full p-3 bg-transparent text-[#E6EDF3] resize-none focus:outline-none whitespace-pre overflow-x-auto leading-[1.6]"
          />
        </div>
      </div>
    </div>
  );
};
