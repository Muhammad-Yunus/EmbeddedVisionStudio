import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { INITIAL_FLOW_EDGES, INITIAL_FLOW_NODES } from '../src/data/nodeCatalog';
import { INITIAL_STM32H743_PINS } from '../src/data/stm32h743Pinout';
import type { FlowEdge, FlowNode, Stm32PinConfig } from '../src/types/studio';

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

export interface CreateProjectInput {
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

export interface UpdateProjectInput {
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

export interface StoredProjectVersion extends ProjectVersionSummary {
  nodes: FlowNode[];
  edges: FlowEdge[];
  pins: Stm32PinConfig[];
  softwareModules: string[];
  customCode: string | null;
}

export interface CreateProjectVersionInput {
  label?: string;
  note?: string;
  presetId?: string | null;
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  pins?: Stm32PinConfig[];
  softwareModules?: string[];
  customCode?: string | null;
}

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  board: string;
  preset_id: string | null;
  nodes_json: string;
  edges_json: string;
  pins_json: string;
  software_modules_json: string;
  custom_code: string | null;
  node_count: number;
  edge_count: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface SummaryRow {
  id: string;
  name: string;
  description: string;
  board: string;
  preset_id: string | null;
  node_count: number;
  edge_count: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

const DEFAULT_BOARD = 'WeAct_STM32H743VIT6';
const DEFAULT_SOFTWARE_MODULES = ['sensor', 'image', 'time', 'pyb'];
const PROJECT_ID_REGEX = /^[a-zA-Z0-9_-]{3,64}$/;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'studio.db');
const VERSION_WARN_THRESHOLD = 50;
const LARGE_PAYLOAD_WARN_BYTES = 1_000_000;

let dbInstance: DatabaseSync | null = null;

export class VersionDataCorruptError extends Error {
  constructor(message: string, public readonly versionId: string) {
    super(message);
    this.name = 'VersionDataCorruptError';
  }
}

function dbLog(
  level: 'info' | 'warn' | 'error',
  op: string,
  details?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    component: 'sqlite',
    op,
    ...(details ?? {}),
  };
  const line = `[SQLite:${op}] ${JSON.stringify(payload)}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function isBusySqliteError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { errcode?: number; code?: string } | null)?.code;
  return (
    code === 'ERR_SQLITE_ERROR' && /busy|locked/i.test(msg)
  ) || /SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(msg);
}

function isUniqueIdError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}

function sleepSyncMs(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

function runInTransaction<T>(db: DatabaseSync, opName: string, fn: () => T): T {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let begun = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      begun = true;
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      if (begun) {
        try {
          db.exec('ROLLBACK');
        } catch (rbErr) {
          dbLog('warn', 'rollback_failed', {
            parentOp: opName,
            error: rbErr instanceof Error ? rbErr.message : String(rbErr),
          });
        }
      }
      if (attempt < maxAttempts && isBusySqliteError(err)) {
        const delayMs = 25 * attempt + Math.floor(Math.random() * 25);
        dbLog('warn', 'txn_retry_busy', { opName, attempt, delayMs });
        sleepSyncMs(delayMs);
        continue;
      }
      dbLog('error', 'txn_failed', {
        opName,
        attempt,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
  throw new Error(`Transaction ${opName} exhausted retries.`);
}

export function isValidProjectId(id: unknown): id is string {
  return typeof id === 'string' && PROJECT_ID_REGEX.test(id);
}

const VERSION_ID_REGEX = /^ver_[a-zA-Z0-9_-]{6,32}$/;

export function isValidVersionId(id: unknown): id is string {
  return typeof id === 'string' && VERSION_ID_REGEX.test(id);
}

function generateProjectId(): string {
  return `prj_${crypto.randomBytes(6).toString('hex')}`;
}

function generateVersionId(): string {
  return `ver_${crypto.randomBytes(6).toString('hex')}`;
}

const VALID_PIN_CATEGORIES = new Set([
  'gpio',
  'comm',
  'analog',
  'system',
  'power',
  'ground',
  'unassigned',
]);

const VALID_NODE_THEMES = new Set([
  'peach',
  'sky',
  'periwinkle',
  'lavender',
  'mint',
  'butter',
  'cyan',
]);

const PY_IDENT_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function normalizePins(rawPins: unknown): Stm32PinConfig[] {
  if (!Array.isArray(rawPins) || rawPins.length === 0) {
    return INITIAL_STM32H743_PINS;
  }
  const overridesById = new Map<string, Partial<Stm32PinConfig>>();
  for (const raw of rawPins.slice(0, 128)) {
    if (!raw || typeof raw !== 'object') continue;
    const sp = raw as Partial<Stm32PinConfig>;
    if (typeof sp.id !== 'string' || !sp.id.trim()) continue;
    overridesById.set(sp.id.trim(), sp);
  }
  if (overridesById.size === 0) {
    return INITIAL_STM32H743_PINS;
  }
  return INITIAL_STM32H743_PINS.map((def) => {
    const sp = overridesById.get(def.id);
    if (!sp) return def;
    let fn = typeof sp.activeFunction === 'string' && sp.activeFunction.trim() ? sp.activeFunction.trim().slice(0, 64) : def.activeFunction;
    if (def.id === 'PD15' && fn === 'PWM_CH4') fn = 'TIM4_CH4';
    if (def.id === 'PB13' && fn === 'PWM_CH1') fn = 'TIM1_CH1N';
    const category =
      typeof sp.category === 'string' && VALID_PIN_CATEGORIES.has(sp.category)
        ? (sp.category as Stm32PinConfig['category'])
        : def.category;
    return {
      ...def,
      activeFunction: fn,
      category,
      peripheralGroup:
        typeof sp.peripheralGroup === 'string' ? sp.peripheralGroup : def.peripheralGroup,
      calloutVisible:
        typeof sp.calloutVisible === 'boolean' ? sp.calloutVisible : def.calloutVisible,
    };
  });
}

function sanitizePorts(rawPorts: unknown): FlowNode['inputs'] {
  if (!Array.isArray(rawPorts)) return [];
  const out: FlowNode['inputs'] = [];
  for (const p of rawPorts.slice(0, 16)) {
    if (!p || typeof p !== 'object') continue;
    const obj = p as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 48) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 48) : id;
    const dataType = typeof obj.dataType === 'string' ? obj.dataType.trim().slice(0, 32) : 'any';
    if (!id) continue;
    out.push({
      id,
      label: label || id,
      dataType: dataType as FlowNode['inputs'][number]['dataType'],
    });
  }
  return out;
}

function sanitizeParams(rawParams: unknown): Record<string, string | number | boolean> {
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) return {};
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(rawParams as Record<string, unknown>).slice(0, 64)) {
    const key = k.trim().slice(0, 64);
    if (!key) continue;
    if (typeof v === 'boolean') {
      clean[key] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      clean[key] = v;
    } else if (typeof v === 'string') {
      clean[key] = v.slice(0, 500);
    }
  }
  return clean;
}

const VALID_NODE_CATEGORIES = new Set<FlowNode['category']>([
  'SOURCES',
  'AI & DEEP LEARNING',
  'TRACKING & ANALYTICS',
  'IMAGE PROCESSING',
  'DISPLAY & OSD',
  'PERIPHERALS & COMM',
  'GPIO & HARDWARE',
  'LOGIC & CONTROL',
]);

const VALID_PERIPHERAL_RESOURCES = new Set<NonNullable<FlowNode['peripheralResource']>>([
  'Camera',
  'TFT',
  'SD',
  'PWM',
  'I2C',
  'SPI',
  'UART',
  'ADC',
]);

const VALID_PREVIEW_STAGES = new Set<NonNullable<FlowNode['previewStage']>>([
  'raw',
  'preprocess',
  'detect',
  'display',
  'storage',
]);

function sanitizeNodes(rawNodes: unknown): FlowNode[] {
  if (!Array.isArray(rawNodes)) return [];
  const seenIds = new Set<string>();
  const clean: FlowNode[] = [];
  for (const raw of rawNodes.slice(0, 200)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    const type = typeof obj.type === 'string' ? obj.type.trim().slice(0, 64) : '';
    if (!id || !type || seenIds.has(id)) continue;
    seenIds.add(id);
    const themeRaw = typeof obj.theme === 'string' ? obj.theme : 'sky';
    const theme = (VALID_NODE_THEMES.has(themeRaw) ? themeRaw : 'sky') as FlowNode['theme'];
    const catRaw = typeof obj.category === 'string' ? obj.category.trim() : '';
    const category: FlowNode['category'] = VALID_NODE_CATEGORIES.has(catRaw as FlowNode['category'])
      ? (catRaw as FlowNode['category'])
      : 'IMAGE PROCESSING';
    const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 40;
    const y = typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 40;
    const width =
      typeof obj.width === 'number' && Number.isFinite(obj.width)
        ? Math.max(180, Math.min(420, obj.width))
        : 224;
    const node: FlowNode = {
      id,
      type: type as FlowNode['type'],
      title:
        typeof obj.title === 'string' && obj.title.trim()
          ? obj.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 96)
          : type,
      subtitle:
        typeof obj.subtitle === 'string'
          ? obj.subtitle.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
          : '',
      category,
      theme,
      x,
      y,
      width,
      inputs: sanitizePorts(obj.inputs),
      outputs: sanitizePorts(obj.outputs),
      params: sanitizeParams(obj.params),
    };
    if (typeof obj.hasPreview === 'boolean') node.hasPreview = obj.hasPreview;
    if (typeof obj.previewEnabled === 'boolean') node.previewEnabled = obj.previewEnabled;
    if (
      typeof obj.previewStage === 'string' &&
      VALID_PREVIEW_STAGES.has(obj.previewStage as NonNullable<FlowNode['previewStage']>)
    ) {
      node.previewStage = obj.previewStage as FlowNode['previewStage'];
    }
    if (
      typeof obj.peripheralResource === 'string' &&
      VALID_PERIPHERAL_RESOURCES.has(obj.peripheralResource.trim() as NonNullable<FlowNode['peripheralResource']>)
    ) {
      node.peripheralResource = obj.peripheralResource.trim() as FlowNode['peripheralResource'];
    }
    if (Array.isArray(obj.boundPins)) {
      node.boundPins = obj.boundPins
        .filter((bp): bp is string => typeof bp === 'string' && /^P[A-K]\d{1,2}$/i.test(bp.trim()))
        .map((bp) => bp.trim().toUpperCase())
        .slice(0, 16);
    }
    clean.push(node);
  }
  return clean;
}

function sanitizeEdges(rawEdges: unknown): FlowEdge[] {
  if (!Array.isArray(rawEdges)) return [];
  const seenIds = new Set<string>();
  const clean: FlowEdge[] = [];
  for (const raw of rawEdges.slice(0, 400)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 96) : '';
    const sourceNodeId = typeof obj.sourceNodeId === 'string' ? obj.sourceNodeId.trim().slice(0, 80) : '';
    const sourcePortId = typeof obj.sourcePortId === 'string' ? obj.sourcePortId.trim().slice(0, 48) : '';
    const targetNodeId = typeof obj.targetNodeId === 'string' ? obj.targetNodeId.trim().slice(0, 80) : '';
    const targetPortId = typeof obj.targetPortId === 'string' ? obj.targetPortId.trim().slice(0, 48) : '';
    if (!id || !sourceNodeId || !sourcePortId || !targetNodeId || !targetPortId) continue;
    if (sourceNodeId === targetNodeId || seenIds.has(id)) continue;
    seenIds.add(id);
    clean.push({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
  }
  return clean;
}

function filterDanglingEdges(
  edges: FlowEdge[],
  nodes: FlowNode[],
  context: string
): FlowEdge[] {
  if (edges.length === 0) return edges;
  const nodeIds = new Set(nodes.map((n) => n.id));
  const kept = edges.filter(
    (e) => nodeIds.has(e.sourceNodeId) && nodeIds.has(e.targetNodeId)
  );
  const dropped = edges.length - kept.length;
  if (dropped > 0) {
    dbLog('warn', 'dropped_dangling_edges', { context, dropped, kept: kept.length });
  }
  return kept;
}

function sanitizeSoftwareModules(rawMods: unknown): string[] {
  if (!Array.isArray(rawMods)) return [...DEFAULT_SOFTWARE_MODULES];
  const clean = rawMods
    .filter((m): m is string => typeof m === 'string' && PY_IDENT_REGEX.test(m.trim()))
    .map((m) => m.trim().slice(0, 48))
    .slice(0, 64);
  return clean.length > 0 ? Array.from(new Set(clean)) : [...DEFAULT_SOFTWARE_MODULES];
}

function sanitizeName(name: unknown, fallback = 'Untitled STM32H7 Project'): string {
  if (typeof name !== 'string') return fallback;
  const trimmed = stripControlChars(name).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeDescription(desc: unknown): string {
  if (typeof desc !== 'string') return '';
  return stripControlChars(desc).trim().slice(0, 600);
}

function sanitizeBoard(board: unknown): string {
  if (typeof board !== 'string') return DEFAULT_BOARD;
  const trimmed = stripControlChars(board).replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : DEFAULT_BOARD;
}

function sanitizePresetId(presetId: unknown): string | null {
  if (typeof presetId !== 'string') return null;
  const trimmed = stripControlChars(presetId).trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeCustomCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  return code.slice(0, 250000);
}

function warnIfLargePayload(op: string, id: string, serializedBytes: number): void {
  if (serializedBytes > LARGE_PAYLOAD_WARN_BYTES) {
    dbLog('warn', 'large_payload', { op, id, bytes: serializedBytes });
  }
}

function mapSummaryRow(row: SummaryRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    board: row.board,
    presetId: row.preset_id ?? null,
    nodeCount: Number(row.node_count ?? 0),
    edgeCount: Number(row.edge_count ?? 0),
    isActive: Number(row.is_active) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectRow(row: ProjectRow): StoredProject {
  let nodes: FlowNode[] = INITIAL_FLOW_NODES;
  let edges: FlowEdge[] = INITIAL_FLOW_EDGES;
  let pins: Stm32PinConfig[] = INITIAL_STM32H743_PINS;
  let softwareModules: string[] = [...DEFAULT_SOFTWARE_MODULES];
  const corruptedFields: string[] = [];

  try {
    const parsedNodes = JSON.parse(row.nodes_json);
    if (!Array.isArray(parsedNodes)) throw new Error('nodes_json is not an array');
    nodes = sanitizeNodes(parsedNodes);
  } catch (err) {
    corruptedFields.push('nodes_json');
    dbLog('error', 'corrupt_project_field', {
      projectId: row.id,
      field: 'nodes_json',
      error: err instanceof Error ? err.message : String(err),
    });
    nodes = INITIAL_FLOW_NODES;
  }
  try {
    const parsedEdges = JSON.parse(row.edges_json);
    if (!Array.isArray(parsedEdges)) throw new Error('edges_json is not an array');
    edges = filterDanglingEdges(sanitizeEdges(parsedEdges), nodes, `project:${row.id}`);
  } catch (err) {
    corruptedFields.push('edges_json');
    dbLog('error', 'corrupt_project_field', {
      projectId: row.id,
      field: 'edges_json',
      error: err instanceof Error ? err.message : String(err),
    });
    edges = corruptedFields.includes('nodes_json') ? INITIAL_FLOW_EDGES : [];
  }
  try {
    const parsedPins = JSON.parse(row.pins_json);
    if (!Array.isArray(parsedPins)) throw new Error('pins_json is not an array');
    pins = normalizePins(parsedPins);
  } catch (err) {
    corruptedFields.push('pins_json');
    dbLog('error', 'corrupt_project_field', {
      projectId: row.id,
      field: 'pins_json',
      error: err instanceof Error ? err.message : String(err),
    });
    pins = INITIAL_STM32H743_PINS;
  }
  try {
    const parsedMods = JSON.parse(row.software_modules_json);
    if (!Array.isArray(parsedMods)) throw new Error('software_modules_json is not an array');
    softwareModules = sanitizeSoftwareModules(parsedMods);
  } catch (err) {
    corruptedFields.push('software_modules_json');
    dbLog('error', 'corrupt_project_field', {
      projectId: row.id,
      field: 'software_modules_json',
      error: err instanceof Error ? err.message : String(err),
    });
    softwareModules = [...DEFAULT_SOFTWARE_MODULES];
  }

  if (corruptedFields.length > 0) {
    dbLog('warn', 'project_recovered_with_defaults', {
      projectId: row.id,
      corruptedFields,
    });
  }

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    board: row.board,
    presetId: row.preset_id ?? null,
    nodes,
    edges,
    pins,
    softwareModules,
    customCode: row.custom_code ?? null,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    isActive: Number(row.is_active) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function seedDefaultProjectIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number };
  const cnt = Number(countRow?.cnt ?? 0);

  if (cnt === 1) {
    const legacyDefault = db
      .prepare('SELECT id, preset_id FROM projects WHERE id = ?')
      .get('prj_default_tflite_inspector') as { id: string; preset_id: string | null } | undefined;
    if (legacyDefault && legacyDefault.preset_id === 'preset_01_smart_tflite_inspector') {
      db.prepare('UPDATE projects SET preset_id = ?, is_active = 0 WHERE id = ?').run(
        'preset_02_smart_tflite_inspector',
        'prj_default_tflite_inspector'
      );
    } else {
      return;
    }
  } else if (cnt > 0) {
    return;
  }

  const now = new Date().toISOString();
  const id = 'prj_default_camera_to_lcd';
  const exists = db.prepare('SELECT id FROM projects WHERE id = ?').get(id) as { id: string } | undefined;
  if (exists) return;

  db.prepare(
    `INSERT INTO projects (
      id, name, description, board, preset_id,
      nodes_json, edges_json, pins_json, software_modules_json, custom_code,
      node_count, edge_count, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    'Simple Camera to 0.96" LCD',
    'Default WeAct STM32H743VIT6 OpenMV v4.4.1 camera direct to 0.96" ST7735 SPI4 LCD demo with OV7670 (0x76) safety & color fix.',
    DEFAULT_BOARD,
    'preset_01_camera_to_lcd',
    JSON.stringify(INITIAL_FLOW_NODES),
    JSON.stringify(INITIAL_FLOW_EDGES),
    JSON.stringify(INITIAL_STM32H743_PINS),
    JSON.stringify(DEFAULT_SOFTWARE_MODULES),
    null,
    INITIAL_FLOW_NODES.length,
    INITIAL_FLOW_EDGES.length,
    1,
    now,
    now
  );
}

export function getProjectsDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const startedAt = Date.now();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_FILE_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      board TEXT NOT NULL DEFAULT 'WeAct_STM32H743VIT6',
      preset_id TEXT,
      nodes_json TEXT NOT NULL,
      edges_json TEXT NOT NULL,
      pins_json TEXT NOT NULL,
      software_modules_json TEXT NOT NULL,
      custom_code TEXT,
      node_count INTEGER NOT NULL DEFAULT 0,
      edge_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);

    CREATE TABLE IF NOT EXISTS project_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      label TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      preset_id TEXT,
      nodes_json TEXT NOT NULL,
      edges_json TEXT NOT NULL,
      pins_json TEXT NOT NULL,
      software_modules_json TEXT NOT NULL,
      custom_code TEXT,
      node_count INTEGER NOT NULL DEFAULT 0,
      edge_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id, version_number DESC);
  `);

  seedDefaultProjectIfEmpty(db);
  dbInstance = db;

  const projCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number } | undefined)?.cnt ?? 0
  );
  const verCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM project_versions').get() as { cnt: number } | undefined)?.cnt ?? 0
  );
  dbLog('info', 'init', {
    dbPath: path.relative(process.cwd(), DB_FILE_PATH),
    projectCount: projCount,
    versionCount: verCount,
    durationMs: Date.now() - startedAt,
  });
  return db;
}

export function listProjects(): ProjectSummary[] {
  const db = getProjectsDb();
  const rows = db
    .prepare(
      `SELECT id, name, description, board, preset_id, node_count, edge_count, is_active, created_at, updated_at
       FROM projects
       ORDER BY is_active DESC, updated_at DESC`
    )
    .all() as unknown as SummaryRow[];
  return rows.map(mapSummaryRow);
}

export function getProjectById(id: string): StoredProject | null {
  if (!isValidProjectId(id)) return null;
  const db = getProjectsDb();
  const row = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(id) as unknown as ProjectRow | undefined;
  return row ? mapProjectRow(row) : null;
}

export function getActiveProject(): StoredProject {
  const db = getProjectsDb();
  seedDefaultProjectIfEmpty(db);

  let row = db
    .prepare('SELECT * FROM projects WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1')
    .get() as unknown as ProjectRow | undefined;

  if (!row) {
    row = db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC LIMIT 1')
      .get() as unknown as ProjectRow | undefined;
    if (row) {
      dbLog('warn', 'active_project_recovered', { projectId: row.id });
      db.prepare('UPDATE projects SET is_active = 1 WHERE id = ?').run(row.id);
      row.is_active = 1;
    }
  }

  if (!row) {
    dbLog('error', 'no_active_project_after_seed');
    throw new Error('Failed to load or seed an active project in SQLite database.');
  }

  return mapProjectRow(row);
}

export function createProject(input: CreateProjectInput): StoredProject {
  const startedAt = Date.now();
  const db = getProjectsDb();
  const now = new Date().toISOString();

  const name = sanitizeName(input.name);
  const description = sanitizeDescription(input.description);
  const board = sanitizeBoard(input.board);
  const presetId = sanitizePresetId(input.presetId);
  const nodes = input.nodes !== undefined ? sanitizeNodes(input.nodes) : [];
  const edges =
    input.edges !== undefined
      ? filterDanglingEdges(sanitizeEdges(input.edges), nodes, 'createProject')
      : [];
  const pins = input.pins !== undefined ? normalizePins(input.pins) : INITIAL_STM32H743_PINS;
  const softwareModules = sanitizeSoftwareModules(input.softwareModules);
  const customCode = sanitizeCustomCode(input.customCode);
  const shouldActivate = input.activate !== false;

  const nodesJson = JSON.stringify(nodes);
  const edgesJson = JSON.stringify(edges);
  const pinsJson = JSON.stringify(pins);
  const modulesJson = JSON.stringify(softwareModules);
  const totalBytes = nodesJson.length + edgesJson.length + pinsJson.length + modulesJson.length + (customCode?.length ?? 0);

  let createdId = '';
  for (let idAttempt = 1; idAttempt <= 3; idAttempt++) {
    const id = generateProjectId();
    try {
      runInTransaction(db, 'createProject', () => {
        if (shouldActivate) {
          db.prepare('UPDATE projects SET is_active = 0 WHERE is_active = 1').run();
        }
        db.prepare(
          `INSERT INTO projects (
            id, name, description, board, preset_id,
            nodes_json, edges_json, pins_json, software_modules_json, custom_code,
            node_count, edge_count, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          name,
          description,
          board,
          presetId,
          nodesJson,
          edgesJson,
          pinsJson,
          modulesJson,
          customCode,
          nodes.length,
          edges.length,
          shouldActivate ? 1 : 0,
          now,
          now
        );
      });
      createdId = id;
      break;
    } catch (err) {
      if (idAttempt < 3 && isUniqueIdError(err)) {
        dbLog('warn', 'project_id_collision_retry', { idAttempt });
        continue;
      }
      throw err;
    }
  }

  warnIfLargePayload('createProject', createdId, totalBytes);
  dbLog('info', 'create_project', {
    projectId: createdId,
    name,
    nodes: nodes.length,
    edges: edges.length,
    activated: shouldActivate,
    bytes: totalBytes,
    durationMs: Date.now() - startedAt,
  });

  const saved = getProjectById(createdId);
  if (!saved) {
    throw new Error(`Project ${createdId} could not be read back after insert.`);
  }
  return saved;
}

export function updateProject(id: string, input: UpdateProjectInput): StoredProject | null {
  if (!isValidProjectId(id)) return null;
  const startedAt = Date.now();
  const db = getProjectsDb();
  const now = new Date().toISOString();

  const updated = runInTransaction(db, 'updateProject', () => {
    const existingRow = db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(id) as unknown as ProjectRow | undefined;
    if (!existingRow) return null;
    const existing = mapProjectRow(existingRow);

    const name = input.name !== undefined ? sanitizeName(input.name, existing.name) : existing.name;
    const description =
      input.description !== undefined ? sanitizeDescription(input.description) : existing.description;
    const board = input.board !== undefined ? sanitizeBoard(input.board) : existing.board;
    const presetId =
      input.presetId !== undefined ? sanitizePresetId(input.presetId) : existing.presetId;
    const nodes = input.nodes !== undefined ? sanitizeNodes(input.nodes) : existing.nodes;
    const rawEdges = input.edges !== undefined ? sanitizeEdges(input.edges) : existing.edges;
    const edges = filterDanglingEdges(rawEdges, nodes, `updateProject:${id}`);
    const pins = input.pins !== undefined ? normalizePins(input.pins) : existing.pins;
    const softwareModules =
      input.softwareModules !== undefined
        ? sanitizeSoftwareModules(input.softwareModules)
        : existing.softwareModules;
    const customCode =
      input.customCode !== undefined ? sanitizeCustomCode(input.customCode) : existing.customCode;
    const isActive =
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive ? 1 : 0;

    const nodesJson = JSON.stringify(nodes);
    const edgesJson = JSON.stringify(edges);
    const pinsJson = JSON.stringify(pins);
    const modulesJson = JSON.stringify(softwareModules);
    const totalBytes = nodesJson.length + edgesJson.length + pinsJson.length + modulesJson.length + (customCode?.length ?? 0);
    warnIfLargePayload('updateProject', id, totalBytes);

    if (input.isActive === true) {
      db.prepare('UPDATE projects SET is_active = 0 WHERE is_active = 1 AND id != ?').run(id);
    }
    db.prepare(
      `UPDATE projects
       SET name = ?, description = ?, board = ?, preset_id = ?,
           nodes_json = ?, edges_json = ?, pins_json = ?, software_modules_json = ?,
           custom_code = ?, node_count = ?, edge_count = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      description,
      board,
      presetId,
      nodesJson,
      edgesJson,
      pinsJson,
      modulesJson,
      customCode,
      nodes.length,
      edges.length,
      isActive,
      now,
      id
    );
    return { name, nodesCount: nodes.length, edgesCount: edges.length, bytes: totalBytes };
  });

  if (!updated) return null;
  dbLog('info', 'update_project', {
    projectId: id,
    ...updated,
    durationMs: Date.now() - startedAt,
  });
  return getProjectById(id);
}

export function activateProject(id: string): StoredProject | null {
  if (!isValidProjectId(id)) return null;
  const startedAt = Date.now();
  const db = getProjectsDb();
  const now = new Date().toISOString();

  const found = runInTransaction(db, 'activateProject', () => {
    const exists = db.prepare('SELECT id FROM projects WHERE id = ?').get(id) as
      | { id: string }
      | undefined;
    if (!exists) return false;
    db.prepare('UPDATE projects SET is_active = 0 WHERE is_active = 1').run();
    db.prepare('UPDATE projects SET is_active = 1, updated_at = ? WHERE id = ?').run(now, id);
    return true;
  });

  if (!found) return null;
  dbLog('info', 'activate_project', { projectId: id, durationMs: Date.now() - startedAt });
  return getProjectById(id);
}

export function duplicateProject(id: string, newName?: string): StoredProject | null {
  const source = getProjectById(id);
  if (!source) return null;
  const copyName = sanitizeName(newName, `${source.name} (Copy)`);
  const copy = createProject({
    name: copyName,
    description: source.description,
    board: source.board,
    presetId: source.presetId,
    nodes: source.nodes,
    edges: source.edges,
    pins: source.pins,
    softwareModules: source.softwareModules,
    customCode: source.customCode,
    activate: true,
  });
  dbLog('info', 'duplicate_project', { sourceProjectId: id, copyProjectId: copy.id });
  return copy;
}

export function deleteProject(id: string): {
  deleted: boolean;
  nextActiveProject: StoredProject | null;
} {
  if (!isValidProjectId(id)) {
    return { deleted: false, nextActiveProject: null };
  }
  const startedAt = Date.now();
  const db = getProjectsDb();

  const outcome = runInTransaction(db, 'deleteProject', () => {
    const exists = db.prepare('SELECT id FROM projects WHERE id = ?').get(id) as
      | { id: string }
      | undefined;
    if (!exists) {
      return { deleted: false, cascadedVersions: 0 };
    }
    const verRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM project_versions WHERE project_id = ?')
      .get(id) as { cnt: number } | undefined;
    const cascadedVersions = Number(verRow?.cnt ?? 0);

    db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    seedDefaultProjectIfEmpty(db);

    const activeRow = db
      .prepare('SELECT id FROM projects WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1')
      .get() as { id: string } | undefined;
    if (!activeRow) {
      const firstRow = db
        .prepare('SELECT id FROM projects ORDER BY updated_at DESC LIMIT 1')
        .get() as { id: string } | undefined;
      if (firstRow) {
        db.prepare('UPDATE projects SET is_active = 1 WHERE id = ?').run(firstRow.id);
      }
    }
    return { deleted: true, cascadedVersions };
  });

  if (!outcome.deleted) {
    return { deleted: false, nextActiveProject: null };
  }

  const nextActiveProject = getActiveProject();
  dbLog('info', 'delete_project', {
    projectId: id,
    cascadedVersions: outcome.cascadedVersions,
    nextActiveProjectId: nextActiveProject.id,
    durationMs: Date.now() - startedAt,
  });
  return { deleted: true, nextActiveProject };
}

interface ProjectVersionRow {
  id: string;
  project_id: string;
  version_number: number;
  label: string;
  note: string;
  preset_id: string | null;
  nodes_json: string;
  edges_json: string;
  pins_json: string;
  software_modules_json: string;
  custom_code: string | null;
  node_count: number;
  edge_count: number;
  created_at: string;
}

interface ProjectVersionSummaryRow {
  id: string;
  project_id: string;
  version_number: number;
  label: string;
  note: string;
  preset_id: string | null;
  node_count: number;
  edge_count: number;
  has_custom_code: number;
  created_at: string;
}

function mapVersionSummaryRow(row: ProjectVersionSummaryRow): ProjectVersionSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    versionNumber: Number(row.version_number ?? 1),
    label: row.label,
    note: row.note,
    presetId: row.preset_id ?? null,
    nodeCount: Number(row.node_count ?? 0),
    edgeCount: Number(row.edge_count ?? 0),
    hasCustomCode: Number(row.has_custom_code ?? 0) === 1,
    createdAt: row.created_at,
  };
}

export function listProjectVersions(projectId: string): ProjectVersionSummary[] {
  if (!isValidProjectId(projectId)) return [];
  const db = getProjectsDb();
  const rows = db
    .prepare(
      `SELECT id, project_id, version_number, label, note, preset_id, node_count, edge_count,
              CASE WHEN custom_code IS NOT NULL AND LENGTH(custom_code) > 0 THEN 1 ELSE 0 END AS has_custom_code,
              created_at
       FROM project_versions
       WHERE project_id = ?
       ORDER BY version_number DESC`
    )
    .all(projectId) as unknown as ProjectVersionSummaryRow[];
  return rows.map(mapVersionSummaryRow);
}

export function createProjectVersion(
  projectId: string,
  input: CreateProjectVersionInput = {}
): StoredProjectVersion | null {
  if (!isValidProjectId(projectId)) return null;
  const startedAt = Date.now();
  const db = getProjectsDb();
  const now = new Date().toISOString();
  const note = sanitizeDescription(input.note);

  let created: StoredProjectVersion | null = null;

  for (let idAttempt = 1; idAttempt <= 3; idAttempt++) {
    const id = generateVersionId();
    try {
      created = runInTransaction(db, 'createProjectVersion', () => {
        const projectRow = db
          .prepare('SELECT * FROM projects WHERE id = ?')
          .get(projectId) as unknown as ProjectRow | undefined;
        if (!projectRow) return null;
        const project = mapProjectRow(projectRow);

        const presetId =
          input.presetId !== undefined ? sanitizePresetId(input.presetId) : project.presetId;
        const nodes = input.nodes !== undefined ? sanitizeNodes(input.nodes) : project.nodes;
        const rawEdges = input.edges !== undefined ? sanitizeEdges(input.edges) : project.edges;
        const edges = filterDanglingEdges(rawEdges, nodes, `createVersion:${projectId}`);
        const pins = input.pins !== undefined ? normalizePins(input.pins) : project.pins;
        const softwareModules =
          input.softwareModules !== undefined
            ? sanitizeSoftwareModules(input.softwareModules)
            : project.softwareModules;
        const customCode =
          input.customCode !== undefined ? sanitizeCustomCode(input.customCode) : project.customCode;

        const statsRow = db
          .prepare(
            'SELECT MAX(version_number) AS max_ver, COUNT(*) AS cnt FROM project_versions WHERE project_id = ?'
          )
          .get(projectId) as { max_ver: number | null; cnt: number } | undefined;
        const versionNumber = Number(statsRow?.max_ver ?? 0) + 1;
        const existingCount = Number(statsRow?.cnt ?? 0);
        const label = sanitizeName(input.label, `v${versionNumber} Snapshot`);

        const nodesJson = JSON.stringify(nodes);
        const edgesJson = JSON.stringify(edges);
        const pinsJson = JSON.stringify(pins);
        const modulesJson = JSON.stringify(softwareModules);
        const totalBytes = nodesJson.length + edgesJson.length + pinsJson.length + modulesJson.length + (customCode?.length ?? 0);
        warnIfLargePayload('createProjectVersion', id, totalBytes);

        db.prepare(
          `INSERT INTO project_versions (
            id, project_id, version_number, label, note, preset_id,
            nodes_json, edges_json, pins_json, software_modules_json, custom_code,
            node_count, edge_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          projectId,
          versionNumber,
          label,
          note,
          presetId,
          nodesJson,
          edgesJson,
          pinsJson,
          modulesJson,
          customCode,
          nodes.length,
          edges.length,
          now
        );

        if (existingCount + 1 >= VERSION_WARN_THRESHOLD) {
          dbLog('warn', 'high_version_count', {
            projectId,
            versionCount: existingCount + 1,
            threshold: VERSION_WARN_THRESHOLD,
          });
        }

        return {
          id,
          projectId,
          versionNumber,
          label,
          note,
          presetId,
          nodes,
          edges,
          pins,
          softwareModules,
          customCode,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          hasCustomCode: typeof customCode === 'string' && customCode.length > 0,
          createdAt: now,
        };
      });
      break;
    } catch (err) {
      if (idAttempt < 3 && isUniqueIdError(err)) {
        dbLog('warn', 'version_id_collision_retry', { projectId, idAttempt });
        continue;
      }
      throw err;
    }
  }

  if (!created) return null;
  dbLog('info', 'create_version', {
    projectId,
    versionId: created.id,
    versionNumber: created.versionNumber,
    source: input.nodes !== undefined ? 'live_canvas' : 'stored_project',
    nodes: created.nodeCount,
    edges: created.edgeCount,
    hasCustomCode: created.hasCustomCode,
    durationMs: Date.now() - startedAt,
  });
  return created;
}

export function restoreProjectVersion(
  projectId: string,
  versionId: string
): { project: StoredProject; version: ProjectVersionSummary } | null {
  if (!isValidProjectId(projectId) || !isValidVersionId(versionId)) return null;
  const startedAt = Date.now();
  const db = getProjectsDb();
  const now = new Date().toISOString();

  const versionSummary = runInTransaction(db, 'restoreProjectVersion', () => {
    const projectExists = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId) as
      | { id: string }
      | undefined;
    if (!projectExists) return null;

    const vRow = db
      .prepare('SELECT * FROM project_versions WHERE id = ? AND project_id = ?')
      .get(versionId, projectId) as unknown as ProjectVersionRow | undefined;
    if (!vRow) return null;

    let nodes: FlowNode[];
    let edges: FlowEdge[];
    let pins: Stm32PinConfig[];
    let softwareModules: string[];

    try {
      const parsedNodes = JSON.parse(vRow.nodes_json);
      if (!Array.isArray(parsedNodes)) throw new Error('nodes_json is not an array');
      nodes = sanitizeNodes(parsedNodes);

      const parsedEdges = JSON.parse(vRow.edges_json);
      if (!Array.isArray(parsedEdges)) throw new Error('edges_json is not an array');
      edges = filterDanglingEdges(sanitizeEdges(parsedEdges), nodes, `restoreVersion:${versionId}`);

      const parsedPins = JSON.parse(vRow.pins_json);
      if (!Array.isArray(parsedPins)) throw new Error('pins_json is not an array');
      pins = normalizePins(parsedPins);

      const parsedMods = JSON.parse(vRow.software_modules_json);
      if (!Array.isArray(parsedMods)) throw new Error('software_modules_json is not an array');
      softwareModules = sanitizeSoftwareModules(parsedMods);
    } catch (parseErr) {
      dbLog('error', 'corrupt_version_restore_aborted', {
        projectId,
        versionId,
        error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      });
      throw new VersionDataCorruptError(
        `Snapshot v${vRow.version_number} contains corrupted data and cannot be restored safely.`,
        versionId
      );
    }

    const customCode = vRow.custom_code ?? null;

    db.prepare('UPDATE projects SET is_active = 0 WHERE is_active = 1 AND id != ?').run(projectId);
    db.prepare(
      `UPDATE projects
       SET preset_id = ?, nodes_json = ?, edges_json = ?, pins_json = ?,
           software_modules_json = ?, custom_code = ?, node_count = ?, edge_count = ?,
           is_active = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      vRow.preset_id ?? null,
      JSON.stringify(nodes),
      JSON.stringify(edges),
      JSON.stringify(pins),
      JSON.stringify(softwareModules),
      customCode,
      nodes.length,
      edges.length,
      now,
      projectId
    );

    return {
      id: vRow.id,
      projectId: vRow.project_id,
      versionNumber: Number(vRow.version_number ?? 1),
      label: vRow.label,
      note: vRow.note,
      presetId: vRow.preset_id ?? null,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      hasCustomCode: typeof customCode === 'string' && customCode.length > 0,
      createdAt: vRow.created_at,
    } satisfies ProjectVersionSummary;
  });

  if (!versionSummary) return null;
  const updatedProject = getProjectById(projectId);
  if (!updatedProject) {
    throw new Error(`Project ${projectId} could not be reloaded after restoring ${versionId}.`);
  }

  dbLog('info', 'restore_version', {
    projectId,
    versionId,
    versionNumber: versionSummary.versionNumber,
    nodes: versionSummary.nodeCount,
    edges: versionSummary.edgeCount,
    durationMs: Date.now() - startedAt,
  });

  return {
    project: updatedProject,
    version: versionSummary,
  };
}

export function deleteProjectVersion(projectId: string, versionId: string): boolean {
  if (!isValidProjectId(projectId) || !isValidVersionId(versionId)) return false;
  const startedAt = Date.now();
  const db = getProjectsDb();
  const result = db
    .prepare('DELETE FROM project_versions WHERE id = ? AND project_id = ?')
    .run(versionId, projectId) as { changes?: number };
  const deleted = Number(result?.changes ?? 0) > 0;
  dbLog(deleted ? 'info' : 'warn', 'delete_version', {
    projectId,
    versionId,
    deleted,
    durationMs: Date.now() - startedAt,
  });
  return deleted;
}

export function getDatabaseStats(): {
  engine: string;
  dbPath: string;
  projectCount: number;
  versionCount: number;
} {
  const db = getProjectsDb();
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number };
  const vRow = db.prepare('SELECT COUNT(*) AS cnt FROM project_versions').get() as { cnt: number };
  return {
    engine: 'sqlite',
    dbPath: path.relative(process.cwd(), DB_FILE_PATH),
    projectCount: Number(row?.cnt ?? 0),
    versionCount: Number(vRow?.cnt ?? 0),
  };
}
