import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Code2,
  Database,
  GitBranch,
  History,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectVersionSummary } from '../api/projectsApi';

interface VersionHistoryModalProps {
  isOpen: boolean;
  projectName: string;
  isActiveProject: boolean;
  versions: ProjectVersionSummary[];
  isLoading: boolean;
  isBusy: boolean;
  error: string | null;
  onClose: () => void;
  onSaveVersion: (label: string, note: string) => Promise<boolean>;
  onRestoreVersion: (versionId: string) => Promise<void>;
  onDeleteVersion: (versionId: string) => Promise<void>;
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  isOpen,
  projectName,
  isActiveProject,
  versions,
  isLoading,
  isBusy,
  error,
  onClose,
  onSaveVersion,
  onRestoreVersion,
  onDeleteVersion,
}) => {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setLabel('');
      setNote('');
      setConfirmDeleteId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isBusy, onClose]);

  useEffect(() => {
    if (confirmDeleteId && !versions.some((v) => v.id === confirmDeleteId)) {
      setConfirmDeleteId(null);
    }
  }, [versions, confirmDeleteId]);

  if (!isOpen) return null;

  const nextVersionNumber =
    versions.length > 0 ? Math.max(...versions.map((v) => v.versionNumber)) + 1 : 1;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || isLoading) return;
    const ok = await onSaveVersion(label.trim(), note.trim());
    if (ok) {
      setLabel('');
      setNote('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-[700px] max-h-[84vh] bg-[#FBF9F1] border border-[#DCD6C8] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#F3CC38] border-b border-[#DFB520] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#2B2B2E] flex items-center justify-center shrink-0">
              <History className="w-4 h-4 text-[#F3CC38]" />
            </div>
            <div className="leading-tight min-w-0">
              <div className="text-[14.5px] font-bold text-[#1F2328] truncate">
                Version History
              </div>
              <div className="text-[11px] text-[#3F3717] inline-flex items-center gap-1 truncate">
                <Database className="w-3 h-3 shrink-0" />
                <span className="truncate">{projectName}</span>
                <span>· {versions.length} snapshot{versions.length === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close Version History"
            className="p-1.5 rounded-lg hover:bg-black/10 disabled:opacity-40 text-[#1F2328] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save New Version Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="px-5 py-3.5 bg-white border-b border-[#E7E2D6] space-y-2.5 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5">
              <BookmarkPlus className="w-3.5 h-3.5 text-[#C99616]" />
              <span>
                {isActiveProject
                  ? `Save current canvas as v${nextVersionNumber}`
                  : `Snapshot saved project state as v${nextVersionNumber}`}
              </span>
            </div>
            <span className="text-[10.5px] text-[#6B7280] font-mono">SQLite persistent</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={label}
              maxLength={120}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`Version label (default: v${nextVersionNumber} Snapshot)`}
              className="h-8 px-2.5 rounded-lg bg-[#FAF9F5] border border-[#DCD6C8] text-[12px] text-[#1F2328] placeholder-[#9CA3AF] focus:outline-none focus:border-[#C99616]"
            />
            <input
              type="text"
              value={note}
              maxLength={600}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note / changelog..."
              className="h-8 px-2.5 rounded-lg bg-[#FAF9F5] border border-[#DCD6C8] text-[12px] text-[#1F2328] placeholder-[#9CA3AF] focus:outline-none focus:border-[#C99616]"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] text-[#6B7280]">
              {isActiveProject
                ? 'Restoring loads the snapshot and keeps an in-memory Undo step (Ctrl+Z).'
                : 'Restoring switches to this project and resets the in-memory Undo stack.'}
            </span>
            <button
              type="submit"
              disabled={isBusy || isLoading}
              className="h-8 px-3.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1B1B1E] disabled:opacity-50 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F3CC38]" />
              ) : (
                <BookmarkPlus className="w-3.5 h-3.5 text-[#F3CC38]" />
              )}
              <span>Save Version</span>
            </button>
          </div>
        </form>

        {/* Error Banner */}
        {error && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11.5px] text-[#991B1B] shrink-0">
            {error}
          </div>
        )}

        {/* Version List */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-2.5">
          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[12px] text-[#6B7280]">
              <Loader2 className="w-4 h-4 animate-spin text-[#C99616]" />
              <span>Loading versions from SQLite DB...</span>
            </div>
          ) : versions.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <div className="text-[13px] font-semibold text-[#1F2328]">
                No saved versions yet
              </div>
              <p className="text-[11.5px] text-[#6B7280] max-w-[360px] mx-auto leading-relaxed">
                Save a checkpoint above before trying big pipeline edits, AI redesigns, or pinout changes so you can restore anytime—even after refreshing the page.
              </p>
            </div>
          ) : (
            versions.map((ver, idx) => {
              const isConfirmDelete = confirmDeleteId === ver.id;
              return (
                <div
                  key={ver.id}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    idx === 0
                      ? 'bg-[#FFFDF2] border-[#E5C95D]'
                      : 'bg-white border-[#E7E2D6] hover:border-[#CFC8B6]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-[#2B2B2E] text-[#F3CC38] font-mono text-[10.5px] font-bold">
                          v{ver.versionNumber}
                        </span>
                        <span className="text-[13px] font-bold text-[#1F2328] truncate">
                          {ver.label}
                        </span>
                        {idx === 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#FEF6D0] border border-[#E5C95D] text-[#614A0E] text-[9.5px] font-semibold uppercase tracking-wide">
                            Latest
                          </span>
                        )}
                        {ver.hasCustomCode && (
                          <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] font-mono text-[9.5px] font-semibold inline-flex items-center gap-1">
                            <Code2 className="w-2.5 h-2.5" />
                            <span>Custom Code</span>
                          </span>
                        )}
                      </div>
                      {ver.note && (
                        <p className="mt-1 text-[11.5px] text-[#5F6672] leading-snug">
                          {ver.note}
                        </p>
                      )}
                      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-[#7A766A] font-mono">
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="w-3 h-3" />
                          {ver.nodeCount} nodes · {ver.edgeCount} links
                        </span>
                        <span>{formatDateTime(ver.createdAt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onRestoreVersion(ver.id)}
                        className="h-8 px-3 rounded-lg bg-[#2B2B2E] hover:bg-[#1B1B1E] text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#F3CC38]" />
                        <span>Restore</span>
                      </button>

                      {isConfirmDelete ? (
                        <div className="inline-flex items-center gap-1.5 bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-2 h-8">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              await onDeleteVersion(ver.id);
                              setConfirmDeleteId(null);
                            }}
                            className="text-[11px] font-bold text-[#B91C1C] hover:underline"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-[11px] text-[#6B7280] hover:text-[#1F2328] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Delete version"
                          onClick={() => setConfirmDeleteId(ver.id)}
                          className="h-8 w-8 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] text-[#6B7280] hover:text-[#B91C1C] inline-flex items-center justify-center disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
