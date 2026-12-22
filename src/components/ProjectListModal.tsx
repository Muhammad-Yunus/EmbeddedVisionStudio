import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  FolderOpen,
  GitBranch,
  History,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectSummary } from '../api/projectsApi';

interface ProjectListModalProps {
  isOpen: boolean;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  isBusy: boolean;
  onClose: () => void;
  onOpenProject: (id: string) => Promise<void>;
  onCreateProject: (name: string, description: string, mode: 'blank' | 'from-current') => Promise<void>;
  onRenameProject: (id: string, name: string, description: string) => Promise<void>;
  onDuplicateProject: (id: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onOpenVersions?: (id: string) => void;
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

export const ProjectListModal: React.FC<ProjectListModalProps> = ({
  isOpen,
  projects,
  activeProjectId,
  isBusy,
  onClose,
  onOpenProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onOpenVersions,
}) => {
  const [search, setSearch] = useState('');
  const [createMode, setCreateMode] = useState<'blank' | 'from-current' | null>(null);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.board.toLowerCase().includes(q)
    );
  }, [projects, search]);

  useEffect(() => {
    if (!isOpen) {
      setCreateMode(null);
      setEditingId(null);
      setConfirmDeleteId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createMode) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreateProject(trimmed, newDesc.trim(), createMode);
    setNewName('');
    setNewDesc('');
    setCreateMode(null);
  };

  const handleSubmitRename = async (id: string) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    await onRenameProject(id, trimmed, editDesc.trim());
    setEditingId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[85vh] bg-[#FBF9F1] border border-[#DCD6C8] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#F3CC38] border-b border-[#DFB520] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#2B2B2E] text-[#F3CC38] flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14.5px] font-bold text-[#1F2328] leading-tight">
                Studio Projects
              </h2>
              <p className="text-[11px] text-[#3F3717] truncate">
                Server SQLite Database · {projects.length} saved project{projects.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Projects"
            className="p-1.5 rounded-lg hover:bg-black/10 text-[#1F2328] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-5 py-3 bg-white border-b border-[#E7E2D6] flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[#7A766A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved projects..."
              className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#FBF9F1] border border-[#DCD6C8] text-[12px] text-[#1F2328] placeholder:text-[#8A8577] focus:outline-none focus:border-[#C99616]"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setCreateMode('from-current');
                setNewName('');
                setNewDesc('');
              }}
              className="h-8 px-3 rounded-lg bg-[#FEF6D0] hover:bg-[#FDEBA0] border border-[#DFB520] text-[#1F2328] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5 text-[#9A6F00]" />
              <span>Save Current As New</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setCreateMode('blank');
                setNewName('');
                setNewDesc('');
              }}
              className="h-8 px-3 rounded-lg bg-[#2B2B2E] hover:bg-[#1B1B1E] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-[#F3CC38]" />
              <span>New Blank Project</span>
            </button>
          </div>
        </div>

        {/* Inline New Project Form */}
        {createMode && (
          <form
            onSubmit={handleSubmitCreate}
            className="px-5 py-3.5 bg-[#FFFDF4] border-b border-[#E7E2D6] space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-bold text-[#1F2328]">
                {createMode === 'from-current'
                  ? 'Save Current Canvas & Pinout as New SQLite Project'
                  : 'Create New Blank STM32H743 Project'}
              </span>
              <button
                type="button"
                onClick={() => setCreateMode(null)}
                className="text-[11px] text-[#6B7280] hover:text-[#1F2328]"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                maxLength={120}
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Project name (e.g. Conveyor Defect Counter)"
                className="h-8 px-2.5 rounded-lg bg-white border border-[#DCD6C8] text-[12px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
              />
              <input
                type="text"
                maxLength={600}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="h-8 px-2.5 rounded-lg bg-white border border-[#DCD6C8] text-[12px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateMode(null)}
                className="h-7 px-3 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#F5F2E8] text-[11.5px] font-medium text-[#374151]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isBusy || !newName.trim()}
                className="h-7 px-3.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1B1B1E] text-white text-[11.5px] font-semibold disabled:opacity-50"
              >
                Create Project
              </button>
            </div>
          </form>
        )}

        {/* Project Cards List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-[12.5px] text-[#6B7280]">
              No projects match &ldquo;{search}&rdquo;.
            </div>
          ) : (
            filtered.map((project) => {
              const isActive = project.id === activeProjectId;
              const isEditing = editingId === project.id;
              const isConfirmDelete = confirmDeleteId === project.id;

              return (
                <div
                  key={project.id}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    isActive
                      ? 'bg-[#FFFDF2] border-[#DFB520] shadow-xs'
                      : 'bg-white border-[#E7E2D6] hover:border-[#CFC8B6]'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={editName}
                          maxLength={120}
                          autoFocus
                          onChange={(e) => setEditName(e.target.value)}
                          className="h-8 px-2.5 rounded-lg bg-white border border-[#C99616] text-[12.5px] font-semibold text-[#1F2328] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editDesc}
                          maxLength={600}
                          onChange={(e) => setEditDesc(e.target.value)}
                          placeholder="Description"
                          className="h-8 px-2.5 rounded-lg bg-white border border-[#DCD6C8] text-[12px] text-[#1F2328] focus:outline-none"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="h-7 px-2.5 rounded-lg border border-[#DCD6C8] text-[11.5px] text-[#4B5563]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !editName.trim()}
                          onClick={() => void handleSubmitRename(project.id)}
                          className="h-7 px-3 rounded-lg bg-[#2B2B2E] text-white text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5 text-[#F3CC38]" />
                          <span>Save Details</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-bold text-[#1F2328] truncate">
                            {project.name}
                          </span>
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F3CC38] text-[#1F2328] text-[10px] font-bold tracking-wide uppercase">
                              Active
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-[#F4F1E8] text-[#5F5B50] font-mono text-[10px]">
                            {project.board}
                          </span>
                        </div>
                        {project.description && (
                          <p className="mt-1 text-[11.5px] text-[#5F6672] line-clamp-2">
                            {project.description}
                          </p>
                        )}
                        <div className="mt-1.5 flex items-center gap-3 text-[11px] text-[#7A766A] font-mono">
                          <span className="inline-flex items-center gap-1">
                            <GitBranch className="w-3 h-3" />
                            {project.nodeCount} nodes · {project.edgeCount} links
                          </span>
                          <span>Updated {formatDateTime(project.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void onOpenProject(project.id)}
                            className="h-8 px-3 rounded-lg bg-[#2B2B2E] hover:bg-[#1B1B1E] text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-[#F3CC38]" />
                            <span>Open</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Rename project"
                          onClick={() => {
                            setEditingId(project.id);
                            setEditName(project.name);
                            setEditDesc(project.description);
                            setConfirmDeleteId(null);
                          }}
                          className="h-8 w-8 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FBF9F1] text-[#374151] inline-flex items-center justify-center disabled:opacity-50"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {onOpenVersions && (
                          <button
                            type="button"
                            disabled={isBusy}
                            title="Version History (save & restore snapshots)"
                            onClick={() => onOpenVersions(project.id)}
                            className="h-8 w-8 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FEF6D0] hover:border-[#D9B643] text-[#374151] hover:text-[#5C4400] inline-flex items-center justify-center disabled:opacity-50"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Duplicate project"
                          onClick={() => void onDuplicateProject(project.id)}
                          className="h-8 w-8 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FBF9F1] text-[#374151] inline-flex items-center justify-center disabled:opacity-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {isConfirmDelete ? (
                          <div className="inline-flex items-center gap-1 bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-2 h-8">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                await onDeleteProject(project.id);
                                setConfirmDeleteId(null);
                              }}
                              className="text-[11px] font-bold text-[#B91C1C] hover:underline"
                            >
                              Delete
                            </button>
                            <span className="text-[#FCA5A5]">·</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[11px] text-[#6B7280] hover:text-[#1F2328]"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            title="Delete project"
                            onClick={() => setConfirmDeleteId(project.id)}
                            className="h-8 w-8 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] text-[#6B7280] hover:text-[#B91C1C] inline-flex items-center justify-center disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
