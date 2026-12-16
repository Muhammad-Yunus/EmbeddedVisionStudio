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

async function parseApiResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data?.error || `Server request failed (${res.status})`);
  }
  return data;
}

export async function fetchProjectsList(): Promise<{
  projects: ProjectSummary[];
  activeProjectId: string | null;
}> {
  const res = await fetch('/api/projects', { cache: 'no-store' });
  return parseApiResponse(res);
}

export async function fetchActiveProject(): Promise<StoredProject> {
  const res = await fetch('/api/projects/active', { cache: 'no-store' });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function fetchProjectById(id: string): Promise<StoredProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { cache: 'no-store' });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function createProjectOnServer(
  payload: CreateProjectPayload
): Promise<StoredProject> {
  const res = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function updateProjectOnServer(
  id: string,
  payload: UpdateProjectPayload
): Promise<StoredProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function activateProjectOnServer(id: string): Promise<StoredProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/activate`, {
    method: 'POST',
  });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function duplicateProjectOnServer(
  id: string,
  name?: string
): Promise<StoredProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(name ? { name } : {}),
  });
  const data = await parseApiResponse<{ project: StoredProject }>(res);
  return data.project;
}

export async function deleteProjectOnServer(
  id: string
): Promise<{ ok: boolean; nextActiveProject: StoredProject | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return parseApiResponse(res);
}
