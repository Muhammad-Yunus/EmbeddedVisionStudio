import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  RefreshCw,
  Rocket,
  Upload,
} from 'lucide-react';
import { NodeCodeRange } from '../compiler/micropythonCompiler';
import {
  ManualCodeValidationResult,
  MappedBlockParamEdit,
} from '../compiler/codeToBlockValidator';
import { ConnectionMode } from '../types/studio';
import {
  TOKEN_CLASS_MAP,
  tokenizeMicroPythonLine,
} from '../utils/micropythonSyntax';

interface CodeEditorPanelProps {
  code: string;
  isCustomCode: boolean;
  onChangeCode: (nextCode: string) => void;
  onResetToCompiled: () => void;
  onApplyMappedCodeEdits: (edits: MappedBlockParamEdit[]) => void;
  onDeployMainPy: (rebootAfterDeploy: boolean) => void;
  isDeploying: boolean;
  connectionMode: ConnectionMode;
  selectedNodeId: string | null;
  nodeLineRanges: Record<string, NodeCodeRange>;
  codeValidation: ManualCodeValidationResult;
}

export const CodeEditorPanel: React.FC<CodeEditorPanelProps> = ({
  code,
  isCustomCode,
  onChangeCode,
  onResetToCompiled,
  onApplyMappedCodeEdits,
  onDeployMainPy,
  isDeploying,
  connectionMode,
  selectedNodeId,
  nodeLineRanges,
  codeValidation,
}) => {
  const [copied, setCopied] = useState(false);
  const [rebootAfterDeploy, setRebootAfterDeploy] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const canDeploy =
    (connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl') &&
    !codeValidation.hasUnmappedErrors;

  const highlightedRange =
    !isCustomCode && selectedNodeId ? nodeLineRanges[selectedNodeId] ?? null : null;

  const errorLineSet = useMemo(
    () => new Set<number>(codeValidation.errorLineNumbers),
    [codeValidation.errorLineNumbers]
  );

  const mappedLineSet = useMemo(
    () => new Set<number>(codeValidation.mappableEdits.map((e) => e.lineNumber)),
    [codeValidation.mappableEdits]
  );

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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = code.slice(0, start) + '    ' + code.slice(end);
      onChangeCode(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 4;
          textareaRef.current.selectionEnd = start + 4;
        }
      });
    }
  };

  const scrollToLine = (lineNumber: number) => {
    if (!scrollContainerRef.current) return;
    const targetTop = Math.max(0, (lineNumber - 4) * 19.2);
    scrollContainerRef.current.scrollTo({ top: targetTop, behavior: 'smooth' });
  };

  const lines = useMemo(() => code.split('\n'), [code]);

  const tokenizedLines = useMemo(
    () => lines.map((line) => tokenizeMicroPythonLine(line)),
    [lines]
  );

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

  const statusBadge = codeValidation.hasUnmappedErrors ? (
    <span className="px-1.5 py-0.5 rounded bg-[#5A1D24] border border-[#F85149]/60 text-[#FFB4B4] text-[10.5px] font-medium truncate">
      Error: Custom Code Tidak Disupport ({codeValidation.errorLineNumbers.length} baris)
    </span>
  ) : codeValidation.mappableEdits.length > 0 ? (
    <span className="px-1.5 py-0.5 rounded bg-[#1E3A5F] border border-[#58A6FF]/50 text-[#A5D6FF] text-[10.5px] font-medium truncate">
      {codeValidation.mappableEdits.length} Parameter Block Berubah
    </span>
  ) : (
    <span className="text-[#8B949E] text-[11px] truncate">
      {highlightedRange
        ? `1:1 Node Lines ${highlightedRange.start}–${highlightedRange.end}`
        : '1:1 Synced from Flow Graph'}
    </span>
  );

  return (
    <div className="flex-1 h-full bg-[#1C1F26] text-[#E6EDF3] flex flex-col overflow-hidden border-l border-[#E5E1D8]">
      {/* Editor Header */}
      <div className="h-10 px-3 bg-[#242832] border-b border-[#323846] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-[12px] min-w-0">
          <span className="font-mono font-semibold text-[#F5C726]">main.py</span>
          {statusBadge}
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
              codeValidation.hasUnmappedErrors
                ? 'Deploy diblokir: custom code tidak disupport karena tidak ada implementasi block-nya. Klik Resync 1:1 terlebih dahulu.'
                : canDeploy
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

      {/* Blocking Error Banner for Unmapped Manual / Custom Code */}
      {codeValidation.hasUnmappedErrors && (
        <div className="px-3.5 py-2.5 bg-[#2D1519] border-b border-[#7F232B] text-[#FFD8D8] flex flex-col gap-2 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <AlertOctagon className="w-4 h-4 text-[#FF7B72] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-[#FFA198]">
                  Error: Custom Code Tidak Disupport — Implementasi Block Tidak Ada
                </div>
                <p className="text-[11px] text-[#F2C6C6] leading-snug mt-0.5">
                  Edit manual pada kode MicroPython tidak memiliki mapping ke representasi block di Flow Graph. Tambahkan atau ubah konfigurasi melalui block yang tersedia, atau klik <span className="font-semibold text-white">Resync 1:1</span> untuk mengembalikan kode valid.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onResetToCompiled}
              className="shrink-0 px-2.5 py-1 rounded-md bg-[#DA3633] hover:bg-[#F85149] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Resync 1:1</span>
            </button>
          </div>

          <div className="pl-6 flex flex-wrap gap-1.5">
            {codeValidation.unmappedIssues.slice(0, 4).map((issue, i) => (
              <button
                key={`${issue.lineNumber}-${i}`}
                type="button"
                onClick={() => scrollToLine(issue.lineNumber)}
                className="px-2 py-0.5 rounded bg-[#421C21] hover:bg-[#58232A] border border-[#8E2B35] font-mono text-[10px] text-[#FFD8D8] max-w-[260px] truncate transition-colors"
                title={`Lompat ke baris ${issue.lineNumber}: ${issue.reason}`}
              >
                L{issue.lineNumber}: {issue.snippet}
              </button>
            ))}
            {codeValidation.unmappedIssues.length > 4 && (
              <span className="px-1.5 py-0.5 font-mono text-[10px] text-[#FFA198]">
                +{codeValidation.unmappedIssues.length - 4} baris lainnya
              </span>
            )}
          </div>
        </div>
      )}

      {/* Mappable 1:1 Block Parameter Edit Sync Banner */}
      {!codeValidation.hasUnmappedErrors && codeValidation.mappableEdits.length > 0 && (
        <div className="px-3.5 py-2 bg-[#16253A] border-b border-[#2B4C7E] text-[#CFE4FF] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 text-[11px] leading-snug">
            <span className="font-semibold text-[#79C0FF]">Mapping Block Terdeteksi: </span>
            {codeValidation.mappableEdits
              .slice(0, 3)
              .map((edit) => `${edit.nodeTitle}.${edit.key} = ${String(edit.nextValue)}`)
              .join(' · ')}
            {codeValidation.mappableEdits.length > 3
              ? ` (+${codeValidation.mappableEdits.length - 3} lainnya)`
              : ''}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onApplyMappedCodeEdits(codeValidation.mappableEdits)}
              className="px-2.5 py-1 rounded-md bg-[#238636] hover:bg-[#2EA043] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <ArrowUpRight className="w-3 h-3" />
              <span>Sync ke Block</span>
            </button>
            <button
              type="button"
              onClick={onResetToCompiled}
              className="px-2 py-1 rounded-md bg-[#26374F] hover:bg-[#324766] text-[#CFE4FF] text-[11px] transition-colors"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Line-numbered Syntax-Highlighted 1:1 Code Area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 flex overflow-auto font-mono text-[12px] leading-[19.2px] relative"
      >
        {/* Sticky Line Numbers Gutter */}
        <div className="sticky left-0 z-20 py-3 px-2.5 text-right bg-[#181B21] border-r border-[#2B303B] select-none tabular-nums shrink-0 min-h-full">
          {lines.map((_, idx) => {
            const lineNum = idx + 1;
            const isErr = errorLineSet.has(lineNum);
            const isMapped = mappedLineSet.has(lineNum);
            const hl = isLineHighlighted(lineNum);
            return (
              <div
                key={idx}
                className={
                  isErr
                    ? 'h-[19.2px] text-[#FF7B72] font-bold bg-[#F85149]/20 -mx-2.5 px-2.5 border-r-2 border-[#F85149]'
                    : isMapped
                      ? 'h-[19.2px] text-[#79C0FF] font-bold bg-[#58A6FF]/15 -mx-2.5 px-2.5 border-r-2 border-[#58A6FF]'
                      : hl
                        ? 'h-[19.2px] text-[#F5C726] font-bold bg-[#F5C726]/15 -mx-2.5 px-2.5 border-r-2 border-[#F5C726]'
                        : 'h-[19.2px] text-[#6E7681]'
                }
              >
                {lineNum}
              </div>
            );
          })}
        </div>

        {/* Unified CSS Grid Overlay: Highlight Backdrop + Syntax-Highlighted Pre + Transparent Textarea */}
        <div className="relative flex-1 min-w-0 grid">
          {/* Row Highlight Backdrop (Selected Node / Mapped Edit / Unmapped Error Lines) */}
          <div
            className="col-start-1 row-start-1 pointer-events-none py-3 z-0 min-w-full"
            aria-hidden="true"
          >
            {lines.map((_, idx) => {
              const lineNum = idx + 1;
              const isErr = errorLineSet.has(lineNum);
              const isMapped = mappedLineSet.has(lineNum);
              const hl = isLineHighlighted(lineNum);
              return (
                <div
                  key={idx}
                  className={`h-[19.2px] w-full ${
                    isErr
                      ? 'bg-[#F85149]/15'
                      : isMapped
                        ? 'bg-[#58A6FF]/10'
                        : hl
                          ? 'bg-[#F5C726]/10'
                          : ''
                  }`}
                />
              );
            })}
          </div>

          {/* Syntax-Highlighted MicroPython Layer */}
          <pre
            aria-hidden="true"
            className="col-start-1 row-start-1 pointer-events-none m-0 p-3 font-mono text-[12px] leading-[19.2px] whitespace-pre [tab-size:4] z-10 min-w-full"
          >
            {tokenizedLines.map((tokens, lineIdx) => (
              <React.Fragment key={lineIdx}>
                {tokens.length === 0 ? (
                  ''
                ) : (
                  tokens.map((tok, tokIdx) => (
                    <span key={tokIdx} className={TOKEN_CLASS_MAP[tok.kind]}>
                      {tok.text}
                    </span>
                  ))
                )}
                {lineIdx < tokenizedLines.length - 1 ? '\n' : code.endsWith('\n') ? ' ' : ''}
              </React.Fragment>
            ))}
          </pre>

          {/* Transparent Interactive Textarea (exact 1:1 geometry with <pre>) */}
          <textarea
            ref={textareaRef}
            value={code}
            onChange={(e) => onChangeCode(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            className="col-start-1 row-start-1 relative z-20 w-full h-full min-h-full m-0 p-3 bg-transparent text-transparent caret-[#F5C726] selection:bg-[#388BFD]/35 resize-none overflow-hidden focus:outline-none font-mono text-[12px] leading-[19.2px] whitespace-pre [tab-size:4]"
          />
        </div>
      </div>
    </div>
  );
};
