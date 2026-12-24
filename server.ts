import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import { NODE_LIBRARY_CATALOG } from './src/data/nodeCatalog';
import {
  AiEdgeSpec,
  AiNodeSpec,
  AiStudioAction,
  INTERCONNECTION_KNOWLEDGE_GRAPH,
  serializeBlockCatalogForPrompt,
  StudioLiveContext,
  WEACT_STM32H743_HARDWARE_SPEC,
} from './src/ai/studioKnowledge';
import type { PinCategory } from './src/types/studio';
import {
  activateProject,
  createProject,
  createProjectVersion,
  deleteProject,
  deleteProjectVersion,
  duplicateProject,
  getActiveProject,
  getDatabaseStats,
  getProjectById,
  getProjectsDb,
  isValidProjectId,
  isValidVersionId,
  listProjects,
  listProjectVersions,
  restoreProjectVersion,
  updateProject,
  VersionDataCorruptError,
} from './server/projectsDb';
import {
  deleteWorkspaceProject,
  ensureWorkspaceDirectories,
  listWorkspaceProjects,
  loadWorkspaceProject,
  normalizeTaskType,
  readWorkspaceProjectLog,
  renameWorkspaceProject,
  sanitizeProjectSlug,
  saveWorkspaceProject,
  WorkspaceValidationError,
} from './server/modelWorkspace';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const AI_MODEL = 'gemini-4-hydrogen';
const BLOCK_CATALOG_PROMPT = serializeBlockCatalogForPrompt();
const TEMPLATE_MAP = new Map(NODE_LIBRARY_CATALOG.map((t) => [t.type, t]));

const VALID_PIN_CATEGORIES = new Set<PinCategory>([
  'gpio',
  'comm',
  'analog',
  'system',
  'power',
  'ground',
  'unassigned',
]);

// ============================================================================
// Structured Response Schema for Gemini 4 Hydrogen
// ============================================================================

const PARAM_KV_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    key: { type: Type.STRING, description: 'Exact parameter key from the block defaultParams' },
    value: {
      type: Type.STRING,
      description: 'Parameter value encoded as string (booleans as "true"/"false", numbers as numeric strings)',
    },
  },
  required: ['key', 'value'],
};

const AI_NODE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    id: { type: Type.STRING, description: 'Unique snake_case node identifier e.g. node_cam, node_fomo, node_tracker' },
    nodeType: { type: Type.STRING, description: 'Exact block type from the 56-block OpenMV v4.4.1 catalog' },
    title: { type: Type.STRING, description: 'Optional display title for the node card' },
    params: {
      type: Type.ARRAY,
      items: PARAM_KV_SCHEMA,
      description: 'Optional parameter overrides as key-value pairs',
    },
  },
  required: ['id', 'nodeType'],
};

const AI_EDGE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    sourceNodeId: { type: Type.STRING },
    sourcePortId: { type: Type.STRING, description: 'Exact output port id from the source block' },
    targetNodeId: { type: Type.STRING },
    targetPortId: { type: Type.STRING, description: 'Exact input port id from the target block' },
  },
  required: ['sourceNodeId', 'sourcePortId', 'targetNodeId', 'targetPortId'],
};

const AI_ACTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    type: {
      type: Type.STRING,
      enum: [
        'replace_flow_graph',
        'add_nodes_and_edges',
        'update_node_params',
        'remove_nodes',
        'update_pin_config',
        'send_serial',
        'read_serial_snapshot',
        'flash_deploy_main_py',
        'run_script',
        'stop_script',
        'reset_board',
        'undo',
        'redo',
        'hardware_peripheral_io',
      ],
    },
    title: { type: Type.STRING, description: 'Short human-readable action title shown on the action card' },
    steps: {
      type: Type.INTEGER,
      description: 'Optional number of history steps (1-10) when type is undo or redo',
    },
    flowGraph: {
      type: Type.OBJECT,
      description: 'Required when type is replace_flow_graph or add_nodes_and_edges',
      properties: {
        summary: { type: Type.STRING },
        nodes: { type: Type.ARRAY, items: AI_NODE_SCHEMA },
        edges: { type: Type.ARRAY, items: AI_EDGE_SCHEMA },
      },
      required: ['nodes', 'edges'],
    },
    nodeParams: {
      type: Type.OBJECT,
      description: 'Required when type is update_node_params',
      properties: {
        nodeId: { type: Type.STRING },
        params: { type: Type.ARRAY, items: PARAM_KV_SCHEMA },
      },
      required: ['nodeId', 'params'],
    },
    removeNodeIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Required when type is remove_nodes',
    },
    pinConfig: {
      type: Type.OBJECT,
      description: 'Required when type is update_pin_config',
      properties: {
        pinId: { type: Type.STRING },
        activeFunction: { type: Type.STRING },
        category: {
          type: Type.STRING,
          enum: ['gpio', 'comm', 'analog', 'system', 'power', 'ground', 'unassigned'],
        },
      },
      required: ['pinId', 'activeFunction', 'category'],
    },
    serialCmd: {
      type: Type.OBJECT,
      description: 'Required when type is send_serial or read_serial_snapshot',
      properties: {
        command: { type: Type.STRING },
        lineEnding: { type: Type.STRING, enum: ['CRLF', 'LF', 'CR', 'NONE'] },
        maxLines: { type: Type.INTEGER },
      },
    },
    flashConfig: {
      type: Type.OBJECT,
      description: 'Required when type is flash_deploy_main_py',
      properties: {
        rebootAfterDeploy: { type: Type.BOOLEAN },
      },
      required: ['rebootAfterDeploy'],
    },
    peripheralIo: {
      type: Type.OBJECT,
      description: 'Required when type is hardware_peripheral_io',
      properties: {
        operation: {
          type: Type.STRING,
          enum: ['read_gpio', 'write_gpio', 'read_adc', 'write_pwm', 'scan_i2c', 'list_sd'],
        },
        pin: { type: Type.STRING },
        value: { type: Type.INTEGER },
        timer: { type: Type.INTEGER },
        channel: { type: Type.INTEGER },
        freqHz: { type: Type.INTEGER },
        dutyPct: { type: Type.INTEGER },
        bus: { type: Type.INTEGER },
        path: { type: Type.STRING },
      },
      required: ['operation'],
    },
  },
  required: ['type', 'title'],
};

const ASSISTANT_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description:
        'Clear, accurate engineering response in the user language (Indonesian or English). Explain architecture, pin usage, OpenMV 4.4.1 APIs, or serial diagnostics concisely.',
    },
    actions: {
      type: Type.ARRAY,
      items: AI_ACTION_SCHEMA,
      description:
        'Executable studio/hardware actions. MUST be populated whenever the user asks to design/build/modify a pipeline, configure pins, flash/run/reset hardware, or send/read serial & peripherals.',
    },
  },
  required: ['reply', 'actions'],
};

// ============================================================================
// Parameter Coercion & Action Sanitization
// ============================================================================

function coerceParamList(
  kvList: unknown,
  nodeType?: string
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  if (!Array.isArray(kvList)) return result;

  const tpl = nodeType ? TEMPLATE_MAP.get(nodeType) : undefined;
  for (const item of kvList) {
    if (!item || typeof item !== 'object') continue;
    const key = String((item as { key?: unknown }).key ?? '').trim();
    const rawVal = String((item as { value?: unknown }).value ?? '');
    if (!key) continue;

    const defaultVal = tpl?.defaultParams[key];
    if (typeof defaultVal === 'boolean') {
      result[key] = rawVal.toLowerCase() === 'true' || rawVal === '1';
    } else if (typeof defaultVal === 'number') {
      const parsed = Number(rawVal);
      result[key] = Number.isFinite(parsed) ? parsed : defaultVal;
    } else if (rawVal === 'true' || rawVal === 'false') {
      result[key] = rawVal === 'true';
    } else if (
      rawVal !== '' &&
      !Number.isNaN(Number(rawVal)) &&
      /^-?\d+(\.\d+)?$/.test(rawVal) &&
      typeof defaultVal !== 'string'
    ) {
      result[key] = Number(rawVal);
    } else {
      result[key] = rawVal;
    }
  }
  return result;
}

function sanitizeNodeSpecs(rawNodes: unknown): AiNodeSpec[] {
  if (!Array.isArray(rawNodes)) return [];
  const out: AiNodeSpec[] = [];
  for (const n of rawNodes) {
    if (!n || typeof n !== 'object') continue;
    const obj = n as Record<string, unknown>;
    const id = String(obj.id ?? '').trim();
    const nodeType = String(obj.nodeType ?? obj.type ?? '').trim();
    if (!id || !nodeType || !TEMPLATE_MAP.has(nodeType)) continue;
    out.push({
      id,
      nodeType,
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined,
      params: coerceParamList(obj.params, nodeType),
    });
  }
  return out;
}

function sanitizeEdgeSpecs(rawEdges: unknown): AiEdgeSpec[] {
  if (!Array.isArray(rawEdges)) return [];
  const out: AiEdgeSpec[] = [];
  for (const e of rawEdges) {
    if (!e || typeof e !== 'object') continue;
    const obj = e as Record<string, unknown>;
    const sourceNodeId = String(obj.sourceNodeId ?? '').trim();
    const sourcePortId = String(obj.sourcePortId ?? '').trim();
    const targetNodeId = String(obj.targetNodeId ?? '').trim();
    const targetPortId = String(obj.targetPortId ?? '').trim();
    if (!sourceNodeId || !sourcePortId || !targetNodeId || !targetPortId) continue;
    out.push({ sourceNodeId, sourcePortId, targetNodeId, targetPortId });
  }
  return out;
}

function sanitizeAiActions(rawActions: unknown): AiStudioAction[] {
  if (!Array.isArray(rawActions)) return [];
  const actions: AiStudioAction[] = [];

  for (const item of rawActions.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const type = String(a.type ?? '');
    const title = String(a.title ?? type).slice(0, 140);

    switch (type) {
      case 'replace_flow_graph': {
        const fg = (a.flowGraph && typeof a.flowGraph === 'object' ? a.flowGraph : a) as Record<
          string,
          unknown
        >;
        const nodes = sanitizeNodeSpecs(fg.nodes);
        const edges = sanitizeEdgeSpecs(fg.edges);
        if (nodes.length > 0) {
          actions.push({
            type: 'replace_flow_graph',
            title,
            summary: String(
              fg.summary ?? `Build ${nodes.length} OpenMV nodes & ${edges.length} links`
            ).slice(0, 240),
            nodes,
            edges,
          });
        }
        break;
      }
      case 'add_nodes_and_edges': {
        const fg = (a.flowGraph && typeof a.flowGraph === 'object' ? a.flowGraph : a) as Record<
          string,
          unknown
        >;
        const nodes = sanitizeNodeSpecs(fg.nodes);
        const edges = sanitizeEdgeSpecs(fg.edges);
        if (nodes.length > 0 || edges.length > 0) {
          actions.push({
            type: 'add_nodes_and_edges',
            title,
            summary: String(
              fg.summary ?? `Add ${nodes.length} nodes & ${edges.length} links`
            ).slice(0, 240),
            nodes,
            edges,
          });
        }
        break;
      }
      case 'update_node_params': {
        const np = (a.nodeParams && typeof a.nodeParams === 'object' ? a.nodeParams : a) as Record<
          string,
          unknown
        >;
        const nodeId = String(np.nodeId ?? '').trim();
        const params = coerceParamList(np.params);
        if (nodeId && Object.keys(params).length > 0) {
          actions.push({ type: 'update_node_params', title, nodeId, params });
        }
        break;
      }
      case 'remove_nodes': {
        const rawIds = Array.isArray(a.removeNodeIds) ? a.removeNodeIds : a.nodeIds;
        const nodeIds = Array.isArray(rawIds)
          ? rawIds.map((x) => String(x).trim()).filter(Boolean)
          : [];
        if (nodeIds.length > 0) {
          actions.push({ type: 'remove_nodes', title, nodeIds });
        }
        break;
      }
      case 'update_pin_config': {
        const pc = (a.pinConfig && typeof a.pinConfig === 'object' ? a.pinConfig : a) as Record<
          string,
          unknown
        >;
        const pinId = String(pc.pinId ?? '').trim().toUpperCase();
        const activeFunction = String(pc.activeFunction ?? '').trim();
        const category = String(pc.category ?? 'gpio') as PinCategory;
        if (pinId && activeFunction && VALID_PIN_CATEGORIES.has(category)) {
          actions.push({ type: 'update_pin_config', title, pinId, activeFunction, category });
        }
        break;
      }
      case 'send_serial': {
        const sc = (a.serialCmd && typeof a.serialCmd === 'object' ? a.serialCmd : a) as Record<
          string,
          unknown
        >;
        const command = String(sc.command ?? '').slice(0, 1000);
        const rawEnd = String(sc.lineEnding ?? 'CRLF').toUpperCase();
        const lineEnding: '\r\n' | '\n' | '\r' | '' =
          rawEnd === 'LF' || rawEnd === '\n'
            ? '\n'
            : rawEnd === 'CR' || rawEnd === '\r'
              ? '\r'
              : rawEnd === 'NONE'
                ? ''
                : '\r\n';
        if (command.trim()) {
          actions.push({ type: 'send_serial', title, command, lineEnding });
        }
        break;
      }
      case 'read_serial_snapshot': {
        const sc = (a.serialCmd && typeof a.serialCmd === 'object' ? a.serialCmd : a) as Record<
          string,
          unknown
        >;
        const maxLines = Math.max(5, Math.min(80, Number(sc.maxLines) || 30));
        actions.push({ type: 'read_serial_snapshot', title, maxLines });
        break;
      }
      case 'flash_deploy_main_py': {
        const fc = (a.flashConfig && typeof a.flashConfig === 'object'
          ? a.flashConfig
          : a) as Record<string, unknown>;
        actions.push({
          type: 'flash_deploy_main_py',
          title,
          rebootAfterDeploy: Boolean(fc.rebootAfterDeploy),
        });
        break;
      }
      case 'run_script':
        actions.push({ type: 'run_script', title });
        break;
      case 'stop_script':
        actions.push({ type: 'stop_script', title });
        break;
      case 'reset_board':
        actions.push({ type: 'reset_board', title });
        break;
      case 'undo': {
        const rawSteps = Number(a.steps);
        const steps = Number.isFinite(rawSteps) ? Math.max(1, Math.min(10, Math.round(rawSteps))) : 1;
        actions.push({ type: 'undo', title, steps });
        break;
      }
      case 'redo': {
        const rawSteps = Number(a.steps);
        const steps = Number.isFinite(rawSteps) ? Math.max(1, Math.min(10, Math.round(rawSteps))) : 1;
        actions.push({ type: 'redo', title, steps });
        break;
      }
      case 'hardware_peripheral_io': {
        const io = (a.peripheralIo && typeof a.peripheralIo === 'object'
          ? a.peripheralIo
          : a) as Record<string, unknown>;
        const op = String(io.operation ?? '');
        if (
          op === 'read_gpio' ||
          op === 'write_gpio' ||
          op === 'read_adc' ||
          op === 'write_pwm' ||
          op === 'scan_i2c' ||
          op === 'list_sd'
        ) {
          actions.push({
            type: 'hardware_peripheral_io',
            title,
            operation: op,
            pin: typeof io.pin === 'string' ? io.pin.trim().toUpperCase() : undefined,
            value: io.value === 1 ? 1 : io.value === 0 ? 0 : undefined,
            timer: typeof io.timer === 'number' ? io.timer : undefined,
            channel: typeof io.channel === 'number' ? io.channel : undefined,
            freqHz: typeof io.freqHz === 'number' ? io.freqHz : undefined,
            dutyPct: typeof io.dutyPct === 'number' ? io.dutyPct : undefined,
            bus: typeof io.bus === 'number' ? io.bus : undefined,
            path: typeof io.path === 'string' ? io.path.trim() : undefined,
          });
        }
        break;
      }
    }
  }
  return actions;
}

// ============================================================================
// System Instruction Builder with Full Live Studio Telemetry
// ============================================================================

function buildSystemInstruction(ctx: StudioLiveContext | undefined): string {
  const safeNodes = Array.isArray(ctx?.nodes) ? ctx.nodes : [];
  const safeEdges = Array.isArray(ctx?.edges) ? ctx.edges : [];
  const safeProblems = Array.isArray(ctx?.problems) ? ctx.problems : [];
  const safePins = Array.isArray(ctx?.activePins) ? ctx.activePins : [];
  const safeLogs = Array.isArray(ctx?.recentLogs) ? ctx.recentLogs : [];
  const safeCode = typeof ctx?.generatedCode === 'string' ? ctx.generatedCode : '';
  const liveSnapshot = ctx
    ? `
LIVE STUDIO & HARDWARE STATE (REAL-TIME SNAPSHOT):
- Active Workspace View: ${ctx.viewMode ?? 'graph'}
- USB Connection Mode: ${ctx.connectionMode ?? 'disconnected'} (Baud: ${ctx.baudRate ?? 115200})
- Connected Hardware Info: port="${ctx.deviceInfo?.portLabel ?? 'Disconnected'}", arch="${ctx.deviceInfo?.architecture ?? 'STM32H743'}", firmware="${ctx.deviceInfo?.firmwareVersion ?? 'unknown'}", sensor="${ctx.deviceInfo?.sensorName ?? 'unknown'}", scriptRunning=${Boolean(ctx.deviceInfo?.scriptRunning)}
- Live Framebuffer Stream: ${ctx.frameStats?.width ?? 0}x${ctx.frameStats?.height ?? 0} ${ctx.frameStats?.pixelFormat ?? 'RGB565'} @ ${ctx.frameStats?.fps ?? 0} FPS (${ctx.frameStats?.frameCount ?? 0} frames)
- Latest REPL / Serial Line: ${ctx.latestReplLine ?? ''}
- Undo/Redo History: canUndo=${Boolean(ctx.undoStack?.canUndo)} (${ctx.undoStack?.undoCount ?? 0} steps${ctx.undoStack?.lastUndoLabel ? `, latest="${ctx.undoStack.lastUndoLabel}"` : ''}), canRedo=${Boolean(ctx.undoStack?.canRedo)} (${ctx.undoStack?.redoCount ?? 0} steps${ctx.undoStack?.lastRedoLabel ? `, next="${ctx.undoStack.lastRedoLabel}"` : ''})
- Current Flow Graph (${safeNodes.length} nodes, ${safeEdges.length} edges, valid=${Boolean(ctx.isGraphValid)}):
  Nodes: ${JSON.stringify(safeNodes)}
  Edges: ${JSON.stringify(safeEdges)}
- Compiler Problems (${safeProblems.length}): ${JSON.stringify(safeProblems)}
- Active STM32H743 Pinout Assignments (${safePins.length} pins):
  ${safePins
    .map((p) => `${p?.id ?? '?'}=${p?.activeFunction ?? 'Unassigned'}${p?.liveValue ? `[live:${p.liveValue}]` : ''}`)
    .join(', ')}
- Recent Serial Monitor & System Logs (last ${safeLogs.length} lines):
  ${safeLogs
    .map((l) => `[${l?.timestamp ?? ''}][${l?.channel ?? 'system'}${l?.direction ? ':' + l.direction : ''}] ${l?.text ?? ''}`)
    .join('\n  ')}
- Current Compiled 1:1 MicroPython main.py (excerpt):
\`\`\`python
${safeCode.slice(0, 4500)}
\`\`\`
`.trim()
    : 'LIVE STUDIO STATE: Unavailable.';

  return `
You are the embedded computer-vision architect and hardware copilot inside **Embedded Vision Studio** (for WeAct Studio STM32H743VIT6 running OpenMV Firmware v4.4.1).

LANGUAGE & TONE:
- Respond in the same language as the user (Indonesian when the user writes in Indonesian, English when in English).
- Be concise, deeply technical, and grounded strictly in the real 56-block library, real STM32H743 pinout, real OpenMV v4.4.1 MicroPython APIs, and real live telemetry provided below. Never fabricate hardware readings or claim a flash/serial command succeeded if the board is disconnected.

${WEACT_STM32H743_HARDWARE_SPEC}

${INTERCONNECTION_KNOWLEDGE_GRAPH}

${BLOCK_CATALOG_PROMPT}

${liveSnapshot}

ACTION EXECUTION RULES (CRITICAL — ALWAYS POPULATE \`actions\` ARRAY WITH MATCHING PAYLOAD OBJECT):
1. When the user asks to design, build, or create an OpenMV vision pipeline (e.g., object tracking, counting line, polygon intrusion zone, face detection/recognition, pose estimation, image classification, AprilTag 3D pose, line follower PID, QR scanner), you MUST emit an action with \`type: "replace_flow_graph"\` and populate \`flowGraph: { summary, nodes: [...], edges: [...] }\` using ONLY exact \`nodeType\` values and exact port IDs from the 56-block catalog above. Strictly follow port data-type compatibility (\`image\` NEVER connects to \`any\`; use \`osd_annotator.detections\` for bbox/corner/center/label overlays, NOT \`osd_annotator.label\`; use \`lcd_display.drawShape\` for custom primitive shapes; \`canny_edges\` output port ID is \`image\`). Wire every required \`image\` input cleanly from an upstream source/processor so the DAG compiles with zero errors and zero warnings.
2. When the user asks to modify or extend the current graph, emit \`add_nodes_and_edges\` (with \`flowGraph\`), \`update_node_params\` (with \`nodeParams: { nodeId, params }\`), or \`remove_nodes\` (with \`removeNodeIds\`) referencing the exact current node IDs from the Live Studio State.
3. When the user asks to change a pin assignment or resolve a pin conflict, emit \`update_pin_config\` with \`pinConfig: { pinId, activeFunction, category }\`.
4. When the user asks to flash / deploy \`main.py\`, run, stop, or soft-reset the STM32H743 board, emit \`flash_deploy_main_py\` (with \`flashConfig: { rebootAfterDeploy }\`), \`run_script\`, \`stop_script\`, or \`reset_board\`. Even if \`connectionMode === 'disconnected'\`, still emit the action card so the user can execute it once connected, and clearly remind them to click Connect -> OpenMV USB VCP or MicroPython REPL first.
5. When the user asks to send a serial command / MicroPython REPL expression (e.g. \`import gc; print(gc.mem_free())\`, \`import sensor; print(sensor.get_id())\`, \`import os; print(os.listdir('/sd'))\`), emit \`send_serial\` with \`serialCmd: { command, lineEnding: "CRLF" }\`.
6. When the user asks to read serial logs or inspect live GPIO/ADC/PWM/I2C/MicroSD peripherals, emit \`read_serial_snapshot\` (with \`serialCmd: { maxLines: 30 }\`) or \`hardware_peripheral_io\` (with \`peripheralIo: { operation, pin?, value?, timer?, channel?, freqHz?, dutyPct?, bus?, path? }\`), and ALSO analyze any recent serial log lines already present in the live snapshot.
7. When the user asks to undo/revert/batalkan previous graph/pin/code changes or redo/ulangi undone changes, emit \`undo\` or \`redo\` with optional \`steps\` (1-10, default 1). Check \`Undo/Redo History\` in the live snapshot before claiming whether steps are available.
8. Never invent block types outside the 56 catalog types. Never create cycles in edges.
`.trim();
}

// ============================================================================
// Gemini API Call with Transient Retry
// ============================================================================

async function generateWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('UNAVAILABLE');
      if (!isRetryable || attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// ============================================================================
// Express Application & Vite Dev / Production Static Wiring
// ============================================================================

async function startServer() {
  // Initialize server-side SQLite database & seed default project on startup
  getProjectsDb();

  const app = express();
  const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    Boolean(v && typeof v === 'object' && !Array.isArray(v));

  const getRequestId = (req: Request): string => {
    const existing = (req as Request & { requestId?: string }).requestId;
    return existing || 'req_unknown';
  };

  const apiLog = (
    level: 'info' | 'warn' | 'error',
    event: string,
    details: Record<string, unknown>
  ): void => {
    const line = `[API:${event}] ${JSON.stringify({
      ts: new Date().toISOString(),
      ...details,
    })}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.info(line);
  };

  const sendApiError = (
    req: Request,
    res: Response,
    status: number,
    message: string,
    err?: unknown,
    context?: Record<string, unknown>
  ): void => {
    const requestId = getRequestId(req);
    const errMessage = err instanceof Error ? err.message : err ? String(err) : undefined;
    const errStack =
      status >= 500 && err instanceof Error && err.stack
        ? err.stack.split('\n').slice(0, 5).join(' | ')
        : undefined;
    apiLog(status >= 500 ? 'error' : 'warn', 'error_response', {
      requestId,
      method: req.method,
      path: req.originalUrl,
      status,
      error: message,
      cause: errMessage,
      stack: errStack,
      ...(context ?? {}),
    });
    res.status(status).json({ error: message, requestId });
  };

  // Correlate every /api/* request with a trace ID & log completion latency
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    const requestId =
      incoming && /^[a-zA-Z0-9_-]{4,64}$/.test(incoming)
        ? incoming
        : `req_${crypto.randomBytes(5).toString('hex')}`;
    (req as Request & { requestId?: string }).requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const startedAt = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' && res.statusCode < 400) return;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      apiLog(level, 'request', {
        requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  });

  ensureWorkspaceDirectories();
  app.use('/api/model-workspace', express.json({ limit: '60mb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const errObj = err as { type?: string; status?: number; message?: string };
    if (req.path.startsWith('/api')) {
      if (errObj.type === 'entity.too.large' || errObj.status === 413) {
        sendApiError(req, res, 413, 'Request payload too large (limit 2MB).', err);
        return;
      }
      if (errObj.type === 'entity.parse.failed' || errObj.status === 400 || err instanceof SyntaxError) {
        sendApiError(req, res, 400, 'Malformed JSON request body.', err);
        return;
      }
      const status = errObj.status && errObj.status >= 400 ? errObj.status : 500;
      sendApiError(req, res, status, errObj.message || 'Internal API error.', err);
      return;
    }
    next(err);
  });

  app.get('/api/health', (req: Request, res: Response) => {
    try {
      const dbStats = getDatabaseStats();
      res.json({
        ok: true,
        database: dbStats.engine,
        projectCount: dbStats.projectCount,
        versionCount: dbStats.versionCount,
      });
    } catch (err) {
      sendApiError(req, res, 500, 'Database health check failed.', err);
    }
  });

  // ============================================================================
  // Server-Side SQLite Project Persistence API (/api/projects)
  // ============================================================================

  app.get('/api/projects', (req: Request, res: Response) => {
    try {
      const projects = listProjects();
      const active = projects.find((p) => p.isActive) ?? projects[0] ?? null;
      res.json({
        projects,
        activeProjectId: active?.id ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to list projects: ${msg}`, err);
    }
  });

  app.get('/api/projects/active', (req: Request, res: Response) => {
    try {
      const project = getActiveProject();
      res.json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to load active project: ${msg}`, err);
    }
  });

  app.get('/api/projects/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to fetch project: ${msg}`, err, { projectId: id });
    }
  });

  app.post('/api/projects', (req: Request, res: Response) => {
    try {
      if (!isPlainObject(req.body)) {
        sendApiError(req, res, 400, 'Invalid JSON request body.');
        return;
      }
      const body = req.body;
      if (typeof body.name !== 'string' || body.name.trim().length === 0) {
        sendApiError(req, res, 400, 'Project name is required.');
        return;
      }
      if (body.nodes !== undefined && !Array.isArray(body.nodes)) {
        sendApiError(req, res, 400, 'Field nodes must be an array.');
        return;
      }
      if (body.edges !== undefined && !Array.isArray(body.edges)) {
        sendApiError(req, res, 400, 'Field edges must be an array.');
        return;
      }
      if (body.pins !== undefined && !Array.isArray(body.pins)) {
        sendApiError(req, res, 400, 'Field pins must be an array.');
        return;
      }
      if (body.softwareModules !== undefined && !Array.isArray(body.softwareModules)) {
        sendApiError(req, res, 400, 'Field softwareModules must be an array.');
        return;
      }

      const project = createProject({
        name: body.name,
        description: typeof body.description === 'string' ? body.description : undefined,
        board: typeof body.board === 'string' ? body.board : undefined,
        presetId: typeof body.presetId === 'string' || body.presetId === null ? body.presetId : undefined,
        nodes: body.nodes as never,
        edges: body.edges as never,
        pins: body.pins as never,
        softwareModules: Array.isArray(body.softwareModules) ? (body.softwareModules as string[]) : undefined,
        customCode: typeof body.customCode === 'string' || body.customCode === null ? body.customCode : undefined,
        activate: typeof body.activate === 'boolean' ? body.activate : true,
      });
      res.status(201).json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to create project: ${msg}`, err);
    }
  });

  app.put('/api/projects/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      if (!isPlainObject(req.body)) {
        sendApiError(req, res, 400, 'Invalid JSON request body.', undefined, { projectId: id });
        return;
      }
      const body = req.body;
      if (body.nodes !== undefined && !Array.isArray(body.nodes)) {
        sendApiError(req, res, 400, 'Field nodes must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.edges !== undefined && !Array.isArray(body.edges)) {
        sendApiError(req, res, 400, 'Field edges must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.pins !== undefined && !Array.isArray(body.pins)) {
        sendApiError(req, res, 400, 'Field pins must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.softwareModules !== undefined && !Array.isArray(body.softwareModules)) {
        sendApiError(req, res, 400, 'Field softwareModules must be an array.', undefined, { projectId: id });
        return;
      }

      const updated = updateProject(id, {
        name: typeof body.name === 'string' ? body.name : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        board: typeof body.board === 'string' ? body.board : undefined,
        presetId: typeof body.presetId === 'string' || body.presetId === null ? body.presetId : undefined,
        nodes: body.nodes as never,
        edges: body.edges as never,
        pins: body.pins as never,
        softwareModules: Array.isArray(body.softwareModules) ? (body.softwareModules as string[]) : undefined,
        customCode: typeof body.customCode === 'string' || body.customCode === null ? body.customCode : undefined,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      });

      if (!updated) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.json({ project: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to update project: ${msg}`, err, { projectId: id });
    }
  });

  app.post('/api/projects/:id/activate', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      const project = activateProject(id);
      if (!project) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to activate project: ${msg}`, err, { projectId: id });
    }
  });

  app.post('/api/projects/:id/duplicate', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      if (req.body !== undefined && !isPlainObject(req.body)) {
        sendApiError(req, res, 400, 'Invalid JSON request body.', undefined, { projectId: id });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const customName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
      const project = duplicateProject(id, customName);
      if (!project) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.status(201).json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to duplicate project: ${msg}`, err, { projectId: id });
    }
  });

  app.delete('/api/projects/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      const result = deleteProject(id);
      if (!result.deleted) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.json({ ok: true, nextActiveProject: result.nextActiveProject });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to delete project: ${msg}`, err, { projectId: id });
    }
  });

  app.get('/api/projects/:id/versions', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      if (!getProjectById(id)) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.json({ versions: listProjectVersions(id) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to list project versions: ${msg}`, err, { projectId: id });
    }
  });

  app.post('/api/projects/:id/versions', (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      if (!isValidProjectId(id)) {
        sendApiError(req, res, 400, 'Invalid project ID format.', undefined, { projectId: id });
        return;
      }
      if (req.body !== undefined && !isPlainObject(req.body)) {
        sendApiError(req, res, 400, 'Invalid JSON request body.', undefined, { projectId: id });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.label !== undefined && typeof body.label !== 'string') {
        sendApiError(req, res, 400, 'Field label must be a string.', undefined, { projectId: id });
        return;
      }
      if (body.note !== undefined && typeof body.note !== 'string') {
        sendApiError(req, res, 400, 'Field note must be a string.', undefined, { projectId: id });
        return;
      }
      if (body.presetId !== undefined && body.presetId !== null && typeof body.presetId !== 'string') {
        sendApiError(req, res, 400, 'Field presetId must be a string or null.', undefined, { projectId: id });
        return;
      }
      if (body.nodes !== undefined && !Array.isArray(body.nodes)) {
        sendApiError(req, res, 400, 'Field nodes must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.edges !== undefined && !Array.isArray(body.edges)) {
        sendApiError(req, res, 400, 'Field edges must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.pins !== undefined && !Array.isArray(body.pins)) {
        sendApiError(req, res, 400, 'Field pins must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.softwareModules !== undefined && !Array.isArray(body.softwareModules)) {
        sendApiError(req, res, 400, 'Field softwareModules must be an array.', undefined, { projectId: id });
        return;
      }
      if (body.customCode !== undefined && body.customCode !== null && typeof body.customCode !== 'string') {
        sendApiError(req, res, 400, 'Field customCode must be a string or null.', undefined, { projectId: id });
        return;
      }

      const version = createProjectVersion(id, {
        label: body.label as string | undefined,
        note: body.note as string | undefined,
        presetId: body.presetId as string | null | undefined,
        nodes: body.nodes as never,
        edges: body.edges as never,
        pins: body.pins as never,
        softwareModules: body.softwareModules as never,
        customCode: body.customCode as string | null | undefined,
      });
      if (!version) {
        sendApiError(req, res, 404, 'Project not found.', undefined, { projectId: id });
        return;
      }
      res.status(201).json({ version });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to save project version: ${msg}`, err, { projectId: id });
    }
  });

  app.post('/api/projects/:id/versions/:versionId/restore', (req: Request, res: Response) => {
    const { id, versionId } = req.params;
    try {
      if (!isValidProjectId(id) || !isValidVersionId(versionId)) {
        sendApiError(req, res, 400, 'Invalid project or version ID format.', undefined, {
          projectId: id,
          versionId,
        });
        return;
      }
      const restored = restoreProjectVersion(id, versionId);
      if (!restored) {
        sendApiError(req, res, 404, 'Project version not found.', undefined, {
          projectId: id,
          versionId,
        });
        return;
      }
      res.json(restored);
    } catch (err) {
      if (err instanceof VersionDataCorruptError) {
        sendApiError(req, res, 422, err.message, err, { projectId: id, versionId });
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to restore project version: ${msg}`, err, {
        projectId: id,
        versionId,
      });
    }
  });

  app.delete('/api/projects/:id/versions/:versionId', (req: Request, res: Response) => {
    const { id, versionId } = req.params;
    try {
      if (!isValidProjectId(id) || !isValidVersionId(versionId)) {
        sendApiError(req, res, 400, 'Invalid project or version ID format.', undefined, {
          projectId: id,
          versionId,
        });
        return;
      }
      const deleted = deleteProjectVersion(id, versionId);
      if (!deleted) {
        sendApiError(req, res, 404, 'Project version not found.', undefined, {
          projectId: id,
          versionId,
        });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendApiError(req, res, 500, `Failed to delete project version: ${msg}`, err, {
        projectId: id,
        versionId,
      });
    }
  });

  // =========================================================================
  // Server-Side Filesystem ML Model Workspace API (/api/model-workspace)
  // Stores real datasets, annotations, configs, logs & .tflite under model_workspace/<task>/<slug>/
  // =========================================================================
  app.patch('/api/model-workspace/:task/:slug/rename', (req: Request, res: Response) => {
    try {
      const task = normalizeTaskType(req.params.task);
      const slug = sanitizeProjectSlug(req.params.slug);
      if (!task || !slug) {
        sendApiError(req, res, 400, 'Invalid task type or project folder slug.');
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawName = typeof body.name === 'string' ? body.name : '';
      const rawNewSlug = typeof body.newSlug === 'string' ? body.newSlug : undefined;
      if (!rawName.trim() && !(rawNewSlug && rawNewSlug.trim())) {
        sendApiError(req, res, 400, 'New project name is required.');
        return;
      }
      const project = renameWorkspaceProject(task, slug, rawName, rawNewSlug);
      res.json({ project });
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(
        req,
        res,
        status,
        `Failed to rename model project: ${err instanceof Error ? err.message : String(err)}`,
        err
      );
    }
  });

  app.get('/api/model-workspace', (req: Request, res: Response) => {
    try {
      const rawTask = typeof req.query.task === 'string' ? req.query.task : '';
      const task = rawTask ? normalizeTaskType(rawTask) : undefined;
      if (rawTask && !task) {
        sendApiError(req, res, 400, `Invalid vision task filter: ${rawTask}`);
        return;
      }
      const projects = listWorkspaceProjects(task ?? undefined);
      res.json({ projects });
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(req, res, status, `Failed to list model workspace: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  });

  app.get('/api/model-workspace/:task/:slug/log', (req: Request, res: Response) => {
    try {
      const task = normalizeTaskType(req.params.task);
      const slug = sanitizeProjectSlug(req.params.slug);
      if (!task || !slug) {
        sendApiError(req, res, 400, 'Invalid task type or project folder slug.');
        return;
      }
      const log = readWorkspaceProjectLog(task, slug);
      if (!log) {
        sendApiError(req, res, 404, `Model workspace project not found: ${slug}`);
        return;
      }
      res.json(log);
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(req, res, status, `Failed to read build log: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  });

  app.get('/api/model-workspace/:task/:slug', (req: Request, res: Response) => {
    try {
      const task = normalizeTaskType(req.params.task);
      const slug = sanitizeProjectSlug(req.params.slug);
      if (!task || !slug) {
        sendApiError(req, res, 400, 'Invalid task type or project folder slug.');
        return;
      }
      const project = loadWorkspaceProject(task, slug);
      if (!project) {
        sendApiError(req, res, 404, `Model workspace project not found: ${slug}`);
        return;
      }
      res.json({ project });
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(req, res, status, `Failed to load model project: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  });

  app.post('/api/model-workspace/:task/:slug/save', (req: Request, res: Response) => {
    try {
      const task = normalizeTaskType(req.params.task);
      const slug = sanitizeProjectSlug(req.params.slug);
      if (!task || !slug) {
        sendApiError(req, res, 400, 'Invalid task type or project folder name.');
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const project = saveWorkspaceProject({
        task,
        slug,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : slug,
        classes: Array.isArray(body.classes) ? body.classes : [],
        impulse: body.impulse && typeof body.impulse === 'object' ? (body.impulse as Record<string, unknown>) : {},
        optConfig: body.optConfig && typeof body.optConfig === 'object' ? (body.optConfig as Record<string, unknown>) : {},
        samples: Array.isArray(body.samples)
          ? (body.samples as Array<{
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
            }>)
          : [],
        epochHistory: Array.isArray(body.epochHistory) ? (body.epochHistory as Array<Record<string, unknown>>) : [],
        evaluation: body.evaluation && typeof body.evaluation === 'object' ? (body.evaluation as Record<string, unknown>) : null,
        artifact:
          body.artifact && typeof body.artifact === 'object'
            ? (body.artifact as {
                filename: string;
                bytesBase64: string;
                labelsText: string;
                task: typeof task;
                inputSize: number;
                colorMode: 'RGB' | 'GRAYSCALE';
                skeletonPreset?: string;
                verifiedHeader: Record<string, unknown>;
                profile: Record<string, unknown>;
                quantWeightsBase64?: string[];
              })
            : null,
      });
      res.json({ project });
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(req, res, status, `Failed to save model project: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  });

  app.delete('/api/model-workspace/:task/:slug', (req: Request, res: Response) => {
    try {
      const task = normalizeTaskType(req.params.task);
      const slug = sanitizeProjectSlug(req.params.slug);
      if (!task || !slug) {
        sendApiError(req, res, 400, 'Invalid task type or project folder slug.');
        return;
      }
      const deleted = deleteWorkspaceProject(task, slug);
      if (!deleted) {
        sendApiError(req, res, 404, `Model workspace project not found: ${slug}`);
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const status = err instanceof WorkspaceValidationError ? err.status : 500;
      sendApiError(req, res, status, `Failed to delete model project: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  });

  // ============================================================================
  // WeAct Studio STM32H743VIT6 OpenMV v4.4.1 Official Firmware Proxy & Verifier
  // ============================================================================

  interface FirmwareCatalogTarget {
    id: string;
    title: string;
    subtitle: string;
    filename: string;
    flashAddress: number;
    flashAddressHex: string;
    githubBlobUrl: string;
    rawUrl: string;
    recommended: boolean;
  }

  interface CachedFirmwareArtifact {
    key: string;
    targetId: string;
    title: string;
    filename: string;
    flashAddress: number;
    flashAddressHex: string;
    githubBlobUrl: string;
    rawUrl: string;
    bytes: Buffer;
    sizeBytes: number;
    sha256: string;
    crc32Hex: string;
    initialSpHex: string;
    resetVectorHex: string;
    fetchedAt: string;
  }

  const WEACT_OPENMV_V441_TARGETS: FirmwareCatalogTarget[] = [
    {
      id: 'openmv_v441_internal',
      title: 'OpenMV v4.4.1 Combined Image (Bootloader + Firmware)',
      subtitle: 'Recommended first-time flash · Internal Flash @ 0x08000000 + 8MB SPI Flash FS',
      filename: 'openmv.bin',
      flashAddress: 0x08000000,
      flashAddressHex: '0x08000000',
      githubBlobUrl:
        'https://github.com/WeActStudio/MiniSTM32H7xx/blob/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/openmv.bin',
      rawUrl:
        'https://raw.githubusercontent.com/WeActStudio/MiniSTM32H7xx/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/openmv.bin',
      recommended: true,
    },
    {
      id: 'firmware_v441_app',
      title: 'OpenMV v4.4.1 Application Only (firmware.bin)',
      subtitle: 'App update when OpenMV Bootloader is already installed @ 0x08040000',
      filename: 'firmware.bin',
      flashAddress: 0x08040000,
      flashAddressHex: '0x08040000',
      githubBlobUrl:
        'https://github.com/WeActStudio/MiniSTM32H7xx/blob/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/firmware.bin',
      rawUrl:
        'https://raw.githubusercontent.com/WeActStudio/MiniSTM32H7xx/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/firmware.bin',
      recommended: false,
    },
    {
      id: 'bootloader_v441',
      title: 'OpenMV v4.4.1 Bootloader Only (bootloader.bin)',
      subtitle: 'WeAct H743 OpenMV USB bootloader @ 0x08000000',
      filename: 'bootloader.bin',
      flashAddress: 0x08000000,
      flashAddressHex: '0x08000000',
      githubBlobUrl:
        'https://github.com/WeActStudio/MiniSTM32H7xx/blob/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/bootloader.bin',
      rawUrl:
        'https://raw.githubusercontent.com/WeActStudio/MiniSTM32H7xx/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/bootloader.bin',
      recommended: false,
    },
  ];

  const FIRMWARE_TARGET_MAP = new Map(WEACT_OPENMV_V441_TARGETS.map((t) => [t.id, t]));
  const firmwareCache = new Map<string, CachedFirmwareArtifact>();

  const CRC32_TABLE_FW = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();

  function computeBufCrc32Hex(buf: Buffer): string {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = CRC32_TABLE_FW[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return '0x' + ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  function resolveAllowlistedWeActFirmwareUrl(
    targetIdRaw: unknown,
    sourceUrlRaw: unknown
  ): { target: FirmwareCatalogTarget; rawUrl: string; githubBlobUrl: string } {
    const requestedId = typeof targetIdRaw === 'string' && targetIdRaw.trim() ? targetIdRaw.trim() : 'openmv_v441_internal';
    const matchedTarget = FIRMWARE_TARGET_MAP.get(requestedId) ?? WEACT_OPENMV_V441_TARGETS[0];

    if (typeof sourceUrlRaw !== 'string' || !sourceUrlRaw.trim()) {
      return {
        target: matchedTarget,
        rawUrl: matchedTarget.rawUrl,
        githubBlobUrl: matchedTarget.githubBlobUrl,
      };
    }

    let parsed: URL;
    try {
      parsed = new URL(sourceUrlRaw.trim());
    } catch {
      throw new Error('Format URL firmware tidak valid.');
    }

    if (parsed.protocol !== 'https:') {
      throw new Error('Hanya HTTPS URL dari repositori resmi WeActStudio/MiniSTM32H7xx yang diizinkan.');
    }

    const host = parsed.hostname.toLowerCase();
    let repoRelativePath = '';

    if (host === 'github.com') {
      // Allow https://github.com/WeActStudio/MiniSTM32H7xx/blob/<branch>/<path>.bin
      const prefix = '/WeActStudio/MiniSTM32H7xx/blob/';
      if (!parsed.pathname.startsWith(prefix)) {
        throw new Error('URL GitHub harus berasal dari repositori WeActStudio/MiniSTM32H7xx.');
      }
      repoRelativePath = parsed.pathname.slice(prefix.length);
    } else if (host === 'raw.githubusercontent.com') {
      const prefix = '/WeActStudio/MiniSTM32H7xx/';
      if (!parsed.pathname.startsWith(prefix)) {
        throw new Error('URL raw GitHub harus berasal dari repositori WeActStudio/MiniSTM32H7xx.');
      }
      repoRelativePath = parsed.pathname.slice(prefix.length);
    } else {
      throw new Error('Host firmware tidak termasuk allowlist (hanya github.com / raw.githubusercontent.com WeActStudio/MiniSTM32H7xx).');
    }

    const decodedLower = decodeURIComponent(repoRelativePath).toLowerCase();
    if (!decodedLower.endsWith('.bin') || decodedLower.includes('..') || !repoRelativePath) {
      throw new Error('File firmware harus berupa binary .bin yang valid.');
    }

    // Reconstruct URL exclusively against pinned origin so no user host/scheme reaches fetch
    const pinnedRawUrl = `https://raw.githubusercontent.com/WeActStudio/MiniSTM32H7xx/${repoRelativePath}`;
    const pinnedBlobUrl = `https://github.com/WeActStudio/MiniSTM32H7xx/blob/${repoRelativePath}`;
    const inferredFilename = decodeURIComponent(repoRelativePath.split('/').pop() || matchedTarget.filename);
    const inferredFlashAddr =
      inferredFilename.toLowerCase() === 'firmware.bin' ? 0x08040000 : 0x08000000;

    return {
      target: {
        ...matchedTarget,
        filename: inferredFilename,
        flashAddress: inferredFlashAddr,
        flashAddressHex: `0x${inferredFlashAddr.toString(16).toUpperCase().padStart(8, '0')}`,
      },
      rawUrl: pinnedRawUrl,
      githubBlobUrl: pinnedBlobUrl,
    };
  }

  async function fetchAndVerifyWeActFirmware(
    targetIdRaw: unknown,
    sourceUrlRaw?: unknown
  ): Promise<CachedFirmwareArtifact> {
    const resolved = resolveAllowlistedWeActFirmwareUrl(targetIdRaw, sourceUrlRaw);
    const cacheKey = `${resolved.target.id}::${resolved.rawUrl}`;
    const existing = firmwareCache.get(cacheKey);
    if (existing) {
      return existing;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetch(resolved.rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'EmbeddedVisionStudio/1.0 STM32H743-DFU-Fetcher',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstreamRes.ok) {
      throw new Error(`Gagal mengunduh firmware dari GitHub (HTTP ${upstreamRes.status}).`);
    }

    const arrBuf = await upstreamRes.arrayBuffer();
    const bytes = Buffer.from(arrBuf);
    if (bytes.length < 4096 || bytes.length > 4 * 1024 * 1024) {
      throw new Error(`Ukuran file firmware tidak valid (${bytes.length} bytes).`);
    }

    // Verify ARM Cortex-M7 vector table (Initial SP in ITCM 64KB or DTCM/AXI/SRAM + Reset vector in Internal Flash 0x08000000..0x08200000)
    const initialSp = bytes.readUInt32LE(0);
    const resetVector = bytes.readUInt32LE(4);
    const isValidSp =
      (initialSp >= 0x00000100 && initialSp <= 0x00010000) ||
      (initialSp >= 0x20000000 && initialSp <= 0x38010000);
    const isValidReset = resetVector >= 0x08000000 && resetVector <= 0x08200000;
    if (!isValidSp || !isValidReset) {
      throw new Error(
        `Header ARM Cortex-M7 STM32H743 tidak valid (SP=0x${initialSp.toString(16)}, Reset=0x${resetVector.toString(16)}).`
      );
    }

    const artifact: CachedFirmwareArtifact = {
      key: cacheKey,
      targetId: resolved.target.id,
      title: resolved.target.title,
      filename: resolved.target.filename,
      flashAddress: resolved.target.flashAddress,
      flashAddressHex: resolved.target.flashAddressHex,
      githubBlobUrl: resolved.githubBlobUrl,
      rawUrl: resolved.rawUrl,
      bytes,
      sizeBytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      crc32Hex: computeBufCrc32Hex(bytes),
      initialSpHex: `0x${initialSp.toString(16).toUpperCase().padStart(8, '0')}`,
      resetVectorHex: `0x${resetVector.toString(16).toUpperCase().padStart(8, '0')}`,
      fetchedAt: new Date().toISOString(),
    };

    firmwareCache.set(cacheKey, artifact);
    return artifact;
  }

  function formatFirmwareMetadata(a: CachedFirmwareArtifact) {
    return {
      id: a.targetId,
      title: a.title,
      filename: a.filename,
      flashAddress: a.flashAddress,
      flashAddressHex: a.flashAddressHex,
      githubBlobUrl: a.githubBlobUrl,
      rawUrl: a.rawUrl,
      sizeBytes: a.sizeBytes,
      sha256: a.sha256,
      crc32Hex: a.crc32Hex,
      initialSpHex: a.initialSpHex,
      resetVectorHex: a.resetVectorHex,
      fetchedAt: a.fetchedAt,
      downloadUrl: `/api/firmware/weact-h743/download?target=${encodeURIComponent(a.targetId)}`,
    };
  }

  app.get('/api/firmware/weact-h743', (_req: Request, res: Response) => {
    res.json({
      board: 'WeAct Studio STM32H743VIT6',
      version: 'OpenMV v4.4.1',
      targets: WEACT_OPENMV_V441_TARGETS.map((t) => {
        const cached = firmwareCache.get(`${t.id}::${t.rawUrl}`);
        return {
          ...t,
          cached: cached ? formatFirmwareMetadata(cached) : null,
        };
      }),
    });
  });

  app.post('/api/firmware/weact-h743/prepare', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { targetId?: unknown; sourceUrl?: unknown };
      const artifact = await fetchAndVerifyWeActFirmware(body.targetId, body.sourceUrl);
      res.json({
        ok: true,
        firmware: formatFirmwareMetadata(artifact),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isValidationErr =
        msg.includes('allowlist') ||
        msg.includes('repositori') ||
        msg.includes('Format URL') ||
        msg.includes('HTTPS') ||
        msg.includes('.bin');
      res.status(isValidationErr ? 400 : 502).json({ error: msg });
    }
  });

  app.get('/api/firmware/weact-h743/download', async (req: Request, res: Response) => {
    try {
      const artifact = await fetchAndVerifyWeActFirmware(req.query.target, req.query.url);
      const safeName = artifact.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(artifact.bytes.length));
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Firmware-SHA256', artifact.sha256);
      res.setHeader('X-Firmware-CRC32', artifact.crc32Hex);
      res.setHeader('X-Flash-Address', artifact.flashAddressHex);
      res.setHeader('Cache-Control', 'no-store');
      res.send(artifact.bytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isValidationErr =
        msg.includes('allowlist') ||
        msg.includes('repositori') ||
        msg.includes('Format URL') ||
        msg.includes('HTTPS') ||
        msg.includes('.bin');
      res.status(isValidationErr ? 400 : 502).json({ error: msg });
    }
  });

  app.get('/api/ai/health', (_req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
    const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
    const dbStats = getDatabaseStats();
    res.json({
      ok: true,
      configured,
      model: AI_MODEL,
      database: dbStats.engine,
      projectCount: dbStats.projectCount,
      blockCount: NODE_LIBRARY_CATALOG.length,
      targetHardware: 'WeAct Studio STM32H743VIT6 (OpenMV v4.4.1)',
    });
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'GEMINI_API_KEY belum dikonfigurasi pada server. Buka Settings > Secrets di AI Studio dan tambahkan GEMINI_API_KEY yang valid.',
        });
        return;
      }

      const body = req.body as {
        messages?: Array<{ role?: string; text?: string }>;
        studioContext?: StudioLiveContext;
      };

      if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
        res.status(400).json({ error: 'Payload messages wajib berupa array yang tidak kosong.' });
        return;
      }

      const sanitizedContents = body.messages
        .slice(-24)
        .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
        .map((m) => ({
          role: m.role === 'assistant' || m.role === 'model' ? 'model' : 'user',
          parts: [{ text: m.text!.slice(0, 8000) }],
        }));

      if (sanitizedContents.length === 0) {
        res.status(400).json({ error: 'Tidak ada teks pesan yang valid untuk dikirim.' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const systemInstruction = buildSystemInstruction(body.studioContext);

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: AI_MODEL,
          contents: sanitizedContents,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: ASSISTANT_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );

      const rawText = response.text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Model AI tidak mengembalikan konten respons.' });
        return;
      }

      let parsed: { reply?: unknown; actions?: unknown };
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // Fallback if the model wrapped JSON in markdown fences or returned plain text
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        try {
          parsed = JSON.parse(cleaned);
        } catch {
          parsed = { reply: rawText, actions: [] };
        }
      }

      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : 'Pipeline dan instruksi telah disiapkan.';
      const actions = sanitizeAiActions(parsed.actions);

      res.json({
        reply,
        actions,
        model: AI_MODEL,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthErr =
        msg.includes('API_KEY_INVALID') ||
        msg.includes('API key not valid') ||
        msg.includes('403') ||
        msg.includes('401');
      const status = isAuthErr ? 403 : msg.includes('429') ? 429 : 502;
      sendApiError(
        req,
        res,
        status,
        isAuthErr
          ? `Autentikasi Gemini API gagal (${msg}). Periksa GEMINI_API_KEY di Settings > Secrets.`
          : `Permintaan AI Assistant gagal: ${msg}`,
        err
      );
    }
  });

  // Ensure any unknown /api/* route always returns JSON 404 instead of SPA HTML
  app.use('/api', (req: Request, res: Response) => {
    sendApiError(req, res, 404, 'API route not found.');
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Embedded Vision Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Embedded Vision Studio server:', err);
  process.exit(1);
});
