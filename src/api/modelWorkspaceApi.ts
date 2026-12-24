import type {
  ClassLabel,
  CompiledTfliteArtifact,
  DatasetSample,
  EpochMetric,
  EvaluationSummary,
  ImpulseConfig,
  MlTaskType,
  SkeletonPresetId,
  Stm32OptimizationConfig,
  Stm32ProfileReport,
  VerifiedTfliteHeader,
} from '../ml/types';

export interface ModelWorkspaceSummary {
  task: MlTaskType;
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

export interface LoadedModelWorkspaceProject {
  task: MlTaskType;
  taskDir: string;
  slug: string;
  name: string;
  relativePath: string;
  classes: ClassLabel[];
  impulse: ImpulseConfig | null;
  optConfig: Stm32OptimizationConfig | null;
  samples: DatasetSample[];
  epochHistory: EpochMetric[];
  evaluation: EvaluationSummary | null;
  buildLogText: string;
  artifact: CompiledTfliteArtifact | null;
  createdAt: string;
  updatedAt: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const MAX_QUANT_FLOATS = 250_000;

function encodeQuantWeights(weights: Float32Array[]): string[] {
  if (!Array.isArray(weights) || weights.length === 0) return [];
  let totalFloats = 0;
  for (const w of weights) {
    totalFloats += w.length;
    if (totalFloats > MAX_QUANT_FLOATS) return [];
  }
  return weights.map((w) =>
    uint8ToBase64(new Uint8Array(w.buffer, w.byteOffset, w.byteLength))
  );
}

function decodeQuantWeights(encoded: unknown): Float32Array[] {
  if (!Array.isArray(encoded)) return [];
  const result: Float32Array[] = [];
  for (const item of encoded) {
    if (typeof item !== 'string') continue;
    try {
      const bytes = base64ToUint8(item);
      if (bytes.byteLength % 4 !== 0) return [];
      result.push(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    } catch {
      return [];
    }
  }
  return result;
}

export function slugifyModelProjectName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 25000
): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Invalid server response (${res.status}).`);
    }
    if (!res.ok) {
      throw new Error(typeof json.error === 'string' ? json.error : `Request failed (${res.status}).`);
    }
    return json as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function listModelWorkspaceProjects(
  task?: MlTaskType
): Promise<ModelWorkspaceSummary[]> {
  const qs = task ? `?task=${encodeURIComponent(task)}` : '';
  const data = await fetchJsonWithTimeout<{ projects: ModelWorkspaceSummary[] }>(
    `/api/model-workspace${qs}`
  );
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function saveModelWorkspaceProject(params: {
  task: MlTaskType;
  slug: string;
  name: string;
  classes: ClassLabel[];
  impulse: ImpulseConfig;
  optConfig: Stm32OptimizationConfig;
  samples: DatasetSample[];
  epochHistory: EpochMetric[];
  evaluation: EvaluationSummary | null;
  artifact: CompiledTfliteArtifact | null;
}): Promise<ModelWorkspaceSummary> {
  const safeSlug = slugifyModelProjectName(params.slug);
  if (!safeSlug) {
    throw new Error('Invalid project folder name.');
  }
  const body = {
    name: params.name,
    classes: params.classes,
    impulse: params.impulse,
    optConfig: params.optConfig,
    samples: params.samples,
    epochHistory: params.epochHistory,
    evaluation: params.evaluation,
    artifact: params.artifact
      ? {
          filename: params.artifact.filename,
          bytesBase64: uint8ToBase64(params.artifact.bytes),
          labelsText: params.artifact.labelsText,
          task: params.artifact.task,
          inputSize: params.artifact.inputSize,
          colorMode: params.artifact.colorMode,
          skeletonPreset: params.artifact.skeletonPreset,
          verifiedHeader: params.artifact.verifiedHeader,
          profile: params.artifact.profile,
          quantWeightsBase64: encodeQuantWeights(params.artifact.simulatedQuantWeights),
        }
      : null,
  };
  const data = await fetchJsonWithTimeout<{ project: ModelWorkspaceSummary }>(
    `/api/model-workspace/${encodeURIComponent(params.task)}/${encodeURIComponent(safeSlug)}/save`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    45000
  );
  return data.project;
}

export async function loadModelWorkspaceProject(
  task: MlTaskType,
  slug: string
): Promise<LoadedModelWorkspaceProject> {
  const safeSlug = slugifyModelProjectName(slug);
  if (!safeSlug) {
    throw new Error('Invalid project folder name.');
  }
  const data = await fetchJsonWithTimeout<{
    project: {
      task: MlTaskType;
      taskDir: string;
      slug: string;
      name: string;
      relativePath: string;
      classes: ClassLabel[];
      impulse: ImpulseConfig | null;
      optConfig: Stm32OptimizationConfig | null;
      samples: DatasetSample[];
      epochHistory: EpochMetric[];
      evaluation: EvaluationSummary | null;
      buildLogText: string;
      artifact: {
        filename: string;
        bytesBase64: string;
        labelsText: string;
        task: MlTaskType;
        inputSize: number;
        colorMode: 'RGB' | 'GRAYSCALE';
        skeletonPreset?: SkeletonPresetId;
        verifiedHeader: VerifiedTfliteHeader;
        profile: Stm32ProfileReport;
        quantWeightsBase64?: string[];
      } | null;
      createdAt: string;
      updatedAt: string;
    };
  }>(
    `/api/model-workspace/${encodeURIComponent(task)}/${encodeURIComponent(safeSlug)}`,
    undefined,
    45000
  );
  const p = data.project;
  return {
    ...p,
    artifact: p.artifact
      ? {
          bytes: base64ToUint8(p.artifact.bytesBase64),
          filename: p.artifact.filename,
          labelsText: p.artifact.labelsText,
          task: p.artifact.task,
          inputSize: p.artifact.inputSize,
          colorMode: p.artifact.colorMode,
          skeletonPreset: p.artifact.skeletonPreset,
          verifiedHeader: p.artifact.verifiedHeader,
          profile: p.artifact.profile,
          simulatedQuantWeights: decodeQuantWeights(p.artifact.quantWeightsBase64),
        }
      : null,
  };
}

export async function fetchModelWorkspaceLog(
  task: MlTaskType,
  slug: string
): Promise<{ relativePath: string; logText: string; updatedAt: string | null }> {
  const safeSlug = slugifyModelProjectName(slug);
  if (!safeSlug) {
    throw new Error('Invalid project folder name.');
  }
  return fetchJsonWithTimeout<{ relativePath: string; logText: string; updatedAt: string | null }>(
    `/api/model-workspace/${encodeURIComponent(task)}/${encodeURIComponent(safeSlug)}/log`,
    undefined,
    15000
  );
}

export async function renameModelWorkspaceProject(
  task: MlTaskType,
  oldSlug: string,
  newName: string,
  newSlug?: string
): Promise<ModelWorkspaceSummary> {
  const safeOldSlug = slugifyModelProjectName(oldSlug);
  const safeNewSlug = slugifyModelProjectName(newSlug || newName);
  if (!safeOldSlug || !safeNewSlug) {
    throw new Error('Invalid project folder name. Use letters, numbers, underscores, or hyphens.');
  }
  const data = await fetchJsonWithTimeout<{ project: ModelWorkspaceSummary }>(
    `/api/model-workspace/${encodeURIComponent(task)}/${encodeURIComponent(safeOldSlug)}/rename`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newName.trim() || safeNewSlug,
        newSlug: safeNewSlug,
      }),
    },
    15000
  );
  return data.project;
}

export async function deleteModelWorkspaceProject(
  task: MlTaskType,
  slug: string
): Promise<void> {
  const safeSlug = slugifyModelProjectName(slug);
  if (!safeSlug) {
    throw new Error('Invalid project folder name.');
  }
  await fetchJsonWithTimeout<{ ok: boolean }>(
    `/api/model-workspace/${encodeURIComponent(task)}/${encodeURIComponent(safeSlug)}`,
    { method: 'DELETE' }
  );
}
