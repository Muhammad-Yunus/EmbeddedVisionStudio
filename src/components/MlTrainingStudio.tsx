import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as tf from '@tensorflow/tfjs';
import {
  Camera,
  Upload,
  Plus,
  Trash2,
  Play,
  Square,
  Cpu,
  Download,
  Rocket,
  CheckCircle2,
  AlertTriangle,
  Sliders,
  Layers,
  Activity,
  Crosshair,
  PersonStanding,
  Image as ImageIcon,
  Zap,
  RefreshCw,
  Share2,
  ShieldCheck,
  Video,
  VideoOff,
  Grid3X3,
  Eraser,
  Paintbrush,
  FolderOpen,
  HardDrive,
  Save,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import {
  BoundingBox,
  ClassLabel,
  CompiledTfliteArtifact,
  DatasetSample,
  EpochMetric,
  EvaluationSummary,
  ImpulseConfig,
  KeypointPoint,
  LivePredictionResult,
  MlTaskType,
  QuantizationMode,
  SKELETON_PRESETS,
  SkeletonPresetId,
  Stm32OptimizationConfig,
} from '../ml/types';
import {
  evaluateWithSimulatedWeights,
  loadImageElement,
  runLiveInference,
  trainRealModel,
} from '../ml/tfTrainer';
import {
  estimateStm32PreTrainingBudget,
  optimizeAndCompileForStm32H7,
} from '../ml/tfliteSerializer';
import { ConnectionMode } from '../types/studio';
import { RoboflowImportPanel } from './RoboflowImportPanel';
import { ModelWorkspaceModal } from './ModelWorkspaceModal';
import {
  deleteModelWorkspaceProject,
  listModelWorkspaceProjects,
  loadModelWorkspaceProject,
  ModelWorkspaceSummary,
  renameModelWorkspaceProject,
  saveModelWorkspaceProject,
  slugifyModelProjectName,
} from '../api/modelWorkspaceApi';

interface MlTrainingStudioProps {
  connectionMode: ConnectionMode;
  liveFrameCanvas: HTMLCanvasElement | null;
  frameVersion: number;
  onLog: (channel: 'system' | 'serial', text: string, direction?: 'info' | 'success' | 'rx' | 'tx' | 'error') => void;
  onDeployTfliteToHardware: (
    artifact: CompiledTfliteArtifact,
    onProgress: (pct: number, stage: string) => void
  ) => Promise<{
    ok: boolean;
    modelPath: string;
    labelsPath: string;
    syncModelPath: string;
    syncLabelsPath: string;
    hasSd: boolean;
    error?: string;
  }>;
  onSyncModelToFlowGraph: (artifact: CompiledTfliteArtifact, labels: string[]) => void;
}

type StudioStep = 'dataset' | 'train' | 'optimize' | 'test';

const CLASS_PALETTE = [
  '#2563EB',
  '#16A34A',
  '#DC2626',
  '#D97706',
  '#7C3AED',
  '#0891B2',
  '#DB2777',
  '#4F46E5',
];

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatMacs(macs: number): string {
  if (macs >= 1e6) return `${(macs / 1e6).toFixed(2)}M`;
  if (macs >= 1e3) return `${(macs / 1e3).toFixed(1)}K`;
  return String(macs);
}

// ============================================================================
// Crisp SVG Line Chart for Real Epoch Training Metrics
// ============================================================================
const MetricLineChart: React.FC<{
  title: string;
  history: EpochMetric[];
  trainKey: 'loss' | 'metric';
  valKey: 'valLoss' | 'valMetric';
  isPercent?: boolean;
}> = ({ title, history, trainKey, valKey, isPercent = false }) => {
  const w = 340;
  const h = 132;
  const padL = 34;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allVals = history.flatMap((e) => [e[trainKey], e[valKey]]).filter((v) => Number.isFinite(v));
  const maxVal = isPercent ? 1 : Math.max(0.1, ...allVals);
  const minVal = 0;

  const toPath = (key: 'loss' | 'valLoss' | 'metric' | 'valMetric') => {
    if (history.length === 0) return '';
    return history
      .map((pt, idx) => {
        const x =
          history.length === 1
            ? padL + plotW / 2
            : padL + (idx / (history.length - 1)) * plotW;
        const clamped = Math.max(minVal, Math.min(maxVal, pt[key]));
        const y = padT + plotH - ((clamped - minVal) / (maxVal - minVal || 1)) * plotH;
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11.5px] font-semibold text-[#1F2328]">{title}</span>
        <div className="flex items-center gap-3 text-[10px] text-[#5F6672]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-[#2563EB] inline-block" /> Train
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-[#D97706] inline-block" /> Val
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[132px] block">
        {[0, 0.5, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          const v = minVal + (maxVal - minVal) * t;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#ECE7DC" strokeWidth="1" />
              <text x={padL - 4} y={y + 3} textAnchor="end" fontSize="8.5" fill="#6B7280" fontFamily="JetBrains Mono, monospace">
                {isPercent ? `${Math.round(v * 100)}%` : v.toFixed(2)}
              </text>
            </g>
          );
        })}
        {history.length === 0 ? (
          <text x={padL + plotW / 2} y={padT + plotH / 2} textAnchor="middle" fontSize="10" fill="#9CA3AF">
            Start training to record real epoch curves
          </text>
        ) : (
          <>
            <path d={toPath(trainKey)} fill="none" stroke="#2563EB" strokeWidth="2" />
            <path d={toPath(valKey)} fill="none" stroke="#D97706" strokeWidth="2" strokeDasharray="4 2" />
          </>
        )}
        <text x={w - padR} y={h - 4} textAnchor="end" fontSize="8.5" fill="#6B7280" fontFamily="JetBrains Mono, monospace">
          {history.length > 0 ? `Epoch ${history[history.length - 1].epoch}` : 'Epoch 0'}
        </text>
      </svg>
    </div>
  );
};

// ============================================================================
// Main Edge ML & TensorFlow Lite Training Studio Component
// ============================================================================
export const MlTrainingStudio: React.FC<MlTrainingStudioProps> = ({
  connectionMode,
  liveFrameCanvas,
  frameVersion,
  onLog,
  onDeployTfliteToHardware,
  onSyncModelToFlowGraph,
}) => {
  const [task, setTask] = useState<MlTaskType>('classification');
  const [step, setStep] = useState<StudioStep>('dataset');
  const [tfBackend, setTfBackend] = useState<string>('initializing');

  // Per-task isolated Classes & Real Dataset Samples (ZERO pre-populated dummy images)
  const [classesByTask, setClassesByTask] = useState<Record<MlTaskType, ClassLabel[]>>({
    classification: [
      { id: 'cls_1', name: 'Class 1', color: CLASS_PALETTE[0] },
      { id: 'cls_2', name: 'Class 2', color: CLASS_PALETTE[1] },
    ],
    object_detection: [
      { id: 'det_1', name: 'Object 1', color: CLASS_PALETTE[0] },
      { id: 'det_2', name: 'Object 2', color: CLASS_PALETTE[1] },
    ],
    semantic_segmentation: [
      { id: 'seg_1', name: 'Target Region', color: CLASS_PALETTE[1] },
      { id: 'seg_2', name: 'Obstacle', color: CLASS_PALETTE[2] },
    ],
    pose_estimation: [],
  });
  const [activeClassByTask, setActiveClassByTask] = useState<Record<MlTaskType, string>>({
    classification: 'cls_1',
    object_detection: 'det_1',
    semantic_segmentation: 'seg_1',
    pose_estimation: '',
  });
  const [samplesByTask, setSamplesByTask] = useState<Record<MlTaskType, DatasetSample[]>>({
    classification: [],
    object_detection: [],
    semantic_segmentation: [],
    pose_estimation: [],
  });

  const classes = classesByTask[task];
  const setClasses = useCallback(
    (updater: React.SetStateAction<ClassLabel[]>) => {
      setClassesByTask((prev) => ({
        ...prev,
        [task]: typeof updater === 'function' ? updater(prev[task]) : updater,
      }));
    },
    [task]
  );

  const activeClassId = activeClassByTask[task];
  const setActiveClassId = useCallback(
    (id: string) => {
      setActiveClassByTask((prev) => ({ ...prev, [task]: id }));
    },
    [task]
  );

  const samples = samplesByTask[task];
  const setSamples = useCallback(
    (updater: React.SetStateAction<DatasetSample[]>) => {
      setSamplesByTask((prev) => ({
        ...prev,
        [task]: typeof updater === 'function' ? updater(prev[task]) : updater,
      }));
    },
    [task]
  );

  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);

  // Interactive Annotation States (Detection BBox drag, Segmentation Mask Brush & Pose Keypoint click)
  const annotatorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [boxDrag, setBoxDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [activeKeypointIdx, setActiveKeypointIdx] = useState<number>(0);
  const [segBrushRadius, setSegBrushRadius] = useState<number>(2);
  const [segEraser, setSegEraser] = useState<boolean>(false);
  const isPaintingMaskRef = useRef<boolean>(false);

  // Webcam Capture State (Dataset Step & Live Test Step)
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamTargetClassId, setWebcamTargetClassId] = useState<string | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const burstTimerRef = useRef<number | null>(null);
  const [isBurstRecording, setIsBurstRecording] = useState(false);

  // Impulse & Training Configuration (Edge Impulse Style)
  const [impulse, setImpulse] = useState<ImpulseConfig>({
    inputSize: 64,
    colorMode: 'RGB',
    alpha: 0.35,
    epochs: 25,
    learningRate: 0.0025,
    batchSize: 8,
    validationSplit: 20,
    augmentFlip: true,
    augmentBrightness: true,
    fomoObjectWeight: 12,
    skeletonPreset: 'upper_body_7',
  });

  // Real Training State
  const [isTraining, setIsTraining] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);
  const [epochHistory, setEpochHistory] = useState<EpochMetric[]>([]);
  const [evaluation, setEvaluation] = useState<EvaluationSummary | null>(null);
  const stopTrainRef = useRef<boolean>(false);
  const trainedModelRef = useRef<tf.LayersModel | null>(null);
  const xValTensorRef = useRef<tf.Tensor4D | null>(null);
  const xCalibTensorRef = useRef<tf.Tensor4D | null>(null);
  const valSamplesRef = useRef<DatasetSample[]>([]);

  // STM32H743 Optimization & Compilation State
  const [optConfig, setOptConfig] = useState<Stm32OptimizationConfig>({
    quantization: 'int8_cmsis_nn',
    perChannelWeights: true,
    calibrateWithDataset: true,
    pruningSparsity: 0.15,
    inputDtype: 'int8',
    alignAxiCacheLines32B: true,
    loadToFb: true,
    modelFilename: 'trained.tflite',
  });
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [compiledArtifact, setCompiledArtifact] = useState<CompiledTfliteArtifact | null>(null);
  const [deployProgress, setDeployProgress] = useState<{ pct: number; stage: string } | null>(null);
  const [lastDeployResult, setLastDeployResult] = useState<{
    ok: boolean;
    syncModelPath: string;
    syncLabelsPath: string;
    hasSd: boolean;
    error?: string;
  } | null>(null);

  // Disk-Backed Model Workspace State (server model_workspace/<task>/<slug>/ — ZERO localStorage/IndexedDB)
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceProjects, setWorkspaceProjects] = useState<ModelWorkspaceSummary[]>([]);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const workspaceBusyRef = useRef(false);
  const [isWorkspaceDirty, setIsWorkspaceDirty] = useState(false);
  const suppressDirtyRef = useRef(true);
  const [activeWorkspaceSlug, setActiveWorkspaceSlug] = useState<string | null>(null);
  const [activeWorkspaceName, setActiveWorkspaceName] = useState<string>('default_project');
  const [workspaceNotice, setWorkspaceNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [isHeaderRenaming, setIsHeaderRenaming] = useState(false);
  const [headerRenameValue, setHeaderRenameValue] = useState('');

  useEffect(() => {
    setIsHeaderRenaming(false);
  }, [task]);

  useEffect(() => {
    if (suppressDirtyRef.current) {
      suppressDirtyRef.current = false;
      return;
    }
    setIsWorkspaceDirty(true);
  }, [classesByTask, samplesByTask, impulse, optConfig, epochHistory, evaluation, compiledArtifact]);

  const TASK_FOLDER_NAMES: Record<MlTaskType, string> = {
    classification: 'image_classification',
    object_detection: 'object_detection',
    semantic_segmentation: 'semantic_segmentation',
    pose_estimation: 'pose_estimation',
  };

  const refreshWorkspaceList = useCallback(async () => {
    setWorkspaceLoading(true);
    try {
      const list = await listModelWorkspaceProjects();
      setWorkspaceProjects(list);
    } catch (err) {
      onLog('system', `Model workspace list failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setWorkspaceLoading(false);
    }
  }, [onLog]);

  useEffect(() => {
    refreshWorkspaceList();
  }, [refreshWorkspaceList]);

  const handleSaveToWorkspace = useCallback(
    async (name: string, slugRaw: string) => {
      if (workspaceBusyRef.current) return;
      const slug = slugifyModelProjectName(slugRaw || name);
      if (!slug) return;
      workspaceBusyRef.current = true;
      setWorkspaceBusy(true);
      setWorkspaceNotice(null);
      try {
        const saved = await saveModelWorkspaceProject({
          task,
          slug,
          name: name.trim() || slug,
          classes: classesByTask[task],
          impulse,
          optConfig,
          samples: samplesByTask[task],
          epochHistory,
          evaluation,
          artifact: compiledArtifact,
        });
        setActiveWorkspaceSlug(saved.slug);
        setActiveWorkspaceName(saved.name);
        setIsWorkspaceDirty(false);
        setWorkspaceNotice({ ok: true, text: `Saved to ${saved.relativePath}/` });
        onLog(
          'system',
          `Saved ML project to ${saved.relativePath}/ (${saved.sampleCount} images, ${saved.classCount} classes${saved.hasTrainedModel ? `, ${saved.modelFilename}` : ''}).`,
          'success'
        );
        await refreshWorkspaceList();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setWorkspaceNotice({ ok: false, text: msg });
        onLog('system', `Save to model_workspace failed: ${msg}`, 'error');
      } finally {
        workspaceBusyRef.current = false;
        setWorkspaceBusy(false);
      }
    },
    [task, classesByTask, samplesByTask, impulse, optConfig, epochHistory, evaluation, compiledArtifact, onLog, refreshWorkspaceList]
  );

  const handleLoadFromWorkspace = useCallback(
    async (loadTask: MlTaskType, slug: string) => {
      if (workspaceBusyRef.current) return;
      workspaceBusyRef.current = true;
      setWorkspaceBusy(true);
      setWorkspaceNotice(null);
      try {
        const loaded = await loadModelWorkspaceProject(loadTask, slug);
        suppressDirtyRef.current = true;
        setTask(loaded.task);
        setClassesByTask((prev) => ({ ...prev, [loaded.task]: loaded.classes }));
        if (loaded.classes.length > 0) {
          setActiveClassByTask((prev) => ({ ...prev, [loaded.task]: loaded.classes[0].id }));
        }
        setSamplesByTask((prev) => ({ ...prev, [loaded.task]: loaded.samples }));
        if (loaded.impulse) setImpulse((prev) => ({ ...prev, ...loaded.impulse }));
        if (loaded.optConfig) setOptConfig((prev) => ({ ...prev, ...loaded.optConfig }));
        setEpochHistory(loaded.epochHistory);
        setEvaluation(loaded.evaluation);
        setCompiledArtifact(loaded.artifact);
        trainedModelRef.current?.dispose();
        trainedModelRef.current = null;
        setSelectedSampleId(loaded.samples[0]?.id ?? null);
        setActiveWorkspaceSlug(loaded.slug);
        setActiveWorkspaceName(loaded.name);
        setIsWorkspaceDirty(false);
        setStep(loaded.artifact ? 'optimize' : loaded.epochHistory.length > 0 ? 'train' : 'dataset');
        setWorkspaceOpen(false);
        setWorkspaceNotice({ ok: true, text: `Loaded ${loaded.relativePath}/` });
        onLog(
          'system',
          `Loaded ML project from ${loaded.relativePath}/ (${loaded.samples.length} images${loaded.artifact ? `, ${loaded.artifact.filename}` : ''}).`,
          'success'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setWorkspaceNotice({ ok: false, text: msg });
        onLog('system', `Load from model_workspace failed: ${msg}`, 'error');
      } finally {
        workspaceBusyRef.current = false;
        setWorkspaceBusy(false);
      }
    },
    [onLog]
  );

  const handleNewWorkspaceProject = useCallback(
    (name: string) => {
      const slug = slugifyModelProjectName(name) || 'new_project';
      const defaultClasses: ClassLabel[] =
        task === 'pose_estimation'
          ? []
          : task === 'semantic_segmentation'
            ? [
                { id: 'seg_1', name: 'Target Region', color: CLASS_PALETTE[1] },
                { id: 'seg_2', name: 'Obstacle', color: CLASS_PALETTE[2] },
              ]
            : [
                { id: `${task}_1`, name: 'Class 1', color: CLASS_PALETTE[0] },
                { id: `${task}_2`, name: 'Class 2', color: CLASS_PALETTE[1] },
              ];
      suppressDirtyRef.current = true;
      setClassesByTask((prev) => ({ ...prev, [task]: defaultClasses }));
      setActiveClassByTask((prev) => ({ ...prev, [task]: defaultClasses[0]?.id ?? '' }));
      setSamplesByTask((prev) => ({ ...prev, [task]: [] }));
      setEpochHistory([]);
      setEvaluation(null);
      setCompiledArtifact(null);
      trainedModelRef.current?.dispose();
      trainedModelRef.current = null;
      setSelectedSampleId(null);
      setActiveWorkspaceSlug(slug);
      setActiveWorkspaceName(name.trim() || slug);
      setIsWorkspaceDirty(true);
      setStep('dataset');
      setWorkspaceOpen(false);
      setWorkspaceNotice({ ok: true, text: `Ready new project: model_workspace/${TASK_FOLDER_NAMES[task]}/${slug}/ (unsaved)` });
    },
    [task]
  );

  const handleRenameWorkspaceProject = useCallback(
    async (
      targetTask: MlTaskType,
      oldSlug: string,
      newName: string,
      newSlug: string
    ): Promise<boolean> => {
      if (workspaceBusyRef.current) return false;
      const safeNewSlug = slugifyModelProjectName(newSlug || newName);
      if (!safeNewSlug) {
        setWorkspaceNotice({ ok: false, text: 'Invalid project name. Use letters, numbers, underscores, or hyphens.' });
        return false;
      }
      const trimmedName = newName.trim() || safeNewSlug;
      workspaceBusyRef.current = true;
      setWorkspaceBusy(true);
      setWorkspaceNotice(null);
      try {
        const renamed = await renameModelWorkspaceProject(targetTask, oldSlug, trimmedName, safeNewSlug);
        if (targetTask === task && oldSlug === activeWorkspaceSlug) {
          setActiveWorkspaceSlug(renamed.slug);
          setActiveWorkspaceName(renamed.name);
        }
        setWorkspaceNotice({ ok: true, text: `Renamed to ${renamed.relativePath}/` });
        onLog(
          'system',
          `Renamed ML project model_workspace/${TASK_FOLDER_NAMES[targetTask]}/${oldSlug}/ -> ${renamed.relativePath}/`,
          'success'
        );
        await refreshWorkspaceList();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setWorkspaceNotice({ ok: false, text: msg });
        onLog('system', `Rename project failed: ${msg}`, 'error');
        return false;
      } finally {
        workspaceBusyRef.current = false;
        setWorkspaceBusy(false);
      }
    },
    [task, activeWorkspaceSlug, onLog, refreshWorkspaceList]
  );

  const handleStartHeaderRename = useCallback(() => {
    setHeaderRenameValue(activeWorkspaceSlug ?? (activeWorkspaceName || ''));
    setIsHeaderRenaming(true);
    setWorkspaceNotice(null);
  }, [activeWorkspaceSlug, activeWorkspaceName]);

  const handleCommitHeaderRename = useCallback(async () => {
    const trimmed = headerRenameValue.trim();
    const nextSlug = slugifyModelProjectName(trimmed);
    if (!nextSlug) {
      setWorkspaceNotice({ ok: false, text: 'Invalid project name. Use letters, numbers, underscores, or hyphens.' });
      return;
    }
    const existsOnDisk = Boolean(
      activeWorkspaceSlug &&
        workspaceProjects.some((p) => p.task === task && p.slug === activeWorkspaceSlug)
    );
    if (existsOnDisk && activeWorkspaceSlug) {
      if (nextSlug === activeWorkspaceSlug && trimmed === activeWorkspaceName) {
        setIsHeaderRenaming(false);
        return;
      }
      const ok = await handleRenameWorkspaceProject(task, activeWorkspaceSlug, trimmed, nextSlug);
      if (ok) {
        setIsHeaderRenaming(false);
      }
    } else {
      setActiveWorkspaceSlug(nextSlug);
      setActiveWorkspaceName(trimmed || nextSlug);
      setIsHeaderRenaming(false);
      setIsWorkspaceDirty(true);
      setWorkspaceNotice({
        ok: true,
        text: `Set project path: model_workspace/${TASK_FOLDER_NAMES[task]}/${nextSlug}/ (unsaved)`,
      });
    }
  }, [
    headerRenameValue,
    activeWorkspaceSlug,
    activeWorkspaceName,
    workspaceProjects,
    task,
    handleRenameWorkspaceProject,
  ]);

  const handleDeleteWorkspaceProject = useCallback(
    async (delTask: MlTaskType, slug: string) => {
      if (workspaceBusyRef.current) return;
      workspaceBusyRef.current = true;
      setWorkspaceBusy(true);
      try {
        await deleteModelWorkspaceProject(delTask, slug);
        if (delTask === task && slug === activeWorkspaceSlug) {
          setActiveWorkspaceSlug(null);
          setIsWorkspaceDirty(false);
        }
        onLog('system', `Deleted model_workspace/${TASK_FOLDER_NAMES[delTask]}/${slug}/ from disk.`, 'info');
        await refreshWorkspaceList();
      } catch (err) {
        onLog('system', `Delete failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        workspaceBusyRef.current = false;
        setWorkspaceBusy(false);
      }
    },
    [task, activeWorkspaceSlug, onLog, refreshWorkspaceList]
  );

  // Live Test State (Step 4 — Teachable Machine Preview Style)
  const [testSource, setTestSource] = useState<'webcam' | 'openmv' | 'upload'>('webcam');
  const [testUseQuantized, setTestUseQuantized] = useState(true);
  const [testMinConf, setTestMinConf] = useState(0.45);
  const [testUploadedUrl, setTestUploadedUrl] = useState<string | null>(null);
  const [livePrediction, setLivePrediction] = useState<LivePredictionResult | null>(null);
  const testCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const testVideoRef = useRef<HTMLVideoElement | null>(null);
  const testStreamRef = useRef<MediaStream | null>(null);
  const [testWebcamRunning, setTestWebcamRunning] = useState(false);

  // Detect real TF.js backend on mount
  useEffect(() => {
    let mounted = true;
    tf.ready().then(() => {
      if (mounted) setTfBackend(tf.getBackend() || 'cpu');
    });
    return () => {
      mounted = false;
    };
  }, []);

  const isMountedRef = useRef(true);
  const trainingRunIdRef = useRef(0);

  // Cleanup camera streams & GPU tensors on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopTrainRef.current = true;
      trainingRunIdRef.current += 1;
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      testStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (burstTimerRef.current) window.clearInterval(burstTimerRef.current);
      trainedModelRef.current?.dispose();
      xValTensorRef.current?.dispose();
      xCalibTensorRef.current?.dispose();
    };
  }, []);

  const stopDatasetWebcam = useCallback(() => {
    if (burstTimerRef.current) {
      window.clearInterval(burstTimerRef.current);
      burstTimerRef.current = null;
    }
    setIsBurstRecording(false);
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    setWebcamActive(false);
  }, []);

  const startDatasetWebcam = useCallback(
    async (forClassId?: string) => {
      if (forClassId) setWebcamTargetClassId(forClassId);
      if (webcamStreamRef.current) {
        setWebcamActive(true);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
          audio: false,
        });
        webcamStreamRef.current = stream;
        setWebcamActive(true);
        requestAnimationFrame(() => {
          if (webcamVideoRef.current) {
            webcamVideoRef.current.srcObject = stream;
            webcamVideoRef.current.play().catch(() => {});
          }
        });
      } catch (err) {
        onLog(
          'system',
          `Webcam access failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [onLog]
  );

  // Sync webcam video element when toggled on
  useEffect(() => {
    if (webcamActive && webcamVideoRef.current && webcamStreamRef.current) {
      webcamVideoRef.current.srcObject = webcamStreamRef.current;
      webcamVideoRef.current.play().catch(() => {});
    }
  }, [webcamActive]);

  const addCapturedSample = useCallback(
    (dataUrl: string, width: number, height: number, source: 'webcam' | 'openmv' | 'upload', targetClassId?: string) => {
      const id = `smp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const next: DatasetSample = {
        id,
        dataUrl,
        width,
        height,
        source,
        classId: task === 'classification' ? targetClassId ?? activeClassId : undefined,
        boxes: task === 'object_detection' ? [] : undefined,
        maskGrid: task === 'semantic_segmentation' ? new Array<number>(32 * 32).fill(0) : undefined,
        maskSize: task === 'semantic_segmentation' ? 32 : undefined,
        keypoints: task === 'pose_estimation' ? [] : undefined,
      };
      setSamples((prev) => [...prev, next]);
      if (task !== 'classification') {
        setSelectedSampleId(id);
        setActiveKeypointIdx(0);
      }
    },
    [task, activeClassId, setSamples]
  );

  const captureFromWebcamNow = useCallback(
    (overrideClassId?: string) => {
      const video = webcamVideoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      addCapturedSample(
        dataUrl,
        canvas.width,
        canvas.height,
        'webcam',
        overrideClassId ?? webcamTargetClassId ?? activeClassId
      );
    },
    [addCapturedSample, webcamTargetClassId, activeClassId]
  );

  const captureFromOpenMVNow = useCallback(
    (overrideClassId?: string) => {
      if (!liveFrameCanvas || connectionMode === 'disconnected' || frameVersion === 0) {
        onLog('system', 'Connect WeAct STM32H743 USB stream before grabbing an OpenMV frame.', 'error');
        return;
      }
      const dataUrl = liveFrameCanvas.toDataURL('image/jpeg', 0.92);
      addCapturedSample(
        dataUrl,
        liveFrameCanvas.width,
        liveFrameCanvas.height,
        'openmv',
        overrideClassId ?? activeClassId
      );
      onLog('system', `Captured real OpenMV STM32H743 frame (${liveFrameCanvas.width}x${liveFrameCanvas.height}) into dataset.`, 'info');
    },
    [liveFrameCanvas, connectionMode, frameVersion, addCapturedSample, activeClassId, onLog]
  );

  const handleUploadFiles = useCallback(
    async (files: FileList | null, targetClassId?: string) => {
      if (!files || files.length === 0) return;
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) continue;
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error ?? new Error('File read error'));
            reader.readAsDataURL(file);
          });
          const img = await loadImageElement(dataUrl);
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            addCapturedSample(dataUrl, img.naturalWidth, img.naturalHeight, 'upload', targetClassId);
          }
        } catch (err) {
          onLog(
            'system',
            `Skipped unreadable image "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
            'error'
          );
        }
      }
    },
    [addCapturedSample, onLog]
  );

  // Switch ML Task cleanly
  const handleSwitchTask = (nextTask: MlTaskType) => {
    if (nextTask === task) return;
    stopTrainRef.current = true;
    trainingRunIdRef.current += 1;
    stopDatasetWebcam();
    setTask(nextTask);
    setStep('dataset');
    setSelectedSampleId(null);
    setEpochHistory([]);
    setEvaluation(null);
    setCompiledArtifact(null);
    setLivePrediction(null);
    setTrainError(null);
    if (trainedModelRef.current) {
      trainedModelRef.current.dispose();
      trainedModelRef.current = null;
    }
    if (xValTensorRef.current) {
      xValTensorRef.current.dispose();
      xValTensorRef.current = null;
    }
    if (xCalibTensorRef.current) {
      xCalibTensorRef.current.dispose();
      xCalibTensorRef.current = null;
    }
    setOptConfig((prev) => ({
      ...prev,
      modelFilename:
        nextTask === 'classification'
          ? 'cls_stm32h7.tflite'
          : nextTask === 'object_detection'
            ? 'fomo_stm32h7.tflite'
            : nextTask === 'semantic_segmentation'
              ? 'seg_stm32h7.tflite'
              : 'pose_stm32h7.tflite',
    }));
  };

  const handleApplyRoboflowImport = useCallback(
    (payload: {
      mode: 'replace' | 'merge';
      targetTask: Extract<MlTaskType, 'classification' | 'object_detection'>;
      classes: ClassLabel[];
      samples: DatasetSample[];
      format: string;
      sourceLabel: string;
    }) => {
      const { mode, targetTask, classes: impClasses, samples: impSamples } = payload;

      if (mode === 'replace') {
        setClassesByTask((prev) => ({
          ...prev,
          [targetTask]: impClasses,
        }));
        setActiveClassByTask((prev) => ({
          ...prev,
          [targetTask]: impClasses[0]?.id ?? prev[targetTask],
        }));
        setSamplesByTask((prev) => ({
          ...prev,
          [targetTask]: impSamples,
        }));
      } else {
        // Merge by normalized class name to avoid duplicate classes
        const existingClasses = classesByTask[targetTask];
        const nextClasses = [...existingClasses];
        const oldIdToMergedId = new Map<string, string>();
        for (const ic of impClasses) {
          const match = nextClasses.find(
            (ec) => ec.name.trim().toLowerCase() === ic.name.trim().toLowerCase()
          );
          if (match) {
            oldIdToMergedId.set(ic.id, match.id);
          } else {
            const added: ClassLabel = {
              ...ic,
              color: CLASS_PALETTE[nextClasses.length % CLASS_PALETTE.length],
            };
            nextClasses.push(added);
            oldIdToMergedId.set(ic.id, added.id);
          }
        }
        const remappedSamples = impSamples.map((s) => ({
          ...s,
          classId: s.classId ? oldIdToMergedId.get(s.classId) ?? s.classId : undefined,
          boxes: s.boxes?.map((b) => ({
            ...b,
            classId: oldIdToMergedId.get(b.classId) ?? b.classId,
          })),
        }));
        setClassesByTask((prev) => ({
          ...prev,
          [targetTask]: nextClasses,
        }));
        setActiveClassByTask((prev) => ({
          ...prev,
          [targetTask]: nextClasses[0]?.id ?? prev[targetTask],
        }));
        setSamplesByTask((prev) => ({
          ...prev,
          [targetTask]: [...prev[targetTask], ...remappedSamples],
        }));
      }

      if (targetTask !== task) {
        stopTrainRef.current = true;
        trainingRunIdRef.current += 1;
        stopDatasetWebcam();
        setTask(targetTask);
        setEpochHistory([]);
        setEvaluation(null);
        setCompiledArtifact(null);
        setLivePrediction(null);
        setTrainError(null);
        setOptConfig((prev) => ({
          ...prev,
          modelFilename:
            targetTask === 'classification' ? 'cls_stm32h7.tflite' : 'fomo_stm32h7.tflite',
        }));
      }
      if (targetTask === 'object_detection' && impSamples.length > 0) {
        setSelectedSampleId(impSamples[0].id);
      }
    },
    [classesByTask, task]
  );

  // Class Management
  const handleAddClass = () => {
    const idx = classes.length + 1;
    const id = `cls_${Date.now()}`;
    const color = CLASS_PALETTE[(idx - 1) % CLASS_PALETTE.length];
    setClasses((prev) => [...prev, { id, name: `Class ${idx}`, color }]);
    setActiveClassId(id);
  };

  const handleRenameClass = (id: string, name: string) => {
    setClasses((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c)));
  };

  const handleDeleteClass = (id: string) => {
    if (classes.length <= 1) return;
    const removedIdx = classes.findIndex((c) => c.id === id);
    setClasses((prev) => prev.filter((c) => c.id !== id));
    setSamples((prev) =>
      prev
        .filter((s) => (task === 'classification' ? s.classId !== id : true))
        .map((s) => {
          if (s.boxes) {
            return { ...s, boxes: s.boxes.filter((b) => b.classId !== id) };
          }
          if (task === 'semantic_segmentation' && s.maskGrid && removedIdx >= 0) {
            const removedCh = removedIdx + 1;
            return {
              ...s,
              maskGrid: s.maskGrid.map((v) =>
                v === removedCh ? 0 : v > removedCh ? v - 1 : v
              ),
            };
          }
          return s;
        })
    );
    if (activeClassId === id) {
      const remaining = classes.find((c) => c.id !== id);
      if (remaining) setActiveClassId(remaining.id);
    }
  };

  // Selected sample for Detection / Pose Interactive Annotator
  const selectedSample = useMemo(
    () => samples.find((s) => s.id === selectedSampleId) ?? samples[0] ?? null,
    [samples, selectedSampleId]
  );

  // Render Interactive Detection / Pose Annotator Canvas
  useEffect(() => {
    if (step !== 'dataset' || task === 'classification') return;
    const canvas = annotatorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!selectedSample) {
      ctx.fillStyle = '#181B20';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Capture from Webcam, OpenMV USB, or Upload images to begin labeling', canvas.width / 2, canvas.height / 2);
      return;
    }

    let cancelled = false;
    loadImageElement(selectedSample.dataUrl).then((img) => {
      if (cancelled) return;
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);

      if (task === 'object_detection') {
        // Subtle FOMO grid guide (H/8 x W/8)
        const grid = Math.ceil(impulse.inputSize / 8);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.lineWidth = 1;
        for (let i = 1; i < grid; i++) {
          const gx = (i / grid) * cw;
          const gy = (i / grid) * ch;
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, ch);
          ctx.moveTo(0, gy);
          ctx.lineTo(cw, gy);
          ctx.stroke();
        }

        // Draw existing bounding boxes + FOMO centroids
        for (const box of selectedSample.boxes ?? []) {
          const cls = classes.find((c) => c.id === box.classId);
          const color = cls?.color ?? '#F3CC38';
          const bx = box.x * cw;
          const by = box.y * ch;
          const bw = box.w * cw;
          const bh = box.h * ch;

          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.fillStyle = `${color}28`;
          ctx.fillRect(bx, by, bw, bh);

          // Centroid dot (what FOMO actually trains on!)
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(bx + bw / 2, by + bh / 2, 4, 0, Math.PI * 2);
          ctx.fill();

          const labelText = cls?.name ?? 'Object';
          ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
          const tw = ctx.measureText(labelText).width + 10;
          ctx.fillStyle = color;
          ctx.fillRect(bx, Math.max(0, by - 18), tw, 18);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(labelText, bx + 5, Math.max(13, by - 5));
        }

        if (boxDrag) {
          const x = Math.min(boxDrag.x0, boxDrag.x1) * cw;
          const y = Math.min(boxDrag.y0, boxDrag.y1) * ch;
          const w = Math.abs(boxDrag.x1 - boxDrag.x0) * cw;
          const h = Math.abs(boxDrag.y1 - boxDrag.y0) * ch;
          ctx.strokeStyle = '#F3CC38';
          ctx.setLineDash([5, 3]);
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, w, h);
          ctx.setLineDash([]);
        }
      } else if (task === 'semantic_segmentation') {
        const maskSize = selectedSample.maskSize ?? 32;
        const mask = selectedSample.maskGrid ?? [];
        const cellW = cw / maskSize;
        const cellH = ch / maskSize;

        // Draw painted pixel segmentation classes as crisp translucent overlay
        for (let r = 0; r < maskSize; r++) {
          for (let c = 0; c < maskSize; c++) {
            const clsVal = mask[r * maskSize + c] ?? 0;
            if (clsVal <= 0) continue;
            const cls = classes[clsVal - 1];
            if (!cls) continue;
            ctx.fillStyle = `${cls.color}88`;
            ctx.fillRect(c * cellW, r * cellH, cellW + 0.6, cellH + 0.6);
          }
        }

        // Subtle FCN output grid guide (S/4)
        const fcnGrid = Math.ceil(impulse.inputSize / 4);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        for (let i = 1; i < fcnGrid; i++) {
          const gx = (i / fcnGrid) * cw;
          const gy = (i / fcnGrid) * ch;
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, ch);
          ctx.moveTo(0, gy);
          ctx.lineTo(cw, gy);
          ctx.stroke();
        }
      } else if (task === 'pose_estimation') {
        const preset = SKELETON_PRESETS[impulse.skeletonPreset];
        const kpMap = new Map<number, KeypointPoint>();
        for (const kp of selectedSample.keypoints ?? []) {
          if (kp.visible) kpMap.set(kp.index, kp);
        }

        // Draw skeleton bones
        ctx.strokeStyle = '#F3CC38';
        ctx.lineWidth = 2.5;
        for (const [a, b] of preset.bones) {
          const pa = kpMap.get(a);
          const pb = kpMap.get(b);
          if (!pa || !pb) continue;
          ctx.beginPath();
          ctx.moveTo(pa.x * cw, pa.y * ch);
          ctx.lineTo(pb.x * cw, pb.y * ch);
          ctx.stroke();
        }

        // Draw keypoints
        for (const [idx, kp] of kpMap.entries()) {
          const px = kp.x * cw;
          const py = kp.y * ch;
          ctx.fillStyle = idx === activeKeypointIdx ? '#DC2626' : '#16A34A';
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(`${idx}:${preset.keypoints[idx] ?? ''}`, px + 8, py + 3);
        }
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [step, task, selectedSample, classes, boxDrag, impulse.inputSize, impulse.skeletonPreset, activeKeypointIdx]);

  const getNormalizedCanvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const paintSegmentationMaskAt = useCallback(
    (normX: number, normY: number) => {
      if (!selectedSample) return;
      const classIdx = classes.findIndex((c) => c.id === activeClassId);
      const paintVal = segEraser ? 0 : classIdx >= 0 ? classIdx + 1 : 1;
      const maskSize = selectedSample.maskSize ?? 32;
      const centerC = Math.floor(normX * maskSize);
      const centerR = Math.floor(normY * maskSize);
      const radius = Math.max(1, segBrushRadius);

      setSamples((prev) =>
        prev.map((s) => {
          if (s.id !== selectedSample.id) return s;
          const nextMask =
            s.maskGrid && s.maskGrid.length === maskSize * maskSize
              ? [...s.maskGrid]
              : new Array<number>(maskSize * maskSize).fill(0);
          for (let dr = -radius + 1; dr <= radius - 1; dr++) {
            for (let dc = -radius + 1; dc <= radius - 1; dc++) {
              if (dr * dr + dc * dc > (radius - 0.35) * (radius - 0.35)) continue;
              const nr = centerR + dr;
              const nc = centerC + dc;
              if (nr < 0 || nr >= maskSize || nc < 0 || nc >= maskSize) continue;
              nextMask[nr * maskSize + nc] = paintVal;
            }
          }
          return { ...s, maskGrid: nextMask, maskSize };
        })
      );
    },
    [selectedSample, classes, activeClassId, segEraser, segBrushRadius, setSamples]
  );

  const handleAnnotatorPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!selectedSample) return;
    const pos = getNormalizedCanvasPos(e);
    if (task === 'object_detection') {
      setBoxDrag({ x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y });
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (task === 'semantic_segmentation') {
      isPaintingMaskRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      paintSegmentationMaskAt(pos.x, pos.y);
    } else if (task === 'pose_estimation') {
      const preset = SKELETON_PRESETS[impulse.skeletonPreset];
      const clampedIdx = Math.min(activeKeypointIdx, preset.keypoints.length - 1);
      setSamples((prev) =>
        prev.map((s) => {
          if (s.id !== selectedSample.id) return s;
          const existing = (s.keypoints ?? []).filter((k) => k.index !== clampedIdx);
          return {
            ...s,
            keypoints: [...existing, { index: clampedIdx, x: pos.x, y: pos.y, visible: true }],
          };
        })
      );
      if (clampedIdx + 1 < preset.keypoints.length) {
        setActiveKeypointIdx(clampedIdx + 1);
      }
    }
  };

  const handleAnnotatorPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getNormalizedCanvasPos(e);
    if (task === 'object_detection' && boxDrag) {
      setBoxDrag((prev) => (prev ? { ...prev, x1: pos.x, y1: pos.y } : null));
    } else if (task === 'semantic_segmentation' && isPaintingMaskRef.current) {
      paintSegmentationMaskAt(pos.x, pos.y);
    }
  };

  const handleAnnotatorPointerUp = () => {
    if (task === 'semantic_segmentation') {
      isPaintingMaskRef.current = false;
      return;
    }
    if (!boxDrag || !selectedSample || task !== 'object_detection') return;
    const x = Math.min(boxDrag.x0, boxDrag.x1);
    const y = Math.min(boxDrag.y0, boxDrag.y1);
    const w = Math.abs(boxDrag.x1 - boxDrag.x0);
    const h = Math.abs(boxDrag.y1 - boxDrag.y0);
    setBoxDrag(null);
    if (w < 0.025 || h < 0.025) return;
    const newBox: BoundingBox = {
      id: `box_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      classId: activeClassId,
      x,
      y,
      w,
      h,
    };
    setSamples((prev) =>
      prev.map((s) =>
        s.id === selectedSample.id ? { ...s, boxes: [...(s.boxes ?? []), newBox] } : s
      )
    );
  };

  // Readiness Check
  const labeledSampleCount = useMemo(() => {
    if (task === 'classification') {
      return samples.filter((s) => s.classId && classes.some((c) => c.id === s.classId)).length;
    }
    if (task === 'object_detection') {
      return samples.filter((s) => (s.boxes?.length ?? 0) > 0).length;
    }
    if (task === 'semantic_segmentation') {
      return samples.filter((s) => (s.maskGrid?.some((v) => v > 0) ?? false)).length;
    }
    return samples.filter((s) => (s.keypoints?.some((k) => k.visible) ?? false)).length;
  }, [samples, classes, task]);

  const populatedClassCount = useMemo(() => {
    if (task === 'classification') {
      return classes.filter((c) => samples.some((s) => s.classId === c.id)).length;
    }
    return classes.length;
  }, [classes, samples, task]);

  const canTrain =
    task === 'classification'
      ? populatedClassCount >= 2 && labeledSampleCount >= 4
      : labeledSampleCount >= 2;

  // Pre-training STM32H7 analytical budget
  const preTrainingBudget = useMemo(() => {
    const preset = SKELETON_PRESETS[impulse.skeletonPreset];
    const numOut =
      task === 'pose_estimation'
        ? preset.keypoints.length
        : task === 'object_detection' || task === 'semantic_segmentation'
          ? classes.length + 1
          : classes.length;
    return estimateStm32PreTrainingBudget(task, impulse, numOut, optConfig.quantization);
  }, [task, impulse, classes.length, optConfig.quantization]);

  // Run REAL TensorFlow.js Training
  const handleStartTraining = async () => {
    if (!canTrain || isTraining) return;
    setTrainError(null);
    setIsTraining(true);
    setEpochHistory([]);
    setEvaluation(null);
    setCompiledArtifact(null);
    stopTrainRef.current = false;

    if (trainedModelRef.current) {
      trainedModelRef.current.dispose();
      trainedModelRef.current = null;
    }
    if (xValTensorRef.current) {
      xValTensorRef.current.dispose();
      xValTensorRef.current = null;
    }
    if (xCalibTensorRef.current) {
      xCalibTensorRef.current.dispose();
      xCalibTensorRef.current = null;
    }

    onLog(
      'system',
      `Starting REAL TensorFlow.js (${tfBackend}) training for ${task} on ${labeledSampleCount} labeled samples (${impulse.inputSize}x${impulse.inputSize} ${impulse.colorMode}, alpha=${impulse.alpha})...`,
      'info'
    );

    const runId = ++trainingRunIdRef.current;

    try {
      const result = await trainRealModel({
        task,
        samples,
        classes,
        impulse,
        stopSignalRef: stopTrainRef,
        onEpoch: (metric) => {
          if (isMountedRef.current && trainingRunIdRef.current === runId) {
            setEpochHistory((prev) => [...prev, metric]);
          }
        },
      });
      if (!isMountedRef.current || trainingRunIdRef.current !== runId) {
        result.model.dispose();
        result.xVal.dispose();
        result.xCalib.dispose();
        return;
      }
      trainedModelRef.current = result.model;
      xValTensorRef.current = result.xVal;
      xCalibTensorRef.current = result.xCalib;
      valSamplesRef.current = result.valSamples;
      setEvaluation(result.evaluation);

      onLog(
        'system',
        `Training complete — ${result.evaluation.primaryMetricName}: ${(result.evaluation.primaryMetricValue * 100).toFixed(1)}% (${result.evaluation.validationSamples} validation samples). Ready for STM32H7 CMSIS-NN optimization.`,
        'success'
      );
    } catch (err) {
      if (!isMountedRef.current || trainingRunIdRef.current !== runId) return;
      const msg = err instanceof Error ? err.message : String(err);
      setTrainError(msg);
      onLog('system', `Training failed: ${msg}`, 'error');
    } finally {
      if (isMountedRef.current && trainingRunIdRef.current === runId) {
        setIsTraining(false);
      }
    }
  };

  // Run REAL STM32H743 Optimization & TFLite v3 FlatBuffer Compilation
  const handleOptimizeAndCompile = async () => {
    const model = trainedModelRef.current;
    if (!model || !evaluation) return;
    setIsOptimizing(true);
    onLog(
      'system',
      `Running STM32H743 optimization pass (${optConfig.quantization}, per-channel=${optConfig.perChannelWeights}, pruning=${Math.round(optConfig.pruningSparsity * 100)}%) & compiling TFLite v3 FlatBuffer...`,
      'info'
    );
    try {
      const preset = SKELETON_PRESETS[impulse.skeletonPreset];
      const labelNames =
        task === 'pose_estimation' ? preset.keypoints : classes.map((c) => c.name);

      const artifact = await optimizeAndCompileForStm32H7({
        model,
        task,
        impulse,
        optConfig,
        labels: labelNames,
        calibrationInputs: xCalibTensorRef.current,
        fp32ValidationScore: evaluation.primaryMetricValue,
        evaluateQuantizedModel: async (simWeights) => {
          if (!xValTensorRef.current) return evaluation.primaryMetricValue;
          return evaluateWithSimulatedWeights(
            model,
            simWeights,
            task,
            xValTensorRef.current,
            valSamplesRef.current,
            classes,
            impulse
          );
        },
      });
      setCompiledArtifact(artifact);
      onLog(
        'system',
        `Compiled verified ${artifact.filename} (${formatKb(artifact.bytes.length)}, magic=${artifact.verifiedHeader.magic} v${artifact.verifiedHeader.schemaVersion}, SRAM arena=${formatKb(artifact.profile.optimizedArenaBytes)}, est. ${artifact.profile.optimizedLatencyMs} ms @ 480MHz CMSIS-NN).`,
        'info'
      );
    } catch (err) {
      onLog(
        'system',
        `Optimization failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      setIsOptimizing(false);
    }
  };

  // Download Real `.tflite` Binary or `labels.txt`
  const handleDownloadBinary = () => {
    if (!compiledArtifact) return;
    const blob = new Blob([new Uint8Array(compiledArtifact.bytes)], {
      type: 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = compiledArtifact.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadLabels = () => {
    if (!compiledArtifact) return;
    const blob = new Blob([compiledArtifact.labelsText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'labels.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeployToStm32 = async () => {
    if (!compiledArtifact) return;
    setLastDeployResult(null);
    setDeployProgress({ pct: 0, stage: 'Checking STM32H743 storage (/sd vs Flash Root)...' });
    try {
      const res = await onDeployTfliteToHardware(compiledArtifact, (pct, stage) => {
        setDeployProgress({ pct, stage });
      });
      setLastDeployResult(res);
    } finally {
      setTimeout(() => setDeployProgress(null), 1200);
    }
  };

  // ============================================================================
  // Step 4: Live Real Inference Loop (Webcam / OpenMV USB / Uploaded Test Image)
  // ============================================================================
  const stopTestWebcam = useCallback(() => {
    testStreamRef.current?.getTracks().forEach((t) => t.stop());
    testStreamRef.current = null;
    setTestWebcamRunning(false);
  }, []);

  const startTestWebcam = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
        audio: false,
      });
      testStreamRef.current = stream;
      setTestWebcamRunning(true);
      requestAnimationFrame(() => {
        if (testVideoRef.current) {
          testVideoRef.current.srcObject = stream;
          testVideoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      onLog('system', `Live test webcam error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [onLog]);

  useEffect(() => {
    if (step !== 'test') {
      stopTestWebcam();
    }
  }, [step, stopTestWebcam]);

  const drawPredictionOverlay = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      cw: number,
      ch: number,
      pred: LivePredictionResult
    ) => {
      if (pred.task === 'object_detection') {
        for (const d of pred.detections) {
          const x = (d.cx - d.w / 2) * cw;
          const y = (d.cy - d.h / 2) * ch;
          const w = d.w * cw;
          const h = d.h * ch;
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 2.2;
          ctx.strokeRect(x, y, w, h);
          ctx.fillStyle = d.color;
          ctx.beginPath();
          ctx.arc(d.cx * cw, d.cy * ch, 4, 0, Math.PI * 2);
          ctx.fill();
          const txt = `${d.name} ${(d.score * 100).toFixed(0)}%`;
          ctx.font = '600 11px "JetBrains Mono", monospace';
          const tw = ctx.measureText(txt).width + 8;
          ctx.fillRect(x, Math.max(0, y - 17), tw, 17);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(txt, x + 4, Math.max(12, y - 4));
        }
      } else if (pred.task === 'semantic_segmentation') {
        const g = pred.gridSize;
        const cellW = cw / g;
        const cellH = ch / g;
        for (let r = 0; r < g; r++) {
          for (let c = 0; c < g; c++) {
            const clsIdx = pred.classIndices[r * g + c];
            if (clsIdx <= 0) continue;
            const cls = classes[clsIdx - 1];
            if (!cls) continue;
            ctx.fillStyle = `${cls.color}88`;
            ctx.fillRect(c * cellW, r * cellH, cellW + 0.6, cellH + 0.6);
          }
        }
      } else if (pred.task === 'pose_estimation') {
        const preset = SKELETON_PRESETS[impulse.skeletonPreset];
        ctx.strokeStyle = '#F3CC38';
        ctx.lineWidth = 2.5;
        for (const [a, b] of preset.bones) {
          const ka = pred.keypoints[a];
          const kb = pred.keypoints[b];
          if (!ka || !kb || ka.score < testMinConf || kb.score < testMinConf) continue;
          ctx.beginPath();
          ctx.moveTo(ka.x * cw, ka.y * ch);
          ctx.lineTo(kb.x * cw, kb.y * ch);
          ctx.stroke();
        }
        for (const kp of pred.keypoints) {
          if (kp.score < testMinConf) continue;
          ctx.fillStyle = '#16A34A';
          ctx.beginPath();
          ctx.arc(kp.x * cw, kp.y * ch, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
    },
    [impulse.skeletonPreset, testMinConf, classes]
  );

  // Live inference loop when in Step 4
  useEffect(() => {
    if (step !== 'test' || !trainedModelRef.current) return;
    let active = true;
    let timerId: number | null = null;

    const runStep = async () => {
      if (!active || !trainedModelRef.current) return;
      const canvas = testCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let sourceEl: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | null = null;
      if (testSource === 'webcam' && testVideoRef.current && testVideoRef.current.videoWidth > 0) {
        sourceEl = testVideoRef.current;
      } else if (testSource === 'openmv' && liveFrameCanvas && connectionMode !== 'disconnected' && frameVersion > 0) {
        sourceEl = liveFrameCanvas;
      } else if (testSource === 'upload' && testUploadedUrl) {
        try {
          sourceEl = await loadImageElement(testUploadedUrl);
        } catch {
          sourceEl = null;
        }
      }

      if (sourceEl) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(sourceEl, 0, 0, canvas.width, canvas.height);
        try {
          const pred = await runLiveInference({
            model: trainedModelRef.current,
            source: sourceEl,
            task,
            classes,
            impulse,
            minConfidence: testMinConf,
            simulatedQuantWeights: testUseQuantized ? compiledArtifact?.simulatedQuantWeights : null,
          });
          if (!active) return;
          drawPredictionOverlay(ctx, canvas.width, canvas.height, pred);
          setLivePrediction(pred);
        } catch {
          // ignore transient resize errors
        }
      } else {
        ctx.fillStyle = '#181B20';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          testSource === 'webcam'
            ? 'Click Start Webcam to run live inference'
            : testSource === 'openmv'
              ? 'Connect WeAct STM32H743 USB stream to test live frames'
              : 'Upload a test image below to run inference',
          canvas.width / 2,
          canvas.height / 2
        );
      }

      if (active && testSource !== 'upload') {
        timerId = window.setTimeout(runStep, 140);
      }
    };

    runStep();
    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [
    step,
    testSource,
    testWebcamRunning,
    testUploadedUrl,
    testUseQuantized,
    testMinConf,
    task,
    classes,
    impulse,
    compiledArtifact,
    liveFrameCanvas,
    connectionMode,
    frameVersion,
    drawPredictionOverlay,
  ]);

  const isHardwareConnected =
    connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl';

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col bg-[#FAFBFD] overflow-hidden">
      {/* Top Edge ML Sub-Header: Task Selector + Edge Impulse Pipeline Steps */}
      <div className="shrink-0 bg-[#FBF9F1] border-b border-[#E6E0D2] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Task Switcher */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSwitchTask('classification')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
              task === 'classification'
                ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                : 'bg-white text-[#374151] border-[#DCD6C8] hover:bg-[#FEF6D0]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Image Classification</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTask('object_detection')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
              task === 'object_detection'
                ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                : 'bg-white text-[#374151] border-[#DCD6C8] hover:bg-[#FEF6D0]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Object Detection (FOMO)</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTask('semantic_segmentation')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
              task === 'semantic_segmentation'
                ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                : 'bg-white text-[#374151] border-[#DCD6C8] hover:bg-[#FEF6D0]'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            <span>Semantic Segmentation</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTask('pose_estimation')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
              task === 'pose_estimation'
                ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                : 'bg-white text-[#374151] border-[#DCD6C8] hover:bg-[#FEF6D0]'
            }`}
          >
            <PersonStanding className="w-3.5 h-3.5" />
            <span>Pose Estimation</span>
          </button>
        </div>

        {/* Center/Right: Guided Pipeline Steps */}
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'dataset', num: '1', label: 'Data & Labels', badge: `${labeledSampleCount}` },
              { id: 'train', num: '2', label: 'Impulse & Train', badge: evaluation ? `${Math.round(evaluation.primaryMetricValue * 100)}%` : undefined },
              { id: 'optimize', num: '3', label: 'STM32H7 Optimize', badge: compiledArtifact ? formatKb(compiledArtifact.bytes.length) : undefined },
              { id: 'test', num: '4', label: 'Live Test', badge: undefined },
            ] as const
          ).map((s) => {
            const active = step === s.id;
            const disabled =
              (s.id === 'optimize' && !trainedModelRef.current && !compiledArtifact) ||
              (s.id === 'test' && !trainedModelRef.current);
            return (
              <button
                key={s.id}
                type="button"
                disabled={disabled}
                onClick={() => setStep(s.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-colors disabled:opacity-40 ${
                  active
                    ? 'bg-[#FEF6D0] border-[#D9B126] text-[#1F2328] font-semibold'
                    : 'bg-white border-[#E6E0D2] text-[#4B5563] hover:bg-[#F5F2EB]'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full text-[10px] font-bold inline-flex items-center justify-center ${
                    active ? 'bg-[#2B2B2E] text-[#F3CC38]' : 'bg-[#ECE7DC] text-[#374151]'
                  }`}
                >
                  {s.num}
                </span>
                <span>{s.label}</span>
                {s.badge && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#1F2328]">
                    {s.badge}
                  </span>
                )}
              </button>
            );
          })}

          <span className="ml-2 px-2 py-1 rounded bg-white border border-[#E6E0D2] font-mono text-[10px] text-[#5F6672]">
            TF.js: {tfBackend}
          </span>
        </div>
      </div>

      {/* Disk-Backed Model Workspace Bar (model_workspace/<task_type>/<project>/) */}
      <div className="shrink-0 bg-[#FBF9F1] border-b border-[#E6E0D2] px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <HardDrive className="w-3.5 h-3.5 text-[#9A6B0A] shrink-0" />
          <div className="flex items-center gap-1 min-w-0 text-[11px] font-mono text-[#4B5563]">
            <span className="truncate shrink-0">
              model_workspace/{TASK_FOLDER_NAMES[task]}/
            </span>
            {isHeaderRenaming ? (
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="text"
                  autoFocus
                  value={headerRenameValue}
                  disabled={workspaceBusy}
                  onChange={(e) => setHeaderRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCommitHeaderRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsHeaderRenaming(false);
                    }
                  }}
                  placeholder="project_name"
                  className="px-1.5 py-0.5 w-[180px] sm:w-[220px] rounded border border-[#D9B126] bg-white text-[11px] font-mono font-semibold text-[#1F2328] focus:outline-none focus:ring-2 focus:ring-[#F3CC38]/50"
                />
                <button
                  type="button"
                  disabled={workspaceBusy}
                  onClick={() => void handleCommitHeaderRename()}
                  className="p-0.5 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white"
                  title="Save project name (Enter)"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={workspaceBusy}
                  onClick={() => setIsHeaderRenaming(false)}
                  className="p-0.5 rounded border border-[#DCD6C8] bg-white hover:bg-[#F4F0E6] text-[#4B5563]"
                  title="Cancel rename (Esc)"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={workspaceBusy}
                onClick={handleStartHeaderRename}
                className="group inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-transparent hover:border-[#E5CD7B] hover:bg-[#FEF6D0]/70 text-[#1F2328] font-semibold truncate max-w-[260px] disabled:opacity-45 transition-colors"
                title="Click to rename model project"
              >
                <span className="truncate">{activeWorkspaceSlug ?? '(unsaved)'}</span>
                <Pencil className="w-2.5 h-2.5 text-[#9A6B0A] opacity-70 group-hover:opacity-100 shrink-0" />
              </button>
            )}
          </div>
          {isWorkspaceDirty && (
            <span
              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 shrink-0"
              title="Changes have not been saved to model_workspace/ yet"
            >
              Unsaved changes
            </span>
          )}
          {workspaceNotice && (
            <span
              className={`text-[10.5px] font-mono px-2 py-0.5 rounded border truncate max-w-[320px] ${
                workspaceNotice.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {workspaceNotice.text}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={workspaceBusy}
            onClick={() => {
              if (activeWorkspaceSlug) {
                handleSaveToWorkspace(activeWorkspaceName, activeWorkspaceSlug);
              } else {
                setWorkspaceOpen(true);
              }
            }}
            className="px-2.5 py-1 rounded-lg bg-[#2B2B2E] hover:bg-[#1F2328] disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1"
            title="Save dataset, annotations, hyperparameters, build logs & compiled model to disk"
          >
            <Save className="w-3 h-3 text-[#F3CC38]" />
            {activeWorkspaceSlug ? 'Save Project' : 'Save As...'}
          </button>
          <button
            type="button"
            disabled={workspaceBusy}
            onClick={() => {
              refreshWorkspaceList();
              setWorkspaceOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#FEF6D0] border border-[#DCD6C8] text-[#1F2328] text-[11px] font-semibold inline-flex items-center gap-1"
            title="Browse, load, create, or delete saved ML projects in model_workspace/"
          >
            <FolderOpen className="w-3 h-3 text-[#9A6B0A]" />
            Workspace ({workspaceProjects.length})
          </button>
        </div>
      </div>

      {/* Main Scrollable Studio Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 studio-dot-grid">
        {/* ================================================================= */}
        {/* STEP 1: DATASET & INTERACTIVE LABELING                            */}
        {/* ================================================================= */}
        {step === 'dataset' && (
          <div className="max-w-[1160px] mx-auto space-y-4">
            {/* Roboflow ZIP / Folder Importer with Strict Validation & Chunked Progress */}
            <RoboflowImportPanel
              currentTask={task}
              palette={CLASS_PALETTE}
              onApplyImport={handleApplyRoboflowImport}
              onLog={onLog}
            />

            {/* Shared Webcam Capture Strip (shown when active) */}
            {webcamActive && (
              <div className="bg-white border border-[#D9B126] rounded-xl p-3 flex flex-wrap items-center gap-4 shadow-xs">
                <div className="w-[210px] h-[140px] rounded-lg overflow-hidden bg-[#181B20] border border-[#2B2B2E] shrink-0">
                  <video
                    ref={webcamVideoRef}
                    muted
                    playsInline
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1 min-w-[220px] space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-[12.5px] font-semibold text-[#1F2328]">
                      Live Webcam Capture
                      {task === 'classification' && webcamTargetClassId && (
                        <span className="ml-2 text-[11px] font-mono text-[#6B7280]">
                          → {classes.find((c) => c.id === webcamTargetClassId)?.name}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={stopDatasetWebcam}
                      className="px-2 py-1 rounded border border-[#DCD6C8] text-[11px] text-[#4B5563] hover:bg-[#F5F2EB] inline-flex items-center gap-1"
                    >
                      <VideoOff className="w-3 h-3" /> Close Camera
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => captureFromWebcamNow()}
                      className="px-3 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#F3CC38]" /> Capture Snapshot
                    </button>
                    <button
                      type="button"
                      onPointerDown={() => {
                        setIsBurstRecording(true);
                        captureFromWebcamNow();
                        burstTimerRef.current = window.setInterval(() => captureFromWebcamNow(), 180);
                      }}
                      onPointerUp={() => {
                        if (burstTimerRef.current) {
                          window.clearInterval(burstTimerRef.current);
                          burstTimerRef.current = null;
                        }
                        setIsBurstRecording(false);
                      }}
                      onPointerLeave={() => {
                        if (burstTimerRef.current) {
                          window.clearInterval(burstTimerRef.current);
                          burstTimerRef.current = null;
                        }
                        setIsBurstRecording(false);
                      }}
                      onPointerCancel={() => {
                        if (burstTimerRef.current) {
                          window.clearInterval(burstTimerRef.current);
                          burstTimerRef.current = null;
                        }
                        setIsBurstRecording(false);
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-[12px] font-semibold inline-flex items-center gap-1.5 select-none ${
                        isBurstRecording
                          ? 'bg-[#DC2626] border-[#B91C1C] text-white'
                          : 'bg-[#FEF6D0] border-[#D9B126] text-[#1F2328] hover:bg-[#FDEBA0]'
                      }`}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      {isBurstRecording ? 'Recording Frames...' : 'Hold to Record Burst'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#6B7280]">
                    Tip: Capture diverse angles & lighting (10–30 samples per class recommended for clean STM32H7 generalization).
                  </p>
                </div>
              </div>
            )}

            {/* TASK A: IMAGE CLASSIFICATION (Teachable Machine Class Cards) */}
            {task === 'classification' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-[14px] font-bold text-[#1F2328]">
                      Image Classification Classes
                    </h2>
                    <p className="text-[11.5px] text-[#6B7280]">
                      Capture real frames from your webcam, connected OpenMV STM32H743 USB video stream, or local images for each class.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddClass}
                      className="px-3 py-1.5 rounded-lg bg-white border border-[#DCD6C8] hover:bg-[#FEF6D0] text-[12px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Class
                    </button>
                    <button
                      type="button"
                      disabled={!canTrain}
                      onClick={() => setStep('train')}
                      className="px-3.5 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-40 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>Next: Impulse &amp; Train</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
                  {classes.map((cls) => {
                    const clsSamples = samples.filter((s) => s.classId === cls.id);
                    return (
                      <div
                        key={cls.id}
                        className="bg-white border border-[#E6E0D2] rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
                      >
                        <div className="px-3.5 py-2.5 bg-[#FBF9F1] border-b border-[#ECE7DC] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: cls.color }}
                            />
                            <input
                              type="text"
                              value={cls.name}
                              onChange={(e) => handleRenameClass(cls.id, e.target.value)}
                              className="bg-transparent font-semibold text-[13px] text-[#1F2328] focus:outline-none focus:bg-white focus:px-1.5 rounded border border-transparent focus:border-[#D9B126] w-full max-w-[200px]"
                            />
                            <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-white border border-[#E6E0D2] text-[#4B5563] shrink-0">
                              {clsSamples.length} samples
                            </span>
                          </div>
                          {classes.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteClass(cls.id)}
                              title="Remove class"
                              className="p-1 rounded hover:bg-[#FEE2E2] text-[#6B7280] hover:text-[#DC2626]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startDatasetWebcam(cls.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FEF6D0] hover:bg-[#FDEBA0] border border-[#E2C24D] text-[11.5px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5"
                            >
                              <Camera className="w-3.5 h-3.5" /> Webcam
                            </button>
                            <button
                              type="button"
                              onClick={() => captureFromOpenMVNow(cls.id)}
                              disabled={connectionMode === 'disconnected' || frameVersion === 0}
                              title="Grab current frame directly from connected OpenMV STM32H743"
                              className="px-2.5 py-1.5 rounded-lg bg-[#E0EEFC] hover:bg-[#CBE2FA] disabled:opacity-45 border border-[#9EC3EC] text-[11.5px] font-semibold text-[#1D3E63] inline-flex items-center gap-1.5"
                            >
                              <Cpu className="w-3.5 h-3.5" /> Grab OpenMV Frame
                            </button>
                            <label className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F5F2EB] border border-[#DCD6C8] text-[11.5px] font-medium text-[#374151] inline-flex items-center gap-1.5 cursor-pointer">
                              <Upload className="w-3.5 h-3.5" /> Upload Images
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                className="hidden"
                                onChange={(e) => {
                                  handleUploadFiles(e.target.files, cls.id);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>

                          {clsSamples.length === 0 ? (
                            <div className="h-[74px] rounded-lg border border-dashed border-[#DCD6C8] bg-[#FAFBFD] flex items-center justify-center text-[11px] text-[#9CA3AF]">
                              No real samples captured yet — use Webcam, OpenMV USB, or Upload
                            </div>
                          ) : (
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(58px,1fr))] gap-1.5 max-h-[180px] overflow-y-auto pr-1">
                              {clsSamples.map((s) => (
                                <div
                                  key={s.id}
                                  className="relative group h-14 rounded-md overflow-hidden border border-[#DCD6C8] bg-[#181B20]"
                                >
                                  <img src={s.dataUrl} alt={cls.name} className="w-full h-full object-cover" />
                                  <button
                                    type="button"
                                    title="Remove sample"
                                    onClick={() => setSamples((prev) => prev.filter((x) => x.id !== s.id))}
                                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 flex items-center justify-center text-[10px] leading-none transition-opacity"
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TASK B, C & D: OBJECT DETECTION (FOMO), SEMANTIC SEGMENTATION & POSE ESTIMATION INTERACTIVE LABELING */}
            {(task === 'object_detection' || task === 'semantic_segmentation' || task === 'pose_estimation') && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left Column: Capture + Labels / Brush / Skeleton Queue */}
                <div className="lg:col-span-4 space-y-3">
                  <div className="bg-white border border-[#E6E0D2] rounded-xl p-3 space-y-2.5">
                    <div className="text-[12.5px] font-bold text-[#1F2328]">
                      1. Acquire Real Frames
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => startDatasetWebcam()}
                        className="px-2.5 py-1.5 rounded-lg bg-[#FEF6D0] hover:bg-[#FDEBA0] border border-[#E2C24D] text-[11.5px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5"
                      >
                        <Camera className="w-3.5 h-3.5" /> Webcam
                      </button>
                      <button
                        type="button"
                        onClick={() => captureFromOpenMVNow()}
                        disabled={connectionMode === 'disconnected' || frameVersion === 0}
                        className="px-2.5 py-1.5 rounded-lg bg-[#E0EEFC] hover:bg-[#CBE2FA] disabled:opacity-45 border border-[#9EC3EC] text-[11.5px] font-semibold text-[#1D3E63] inline-flex items-center gap-1.5"
                      >
                        <Cpu className="w-3.5 h-3.5" /> OpenMV Frame
                      </button>
                      <label className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F5F2EB] border border-[#DCD6C8] text-[11.5px] font-medium text-[#374151] inline-flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" /> Upload
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            handleUploadFiles(e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {task === 'object_detection' || task === 'semantic_segmentation' ? (
                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-bold text-[#1F2328]">
                          {task === 'object_detection' ? '2. Active Object Class' : '2. Mask Brush & Classes'}
                        </span>
                        <button
                          type="button"
                          onClick={handleAddClass}
                          className="text-[11px] font-semibold text-[#1F2328] hover:underline inline-flex items-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" /> Add Label
                        </button>
                      </div>

                      {task === 'semantic_segmentation' && (
                        <div className="space-y-2 pb-2 border-b border-[#ECE7DC]">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSegEraser(false)}
                              className={`flex-1 px-2 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 ${
                                !segEraser
                                  ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                                  : 'bg-[#FAFBFD] text-[#4B5563] border-[#DCD6C8]'
                              }`}
                            >
                              <Paintbrush className="w-3 h-3" /> Paint Class
                            </button>
                            <button
                              type="button"
                              onClick={() => setSegEraser(true)}
                              className={`flex-1 px-2 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 ${
                                segEraser
                                  ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                                  : 'bg-[#FAFBFD] text-[#4B5563] border-[#DCD6C8]'
                              }`}
                            >
                              <Eraser className="w-3 h-3" /> Eraser (BG)
                            </button>
                          </div>
                          <label className="block space-y-1 text-[11px]">
                            <div className="flex justify-between">
                              <span className="text-[#5F6672]">Brush Radius</span>
                              <span className="font-mono font-semibold text-[#1F2328]">{segBrushRadius} cells</span>
                            </div>
                            <input
                              type="range"
                              min={1}
                              max={5}
                              value={segBrushRadius}
                              onChange={(e) => setSegBrushRadius(Number(e.target.value))}
                              className="w-full accent-[#2B2B2E]"
                            />
                          </label>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        {classes.map((cls, idx) => (
                          <div
                            key={cls.id}
                            onClick={() => {
                              setActiveClassId(cls.id);
                              if (task === 'semantic_segmentation') setSegEraser(false);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                              activeClassId === cls.id && !segEraser
                                ? 'bg-[#FEF6D0] border-[#D9B126]'
                                : 'bg-[#FAFBFD] border-[#ECE7DC]'
                            }`}
                          >
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: cls.color }} />
                              {task === 'semantic_segmentation' && (
                                <span className="font-mono text-[10px] text-[#6B7280] shrink-0">#{idx + 1}</span>
                              )}
                              <input
                                type="text"
                                value={cls.name}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => handleRenameClass(cls.id, e.target.value)}
                                className="bg-transparent text-[12px] font-medium text-[#1F2328] focus:outline-none w-full"
                              />
                            </div>
                            {classes.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteClass(cls.id);
                                }}
                                className="text-[#9CA3AF] hover:text-[#DC2626]"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3 space-y-2">
                      <div className="text-[12px] font-bold text-[#1F2328]">
                        2. Skeleton Preset &amp; Keypoint Order
                      </div>
                      <select
                        value={impulse.skeletonPreset}
                        onChange={(e) => {
                          setImpulse((p) => ({ ...p, skeletonPreset: e.target.value as SkeletonPresetId }));
                          setActiveKeypointIdx(0);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] text-[12px] font-medium"
                      >
                        {Object.values(SKELETON_PRESETS).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-1 max-h-[168px] overflow-y-auto pt-1">
                        {SKELETON_PRESETS[impulse.skeletonPreset].keypoints.map((kpName, idx) => {
                          const placed = selectedSample?.keypoints?.some((k) => k.index === idx && k.visible);
                          return (
                            <button
                              key={kpName}
                              type="button"
                              onClick={() => setActiveKeypointIdx(idx)}
                              className={`px-2 py-1 rounded text-left text-[11px] font-mono border flex items-center justify-between ${
                                activeKeypointIdx === idx
                                  ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                                  : placed
                                    ? 'bg-[#ECFDF4] text-[#14532D] border-[#A7F3D0]'
                                    : 'bg-[#FAFBFD] text-[#4B5563] border-[#ECE7DC]'
                              }`}
                            >
                              <span className="truncate">{idx}. {kpName}</span>
                              {placed && <span>✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Labeling Queue Thumbnails */}
                  <div className="bg-white border border-[#E6E0D2] rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="font-bold text-[#1F2328]">
                        Labeling Queue ({samples.length})
                      </span>
                      <span className="font-mono text-[#16A34A]">{labeledSampleCount} labeled</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 max-h-[170px] overflow-y-auto">
                      {samples.map((s) => {
                        const paintedCells = s.maskGrid ? s.maskGrid.filter((v) => v > 0).length : 0;
                        const maskTotal = s.maskGrid?.length || 1024;
                        const count =
                          task === 'object_detection'
                            ? s.boxes?.length ?? 0
                            : task === 'semantic_segmentation'
                              ? paintedCells
                              : s.keypoints?.filter((k) => k.visible).length ?? 0;
                        const badgeLabel =
                          task === 'semantic_segmentation'
                            ? paintedCells > 0
                              ? `${Math.max(1, Math.round((paintedCells / maskTotal) * 100))}%`
                              : '0%'
                            : String(count);
                        const active = selectedSample?.id === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setSelectedSampleId(s.id);
                              setActiveKeypointIdx(0);
                            }}
                            className={`relative aspect-square rounded-lg overflow-hidden border-2 ${
                              active ? 'border-[#D9B126]' : 'border-[#E6E0D2]'
                            }`}
                          >
                            <img src={s.dataUrl} alt="sample" className="w-full h-full object-cover" />
                            <span
                              className={`absolute bottom-0.5 right-0.5 px-1 rounded text-[9px] font-mono font-bold ${
                                count > 0 ? 'bg-[#16A34A] text-white' : 'bg-black/65 text-[#F3CC38]'
                              }`}
                            >
                              {badgeLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right Column: Interactive Canvas Annotator */}
                <div className="lg:col-span-8 bg-white border border-[#E6E0D2] rounded-xl p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-bold text-[#1F2328]">
                        {task === 'object_detection'
                          ? 'Interactive FOMO Bounding-Box Annotator'
                          : task === 'semantic_segmentation'
                            ? 'Interactive Pixel Mask Brush Annotator (FCN-Micro S/4)'
                            : 'Interactive Skeleton Keypoint Annotator'}
                      </div>
                      <div className="text-[11px] text-[#6B7280]">
                        {task === 'object_detection'
                          ? 'Click and drag across an object to draw a box. FOMO trains directly on object centroids over the S/8 spatial grid.'
                          : task === 'semantic_segmentation'
                            ? `Drag across the image to paint ${segEraser ? 'Background (Eraser)' : classes.find((c) => c.id === activeClassId)?.name ?? 'Target'} pixels. Trains an STM32H7-native S/4 dense segmentation mask matching OpenMV net.segment().`
                            : `Click on the image to place keypoint #${activeKeypointIdx} (${SKELETON_PRESETS[impulse.skeletonPreset].keypoints[activeKeypointIdx] ?? 'Done'}).`}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!canTrain}
                      onClick={() => setStep('train')}
                      className="px-3.5 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-40 text-white text-[12px] font-semibold shrink-0"
                    >
                      Next: Impulse &amp; Train
                    </button>
                  </div>

                  <div className="relative rounded-xl overflow-hidden border border-[#DCD6C8] bg-[#181B20] flex items-center justify-center">
                    <canvas
                      ref={annotatorCanvasRef}
                      width={640}
                      height={420}
                      onPointerDown={handleAnnotatorPointerDown}
                      onPointerMove={handleAnnotatorPointerMove}
                      onPointerUp={handleAnnotatorPointerUp}
                      onPointerLeave={handleAnnotatorPointerUp}
                      onPointerCancel={handleAnnotatorPointerUp}
                      className="w-full max-h-[420px] object-contain cursor-crosshair select-none touch-none"
                    />
                  </div>

                  {selectedSample && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#ECE7DC]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {task === 'object_detection' &&
                          (selectedSample.boxes ?? []).map((b) => {
                            const cls = classes.find((c) => c.id === b.classId);
                            return (
                              <span
                                key={b.id}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FBF9F1] border border-[#E6E0D2] text-[11px] font-mono"
                              >
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cls?.color ?? '#2563EB' }} />
                                {cls?.name} ({Math.round(b.w * 100)}×{Math.round(b.h * 100)}%)
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSamples((prev) =>
                                      prev.map((s) =>
                                        s.id === selectedSample.id
                                          ? { ...s, boxes: (s.boxes ?? []).filter((x) => x.id !== b.id) }
                                          : s
                                      )
                                    )
                                  }
                                  className="text-[#DC2626] font-bold"
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                        {task === 'semantic_segmentation' && (
                          <button
                            type="button"
                            onClick={() => {
                              const sz = selectedSample.maskSize ?? 32;
                              setSamples((prev) =>
                                prev.map((s) =>
                                  s.id === selectedSample.id
                                    ? { ...s, maskGrid: new Array<number>(sz * sz).fill(0) }
                                    : s
                                )
                              );
                            }}
                            className="px-2.5 py-1 rounded border border-[#DCD6C8] text-[11px] text-[#4B5563] hover:bg-[#F5F2EB]"
                          >
                            Clear Mask on Frame
                          </button>
                        )}
                        {task === 'pose_estimation' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSamples((prev) =>
                                prev.map((s) =>
                                  s.id === selectedSample.id ? { ...s, keypoints: [] } : s
                                )
                              );
                              setActiveKeypointIdx(0);
                            }}
                            className="px-2.5 py-1 rounded border border-[#DCD6C8] text-[11px] text-[#4B5563] hover:bg-[#F5F2EB]"
                          >
                            Clear Keypoints on Frame
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSamples((prev) => prev.filter((s) => s.id !== selectedSample.id));
                          setSelectedSampleId(null);
                        }}
                        className="px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Delete Frame
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 2: IMPULSE DESIGN & REAL TENSORFLOW.JS TRAINING              */}
        {/* ================================================================= */}
        {step === 'train' && (
          <div className="max-w-[1160px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Edge Impulse Architecture & Hyperparameters */}
            <div className="lg:col-span-5 space-y-3.5">
              <div className="bg-white border border-[#E6E0D2] rounded-xl p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#1F2328]">
                  <Sliders className="w-4 h-4 text-[#C99616]" />
                  <span>Impulse Design (STM32H743 CMSIS-NN Native)</span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">Input Resolution</span>
                    <select
                      value={impulse.inputSize}
                      onChange={(e) =>
                        setImpulse((p) => ({ ...p, inputSize: Number(e.target.value) as ImpulseConfig['inputSize'] }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    >
                      <option value={48}>48 × 48 (Ultra-Fast)</option>
                      <option value={64}>64 × 64 (Balanced H7)</option>
                      <option value={96}>96 × 96 (FOMO Standard)</option>
                      <option value={128}>128 × 128 (High Detail)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">Color Depth</span>
                    <select
                      value={impulse.colorMode}
                      onChange={(e) =>
                        setImpulse((p) => ({ ...p, colorMode: e.target.value as 'RGB' | 'GRAYSCALE' }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    >
                      <option value="RGB">RGB (3 ch — RGB565)</option>
                      <option value="GRAYSCALE">Grayscale (1 ch — 3× Less RAM)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">MobileNet Width Alpha</span>
                    <select
                      value={impulse.alpha}
                      onChange={(e) =>
                        setImpulse((p) => ({ ...p, alpha: Number(e.target.value) as ImpulseConfig['alpha'] }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    >
                      <option value={0.25}>α = 0.25 (Micro SRAM)</option>
                      <option value={0.35}>α = 0.35 (STM32H7 Sweet Spot)</option>
                      <option value={0.5}>α = 0.50 (Higher Capacity)</option>
                      <option value={1.0}>α = 1.00 (Full Width)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">Epochs</span>
                    <input
                      type="number"
                      min={5}
                      max={150}
                      value={impulse.epochs}
                      onChange={(e) =>
                        setImpulse((p) => ({ ...p, epochs: Math.max(5, Math.min(150, Number(e.target.value) || 20)) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">Learning Rate</span>
                    <input
                      type="number"
                      step={0.0005}
                      min={0.0001}
                      max={0.05}
                      value={impulse.learningRate}
                      onChange={(e) =>
                        setImpulse((p) => ({ ...p, learningRate: Number(e.target.value) || 0.002 }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[#5F6672] font-medium">Batch Size</span>
                    <select
                      value={impulse.batchSize}
                      onChange={(e) => setImpulse((p) => ({ ...p, batchSize: Number(e.target.value) }))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[12px]"
                    >
                      <option value={4}>4</option>
                      <option value={8}>8</option>
                      <option value={16}>16</option>
                      <option value={32}>32</option>
                    </select>
                  </label>
                </div>

                {task === 'object_detection' && (
                  <label className="block space-y-1 text-[11.5px]">
                    <div className="flex justify-between">
                      <span className="text-[#5F6672] font-medium">FOMO Object Cell Weight</span>
                      <span className="font-mono font-semibold text-[#1F2328]">{impulse.fomoObjectWeight}×</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={40}
                      value={impulse.fomoObjectWeight}
                      onChange={(e) => setImpulse((p) => ({ ...p, fomoObjectWeight: Number(e.target.value) }))}
                      className="w-full accent-[#2B2B2E]"
                    />
                  </label>
                )}

                <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-[#ECE7DC] text-[11.5px]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={impulse.augmentFlip}
                      onChange={(e) => setImpulse((p) => ({ ...p, augmentFlip: e.target.checked }))}
                      className="accent-[#2B2B2E]"
                    />
                    <span>Horizontal Flip Aug</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={impulse.augmentBrightness}
                      onChange={(e) => setImpulse((p) => ({ ...p, augmentBrightness: e.target.checked }))}
                      className="accent-[#2B2B2E]"
                    />
                    <span>Brightness Jitter (±8%)</span>
                  </label>
                </div>
              </div>

              {/* Pre-Training STM32H743 Hardware Budget Preview */}
              <div className="bg-[#FBF9F1] border border-[#E6E0D2] rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-[#1F2328] inline-flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#C99616]" />
                    STM32H743 Feasibility Estimate (INT8 CMSIS-NN)
                  </span>
                  <span
                    className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded ${
                      preTrainingBudget.fitsSram
                        ? 'bg-[#DCFCE7] text-[#166534]'
                        : 'bg-[#FEE2E2] text-[#991B1B]'
                    }`}
                  >
                    {preTrainingBudget.fitsSram ? 'FITS AXI SRAM' : 'EXCEEDS SRAM'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                  <div className="bg-white rounded-lg p-2 border border-[#ECE7DC]">
                    <div className="text-[9.5px] text-[#6B7280]">Est. Arena RAM</div>
                    <div className="font-bold text-[#1F2328]">{preTrainingBudget.estimatedArenaKb} KB</div>
                  </div>
                  <div className="bg-white rounded-lg p-2 border border-[#ECE7DC]">
                    <div className="text-[9.5px] text-[#6B7280]">Est. Flash</div>
                    <div className="font-bold text-[#1F2328]">{preTrainingBudget.estimatedFlashKb} KB</div>
                  </div>
                  <div className="bg-white rounded-lg p-2 border border-[#ECE7DC]">
                    <div className="text-[9.5px] text-[#6B7280]">480MHz Latency</div>
                    <div className="font-bold text-[#1F2328]">{preTrainingBudget.estimatedLatencyMs} ms</div>
                  </div>
                </div>
              </div>

              {/* Train Action Button */}
              {trainError && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11.5px]">
                  {trainError}
                </div>
              )}

              <div className="flex items-center gap-2">
                {!isTraining ? (
                  <button
                    type="button"
                    disabled={!canTrain}
                    onClick={handleStartTraining}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-40 text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <Play className="w-4 h-4 text-[#F3CC38]" />
                    <span>Start Real TF.js Training ({labeledSampleCount} samples)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      stopTrainRef.current = true;
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    <span>Stop Training (Epoch {epochHistory.length}/{impulse.epochs})</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right: Real Live Training Curves & Post-Training Validation Diagnostics */}
            <div className="lg:col-span-7 space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <MetricLineChart
                  title="Training & Validation Loss"
                  history={epochHistory}
                  trainKey="loss"
                  valKey="valLoss"
                />
                <MetricLineChart
                  title={task === 'pose_estimation' ? 'Heatmap Convergence Score' : 'Accuracy'}
                  history={epochHistory}
                  trainKey="metric"
                  valKey="valMetric"
                  isPercent
                />
              </div>

              {/* Live Epoch Telemetry Strip */}
              <div className="bg-white border border-[#E6E0D2] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
                <div>
                  <span className="text-[#6B7280]">Status: </span>
                  <span className="font-semibold text-[#1F2328]">
                    {isTraining
                      ? `Training Epoch ${epochHistory.length + 1}/${impulse.epochs}...`
                      : evaluation
                        ? 'Model Trained'
                        : 'Ready'}
                  </span>
                </div>
                {epochHistory.length > 0 && (
                  <>
                    <div>
                      <span className="text-[#6B7280]">Loss: </span>
                      <span className="font-semibold text-[#2563EB]">
                        {epochHistory[epochHistory.length - 1].loss.toFixed(4)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B7280]">Val Loss: </span>
                      <span className="font-semibold text-[#D97706]">
                        {epochHistory[epochHistory.length - 1].valLoss.toFixed(4)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B7280]">Step Time: </span>
                      <span className="font-semibold text-[#1F2328]">
                        {epochHistory[epochHistory.length - 1].durationMs} ms/ep
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Real Validation Summary & Confusion Matrix */}
              {evaluation && (
                <div className="bg-white border border-[#E6E0D2] rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                      <span className="text-[13px] font-bold text-[#1F2328]">
                        Validation Results ({evaluation.validationSamples} held-out samples)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep('optimize')}
                      className="px-3 py-1.5 rounded-lg bg-[#F3CC38] hover:bg-[#E7BD22] text-[#1F2328] text-[12px] font-bold inline-flex items-center gap-1.5"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>Optimize for STM32H7 →</span>
                    </button>
                  </div>

                  {evaluation.task === 'classification' && evaluation.confusionMatrix && evaluation.classNames && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] font-mono border-collapse">
                        <thead>
                          <tr className="bg-[#FBF9F1] text-[#5F6672]">
                            <th className="p-1.5 border border-[#ECE7DC] text-left">True \ Pred</th>
                            {evaluation.classNames.map((n) => (
                              <th key={n} className="p-1.5 border border-[#ECE7DC] text-center">
                                {n}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {evaluation.confusionMatrix.map((row, rIdx) => (
                            <tr key={rIdx}>
                              <td className="p-1.5 border border-[#ECE7DC] font-semibold bg-[#FBF9F1]">
                                {evaluation.classNames![rIdx]}
                              </td>
                              {row.map((val, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`p-1.5 border border-[#ECE7DC] text-center font-bold ${
                                    rIdx === cIdx && val > 0
                                      ? 'bg-[#DCFCE7] text-[#166534]'
                                      : val > 0
                                        ? 'bg-[#FEE2E2] text-[#991B1B]'
                                        : 'text-[#9CA3AF]'
                                  }`}
                                >
                                  {val}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {evaluation.task === 'object_detection' && (
                    <div className="grid grid-cols-3 gap-2.5 font-mono text-[11.5px]">
                      <div className="p-2.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC]">
                        <div className="text-[10px] text-[#6B7280]">Precision</div>
                        <div className="text-[16px] font-bold text-[#1F2328]">
                          {((evaluation.precision ?? 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC]">
                        <div className="text-[10px] text-[#6B7280]">Recall</div>
                        <div className="text-[16px] font-bold text-[#1F2328]">
                          {((evaluation.recall ?? 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#ECFDF4] border border-[#A7F3D0]">
                        <div className="text-[10px] text-[#166534]">FOMO F1 Score</div>
                        <div className="text-[16px] font-bold text-[#166534]">
                          {((evaluation.f1Score ?? 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  )}

                  {evaluation.task === 'semantic_segmentation' && (
                    <div className="space-y-2.5 font-mono text-[11.5px]">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="p-2.5 rounded-lg bg-[#ECFDF4] border border-[#A7F3D0]">
                          <div className="text-[10px] text-[#166534]">Mean IoU (mIoU)</div>
                          <div className="text-[16px] font-bold text-[#166534]">
                            {((evaluation.meanIoU ?? 0) * 100).toFixed(1)}%
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC]">
                          <div className="text-[10px] text-[#6B7280]">Pixel Accuracy</div>
                          <div className="text-[16px] font-bold text-[#1F2328]">
                            {((evaluation.pixelAccuracy ?? 0) * 100).toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      {evaluation.perClassIoU && evaluation.perClassIoU.length > 0 && (
                        <div className="space-y-1">
                          {evaluation.perClassIoU.map((c) => (
                            <div
                              key={c.classId}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FAFBFD] border border-[#ECE7DC] flex items-center justify-between"
                            >
                              <span className="inline-flex items-center gap-2 font-semibold text-[#1F2328]">
                                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                                {c.name}
                              </span>
                              <span className="text-[#4B5563]">
                                IoU {(c.iou * 100).toFixed(1)}% ({c.pixels} cells)
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {evaluation.task === 'pose_estimation' && (
                    <div className="grid grid-cols-2 gap-2.5 font-mono text-[11.5px]">
                      <div className="p-2.5 rounded-lg bg-[#ECFDF4] border border-[#A7F3D0]">
                        <div className="text-[10px] text-[#166534]">PCK@12% Accuracy</div>
                        <div className="text-[16px] font-bold text-[#166534]">
                          {((evaluation.pck10 ?? 0) * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC]">
                        <div className="text-[10px] text-[#6B7280]">Mean Keypoint Error</div>
                        <div className="text-[16px] font-bold text-[#1F2328]">
                          {evaluation.meanPixelError ?? 0} px (on {impulse.inputSize}px grid)
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 3: STM32H743 CMSIS-NN OPTIMIZATION & TFLITE COMPILER         */}
        {/* ================================================================= */}
        {step === 'optimize' && (
          <div className="max-w-[1160px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Optimization Pipeline Controls */}
            <div className="lg:col-span-5 space-y-3.5">
              <div className="bg-white border border-[#E6E0D2] rounded-xl p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#1F2328]">
                  <Zap className="w-4 h-4 text-[#C99616]" />
                  <span>STM32H743 Hardware Acceleration Pipeline</span>
                </div>

                {/* Quantization Target */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#5F6672] uppercase tracking-wider">
                    Quantization &amp; Accelerator Target
                  </div>
                  {(
                    [
                      {
                        id: 'int8_cmsis_nn',
                        title: 'INT8 Full Integer (ARM CMSIS-NN SIMD)',
                        desc: 'Uses Cortex-M7 __SMLAD 2×16-bit SIMD MACs, 4× smaller Flash & SRAM.',
                      },
                      {
                        id: 'fp16_fpu',
                        title: 'FP16 Weight Compression (Cortex-M7 FPUv5)',
                        desc: 'IEEE-754 half-precision Flash storage with FP32 FPU execution.',
                      },
                      {
                        id: 'fp32',
                        title: 'FP32 Unoptimized Baseline',
                        desc: 'Reference 32-bit floats for accuracy benchmarking.',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setOptConfig((p) => ({ ...p, quantization: opt.id as QuantizationMode }))
                      }
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                        optConfig.quantization === opt.id
                          ? 'bg-[#FEF6D0] border-[#D9B126]'
                          : 'bg-[#FAFBFD] border-[#ECE7DC] hover:bg-[#F5F2EB]'
                      }`}
                    >
                      <div className="text-[12px] font-bold text-[#1F2328]">{opt.title}</div>
                      <div className="text-[10.5px] text-[#5F6672] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>

                {/* Low-level STM32H7 Tuning */}
                <div className="space-y-2 pt-2 border-t border-[#ECE7DC] text-[11.5px]">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#1F2328]">Per-Channel Symmetric Weights (CMSIS-NN)</span>
                    <input
                      type="checkbox"
                      checked={optConfig.perChannelWeights}
                      disabled={optConfig.quantization !== 'int8_cmsis_nn'}
                      onChange={(e) =>
                        setOptConfig((p) => ({ ...p, perChannelWeights: e.target.checked }))
                      }
                      className="accent-[#2B2B2E]"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#1F2328]">Representative Dataset Activation Calibration</span>
                    <input
                      type="checkbox"
                      checked={optConfig.calibrateWithDataset}
                      disabled={optConfig.quantization !== 'int8_cmsis_nn'}
                      onChange={(e) =>
                        setOptConfig((p) => ({ ...p, calibrateWithDataset: e.target.checked }))
                      }
                      className="accent-[#2B2B2E]"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#1F2328]">32-Byte Cortex-M7 D-Cache Arena Alignment</span>
                    <input
                      type="checkbox"
                      checked={optConfig.alignAxiCacheLines32B}
                      onChange={(e) =>
                        setOptConfig((p) => ({ ...p, alignAxiCacheLines32B: e.target.checked }))
                      }
                      className="accent-[#2B2B2E]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#5F6672]">OpenMV Input Tensor</span>
                      <select
                        value={optConfig.inputDtype}
                        disabled={optConfig.quantization !== 'int8_cmsis_nn'}
                        onChange={(e) =>
                          setOptConfig((p) => ({ ...p, inputDtype: e.target.value as 'int8' | 'uint8' }))
                        }
                        className="w-full px-2 py-1 rounded border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[11px]"
                      >
                        <option value="int8">INT8 (-128..127)</option>
                        <option value="uint8">UINT8 (0..255)</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[#5F6672]">Output Filename</span>
                      <input
                        type="text"
                        value={optConfig.modelFilename}
                        onChange={(e) =>
                          setOptConfig((p) => ({ ...p, modelFilename: e.target.value }))
                        }
                        className="w-full px-2 py-1 rounded border border-[#DCD6C8] bg-[#FAFBFD] font-mono text-[11px]"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1 pt-1">
                    <div className="flex justify-between">
                      <span className="text-[#1F2328]">Magnitude Weight Pruning Sparsity</span>
                      <span className="font-mono font-semibold">
                        {Math.round(optConfig.pruningSparsity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={5}
                      value={Math.round(optConfig.pruningSparsity * 100)}
                      onChange={(e) =>
                        setOptConfig((p) => ({ ...p, pruningSparsity: Number(e.target.value) / 100 }))
                      }
                      className="w-full accent-[#2B2B2E]"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  disabled={isOptimizing || !trainedModelRef.current}
                  onClick={handleOptimizeAndCompile}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-4 h-4 text-[#F3CC38] ${isOptimizing ? 'animate-spin' : ''}`} />
                  <span>
                    {isOptimizing
                      ? 'Calibrating & Serializing TFLite v3...'
                      : 'Optimize & Compile .tflite Binary'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right: Verified TFLite Binary Report, STM32H7 Benchmark & Deploy */}
            <div className="lg:col-span-7 space-y-3.5">
              {!compiledArtifact ? (
                <div className="bg-white border border-dashed border-[#DCD6C8] rounded-xl p-10 text-center space-y-2">
                  <Cpu className="w-8 h-8 text-[#C99616] mx-auto" />
                  <div className="text-[13.5px] font-bold text-[#1F2328]">
                    Ready to Compile for WeAct STM32H743VIT6
                  </div>
                  <p className="text-[11.5px] text-[#6B7280] max-w-md mx-auto">
                    Click <strong>Optimize &amp; Compile .tflite Binary</strong> to run real representative dataset calibration, per-channel INT8 quantization, TFLite Schema v3 FlatBuffer compilation, and STM32H743 SRAM/Flash profiling.
                  </p>
                </div>
              ) : (
                <>
                  {/* Verified TFLite Binary Header Banner */}
                  <div className="bg-[#ECFDF4] border border-[#9FE2BF] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[#14532D] text-[12px] font-semibold">
                      <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                      <span>
                        FlatBuffer Verified: <code className="font-mono">{compiledArtifact.verifiedHeader.magic}</code> v
                        {compiledArtifact.verifiedHeader.schemaVersion} · {compiledArtifact.verifiedHeader.operators} Ops ·{' '}
                        {compiledArtifact.verifiedHeader.tensors} Tensors · {compiledArtifact.bytes.length.toLocaleString()} bytes
                      </span>
                    </div>
                    <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-white border border-[#9FE2BF] text-[#14532D]">
                      CMSIS-NN SIMD: {compiledArtifact.profile.simdCoveragePct}%
                    </span>
                  </div>

                  {/* Real Before vs After STM32H7 Benchmark Cards */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 font-mono">
                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3">
                      <div className="text-[10px] text-[#6B7280]">Flash (.tflite)</div>
                      <div className="text-[15px] font-bold text-[#1F2328] mt-0.5">
                        {formatKb(compiledArtifact.profile.optimizedFlashBytes)}
                      </div>
                      <div className="text-[10px] text-[#16A34A]">
                        {compiledArtifact.profile.compressionRatio}× vs {formatKb(compiledArtifact.profile.fp32FlashBytes)}
                      </div>
                    </div>

                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3">
                      <div className="text-[10px] text-[#6B7280]">Tensor Arena SRAM</div>
                      <div className="text-[15px] font-bold text-[#1F2328] mt-0.5">
                        {formatKb(compiledArtifact.profile.optimizedArenaBytes)}
                      </div>
                      <div
                        className={`text-[10px] ${
                          compiledArtifact.profile.fitsSram ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        {compiledArtifact.profile.fitsSram ? 'Fits 384 KB AXI' : 'Exceeds 384 KB!'}
                      </div>
                    </div>

                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3">
                      <div className="text-[10px] text-[#6B7280]">H7 @ 480MHz</div>
                      <div className="text-[15px] font-bold text-[#1F2328] mt-0.5">
                        {compiledArtifact.profile.optimizedLatencyMs} ms
                      </div>
                      <div className="text-[10px] text-[#2563EB]">
                        ~{compiledArtifact.profile.estimatedFps} FPS ({formatMacs(compiledArtifact.profile.totalMacs)} MACs)
                      </div>
                    </div>

                    <div className="bg-white border border-[#E6E0D2] rounded-xl p-3">
                      <div className="text-[10px] text-[#6B7280]">Quantized Val Score</div>
                      <div className="text-[15px] font-bold text-[#1F2328] mt-0.5">
                        {(compiledArtifact.profile.quantizedValidationScore * 100).toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-[#6B7280]">
                        FP32: {(compiledArtifact.profile.fp32ValidationScore * 100).toFixed(1)}% · MSE{' '}
                        {compiledArtifact.profile.weightQuantMse.toExponential(1)}
                      </div>
                    </div>
                  </div>

                  {/* Export, Flash Deploy & Flow Canvas Sync Actions */}
                  <div className="bg-[#FBF9F1] border border-[#E6E0D2] rounded-xl p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadBinary}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#FEF6D0] border border-[#DCD6C8] text-[12px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" /> Download {compiledArtifact.filename}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadLabels}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#FEF6D0] border border-[#DCD6C8] text-[12px] font-medium text-[#374151] inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" /> labels.txt
                      </button>
                      <button
                        type="button"
                        disabled={!isHardwareConnected || deployProgress !== null}
                        onClick={handleDeployToStm32}
                        title="Write compiled .tflite + labels.txt to STM32H743 via Web Serial (auto-detects MicroSD /sd/ or falls back to internal Flash Root)"
                        className="px-3 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                      >
                        <Rocket className="w-3.5 h-3.5 text-[#F3CC38]" />
                        <span>Deploy to STM32H743</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const preset = SKELETON_PRESETS[impulse.skeletonPreset];
                          const lbls =
                            task === 'pose_estimation'
                              ? preset.keypoints
                              : classes.map((c) => c.name);
                          onSyncModelToFlowGraph(compiledArtifact, lbls);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#F3CC38] hover:bg-[#E7BD22] text-[#1F2328] text-[12px] font-bold inline-flex items-center gap-1.5"
                      >
                        <Share2 className="w-3.5 h-3.5" /> Sync to Flow Graph
                      </button>
                    </div>

                    {deployProgress && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono text-[#1F2328]">
                          <span>{deployProgress.stage}</span>
                          <span>{deployProgress.pct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-[#ECE7DC] overflow-hidden">
                          <div
                            className="h-full bg-[#2B2B2E] transition-all"
                            style={{ width: `${deployProgress.pct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {!deployProgress && lastDeployResult && (
                      <div
                        className={`text-[11px] font-mono px-2.5 py-1.5 rounded-lg border ${
                          lastDeployResult.ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-red-50 border-red-200 text-red-700'
                        }`}
                      >
                        {lastDeployResult.ok
                          ? `Written to ${lastDeployResult.hasSd ? 'MicroSD (/sd/)' : 'Internal Flash Root'}: ${lastDeployResult.syncModelPath} + ${lastDeployResult.syncLabelsPath} (click Sync to Flow Graph to match node paths)`
                          : `Deploy failed: ${lastDeployResult.error ?? 'Unknown error'}`}
                      </div>
                    )}
                  </div>

                  {/* Layer-by-Layer CMSIS-NN Operator Audit Table */}
                  <div className="bg-white border border-[#E6E0D2] rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-[#FBF9F1] border-b border-[#ECE7DC] flex items-center justify-between">
                      <span className="text-[12px] font-bold text-[#1F2328] inline-flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-[#C99616]" />
                        CMSIS-NN Layer Execution &amp; Memory Audit
                      </span>
                      <span className="font-mono text-[10.5px] text-[#6B7280]">
                        Sparsity: {compiledArtifact.profile.achievedSparsity}% · Params:{' '}
                        {compiledArtifact.profile.totalParams.toLocaleString()}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
                      <table className="w-full text-[11px] font-mono">
                        <thead className="bg-[#FAFBFD] text-[#6B7280] sticky top-0">
                          <tr className="border-b border-[#ECE7DC]">
                            <th className="py-1.5 px-2.5 text-left">Layer</th>
                            <th className="py-1.5 px-2 text-left">Output Shape</th>
                            <th className="py-1.5 px-2 text-right">MACs</th>
                            <th className="py-1.5 px-2 text-right">Act + Scratch</th>
                            <th className="py-1.5 px-2.5 text-left">STM32H7 Kernel</th>
                          </tr>
                        </thead>
                        <tbody>
                          {compiledArtifact.profile.layerAudits.map((l, i) => (
                            <tr key={`${l.name}_${i}`} className="border-b border-[#F3EFE6] hover:bg-[#FBF9F1]">
                              <td className="py-1.5 px-2.5 font-semibold text-[#1F2328]">{l.name}</td>
                              <td className="py-1.5 px-2 text-[#4B5563]">{l.outputShape.join('×')}</td>
                              <td className="py-1.5 px-2 text-right">{formatMacs(l.macs)}</td>
                              <td className="py-1.5 px-2 text-right">
                                {formatKb(l.activationBytes + l.scratchBytes)}
                              </td>
                              <td className="py-1.5 px-2.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] ${
                                    l.simdAccelerated
                                      ? 'bg-[#DCFCE7] text-[#166534]'
                                      : 'bg-[#F3F4F6] text-[#4B5563]'
                                  }`}
                                >
                                  {l.cmsisKernel}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 4: LIVE MODEL TEST (Teachable Machine Preview Style)         */}
        {/* ================================================================= */}
        {step === 'test' && (
          <div className="max-w-[1160px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Hidden video element for webcam testing */}
            <video ref={testVideoRef} muted playsInline className="hidden" />

            {/* Left: Live Test Viewport */}
            <div className="lg:col-span-7 bg-white border border-[#E6E0D2] rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(['webcam', 'openmv', 'upload'] as const).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setTestSource(src)}
                      className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border ${
                        testSource === src
                          ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                          : 'bg-[#FAFBFD] text-[#4B5563] border-[#DCD6C8]'
                      }`}
                    >
                      {src === 'webcam' ? 'Webcam' : src === 'openmv' ? 'OpenMV USB' : 'Test Image'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {testSource === 'webcam' && (
                    <button
                      type="button"
                      onClick={testWebcamRunning ? stopTestWebcam : startTestWebcam}
                      className={`px-3 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 ${
                        testWebcamRunning
                          ? 'bg-[#DC2626] text-white'
                          : 'bg-[#F3CC38] text-[#1F2328]'
                      }`}
                    >
                      {testWebcamRunning ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                      <span>{testWebcamRunning ? 'Stop Webcam' : 'Start Webcam'}</span>
                    </button>
                  )}

                  {testSource === 'upload' && (
                    <label className="px-3 py-1 rounded-lg bg-[#FEF6D0] border border-[#D9B126] text-[11.5px] font-semibold text-[#1F2328] cursor-pointer inline-flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" /> Choose Test Image
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const r = new FileReader();
                          r.onload = () => setTestUploadedUrl(String(r.result));
                          r.readAsDataURL(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="rounded-xl overflow-hidden bg-[#181B20] border border-[#2B2B2E]">
                <canvas ref={testCanvasRef} width={560} height={380} className="w-full h-[360px] object-contain block" />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-[11.5px] pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={testUseQuantized}
                    disabled={!compiledArtifact}
                    onChange={(e) => setTestUseQuantized(e.target.checked)}
                    className="accent-[#2B2B2E]"
                  />
                  <span className="font-medium text-[#1F2328]">
                    Preview Quantized INT8 Weights {compiledArtifact ? '' : '(Compile in Step 3 first)'}
                  </span>
                </label>

                {task !== 'classification' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-[#5F6672]">Threshold:</span>
                    <input
                      type="range"
                      min={15}
                      max={90}
                      value={Math.round(testMinConf * 100)}
                      onChange={(e) => setTestMinConf(Number(e.target.value) / 100)}
                      className="w-24 accent-[#2B2B2E]"
                    />
                    <span className="font-mono font-semibold">{Math.round(testMinConf * 100)}%</span>
                  </label>
                )}
              </div>
            </div>

            {/* Right: Live Prediction Output Panel */}
            <div className="lg:col-span-5 bg-white border border-[#E6E0D2] rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between border-b border-[#ECE7DC] pb-2">
                <span className="text-[13px] font-bold text-[#1F2328]">Live Output</span>
                {livePrediction && (
                  <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-[#FBF9F1] border border-[#E6E0D2] text-[#4B5563]">
                    {livePrediction.inferenceMs} ms ({testUseQuantized && compiledArtifact ? 'INT8 Sim' : 'FP32'})
                  </span>
                )}
              </div>

              {!livePrediction ? (
                <div className="py-12 text-center text-[12px] text-[#9CA3AF]">
                  Start webcam, connect OpenMV USB, or upload a test image to inspect real predictions.
                </div>
              ) : livePrediction.task === 'classification' ? (
                <div className="space-y-2.5">
                  {livePrediction.scores.map((s) => (
                    <div key={s.classId} className="space-y-1">
                      <div className="flex justify-between text-[12px]">
                        <span className="font-semibold text-[#1F2328]">{s.name}</span>
                        <span className="font-mono font-bold text-[#1F2328]">
                          {(s.probability * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-4 rounded-md bg-[#F3EFE6] overflow-hidden">
                        <div
                          className="h-full rounded-md transition-all duration-100"
                          style={{
                            width: `${Math.max(2, s.probability * 100)}%`,
                            backgroundColor: s.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : livePrediction.task === 'object_detection' ? (
                <div className="space-y-2">
                  <div className="text-[11.5px] text-[#5F6672] font-mono">
                    FOMO Grid {livePrediction.gridSize}×{livePrediction.gridSize} · {livePrediction.detections.length} objects
                  </div>
                  {livePrediction.detections.length === 0 ? (
                    <div className="p-4 rounded-lg bg-[#FAFBFD] border border-[#ECE7DC] text-[11.5px] text-[#6B7280]">
                      No objects above {Math.round(testMinConf * 100)}% confidence.
                    </div>
                  ) : (
                    livePrediction.detections.map((d, idx) => (
                      <div
                        key={idx}
                        className="px-3 py-2 rounded-lg bg-[#FBF9F1] border border-[#E6E0D2] flex items-center justify-between font-mono text-[11.5px]"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-[#1F2328]">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: d.color }} />
                          {d.name}
                        </span>
                        <span className="text-[#4B5563]">
                          ({(d.cx * 100).toFixed(0)}%, {(d.cy * 100).toFixed(0)}%) · {(d.score * 100).toFixed(0)}%
                        </span>
                      </div>
                    ))
                  )}
                </div>
              ) : livePrediction.task === 'semantic_segmentation' ? (
                <div className="space-y-2.5">
                  <div className="text-[11.5px] text-[#5F6672] font-mono">
                    FCN-Micro Grid {livePrediction.gridSize}×{livePrediction.gridSize} (OpenMV net.segment)
                  </div>
                  {livePrediction.classCoverage.map((c) => (
                    <div key={c.classId} className="space-y-1">
                      <div className="flex justify-between text-[12px]">
                        <span className="inline-flex items-center gap-2 font-semibold text-[#1F2328]">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                          {c.name}
                        </span>
                        <span className="font-mono font-bold text-[#1F2328]">
                          {c.pct.toFixed(1)}% area
                        </span>
                      </div>
                      <div className="h-3.5 rounded-md bg-[#F3EFE6] overflow-hidden">
                        <div
                          className="h-full rounded-md transition-all duration-100"
                          style={{
                            width: `${Math.max(1, c.pct)}%`,
                            backgroundColor: c.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[340px] overflow-y-auto">
                  {livePrediction.keypoints.map((kp) => (
                    <div
                      key={kp.index}
                      className="px-2.5 py-1.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC] flex items-center justify-between font-mono text-[11px]"
                    >
                      <span className="font-semibold text-[#1F2328]">
                        {kp.index}. {kp.name}
                      </span>
                      <span className={kp.score >= testMinConf ? 'text-[#16A34A]' : 'text-[#9CA3AF]'}>
                        ({Math.round(kp.x * impulse.inputSize)}, {Math.round(kp.y * impulse.inputSize)}) ·{' '}
                        {(kp.score * 100).toFixed(0)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {!compiledArtifact && (
                <div className="p-2.5 rounded-lg bg-[#FEF6D0] border border-[#E2C24D] text-[11px] text-[#614A0E] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Return to Step 3 to quantize &amp; compile your verified <code>.tflite</code> for STM32H743 CMSIS-NN deployment.
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <ModelWorkspaceModal
        isOpen={workspaceOpen}
        currentTask={task}
        activeProjectSlug={activeWorkspaceSlug}
        activeProjectName={activeWorkspaceName}
        projects={workspaceProjects}
        isLoading={workspaceLoading}
        isBusy={workspaceBusy}
        onClose={() => setWorkspaceOpen(false)}
        onRefresh={refreshWorkspaceList}
        onLoadProject={handleLoadFromWorkspace}
        onSaveAs={handleSaveToWorkspace}
        onNewProject={handleNewWorkspaceProject}
        onRenameProject={handleRenameWorkspaceProject}
        onDeleteProject={handleDeleteWorkspaceProject}
      />
    </div>
  );
};
