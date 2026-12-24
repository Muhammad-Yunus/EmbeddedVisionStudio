import fs from 'node:fs';
import path from 'node:path';

export type WorkspaceTaskType =
  | 'classification'
  | 'object_detection'
  | 'semantic_segmentation'
  | 'pose_estimation';

export const TASK_DIR_MAP: Record<WorkspaceTaskType, string> = {
  classification: 'image_classification',
  object_detection: 'object_detection',
  semantic_segmentation: 'semantic_segmentation',
  pose_estimation: 'pose_estimation',
};

export const DIR_TASK_MAP: Record<string, WorkspaceTaskType> = {
  image_classification: 'classification',
  classification: 'classification',
  object_detection: 'object_detection',
  semantic_segmentation: 'semantic_segmentation',
  pose_estimation: 'pose_estimation',
};

const MODEL_WORKSPACE_ROOT = path.resolve(process.cwd(), 'model_workspace');

const MAX_SAMPLES_PER_PROJECT = 2000;
const MAX_CLASSES_PER_PROJECT = 256;
const MAX_EPOCHS_HISTORY = 5000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per decoded image
const MAX_MODEL_BYTES = 20 * 1024 * 1024; // 20 MB per .tflite binary
const MAX_QUANT_FLOATS = 250_000; // ~1 MB raw float32 simulated weights
const MAX_PROJECT_NAME_LEN = 120;

export class WorkspaceValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'WorkspaceValidationError';
    this.status = status;
  }
}

function wsLog(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>) {
  const payload = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[modelWorkspace] ${event}${payload}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function normalizeTaskType(raw: string): WorkspaceTaskType | null {
  return DIR_TASK_MAP[raw.trim().toLowerCase()] ?? null;
}

export function sanitizeProjectSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
  return cleaned;
}

function sanitizeTfliteFilename(raw: string): string {
  const base = path.basename((raw || 'trained.tflite').trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '');
  if (!trimmed) return 'trained.tflite';
  const withExt = trimmed.toLowerCase().endsWith('.tflite') ? trimmed : `${trimmed}.tflite`;
  return withExt.slice(0, 80);
}

function assertNotSymlink(targetPath: string, label = 'path'): void {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      wsLog('warn', 'symlink_rejected', { targetPath, label });
      throw new WorkspaceValidationError(`Refusing to access symlink ${label}.`, 403);
    }
  } catch (err) {
    if (err instanceof WorkspaceValidationError) throw err;
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') throw err;
  }
}

function assertInsideRealRoot(targetPath: string, rootDir: string): void {
  const realRoot = fs.realpathSync(rootDir);
  let probe = path.resolve(targetPath);
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realProbe = fs.realpathSync(probe);
  if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) {
    wsLog('warn', 'realpath_escape_blocked', { targetPath, realProbe, realRoot });
    throw new WorkspaceValidationError('Resolved path escapes model_workspace root.', 403);
  }
}

export function getWorkspaceRoot(): string {
  return MODEL_WORKSPACE_ROOT;
}

export function ensureWorkspaceDirectories(): void {
  fs.mkdirSync(MODEL_WORKSPACE_ROOT, { recursive: true });
  assertNotSymlink(MODEL_WORKSPACE_ROOT, 'model_workspace root');
  for (const dirName of Object.values(TASK_DIR_MAP)) {
    const taskDir = path.join(MODEL_WORKSPACE_ROOT, dirName);
    fs.mkdirSync(taskDir, { recursive: true });
    assertNotSymlink(taskDir, `task directory ${dirName}`);
  }
}

function resolveSafeProjectDir(task: WorkspaceTaskType, slug: string): {
  taskDirName: string;
  safeSlug: string;
  projectDir: string;
  relativePath: string;
} {
  ensureWorkspaceDirectories();
  const safeSlug = sanitizeProjectSlug(slug);
  if (!safeSlug || safeSlug === '.' || safeSlug === '..') {
    throw new WorkspaceValidationError('Invalid project folder name. Use letters, numbers, underscores, or hyphens.');
  }
  const taskDirName = TASK_DIR_MAP[task];
  const taskRoot = path.resolve(MODEL_WORKSPACE_ROOT, taskDirName);
  const projectDir = path.resolve(taskRoot, safeSlug);
  if (!projectDir.startsWith(taskRoot + path.sep)) {
    throw new WorkspaceValidationError('Invalid project path outside model_workspace.', 403);
  }
  assertNotSymlink(projectDir, 'project directory');
  assertInsideRealRoot(projectDir, taskRoot);
  return {
    taskDirName,
    safeSlug,
    projectDir,
    relativePath: `model_workspace/${taskDirName}/${safeSlug}`,
  };
}

function atomicWriteFile(filePath: string, data: string | Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  assertNotSymlink(dir, 'output directory');
  assertNotSymlink(filePath, 'output file');
  assertInsideRealRoot(filePath, MODEL_WORKSPACE_ROOT);
  const rand = Math.random().toString(36).slice(2, 8);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${rand}`;
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function decodeDataUrl(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0) return null;
  const match = dataUrl.match(/^data:(image\/(jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const rawSubtype = match[2].toLowerCase();
  const ext = rawSubtype === 'png' ? 'png' : rawSubtype === 'webp' ? 'webp' : 'jpg';
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  try {
    const buffer = Buffer.from(match[3], 'base64');
    if (buffer.length === 0) return null;
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new WorkspaceValidationError(`Image exceeds maximum allowed size (${MAX_IMAGE_BYTES / (1024 * 1024)} MB).`, 413);
    }
    return { mime, ext, buffer };
  } catch (err) {
    if (err instanceof WorkspaceValidationError) throw err;
    return null;
  }
}

function mimeFromExt(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function formatBuildLogText(params: {
  name: string;
  taskDirName: string;
  safeSlug: string;
  updatedAt: string;
  sampleCount: number;
  classNames: string[];
  epochHistory: Array<Record<string, unknown>>;
  evaluation: Record<string, unknown> | null;
  artifactInfo: Record<string, unknown> | null;
}): string {
  const lines: string[] = [
    `=== Model Workspace Build Log ===`,
    `Project   : ${params.name} (${params.safeSlug})`,
    `Task Dir  : model_workspace/${params.taskDirName}/${params.safeSlug}`,
    `Updated   : ${params.updatedAt}`,
    `Classes   : ${params.classNames.join(', ') || '(none)'}`,
    `Samples   : ${params.sampleCount}`,
    ``,
  ];
  if (params.epochHistory.length > 0) {
    lines.push(`--- Training Epochs (${params.epochHistory.length}) ---`);
    for (const ep of params.epochHistory) {
      const n = Number(ep.epoch ?? 0);
      const loss = Number(ep.loss ?? 0).toFixed(4);
      const vLoss = Number(ep.valLoss ?? 0).toFixed(4);
      const met = (Number(ep.metric ?? 0) * 100).toFixed(1);
      const vMet = (Number(ep.valMetric ?? 0) * 100).toFixed(1);
      const ms = Math.round(Number(ep.durationMs ?? 0));
      lines.push(`Epoch ${String(n).padStart(3, ' ')} | loss=${loss} val_loss=${vLoss} | metric=${met}% val_metric=${vMet}% | ${ms}ms`);
    }
    lines.push('');
  }
  if (params.evaluation) {
    lines.push(`--- Evaluation Summary ---`);
    const name = String(params.evaluation.primaryMetricName ?? 'Metric');
    const val = (Number(params.evaluation.primaryMetricValue ?? 0) * 100).toFixed(2);
    lines.push(`${name}: ${val}% (val_samples=${Number(params.evaluation.validationSamples ?? 0)})`);
    lines.push('');
  }
  if (params.artifactInfo) {
    lines.push(`--- Compiled STM32H743 Artifact ---`);
    lines.push(`File   : models/${String(params.artifactInfo.filename ?? 'trained.tflite')}`);
    lines.push(`Labels : models/labels.txt`);
    lines.push(`Bytes  : ${Number(params.artifactInfo.byteLength ?? 0)}`);
    lines.push('');
  }
  return lines.join('\n');
}

export interface WorkspaceProjectSummary {
  task: WorkspaceTaskType;
  taskDir: string;
  slug: string;
  name: string;
  relativePath: string;
  sampleCount: number;
  classCount: number;
  hasTrainedModel: boolean;
  modelFilename: string | null;
  modelBytes: number;
  epochsCompleted: number;
  primaryMetricName: string | null;
  primaryMetricValue: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaveWorkspaceProjectInput {
  task: WorkspaceTaskType;
  slug: string;
  name: string;
  classes: unknown[];
  impulse: Record<string, unknown>;
  optConfig: Record<string, unknown>;
  samples: Array<{
    id: string;
    dataUrl: string;
    width: number;
    height: number;
    source: string;
    classId?: string;
    boxes?: unknown[];
    maskGrid?: number[];
    maskSize?: number;
    keypoints?: unknown[];
  }>;
  epochHistory?: Array<Record<string, unknown>>;
  evaluation?: Record<string, unknown> | null;
  artifact?: {
    filename: string;
    bytesBase64: string;
    labelsText: string;
    task: WorkspaceTaskType;
    inputSize: number;
    colorMode: 'RGB' | 'GRAYSCALE';
    skeletonPreset?: string;
    verifiedHeader: Record<string, unknown>;
    profile: Record<string, unknown>;
    quantWeightsBase64?: string[];
  } | null;
}

export function listWorkspaceProjects(filterTask?: WorkspaceTaskType): WorkspaceProjectSummary[] {
  ensureWorkspaceDirectories();
  const tasks: WorkspaceTaskType[] = filterTask
    ? [filterTask]
    : ['classification', 'object_detection', 'semantic_segmentation', 'pose_estimation'];
  const results: WorkspaceProjectSummary[] = [];

  for (const task of tasks) {
    const taskDirName = TASK_DIR_MAP[task];
    const taskRoot = path.join(MODEL_WORKSPACE_ROOT, taskDirName);
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(taskRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory() || entry.name.startsWith('.')) continue;
      const slug = entry.name;
      const projectDir = path.join(taskRoot, slug);
      try {
        assertNotSymlink(projectDir, 'project directory');
        assertInsideRealRoot(projectDir, taskRoot);
      } catch {
        continue;
      }
      const metaPath = path.join(projectDir, 'project.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        assertNotSymlink(metaPath, 'project.json');
      } catch {
        continue;
      }

      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
        const modelsDir = path.join(projectDir, 'models');
        const profilePath = path.join(modelsDir, 'profile.json');
        let hasTrainedModel = false;
        let modelFilename: string | null = null;
        let modelBytes = 0;

        if (fs.existsSync(profilePath)) {
          try {
            const prof = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as Record<string, unknown>;
            const candidate = typeof prof.filename === 'string' ? path.basename(prof.filename) : 'trained.tflite';
            const binPath = path.join(modelsDir, candidate);
            if (fs.existsSync(binPath)) {
              hasTrainedModel = true;
              modelFilename = candidate;
              modelBytes = fs.statSync(binPath).size;
            }
          } catch {
            // ignore corrupt profile
          }
        }

        const evalObj =
          meta.evaluation && typeof meta.evaluation === 'object'
            ? (meta.evaluation as Record<string, unknown>)
            : null;

        results.push({
          task,
          taskDir: taskDirName,
          slug,
          name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : slug,
          relativePath: `model_workspace/${taskDirName}/${slug}`,
          sampleCount: Number(meta.sampleCount ?? 0) || 0,
          classCount: Number(meta.classCount ?? 0) || 0,
          hasTrainedModel,
          modelFilename,
          modelBytes,
          epochsCompleted: Number(meta.epochsCompleted ?? 0) || 0,
          primaryMetricName: evalObj && typeof evalObj.primaryMetricName === 'string' ? evalObj.primaryMetricName : null,
          primaryMetricValue:
            evalObj && typeof evalObj.primaryMetricValue === 'number' ? evalObj.primaryMetricValue : null,
          createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : new Date().toISOString(),
          updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : new Date().toISOString(),
        });
      } catch (err) {
        wsLog('warn', 'summary_read_failed', { task, slug, err: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveWorkspaceProject(input: SaveWorkspaceProjectInput): WorkspaceProjectSummary {
  if (!Array.isArray(input.samples)) {
    throw new WorkspaceValidationError('samples must be an array.');
  }
  if (input.samples.length > MAX_SAMPLES_PER_PROJECT) {
    throw new WorkspaceValidationError(
      `Too many dataset samples (${input.samples.length}). Maximum allowed per project is ${MAX_SAMPLES_PER_PROJECT}.`,
      413
    );
  }
  if (input.classes.length > MAX_CLASSES_PER_PROJECT) {
    throw new WorkspaceValidationError(
      `Too many classes (${input.classes.length}). Maximum allowed is ${MAX_CLASSES_PER_PROJECT}.`
    );
  }
  const safeEpochInput = Array.isArray(input.epochHistory) ? input.epochHistory : [];
  if (safeEpochInput.length > MAX_EPOCHS_HISTORY) {
    throw new WorkspaceValidationError(
      `Training epoch history exceeds limit (${MAX_EPOCHS_HISTORY}).`
    );
  }

  const { taskDirName, safeSlug, projectDir, relativePath } = resolveSafeProjectDir(input.task, input.slug);
  const now = new Date().toISOString();
  const safeDisplayName = (input.name?.trim() || safeSlug).slice(0, MAX_PROJECT_NAME_LEN);

  const datasetDir = path.join(projectDir, 'dataset');
  const annotationsDir = path.join(projectDir, 'annotations');
  const configDir = path.join(projectDir, 'config');
  const logsDir = path.join(projectDir, 'logs');
  const modelsDir = path.join(projectDir, 'models');
  for (const subDir of [datasetDir, annotationsDir, configDir, logsDir, modelsDir]) {
    fs.mkdirSync(subDir, { recursive: true });
    assertNotSymlink(subDir, path.basename(subDir));
    assertInsideRealRoot(subDir, projectDir);
  }

  let createdAt = now;
  const metaPath = path.join(projectDir, 'project.json');
  if (fs.existsSync(metaPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
      if (typeof prev.createdAt === 'string') createdAt = prev.createdAt;
    } catch {
      // overwrite cleanly
    }
  }

  // Write real image files into dataset/ and track annotations
  const keptFiles = new Set<string>();
  const annotationEntries: Array<Record<string, unknown>> = [];

  input.samples.forEach((sample, idx) => {
    const safeSampleId = sanitizeProjectSlug(sample.id || `sample_${idx + 1}`) || `sample_${idx + 1}`;
    const decoded = decodeDataUrl(sample.dataUrl || '');
    if (!decoded) return;
    const fileName = `${String(idx + 1).padStart(4, '0')}_${safeSampleId}.${decoded.ext}`;
    const filePath = path.join(datasetDir, fileName);
    atomicWriteFile(filePath, decoded.buffer);
    keptFiles.add(fileName);

    annotationEntries.push({
      id: sample.id,
      file: `dataset/${fileName}`,
      mime: decoded.mime,
      width: Number(sample.width) || 0,
      height: Number(sample.height) || 0,
      source: sample.source || 'upload',
      classId: sample.classId,
      boxes: sample.boxes,
      maskGrid: sample.maskGrid,
      maskSize: sample.maskSize,
      keypoints: sample.keypoints,
    });
  });

  // Prune removed sample image files
  try {
    for (const existingFile of fs.readdirSync(datasetDir)) {
      if (!keptFiles.has(existingFile)) {
        fs.rmSync(path.join(datasetDir, existingFile), { force: true });
      }
    }
  } catch {
    // non-fatal
  }

  atomicWriteFile(
    path.join(annotationsDir, 'annotations.json'),
    JSON.stringify({ task: input.task, updatedAt: now, samples: annotationEntries }, null, 2)
  );

  // Config / hyperparameters
  atomicWriteFile(
    path.join(configDir, 'hyperparameters.json'),
    JSON.stringify(
      {
        task: input.task,
        classes: input.classes,
        impulse: input.impulse,
        optConfig: input.optConfig,
        updatedAt: now,
      },
      null,
      2
    )
  );

  // Optional compiled model artifact
  let artifactInfo: Record<string, unknown> | null = null;
  let hasTrainedModel = false;
  let modelFilename: string | null = null;
  let modelBytes = 0;

  if (input.artifact && input.artifact.bytesBase64) {
    const safeModelName = sanitizeTfliteFilename(input.artifact.filename);
    const binBuf = Buffer.from(input.artifact.bytesBase64, 'base64');
    if (binBuf.length === 0) {
      throw new WorkspaceValidationError('Compiled model binary is empty or invalid base64.');
    }
    if (binBuf.length > MAX_MODEL_BYTES) {
      throw new WorkspaceValidationError(
        `Compiled model exceeds maximum allowed size (${MAX_MODEL_BYTES / (1024 * 1024)} MB).`,
        413
      );
    }
    atomicWriteFile(path.join(modelsDir, safeModelName), binBuf);
    atomicWriteFile(path.join(modelsDir, 'labels.txt'), String(input.artifact.labelsText || ''));

    // Prune stale .tflite binaries so models/ only contains the active exported model
    try {
      for (const existing of fs.readdirSync(modelsDir)) {
        if (existing.toLowerCase().endsWith('.tflite') && existing !== safeModelName) {
          const stalePath = path.join(modelsDir, existing);
          const st = fs.lstatSync(stalePath);
          if (!st.isDirectory()) {
            fs.rmSync(stalePath, { force: true });
          }
        }
      }
    } catch {
      // non-fatal
    }

    // Persist compact simulated quantized weights (if within size cap) for faithful reload testing
    let hasQuantWeights = false;
    const quantWeightsPath = path.join(modelsDir, 'quant_weights.json');
    if (Array.isArray(input.artifact.quantWeightsBase64) && input.artifact.quantWeightsBase64.length > 0) {
      let totalBytes = 0;
      const validChunks: string[] = [];
      for (const b64 of input.artifact.quantWeightsBase64) {
        if (typeof b64 !== 'string') continue;
        const estBytes = Math.floor((b64.length * 3) / 4);
        totalBytes += estBytes;
        if (totalBytes <= MAX_QUANT_FLOATS * 4) {
          validChunks.push(b64);
        } else {
          break;
        }
      }
      if (validChunks.length === input.artifact.quantWeightsBase64.length && totalBytes <= MAX_QUANT_FLOATS * 4) {
        atomicWriteFile(quantWeightsPath, JSON.stringify({ tensors: validChunks }));
        hasQuantWeights = true;
      } else if (fs.existsSync(quantWeightsPath)) {
        fs.rmSync(quantWeightsPath, { force: true });
      }
    } else if (fs.existsSync(quantWeightsPath)) {
      fs.rmSync(quantWeightsPath, { force: true });
    }

    artifactInfo = {
      filename: safeModelName,
      byteLength: binBuf.length,
      task: input.artifact.task,
      inputSize: input.artifact.inputSize,
      colorMode: input.artifact.colorMode,
      skeletonPreset: input.artifact.skeletonPreset,
      verifiedHeader: input.artifact.verifiedHeader,
      profile: input.artifact.profile,
      hasQuantWeights,
      savedAt: now,
    };
    atomicWriteFile(path.join(modelsDir, 'profile.json'), JSON.stringify(artifactInfo, null, 2));
    hasTrainedModel = true;
    modelFilename = safeModelName;
    modelBytes = binBuf.length;
  } else {
    // Check if an earlier trained model already exists on disk
    const existingProfile = path.join(modelsDir, 'profile.json');
    if (fs.existsSync(existingProfile)) {
      try {
        assertNotSymlink(existingProfile, 'profile.json');
        const prof = JSON.parse(fs.readFileSync(existingProfile, 'utf8')) as Record<string, unknown>;
        const fname = typeof prof.filename === 'string' ? sanitizeTfliteFilename(prof.filename) : 'trained.tflite';
        const binPath = path.join(modelsDir, fname);
        if (fs.existsSync(binPath)) {
          assertNotSymlink(binPath, 'model binary');
          hasTrainedModel = true;
          modelFilename = fname;
          modelBytes = fs.statSync(binPath).size;
          artifactInfo = prof;
        }
      } catch {
        // ignore
      }
    }
  }

  const epochHistory = safeEpochInput;
  const evaluation = input.evaluation ?? null;
  const classNames = input.classes
    .map((c) => (c && typeof c === 'object' ? String((c as Record<string, unknown>).name ?? '') : ''))
    .filter(Boolean);

  atomicWriteFile(
    path.join(logsDir, 'build_log.json'),
    JSON.stringify({ updatedAt: now, epochHistory, evaluation }, null, 2)
  );
  atomicWriteFile(
    path.join(logsDir, 'build.log'),
    formatBuildLogText({
      name: safeDisplayName,
      taskDirName,
      safeSlug,
      updatedAt: now,
      sampleCount: annotationEntries.length,
      classNames,
      epochHistory,
      evaluation,
      artifactInfo,
    })
  );

  const projectMeta = {
    version: 1,
    task: input.task,
    taskDir: taskDirName,
    slug: safeSlug,
    name: safeDisplayName,
    relativePath,
    classes: input.classes,
    sampleCount: annotationEntries.length,
    classCount: input.classes.length,
    epochsCompleted: epochHistory.length,
    evaluation,
    hasTrainedModel,
    modelFilename,
    modelBytes,
    createdAt,
    updatedAt: now,
  };
  atomicWriteFile(metaPath, JSON.stringify(projectMeta, null, 2));

  wsLog('info', 'project_saved', {
    relativePath,
    samples: annotationEntries.length,
    classes: input.classes.length,
    hasModel: hasTrainedModel,
    modelBytes,
  });

  return {
    task: input.task,
    taskDir: taskDirName,
    slug: safeSlug,
    name: projectMeta.name,
    relativePath,
    sampleCount: annotationEntries.length,
    classCount: input.classes.length,
    hasTrainedModel,
    modelFilename,
    modelBytes,
    epochsCompleted: epochHistory.length,
    primaryMetricName:
      evaluation && typeof evaluation.primaryMetricName === 'string' ? evaluation.primaryMetricName : null,
    primaryMetricValue:
      evaluation && typeof evaluation.primaryMetricValue === 'number' ? evaluation.primaryMetricValue : null,
    createdAt,
    updatedAt: now,
  };
}

export function loadWorkspaceProject(task: WorkspaceTaskType, slug: string) {
  const { taskDirName, safeSlug, projectDir, relativePath } = resolveSafeProjectDir(task, slug);
  const metaPath = path.join(projectDir, 'project.json');
  if (!fs.existsSync(metaPath)) {
    return null;
  }
  assertNotSymlink(metaPath, 'project.json');
  assertInsideRealRoot(metaPath, projectDir);

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;

  let classes: unknown[] = Array.isArray(meta.classes) ? meta.classes : [];
  let impulse: Record<string, unknown> | null = null;
  let optConfig: Record<string, unknown> | null = null;
  const hpPath = path.join(projectDir, 'config', 'hyperparameters.json');
  if (fs.existsSync(hpPath)) {
    try {
      assertNotSymlink(hpPath, 'hyperparameters.json');
      assertInsideRealRoot(hpPath, projectDir);
      const hp = JSON.parse(fs.readFileSync(hpPath, 'utf8')) as Record<string, unknown>;
      if (Array.isArray(hp.classes)) classes = hp.classes;
      if (hp.impulse && typeof hp.impulse === 'object') impulse = hp.impulse as Record<string, unknown>;
      if (hp.optConfig && typeof hp.optConfig === 'object') optConfig = hp.optConfig as Record<string, unknown>;
    } catch {
      // non-fatal
    }
  }

  const samples: Array<Record<string, unknown>> = [];
  const annPath = path.join(projectDir, 'annotations', 'annotations.json');
  if (fs.existsSync(annPath)) {
    try {
      assertNotSymlink(annPath, 'annotations.json');
      assertInsideRealRoot(annPath, projectDir);
      const ann = JSON.parse(fs.readFileSync(annPath, 'utf8')) as { samples?: Array<Record<string, unknown>> };
      const datasetRoot = path.join(projectDir, 'dataset');
      for (const entry of ann.samples ?? []) {
        const relFile = typeof entry.file === 'string' ? entry.file : '';
        const absFile = path.resolve(projectDir, relFile);
        if (!absFile.startsWith(datasetRoot + path.sep) || !fs.existsSync(absFile)) continue;
        try {
          assertNotSymlink(absFile, 'dataset image');
          assertInsideRealRoot(absFile, datasetRoot);
        } catch {
          continue;
        }
        const buf = fs.readFileSync(absFile);
        if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) continue;
        const mime = typeof entry.mime === 'string' ? entry.mime : mimeFromExt(absFile);
        samples.push({
          id: entry.id,
          dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
          width: entry.width,
          height: entry.height,
          source: entry.source ?? 'upload',
          classId: entry.classId,
          boxes: entry.boxes,
          maskGrid: entry.maskGrid,
          maskSize: entry.maskSize,
          keypoints: entry.keypoints,
        });
      }
    } catch (err) {
      wsLog('warn', 'annotations_read_failed', { relativePath, err: err instanceof Error ? err.message : String(err) });
    }
  }

  let epochHistory: Array<Record<string, unknown>> = [];
  let evaluation: Record<string, unknown> | null =
    meta.evaluation && typeof meta.evaluation === 'object' ? (meta.evaluation as Record<string, unknown>) : null;
  const logJsonPath = path.join(projectDir, 'logs', 'build_log.json');
  if (fs.existsSync(logJsonPath)) {
    try {
      assertNotSymlink(logJsonPath, 'build_log.json');
      assertInsideRealRoot(logJsonPath, projectDir);
      const logData = JSON.parse(fs.readFileSync(logJsonPath, 'utf8')) as Record<string, unknown>;
      if (Array.isArray(logData.epochHistory)) epochHistory = logData.epochHistory as Array<Record<string, unknown>>;
      if (logData.evaluation && typeof logData.evaluation === 'object') {
        evaluation = logData.evaluation as Record<string, unknown>;
      }
    } catch {
      // non-fatal
    }
  }

  let buildLogText = '';
  const logTxtPath = path.join(projectDir, 'logs', 'build.log');
  if (fs.existsSync(logTxtPath)) {
    try {
      assertNotSymlink(logTxtPath, 'build.log');
      assertInsideRealRoot(logTxtPath, projectDir);
      buildLogText = fs.readFileSync(logTxtPath, 'utf8');
    } catch {
      buildLogText = '';
    }
  }

  let artifact: Record<string, unknown> | null = null;
  const profilePath = path.join(projectDir, 'models', 'profile.json');
  if (fs.existsSync(profilePath)) {
    try {
      assertNotSymlink(profilePath, 'profile.json');
      const prof = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as Record<string, unknown>;
      const fname = typeof prof.filename === 'string' ? sanitizeTfliteFilename(prof.filename) : 'trained.tflite';
      const binPath = path.join(projectDir, 'models', fname);
      const lblPath = path.join(projectDir, 'models', 'labels.txt');
      const quantWeightsPath = path.join(projectDir, 'models', 'quant_weights.json');
      if (fs.existsSync(binPath)) {
        assertNotSymlink(binPath, 'model binary');
        assertInsideRealRoot(binPath, projectDir);
        let quantWeightsBase64: string[] = [];
        if (fs.existsSync(quantWeightsPath)) {
          try {
            assertNotSymlink(quantWeightsPath, 'quant_weights.json');
            const qw = JSON.parse(fs.readFileSync(quantWeightsPath, 'utf8')) as { tensors?: unknown };
            if (Array.isArray(qw.tensors)) {
              quantWeightsBase64 = qw.tensors.filter((x): x is string => typeof x === 'string');
            }
          } catch {
            quantWeightsBase64 = [];
          }
        }
        if (fs.existsSync(lblPath)) assertNotSymlink(lblPath, 'labels.txt');
        artifact = {
          filename: fname,
          bytesBase64: fs.readFileSync(binPath).toString('base64'),
          labelsText: fs.existsSync(lblPath) ? fs.readFileSync(lblPath, 'utf8') : '',
          task: prof.task ?? task,
          inputSize: Number(prof.inputSize ?? 64),
          colorMode: prof.colorMode === 'GRAYSCALE' ? 'GRAYSCALE' : 'RGB',
          skeletonPreset: prof.skeletonPreset,
          verifiedHeader: prof.verifiedHeader,
          profile: prof.profile,
          quantWeightsBase64,
        };
      }
    } catch (err) {
      wsLog('warn', 'model_read_failed', { relativePath, err: err instanceof Error ? err.message : String(err) });
    }
  }

  wsLog('info', 'project_loaded', { relativePath, samples: samples.length, hasModel: Boolean(artifact) });

  return {
    task,
    taskDir: taskDirName,
    slug: safeSlug,
    name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : safeSlug,
    relativePath,
    classes,
    impulse,
    optConfig,
    samples,
    epochHistory,
    evaluation,
    buildLogText,
    artifact,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  };
}

export function readWorkspaceProjectLog(
  task: WorkspaceTaskType,
  slug: string
): { relativePath: string; logText: string; updatedAt: string | null } | null {
  const { projectDir, relativePath } = resolveSafeProjectDir(task, slug);
  const metaPath = path.join(projectDir, 'project.json');
  if (!fs.existsSync(metaPath)) return null;
  assertNotSymlink(metaPath, 'project.json');
  let updatedAt: string | null = null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    if (typeof meta.updatedAt === 'string') updatedAt = meta.updatedAt;
  } catch {
    updatedAt = null;
  }
  const logTxtPath = path.join(projectDir, 'logs', 'build.log');
  if (!fs.existsSync(logTxtPath)) {
    return { relativePath, logText: '(No build log saved yet for this project.)', updatedAt };
  }
  assertNotSymlink(logTxtPath, 'build.log');
  assertInsideRealRoot(logTxtPath, projectDir);
  return {
    relativePath,
    logText: fs.readFileSync(logTxtPath, 'utf8'),
    updatedAt,
  };
}

export function renameWorkspaceProject(
  task: WorkspaceTaskType,
  oldSlug: string,
  newNameRaw: string,
  newSlugRaw?: string
): WorkspaceProjectSummary {
  const src = resolveSafeProjectDir(task, oldSlug);
  const srcMetaPath = path.join(src.projectDir, 'project.json');
  if (!fs.existsSync(src.projectDir) || !fs.existsSync(srcMetaPath)) {
    throw new WorkspaceValidationError(`Model workspace project not found: ${src.safeSlug}`, 404);
  }
  assertNotSymlink(src.projectDir, 'source project directory');
  assertNotSymlink(srcMetaPath, 'source project.json');

  const trimmedName = (newNameRaw ?? '').trim();
  const targetSlugCandidate = (newSlugRaw ?? '').trim() || trimmedName;
  if (
    /[\\/]/.test(targetSlugCandidate) ||
    targetSlugCandidate.includes('..')
  ) {
    throw new WorkspaceValidationError(
      'Project name cannot contain path separators (/, \\) or "..".'
    );
  }
  const safeNewSlug = sanitizeProjectSlug(targetSlugCandidate);
  if (!safeNewSlug || safeNewSlug === '.' || safeNewSlug === '..') {
    throw new WorkspaceValidationError(
      'Invalid new project name. Use letters, numbers, underscores, or hyphens.'
    );
  }

  const dst = resolveSafeProjectDir(task, safeNewSlug);
  const safeDisplayName = (trimmedName || dst.safeSlug).slice(0, MAX_PROJECT_NAME_LEN);
  const now = new Date().toISOString();
  const taskRoot = path.resolve(MODEL_WORKSPACE_ROOT, src.taskDirName);

  const isFolderRename = dst.safeSlug !== src.safeSlug;
  if (isFolderRename) {
    if (fs.existsSync(dst.projectDir)) {
      throw new WorkspaceValidationError(
        `A project folder named "${dst.safeSlug}" already exists in model_workspace/${src.taskDirName}/.`,
        409
      );
    }
    assertInsideRealRoot(src.projectDir, taskRoot);
    assertInsideRealRoot(dst.projectDir, taskRoot);
    fs.renameSync(src.projectDir, dst.projectDir);
    assertNotSymlink(dst.projectDir, 'renamed project directory');
    assertInsideRealRoot(dst.projectDir, taskRoot);
  }

  const dstMetaPath = path.join(dst.projectDir, 'project.json');
  try {
    assertNotSymlink(dstMetaPath, 'project.json');
    const meta = JSON.parse(fs.readFileSync(dstMetaPath, 'utf8')) as Record<string, unknown>;
    meta.slug = dst.safeSlug;
    meta.name = safeDisplayName;
    meta.relativePath = dst.relativePath;
    meta.updatedAt = now;
    atomicWriteFile(dstMetaPath, JSON.stringify(meta, null, 2));

    // Update header lines in logs/build.log while preserving epoch/evaluation history
    const logTxtPath = path.join(dst.projectDir, 'logs', 'build.log');
    if (fs.existsSync(logTxtPath)) {
      try {
        assertNotSymlink(logTxtPath, 'build.log');
        assertInsideRealRoot(logTxtPath, dst.projectDir);
        const existingLog = fs.readFileSync(logTxtPath, 'utf8');
        const updatedLog = existingLog
          .replace(/^Project\s*:.*$/m, `Project   : ${safeDisplayName} (${dst.safeSlug})`)
          .replace(/^Task Dir\s*:.*$/m, `Task Dir  : ${dst.relativePath}`)
          .replace(/^Updated\s*:.*$/m, `Updated   : ${now}`);
        atomicWriteFile(logTxtPath, updatedLog);
      } catch (logErr) {
        wsLog('warn', 'build_log_rename_update_skipped', {
          relativePath: dst.relativePath,
          err: logErr instanceof Error ? logErr.message : String(logErr),
        });
      }
    }

    const modelsDir = path.join(dst.projectDir, 'models');
    const profilePath = path.join(modelsDir, 'profile.json');
    let hasTrainedModel = false;
    let modelFilename: string | null = null;
    let modelBytes = 0;
    if (fs.existsSync(profilePath)) {
      try {
        assertNotSymlink(profilePath, 'profile.json');
        const prof = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as Record<string, unknown>;
        const candidate =
          typeof prof.filename === 'string' ? sanitizeTfliteFilename(prof.filename) : 'trained.tflite';
        const binPath = path.join(modelsDir, candidate);
        if (fs.existsSync(binPath)) {
          assertNotSymlink(binPath, 'model binary');
          hasTrainedModel = true;
          modelFilename = candidate;
          modelBytes = fs.statSync(binPath).size;
        }
      } catch {
        // ignore corrupt profile
      }
    }

    const evalObj =
      meta.evaluation && typeof meta.evaluation === 'object'
        ? (meta.evaluation as Record<string, unknown>)
        : null;

    wsLog('info', 'project_renamed', {
      from: src.relativePath,
      to: dst.relativePath,
      name: safeDisplayName,
    });

    return {
      task,
      taskDir: dst.taskDirName,
      slug: dst.safeSlug,
      name: safeDisplayName,
      relativePath: dst.relativePath,
      sampleCount: Number(meta.sampleCount ?? 0) || 0,
      classCount: Number(meta.classCount ?? 0) || 0,
      hasTrainedModel,
      modelFilename,
      modelBytes,
      epochsCompleted: Number(meta.epochsCompleted ?? 0) || 0,
      primaryMetricName:
        evalObj && typeof evalObj.primaryMetricName === 'string' ? evalObj.primaryMetricName : null,
      primaryMetricValue:
        evalObj && typeof evalObj.primaryMetricValue === 'number' ? evalObj.primaryMetricValue : null,
      createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : now,
      updatedAt: now,
    };
  } catch (err) {
    if (isFolderRename) {
      try {
        if (fs.existsSync(dst.projectDir) && !fs.existsSync(src.projectDir)) {
          fs.renameSync(dst.projectDir, src.projectDir);
        }
      } catch (rbErr) {
        wsLog('error', 'project_rename_rollback_failed', {
          from: dst.relativePath,
          to: src.relativePath,
          err: rbErr instanceof Error ? rbErr.message : String(rbErr),
        });
      }
    }
    throw err;
  }
}

export function deleteWorkspaceProject(task: WorkspaceTaskType, slug: string): boolean {
  const { projectDir, relativePath } = resolveSafeProjectDir(task, slug);
  if (!fs.existsSync(projectDir)) return false;
  assertNotSymlink(projectDir, 'project directory');
  assertInsideRealRoot(projectDir, path.join(MODEL_WORKSPACE_ROOT, TASK_DIR_MAP[task]));
  fs.rmSync(projectDir, { recursive: true, force: true });
  wsLog('info', 'project_deleted', { relativePath });
  return true;
}
