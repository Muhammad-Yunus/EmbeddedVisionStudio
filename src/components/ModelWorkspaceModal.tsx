import React, { useEffect, useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Save,
  Trash2,
  X,
  Check,
  CheckCircle2,
  FileCode2,
  FileText,
  Pencil,
} from 'lucide-react';
import type { MlTaskType } from '../ml/types';
import {
  fetchModelWorkspaceLog,
  ModelWorkspaceSummary,
  slugifyModelProjectName,
} from '../api/modelWorkspaceApi';

interface ModelWorkspaceModalProps {
  isOpen: boolean;
  currentTask: MlTaskType;
  activeProjectSlug: string | null;
  activeProjectName: string;
  projects: ModelWorkspaceSummary[];
  isLoading: boolean;
  isBusy: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onLoadProject: (task: MlTaskType, slug: string) => void;
  onSaveAs: (name: string, slug: string) => void;
  onNewProject: (name: string) => void;
  onRenameProject: (
    task: MlTaskType,
    oldSlug: string,
    newName: string,
    newSlug: string
  ) => Promise<boolean>;
  onDeleteProject: (task: MlTaskType, slug: string) => void;
}

const TASK_FOLDER_LABEL: Record<MlTaskType, string> = {
  classification: 'image_classification',
  object_detection: 'object_detection',
  semantic_segmentation: 'semantic_segmentation',
  pose_estimation: 'pose_estimation',
};

export const ModelWorkspaceModal: React.FC<ModelWorkspaceModalProps> = ({
  isOpen,
  currentTask,
  activeProjectSlug,
  activeProjectName,
  projects,
  isLoading,
  isBusy,
  onClose,
  onRefresh,
  onLoadProject,
  onSaveAs,
  onNewProject,
  onRenameProject,
  onDeleteProject,
}) => {
  const [filterTask, setFilterTask] = useState<'all' | MlTaskType>('all');
  const [newName, setNewName] = useState(activeProjectName || 'my_vision_project');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [logViewer, setLogViewer] = useState<{
    key: string;
    title: string;
    path: string;
    loading: boolean;
    text: string;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setNewName(activeProjectName || `${TASK_FOLDER_LABEL[currentTask]}_1`);
      setConfirmDelete(null);
      setRenamingKey(null);
      setRenameValue('');
      setRenameError(null);
      setLogViewer(null);
      setFilterTask(currentTask);
    }
  }, [isOpen, activeProjectName, currentTask]);

  const handleStartRename = (proj: ModelWorkspaceSummary) => {
    setConfirmDelete(null);
    setRenamingKey(`${proj.task}:${proj.slug}`);
    setRenameValue(proj.slug);
    setRenameError(null);
  };

  const handleCancelRename = () => {
    setRenamingKey(null);
    setRenameValue('');
    setRenameError(null);
  };

  const handleSubmitRename = async (proj: ModelWorkspaceSummary) => {
    if (isBusy) return;
    const trimmed = renameValue.trim();
    const nextSlug = slugifyModelProjectName(trimmed);
    if (!nextSlug) {
      setRenameError('Use letters, numbers, underscores, or hyphens.');
      return;
    }
    const collision =
      nextSlug !== proj.slug &&
      projects.some((p) => p.task === proj.task && p.slug === nextSlug);
    if (collision) {
      setRenameError(`Folder "${nextSlug}" already exists in ${proj.taskDir}/.`);
      return;
    }
    if (nextSlug === proj.slug && trimmed === proj.name) {
      handleCancelRename();
      return;
    }
    setRenameError(null);
    const ok = await onRenameProject(proj.task, proj.slug, trimmed, nextSlug);
    if (ok) {
      if (logViewer?.key === `${proj.task}:${proj.slug}`) {
        setLogViewer({
          ...logViewer,
          key: `${proj.task}:${nextSlug}`,
          title: trimmed || nextSlug,
          path: `model_workspace/${proj.taskDir}/${nextSlug}/logs/build.log`,
        });
      }
      handleCancelRename();
    } else {
      setRenameError('Rename failed. Check workspace notice or server log.');
    }
  };

  const handleToggleLog = async (proj: ModelWorkspaceSummary) => {
    const key = `${proj.task}:${proj.slug}`;
    if (logViewer?.key === key) {
      setLogViewer(null);
      return;
    }
    setLogViewer({
      key,
      title: proj.name,
      path: `${proj.relativePath}/logs/build.log`,
      loading: true,
      text: '',
      error: null,
    });
    try {
      const res = await fetchModelWorkspaceLog(proj.task, proj.slug);
      setLogViewer({
        key,
        title: proj.name,
        path: `${res.relativePath}/logs/build.log`,
        loading: false,
        text: res.logText || '(Build log is empty.)',
        error: null,
      });
    } catch (err) {
      setLogViewer({
        key,
        title: proj.name,
        path: `${proj.relativePath}/logs/build.log`,
        loading: false,
        text: '',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  if (!isOpen) return null;

  const visibleProjects =
    filterTask === 'all' ? projects : projects.filter((p) => p.task === filterTask);
  const previewSlug = slugifyModelProjectName(newName) || 'project_1';

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-[820px] max-h-[86vh] bg-[#FBF9F1] border border-[#DCD6C8] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#FFFDF7] border-b border-[#E7E2D6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#FEF3C7] border border-[#F3CC38] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4 text-[#9A6B0A]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-bold text-[#1F2328]">
                Model Workspace Manager (Disk Storage)
              </h2>
              <p className="text-[11px] font-mono text-[#6B7280] truncate">
                model_workspace/&lt;task_type&gt;/&lt;project_name&gt;/ (dataset, annotations, config, logs, models)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading || isBusy}
              className="p-1.5 rounded-lg hover:bg-[#F1ECE0] text-[#4B5563] disabled:opacity-40"
              title="Refresh folders"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-[#F1ECE0] text-[#4B5563]"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Save / Create Project Bar */}
        <div className="px-4 py-3 bg-[#F4F0E6] border-b border-[#E7E2D6] space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Project name (e.g. lego_detection)"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-[#DCD6C8] bg-white text-[12px] font-medium text-[#1F2328]"
            />
            <button
              type="button"
              disabled={isBusy || !newName.trim()}
              onClick={() => onSaveAs(newName.trim(), previewSlug)}
              className="px-3 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1F2328] disabled:opacity-45 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5 text-[#F3CC38]" />
              Save Current to Folder
            </button>
            <button
              type="button"
              disabled={isBusy || !newName.trim()}
              onClick={() => onNewProject(newName.trim())}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#FEF6D0] disabled:opacity-45 border border-[#DCD6C8] text-[12px] font-medium text-[#374151] inline-flex items-center gap-1.5"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Blank
            </button>
          </div>
          <div className="text-[10.5px] font-mono text-[#6B7280]">
            Target path: <span className="text-[#1F2328] font-semibold">model_workspace/{TASK_FOLDER_LABEL[currentTask]}/{previewSlug}/</span>
          </div>
        </div>

        {/* Filter tabs */}
        <div className="px-4 py-2 bg-[#FFFDF7] border-b border-[#E7E2D6] flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: `All (${projects.length})` },
            { id: 'classification', label: 'image_classification' },
            { id: 'object_detection', label: 'object_detection' },
            { id: 'semantic_segmentation', label: 'semantic_segmentation' },
            { id: 'pose_estimation', label: 'pose_estimation' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTask(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors ${
                filterTask === tab.id
                  ? 'bg-[#FEF6D0] border-[#D9B126] text-[#1F2328] font-semibold'
                  : 'bg-white border-[#E7E2D6] text-[#4B5563] hover:bg-[#F4F0E6]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Saved projects list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {visibleProjects.length === 0 ? (
            <div className="py-10 text-center space-y-1.5 text-[#6B7280]">
              <FolderOpen className="w-8 h-8 mx-auto opacity-40" />
              <div className="text-[12.5px] font-semibold text-[#374151]">
                No saved projects in this folder yet
              </div>
              <div className="text-[11px]">
                Type a project name above (e.g. <span className="font-mono">lego_detection</span>) and click Save Current to Folder.
              </div>
            </div>
          ) : (
            visibleProjects.map((proj) => {
              const key = `${proj.task}:${proj.slug}`;
              const isActive = proj.task === currentTask && proj.slug === activeProjectSlug;
              const isConfirming = confirmDelete === key;
              const isRenaming = renamingKey === key;
              const candidateSlug = isRenaming ? slugifyModelProjectName(renameValue) : '';
              const hasCollision =
                isRenaming &&
                Boolean(candidateSlug) &&
                candidateSlug !== proj.slug &&
                projects.some((p) => p.task === proj.task && p.slug === candidateSlug);
              return (
                <div
                  key={key}
                  className={`p-3 rounded-xl border bg-white flex flex-wrap items-center justify-between gap-3 ${
                    isActive ? 'border-[#D9B126] ring-1 ring-[#F3CC38]/60 bg-[#FFFDF2]' : 'border-[#E7E2D6]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    {isRenaming ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <input
                            type="text"
                            autoFocus
                            value={renameValue}
                            disabled={isBusy}
                            onChange={(e) => {
                              setRenameValue(e.target.value);
                              if (renameError) setRenameError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSubmitRename(proj);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                handleCancelRename();
                              }
                            }}
                            placeholder="new_project_name"
                            className="flex-1 min-w-[180px] max-w-[340px] px-2.5 py-1 rounded-md border border-[#D9B126] bg-white text-[12px] font-mono font-semibold text-[#1F2328] focus:outline-none focus:ring-2 focus:ring-[#F3CC38]/50"
                          />
                          <button
                            type="button"
                            disabled={isBusy || !candidateSlug || hasCollision}
                            onClick={() => void handleSubmitRename(proj)}
                            className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            title="Confirm rename (Enter)"
                          >
                            <Check className="w-3.5 h-3.5" /> Save
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleCancelRename}
                            className="px-2 py-1 rounded-md border border-[#DCD6C8] bg-white hover:bg-[#F4F0E6] text-[11px] text-[#4B5563]"
                            title="Cancel (Esc)"
                          >
                            Cancel
                          </button>
                        </div>
                        <div className={`text-[10.5px] font-mono ${hasCollision || renameError ? 'text-red-600' : 'text-[#6B7280]'}`}>
                          {renameError
                            ? renameError
                            : hasCollision
                              ? `Conflict: model_workspace/${proj.taskDir}/${candidateSlug}/ already exists.`
                              : `New path: model_workspace/${proj.taskDir}/${candidateSlug || '...'}/`}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-bold text-[#1F2328] truncate">
                            {proj.name}
                          </span>
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#E5CD7B] text-[9.5px] font-mono font-semibold text-[#614A0E] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-2.5 h-2.5" /> Active
                            </span>
                          )}
                          {proj.hasTrainedModel && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[9.5px] font-mono text-emerald-800 inline-flex items-center gap-1">
                              <FileCode2 className="w-2.5 h-2.5" />
                              {proj.modelFilename} ({(proj.modelBytes / 1024).toFixed(1)} KB)
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] font-mono text-[#6B7280] truncate">
                          {proj.relativePath}/
                        </div>
                      </>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-[#4B5563]">
                      <span>{proj.classCount} classes</span>
                      <span>{proj.sampleCount} images</span>
                      <span>{proj.epochsCompleted} epochs</span>
                      {proj.primaryMetricValue !== null && (
                        <span className="font-mono text-emerald-700">
                          {proj.primaryMetricName}: {(proj.primaryMetricValue * 100).toFixed(1)}%
                        </span>
                      )}
                      <span className="text-[#9CA3AF]">
                        {new Date(proj.updatedAt).toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy || isRenaming}
                      onClick={() => handleStartRename(proj)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#FEF6D0] disabled:opacity-45 text-[#374151] text-[11.5px] font-medium inline-flex items-center gap-1"
                      title="Rename project folder and display name"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Rename
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleLog(proj)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11.5px] font-medium inline-flex items-center gap-1 ${
                        logViewer?.key === key
                          ? 'bg-[#FEF6D0] border-[#D9B126] text-[#1F2328]'
                          : 'bg-white border-[#DCD6C8] hover:bg-[#F4F0E6] text-[#374151]'
                      }`}
                      title="Inspect saved logs/build.log"
                    >
                      <FileText className="w-3.5 h-3.5" /> Log
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || isRenaming}
                      onClick={() => onLoadProject(proj.task, proj.slug)}
                      className="px-3 py-1.5 rounded-lg bg-[#F3CC38] hover:bg-[#E7BD22] disabled:opacity-45 text-[#1F2328] text-[11.5px] font-bold inline-flex items-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> Load
                    </button>
                    {isConfirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (logViewer?.key === key) setLogViewer(null);
                            onDeleteProject(proj.task, proj.slug);
                            setConfirmDelete(null);
                          }}
                          className="px-2 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="px-2 py-1.5 rounded-lg border border-[#DCD6C8] bg-white text-[11px] text-[#4B5563]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy || isRenaming}
                        onClick={() => setConfirmDelete(key)}
                        className="p-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-45 text-[#B91C1C]"
                        title="Delete project folder from disk"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Inline Build Log Viewer Drawer */}
        {logViewer && (
          <div className="border-t border-[#DCD6C8] bg-[#1F2328] text-[#F3F4F6] flex flex-col max-h-[210px]">
            <div className="px-3 py-1.5 border-b border-white/10 flex items-center justify-between gap-2 text-[11px]">
              <div className="font-mono truncate text-[#F3CC38]">
                {logViewer.path}
              </div>
              <button
                type="button"
                onClick={() => setLogViewer(null)}
                className="p-0.5 rounded hover:bg-white/10 text-[#D1D5DB]"
                title="Close log viewer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-3 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
              {logViewer.loading ? (
                <span className="text-[#9CA3AF]">Loading build log...</span>
              ) : logViewer.error ? (
                <span className="text-red-300">Error: {logViewer.error}</span>
              ) : (
                logViewer.text
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
