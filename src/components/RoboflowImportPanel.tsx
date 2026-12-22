import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileArchive,
  FolderOpen,
  Layers,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ClassLabel, DatasetSample, MlTaskType } from '../ml/types';
import {
  ChunkedImportProgress,
  DatasetSplit,
  DatasetValidationReport,
  VirtualDatasetBundle,
  importValidatedRoboflowDataset,
  loadFolderFilesToVirtualBundle,
  loadZipToVirtualBundle,
  validateRoboflowBundle,
} from '../ml/roboflowImporter';

interface RoboflowImportPanelProps {
  currentTask: MlTaskType;
  palette: string[];
  onApplyImport: (payload: {
    mode: 'replace' | 'merge';
    targetTask: Extract<MlTaskType, 'classification' | 'object_detection'>;
    classes: ClassLabel[];
    samples: DatasetSample[];
    format: string;
    sourceLabel: string;
  }) => void;
  onLog: (channel: 'system' | 'serial', text: string, direction?: 'info' | 'success' | 'rx' | 'tx' | 'error') => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const RoboflowImportPanel: React.FC<RoboflowImportPanelProps> = ({
  currentTask,
  palette,
  onApplyImport,
  onLog,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [bundle, setBundle] = useState<VirtualDatasetBundle | null>(null);
  const [report, setReport] = useState<DatasetValidationReport | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [selectedSplits, setSelectedSplits] = useState<Record<DatasetSplit, boolean>>({
    train: true,
    valid: true,
    test: false,
    root: true,
  });
  const [maxSamples, setMaxSamples] = useState<number>(250);
  const [chunkSize, setChunkSize] = useState<number>(12);
  const [showWarnings, setShowWarnings] = useState(false);
  const [progress, setProgress] = useState<ChunkedImportProgress | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isBusy =
    progress?.phase === 'reading' ||
    progress?.phase === 'validating' ||
    progress?.phase === 'chunking';

  const resetSelection = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    bundle?.cleanup?.();
    setBundle(null);
    setReport(null);
    setFatalError(null);
    setProgress(null);
    setShowWarnings(false);
  };

  const inspectBundle = async (nextBundle: VirtualDatasetBundle) => {
    setBundle(nextBundle);
    setReport(null);
    setFatalError(null);
    try {
      const rep = await validateRoboflowBundle(nextBundle, (p) => setProgress(p));
      setReport(rep);
      setProgress(null);
      setSelectedSplits({
        train: rep.splits.train > 0,
        valid: rep.splits.valid > 0,
        test: rep.splits.train === 0 && rep.splits.valid === 0 && rep.splits.test > 0,
        root: rep.splits.root > 0,
      });
      if (rep.isValid) {
        onLog(
          'system',
          `Validated Roboflow dataset "${rep.sourceLabel}" (${rep.detectedFormat.toUpperCase()} · ${rep.totalImages} images, ${rep.classNames.length} classes).`,
          'info'
        );
      } else {
        onLog(
          'system',
          `Roboflow dataset validation failed for "${rep.sourceLabel}": ${rep.errors[0]?.message ?? 'Invalid structure.'}`,
          'error'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFatalError(msg);
      setProgress({
        phase: 'error',
        percent: 0,
        processed: 0,
        total: 0,
        currentChunk: 0,
        totalChunks: 0,
        bytesProcessed: 0,
        totalBytes: 0,
        currentFile: '',
        message: msg,
      });
    }
  };

  const handlePickZip = async (file: File | null | undefined) => {
    if (!file) return;
    setExpanded(true);
    resetSelection();
    if (!/\.zip$/i.test(file.name)) {
      setFatalError('Please select a Roboflow .zip export archive (or use "Upload Folder" for extracted datasets).');
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const loaded = await loadZipToVirtualBundle(file, (p) => setProgress(p), ctrl.signal);
      await inspectBundle(loaded);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress({
          phase: 'cancelled',
          percent: 0,
          processed: 0,
          total: 0,
          currentChunk: 0,
          totalChunks: 0,
          bytesProcessed: 0,
          totalBytes: 0,
          currentFile: '',
          message: 'ZIP read cancelled.',
        });
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setFatalError(msg);
      setProgress(null);
    } finally {
      abortRef.current = null;
    }
  };

  const handlePickFolder = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setExpanded(true);
    resetSelection();
    const loaded = loadFolderFilesToVirtualBundle(files);
    await inspectBundle(loaded);
  };

  const activeSplits = useMemo(() => {
    if (!report) return [] as DatasetSplit[];
    return (['train', 'valid', 'test', 'root'] as DatasetSplit[]).filter(
      (s) => report.splits[s] > 0 && selectedSplits[s]
    );
  }, [report, selectedSplits]);

  const matchingCount = useMemo(() => {
    if (!report) return 0;
    return activeSplits.reduce((sum, s) => sum + report.splits[s], 0);
  }, [report, activeSplits]);

  const handleStartChunkedImport = async () => {
    if (!bundle || !report || !report.isValid || !report.detectedTask || matchingCount === 0) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setFatalError(null);
    try {
      const res = await importValidatedRoboflowDataset(bundle, report, {
        chunkSize,
        maxImageDim: 480,
        jpegQuality: 0.85,
        allowedSplits: activeSplits,
        maxSamples: maxSamples > 0 ? maxSamples : null,
        palette,
        signal: ctrl.signal,
        onProgress: (p) => setProgress(p),
      });
      onApplyImport({
        mode: importMode,
        targetTask: res.detectedTask,
        classes: res.classes,
        samples: res.samples,
        format: res.detectedFormat,
        sourceLabel: report.sourceLabel,
      });
      onLog(
        'system',
        `Imported ${res.importedCount} Roboflow samples (${res.detectedFormat.toUpperCase()} → ${res.detectedTask}, skipped ${res.skippedCount}).`,
        'success'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress((prev) =>
          prev
            ? { ...prev, phase: 'cancelled', message: 'Import cancelled before completion.' }
            : null
        );
        onLog('system', 'Roboflow chunked import cancelled by user.', 'info');
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setFatalError(msg);
      setProgress((prev) =>
        prev ? { ...prev, phase: 'error', message: msg } : null
      );
    } finally {
      abortRef.current = null;
    }
  };

  const taskMismatch = Boolean(report?.detectedTask && report.detectedTask !== currentTask);
  const formatLabel =
    report?.detectedFormat === 'coco'
      ? 'COCO JSON'
      : report?.detectedFormat === 'yolo'
        ? 'YOLOv8 / v5'
        : report?.detectedFormat === 'classification'
          ? 'CLASSIFICATION'
          : 'UNKNOWN';

  return (
    <div className="bg-white border border-[#E6E0D2] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      {/* Compact Header Bar */}
      <div
        onClick={() => setExpanded((v) => !v)}
        className="px-3.5 py-2.5 bg-[#FBF9F1] hover:bg-[#F6F2E4] cursor-pointer flex items-center justify-between gap-2 transition-colors select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <FileArchive className="w-4 h-4 text-[#C99616] shrink-0" />
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold text-[#1F2328] truncate">
              Import Roboflow Dataset (.zip / Folder)
            </div>
            <div className="text-[10.5px] text-[#6B7280] truncate">
              Supports YOLOv8/v5 (data.yaml + labels/), COCO JSON, and Classification folders with strict validation &amp; chunked progress
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {report?.isValid && (
            <span className="px-2 py-0.5 rounded bg-[#ECFDF4] border border-[#9FE2BF] text-[#15803D] font-mono text-[10px] font-semibold">
              {formatLabel} · {report.totalImages}
            </span>
          )}
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-[#6B7280]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#6B7280]" />
          )}
        </div>
      </div>

      {expanded && (
        <div className="p-3.5 border-t border-[#ECE7DC] space-y-3">
          {/* Upload / Dropzone Row */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handlePickZip(f);
            }}
            className={`rounded-xl border-2 border-dashed p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
              isDragging
                ? 'border-[#C99616] bg-[#FFFBEB]'
                : 'border-[#DCD6C8] bg-[#FAFBFD]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-[#1F2328]">
                Drop a Roboflow <span className="font-mono">.zip</span> export here, or browse
              </div>
              <div className="text-[10.5px] text-[#6B7280] mt-0.5">
                Validated client-side before decoding. Oversized images are resized to 480 px max for fast STM32H7 training.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="px-3 py-1.5 rounded-lg bg-[#FEF6D0] hover:bg-[#FDEBA0] border border-[#E2C24D] text-[11.5px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5 cursor-pointer">
                <FileArchive className="w-3.5 h-3.5" />
                <span>Upload .zip</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  disabled={isBusy}
                  onChange={(e) => {
                    handlePickZip(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <label className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#F5F2EB] border border-[#DCD6C8] text-[11.5px] font-semibold text-[#374151] inline-flex items-center gap-1.5 cursor-pointer">
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Upload Folder</span>
                <input
                  type="file"
                  multiple
                  webkitdirectory=""
                  className="hidden"
                  disabled={isBusy}
                  onChange={(e) => {
                    handlePickFolder(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
              {(report || fatalError) && !isBusy && (
                <button
                  type="button"
                  onClick={resetSelection}
                  className="p-1.5 rounded-lg border border-[#DCD6C8] text-[#6B7280] hover:bg-[#F3F4F6]"
                  title="Clear selection"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {fatalError && (
            <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-[#991B1B] text-[11.5px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{fatalError}</span>
            </div>
          )}

          {/* Validation Report Card */}
          {report && (
            <div
              className={`rounded-xl border p-3 space-y-2.5 ${
                report.isValid
                  ? 'bg-[#F8FCFA] border-[#B7E4C7]'
                  : 'bg-[#FEF7F7] border-[#F8B4B4]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {report.isValid ? (
                    <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                  )}
                  <span className="text-[12px] font-bold text-[#1F2328] truncate">
                    {report.isValid ? 'Structure Valid' : 'Validation Failed'} — {report.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10px]">
                  <span className="px-1.5 py-0.5 rounded bg-white border border-[#DCD6C8] text-[#374151] font-semibold">
                    {formatLabel}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white border border-[#DCD6C8] text-[#374151]">
                    {report.totalImages} imgs
                  </span>
                  {report.detectedTask === 'object_detection' && (
                    <span className="px-1.5 py-0.5 rounded bg-white border border-[#DCD6C8] text-[#374151]">
                      {report.totalBoxes} boxes
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded bg-white border border-[#DCD6C8] text-[#374151]">
                    {report.classNames.length} classes
                  </span>
                </div>
              </div>

              {/* Detected Classes */}
              {report.classNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {report.classNames.map((name, idx) => (
                    <span
                      key={name}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#E5E7EB] text-[10.5px] font-mono text-[#1F2328]"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: palette[idx % palette.length] }}
                      />
                      <span>{name}</span>
                      <span className="text-[#6B7280]">({report.classCounts[name] ?? 0})</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Blocking Errors */}
              {report.errors.length > 0 && (
                <div className="space-y-1 pt-1">
                  {report.errors.map((err, i) => (
                    <div key={i} className="text-[11px] text-[#991B1B] font-mono leading-snug">
                      • [{err.code}] {err.file ? `${err.file}${err.line ? `:${err.line}` : ''} — ` : ''}
                      {err.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Non-Fatal Warnings */}
              {report.warnings.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowWarnings((v) => !v)}
                    className="text-[11px] font-semibold text-[#92400E] hover:underline inline-flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>{report.warnings.length} warning(s)</span>
                    {showWarnings ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                  {showWarnings && (
                    <div className="mt-1.5 max-h-[120px] overflow-y-auto bg-white/80 border border-[#FCD34D] rounded-lg p-2 space-y-0.5">
                      {report.warnings.map((w, i) => (
                        <div key={i} className="text-[10px] font-mono text-[#78350F]">
                          • {w.file ? `${w.file}${w.line ? `:${w.line}` : ''}: ` : ''}
                          {w.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Import Controls (Only when valid) */}
              {report.isValid && report.detectedTask && (
                <div className="pt-2 border-t border-[#D1E7DD] flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center gap-3 text-[11px]">
                    {/* Splits */}
                    <div className="flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#4B5563]" />
                      <span className="font-semibold text-[#374151]">Splits:</span>
                      {(['train', 'valid', 'test', 'root'] as DatasetSplit[])
                        .filter((s) => report.splits[s] > 0)
                        .map((s) => (
                          <label
                            key={s}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#DCD6C8] cursor-pointer font-mono text-[10px]"
                          >
                            <input
                              type="checkbox"
                              checked={selectedSplits[s]}
                              onChange={(e) =>
                                setSelectedSplits((prev) => ({ ...prev, [s]: e.target.checked }))
                              }
                            />
                            <span>
                              {s} ({report.splits[s]})
                            </span>
                          </label>
                        ))}
                    </div>

                    {/* Replace vs Merge */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#374151]">Mode:</span>
                      <select
                        value={importMode}
                        onChange={(e) => setImportMode(e.target.value as 'replace' | 'merge')}
                        className="px-2 py-0.5 rounded bg-white border border-[#DCD6C8] text-[11px] font-medium"
                      >
                        <option value="replace">Replace current dataset</option>
                        <option value="merge">Merge with existing</option>
                      </select>
                    </div>

                    {/* Max samples cap */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#374151]">Limit:</span>
                      <select
                        value={maxSamples}
                        onChange={(e) => setMaxSamples(Number(e.target.value))}
                        className="px-2 py-0.5 rounded bg-white border border-[#DCD6C8] text-[11px] font-mono"
                      >
                        <option value={100}>100 imgs</option>
                        <option value={250}>250 imgs</option>
                        <option value={500}>500 imgs</option>
                        <option value={0}>All ({matchingCount})</option>
                      </select>
                    </div>

                    {/* Chunk size */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#374151]">Chunk:</span>
                      <select
                        value={chunkSize}
                        onChange={(e) => setChunkSize(Number(e.target.value))}
                        className="px-2 py-0.5 rounded bg-white border border-[#DCD6C8] text-[11px] font-mono"
                      >
                        <option value={8}>8 / batch</option>
                        <option value={12}>12 / batch</option>
                        <option value={24}>24 / batch</option>
                      </select>
                    </div>
                  </div>

                  {taskMismatch && (
                    <div className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FCD34D] rounded-lg px-2.5 py-1.5">
                      Detected task is <strong>{report.detectedTask.replace('_', ' ')}</strong>, while the studio is currently on <strong>{currentTask.replace('_', ' ')}</strong>. Clicking import will switch automatically.
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isBusy || matchingCount === 0}
                      onClick={handleStartChunkedImport}
                      className="px-3.5 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399]" />
                      )}
                      <span>
                        {taskMismatch
                          ? `Switch to ${report.detectedTask === 'object_detection' ? 'Object Detection' : 'Classification'} & Import`
                          : `Import ${maxSamples > 0 ? Math.min(matchingCount, maxSamples) : matchingCount} Images`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Chunked Upload / Decode Progress Bar */}
          {progress && (
            <div className="rounded-xl border border-[#DCD6C8] bg-[#FAF9F6] p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#C99616] animate-spin shrink-0" />
                  ) : progress.phase === 'done' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                  )}
                  <span className="font-semibold text-[#1F2328] truncate">
                    {progress.message}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px] text-[#4B5563]">
                  <span>{progress.percent}%</span>
                  {isBusy && (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-2 py-0.5 rounded bg-white border border-[#FCA5A5] text-[#DC2626] hover:bg-[#FEF2F2] font-sans font-semibold text-[10.5px]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              <div className="w-full h-2 rounded-full bg-[#E5E2D9] overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    progress.phase === 'done'
                      ? 'bg-[#16A34A]'
                      : progress.phase === 'error' || progress.phase === 'cancelled'
                        ? 'bg-[#DC2626]'
                        : 'bg-[#C99616]'
                  }`}
                  style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                />
              </div>
              {progress.phase === 'chunking' && (
                <div className="flex items-center justify-between font-mono text-[9.5px] text-[#6B7280]">
                  <span>
                    Chunk {progress.currentChunk}/{progress.totalChunks} · {progress.processed}/{progress.total} images
                  </span>
                  <span>
                    {formatBytes(progress.bytesProcessed)} / {formatBytes(progress.totalBytes)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
