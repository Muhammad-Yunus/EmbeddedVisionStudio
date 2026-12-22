import type { FlowEdge, FlowNode, Stm32PinConfig } from '../types/studio';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  board: string;
  presetId: string | null;
  nodeCount: number;
  edgeCount: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredProject extends ProjectSummary {
  nodes: FlowNode[];
  edges: FlowEdge[];
  pins: Stm32PinConfig[];
  softwareModules: string[];
  customCode: string | null;
}

export interface CreateProjectPayload {
  name: string;
  description?: string;
  board?: string;
  presetId?: string | null;
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  pins?: Stm32PinConfig[];
  softwareModules?: string[];
  customCode?: string | null;
  activate?: boolean;
}

export interface UpdateProjectPayload {
  name?: string;
  description?: string;
  board?: string;
  presetId?: string | null;
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  pins?: Stm32PinConfig[];
  softwareModules?: string[];
  customCode?: string | null;
  isActive?: boolean;
}

export interface ProjectVersionSummary {
  id: string;
  projectId: string;
  versionNumber: number;
  label: string;
  note: string;
  presetId: string | null;
  nodeCount: number;
  edgeCount: number;
  hasCustomCode: boolean;
  createdAt: string;
}

export interface CreateProjectVersionPayload {
  label?: string;
  note?: string;
  presetId?: string | null;
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  pins?: Stm32PinConfig[];
  softwareModules?: string[];
  customCode?: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly method: string,
    public readonly endpoint: string,
    public readonly requestId?: string,
    public readonly durationMs?: number,
    public readonly isTimeout = false
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function formatApiErrorMessage(err: unknown, fallback = 'Unexpected error'): string {
  if (err instanceof ApiError) {
    const traceSuffix = err.requestId ? ` [ref: ${err.requestId}]` : '';
    return `${err.message}${traceSuffix}`;
  }
  return err instanceof Error ? err.message : fallback;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 350;

function generateClientRequestId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const stamp = Date.now().toString(36).slice(-4);
  return `creq_${stamp}${rand}`;
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function isValidStoredProjectShape(value: unknown): value is StoredProject {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<StoredProject>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    Array.isArray(obj.nodes) &&
    Array.isArray(obj.edges) &&
    Array.isArray(obj.pins) &&
    Array.isArray(obj.softwareModules)
  );
}

function isValidVersionSummaryShape(value: unknown): value is ProjectVersionSummary {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<ProjectVersionSummary>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.projectId === 'string' &&
    typeof obj.versionNumber === 'number' &&
    typeof obj.label === 'string'
  );
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  retries?: number;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestJson<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Retry only idempotent GET calls on transient failures to prevent duplicate mutations
  const maxRetries = method === 'GET' ? (options.retries ?? 1) : 0;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const requestId = generateClientRequestId();
    const startedAt = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        'x-request-id': requestId,
        Accept: 'application/json',
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const res = await fetch(endpoint, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
        signal: controller.signal,
      });

      const durationMs = Math.round(performance.now() - startedAt);
      const serverReqId = res.headers.get('x-request-id') || requestId;
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();

      let parsed: Record<string, unknown> | null = null;
      if (rawText.length > 0 && contentType.includes('application/json')) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          throw new ApiError(
            `Invalid JSON response from server (${res.status})`,
            res.status,
            method,
            endpoint,
            serverReqId,
            durationMs
          );
        }
      } else if (rawText.length > 0) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      const effectiveReqId =
        (parsed && typeof parsed.requestId === 'string' && parsed.requestId) || serverReqId;

      if (!res.ok) {
        const message =
          (parsed && typeof parsed.error === 'string' && parsed.error) ||
          `Server request failed (${res.status})`;
        const apiErr = new ApiError(message, res.status, method, endpoint, effectiveReqId, durationMs);

        if (attempt < maxRetries && isRetryableStatus(res.status)) {
          console.warn('[ProjectsAPI:retry]', {
            method,
            endpoint,
            status: res.status,
            attempt: attempt + 1,
            requestId: effectiveReqId,
            durationMs,
          });
          await waitMs(RETRY_DELAY_MS * (attempt + 1));
          lastError = apiErr;
          continue;
        }

        console.error('[ProjectsAPI:error]', {
          method,
          endpoint,
          status: res.status,
          requestId: effectiveReqId,
          durationMs,
          error: message,
        });
        throw apiErr;
      }

      if (!parsed) {
        throw new ApiError(
          `Unexpected empty or non-JSON response (${res.status})`,
          res.status,
          method,
          endpoint,
          effectiveReqId,
          durationMs
        );
      }

      console.debug('[ProjectsAPI:ok]', {
        method,
        endpoint,
        status: res.status,
        requestId: effectiveReqId,
        durationMs,
      });
      return parsed as T;
    } catch (err) {
      const durationMs = Math.round(performance.now() - startedAt);
      const isAbort = err instanceof DOMException && err.name === 'AbortError';

      if (err instanceof ApiError) {
        lastError = err;
        throw err;
      }

      const apiErr = new ApiError(
        isAbort
          ? `Server request timed out after ${Math.round(timeoutMs / 1000)}s.`
          : err instanceof Error
            ? `Network error: ${err.message}`
            : 'Network error while contacting server.',
        isAbort ? 408 : 0,
        method,
        endpoint,
        requestId,
        durationMs,
        isAbort
      );
      lastError = apiErr;

      if (attempt < maxRetries) {
        console.warn('[ProjectsAPI:retry_network]', {
          method,
          endpoint,
          attempt: attempt + 1,
          requestId,
          durationMs,
          error: apiErr.message,
        });
        await waitMs(RETRY_DELAY_MS * (attempt + 1));
        continue;
      }

      console.error('[ProjectsAPI:network_error]', {
        method,
        endpoint,
        requestId,
        durationMs,
        isTimeout: isAbort,
        error: apiErr.message,
      });
      throw apiErr;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Request failed for ${endpoint}`);
}

export async function fetchProjectsList(): Promise<{
  projects: ProjectSummary[];
  activeProjectId: string | null;
}> {
  const data = await requestJson<{
    projects?: unknown;
    activeProjectId?: unknown;
  }>('/api/projects');
  if (!Array.isArray(data.projects)) {
    throw new ApiError('Server returned invalid projects list payload.', 500, 'GET', '/api/projects');
  }
  return {
    projects: data.projects as ProjectSummary[],
    activeProjectId: typeof data.activeProjectId === 'string' ? data.activeProjectId : null,
  };
}

export async function fetchActiveProject(): Promise<StoredProject> {
  const data = await requestJson<{ project?: unknown }>('/api/projects/active');
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid active project payload.', 500, 'GET', '/api/projects/active');
  }
  return data.project;
}

export async function fetchProjectById(id: string): Promise<StoredProject> {
  const endpoint = `/api/projects/${encodeURIComponent(id)}`;
  const data = await requestJson<{ project?: unknown }>(endpoint);
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid project payload.', 500, 'GET', endpoint);
  }
  return data.project;
}

export async function createProjectOnServer(
  payload: CreateProjectPayload
): Promise<StoredProject> {
  const data = await requestJson<{ project?: unknown }>('/api/projects', {
    method: 'POST',
    body: payload,
  });
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid created project payload.', 500, 'POST', '/api/projects');
  }
  return data.project;
}

export async function updateProjectOnServer(
  id: string,
  payload: UpdateProjectPayload
): Promise<StoredProject> {
  const endpoint = `/api/projects/${encodeURIComponent(id)}`;
  const data = await requestJson<{ project?: unknown }>(endpoint, {
    method: 'PUT',
    body: payload,
  });
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid updated project payload.', 500, 'PUT', endpoint);
  }
  return data.project;
}

export async function activateProjectOnServer(id: string): Promise<StoredProject> {
  const endpoint = `/api/projects/${encodeURIComponent(id)}/activate`;
  const data = await requestJson<{ project?: unknown }>(endpoint, {
    method: 'POST',
  });
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid activated project payload.', 500, 'POST', endpoint);
  }
  return data.project;
}

export async function duplicateProjectOnServer(
  id: string,
  name?: string
): Promise<StoredProject> {
  const endpoint = `/api/projects/${encodeURIComponent(id)}/duplicate`;
  const data = await requestJson<{ project?: unknown }>(endpoint, {
    method: 'POST',
    body: name ? { name } : {},
  });
  if (!isValidStoredProjectShape(data.project)) {
    throw new ApiError('Server returned invalid duplicated project payload.', 500, 'POST', endpoint);
  }
  return data.project;
}

export async function deleteProjectOnServer(
  id: string
): Promise<{ ok: boolean; nextActiveProject: StoredProject | null }> {
  const endpoint = `/api/projects/${encodeURIComponent(id)}`;
  const data = await requestJson<{ ok?: unknown; nextActiveProject?: unknown }>(endpoint, {
    method: 'DELETE',
  });
  return {
    ok: Boolean(data.ok),
    nextActiveProject: isValidStoredProjectShape(data.nextActiveProject)
      ? data.nextActiveProject
      : null,
  };
}

export async function fetchProjectVersions(
  projectId: string
): Promise<ProjectVersionSummary[]> {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/versions`;
  const data = await requestJson<{ versions?: unknown }>(endpoint);
  if (!Array.isArray(data.versions) || !data.versions.every(isValidVersionSummaryShape)) {
    throw new ApiError('Server returned invalid version history payload.', 500, 'GET', endpoint);
  }
  return data.versions;
}

export async function createProjectVersionOnServer(
  projectId: string,
  payload: CreateProjectVersionPayload
): Promise<ProjectVersionSummary> {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/versions`;
  const data = await requestJson<{ version?: unknown }>(endpoint, {
    method: 'POST',
    body: payload,
  });
  if (!isValidVersionSummaryShape(data.version)) {
    throw new ApiError('Server returned invalid saved version payload.', 500, 'POST', endpoint);
  }
  return data.version;
}

export async function restoreProjectVersionOnServer(
  projectId: string,
  versionId: string
): Promise<{ project: StoredProject; version: ProjectVersionSummary }> {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/restore`;
  const data = await requestJson<{ project?: unknown; version?: unknown }>(endpoint, {
    method: 'POST',
  });
  if (!isValidStoredProjectShape(data.project) || !isValidVersionSummaryShape(data.version)) {
    throw new ApiError('Server returned invalid restore response payload.', 500, 'POST', endpoint);
  }
  return {
    project: data.project,
    version: data.version,
  };
}

export async function deleteProjectVersionOnServer(
  projectId: string,
  versionId: string
): Promise<{ ok: boolean }> {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`;
  const data = await requestJson<{ ok?: unknown }>(endpoint, {
    method: 'DELETE',
  });
  return { ok: Boolean(data.ok) };
}
