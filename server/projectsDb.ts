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

let dbInstance: DatabaseSync | null = null;

export function isValidProjectId(id: unknown): id is string {
  return typeof id === 'string' && PROJECT_ID_REGEX.test(id);
}

function generateProjectId(): string {
  return `prj_${crypto.randomBytes(6).toString('hex')}`;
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
  const trimmed = name.trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeDescription(desc: unknown): string {
  if (typeof desc !== 'string') return '';
  return desc.trim().slice(0, 600);
}

function sanitizeBoard(board: unknown): string {
  if (typeof board !== 'string') return DEFAULT_BOARD;
  const trimmed = board.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : DEFAULT_BOARD;
}

function sanitizePresetId(presetId: unknown): string | null {
  if (typeof presetId !== 'string') return null;
  const trimmed = presetId.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeCustomCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  return code.slice(0, 250000);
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

  try {
    nodes = sanitizeNodes(JSON.parse(row.nodes_json));
  } catch {
    nodes = INITIAL_FLOW_NODES;
  }
  try {
    edges = sanitizeEdges(JSON.parse(row.edges_json));
  } catch {
    edges = INITIAL_FLOW_EDGES;
  }
  try {
    pins = normalizePins(JSON.parse(row.pins_json));
  } catch {
    pins = INITIAL_STM32H743_PINS;
  }
  try {
    softwareModules = sanitizeSoftwareModules(JSON.parse(row.software_modules_json));
  } catch {
    softwareModules = [...DEFAULT_SOFTWARE_MODULES];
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

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_FILE_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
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
  `);

  seedDefaultProjectIfEmpty(db);
  dbInstance = db;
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
      db.prepare('UPDATE projects SET is_active = 1 WHERE id = ?').run(row.id);
      row.is_active = 1;
    }
  }

  return mapProjectRow(row!);
}

export function createProject(input: CreateProjectInput): StoredProject {
  const db = getProjectsDb();
  const id = generateProjectId();
  const now = new Date().toISOString();

  const name = sanitizeName(input.name);
  const description = sanitizeDescription(input.description);
  const board = sanitizeBoard(input.board);
  const presetId = sanitizePresetId(input.presetId);
  const nodes = input.nodes !== undefined ? sanitizeNodes(input.nodes) : [];
  const edges = input.edges !== undefined ? sanitizeEdges(input.edges) : [];
  const pins = input.pins !== undefined ? normalizePins(input.pins) : INITIAL_STM32H743_PINS;
  const softwareModules = sanitizeSoftwareModules(input.softwareModules);
  const customCode = sanitizeCustomCode(input.customCode);
  const shouldActivate = input.activate !== false;

  db.exec('BEGIN');
  try {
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
      JSON.stringify(nodes),
      JSON.stringify(edges),
      JSON.stringify(pins),
      JSON.stringify(softwareModules),
      customCode,
      nodes.length,
      edges.length,
      shouldActivate ? 1 : 0,
      now,
      now
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getProjectById(id)!;
}

export function updateProject(id: string, input: UpdateProjectInput): StoredProject | null {
  if (!isValidProjectId(id)) return null;
  const existing = getProjectById(id);
  if (!existing) return null;

  const db = getProjectsDb();
  const now = new Date().toISOString();

  const name = input.name !== undefined ? sanitizeName(input.name, existing.name) : existing.name;
  const description =
    input.description !== undefined ? sanitizeDescription(input.description) : existing.description;
  const board = input.board !== undefined ? sanitizeBoard(input.board) : existing.board;
  const presetId =
    input.presetId !== undefined ? sanitizePresetId(input.presetId) : existing.presetId;
  const nodes = input.nodes !== undefined ? sanitizeNodes(input.nodes) : existing.nodes;
  const edges = input.edges !== undefined ? sanitizeEdges(input.edges) : existing.edges;
  const pins = input.pins !== undefined ? normalizePins(input.pins) : existing.pins;
  const softwareModules =
    input.softwareModules !== undefined
      ? sanitizeSoftwareModules(input.softwareModules)
      : existing.softwareModules;
  const customCode =
    input.customCode !== undefined ? sanitizeCustomCode(input.customCode) : existing.customCode;
  const isActive = input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive ? 1 : 0;

  db.exec('BEGIN');
  try {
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
      JSON.stringify(nodes),
      JSON.stringify(edges),
      JSON.stringify(pins),
      JSON.stringify(softwareModules),
      customCode,
      nodes.length,
      edges.length,
      isActive,
      now,
      id
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getProjectById(id);
}

export function activateProject(id: string): StoredProject | null {
  if (!isValidProjectId(id)) return null;
  const existing = getProjectById(id);
  if (!existing) return null;

  const db = getProjectsDb();
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE projects SET is_active = 0 WHERE is_active = 1').run();
    db.prepare('UPDATE projects SET is_active = 1, updated_at = ? WHERE id = ?').run(now, id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getProjectById(id);
}

export function duplicateProject(id: string, newName?: string): StoredProject | null {
  const source = getProjectById(id);
  if (!source) return null;
  const copyName = sanitizeName(newName, `${source.name} (Copy)`);
  return createProject({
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
}

export function deleteProject(id: string): {
  deleted: boolean;
  nextActiveProject: StoredProject | null;
} {
  if (!isValidProjectId(id)) {
    return { deleted: false, nextActiveProject: null };
  }
  const existing = getProjectById(id);
  if (!existing) {
    return { deleted: false, nextActiveProject: null };
  }

  const db = getProjectsDb();
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);

  // Guarantee there is always at least one project and an active project in SQLite
  seedDefaultProjectIfEmpty(db);
  const nextActiveProject = getActiveProject();
  return { deleted: true, nextActiveProject };
}

export function getDatabaseStats(): { engine: string; dbPath: string; projectCount: number } {
  const db = getProjectsDb();
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number };
  return {
    engine: 'sqlite',
    dbPath: path.relative(process.cwd(), DB_FILE_PATH),
    projectCount: Number(row?.cnt ?? 0),
  };
}
