import { FlowEdge, FlowNode, GraphProblem, Stm32PinConfig } from '../types/studio';
import { resolveLcdRgbTuple } from '../hardware/st7735TwinRenderer';
import {
  ColorRuleMicroPythonVars,
  compileColorRulesToMicroPython,
  compileLabelOverrideRulesToMicroPython,
  compileTemplateToMicroPython,
  parseCustomDrawingLayers,
  resolveDrawingRgbTuple,
} from '../drawing/customDrawingTypes';

export interface NodeCodeRange {
  start: number; // 1-indexed inclusive line in main loop
  end: number;   // 1-indexed inclusive line in main loop
  initStart?: number;
  initEnd?: number;
}

export interface CompilationResult {
  code: string;
  problems: GraphProblem[];
  isValid: boolean;
  sortedNodeIds: string[];
  nodeLineRanges: Record<string, NodeCodeRange>;
}

function sanitizeIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[0-9]/.test(cleaned) ? `n_${cleaned}` : cleaned;
}

function pyStr(val: unknown): string {
  return JSON.stringify(String(val ?? ''));
}

function pyNum(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function pyBool(val: unknown, fallback = false): string {
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (val === 'true' || val === '1' || val === 1) return 'True';
  if (val === 'false' || val === '0' || val === 0) return 'False';
  return fallback ? 'True' : 'False';
}

function sanitizeComment(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function safeEnumIdent(val: unknown, fallback: string, allowed?: Set<string>): string {
  const cleaned = String(val ?? fallback)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '');
  if (!cleaned) return fallback;
  if (allowed && !allowed.has(cleaned)) return fallback;
  return cleaned;
}

function safeIntLiteralStr(val: unknown, fallback: string): string {
  const s = String(val ?? fallback).trim();
  return /^(0x[0-9a-fA-F]+|\d+)$/.test(s) ? s : fallback;
}

const VALID_PIXFORMATS = new Set(['RGB565', 'GRAYSCALE', 'BAYER', 'JPEG']);
// Exact FRAMESIZE constants verified against OpenMV v4.4.1 src/omv/modules/py_sensor.c
const FRAMESIZE_ALIASES: Record<string, string> = {
  B160X120: 'QQVGA',
  B320X240: 'QVGA',
  B240X240: 'B320X320',
};
const VALID_FRAMESIZES = new Set([
  'QQQQVGA',
  'QQQVGA',
  'QQVGA',
  'HQQVGA',
  'HQVGA',
  'QVGA',
  'VGA',
  'SVGA',
  'XGA',
  'SXGA',
  'UXGA',
  'QQCIF',
  'QCIF',
  'CIF',
  'B64X32',
  'B64X64',
  'B128X64',
  'B128X128',
  'B160X160',
  'B320X320',
  'LCD',
  'QQVGA2',
  'HD',
  'FHD',
  'WQXGA2',
]);
const PY_MODULE_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function safePin(val: unknown, fallback: string): string {
  const s = String(val ?? fallback).trim().toUpperCase();
  return /^P[A-K]\d{1,2}$/.test(s) ? s : fallback;
}

function parseIntTuple(raw: unknown, expectedLen: number, fallback: number[]): string {
  const nums = String(raw ?? '')
    .split(/[\s,;]+/)
    .map((x) => parseInt(x.trim(), 10))
    .filter((n) => Number.isFinite(n));
  const finalNums = nums.length >= expectedLen ? nums.slice(0, expectedLen) : fallback;
  return `(${finalNums.join(', ')})`;
}

function parsePolygonPoints(raw: unknown): string {
  const pairs = String(raw ?? '')
    .split(';')
    .map((seg) =>
      seg
        .split(',')
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => Number.isFinite(n))
    )
    .filter((p) => p.length >= 2);

  const safePairs =
    pairs.length >= 3
      ? pairs
      : [
          [30, 20],
          [130, 20],
          [145, 100],
          [15, 100],
        ];
  return `[${safePairs.map(([x, y]) => `(${x}, ${y})`).join(', ')}]`;
}

/**
 * Production 1:1 Visual Flow DAG -> OpenMV Firmware v4.4.1 MicroPython Compiler for WeAct STM32H743VIT6.
 * - Validates DAG topology (Kahn's topological sort + cycle detection) and STM32H743 pin assignments.
 * - Compiles ALL 56 OpenMV v4.4.1 vision, AI (`tf`), tracking, counting line, polygon zone,
 *   face recognition (LBP), pose estimation, DSP, peripheral, GPIO, and control blocks with 1:1 edge wiring.
 * - Emits an exact `nodeLineRanges` source map linking every visual block to its exact MicroPython lines.
 */
export function compileFlowGraphToMicroPython(
  nodes: FlowNode[],
  edges: FlowEdge[],
  pins: Stm32PinConfig[],
  softwareModules: string[]
): CompilationResult {
  const problems: GraphProblem[] = [];

  // 1. Build adjacency & in-degree for topological sort (Kahn's algorithm)
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const nodeById = new Map<string, FlowNode>();
  const varNameById = new Map<string, string>();
  const usedVarNames = new Set<string>();

  for (const node of nodes) {
    nodeById.set(node.id, node);
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);

    let base = sanitizeIdent(node.id.replace(/^node_/, ''));
    if (!base) base = sanitizeIdent(node.type);
    let candidate = base;
    let suffix = 2;
    while (usedVarNames.has(candidate)) {
      candidate = `${base}_${suffix++}`;
    }
    usedVarNames.add(candidate);
    varNameById.set(node.id, candidate);
  }

  const incomingByPort = new Map<string, FlowEdge[]>();
  const outPortConsumers = new Map<string, number>();

  for (const edge of edges) {
    if (!nodeById.has(edge.sourceNodeId) || !nodeById.has(edge.targetNodeId)) {
      problems.push({
        id: `prob_edge_${edge.id}`,
        severity: 'error',
        message: `Broken wire ${edge.id}: references a deleted node.`,
      });
      continue;
    }
    adjacency.get(edge.sourceNodeId)!.push(edge.targetNodeId);
    inDegree.set(edge.targetNodeId, (inDegree.get(edge.targetNodeId) ?? 0) + 1);

    const key = `${edge.targetNodeId}:${edge.targetPortId}`;
    const list = incomingByPort.get(key) ?? [];
    list.push(edge);
    incomingByPort.set(key, list);

    const outKey = `${edge.sourceNodeId}:${edge.sourcePortId}`;
    outPortConsumers.set(outKey, (outPortConsumers.get(outKey) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const sortedNodeIds: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    sortedNodeIds.push(curr);
    for (const nxt of adjacency.get(curr) ?? []) {
      const nextDeg = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  if (sortedNodeIds.length < nodes.length) {
    problems.push({
      id: 'prob_cycle',
      severity: 'error',
      message: 'Cycle detected in execution graph. OpenMV pipeline must form a valid DAG.',
    });
  }

  // 2. Validate Sources & Critical Image Inputs
  const hasFrameSource = nodes.some(
    (n) =>
      n.type === 'camera_input' ||
      n.type === 'video_reader' ||
      n.type === 'frame_grabber' ||
      n.type === 'image_file_loader'
  );
  const needsFrameSource = nodes.some((n) =>
    n.inputs.some((p) => {
      if (p.dataType !== 'image') return false;
      if (n.type === 'lcd_display') {
        const hasText = typeof n.params.text === 'string' && n.params.text.trim().length > 0;
        const hasOverlay = incomingByPort.has(`${n.id}:trigger`);
        if (hasText || hasOverlay) return false;
      }
      if (n.type === 'osd_annotator' && incomingByPort.has(`${n.id}:label`)) {
        return false;
      }
      if (n.type === 'custom_drawing') {
        return false;
      }
      return true;
    })
  );
  if (needsFrameSource && !hasFrameSource && nodes.length > 0) {
    problems.push({
      id: 'prob_no_source',
      severity: 'warning',
      message: 'No camera or frame source node present in graph.',
    });
  }

  for (const node of nodes) {
    for (const port of node.inputs) {
      if (port.dataType === 'image') {
        const connected = incomingByPort.has(`${node.id}:${port.id}`);
        if (!connected) {
          if (node.type === 'lcd_display') {
            const hasText = typeof node.params.text === 'string' && node.params.text.trim().length > 0;
            const hasOverlay = incomingByPort.has(`${node.id}:trigger`);
            if (hasText || hasOverlay) continue;
          }
          if (node.type === 'osd_annotator' && incomingByPort.has(`${node.id}:label`)) {
            continue;
          }
          if (node.type === 'custom_drawing') {
            continue;
          }
          problems.push({
            id: `prob_unconnected_${node.id}_${port.id}`,
            severity: 'warning',
            nodeId: node.id,
            message: `Node "${node.title}" has an unconnected image input (${port.label}).`,
          });
        }
      }
    }
  }

  // 3. Validate STM32H743 Pinout Assignments & Detect Real Hardware Conflicts
  const pinMap = new Map<string, Stm32PinConfig>();
  pins.forEach((p) => pinMap.set(p.id, p));

  const pinOwners = new Map<string, FlowNode[]>();
  const RESERVED_BUS_RE = /^(DCMI_|SD_|USB_|QSPI_|LCD_|SWDIO|SWCLK|NRST|BOOT0)/i;

  for (const node of nodes) {
    const pinParam =
      typeof node.params.pin === 'string' && /^P[A-K]\d{1,2}$/i.test(node.params.pin)
        ? node.params.pin.toUpperCase()
        : node.type === 'dac_output'
          ? pyNum(node.params.channel, 2) === 1
            ? 'PA4'
            : 'PA5'
          : null;
    if (pinParam) {
      const owners = pinOwners.get(pinParam) ?? [];
      owners.push(node);
      pinOwners.set(pinParam, owners);

      const pinCfg = pinMap.get(pinParam);
      if (pinCfg) {
        if (pinCfg.category === 'unassigned') {
          problems.push({
            id: `prob_pin_${node.id}`,
            severity: 'warning',
            nodeId: node.id,
            pinId: pinParam,
            message: `"${node.title}" uses ${pinParam}, which is marked Unassigned in Pinout Configurator.`,
          });
        } else if (
          (node.type === 'onboard_led' ||
            node.type === 'gpio_pin' ||
            node.type === 'push_button' ||
            node.type === 'pwm_buzzer' ||
            node.type === 'servo_controller' ||
            node.type === 'adc_input' ||
            node.type === 'dac_output') &&
          RESERVED_BUS_RE.test(pinCfg.activeFunction)
        ) {
          problems.push({
            id: `prob_pin_conflict_${node.id}`,
            severity: 'warning',
            nodeId: node.id,
            pinId: pinParam,
            message: `Pin conflict: "${node.title}" targets ${pinParam}, currently assigned to ${pinCfg.activeFunction} in Pinout Configurator.`,
          });
        }
      }
    }
  }

  for (const [pinId, owners] of pinOwners.entries()) {
    if (owners.length > 1) {
      problems.push({
        id: `prob_pin_dup_${pinId}`,
        severity: 'error',
        nodeId: owners[0].id,
        pinId,
        message: `Duplicate STM32 pin ${pinId} shared by ${owners.map((o) => `"${o.title}"`).join(' & ')}. Assign distinct pins.`,
      });
    }
  }

  const outVar = (nodeId: string, portId: string): string => {
    const v = varNameById.get(nodeId) ?? sanitizeIdent(nodeId);
    return `v_${v}_${sanitizeIdent(portId)}`;
  };

  const resolveInput = (nodeId: string, portId: string, fallbackExpr: string): string => {
    const incoming = incomingByPort.get(`${nodeId}:${portId}`);
    if (!incoming || incoming.length === 0) return fallbackExpr;
    const edge = incoming[incoming.length - 1];
    return outVar(edge.sourceNodeId, edge.sourcePortId);
  };

  const isInputPortShared = (nodeId: string, portId: string): boolean => {
    const incoming = incomingByPort.get(`${nodeId}:${portId}`);
    if (!incoming || incoming.length === 0) return false;
    const edge = incoming[incoming.length - 1];
    return (outPortConsumers.get(`${edge.sourceNodeId}:${edge.sourcePortId}`) ?? 1) > 1;
  };

  const hasOutgoingEdge = (nodeId: string, portId: string): boolean =>
    (outPortConsumers.get(`${nodeId}:${portId}`) ?? 0) > 0;

  let currentExecIndex = -1;
  const execIndexById = new Map<string, number>();

  const hasLaterConsumerOfSameSource = (nodeId: string, portId: string): boolean => {
    const incoming = incomingByPort.get(`${nodeId}:${portId}`);
    if (!incoming || incoming.length === 0) return false;
    const srcEdge = incoming[incoming.length - 1];
    const myIdx = execIndexById.get(nodeId) ?? currentExecIndex;
    for (const e of edges) {
      if (e.sourceNodeId !== srcEdge.sourceNodeId || e.sourcePortId !== srcEdge.sourcePortId) continue;
      if (e.targetNodeId === nodeId && e.targetPortId === portId) continue;
      const otherIdx = execIndexById.get(e.targetNodeId);
      if (otherIdx === undefined || otherIdx > myIdx) {
        return true;
      }
    }
    return false;
  };

  const pushMutatingImageRef = (
    nodeId: string,
    portId: string,
    targetVar: string,
    bodyLines: string[],
    options?: { annotatedPortId?: string; allowInPlaceIfLastConsumer?: boolean }
  ): { imgExpr: string; canDrawExpr: string | null } => {
    const imgIn = resolveInput(nodeId, portId, 'None');
    if (imgIn === 'None') {
      bodyLines.push(`    ${targetVar} = None`);
      return { imgExpr: 'None', canDrawExpr: 'False' };
    }
    if (options?.annotatedPortId && !hasOutgoingEdge(nodeId, options.annotatedPortId)) {
      // Annotated output is NOT wired downstream: read directly without .copy() or in-place drawing
      bodyLines.push(`    ${targetVar} = None`);
      return { imgExpr: imgIn, canDrawExpr: 'False' };
    }
    const mustCopy = options?.allowInPlaceIfLastConsumer
      ? hasLaterConsumerOfSameSource(nodeId, portId)
      : isInputPortShared(nodeId, portId);
    if (mustCopy) {
      const ownsFlag = `_owns_buf_${sanitizeIdent(nodeId)}`;
      bodyLines.push(`    ${ownsFlag} = False`);
      bodyLines.push(`    try:`);
      bodyLines.push(`        if ${imgIn} is not None:`);
      bodyLines.push(`            ${targetVar} = ${imgIn}.copy()`);
      bodyLines.push(`            ${ownsFlag} = True`);
      bodyLines.push(`        else:`);
      bodyLines.push(`            ${targetVar} = None`);
      bodyLines.push(`    except Exception:`);
      bodyLines.push(`        ${targetVar} = ${imgIn}`);
      return { imgExpr: targetVar, canDrawExpr: ownsFlag };
    }
    bodyLines.push(`    ${targetVar} = ${imgIn}`);
    return { imgExpr: targetVar, canDrawExpr: null };
  };

  // 4. Compute exact required OpenMV 4.4.1 MicroPython imports
  const safeSwMods = Array.isArray(softwareModules)
    ? softwareModules.map((m) => String(m ?? '').trim()).filter((m) => PY_MODULE_RE.test(m))
    : [];
  const imports = new Set<string>(['time', ...safeSwMods]);
  const execOrder = sortedNodeIds.length === nodes.length ? sortedNodeIds : nodes.map((n) => n.id);
  const orderedNodes = execOrder.map((id) => nodeById.get(id)!).filter(Boolean);
  orderedNodes.forEach((n, idx) => execIndexById.set(n.id, idx));

  let needsCentroidHelper = false;
  let needsPolyHelper = false;
  let needsLineCrossHelper = false;
  let needsPoseEdges = false;
  let needsPinHelper = false;
  let needsCanvasHelper = false;
  let hasBlockingFrameSource = false;

  for (const n of orderedNodes) {
    switch (n.type) {
      case 'camera_input':
      case 'frame_grabber':
        imports.add('sensor');
        imports.add('image');
        hasBlockingFrameSource = true;
        break;
      case 'video_reader':
        imports.add('image');
        imports.add('os');
        hasBlockingFrameSource = true;
        break;
      case 'image_file_loader':
        imports.add('image');
        imports.add('os');
        break;
      case 'tflite_inference':
      case 'object_detection':
      case 'classification':
      case 'semantic_segmentation':
      case 'person_detector':
        imports.add('tf');
        imports.add('math');
        imports.add('image');
        break;
      case 'pose_estimation':
        imports.add('tf');
        imports.add('math');
        imports.add('image');
        needsPoseEdges = true;
        break;
      case 'face_detection':
        imports.add('image');
        if (String(n.params.engine) === 'fomo_face_detection') {
          imports.add('tf');
          imports.add('math');
        }
        break;
      case 'face_recognition':
        imports.add('image');
        imports.add('os');
        break;
      case 'object_tracker':
        imports.add('math');
        imports.add('image');
        needsCentroidHelper = true;
        break;
      case 'counting_line':
        imports.add('image');
        needsLineCrossHelper = true;
        break;
      case 'polygon_zone':
        imports.add('image');
        needsPolyHelper = true;
        break;
      case 'optical_flow':
      case 'motion_diff':
        imports.add('image');
        imports.add('sensor');
        if (n.type === 'optical_flow') imports.add('math');
        break;
      case 'blob_detector':
      case 'keypoint_tracker':
      case 'template_matching':
      case 'image_preprocessor':
      case 'binary_threshold':
      case 'morphology_filter':
      case 'canny_edges':
      case 'spatial_filter':
      case 'color_gamma_corr':
      case 'rotation_warp':
      case 'crop_resize':
      case 'find_lines':
      case 'find_circles':
      case 'find_rects':
      case 'line_regression':
      case 'apriltag_detector':
      case 'code_scanner':
        imports.add('image');
        if (n.type === 'apriltag_detector') imports.add('math');
        break;
      case 'osd_annotator':
      case 'custom_drawing':
        imports.add('image');
        imports.add('sensor');
        needsCanvasHelper = true;
        if (n.type === 'custom_drawing') {
          const cdLayers = parseCustomDrawingLayers(n.params.layersJson);
          if (cdLayers.some((l) => l.visible && l.type === 'keypoints' && l.drawSkeleton && l.skeletonPreset !== 'sequential')) {
            needsPoseEdges = true;
          }
        }
        break;
      case 'lcd_display':
        imports.add('image');
        imports.add('sensor');
        imports.add('pyb');
        needsPinHelper = true;
        needsCanvasHelper = true;
        break;
      case 'sd_card_storage':
      case 'sd_card_mount':
        imports.add('os');
        break;
      case 'mjpeg_recorder':
        imports.add('mjpeg');
        imports.add('os');
        break;
      case 'usb_vcp_debug':
        imports.add('ujson');
        break;
      case 'i2c_sensor':
      case 'spi_device':
        imports.add('machine');
        break;
      case 'uart_serial':
      case 'can_bus':
      case 'dac_output':
        imports.add('pyb');
        break;
      case 'onboard_led':
      case 'push_button':
      case 'pwm_buzzer':
      case 'servo_controller':
      case 'gpio_pin':
      case 'adc_input':
        imports.add('pyb');
        needsPinHelper = true;
        break;
      default:
        break;
    }
  }

  const lines: string[] = [];
  const nodeLineRanges: Record<string, NodeCodeRange> = {};

  const pushLines = (chunk: string[]) => {
    const start = lines.length + 1;
    lines.push(...chunk);
    const end = lines.length;
    return { start, end };
  };

  // Header & Imports
  lines.push('# ==============================================================================');
  lines.push('# Embedded Vision Studio — 1:1 Compiled MicroPython Firmware (OpenMV v4.4.1)');
  lines.push('# Target MCU : STM32H743VIT6 (ARM Cortex-M7 @ 480MHz, 2MB Flash, 1MB SRAM)');
  lines.push(`# Graph      : ${nodes.length} nodes, ${edges.length} interconnected links`);
  lines.push('# ==============================================================================');
  lines.push('');
  for (const mod of Array.from(imports)) {
    lines.push(`import ${mod}`);
  }

  // Active Pinout Summary Comments
  const activePins = pins.filter(
    (p) => p.calloutVisible && p.category !== 'power' && p.category !== 'ground' && p.category !== 'unassigned'
  );
  if (activePins.length > 0) {
    lines.push('');
    lines.push('# === STM32H743 Pinout Mapping (from Pinout Configurator) ===');
    for (const p of activePins) {
      lines.push(
        `# ${sanitizeComment(p.portName).padEnd(5, ' ')} -> ${sanitizeComment(p.activeFunction)} [${sanitizeComment(p.category)}]`
      );
    }
  }

  // Optional Runtime Helpers (emitted strictly only when required by blocks in the graph)
  if (needsCentroidHelper) {
    lines.push('');
    lines.push('# === Centroid Multi-Object Tracker Runtime ===');
    lines.push('class _CentroidTracker:');
    lines.push('    def __init__(self, max_dist=32, max_disappeared=12):');
    lines.push('        self.next_id = 1');
    lines.push('        self.tracks = {}');
    lines.push('        self.max_dist = max_dist');
    lines.push('        self.max_disappeared = max_disappeared');
    lines.push('    def update(self, dets):');
    lines.push('        pts = []');
    lines.push('        for d in dets:');
    lines.push('            if isinstance(d, dict) and "cx" in d and "cy" in d:');
    lines.push('                _lbl = str(d.get("label") or d.get("class") or d.get("name") or d.get("payload") or "")');
    lines.push('                _sc = d.get("score") if d.get("score") is not None else d.get("confidence")');
    lines.push('                pts.append((d["cx"], d["cy"], d.get("rect", (d["cx"]-6, d["cy"]-6, 12, 12)), _lbl, _sc))');
    lines.push('            elif isinstance(d, (tuple, list)) and len(d) >= 4:');
    lines.push('                pts.append((int(d[0] + d[2] // 2), int(d[1] + d[3] // 2), tuple(d[:4]), "", None))');
    lines.push('        used_ids = set()');
    lines.push('        for (cx, cy, rect, _lbl, _sc) in pts:');
    lines.push('            best_id, best_d = None, self.max_dist');
    lines.push('            for tid, t in self.tracks.items():');
    lines.push('                if tid in used_ids: continue');
    lines.push('                dist = math.sqrt((cx - t["cx"]) ** 2 + (cy - t["cy"]) ** 2)');
    lines.push('                if dist <= best_d:');
    lines.push('                    best_d, best_id = dist, tid');
    lines.push('            if best_id is not None:');
    lines.push('                t = self.tracks[best_id]');
    lines.push('                t["prev_cx"], t["prev_cy"] = t["cx"], t["cy"]');
    lines.push('                t["vx"], t["vy"] = cx - t["cx"], cy - t["cy"]');
    lines.push('                t["cx"], t["cy"], t["rect"], t["lost"] = cx, cy, rect, 0');
    lines.push('                if _lbl: t["label"] = _lbl');
    lines.push('                if _sc is not None: t["score"] = _sc');
    lines.push('                used_ids.add(best_id)');
    lines.push('            else:');
    lines.push('                tid = self.next_id');
    lines.push('                self.next_id += 1');
    lines.push('                self.tracks[tid] = {"id": tid, "cx": cx, "cy": cy, "prev_cx": cx, "prev_cy": cy, "vx": 0, "vy": 0, "rect": rect, "lost": 0, "label": _lbl or ("ID:%d" % tid), "score": _sc}');
    lines.push('                used_ids.add(tid)');
    lines.push('        for tid in list(self.tracks.keys()):');
    lines.push('            if tid not in used_ids:');
    lines.push('                self.tracks[tid]["lost"] += 1');
    lines.push('                if self.tracks[tid]["lost"] > self.max_disappeared:');
    lines.push('                    del self.tracks[tid]');
    lines.push('        return list(self.tracks.values())');
  }

  if (needsLineCrossHelper) {
    lines.push('');
    lines.push('# === Line-Crossing Orientation Geometry Helper ===');
    lines.push('def _line_side(x1, y1, x2, y2, px, py):');
    lines.push('    return (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1)');
  }

  if (needsPolyHelper) {
    lines.push('');
    lines.push('# === Ray-Casting Point-in-Polygon Helper ===');
    lines.push('def _point_in_poly(px, py, poly):');
    lines.push('    inside = False');
    lines.push('    n = len(poly)');
    lines.push('    j = n - 1');
    lines.push('    for i in range(n):');
    lines.push('        xi, yi = poly[i]');
    lines.push('        xj, yj = poly[j]');
    lines.push('        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / ((yj - yi) or 1e-6) + xi):');
    lines.push('            inside = not inside');
    lines.push('        j = i');
    lines.push('    return inside');
  }

  if (needsPoseEdges) {
    lines.push('');
    lines.push('# === Pose Estimation Skeleton Topologies (Heatmap & MoveNet) ===');
    lines.push('_POSE_EDGES_MAP = {');
    lines.push('    "upper_body_7": ((0,1),(0,2),(1,2),(1,3),(3,5),(2,4),(4,6)),');
    lines.push('    "full_body_13": ((0,1),(0,2),(1,2),(1,3),(3,5),(2,4),(4,6),(1,7),(2,8),(7,8),(7,9),(9,11),(8,10),(10,12)),');
    lines.push('    "hand_5": ((0,1),(0,2),(0,3),(0,4)),');
    lines.push('    "coco_17": ((0,1),(0,2),(1,3),(2,4),(5,6),(5,7),(7,9),(6,8),(8,10),(5,11),(6,12),(11,12),(11,13),(13,15),(12,14),(14,16)),');
    lines.push('}');
    lines.push('_POSE_EDGES = _POSE_EDGES_MAP["coco_17"]');
  }

  if (needsPinHelper) {
    lines.push('');
    lines.push('# === STM32H743 Universal Pin Resolver (Board Alias + Pin.cpu Fallback) ===');
    lines.push('def _open_pin(name, mode=None, pull=None):');
    lines.push('    try:');
    lines.push('        _p = pyb.Pin(name)');
    lines.push('    except ValueError:');
    lines.push('        _cpu = name[1:] if len(name) >= 3 and name[0] == "P" else name');
    lines.push('        _p = pyb.Pin(getattr(pyb.Pin.cpu, _cpu))');
    lines.push('    if mode is not None:');
    lines.push('        if pull is not None:');
    lines.push('            _p.init(mode, pull)');
    lines.push('        else:');
    lines.push('            _p.init(mode)');
    lines.push('    return _p');
  }

  if (needsCanvasHelper) {
    lines.push('');
    lines.push('# === OpenMV v4.4.1 Safe Offscreen RGB565 Canvas Allocator ===');
    lines.push('def _alloc_rgb565_canvas(w, h):');
    lines.push('    try:');
    lines.push('        return sensor.alloc_extra_fb(w, h, sensor.RGB565)');
    lines.push('    except Exception:');
    lines.push('        return image.Image(w, h, sensor.RGB565)');
  }

  // 5. Emit 1:1 Hardware & Model Initialization Blocks per Node
  lines.push('');
  lines.push('# === Peripheral & Model Initialization ===');
  lines.push('clock = time.clock()');
  lines.push('frame_idx = 0');

  let sensorAlreadyInit = false;

  for (const node of orderedNodes) {
    const v = varNameById.get(node.id)!;
    const initChunk: string[] = [];

    switch (node.type) {
      case 'camera_input': {
        const sensorName = sanitizeComment(node.params.sensor ?? 'OV7670') || 'OV7670';
        const pixformat = safeEnumIdent(node.params.pixformat, 'RGB565', VALID_PIXFORMATS);
        const rawFs = safeEnumIdent(node.params.framesize, 'QQVGA');
        const mappedFs = FRAMESIZE_ALIASES[rawFs] ?? rawFs;
        const framesize = VALID_FRAMESIZES.has(mappedFs) ? mappedFs : 'QQVGA';
        const autoGain = pyBool(node.params.autoGain, true);
        const autoWhitebal = pyBool(node.params.autoWhitebal, true);
        const vflip = pyBool(node.params.vflip, false);
        const hmirror = pyBool(node.params.hmirror, false);
        const colorFix = String(node.params.colorFix ?? 'ov7670_isp_clean');
        const autoGainBool = autoGain === 'True';
        const autoWhitebalBool = autoWhitebal === 'True';
        const vflipBool = vflip === 'True';
        const hmirrorBool = hmirror === 'True';
        const hexByte = (n: number) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
        const mvfpVal = (vflipBool ? 0x10 : 0x00) | (hmirrorBool ? 0x20 : 0x00);
        const com8Val = 0xe1 | (autoGainBool ? 0x04 : 0x00) | (autoWhitebalBool ? 0x02 : 0x00);
        initChunk.push(`# @init ${sanitizeComment(node.id)} (${sanitizeComment(node.title)} — Sensor: ${sensorName})`);
        initChunk.push('sensor.reset()');
        initChunk.push(`sensor.set_pixformat(sensor.${pixformat})`);
        initChunk.push(`sensor.set_framesize(sensor.${framesize})`);
        initChunk.push('try:');
        initChunk.push('    if sensor.get_id() in (0x76, 0x73):');
        initChunk.push('        sensor.set_framebuffers(1)');
        initChunk.push('except Exception:');
        initChunk.push('    pass');
        if (colorFix === 'ov7670_colorbar') {
          initChunk.push('try:');
          initChunk.push('    if sensor.get_id() == 0x76:');
          initChunk.push('        for _r, _v in ((0x11, 0x00), (0x6B, 0x0A), (0x1E, ' + hexByte(mvfpVal) + '), (0x13, 0xE0), (0x3D, 0x00), (0x40, 0xD0), (0x42, 0x08)):');
          initChunk.push('            sensor.__write_reg(_r, _v)');
          initChunk.push('except Exception:');
          initChunk.push('    pass');
        } else if (colorFix !== 'none') {
          const tslbVal = colorFix === 'ov7670_byte_swap' ? 0x0c : 0x04;
          const com10Val = colorFix === 'ov7670_pclk_inv' ? 0x10 : 0x00;
          const com13Val =
            colorFix === 'ov7670_isp_clean' || colorFix === 'ov7670_uv_swap' || colorFix === 'ov7670_pclk_inv'
              ? 0xc1
              : 0xc0;
          const regPairs: Array<[number, number]> = [
            [0x09, 0x03], // COM2: 4x DVP output drive
            [0x11, 0x00], // CLKRC: /2 prescaler on v4.4.1 24MHz XCLK -> 12MHz (matches v4.3.3)
            [0x6b, 0x0a], // DBLV: PLL bypass (avoid 48MHz overclock when XCLK=24MHz)
            [0x14, 0x38], // COM9: 16x AGC ceiling (fixes v4.4.1 128x noise)
            [0x1e, mvfpVal], // MVFP: clear BLACK_SUN_EN (0x04) + apply vflip/hmirror
            [0x41, 0x38], // COM16: EDGE | DENOISE | AWB_GAIN
            [0x24, 0x78], // AEW: balanced upper AEC window
            [0x25, 0x38], // AEB: balanced lower AEC window
            [0x26, 0xc3], // VPT: AEC/AGC fast-mode step zone
            [0xb1, 0x0c], // ABLC1: black level calibration
            [0x76, 0xe1], // REG76: black/white pixel correction
            [0x3a, tslbVal], // TSLB: normal or RGB565 byte-swap
            [0x15, com10Val], // COM10: normal or PCLK polarity invert (vsync=1 preserved)
            [0x3d, com13Val], // COM13: Gamma ON + Auto-UV (+ UV_SWAP if selected)
          ];
          if (pixformat === 'RGB565') {
            regPairs.push([0x40, 0xd0], [0xc9, 0x40]); // COM15 full-range RGB565 + balanced SATCTR
            if (colorFix === 'ov7670_mtx_rb') {
              regPairs.push(
                [0x4f, 0x3d],
                [0x50, 0xa7],
                [0x51, 0xe4],
                [0x52, 0xb3],
                [0x53, 0xb3],
                [0x54, 0x00],
                [0x58, 0xb3]
              );
            } else {
              regPairs.push(
                [0x4f, 0xb3],
                [0x50, 0xb3],
                [0x51, 0x00],
                [0x52, 0x3d],
                [0x53, 0xa7],
                [0x54, 0xe4],
                [0x58, 0x9e]
              );
            }
          }
          regPairs.push([0x13, com8Val]); // COM8: real AGC/AWB toggle (v4.4.1 stubs set_auto_*)
          const pairTuples = regPairs.map(([r, regV]) => `(${hexByte(r)}, ${hexByte(regV)})`).join(', ');
          initChunk.push('try:');
          initChunk.push('    if sensor.get_id() == 0x76:');
          initChunk.push(`        for _r, _v in (${pairTuples}):`);
          initChunk.push('            sensor.__write_reg(_r, _v)');
          initChunk.push('except Exception:');
          initChunk.push('    pass');
        }
        initChunk.push('try:');
        initChunk.push(`    sensor.set_vflip(${vflip})`);
        initChunk.push(`    sensor.set_hmirror(${hmirror})`);
        initChunk.push('except Exception:');
        initChunk.push('    pass');
        initChunk.push('sensor.skip_frames(time=2000)');
        if (colorFix === 'ov7670_colorbar') {
          initChunk.push('try:');
          initChunk.push('    if sensor.get_id() == 0x76:');
          initChunk.push('        _regs = (0x01, 0x02, 0x12, 0x13, 0x15, 0x3A, 0x3D, 0x40, 0x41, 0x42, 0x4F, 0x50, 0x51, 0x52, 0x53, 0x54, 0x58, 0x6A, 0xB0)');
          initChunk.push('        print("[EVS-DIAG] REGS:", " ".join("%02X=%02X" % (_r, sensor.__read_reg(_r)) for _r in _regs))');
          initChunk.push('        _diag_img = sensor.snapshot()');
          initChunk.push('        _dw, _dh = _diag_img.width(), _diag_img.height()');
          initChunk.push('        _dmv = memoryview(_diag_img.bytearray())');
          initChunk.push('        _and0, _and1, _or0, _or1 = 0xFF, 0xFF, 0x00, 0x00');
          initChunk.push('        _bars = []');
          initChunk.push('        for _i in range(8):');
          initChunk.push('            _x = int((_i + 0.5) * _dw / 8)');
          initChunk.push('            _y = _dh // 2');
          initChunk.push('            _off = (_y * _dw + _x) * 2');
          initChunk.push('            _b0, _b1 = _dmv[_off], _dmv[_off + 1]');
          initChunk.push('            _and0 &= _b0; _and1 &= _b1; _or0 |= _b0; _or1 |= _b1');
          initChunk.push('            _bars.append("B%d:%02X%02X%s" % (_i, _b0, _b1, _diag_img.get_pixel(_x, _y)))');
          initChunk.push('        print("[EVS-DIAG] BARS:", " ".join(_bars))');
          initChunk.push('        print("[EVS-DIAG] STUCK_HI=0x%02X/0x%02X (both=0x%02X) STUCK_LO=0x%02X/0x%02X" % (_and0, _and1, _and0 & _and1, (~_or0) & 0xFF, (~_or1) & 0xFF))');
          initChunk.push('except Exception as _de:');
          initChunk.push('    print("[EVS-DIAG] err:", _de)');
        } else {
          initChunk.push('try:');
          initChunk.push(`    sensor.set_auto_gain(${autoGain})`);
          initChunk.push(`    sensor.set_auto_whitebal(${autoWhitebal})`);
          initChunk.push('except Exception:');
          initChunk.push('    pass');
        }
        initChunk.push(`print(${pyStr(`[EVS] Camera ${sensorName} ready — streaming frames`)})`);
        sensorAlreadyInit = true;
        break;
      }
      case 'frame_grabber': {
        if (!sensorAlreadyInit) {
          initChunk.push(`# @init ${node.id} (${node.title})`);
          initChunk.push('sensor.reset()');
          initChunk.push('sensor.set_pixformat(sensor.RGB565)');
          initChunk.push('sensor.set_framesize(sensor.QQVGA)');
          initChunk.push(`sensor.skip_frames(time=${pyNum(node.params.skipFramesMs, 2000)})`);
          initChunk.push('print("[EVS] Camera ready — frame grabber armed")');
          sensorAlreadyInit = true;
        }
        break;
      }
      case 'video_reader': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push('try:');
        initChunk.push(`    reader_${v} = image.ImageReader(${pyStr(node.params.path ?? '/sd/input.bin')})`);
        initChunk.push('except Exception as _e:');
        initChunk.push(`    reader_${v} = None`);
        initChunk.push(`    print("ImageReader open failed [${node.id}]:", _e)`);
        break;
      }
      case 'image_file_loader': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push('try:');
        initChunk.push(`    static_img_${v} = image.Image(${pyStr(node.params.path ?? '/sd/reference.pgm')}, copy_to_fb=${pyBool(node.params.copyToFb, true)})`);
        initChunk.push('except Exception as _e:');
        initChunk.push(`    static_img_${v} = None`);
        initChunk.push(`    print("Image file load failed [${node.id}]:", _e)`);
        break;
      }
      case 'tflite_inference':
      case 'object_detection':
      case 'classification':
      case 'pose_estimation':
      case 'semantic_segmentation': {
        initChunk.push(`# @init ${node.id} (${node.title} — OpenMV 4.4.1 tf)`);
        const modelPathStr = String(node.params.model ?? 'trained.tflite');
        initChunk.push('try:');
        initChunk.push(`    net_${v} = tf.load(${pyStr(modelPathStr)}, load_to_fb=True)`);
        initChunk.push('except Exception as _e:');
        initChunk.push(`    net_${v} = None`);
        initChunk.push(`    print("TFLite load skipped [${node.id}]:", ${pyStr(modelPathStr)}, _e)`);
        if (modelPathStr.startsWith('/sd/')) {
          initChunk.push(`    print("  Hint: MicroSD /sd/ may not be mounted; try Flash Root:", ${pyStr(modelPathStr.replace(/^\/sd\//, ''))})`);
        }
        if (node.type === 'classification' || node.type === 'tflite_inference') {
          const labelsPathStr = String(node.params.labels ?? 'labels.txt');
          initChunk.push('try:');
          initChunk.push(`    labels_${v} = [l.rstrip("\\n") for l in open(${pyStr(labelsPathStr)})]`);
          initChunk.push('except Exception as _le:');
          initChunk.push(`    labels_${v} = ["bg", "object"]`);
          initChunk.push(`    print("Labels load skipped [${node.id}]:", ${pyStr(labelsPathStr)}, _le)`);
        } else if (node.type === 'object_detection' || node.type === 'semantic_segmentation') {
          const fallbackDefault = node.type === 'semantic_segmentation' ? 'background,object' : 'bg,object';
          const rawLabels = String(node.params.labels ?? fallbackDefault).trim();
          if (rawLabels.endsWith('.txt')) {
            initChunk.push('try:');
            initChunk.push(`    labels_${v} = [l.rstrip("\\r\\n") for l in open(${pyStr(rawLabels)}) if l.strip()]`);
            initChunk.push('except Exception:');
            initChunk.push(`    labels_${v} = ["background", "object"]`);
          } else {
            const lbls = rawLabels
              .split(',')
              .map((s) => pyStr(s.trim()));
            initChunk.push(`labels_${v} = [${lbls.join(', ')}]`);
          }
        }
        break;
      }
      case 'person_detector': {
        const builtin = String(node.params.builtinModel ?? 'person_detection');
        initChunk.push(`# @init ${node.id} (${node.title} — OpenMV v4.4.1 tf.load_builtin_model returns (labels, net))`);
        initChunk.push('try:');
        initChunk.push(`    _bm_${v} = tf.load_builtin_model(${pyStr(builtin)})`);
        initChunk.push(`    labels_${v}, net_${v} = (_bm_${v}[0], _bm_${v}[1]) if isinstance(_bm_${v}[0], list) else (_bm_${v}[1], _bm_${v}[0])`);
        initChunk.push('except Exception as _e:');
        initChunk.push(`    net_${v}, labels_${v} = None, ["unlabeled", "person", "no_person"]`);
        initChunk.push(`    print("Builtin model unavailable [${node.id}]:", _e)`);
        break;
      }
      case 'face_detection': {
        const engine = String(node.params.engine ?? 'haar_frontalface');
        initChunk.push(`# @init ${node.id} (${node.title})`);
        if (engine === 'fomo_face_detection') {
          initChunk.push('try:');
          initChunk.push(`    _fbm_${v} = tf.load_builtin_model("fomo_face_detection")`);
          initChunk.push(`    _, face_net_${v} = (_fbm_${v}[0], _fbm_${v}[1]) if isinstance(_fbm_${v}[0], list) else (_fbm_${v}[1], _fbm_${v}[0])`);
          initChunk.push('except Exception as _e:');
          initChunk.push(`    face_net_${v} = None`);
          initChunk.push(`    print("FOMO face load error:", _e)`);
        } else {
          const cascadeName = engine === 'haar_eye' ? 'eye' : 'frontalface';
          initChunk.push(
            `cascade_${v} = image.HaarCascade(${pyStr(cascadeName)}, stages=${pyNum(node.params.stages, 25)})`
          );
        }
        break;
      }
      case 'face_recognition': {
        const subjects = String(node.params.subjects ?? 's1,s2,s3')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        initChunk.push(`# @init ${node.id} (${node.title} — OpenMV 4.4.1 LBP DB)`);
        initChunk.push(`lbp_db_${v} = []`);
        initChunk.push(`for _subj in [${subjects.map((s) => pyStr(s)).join(', ')}]:`);
        initChunk.push(`    for _i in range(1, ${Math.max(1, pyNum(node.params.samplesPerSubject, 5)) + 1}):`);
        initChunk.push('        try:');
        initChunk.push(`            _fimg = image.Image("%s/%s/%d.pgm" % (${pyStr(node.params.dbDir ?? '/sd/faces')}, _subj, _i))`);
        initChunk.push(`            lbp_db_${v}.append((_subj, _fimg.find_lbp((0, 0, _fimg.width(), _fimg.height()))))`);
        initChunk.push('        except Exception:');
        initChunk.push('            pass');
        break;
      }
      case 'object_tracker': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(
          `tracker_${v} = _CentroidTracker(max_dist=${pyNum(node.params.maxDistPx, 32)}, max_disappeared=${pyNum(node.params.maxDisappeared, 12)})`
        );
        break;
      }
      case 'counting_line': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`line_${v} = (${pyNum(node.params.x1, 10)}, ${pyNum(node.params.y1, 60)}, ${pyNum(node.params.x2, 150)}, ${pyNum(node.params.y2, 60)})`);
        initChunk.push(`cnt_in_${v}, cnt_out_${v} = 0, 0`);
        initChunk.push(`counted_ids_${v} = set()`);
        break;
      }
      case 'polygon_zone': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`poly_${v} = ${parsePolygonPoints(node.params.points)}`);
        break;
      }
      case 'blob_detector': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`thresholds_${v} = [${parseIntTuple(node.params.labThreshold, 6, [30, 100, 15, 127, 15, 127])}]`);
        break;
      }
      case 'optical_flow': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`prev_frame_${v} = None`);
        break;
      }
      case 'keypoint_tracker': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`ref_kpts_${v} = None`);
        break;
      }
      case 'template_matching': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push('try:');
        initChunk.push(`    tpl_${v} = image.Image(${pyStr(node.params.templatePath ?? '/sd/template.pgm')})`);
        initChunk.push('except Exception:');
        initChunk.push(`    tpl_${v} = None`);
        break;
      }
      case 'motion_diff': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`bg_img_${v} = None`);
        break;
      }
      case 'lcd_display': {
        const w = pyNum(node.params.width, 160);
        const h = pyNum(node.params.height, 80);
        const rot = ((Math.round(pyNum(node.params.rotation, 1)) % 4) + 4) % 4;
        const bgr = pyBool(node.params.bgr, true);
        // On WeAct STM32H743VIT6, PE10 ST7735 backlight is Active-LOW (0 = ON, 1 = OFF)
        const blPinVal = node.params.backlight === false ? 1 : 0;
        const rotHintExpr =
          rot === 3
            ? '(image.HMIRROR | image.VFLIP)'
            : rot === 0
              ? 'image.TRANSPOSE'
              : rot === 2
                ? '(image.TRANSPOSE | image.HMIRROR | image.VFLIP)'
                : '0';
        initChunk.push(`# @init ${sanitizeComment(node.id)} (${sanitizeComment(node.title)} — 0.96" ST7735 ${w}x${h} rot=${rot} ${sanitizeComment(node.params.spiBus ?? 'SPI4')})`);
        initChunk.push(`lcd_hint_${v} = ${rotHintExpr}`);
        initChunk.push(`lcd_${v} = None`);
        initChunk.push(`try:`);
        initChunk.push(`    import lcd as _lcd_${v}`);
        initChunk.push(`    try:`);
        initChunk.push(`        _lcd_${v}.init(type=2, bgr=${bgr})`);
        initChunk.push(`    except Exception:`);
        initChunk.push(`        try:`);
        initChunk.push(`            _lcd_${v}.init(type=2)`);
        initChunk.push(`        except Exception:`);
        initChunk.push(`            _lcd_${v}.init()`);
        initChunk.push(`    lcd_${v} = _lcd_${v}`);
        initChunk.push(`except Exception:`);
        initChunk.push(`    try:`);
        initChunk.push(`        import display as _disp_${v}`);
        initChunk.push(`        lcd_${v} = _disp_${v}.SPIDisplay(width=${w}, height=${h}, bgr=${bgr})`);
        initChunk.push(`    except Exception as _lcd_err:`);
        initChunk.push(`        print("ST7735 LCD init skipped:", _lcd_err)`);
        initChunk.push(`lcd_bl_${v} = _open_pin("PE10", pyb.Pin.OUT_PP)`);
        initChunk.push(`lcd_bl_${v}.value(${blPinVal})`);
        initChunk.push(`lcd_canvas_${v} = None`);
        break;
      }
      case 'osd_annotator': {
        initChunk.push(`# @init ${node.id} (${node.title} — offscreen fallback canvas)`);
        initChunk.push(`osd_canvas_${v} = None`);
        break;
      }
      case 'custom_drawing': {
        initChunk.push(`# @init ${node.id} (${node.title} — custom drawing fallback canvas)`);
        initChunk.push(`draw_canvas_${v} = None`);
        break;
      }
      case 'mjpeg_recorder': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`mjpeg_${v} = None`);
        initChunk.push(`mjpeg_frames_${v} = 0`);
        break;
      }
      case 'sd_card_mount': {
        const mountPt = String(node.params.mountPoint ?? '/sd').replace(/\/+$/, '') || '/sd';
        const rawCsv = String(node.params.logCsv ?? `${mountPt}/telemetry.csv`);
        const resolvedCsv = rawCsv.startsWith('/') ? rawCsv : `${mountPt}/${rawCsv}`;
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`sd_mount_${v} = ${pyStr(mountPt)}`);
        initChunk.push(`sd_csv_${v} = ${pyStr(resolvedCsv)}`);
        initChunk.push(`try:`);
        initChunk.push(`    os.stat(sd_mount_${v})`);
        initChunk.push(`except Exception:`);
        initChunk.push(`    print("SD mount check pending:", sd_mount_${v})`);
        break;
      }
      case 'uart_serial': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(
          `uart_${v} = pyb.UART(${pyNum(node.params.bus, 3)}, ${pyNum(node.params.baudRate, 115200)}, timeout_char=${pyNum(node.params.timeoutMs, 20)})`
        );
        break;
      }
      case 'i2c_sensor': {
        initChunk.push(`# @init ${sanitizeComment(node.id)} (${sanitizeComment(node.title)})`);
        initChunk.push(
          `i2c_${v} = machine.I2C(${pyNum(node.params.bus, 1)}, freq=${Math.max(1000, pyNum(node.params.freqHz, 400000))})`
        );
        initChunk.push(`i2c_addr_${v} = int(${pyStr(safeIntLiteralStr(node.params.address, '0x3C'))}, 0)`);
        break;
      }
      case 'spi_device': {
        initChunk.push(`# @init ${sanitizeComment(node.id)} (${sanitizeComment(node.title)})`);
        initChunk.push(
          `spi_${v} = machine.SPI(${pyNum(node.params.bus, 2)}, baudrate=${Math.max(1000, pyNum(node.params.baudRate, 12000000))})`
        );
        break;
      }
      case 'can_bus': {
        const bus = pyNum(node.params.bus, 1);
        const baud = Math.max(10000, pyNum(node.params.baudRate, 500000));
        initChunk.push(`# @init ${sanitizeComment(node.id)} (${sanitizeComment(node.title)} @ ${baud} bps)`);
        initChunk.push(`try:`);
        initChunk.push(`    can_${v} = pyb.CAN(${bus}, pyb.CAN.NORMAL, baudrate=${baud})`);
        initChunk.push(`except TypeError:`);
        initChunk.push(`    can_${v} = pyb.CAN(${bus}, pyb.CAN.NORMAL, prescaler=max(1, int(48000000 // (${baud} * 16))))`);
        initChunk.push(`can_id_${v} = int(${pyStr(safeIntLiteralStr(node.params.canId, '0x123'))}, 0)`);
        break;
      }
      case 'onboard_led': {
        const pin = safePin(node.params.pin, 'PE3');
        const activeHigh = node.params.activeHigh !== false;
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`led_${v} = _open_pin("${pin}", pyb.Pin.OUT_PP)`);
        initChunk.push(`led_${v}.value(${activeHigh ? '0' : '1'})`);
        break;
      }
      case 'push_button': {
        const pin = safePin(node.params.pin, 'PC13');
        // WeAct Studio STM32H743VIT6 Key K1 (PC13) is Active-HIGH to +3.3V -> PULL_DOWN default
        const pull = String(node.params.pullMode ?? 'PULL_DOWN').replace(/[^A-Z0-9_]/g, '') || 'PULL_DOWN';
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`btn_${v} = _open_pin("${pin}", pyb.Pin.IN, pyb.Pin.${pull})`);
        initChunk.push(`btn_raw_${v}, btn_stable_${v}, btn_latched_${v} = False, False, False`);
        initChunk.push(`btn_t_${v} = time.ticks_ms()`);
        break;
      }
      case 'pwm_buzzer': {
        const pin = safePin(node.params.pin, 'PB13');
        const tim = pyNum(node.params.timer, 1);
        const freq = Math.max(1, Math.round(pyNum(node.params.freqHz, 2400)));
        const pinFn = pinMap.get(pin)?.activeFunction ?? '';
        const fnChMatch = /TIM\d+_CH(\d+)/i.exec(pinFn);
        const ch =
          node.params.channel !== undefined
            ? Math.max(1, Math.min(4, Math.round(pyNum(node.params.channel, 1))))
            : fnChMatch
              ? Number(fnChMatch[1])
              : 1;
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`pwm_tim_${v} = pyb.Timer(${tim}, freq=${freq})`);
        initChunk.push(`pwm_ch_${v} = pwm_tim_${v}.channel(${ch}, pyb.Timer.PWM, pin=_open_pin("${pin}"))`);
        initChunk.push(`pwm_ch_${v}.pulse_width_percent(0)`);
        break;
      }
      case 'servo_controller': {
        const pin = safePin(node.params.pin, 'PB0');
        const tim = pyNum(node.params.timer, 3);
        const ch = pyNum(node.params.channel, 3);
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`servo_tim_${v} = pyb.Timer(${tim}, freq=50)`);
        initChunk.push(`servo_ch_${v} = servo_tim_${v}.channel(${ch}, pyb.Timer.PWM, pin=_open_pin("${pin}"))`);
        initChunk.push(`servo_ch_${v}.pulse_width_percent(7.5)`);
        break;
      }
      case 'gpio_pin': {
        const pin = safePin(node.params.pin, 'PD10');
        const mode = String(node.params.mode ?? 'OUT_PP').replace(/[^A-Z0-9_]/g, '') || 'OUT_PP';
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`gpio_${v} = _open_pin("${pin}", pyb.Pin.${mode})`);
        break;
      }
      case 'adc_input': {
        const pin = safePin(node.params.pin, 'PA0');
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`adc_${v} = pyb.ADC(_open_pin("${pin}"))`);
        break;
      }
      case 'dac_output': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`dac_${v} = pyb.DAC(${pyNum(node.params.channel, 2)}, bits=${pyNum(node.params.bits, 12)})`);
        break;
      }
      case 'pid_controller': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`pid_i_${v}, pid_prev_${v}, pid_t_${v} = 0.0, 0.0, time.ticks_ms()`);
        break;
      }
      case 'timer_trigger': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`last_tick_${v} = time.ticks_ms()`);
        break;
      }
      case 'threshold_comparator': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`cmp_state_${v} = False`);
        break;
      }
      case 'signal_latch': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`latch_until_${v} = 0`);
        break;
      }
      default:
        break;
    }

    if (initChunk.length > 0) {
      lines.push('');
      const safeInitChunk = initChunk.map((ln) => (ln.startsWith('#') ? `# ${sanitizeComment(ln.slice(1))}` : ln));
      const range = pushLines(safeInitChunk);
      nodeLineRanges[node.id] = {
        start: range.start,
        end: range.end,
        initStart: range.start,
        initEnd: range.end,
      };
    }
  }

  // 6. Emit 1:1 Main Real-Time Pipeline Loop (all 56 block types in topological order)
  lines.push('');
  lines.push('# === Main Real-Time Execution Pipeline (1:1 OpenMV 4.4.1 Flow Graph) ===');
  lines.push('print("[EVS] Pipeline started on STM32H743")');
  lines.push('while True:');
  lines.push('    clock.tick()');
  lines.push('    frame_idx += 1');

  for (let _execIdx = 0; _execIdx < orderedNodes.length; _execIdx++) {
    const node = orderedNodes[_execIdx];
    currentExecIndex = _execIdx;
    const v = varNameById.get(node.id)!;
    const body: string[] = [`    # @node ${sanitizeComment(node.id)} [${sanitizeComment(node.type)}] — ${sanitizeComment(node.title)}`];

    switch (node.type) {
      // --- SOURCES ---
      case 'camera_input': {
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = sensor.snapshot()`);
        break;
      }
      case 'video_reader': {
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = reader_${v}.next_frame(copy_to_fb=True, loop=${pyBool(node.params.loop, true)}) if reader_${v} is not None else None`);
        break;
      }
      case 'frame_grabber': {
        const trig = resolveInput(node.id, 'trigger', 'True');
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = sensor.snapshot() if bool(${trig}) else None`);
        break;
      }
      case 'image_file_loader': {
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = static_img_${v}.copy() if static_img_${v} is not None else None`);
        break;
      }

      // --- AI & DEEP LEARNING (OpenMV 4.4.1 tf + Haar/LBP) ---
      case 'tflite_inference': {
        const detOut = outVar(node.id, 'detections');
        const annOut = outVar(node.id, 'annotated');
        const minConf = pyNum(node.params.minConfidence, 0.7);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${detOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(`        if net_${v} is not None:`);
        body.push(`            for _obj in net_${v}.classify(${imgExpr}, min_scale=1.0, scale_mul=0.8, x_overlap=0.5, y_overlap=0.5):`);
        body.push(`                _scores = list(zip(labels_${v}, _obj.output()))`);
        body.push(`                _best = max(_scores, key=lambda s: s[1])`);
        body.push(`                if _best[1] >= ${minConf}:`);
        if (canDrawExpr === null) {
          body.push(`                    ${imgExpr}.draw_rectangle(_obj.rect(), color=(0, 255, 0))`);
          body.push(`                    ${imgExpr}.draw_string(_obj.x(), max(0, _obj.y() - 10), "%s %.2f" % _best, color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`                    if ${canDrawExpr}:`);
          body.push(`                        ${imgExpr}.draw_rectangle(_obj.rect(), color=(0, 255, 0))`);
          body.push(`                        ${imgExpr}.draw_string(_obj.x(), max(0, _obj.y() - 10), "%s %.2f" % _best, color=(0, 255, 0))`);
        }
        body.push(`                    ${detOut}.append({"label": _best[0], "score": _best[1], "cx": _obj.x() + _obj.w() // 2, "cy": _obj.y() + _obj.h() // 2, "rect": _obj.rect()})`);
        body.push(`        else:`);
        body.push(`            for _b in ${imgExpr}.find_blobs([(30, 100, 15, 127, 15, 127)], pixels_threshold=100, area_threshold=100, merge=True):`);
        if (canDrawExpr === null) {
          body.push(`                ${imgExpr}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
          body.push(`                ${imgExpr}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`                if ${canDrawExpr}:`);
          body.push(`                    ${imgExpr}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
          body.push(`                    ${imgExpr}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        }
        body.push(`                ${detOut}.append({"cx": _b.cx(), "cy": _b.cy(), "area": _b.area(), "rect": _b.rect()})`);
        break;
      }
      case 'object_detection': {
        const detOut = outVar(node.id, 'detections');
        const clsOut = outVar(node.id, 'class_out');
        const scoreOut = outVar(node.id, 'confidence');
        const annOut = outVar(node.id, 'annotated');
        const thresh = pyNum(node.params.threshold, 0.6);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${detOut} = []`);
        body.push(`    ${clsOut}, ${scoreOut} = "", 0.0`);
        body.push(`    if ${imgExpr} is not None and net_${v} is not None:`);
        body.push(`        for _ci, _dl in enumerate(net_${v}.detect(${imgExpr}, thresholds=[(math.ceil(${thresh} * 255), 255)])):`);
        body.push(`            if _ci == 0 or len(_dl) == 0: continue`);
        body.push(`            _lbl = labels_${v}[_ci] if _ci < len(labels_${v}) else ("cls_%d" % _ci)`);
        body.push(`            for _d in _dl:`);
        body.push(`                _x, _y, _w, _h = _d.rect()`);
        body.push(`                _cx, _cy = _x + _w // 2, _y + _h // 2`);
        body.push(`                _sc = 0.0`);
        body.push(`                try:`);
        body.push(`                    _raw_sc = _d.output() if hasattr(_d, "output") else (_d.score() if hasattr(_d, "score") else None)`);
        body.push(`                    if isinstance(_raw_sc, (list, tuple)) and len(_raw_sc) > 0:`);
        body.push(`                        _sc = float(_raw_sc[0])`);
        body.push(`                    elif isinstance(_raw_sc, (int, float)):`);
        body.push(`                        _sc = float(_raw_sc)`);
        body.push(`                except Exception:`);
        body.push(`                    _sc = 0.0`);
        body.push(`                if not ${clsOut} or _sc > ${scoreOut}:`);
        body.push(`                    ${clsOut}, ${scoreOut} = _lbl, _sc`);
        if (canDrawExpr === null) {
          body.push(`                _dt = ("%s %.0f%%" % (_lbl, _sc * 100.0)) if _sc > 0 else _lbl`);
          body.push(`                ${imgExpr}.draw_rectangle(_x, _y, _w, _h, color=(0, 255, 0), thickness=1)`);
          body.push(`                ${imgExpr}.draw_string(_x, max(0, _y - 8), _dt, color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`                if ${canDrawExpr}:`);
          body.push(`                    _dt = ("%s %.0f%%" % (_lbl, _sc * 100.0)) if _sc > 0 else _lbl`);
          body.push(`                    ${imgExpr}.draw_rectangle(_x, _y, _w, _h, color=(0, 255, 0), thickness=1)`);
          body.push(`                    ${imgExpr}.draw_string(_x, max(0, _y - 8), _dt, color=(0, 255, 0))`);
        }
        body.push(`                ${detOut}.append({"label": _lbl, "score": _sc, "cx": _cx, "cy": _cy, "rect": (_x, _y, _w, _h)})`);
        break;
      }
      case 'classification': {
        const clsOut = outVar(node.id, 'class_out');
        const scoreOut = outVar(node.id, 'confidence');
        const annOut = outVar(node.id, 'annotated');
        const minScore = pyNum(node.params.minScore, 0.5);
        const rawScaleMul = pyNum(node.params.scaleMul, 0.8);
        const useMultiScale = rawScaleMul > 0 && rawScaleMul < 1.0;
        const minScaleExpr = useMultiScale ? '0.5' : '1.0';
        const scaleMulExpr = useMultiScale ? String(rawScaleMul) : String(Math.max(0.1, Math.min(0.99, rawScaleMul || 0.8)));
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${clsOut}, ${scoreOut} = "unknown", 0.0`);
        body.push(`    if ${imgExpr} is not None and net_${v} is not None:`);
        body.push(`        for _obj in net_${v}.classify(${imgExpr}, min_scale=${minScaleExpr}, scale_mul=${scaleMulExpr}, x_overlap=0.5, y_overlap=0.5):`);
        body.push(`            _preds = list(zip(labels_${v}, _obj.output()))`);
        body.push(`            _top = max(_preds, key=lambda p: p[1])`);
        body.push(`            if _top[1] >= ${minScore}:`);
        body.push(`                ${clsOut}, ${scoreOut} = _top[0], float(_top[1])`);
        if (canDrawExpr === null) {
          body.push(`                ${imgExpr}.draw_string(2, 2, "%s (%.0f%%)" % (${clsOut}, ${scoreOut} * 100), color=(255, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`                if ${canDrawExpr}:`);
          body.push(`                    ${imgExpr}.draw_string(2, 2, "%s (%.0f%%)" % (${clsOut}, ${scoreOut} * 100), color=(255, 255, 0))`);
        }
        break;
      }
      case 'face_detection': {
        const facesOut = outVar(node.id, 'faces');
        const annOut = outVar(node.id, 'annotated');
        const engine = String(node.params.engine ?? 'haar_frontalface');
        const thresh = pyNum(node.params.threshold, 0.75);
        const scale = pyNum(node.params.scaleFactor, 1.25);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${facesOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        if (engine === 'fomo_face_detection') {
          body.push(`        if face_net_${v} is not None:`);
          body.push(`            for _ci, _dl in enumerate(face_net_${v}.detect(${imgExpr}, thresholds=[(math.ceil(${thresh} * 255), 255)])):`);
          body.push(`                if _ci == 0: continue`);
          body.push(`                for _d in _dl:`);
          body.push(`                    _r = _d.rect()`);
          if (canDrawExpr === null) {
            body.push(`                    ${imgExpr}.draw_rectangle(_r, color=(0, 255, 255))`);
          } else if (canDrawExpr !== 'False') {
            body.push(`                    if ${canDrawExpr}:`);
            body.push(`                        ${imgExpr}.draw_rectangle(_r, color=(0, 255, 255))`);
          }
          body.push(`                    ${facesOut}.append({"label": "face", "score": 1.0, "cx": _r[0] + _r[2] // 2, "cy": _r[1] + _r[3] // 2, "rect": _r})`);
        } else {
          if (canDrawExpr === null) {
            body.push(`        if ${imgExpr}.bpp() != 1:`);
            body.push(`            ${imgExpr}.to_grayscale()`);
            body.push(`        for _r in ${imgExpr}.find_features(cascade_${v}, threshold=${thresh}, scale_factor=${scale}):`);
            body.push(`            ${imgExpr}.draw_rectangle(_r, color=255)`);
            body.push(`            ${facesOut}.append({"label": "face", "score": 1.0, "cx": _r[0] + _r[2] // 2, "cy": _r[1] + _r[3] // 2, "rect": _r})`);
          } else {
            body.push(`        _haar_img_${v} = ${imgExpr}`);
            body.push(`        if ${imgExpr}.bpp() != 1:`);
            body.push(`            _haar_img_${v} = ${imgExpr}.to_grayscale(copy=True)`);
            body.push(`        for _r in _haar_img_${v}.find_features(cascade_${v}, threshold=${thresh}, scale_factor=${scale}):`);
            if (canDrawExpr !== 'False') {
              body.push(`            if ${canDrawExpr}:`);
              body.push(`                ${imgExpr}.draw_rectangle(_r, color=255)`);
            }
            body.push(`            ${facesOut}.append({"label": "face", "score": 1.0, "cx": _r[0] + _r[2] // 2, "cy": _r[1] + _r[3] // 2, "rect": _r})`);
          }
        }
        break;
      }
      case 'face_recognition': {
        const facesIn = resolveInput(node.id, 'faces', '[]');
        const idOut = outVar(node.id, 'identity');
        const distOut = outVar(node.id, 'distance');
        const annOut = outVar(node.id, 'annotated');
        const maxDist = pyNum(node.params.maxDistance, 5000);
        pushMutatingImageRef(node.id, 'image', annOut, body);
        body.push(`    ${idOut}, ${distOut} = "unknown", 999999`);
        body.push(`    if ${annOut} is not None and len(lbp_db_${v}) > 0:`);
        body.push(`        if ${annOut}.bpp() != 1:`);
        body.push(`            ${annOut}.to_grayscale()`);
        body.push(`        _rois_${v} = [f["rect"] for f in ${facesIn} if isinstance(f, dict) and "rect" in f] or [(0, 0, ${annOut}.width(), ${annOut}.height())]`);
        body.push(`        for _r in _rois_${v}:`);
        body.push(`            _d0 = ${annOut}.find_lbp(_r)`);
        body.push(`            _best_name, _best_dist = "unknown", ${maxDist}`);
        body.push(`            for (_subj, _d1) in lbp_db_${v}:`);
        body.push(`                _dist = image.match_descriptor(_d0, _d1)`);
        body.push(`                if _dist < _best_dist:`);
        body.push(`                    _best_dist, _best_name = _dist, _subj`);
        body.push(`            ${idOut}, ${distOut} = _best_name, _best_dist`);
        body.push(`            ${annOut}.draw_rectangle(_r, color=255 if _best_name != "unknown" else 128)`);
        body.push(`            ${annOut}.draw_string(_r[0], max(0, _r[1] - 10), "%s (%d)" % (_best_name, _best_dist), color=255)`);
        break;
      }
      case 'pose_estimation': {
        const kpOut = outVar(node.id, 'keypoints');
        const annOut = outVar(node.id, 'annotated');
        const minScore = pyNum(node.params.minScore, 0.35);
        const outputFormat = String(node.params.outputFormat ?? 'movenet_17');
        const skeletonPreset = String(node.params.skeletonPreset ?? 'coco_17');
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${kpOut} = []`);
        body.push(`    if ${imgExpr} is not None and net_${v} is not None:`);
        body.push(`        _w_${v}, _h_${v} = ${imgExpr}.width(), ${imgExpr}.height()`);
        if (outputFormat === 'heatmap') {
          body.push(`        _hm_list = net_${v}.segment(${imgExpr})`);
          body.push(`        for _hm in _hm_list:`);
          body.push(`            _mw, _mh = _hm.width(), _hm.height()`);
          body.push(`            _best_v, _bx, _by = 0, 0, 0`);
          body.push(`            for _gy in range(_mh):`);
          body.push(`                for _gx in range(_mw):`);
          body.push(`                    _pv = _hm.get_pixel(_gx, _gy)`);
          body.push(`                    if _pv > _best_v:`);
          body.push(`                        _best_v, _bx, _by = _pv, _gx, _gy`);
          body.push(`            _kx = int((_bx * _w_${v}) // max(1, _mw - 1))`);
          body.push(`            _ky = int((_by * _h_${v}) // max(1, _mh - 1))`);
          body.push(`            ${kpOut}.append((_kx, _ky, _best_v / 255.0))`);
          if (node.params.drawSkeleton !== false && canDrawExpr !== 'False') {
            const guardPrefix = canDrawExpr ? `        if ${canDrawExpr}:\n` : '';
            const pad = canDrawExpr ? '            ' : '        ';
            if (guardPrefix) body.push(`        if ${canDrawExpr}:`);
            body.push(`${pad}_edges_${v} = _POSE_EDGES_MAP.get(${pyStr(skeletonPreset)}, _POSE_EDGES)`);
            body.push(`${pad}for (_a, _b) in _edges_${v}:`);
            body.push(`${pad}    if _a < len(${kpOut}) and _b < len(${kpOut}) and ${kpOut}[_a][2] >= ${minScore} and ${kpOut}[_b][2] >= ${minScore}:`);
            body.push(`${pad}        ${imgExpr}.draw_line(${kpOut}[_a][0], ${kpOut}[_a][1], ${kpOut}[_b][0], ${kpOut}[_b][1], color=(0, 255, 180))`);
            body.push(`${pad}for (_kx, _ky, _ks) in ${kpOut}:`);
            body.push(`${pad}    if _ks >= ${minScore}:`);
            body.push(`${pad}        ${imgExpr}.draw_circle(_kx, _ky, 2, color=(255, 220, 0), fill=True)`);
          }
        } else {
          body.push(`        for _obj in net_${v}.classify(${imgExpr}, min_scale=1.0, scale_mul=0.8, x_overlap=0.5, y_overlap=0.5):`);
          body.push(`            _raw = _obj.output()`);
          body.push(`            if len(_raw) >= 51:`);
          body.push(`                for _k in range(17):`);
          body.push(`                    _py, _px, _sc = _raw[_k * 3], _raw[_k * 3 + 1], _raw[_k * 3 + 2]`);
          body.push(`                    ${kpOut}.append((int(_px * _w_${v}), int(_py * _h_${v}), float(_sc)))`);
          if (node.params.drawSkeleton !== false && canDrawExpr !== 'False') {
            const pad = canDrawExpr ? '                    ' : '                ';
            if (canDrawExpr) body.push(`                if ${canDrawExpr}:`);
            body.push(`${pad}_edges_${v} = _POSE_EDGES_MAP.get(${pyStr(skeletonPreset)}, _POSE_EDGES)`);
            body.push(`${pad}for (_a, _b) in _edges_${v}:`);
            body.push(`${pad}    if _a < len(${kpOut}) and _b < len(${kpOut}) and ${kpOut}[_a][2] >= ${minScore} and ${kpOut}[_b][2] >= ${minScore}:`);
            body.push(`${pad}        ${imgExpr}.draw_line(${kpOut}[_a][0], ${kpOut}[_a][1], ${kpOut}[_b][0], ${kpOut}[_b][1], color=(0, 255, 180))`);
            body.push(`${pad}for (_kx, _ky, _ks) in ${kpOut}:`);
            body.push(`${pad}    if _ks >= ${minScore}:`);
            body.push(`${pad}        ${imgExpr}.draw_circle(_kx, _ky, 2, color=(255, 220, 0), fill=True)`);
          }
        }
        break;
      }
      case 'semantic_segmentation': {
        const maskOut = outVar(node.id, 'mask');
        const regOut = outVar(node.id, 'regions');
        const clsOut = outVar(node.id, 'class_out');
        const scoreOut = outVar(node.id, 'confidence');
        const annOut = outVar(node.id, 'annotated');
        const clsIdx = Math.max(0, Math.round(pyNum(node.params.classIndex, 1)));
        const thresh = Math.max(0, Math.min(255, Math.round(pyNum(node.params.threshold, 128))));
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${maskOut} = None`);
        body.push(`    ${regOut} = []`);
        body.push(`    ${clsOut}, ${scoreOut} = "", 0.0`);
        body.push(`    if ${imgExpr} is not None and net_${v} is not None:`);
        body.push(`        _seg_list = net_${v}.segment(${imgExpr})`);
        body.push(`        if len(_seg_list) > ${clsIdx}:`);
        body.push(`            ${maskOut} = _seg_list[${clsIdx}]`);
        body.push(`            _seg_lbl = labels_${v}[${clsIdx}] if ${clsIdx} < len(labels_${v}) else ("cls_%d" % ${clsIdx})`);
        body.push(`            _msx = ${imgExpr}.width() / max(1, ${maskOut}.width())`);
        body.push(`            _msy = ${imgExpr}.height() / max(1, ${maskOut}.height())`);
        body.push(`            for _b in ${maskOut}.find_blobs([(${thresh}, 255)], pixels_threshold=60, merge=True):`);
        body.push(`                try:`);
        body.push(`                    _sc = float(${maskOut}.get_statistics(roi=_b.rect()).max()) / 255.0`);
        body.push(`                except Exception:`);
        body.push(`                    _sc = min(1.0, float(_b.density()))`);
        body.push(`                _rx, _ry, _rw, _rh = _b.rect()`);
        body.push(`                _sr = (int(_rx * _msx), int(_ry * _msy), max(1, int(_rw * _msx)), max(1, int(_rh * _msy)))`);
        body.push(`                _scx, _scy = _sr[0] + _sr[2] // 2, _sr[1] + _sr[3] // 2`);
        body.push(`                if not ${clsOut} or _sc > ${scoreOut}:`);
        body.push(`                    ${clsOut}, ${scoreOut} = _seg_lbl, _sc`);
        if (canDrawExpr === null) {
          body.push(`                ${imgExpr}.draw_rectangle(_sr[0], _sr[1], _sr[2], _sr[3], color=(0, 220, 255), thickness=1)`);
          body.push(`                ${imgExpr}.draw_string(_sr[0], max(0, _sr[1] - 8), "%s %.0f%%" % (_seg_lbl, _sc * 100.0), color=(0, 220, 255))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`                if ${canDrawExpr}:`);
          body.push(`                    ${imgExpr}.draw_rectangle(_sr[0], _sr[1], _sr[2], _sr[3], color=(0, 220, 255), thickness=1)`);
          body.push(`                    ${imgExpr}.draw_string(_sr[0], max(0, _sr[1] - 8), "%s %.0f%%" % (_seg_lbl, _sc * 100.0), color=(0, 220, 255))`);
        }
        body.push(`                ${regOut}.append({"label": _seg_lbl, "score": _sc, "cx": _scx, "cy": _scy, "area": int(_b.area() * _msx * _msy), "rect": _sr})`);
        break;
      }
      case 'person_detector': {
        const detOut = outVar(node.id, 'detected');
        const scoreOut = outVar(node.id, 'score');
        const annOut = outVar(node.id, 'annotated');
        const minConf = pyNum(node.params.minConfidence, 0.65);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${detOut}, ${scoreOut} = False, 0.0`);
        body.push(`    if ${imgExpr} is not None and net_${v} is not None:`);
        body.push(`        for _obj in net_${v}.classify(${imgExpr}, min_scale=1.0, scale_mul=0.8, x_overlap=0.5, y_overlap=0.5):`);
        body.push(`            _probs = dict(zip(labels_${v}, _obj.output()))`);
        body.push(`            ${scoreOut} = float(_probs.get("person", 0.0))`);
        body.push(`            ${detOut} = (${scoreOut} >= ${minConf})`);
        if (canDrawExpr === null) {
          body.push(`            if ${detOut}:`);
          body.push(`                ${imgExpr}.draw_string(2, 2, "PERSON %.0f%%" % (${scoreOut} * 100), color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${detOut} and ${canDrawExpr}:`);
          body.push(`                ${imgExpr}.draw_string(2, 2, "PERSON %.0f%%" % (${scoreOut} * 100), color=(0, 255, 0))`);
        }
        break;
      }

      // --- TRACKING & ANALYTICS ---
      case 'object_tracker': {
        const detsIn = resolveInput(node.id, 'detections', '[]');
        const tracksOut = outVar(node.id, 'tracks');
        const cntOut = outVar(node.id, 'count');
        const annOut = outVar(node.id, 'annotated');
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${tracksOut} = tracker_${v}.update(${detsIn})`);
        body.push(`    ${cntOut} = len(${tracksOut})`);
        if (node.params.drawTrails !== false && canDrawExpr !== 'False') {
          const drawCond = canDrawExpr ? `${imgExpr} is not None and ${canDrawExpr}` : `${imgExpr} is not None`;
          body.push(`    if ${drawCond}:`);
          body.push(`        for _t in ${tracksOut}:`);
          body.push(`            ${imgExpr}.draw_rectangle(_t["rect"], color=(0, 220, 255))`);
          body.push(`            ${imgExpr}.draw_line(_t["prev_cx"], _t["prev_cy"], _t["cx"], _t["cy"], color=(255, 220, 0))`);
          body.push(`            ${imgExpr}.draw_string(_t["cx"] + 3, _t["cy"] - 6, "ID:%d" % _t["id"], color=(255, 255, 0))`);
        }
        break;
      }
      case 'counting_line': {
        const tracksIn = resolveInput(node.id, 'tracks', '[]');
        const totOut = outVar(node.id, 'total');
        const crossedOut = outVar(node.id, 'crossed');
        const statsOut = outVar(node.id, 'stats');
        const annOut = outVar(node.id, 'annotated');
        const dir = String(node.params.direction ?? 'BOTH');
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${crossedOut} = False`);
        body.push(`    _x1, _y1, _x2, _y2 = line_${v}`);
        body.push(`    for _t in ${tracksIn}:`);
        body.push(`        if not isinstance(_t, dict) or "prev_cx" not in _t: continue`);
        body.push(`        _tid = _t.get("id", 0)`);
        body.push(`        if _tid in counted_ids_${v}: continue`);
        body.push(`        _s0 = _line_side(_x1, _y1, _x2, _y2, _t["prev_cx"], _t["prev_cy"])`);
        body.push(`        _s1 = _line_side(_x1, _y1, _x2, _y2, _t["cx"], _t["cy"])`);
        body.push(`        if (_s0 < 0 and _s1 >= 0) and ${pyStr(dir)} in ("BOTH", "A_TO_B"):`);
        body.push(`            cnt_in_${v} += 1`);
        body.push(`            counted_ids_${v}.add(_tid)`);
        body.push(`            ${crossedOut} = True`);
        body.push(`        elif (_s0 > 0 and _s1 <= 0) and ${pyStr(dir)} in ("BOTH", "B_TO_A"):`);
        body.push(`            cnt_out_${v} += 1`);
        body.push(`            counted_ids_${v}.add(_tid)`);
        body.push(`            ${crossedOut} = True`);
        body.push(`    ${totOut} = cnt_in_${v} + cnt_out_${v}`);
        body.push(`    ${statsOut} = {"in": cnt_in_${v}, "out": cnt_out_${v}, "total": ${totOut}}`);
        if (node.params.drawHud !== false && canDrawExpr !== 'False') {
          const drawCond = canDrawExpr ? `${imgExpr} is not None and ${canDrawExpr}` : `${imgExpr} is not None`;
          body.push(`    if ${drawCond}:`);
          body.push(`        ${imgExpr}.draw_line(_x1, _y1, _x2, _y2, color=(255, 60, 60) if ${crossedOut} else (255, 210, 0), thickness=2)`);
          body.push(`        ${imgExpr}.draw_string(2, 2, "IN:%d OUT:%d TOT:%d" % (cnt_in_${v}, cnt_out_${v}, ${totOut}), color=(255, 255, 0))`);
        }
        break;
      }
      case 'polygon_zone': {
        const detsIn = resolveInput(node.id, 'detections', '[]');
        const cntOut = outVar(node.id, 'in_zone');
        const alertOut = outVar(node.id, 'intrusion');
        const insideOut = outVar(node.id, 'inside_objs');
        const annOut = outVar(node.id, 'annotated');
        const alertThresh = pyNum(node.params.alertThreshold, 1);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${insideOut} = []`);
        body.push(`    for _o in ${detsIn}:`);
        body.push(`        if isinstance(_o, dict) and "cx" in _o and "cy" in _o and _point_in_poly(_o["cx"], _o["cy"], poly_${v}):`);
        body.push(`            ${insideOut}.append(_o)`);
        body.push(`    ${cntOut} = len(${insideOut})`);
        body.push(`    ${alertOut} = (${cntOut} >= ${alertThresh})`);
        if (node.params.drawPolygon !== false && canDrawExpr !== 'False') {
          const drawCond = canDrawExpr ? `${imgExpr} is not None and ${canDrawExpr}` : `${imgExpr} is not None`;
          body.push(`    if ${drawCond}:`);
          body.push(`        _pcol = (255, 50, 50) if ${alertOut} else (0, 230, 118)`);
          body.push(`        for _pi in range(len(poly_${v})):`);
          body.push(`            _a, _b = poly_${v}[_pi], poly_${v}[(_pi + 1) % len(poly_${v})]`);
          body.push(`            ${imgExpr}.draw_line(_a[0], _a[1], _b[0], _b[1], color=_pcol, thickness=2)`);
          body.push(`        ${imgExpr}.draw_string(poly_${v}[0][0], max(0, poly_${v}[0][1] - 10), "ZONE:%d" % ${cntOut}, color=_pcol)`);
        }
        break;
      }
      case 'blob_detector': {
        const detOut = outVar(node.id, 'detections');
        const annOut = outVar(node.id, 'annotated');
        const pxThresh = pyNum(node.params.pixelsThreshold, 100);
        const areaThresh = pyNum(node.params.areaThreshold, 100);
        const merge = pyBool(node.params.merge, true);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${detOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(
          `        for _b in ${imgExpr}.find_blobs(thresholds_${v}, pixels_threshold=${pxThresh}, area_threshold=${areaThresh}, merge=${merge}):`
        );
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
          body.push(`            ${imgExpr}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}:`);
          body.push(`                ${imgExpr}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
          body.push(`                ${imgExpr}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        }
        body.push(`            ${detOut}.append({"label": "blob", "score": min(1.0, float(_b.density())), "cx": _b.cx(), "cy": _b.cy(), "area": _b.area(), "rect": _b.rect()})`);
        break;
      }
      case 'optical_flow': {
        const vecOut = outVar(node.id, 'vector');
        const spdOut = outVar(node.id, 'speed');
        const annOut = outVar(node.id, 'annotated');
        const minResp = pyNum(node.params.minResponse, 0.1);
        const scaleVec = pyNum(node.params.scaleVector, 4.0);
        pushMutatingImageRef(node.id, 'image', annOut, body);
        body.push(`    ${vecOut}, ${spdOut} = {"dx": 0.0, "dy": 0.0, "resp": 0.0}, 0.0`);
        body.push(`    if ${annOut} is not None:`);
        body.push(`        if prev_frame_${v} is None:`);
        body.push(`            try:`);
        body.push(`                prev_frame_${v} = sensor.alloc_extra_fb(${annOut}.width(), ${annOut}.height(), ${annOut}.format())`);
        body.push(`                prev_frame_${v}.replace(${annOut})`);
        body.push(`            except Exception:`);
        body.push(`                prev_frame_${v} = ${annOut}.copy()`);
        body.push(`        else:`);
        body.push(`            try:`);
        body.push(`                _disp = prev_frame_${v}.find_displacement(${annOut})`);
        body.push(`                if _disp.response() >= ${minResp}:`);
        body.push(`                    _dx, _dy = _disp.x_translation(), _disp.y_translation()`);
        body.push(`                    ${spdOut} = math.sqrt(_dx * _dx + _dy * _dy)`);
        body.push(`                    ${vecOut} = {"dx": round(_dx, 2), "dy": round(_dy, 2), "resp": round(_disp.response(), 2)}`);
        body.push(`                    _cx, _cy = ${annOut}.width() // 2, ${annOut}.height() // 2`);
        body.push(`                    ${annOut}.draw_arrow(_cx, _cy, int(_cx + _dx * ${scaleVec}), int(_cy + _dy * ${scaleVec}), color=(0, 255, 255))`);
        body.push(`                prev_frame_${v}.replace(${annOut})`);
        body.push(`            except Exception:`);
        body.push(`                pass`);
        break;
      }
      case 'keypoint_tracker': {
        const matchOut = outVar(node.id, 'match');
        const lockedOut = outVar(node.id, 'matched');
        const annOut = outVar(node.id, 'annotated');
        const detMode = String(node.params.cornerDetector ?? 'CORNER_AGAST') === 'CORNER_FAST' ? 'CORNER_FAST' : 'CORNER_AGAST';
        pushMutatingImageRef(node.id, 'image', annOut, body);
        body.push(`    ${matchOut}, ${lockedOut} = [], False`);
        body.push(`    if ${annOut} is not None:`);
        body.push(`        if ${annOut}.bpp() != 1:`);
        body.push(`            ${annOut}.to_grayscale()`);
        body.push(`        _kpts = ${annOut}.find_keypoints(max_keypoints=${pyNum(node.params.maxKeypoints, 100)}, threshold=${pyNum(node.params.threshold, 20)}, corner_detector=image.${detMode})`);
        body.push(`        if ref_kpts_${v} is None and _kpts:`);
        body.push(`            ref_kpts_${v} = _kpts`);
        body.push(`        elif ref_kpts_${v} is not None and _kpts:`);
        body.push(`            _m = image.match_descriptor(ref_kpts_${v}, _kpts, threshold=${pyNum(node.params.matchThreshold, 85)})`);
        body.push(`            if _m.count() > 6:`);
        body.push(`                ${lockedOut} = True`);
        body.push(`                ${annOut}.draw_rectangle(_m.rect(), color=255)`);
        body.push(`                ${annOut}.draw_cross(_m.cx(), _m.cy(), color=255)`);
        body.push(`                ${matchOut}.append({"cx": _m.cx(), "cy": _m.cy(), "rect": _m.rect(), "theta": _m.theta()})`);
        break;
      }
      case 'template_matching': {
        const rectOut = outVar(node.id, 'rect');
        const foundOut = outVar(node.id, 'found');
        const annOut = outVar(node.id, 'annotated');
        const searchMode = String(node.params.searchMode ?? 'SEARCH_EX') === 'SEARCH_DS' ? 'SEARCH_DS' : 'SEARCH_EX';
        pushMutatingImageRef(node.id, 'image', annOut, body);
        body.push(`    ${rectOut}, ${foundOut} = [], False`);
        body.push(`    if ${annOut} is not None and tpl_${v} is not None:`);
        body.push(`        if ${annOut}.bpp() != 1:`);
        body.push(`            ${annOut}.to_grayscale()`);
        body.push(`        try:`);
        body.push(`            _r = ${annOut}.find_template(tpl_${v}, ${pyNum(node.params.threshold, 0.7)}, step=${Math.max(1, Math.round(pyNum(node.params.step, 4)))}, search=image.${searchMode})`);
        body.push(`            if _r:`);
        body.push(`                ${foundOut} = True`);
        body.push(`                ${annOut}.draw_rectangle(_r, color=255)`);
        body.push(`                ${rectOut}.append({"cx": _r[0] + _r[2] // 2, "cy": _r[1] + _r[3] // 2, "rect": _r})`);
        body.push(`        except Exception:`);
        body.push(`            pass`);
        break;
      }
      case 'motion_diff': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const motOut = outVar(node.id, 'motion');
        const diffOut = outVar(node.id, 'diff_img');
        const regOut = outVar(node.id, 'regions');
        const trigT = pyNum(node.params.triggerThreshold, 12);
        const alpha = pyNum(node.params.bgBlendAlpha, 0.05);
        const minArea = pyNum(node.params.minArea, 80);
        const labLo = Math.max(0, Math.min(100, Math.round((trigT * 2 * 100) / 255)));
        pushMutatingImageRef(node.id, 'image', diffOut, body);
        body.push(`    ${motOut}, ${regOut} = False, []`);
        body.push(`    if ${diffOut} is not None:`);
        body.push(`        if bg_img_${v} is None:`);
        body.push(`            try:`);
        body.push(`                bg_img_${v} = sensor.alloc_extra_fb(${diffOut}.width(), ${diffOut}.height(), ${diffOut}.format())`);
        body.push(`                bg_img_${v}.replace(${diffOut})`);
        body.push(`            except Exception:`);
        body.push(`                bg_img_${v} = ${diffOut}.copy()`);
        body.push(`        else:`);
        body.push(`            try:`);
        body.push(`                bg_img_${v}.blend(${imgIn}, alpha=${Math.max(1, Math.min(255, Math.round(alpha * 256)))})`);
        body.push(`                ${diffOut}.difference(bg_img_${v})`);
        body.push(`                _st = ${diffOut}.get_statistics()`);
        body.push(`                ${motOut} = (_st.l_mean() >= ${trigT})`);
        body.push(`                if ${motOut}:`);
        body.push(`                    _mth_${v} = [(${trigT * 2}, 255)] if ${diffOut}.bpp() == 1 else [(${labLo}, 100, -128, 127, -128, 127)]`);
        body.push(`                    for _b in ${diffOut}.find_blobs(_mth_${v}, area_threshold=${minArea}, merge=True):`);
        body.push(`                        ${regOut}.append({"cx": _b.cx(), "cy": _b.cy(), "area": _b.area(), "rect": _b.rect()})`);
        body.push(`            except Exception:`);
        body.push(`                pass`);
        break;
      }

      // --- IMAGE PROCESSING ---
      case 'image_preprocessor': {
        const imgOut = outVar(node.id, 'image');
        const filter = String(node.params.filter ?? 'lens_corr');
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        if (filter === 'lens_corr') {
          body.push(`        ${imgOut}.lens_corr(${pyNum(node.params.strength, 1.4)})`);
        } else if (filter === 'histeq') {
          body.push(`        ${imgOut}.histeq()`);
        } else if (filter === 'gaussian') {
          body.push(`        ${imgOut}.gaussian(1)`);
        } else {
          body.push(`        pass`);
        }
        if (node.params.grayscale) {
          body.push(`        ${imgOut}.to_grayscale()`);
        }
        break;
      }
      case 'binary_threshold': {
        const imgOut = outVar(node.id, 'image');
        const minV = pyNum(node.params.minVal, 100);
        const maxV = pyNum(node.params.maxVal, 255);
        const labMin = Math.max(0, Math.min(100, Math.round((minV * 100) / 255)));
        const labMax = Math.max(0, Math.min(100, Math.round((maxV * 100) / 255)));
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        body.push(`        _bth_${v} = [(${minV}, ${maxV})] if ${imgOut}.bpp() == 1 else [(${labMin}, ${labMax}, -128, 127, -128, 127)]`);
        body.push(
          `        ${imgOut}.binary(_bth_${v}, invert=${pyBool(node.params.invert, false)}, zero=${pyBool(node.params.zero, false)})`
        );
        break;
      }
      case 'morphology_filter': {
        const imgOut = outVar(node.id, 'image');
        const op = String(node.params.operation ?? 'open');
        const safeOp = ['erode', 'dilate', 'open', 'close'].includes(op) ? op : 'open';
        const k = Math.max(1, Math.min(3, Math.round(pyNum(node.params.kernelSize, 1))));
        const t = pyNum(node.params.threshold, 2);
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        body.push(`        ${imgOut}.${safeOp}(${k}, threshold=${t})`);
        break;
      }
      case 'canny_edges': {
        const imgOut = outVar(node.id, 'image');
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        if (node.params.convertGray !== false) {
          body.push(`        ${imgOut}.to_grayscale()`);
        }
        body.push(
          `        ${imgOut}.find_edges(image.EDGE_CANNY, threshold=(${pyNum(node.params.lowThreshold, 50)}, ${pyNum(node.params.highThreshold, 80)}))`
        );
        break;
      }
      case 'spatial_filter': {
        const imgOut = outVar(node.id, 'image');
        const method = String(node.params.method ?? 'gaussian');
        const k = Math.max(1, Math.min(3, Math.round(pyNum(node.params.kernelSize, 1))));
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        if (method === 'median') {
          body.push(`        ${imgOut}.median(${k})`);
        } else if (method === 'bilateral') {
          body.push(`        ${imgOut}.bilateral(${k}, color_sigma=0.1, space_sigma=1)`);
        } else if (method === 'laplacian') {
          body.push(`        ${imgOut}.laplacian(${k})`);
        } else if (method === 'cartoon') {
          body.push(`        ${imgOut}.cartoon(seed_threshold=0.05, floating_thresholds=0.05)`);
        } else {
          body.push(`        ${imgOut}.gaussian(${k}, unsharp=${pyBool(node.params.unsharp, false)})`);
        }
        break;
      }
      case 'color_gamma_corr': {
        const imgOut = outVar(node.id, 'image');
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        body.push(
          `        ${imgOut}.gamma_corr(gamma=${pyNum(node.params.gamma, 1.0)}, contrast=${pyNum(node.params.contrast, 1.15)}, brightness=${pyNum(node.params.brightness, 0.0)})`
        );
        if (node.params.adaptiveHistEq) {
          body.push(`        ${imgOut}.histeq(adaptive=True, clip_limit=3.0)`);
        }
        break;
      }
      case 'rotation_warp': {
        const imgOut = outVar(node.id, 'image');
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is not None:`);
        body.push(
          `        ${imgOut}.rotation_corr(x_rotation=${pyNum(node.params.xRotDeg, 0)}, y_rotation=${pyNum(node.params.yRotDeg, 0)}, z_rotation=${pyNum(node.params.zRotDeg, 0)}, zoom=${pyNum(node.params.zoom, 1.0)})`
        );
        break;
      }
      case 'crop_resize': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const imgOut = outVar(node.id, 'image');
        const sharedSource = isInputPortShared(node.id, 'image');
        const targetW = Math.max(8, Math.round(pyNum(node.params.width, 96)));
        const targetH = Math.max(8, Math.round(pyNum(node.params.height, 96)));
        const roiTuple = parseIntTuple(node.params.roi, 4, [0, 0, 160, 120]);
        const keepAspect = node.params.keepAspect !== false;
        body.push(`    ${imgOut} = None`);
        body.push(`    if ${imgIn} is not None:`);
        body.push(`        _rx_${v}, _ry_${v}, _rw_${v}, _rh_${v} = ${roiTuple}`);
        body.push(`        _rx_${v} = max(0, min(${imgIn}.width() - 1, _rx_${v}))`);
        body.push(`        _ry_${v} = max(0, min(${imgIn}.height() - 1, _ry_${v}))`);
        body.push(`        _rw_${v} = max(1, min(${imgIn}.width() - _rx_${v}, _rw_${v}))`);
        body.push(`        _rh_${v} = max(1, min(${imgIn}.height() - _ry_${v}, _rh_${v}))`);
        if (keepAspect) {
          body.push(`        if _rw_${v} * ${targetH} > _rh_${v} * ${targetW}:`);
          body.push(`            _nw_${v} = max(1, (_rh_${v} * ${targetW}) // ${targetH})`);
          body.push(`            _rx_${v} += (_rw_${v} - _nw_${v}) // 2`);
          body.push(`            _rw_${v} = _nw_${v}`);
          body.push(`        else:`);
          body.push(`            _nh_${v} = max(1, (_rw_${v} * ${targetH}) // ${targetW})`);
          body.push(`            _ry_${v} += (_rh_${v} - _nh_${v}) // 2`);
          body.push(`            _rh_${v} = _nh_${v}`);
        }
        if (sharedSource) {
          body.push(`        try:`);
          body.push(`            ${imgOut} = ${imgIn}.scale(x_size=${targetW}, y_size=${targetH}, roi=(_rx_${v}, _ry_${v}, _rw_${v}, _rh_${v}), copy=True)`);
          body.push(`        except Exception:`);
          body.push(`            ${imgOut} = ${imgIn}.scale(x_size=${targetW}, y_size=${targetH}, roi=(_rx_${v}, _ry_${v}, _rw_${v}, _rh_${v}))`);
        } else {
          body.push(`        ${imgOut} = ${imgIn}.scale(x_size=${targetW}, y_size=${targetH}, roi=(_rx_${v}, _ry_${v}, _rw_${v}, _rh_${v}))`);
        }
        break;
      }
      case 'find_lines': {
        const linesOut = outVar(node.id, 'lines');
        const annOut = outVar(node.id, 'annotated');
        const mode = String(node.params.mode ?? 'line_segments');
        const threshold = pyNum(node.params.threshold, 1000);
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${linesOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        if (mode === 'lines') {
          body.push(`        for _l in ${imgExpr}.find_lines(threshold=${threshold}):`);
        } else {
          const minMag = Math.max(0, Number((threshold / 100).toFixed(2)));
          body.push(
            `        for _l in ${imgExpr}.find_line_segments(merge_distance=${pyNum(node.params.mergeDistance, 5)}, max_theta_diff=${pyNum(node.params.maxThetaDiff, 15)}):`
          );
          if (minMag > 0) {
            body.push(`            if _l.magnitude() < ${minMag}: continue`);
          }
        }
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_line(_l.line(), color=(255, 0, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}: ${imgExpr}.draw_line(_l.line(), color=(255, 0, 0))`);
        }
        body.push(`            ${linesOut}.append({"label": "line", "line": _l.line(), "theta": _l.theta(), "rho": _l.rho(), "cx": (_l.x1() + _l.x2()) // 2, "cy": (_l.y1() + _l.y2()) // 2})`);
        break;
      }
      case 'find_circles': {
        const cirOut = outVar(node.id, 'circles');
        const annOut = outVar(node.id, 'annotated');
        const rMin = Math.max(1, Math.round(pyNum(node.params.rMin, 6)));
        const rMax = Math.max(rMin, Math.round(pyNum(node.params.rMax, 45)));
        const rStep = Math.max(1, Math.round(pyNum(node.params.rStep, 2)));
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${cirOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(
          `        for _c in ${imgExpr}.find_circles(threshold=${pyNum(node.params.threshold, 2000)}, r_min=${rMin}, r_max=${rMax}, r_step=${rStep}):`
        );
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_circle(_c.x(), _c.y(), _c.r(), color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}: ${imgExpr}.draw_circle(_c.x(), _c.y(), _c.r(), color=(0, 255, 0))`);
        }
        body.push(`            ${cirOut}.append({"label": "circle", "score": 1.0, "cx": _c.x(), "cy": _c.y(), "r": _c.r(), "rect": (max(0, _c.x() - _c.r()), max(0, _c.y() - _c.r()), _c.r() * 2, _c.r() * 2)})`);
        break;
      }
      case 'find_rects': {
        const rectsOut = outVar(node.id, 'rects');
        const annOut = outVar(node.id, 'annotated');
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${rectsOut} = []`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(`        for _r in ${imgExpr}.find_rects(threshold=${pyNum(node.params.threshold, 10000)}):`);
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_rectangle(_r.rect(), color=(255, 180, 0))`);
          if (node.params.drawCorners !== false) {
            body.push(`            for _p in _r.corners(): ${imgExpr}.draw_circle(_p[0], _p[1], 3, color=(0, 255, 0))`);
          }
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}:`);
          body.push(`                ${imgExpr}.draw_rectangle(_r.rect(), color=(255, 180, 0))`);
          if (node.params.drawCorners !== false) {
            body.push(`                for _p in _r.corners(): ${imgExpr}.draw_circle(_p[0], _p[1], 3, color=(0, 255, 0))`);
          }
        }
        body.push(`            ${rectsOut}.append({"label": "rect", "score": 1.0, "cx": _r.x() + _r.w() // 2, "cy": _r.y() + _r.h() // 2, "rect": _r.rect()})`);
        break;
      }
      case 'line_regression': {
        const errOut = outVar(node.id, 'error_px');
        const thetaOut = outVar(node.id, 'theta_deg');
        const annOut = outVar(node.id, 'annotated');
        const regNums = String(node.params.threshold ?? '0,60')
          .split(/[\s,;]+/)
          .map((x) => parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n));
        const rLo = regNums[0] ?? 0;
        const rHi = regNums[1] ?? 60;
        const labLo = Math.max(0, Math.min(100, Math.round((rLo * 100) / 255)));
        const labHi = Math.max(0, Math.min(100, Math.round((rHi * 100) / 255)));
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${errOut}, ${thetaOut} = 0.0, 0.0`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(`        _rth_${v} = [(${rLo}, ${rHi})] if ${imgExpr}.bpp() == 1 else [(${labLo}, ${labHi}, -128, 127, -128, 127)]`);
        body.push(`        _reg = ${imgExpr}.get_regression(_rth_${v}, robust=${pyBool(node.params.robust, true)})`);
        body.push(`        if _reg:`);
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_line(_reg.line(), color=(255, 255, 0), thickness=2)`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}: ${imgExpr}.draw_line(_reg.line(), color=(255, 255, 0), thickness=2)`);
        }
        body.push(`            ${errOut} = float(abs(_reg.rho()) - ${imgExpr}.width() / 2.0)`);
        body.push(`            ${thetaOut} = float(_reg.theta() - 180 if _reg.theta() > 90 else _reg.theta())`);
        break;
      }
      case 'apriltag_detector': {
        const tagsOut = outVar(node.id, 'tags');
        const poseOut = outVar(node.id, 'pose');
        const annOut = outVar(node.id, 'annotated');
        const fam = String(node.params.family ?? 'TAG36H11').replace(/[^A-Z0-9_]/g, '') || 'TAG36H11';
        const fx = pyNum(node.params.fx, 120.0);
        const fy = pyNum(node.params.fy, 120.0);
        const tagSizeMm = Math.max(1, pyNum(node.params.tagSizeMm, 50));
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${tagsOut}, ${poseOut} = [], None`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(`        for _tag in ${imgExpr}.find_apriltags(families=image.${fam}, fx=${fx}, fy=${fy}, cx=${imgExpr}.width() // 2, cy=${imgExpr}.height() // 2):`);
        if (canDrawExpr === null) {
          body.push(`            ${imgExpr}.draw_rectangle(_tag.rect(), color=(0, 255, 0))`);
          body.push(`            ${imgExpr}.draw_cross(_tag.cx(), _tag.cy(), color=(0, 255, 0))`);
        } else if (canDrawExpr !== 'False') {
          body.push(`            if ${canDrawExpr}:`);
          body.push(`                ${imgExpr}.draw_rectangle(_tag.rect(), color=(0, 255, 0))`);
          body.push(`                ${imgExpr}.draw_cross(_tag.cx(), _tag.cy(), color=(0, 255, 0))`);
        }
        body.push(`            _tp = {"id": _tag.id(), "label": "TAG:%d" % _tag.id(), "score": 1.0, "rect": _tag.rect(), "cx": _tag.cx(), "cy": _tag.cy(), "tx_mm": round(_tag.x_translation() * ${tagSizeMm}, 1), "ty_mm": round(_tag.y_translation() * ${tagSizeMm}, 1), "tz_mm": round(_tag.z_translation() * ${tagSizeMm}, 1), "rx": round(math.degrees(_tag.x_rotation()), 1), "ry": round(math.degrees(_tag.y_rotation()), 1), "rz": round(math.degrees(_tag.z_rotation()), 1)}`);
        body.push(`            ${tagsOut}.append(_tp)`);
        body.push(`            ${poseOut} = _tp`);
        break;
      }
      case 'code_scanner': {
        const payloadOut = outVar(node.id, 'payload');
        const codesOut = outVar(node.id, 'codes');
        const annOut = outVar(node.id, 'annotated');
        const codeType = String(node.params.codeType ?? 'QRCODE');
        const method =
          codeType === 'BARCODE'
            ? 'find_barcodes'
            : codeType === 'DATAMATRIX'
              ? 'find_datamatrices'
              : 'find_qrcodes';
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', annOut, body, {
          annotatedPortId: 'annotated',
        });
        body.push(`    ${payloadOut}, ${codesOut} = "", []`);
        body.push(`    if ${imgExpr} is not None:`);
        body.push(`        for _c in ${imgExpr}.${method}():`);
        if (node.params.drawBox !== false && canDrawExpr !== 'False') {
          if (canDrawExpr === null) {
            body.push(`            ${imgExpr}.draw_rectangle(_c.rect(), color=(0, 255, 255))`);
          } else {
            body.push(`            if ${canDrawExpr}: ${imgExpr}.draw_rectangle(_c.rect(), color=(0, 255, 255))`);
          }
        }
        body.push(`            ${payloadOut} = _c.payload()`);
        body.push(`            ${codesOut}.append({"label": ${payloadOut}, "payload": ${payloadOut}, "score": 1.0, "rect": _c.rect(), "cx": _c.x() + _c.w() // 2, "cy": _c.y() + _c.h() // 2})`);
        break;
      }

      // --- DISPLAY & OSD ---
      case 'lcd_display': {
        const w = pyNum(node.params.width, 160);
        const h = pyNum(node.params.height, 80);
        const rot = ((Math.round(pyNum(node.params.rotation, 1)) % 4) + 4) % 4;
        const overlayIn = resolveInput(node.id, 'trigger', 'None');
        const imgOut = outVar(node.id, 'frame_out');
        const customText = typeof node.params.text === 'string' ? node.params.text.trim() : '';
        const textX = pyNum(node.params.textX, 4);
        const textY = pyNum(node.params.textY, 4);
        const [tr, tg, tb] = resolveLcdRgbTuple(node.params.textColor, [255, 255, 0]);
        const [br, bg, bb] = resolveLcdRgbTuple(node.params.bgColor, [0, 0, 0]);
        const drawShape = typeof node.params.drawShape === 'string' ? node.params.drawShape : 'none';
        const sx = pyNum(node.params.shapeX, 8);
        const sy = pyNum(node.params.shapeY, 8);
        const sw = pyNum(node.params.shapeW, 40);
        const sh = pyNum(node.params.shapeH, 24);
        const [sr, sg, sb] = resolveLcdRgbTuple(node.params.shapeColor, [0, 255, 255]);
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is None:`);
        body.push(`        if lcd_canvas_${v} is None:`);
        body.push(`            lcd_canvas_${v} = _alloc_rgb565_canvas(${w}, ${h})`);
        body.push(`        lcd_canvas_${v}.clear()`);
        if (br !== 0 || bg !== 0 || bb !== 0) {
          body.push(`        lcd_canvas_${v}.draw_rectangle(0, 0, lcd_canvas_${v}.width(), lcd_canvas_${v}.height(), color=(${br}, ${bg}, ${bb}), fill=True)`);
        }
        body.push(`        ${imgOut} = lcd_canvas_${v}`);
        if (drawShape === 'rect') {
          body.push(`    ${imgOut}.draw_rectangle(${sx}, ${sy}, ${sw}, ${sh}, color=(${sr}, ${sg}, ${sb}), thickness=1)`);
        } else if (drawShape === 'filled_rect') {
          body.push(`    ${imgOut}.draw_rectangle(${sx}, ${sy}, ${sw}, ${sh}, color=(${sr}, ${sg}, ${sb}), fill=True)`);
        } else if (drawShape === 'circle') {
          body.push(`    ${imgOut}.draw_circle(${sx}, ${sy}, ${sw}, color=(${sr}, ${sg}, ${sb}), thickness=1)`);
        } else if (drawShape === 'line') {
          body.push(`    ${imgOut}.draw_line(${sx}, ${sy}, ${sw}, ${sh}, color=(${sr}, ${sg}, ${sb}), thickness=1)`);
        } else if (drawShape === 'cross') {
          body.push(`    ${imgOut}.draw_cross(${sx}, ${sy}, color=(${sr}, ${sg}, ${sb}), size=${sw}, thickness=1)`);
        }
        const fontScale = Math.max(1, Math.min(4, Math.round(pyNum(node.params.fontSize, 1))));
        const charW = 8 * fontScale;
        const lineH = 12 * fontScale;
        const scaleArg = fontScale > 1 ? `, scale=${fontScale}` : '';
        if (customText) {
          const textLines = customText.split(/\\n|\r?\n/).slice(0, 6);
          textLines.forEach((lineText, idx) => {
            const lineTy = textY + idx * lineH;
            const clipped = lineText.slice(0, 26);
            body.push(`    _lcd_tx_${v} = max(0, min(max(0, ${imgOut}.width() - ${charW}), ${textX}))`);
            body.push(`    _lcd_ty_${v} = max(0, min(max(0, ${imgOut}.height() - ${10 * fontScale}), ${lineTy}))`);
            body.push(`    _lcd_tw_${v} = min(${imgOut}.width() - max(0, _lcd_tx_${v} - 2), len(${pyStr(clipped)}) * ${charW} + 4)`);
            body.push(`    ${imgOut}.draw_rectangle(max(0, _lcd_tx_${v} - 2), max(0, _lcd_ty_${v} - 1), max(1, _lcd_tw_${v}), ${lineH}, color=(${br}, ${bg}, ${bb}), fill=True)`);
            body.push(`    ${imgOut}.draw_string(_lcd_tx_${v}, _lcd_ty_${v}, ${pyStr(clipped)}, color=(${tr}, ${tg}, ${tb})${scaleArg})`);
          });
          if (overlayIn !== 'None') {
            body.push(`    if ${overlayIn} is not None:`);
            const ovrY = Math.min(Math.max(0, h - lineH), textY + textLines.length * lineH + 2);
            body.push(`        _lcd_ovr_${v} = str(${overlayIn})[:26]`);
            body.push(`        _lcd_ox_${v} = max(0, min(max(0, ${imgOut}.width() - ${charW}), ${textX}))`);
            body.push(`        _lcd_oy_${v} = max(0, min(max(0, ${imgOut}.height() - ${10 * fontScale}), ${ovrY}))`);
            body.push(`        _lcd_ow_${v} = min(${imgOut}.width() - max(0, _lcd_ox_${v} - 2), len(_lcd_ovr_${v}) * ${charW} + 4)`);
            body.push(`        ${imgOut}.draw_rectangle(max(0, _lcd_ox_${v} - 2), max(0, _lcd_oy_${v} - 1), max(1, _lcd_ow_${v}), ${lineH}, color=(${br}, ${bg}, ${bb}), fill=True)`);
            body.push(`        ${imgOut}.draw_string(_lcd_ox_${v}, _lcd_oy_${v}, _lcd_ovr_${v}, color=(${tr}, ${tg}, ${tb})${scaleArg})`);
          }
        } else if (overlayIn !== 'None') {
          body.push(`    if ${overlayIn} is not None:`);
          body.push(`        _lcd_ovr_${v} = str(${overlayIn})[:26]`);
          body.push(`        _lcd_ox_${v} = max(0, min(max(0, ${imgOut}.width() - ${charW}), ${textX}))`);
          body.push(`        _lcd_oy_${v} = max(0, min(max(0, ${imgOut}.height() - ${10 * fontScale}), ${textY}))`);
          body.push(`        _lcd_ow_${v} = min(${imgOut}.width() - max(0, _lcd_ox_${v} - 2), len(_lcd_ovr_${v}) * ${charW} + 4)`);
          body.push(`        ${imgOut}.draw_rectangle(max(0, _lcd_ox_${v} - 2), max(0, _lcd_oy_${v} - 1), max(1, _lcd_ow_${v}), ${lineH}, color=(${br}, ${bg}, ${bb}), fill=True)`);
          body.push(`        ${imgOut}.draw_string(_lcd_ox_${v}, _lcd_oy_${v}, _lcd_ovr_${v}, color=(${tr}, ${tg}, ${tb})${scaleArg})`);
        }
        body.push(`    if lcd_${v} is not None:`);
        body.push(`        try:`);
        body.push(`            if hasattr(lcd_${v}, "display"):`);
        if (rot === 2 || rot === 3) {
          body.push(`                try:`);
          body.push(`                    _lcd_rot_${v} = ${imgOut}.copy()`);
          body.push(`                    _lcd_rot_${v}.replace(hmirror=True, vflip=True)`);
          body.push(`                    lcd_${v}.display(_lcd_rot_${v})`);
          body.push(`                except Exception:`);
          body.push(`                    lcd_${v}.display(${imgOut})`);
        } else {
          body.push(`                lcd_${v}.display(${imgOut})`);
        }
        body.push(`            elif hasattr(lcd_${v}, "write"):`);
        body.push(`                lcd_${v}.write(${imgOut}, hint=lcd_hint_${v})`);
        body.push(`        except Exception as _lcd_io_err:`);
        body.push(`            print("LCD write skipped:", _lcd_io_err)`);
        break;
      }
      case 'osd_annotator': {
        const lblIn = resolveInput(node.id, 'label', '""');
        const detIn = resolveInput(node.id, 'detections', 'None');
        const imgOut = outVar(node.id, 'image');
        const drawMode = typeof node.params.drawMode === 'string' ? node.params.drawMode : 'box';
        const showLabels = node.params.showLabels !== false;
        const [br, bg, bb] = resolveLcdRgbTuple(node.params.boxColor, [0, 255, 0]);
        pushMutatingImageRef(node.id, 'image', imgOut, body);
        body.push(`    if ${imgOut} is None:`);
        body.push(`        if osd_canvas_${v} is None:`);
        body.push(`            osd_canvas_${v} = _alloc_rgb565_canvas(160, 80)`);
        body.push(`        osd_canvas_${v}.clear()`);
        body.push(`        ${imgOut} = osd_canvas_${v}`);
        if (detIn !== 'None') {
          body.push(`    if ${detIn}:`);
          body.push(`        for _d in ${detIn}:`);
          body.push(`            _r, _lbl, _sc = None, "", None`);
          body.push(`            if isinstance(_d, dict):`);
          body.push(`                _r = _d.get("rect") or (_d.get("x"), _d.get("y"), _d.get("w"), _d.get("h"))`);
          body.push(`                _lbl = str(_d.get("label") or _d.get("class") or _d.get("name") or _d.get("payload") or "")`);
          body.push(`                _sc = _d.get("score") if _d.get("score") is not None else _d.get("confidence")`);
          body.push(`            elif hasattr(_d, "rect"):`);
          body.push(`                _r = _d.rect()`);
          body.push(`            elif isinstance(_d, (tuple, list)) and len(_d) >= 4:`);
          body.push(`                _r = (_d[0], _d[1], _d[2], _d[3])`);
          body.push(`            if _r and len(_r) >= 4 and _r[0] is not None:`);
          body.push(`                _rx, _ry, _rw, _rh = int(_r[0]), int(_r[1]), int(_r[2]), int(_r[3])`);
          if (drawMode === 'box') {
            body.push(`                ${imgOut}.draw_rectangle(_rx, _ry, _rw, _rh, color=(${br}, ${bg}, ${bb}), thickness=1)`);
          } else if (drawMode === 'corners') {
            body.push(`                _cl = max(4, min(_rw, _rh) // 4)`);
            body.push(`                ${imgOut}.draw_line(_rx, _ry, _rx + _cl, _ry, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx, _ry, _rx, _ry + _cl, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry, _rx + _rw - _cl, _ry, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry, _rx + _rw, _ry + _cl, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx, _ry + _rh, _rx + _cl, _ry + _rh, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx, _ry + _rh, _rx, _ry + _rh - _cl, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry + _rh, _rx + _rw - _cl, _ry + _rh, color=(${br}, ${bg}, ${bb}), thickness=1)`);
            body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry + _rh, _rx + _rw, _ry + _rh - _cl, color=(${br}, ${bg}, ${bb}), thickness=1)`);
          } else if (drawMode === 'center') {
            body.push(`                ${imgOut}.draw_cross(_rx + _rw // 2, _ry + _rh // 2, color=(${br}, ${bg}, ${bb}), size=5)`);
          }
          if (showLabels) {
            body.push(`                if _lbl or _sc is not None:`);
            body.push(`                    _txt = ("%s %.0f%%" % (_lbl, float(_sc) * 100.0)) if (_sc is not None and float(_sc) <= 1.0) else (_lbl if _lbl else str(_sc))`);
            body.push(`                    ${imgOut}.draw_string(_rx, max(0, _ry - 10), _txt[:18], color=(${br}, ${bg}, ${bb}))`);
          }
        }
        body.push(`    ${imgOut}.draw_string(${pyNum(node.params.x, 4)}, ${pyNum(node.params.y, 4)}, ${pyStr(node.params.prefix ?? 'VAL:')} + str(${lblIn}), color=(255, 255, 0))`);
        if (node.params.showFps !== false) {
          body.push(`    ${imgOut}.draw_string(4, max(0, ${imgOut}.height() - 12), "FPS:%.1f" % clock.fps(), color=(0, 255, 0))`);
        }
        if (node.params.showCrosshair) {
          body.push(`    ${imgOut}.draw_cross(${imgOut}.width() // 2, ${imgOut}.height() // 2, color=(255, 255, 255))`);
        }
        break;
      }
      case 'custom_drawing': {
        const cw = Math.max(40, Math.min(640, Math.round(pyNum(node.params.canvasWidth, 160))));
        const ch = Math.max(40, Math.min(480, Math.round(pyNum(node.params.canvasHeight, 80))));
        const [cbr, cbg, cbb] = resolveDrawingRgbTuple(String(node.params.bgColor ?? '#000000'), [0, 0, 0]);
        const bgTransparent = Boolean(node.params.bgTransparent);
        const lblIn = resolveInput(node.id, 'label', '""');
        const valIn = resolveInput(node.id, 'value', '0.0');
        const detIn = resolveInput(node.id, 'detections', '[]');
        const kptIn = resolveInput(node.id, 'keypoints', '[]');
        const maskIn = resolveInput(node.id, 'mask', 'None');
        const imgOut = outVar(node.id, 'image');
        const layers = parseCustomDrawingLayers(node.params.layersJson);

        const hasDownstreamFrame = hasOutgoingEdge(node.id, 'image');
        if (!hasDownstreamFrame) {
          body.push(`    ${imgOut} = None`);
          body.push(`    # custom_drawing [${node.id}]: frame output unconnected — skipping copy/draw to preserve upstream buffer`);
          break;
        }
        const { imgExpr, canDrawExpr } = pushMutatingImageRef(node.id, 'image', imgOut, body, {
          annotatedPortId: 'image',
          allowInPlaceIfLastConsumer: true,
        });

        body.push(`    if ${imgExpr} is None:`);
        body.push(`        if draw_canvas_${v} is None:`);
        body.push(`            draw_canvas_${v} = _alloc_rgb565_canvas(${cw}, ${ch})`);
        body.push(`        draw_canvas_${v}.clear()`);
        if (!bgTransparent && (cbr !== 0 || cbg !== 0 || cbb !== 0)) {
          body.push(`        draw_canvas_${v}.draw_rectangle(0, 0, draw_canvas_${v}.width(), draw_canvas_${v}.height(), color=(${cbr}, ${cbg}, ${cbb}), fill=True)`);
        }
        body.push(`        ${imgOut} = draw_canvas_${v}`);
        if (canDrawExpr !== null && canDrawExpr !== 'False') {
          body.push(`    _cd_can_draw_${v} = (${canDrawExpr}) or (${imgOut} is draw_canvas_${v})`);
        } else {
          body.push(`    _cd_can_draw_${v} = ${imgOut} is not None`);
        }
        body.push(`    if _cd_can_draw_${v} and ${imgOut} is not None:`);
        body.push(`        _sx_${v} = ${imgOut}.width() / ${cw}.0`);
        body.push(`        _sy_${v} = ${imgOut}.height() / ${ch}.0`);
        body.push(`        _sa_${v} = (_sx_${v} + _sy_${v}) / 2.0`);
        body.push(`        label = str(${lblIn}) if ${lblIn} is not None else ""`);
        body.push(`        try:`);
        body.push(`            value = float(${valIn}) if ${valIn} is not None else 0.0`);
        body.push(`        except Exception:`);
        body.push(`            value = 0.0`);
        body.push(`        score = value`);
        body.push(`        fps = float(clock.fps())`);
        body.push(`        boxes = ${detIn} if isinstance(${detIn}, (list, tuple)) else []`);
        body.push(`        keypoints = ${kptIn} if isinstance(${kptIn}, (list, tuple)) else []`);
        body.push(`        count = len(boxes)`);
        body.push(`        frame = frame_idx`);

        const hasAnyColorRules = layers.some(
          (l) => l.visible && Array.isArray(l.colorRules) && l.colorRules.length > 0
        );
        const hasExtendedTemplateVars = layers.some(
          (l) =>
            l.visible &&
            l.type === 'text' &&
            /\{\{[^}]*\b(pct|w|h|area|x|y|cx|cy)\b/.test(l.text)
        );
        const baseRuleVars: ColorRuleMicroPythonVars = {
          label: 'label',
          score: hasAnyColorRules || hasExtendedTemplateVars ? `_cd_score_${v}` : 'score',
          pct: `_cd_pct_${v}`,
          value: 'value',
          w: `_cd_bw_${v}`,
          h: `_cd_bh_${v}`,
          area: `_cd_barea_${v}`,
          x: `_cd_bx_${v}`,
          y: `_cd_by_${v}`,
          cx: `_cd_bcx_${v}`,
          cy: `_cd_bcy_${v}`,
          count: 'count',
          fps: 'fps',
        };
        if (hasAnyColorRules || hasExtendedTemplateVars) {
          body.push(`        _cd_score_${v} = (score / 100.0) if score > 1.0 else score`);
          body.push(`        _cd_pct_${v} = score if score > 1.0 else (score * 100.0)`);
          body.push(`        _cd_bx_${v}, _cd_by_${v}, _cd_bw_${v}, _cd_bh_${v} = 0, 0, 0, 0`);
          body.push(`        if len(boxes) > 0:`);
          body.push(`            _b0_${v} = boxes[0]`);
          body.push(`            _r0_${v} = None`);
          body.push(`            if isinstance(_b0_${v}, dict):`);
          body.push(`                _r0_${v} = _b0_${v}.get("rect") or (_b0_${v}.get("x"), _b0_${v}.get("y"), _b0_${v}.get("w"), _b0_${v}.get("h"))`);
          body.push(`            elif hasattr(_b0_${v}, "rect"):`);
          body.push(`                _r0_${v} = _b0_${v}.rect()`);
          body.push(`            elif isinstance(_b0_${v}, (list, tuple)) and len(_b0_${v}) >= 4:`);
          body.push(`                _r0_${v} = _b0_${v}`);
          body.push(`            if _r0_${v} and len(_r0_${v}) >= 4 and _r0_${v}[0] is not None and _r0_${v}[1] is not None and _r0_${v}[2] is not None and _r0_${v}[3] is not None:`);
          body.push(`                _cd_bx_${v}, _cd_by_${v}, _cd_bw_${v}, _cd_bh_${v} = int(_r0_${v}[0]), int(_r0_${v}[1]), max(0, int(_r0_${v}[2])), max(0, int(_r0_${v}[3]))`);
          body.push(`        _cd_bcx_${v} = _cd_bx_${v} + (_cd_bw_${v} / 2.0)`);
          body.push(`        _cd_bcy_${v} = _cd_by_${v} + (_cd_bh_${v} / 2.0)`);
          body.push(`        _cd_barea_${v} = _cd_bw_${v} * _cd_bh_${v}`);
        }

        let emittedDraw = false;
        layers.forEach((layer, idx) => {
          if (!layer.visible) return;
          emittedDraw = true;
          const layerHasRules = Array.isArray(layer.colorRules) && layer.colorRules.length > 0;
          if (layer.type === 'rect') {
            const baseStroke: [number, number, number] = resolveDrawingRgbTuple(layer.color, [0, 255, 255]);
            const baseFill: [number, number, number] = resolveDrawingRgbTuple(layer.fillColor, [0, 255, 255]);
            const thick = Math.max(1, Math.min(6, Math.round(layer.thickness)));
            let strokeColorExpr = `(${baseStroke[0]}, ${baseStroke[1]}, ${baseStroke[2]})`;
            let fillColorExpr = `(${baseFill[0]}, ${baseFill[1]}, ${baseFill[2]})`;
            if (layerHasRules) {
              const sVar = `_sc_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'rect', 'primary', baseStroke, sVar, baseRuleVars, '        '));
              strokeColorExpr = sVar;
              if (layer.fill) {
                const fVar = `_fc_${v}_${idx}`;
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'rect', 'primary', baseFill, fVar, baseRuleVars, '        '));
                fillColorExpr = fVar;
              }
            }
            body.push(`        _rx_${v}_${idx} = int(${Math.round(layer.x)} * _sx_${v})`);
            body.push(`        _ry_${v}_${idx} = int(${Math.round(layer.y)} * _sy_${v})`);
            body.push(`        _rw_${v}_${idx} = max(1, int(${Math.round(layer.w)} * _sx_${v}))`);
            body.push(`        _rh_${v}_${idx} = max(1, int(${Math.round(layer.h)} * _sy_${v}))`);
            if (layer.fill) {
              body.push(`        ${imgOut}.draw_rectangle(_rx_${v}_${idx}, _ry_${v}_${idx}, _rw_${v}_${idx}, _rh_${v}_${idx}, color=${fillColorExpr}, fill=True)`);
            }
            body.push(`        ${imgOut}.draw_rectangle(_rx_${v}_${idx}, _ry_${v}_${idx}, _rw_${v}_${idx}, _rh_${v}_${idx}, color=${strokeColorExpr}, thickness=${thick})`);
          } else if (layer.type === 'circle') {
            const baseStroke: [number, number, number] = resolveDrawingRgbTuple(layer.color, [255, 255, 0]);
            const baseFill: [number, number, number] = resolveDrawingRgbTuple(layer.fillColor, [255, 255, 0]);
            const thick = Math.max(1, Math.min(6, Math.round(layer.thickness)));
            let strokeColorExpr = `(${baseStroke[0]}, ${baseStroke[1]}, ${baseStroke[2]})`;
            let fillColorExpr = `(${baseFill[0]}, ${baseFill[1]}, ${baseFill[2]})`;
            if (layerHasRules) {
              const sVar = `_sc_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'circle', 'primary', baseStroke, sVar, baseRuleVars, '        '));
              strokeColorExpr = sVar;
              if (layer.fill) {
                const fVar = `_fc_${v}_${idx}`;
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'circle', 'primary', baseFill, fVar, baseRuleVars, '        '));
                fillColorExpr = fVar;
              }
            }
            body.push(`        _cx_${v}_${idx} = int(${Math.round(layer.cx)} * _sx_${v})`);
            body.push(`        _cy_${v}_${idx} = int(${Math.round(layer.cy)} * _sy_${v})`);
            body.push(`        _cr_${v}_${idx} = max(1, int(${Math.round(layer.r)} * _sa_${v}))`);
            if (layer.fill) {
              body.push(`        ${imgOut}.draw_circle(_cx_${v}_${idx}, _cy_${v}_${idx}, _cr_${v}_${idx}, color=${fillColorExpr}, fill=True)`);
            }
            body.push(`        ${imgOut}.draw_circle(_cx_${v}_${idx}, _cy_${v}_${idx}, _cr_${v}_${idx}, color=${strokeColorExpr}, thickness=${thick})`);
          } else if (layer.type === 'line') {
            const baseStroke: [number, number, number] = resolveDrawingRgbTuple(layer.color, [255, 255, 255]);
            const thick = Math.max(1, Math.min(6, Math.round(layer.thickness)));
            let strokeColorExpr = `(${baseStroke[0]}, ${baseStroke[1]}, ${baseStroke[2]})`;
            if (layerHasRules) {
              const sVar = `_sc_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'line', 'primary', baseStroke, sVar, baseRuleVars, '        '));
              strokeColorExpr = sVar;
            }
            body.push(`        ${imgOut}.draw_line(int(${Math.round(layer.x1)} * _sx_${v}), int(${Math.round(layer.y1)} * _sy_${v}), int(${Math.round(layer.x2)} * _sx_${v}), int(${Math.round(layer.y2)} * _sy_${v}), color=${strokeColorExpr}, thickness=${thick})`);
          } else if (layer.type === 'freehand' && layer.points.length >= 2) {
            const baseStroke: [number, number, number] = resolveDrawingRgbTuple(layer.color, [255, 255, 0]);
            const thick = Math.max(1, Math.min(6, Math.round(layer.thickness)));
            let strokeColorExpr = `(${baseStroke[0]}, ${baseStroke[1]}, ${baseStroke[2]})`;
            if (layerHasRules) {
              const sVar = `_sc_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'freehand', 'primary', baseStroke, sVar, baseRuleVars, '        '));
              strokeColorExpr = sVar;
            }
            const ptsPy = layer.points.slice(0, 64).map(([px, py]) => `(int(${Math.round(px)} * _sx_${v}), int(${Math.round(py)} * _sy_${v}))`).join(', ');
            body.push(`        _pts_${v}_${idx} = [${ptsPy}]`);
            if (layer.closed && layer.fill && layer.points.length >= 3) {
              const baseFill: [number, number, number] = resolveDrawingRgbTuple(layer.fillColor, [255, 255, 0]);
              let fillColorExpr = `(${baseFill[0]}, ${baseFill[1]}, ${baseFill[2]})`;
              if (layerHasRules) {
                const fVar = `_fc_${v}_${idx}`;
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'freehand', 'primary', baseFill, fVar, baseRuleVars, '        '));
                fillColorExpr = fVar;
              }
              body.push(`        _ymin = max(0, min(p[1] for p in _pts_${v}_${idx}))`);
              body.push(`        _ymax = min(${imgOut}.height() - 1, max(p[1] for p in _pts_${v}_${idx}))`);
              body.push(`        for _sy in range(_ymin, _ymax + 1):`);
              body.push(`            _xs = []`);
              body.push(`            for _j in range(len(_pts_${v}_${idx})):`);
              body.push(`                _x1, _y1 = _pts_${v}_${idx}[_j]`);
              body.push(`                _x2, _y2 = _pts_${v}_${idx}[(_j + 1) % len(_pts_${v}_${idx})]`);
              body.push(`                if (_y1 <= _sy < _y2) or (_y2 <= _sy < _y1):`);
              body.push(`                    _xs.append(max(0, min(${imgOut}.width() - 1, int(_x1 + (_sy - _y1) * (_x2 - _x1) / (_y2 - _y1)))))`);
              body.push(`            _xs.sort()`);
              body.push(`            for _k in range(0, len(_xs) - 1, 2):`);
              body.push(`                ${imgOut}.draw_line(_xs[_k], _sy, _xs[_k + 1], _sy, color=${fillColorExpr}, thickness=1)`);
            }
            body.push(`        for _i in range(len(_pts_${v}_${idx}) - 1):`);
            body.push(`            ${imgOut}.draw_line(_pts_${v}_${idx}[_i][0], _pts_${v}_${idx}[_i][1], _pts_${v}_${idx}[_i + 1][0], _pts_${v}_${idx}[_i + 1][1], color=${strokeColorExpr}, thickness=${thick})`);
            if (layer.closed) {
              body.push(`        ${imgOut}.draw_line(_pts_${v}_${idx}[-1][0], _pts_${v}_${idx}[-1][1], _pts_${v}_${idx}[0][0], _pts_${v}_${idx}[0][1], color=${strokeColorExpr}, thickness=${thick})`);
            }
          } else if (layer.type === 'detections') {
            const baseRgb: [number, number, number] = resolveDrawingRgbTuple(layer.color, [0, 255, 136]);
            const thick = Math.max(1, Math.min(5, Math.round(layer.thickness)));
            const fScale = Math.max(1, Math.min(4, Math.round(layer.fontSize)));
            const sArg = fScale > 1 ? `, scale=${fScale}` : '';
            body.push(`        for _d in boxes:`);
            body.push(`            _r, _dl, _ds = None, "", None`);
            body.push(`            if isinstance(_d, dict):`);
            body.push(`                _r = _d.get("rect") or (_d.get("x"), _d.get("y"), _d.get("w"), _d.get("h"))`);
            body.push(`                _dl = str(_d.get("label") or _d.get("class") or _d.get("name") or _d.get("payload") or (("ID:%s" % _d.get("id")) if _d.get("id") is not None else ""))`);
            body.push(`                _ds = _d.get("score") if _d.get("score") is not None else _d.get("confidence")`);
            body.push(`            elif hasattr(_d, "rect"):`);
            body.push(`                _r = _d.rect()`);
            body.push(`            elif isinstance(_d, (list, tuple)) and len(_d) >= 4:`);
            body.push(`                _r = _d`);
            body.push(`            if _r and len(_r) >= 4 and _r[0] is not None and _r[1] is not None and _r[2] is not None and _r[3] is not None:`);
            body.push(`                _rx, _ry, _rw, _rh = int(_r[0]), int(_r[1]), max(1, int(_r[2])), max(1, int(_r[3]))`);
            let boxColExpr = `(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]})`;
            let txtColExpr = boxColExpr;
            let detVarsForLabel: ColorRuleMicroPythonVars | null = null;
            if (layerHasRules) {
              const lblV = `_db_lbl_${v}_${idx}`;
              const scRawV = `_db_sraw_${v}_${idx}`;
              const scV = `_db_sc_${v}_${idx}`;
              const pctV = `_db_pct_${v}_${idx}`;
              const cxV = `_db_cx_${v}_${idx}`;
              const cyV = `_db_cy_${v}_${idx}`;
              const areaV = `_db_area_${v}_${idx}`;
              const bColV = `_db_col_${v}_${idx}`;
              const tColV = `_dt_col_${v}_${idx}`;
              body.push(`                ${lblV} = _dl if _dl else label`);
              body.push(`                try:`);
              body.push(`                    ${scRawV} = float(_ds) if _ds is not None else score`);
              body.push(`                except Exception:`);
              body.push(`                    ${scRawV} = score`);
              body.push(`                ${scV} = (${scRawV} / 100.0) if ${scRawV} > 1.0 else ${scRawV}`);
              body.push(`                ${pctV} = ${scRawV} if ${scRawV} > 1.0 else (${scRawV} * 100.0)`);
              body.push(`                ${cxV} = _rx + (_rw / 2.0)`);
              body.push(`                ${cyV} = _ry + (_rh / 2.0)`);
              body.push(`                ${areaV} = _rw * _rh`);
              const detVars: ColorRuleMicroPythonVars = {
                ...baseRuleVars,
                label: lblV,
                score: scV,
                pct: pctV,
                w: '_rw',
                h: '_rh',
                area: areaV,
                x: '_rx',
                y: '_ry',
                cx: cxV,
                cy: cyV,
              };
              detVarsForLabel = detVars;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'detections', 'box', baseRgb, bColV, detVars, '                '));
              boxColExpr = bColV;
              if (layer.showLabel) {
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'detections', 'text', baseRgb, tColV, detVars, '                '));
                txtColExpr = tColV;
              }
            }
            if (layer.drawMode === 'box') {
              body.push(`                ${imgOut}.draw_rectangle(_rx, _ry, _rw, _rh, color=${boxColExpr}, thickness=${thick})`);
            } else if (layer.drawMode === 'corners') {
              body.push(`                _cl = max(4, min(_rw, _rh) // 4)`);
              body.push(`                ${imgOut}.draw_line(_rx, _ry, _rx + _cl, _ry, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx, _ry, _rx, _ry + _cl, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry, _rx + _rw - _cl, _ry, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry, _rx + _rw, _ry + _cl, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx, _ry + _rh, _rx + _cl, _ry + _rh, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx, _ry + _rh, _rx, _ry + _rh - _cl, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry + _rh, _rx + _rw - _cl, _ry + _rh, color=${boxColExpr}, thickness=${thick})`);
              body.push(`                ${imgOut}.draw_line(_rx + _rw, _ry + _rh, _rx + _rw, _ry + _rh - _cl, color=${boxColExpr}, thickness=${thick})`);
            } else {
              body.push(`                ${imgOut}.draw_cross(_rx + _rw // 2, _ry + _rh // 2, color=${boxColExpr}, size=5)`);
            }
            if (layer.showLabel) {
              const hasDetLabelOverride = Boolean(layer.colorRules?.some((r) => r.target === 'label'));
              if (hasDetLabelOverride && detVarsForLabel) {
                const defaultDetLabelExpr = `(("%s %.0f%%" % (_dl, ${detVarsForLabel.pct})) if _ds is not None else _dl).strip() if (_dl or _ds is not None) else ""`;
                body.push(...compileLabelOverrideRulesToMicroPython(layer.colorRules, 'detections', '_dt', detVarsForLabel, defaultDetLabelExpr, '                ', 32));
                body.push(`                if _dt:`);
                body.push(`                    ${imgOut}.draw_string(_rx, max(0, _ry - ${10 * fScale}), _dt[:32], color=${txtColExpr}${sArg})`);
              } else {
                body.push(`                if _dl or _ds is not None:`);
                body.push(`                    try:`);
                body.push(`                        _dt = (("%s %.0f%%" % (_dl, float(_ds) * 100.0)) if (_ds is not None and float(_ds) <= 1.0) else (("%s %.0f%%" % (_dl, float(_ds))) if _ds is not None else _dl)).strip()`);
                body.push(`                    except Exception:`);
                body.push(`                        _dt = _dl`);
                body.push(`                    if _dt:`);
                body.push(`                        ${imgOut}.draw_string(_rx, max(0, _ry - ${10 * fScale}), _dt[:32], color=${txtColExpr}${sArg})`);
              }
            }
          } else if (layer.type === 'keypoints') {
            const baseKpt: [number, number, number] = resolveDrawingRgbTuple(layer.color, [56, 189, 248]);
            const baseLine: [number, number, number] = resolveDrawingRgbTuple(layer.lineColor, [56, 189, 248]);
            const rad = Math.max(1, Math.min(10, Math.round(layer.radius)));
            const minScore = Math.max(0, Math.min(1, Number(layer.minScore ?? 0.35)));
            let kptColExpr = `(${baseKpt[0]}, ${baseKpt[1]}, ${baseKpt[2]})`;
            let lineColExpr = `(${baseLine[0]}, ${baseLine[1]}, ${baseLine[2]})`;
            if (layerHasRules) {
              const kVar = `_kc_${v}_${idx}`;
              const lVar = `_klc_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'keypoints', 'primary', baseKpt, kVar, baseRuleVars, '        '));
              kptColExpr = kVar;
              if (layer.drawSkeleton) {
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'keypoints', 'primary', baseLine, lVar, baseRuleVars, '        '));
                lineColExpr = lVar;
              }
            }
            body.push(`        _kpts_${v}_${idx} = []`);
            body.push(`        for _kp in keypoints:`);
            body.push(`            if isinstance(_kp, dict) and "x" in _kp and "y" in _kp:`);
            body.push(`                _ksc = float(_kp.get("score", 1.0)) if _kp.get("score") is not None else 1.0`);
            body.push(`                _kpts_${v}_${idx}.append((int(_kp["x"]), int(_kp["y"]), _ksc))`);
            body.push(`            elif isinstance(_kp, (list, tuple)) and len(_kp) >= 2:`);
            body.push(`                _ksc = float(_kp[2]) if len(_kp) >= 3 else 1.0`);
            body.push(`                _kpts_${v}_${idx}.append((int(_kp[0]), int(_kp[1]), _ksc))`);
            if (layer.drawSkeleton) {
              if (layer.skeletonPreset !== 'sequential') {
                body.push(`        _edges_${v}_${idx} = _POSE_EDGES_MAP.get(${pyStr(layer.skeletonPreset)}, _POSE_EDGES)`);
                body.push(`        for (_ka, _kb) in _edges_${v}_${idx}:`);
                body.push(`            if _ka < len(_kpts_${v}_${idx}) and _kb < len(_kpts_${v}_${idx}) and _kpts_${v}_${idx}[_ka][2] >= ${minScore} and _kpts_${v}_${idx}[_kb][2] >= ${minScore}:`);
                body.push(`                ${imgOut}.draw_line(_kpts_${v}_${idx}[_ka][0], _kpts_${v}_${idx}[_ka][1], _kpts_${v}_${idx}[_kb][0], _kpts_${v}_${idx}[_kb][1], color=${lineColExpr}, thickness=1)`);
              } else {
                body.push(`        for _ki in range(len(_kpts_${v}_${idx}) - 1):`);
                body.push(`            if _kpts_${v}_${idx}[_ki][2] >= ${minScore} and _kpts_${v}_${idx}[_ki + 1][2] >= ${minScore}:`);
                body.push(`                ${imgOut}.draw_line(_kpts_${v}_${idx}[_ki][0], _kpts_${v}_${idx}[_ki][1], _kpts_${v}_${idx}[_ki + 1][0], _kpts_${v}_${idx}[_ki + 1][1], color=${lineColExpr}, thickness=1)`);
              }
            }
            body.push(`        for _px, _py, _psc in _kpts_${v}_${idx}:`);
            body.push(`            if _psc >= ${minScore}:`);
            body.push(`                ${imgOut}.draw_circle(_px, _py, ${rad}, color=${kptColExpr}, fill=True)`);
          } else if (layer.type === 'mask') {
            if (maskIn !== 'None') {
              const baseMask: [number, number, number] = resolveDrawingRgbTuple(layer.color, [34, 211, 238]);
              const mThresh = Math.max(1, Math.min(255, Math.round(layer.threshold)));
              const mLabLo = Math.max(0, Math.min(100, Math.round((mThresh * 100) / 255)));
              let maskColExpr = `(${baseMask[0]}, ${baseMask[1]}, ${baseMask[2]})`;
              if (layerHasRules) {
                const mVar = `_mc_${v}_${idx}`;
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'mask', 'primary', baseMask, mVar, baseRuleVars, '        '));
                maskColExpr = mVar;
              }
              body.push(`        if ${maskIn} is not None:`);
              body.push(`            _msx_${v}_${idx} = ${imgOut}.width() / max(1, ${maskIn}.width())`);
              body.push(`            _msy_${v}_${idx} = ${imgOut}.height() / max(1, ${maskIn}.height())`);
              body.push(`            _mth_${v}_${idx} = [(${mThresh}, 255)] if ${maskIn}.bpp() == 1 else [(${mLabLo}, 100, -128, 127, -128, 127)]`);
              body.push(`            for _mb in ${maskIn}.find_blobs(_mth_${v}_${idx}, pixels_threshold=16, merge=True):`);
              body.push(`                _mx, _my, _mw, _mh = _mb.rect()`);
              body.push(`                _dx, _dy = int(_mx * _msx_${v}_${idx}), int(_my * _msy_${v}_${idx})`);
              body.push(`                _dw, _dh = max(1, int(_mw * _msx_${v}_${idx})), max(1, int(_mh * _msy_${v}_${idx}))`);
              if (layer.opacity >= 0.5) {
                body.push(`                ${imgOut}.draw_rectangle(_dx, _dy, _dw, _dh, color=${maskColExpr}, fill=True)`);
              } else if (layer.drawOutline) {
                body.push(`                ${imgOut}.draw_rectangle(_dx, _dy, _dw, _dh, color=${maskColExpr}, thickness=1)`);
              }
              if (layer.drawOutline && layer.opacity >= 0.5) {
                body.push(`                ${imgOut}.draw_rectangle(_dx, _dy, _dw, _dh, color=(255, 255, 255), thickness=1)`);
              }
            }
          } else if (layer.type === 'text') {
            const baseTxt: [number, number, number] = resolveDrawingRgbTuple(layer.color, [255, 255, 255]);
            const baseBg: [number, number, number] = resolveDrawingRgbTuple(layer.bgColor, [0, 0, 0]);
            const fScale = Math.max(1, Math.min(5, Math.round(layer.fontSize)));
            const pad = Math.max(0, Math.min(12, Math.round(layer.padding)));
            const charW = 8 * fScale;
            const lineH = 10 * fScale + pad * 2;
            const sArg = fScale > 1 ? `, scale=${fScale}` : '';
            const compiledExpr = compileTemplateToMicroPython(
              layer.text,
              hasAnyColorRules || hasExtendedTemplateVars ? baseRuleVars : undefined
            );
            let txtColExpr = `(${baseTxt[0]}, ${baseTxt[1]}, ${baseTxt[2]})`;
            let bgColExpr = `(${baseBg[0]}, ${baseBg[1]}, ${baseBg[2]})`;
            if (layerHasRules) {
              const tVar = `_tc_${v}_${idx}`;
              const bVar = `_tbg_${v}_${idx}`;
              body.push(...compileColorRulesToMicroPython(layer.colorRules, 'text', 'text', baseTxt, tVar, baseRuleVars, '        '));
              txtColExpr = tVar;
              if (!layer.bgTransparent) {
                body.push(...compileColorRulesToMicroPython(layer.colorRules, 'text', 'bg', baseBg, bVar, baseRuleVars, '        '));
                bgColExpr = bVar;
              }
            }
            const hasTextLabelOverride = Boolean(layer.colorRules?.some((r) => r.target === 'label'));
            if (hasTextLabelOverride) {
              body.push(...compileLabelOverrideRulesToMicroPython(layer.colorRules, 'text', `_txt_${v}_${idx}`, baseRuleVars, compiledExpr, '        ', 48));
            } else {
              body.push(`        try:`);
              body.push(`            _txt_${v}_${idx} = str(${compiledExpr})[:48]`);
              body.push(`        except Exception:`);
              body.push(`            _txt_${v}_${idx} = ""`);
            }
            body.push(`        if _txt_${v}_${idx}:`);
            body.push(`            _tx_${v}_${idx} = max(0, min(max(0, ${imgOut}.width() - ${charW}), int(${Math.round(layer.x)} * _sx_${v})))`);
            body.push(`            _ty_${v}_${idx} = max(0, min(max(0, ${imgOut}.height() - ${10 * fScale}), int(${Math.round(layer.y)} * _sy_${v})))`);
            if (!layer.bgTransparent) {
              body.push(`            _tw_${v}_${idx} = min(${imgOut}.width() - max(0, _tx_${v}_${idx} - ${pad}), len(_txt_${v}_${idx}) * ${charW} + ${pad * 2})`);
              body.push(`            ${imgOut}.draw_rectangle(max(0, _tx_${v}_${idx} - ${pad}), max(0, _ty_${v}_${idx} - ${Math.max(1, Math.floor(pad / 2))}), max(1, _tw_${v}_${idx}), ${lineH}, color=${bgColExpr}, fill=True)`);
            }
            body.push(`            ${imgOut}.draw_string(_tx_${v}_${idx}, _ty_${v}_${idx}, _txt_${v}_${idx}, color=${txtColExpr}${sArg})`);
            if (layer.fontWeight === 'bold') {
              body.push(`            ${imgOut}.draw_string(min(${imgOut}.width() - 1, _tx_${v}_${idx} + 1), _ty_${v}_${idx}, _txt_${v}_${idx}, color=${txtColExpr}${sArg})`);
            }
          }
        });
        if (!emittedDraw) {
          body.push(`        pass`);
        } else if (hasBlockingFrameSource) {
          body.push(`        if ${imgOut} is not draw_canvas_${v}:`);
          body.push(`            try:`);
          body.push(`                sensor.flush()`);
          body.push(`            except Exception:`);
          body.push(`                pass`);
        }
        break;
      }

      // --- PERIPHERALS & COMM ---
      case 'sd_card_storage': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const saveTrig = resolveInput(node.id, 'trigger', 'frame_idx % 30 == 0');
        body.push(`    if ${imgIn} is not None and bool(${saveTrig}):`);
        body.push(`        try:`);
        body.push(
          `            ${imgIn}.save(${pyStr(node.params.filepath ?? '/sd/capture.jpg')}, quality=${pyNum(node.params.quality, 85)})`
        );
        body.push(`        except Exception as _sd_err:`);
        body.push(`            print("SD save error:", _sd_err)`);
        break;
      }
      case 'mjpeg_recorder': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const recTrig = resolveInput(node.id, 'record', 'True');
        const maxFrames = pyNum(node.params.maxFrames, 300);
        const qual = pyNum(node.params.quality, 80);
        body.push(`    if ${imgIn} is not None and bool(${recTrig}) and mjpeg_frames_${v} < ${maxFrames}:`);
        body.push(`        try:`);
        body.push(`            if mjpeg_${v} is None:`);
        body.push(`                mjpeg_${v} = mjpeg.Mjpeg(${pyStr(node.params.filepath ?? '/sd/clip.mjpeg')})`);
        body.push(`            mjpeg_${v}.add_frame(${imgIn}, quality=${qual})`);
        body.push(`            mjpeg_frames_${v} += 1`);
        body.push(`            if mjpeg_frames_${v} >= ${maxFrames}:`);
        body.push(`                mjpeg_${v}.close(clock.fps())`);
        body.push(`        except Exception as _mjpeg_err:`);
        body.push(`            print("MJPEG record error:", _mjpeg_err)`);
        break;
      }
      case 'sd_card_mount': {
        const dataIn = resolveInput(node.id, 'log_data', 'False');
        body.push(`    if bool(${dataIn}) and frame_idx % 15 == 0:`);
        body.push(`        try:`);
        body.push(`            with open(sd_csv_${v}, "a") as _f:`);
        body.push(`                _f.write("%d,%.1f,%s\\n" % (frame_idx, clock.fps(), str(${dataIn})))`);
        body.push(`        except Exception as _sd_err:`);
        body.push(`            print("SD CSV log error:", _sd_err)`);
        break;
      }
      case 'usb_vcp_debug': {
        const dataIn = resolveInput(node.id, 'data', '{"frame": frame_idx, "fps": round(clock.fps(), 1)}');
        const fmt = sanitizeComment(node.params.format ?? 'JSON') || 'JSON';
        const baud = pyNum(node.params.baudRate, 115200);
        body.push(`    # USB VCP CDC telemetry (${baud} bps, ${fmt})`);
        if (fmt === 'JSON') {
          body.push(`    print(ujson.dumps(${dataIn}))`);
        } else {
          body.push(`    print("VCP:", ${dataIn})`);
        }
        break;
      }
      case 'uart_serial': {
        const txIn = resolveInput(node.id, 'tx_data', 'None');
        const rxOut = outVar(node.id, 'rx_data');
        body.push(`    ${rxOut} = ""`);
        body.push(`    try:`);
        body.push(`        if ${txIn} is not None:`);
        body.push(`            uart_${v}.write(str(${txIn}) + "\\r\\n")`);
        body.push(`        if uart_${v}.any():`);
        body.push(`            ${rxOut} = uart_${v}.readline().decode("utf-8", "ignore").strip()`);
        body.push(`    except Exception:`);
        body.push(`        ${rxOut} = ""`);
        break;
      }
      case 'i2c_sensor': {
        const out = outVar(node.id, 'reading');
        body.push(`    try:`);
        body.push(`        ${out} = i2c_${v}.readfrom(i2c_addr_${v}, 2)[0]`);
        body.push(`    except Exception:`);
        body.push(`        ${out} = -1`);
        break;
      }
      case 'spi_device': {
        const txIn = resolveInput(node.id, 'tx', 'b"\\x00"');
        const rxOut = outVar(node.id, 'rx');
        body.push(`    _spi_tx_${v} = ${txIn}`);
        body.push(`    ${rxOut} = b""`);
        body.push(`    if _spi_tx_${v} is not None:`);
        body.push(`        try:`);
        body.push(`            _tx_b_${v} = _spi_tx_${v} if isinstance(_spi_tx_${v}, (bytes, bytearray)) else str(_spi_tx_${v}).encode()[:32]`);
        body.push(`            if len(_tx_b_${v}) == 0:`);
        body.push(`                _tx_b_${v} = b"\\x00"`);
        body.push(`            _rx_b_${v} = bytearray(len(_tx_b_${v}))`);
        body.push(`            spi_${v}.write_readinto(_tx_b_${v}, _rx_b_${v})`);
        body.push(`            ${rxOut} = bytes(_rx_b_${v})`);
        body.push(`        except Exception:`);
        body.push(`            ${rxOut} = b""`);
        break;
      }
      case 'can_bus': {
        const txIn = resolveInput(node.id, 'tx_msg', 'None');
        const rxOut = outVar(node.id, 'rx_msg');
        body.push(`    ${rxOut} = None`);
        body.push(`    try:`);
        body.push(`        if ${txIn} is not None:`);
        body.push(`            can_${v}.send(str(${txIn}).encode()[:8], can_id_${v})`);
        body.push(`        if can_${v}.any(0):`);
        body.push(`            ${rxOut} = can_${v}.recv(0)`);
        body.push(`    except Exception:`);
        body.push(`        ${rxOut} = None`);
        break;
      }

      // --- GPIO & HARDWARE ---
      case 'onboard_led': {
        const stateIn = resolveInput(node.id, 'state', 'False');
        const activeHigh = node.params.activeHigh !== false;
        body.push(`    led_${v}.value(${activeHigh ? '1' : '0'} if bool(${stateIn}) else ${activeHigh ? '0' : '1'})`);
        break;
      }
      case 'push_button': {
        const out = outVar(node.id, 'pressed');
        const pullUp = String(node.params.pullMode ?? 'PULL_DOWN') === 'PULL_UP';
        const debounceMs = Math.max(0, pyNum(node.params.debounceMs, 30));
        const isToggle = String(node.params.triggerMode ?? 'momentary') === 'toggle';
        body.push(`    _raw_${v} = (btn_${v}.value() == ${pullUp ? '0' : '1'})`);
        body.push(`    _now_${v} = time.ticks_ms()`);
        body.push(`    if _raw_${v} != btn_raw_${v}:`);
        body.push(`        btn_raw_${v} = _raw_${v}`);
        body.push(`        btn_t_${v} = _now_${v}`);
        body.push(`    if time.ticks_diff(_now_${v}, btn_t_${v}) >= ${debounceMs} and btn_stable_${v} != btn_raw_${v}:`);
        body.push(`        btn_stable_${v} = btn_raw_${v}`);
        if (isToggle) {
          body.push(`        if btn_stable_${v}:`);
          body.push(`            btn_latched_${v} = not btn_latched_${v}`);
          body.push(`    ${out} = btn_latched_${v}`);
        } else {
          body.push(`    ${out} = btn_stable_${v}`);
        }
        break;
      }
      case 'pwm_buzzer': {
        const trigIn = resolveInput(node.id, 'enable', 'False');
        const duty = Math.max(0, Math.min(100, pyNum(node.params.dutyPct, 50)));
        body.push(`    pwm_ch_${v}.pulse_width_percent(${duty} if bool(${trigIn}) else 0)`);
        break;
      }
      case 'servo_controller': {
        const angIn = resolveInput(node.id, 'angle', '0.0');
        const minDeg = pyNum(node.params.minDeg, -90);
        const maxDeg = pyNum(node.params.maxDeg, 90);
        body.push(`    _ang_${v} = max(${minDeg}, min(${maxDeg}, float(${angIn})))`);
        body.push(`    _duty_${v} = 5.0 + ((_ang_${v} - (${minDeg})) / (${Math.max(1, maxDeg - minDeg)})) * 5.0`);
        body.push(`    servo_ch_${v}.pulse_width_percent(_duty_${v})`);
        break;
      }
      case 'gpio_pin': {
        const mode = String(node.params.mode ?? 'OUT_PP').replace(/[^A-Z0-9_]/g, '') || 'OUT_PP';
        const stateOut = outVar(node.id, 'state');
        if (mode === 'IN') {
          body.push(`    ${stateOut} = bool(gpio_${v}.value())`);
        } else {
          const levelIn = resolveInput(node.id, 'level', 'False');
          body.push(`    gpio_${v}.value(1 if bool(${levelIn}) else 0)`);
          body.push(`    ${stateOut} = bool(${levelIn})`);
        }
        break;
      }
      case 'adc_input': {
        const out = outVar(node.id, 'voltage');
        // STM32 pyb.ADC.read() always yields 12-bit 0..4095 regardless of display resolutionBits
        const resBits = Math.max(8, Math.min(12, Math.round(pyNum(node.params.resolutionBits, 12))));
        const shift = 12 - resBits;
        const maxCode = (1 << resBits) - 1;
        if (shift > 0) {
          body.push(`    ${out} = int(((adc_${v}.read() >> ${shift}) * 3300) / ${maxCode})`);
        } else {
          body.push(`    ${out} = int((adc_${v}.read() * 3300) / 4095)`);
        }
        break;
      }
      case 'dac_output': {
        const valIn = resolveInput(node.id, 'value', '0');
        const maxVal = pyNum(node.params.bits, 12) === 8 ? 255 : 4095;
        body.push(`    dac_${v}.write(max(0, min(${maxVal}, int(${valIn}))))`);
        break;
      }

      // --- LOGIC & CONTROL ---
      case 'decision_logic': {
        const detIn = resolveInput(node.id, 'detections', '[]');
        const btnIn = resolveInput(node.id, 'button', 'False');
        const rawCondText = String(node.params.condition ?? '').trim();
        const isSafeCond = (() => {
          if (!rawCondText || /[\r\n;#\\]/.test(rawCondText)) return false;
          if (/[^\x20-\x7E]/.test(rawCondText)) return false;
          if (/\b(import|exec|eval|open|__import__|lambda|def|class|del|raise|yield)\b/.test(rawCondText)) return false;
          let depthParen = 0;
          let depthBracket = 0;
          let inQuote: string | null = null;
          for (let i = 0; i < rawCondText.length; i++) {
            const ch = rawCondText[i];
            if (inQuote) {
              if (ch === inQuote) inQuote = null;
              continue;
            }
            if (ch === '"' || ch === "'") {
              inQuote = ch;
            } else if (ch === '(') depthParen++;
            else if (ch === ')') {
              depthParen--;
              if (depthParen < 0) return false;
            } else if (ch === '[') depthBracket++;
            else if (ch === ']') {
              depthBracket--;
              if (depthBracket < 0) return false;
            }
          }
          return !inQuote && depthParen === 0 && depthBracket === 0;
        })();
        const condRaw = isSafeCond ? rawCondText : 'len(detections) > 0';
        const minArea = Math.max(0, pyNum(node.params.minArea, 0));
        const sdOut = outVar(node.id, 'sd_log');
        const dispOut = outVar(node.id, 'display_out');
        const vcpOut = outVar(node.id, 'vcp_tx');
        const alarmOut = outVar(node.id, 'alarm_out');
        body.push(`    _raw_dets_${v} = ${detIn} if isinstance(${detIn}, (list, tuple)) else []`);
        body.push(`    detections = [d for d in _raw_dets_${v} if not isinstance(d, dict) or d.get("area", ${minArea}) >= ${minArea}]`);
        const hasButtonWire = incomingByPort.has(`${node.id}:button`);
        const condUsesButton = /\bbutton_pressed\b/.test(condRaw);
        body.push(`    button_pressed = bool(${btnIn})`);
        if (hasButtonWire && !condUsesButton) {
          body.push(`    _cond_${v} = bool((${condRaw}) or button_pressed)`);
        } else {
          body.push(`    _cond_${v} = bool(${condRaw})`);
        }
        body.push(`    ${sdOut} = _cond_${v}`);
        body.push(`    ${dispOut} = {"active": _cond_${v}, "count": len(detections), "fps": round(clock.fps(), 1)}`);
        body.push(`    ${vcpOut} = {"frame": frame_idx, "active": _cond_${v}, "count": len(detections), "fps": round(clock.fps(), 1)}`);
        body.push(`    ${alarmOut} = _cond_${v} and ${pyBool(node.params.alertOnMatch, true)}`);
        break;
      }
      case 'pid_controller': {
        const errIn = resolveInput(node.id, 'error', '0.0');
        const out = outVar(node.id, 'output');
        const kp = pyNum(node.params.kp, 0.45);
        const ki = pyNum(node.params.ki, 0.02);
        const kd = pyNum(node.params.kd, 0.12);
        const sp = pyNum(node.params.setpoint, 0.0);
        const lim = pyNum(node.params.outLimit, 90.0);
        body.push(`    _now_${v} = time.ticks_ms()`);
        body.push(`    _dt_${v} = max(0.001, time.ticks_diff(_now_${v}, pid_t_${v}) / 1000.0)`);
        body.push(`    pid_t_${v} = _now_${v}`);
        body.push(`    _e_${v} = (${sp}) - float(${errIn})`);
        body.push(`    pid_i_${v} = max(-${lim}, min(${lim}, pid_i_${v} + _e_${v} * _dt_${v}))`);
        body.push(`    _d_${v} = (_e_${v} - pid_prev_${v}) / _dt_${v}`);
        body.push(`    pid_prev_${v} = _e_${v}`);
        body.push(`    ${out} = max(-${lim}, min(${lim}, (${kp}) * _e_${v} + (${ki}) * pid_i_${v} + (${kd}) * _d_${v}))`);
        break;
      }
      case 'timer_trigger': {
        const out = outVar(node.id, 'tick');
        const intervalMs = pyNum(node.params.intervalMs, 1000);
        body.push(`    _now_${v} = time.ticks_ms()`);
        body.push(`    ${out} = time.ticks_diff(_now_${v}, last_tick_${v}) >= ${intervalMs}`);
        body.push(`    if ${out}:`);
        body.push(`        last_tick_${v} = _now_${v}`);
        break;
      }
      case 'threshold_comparator': {
        const valIn = resolveInput(node.id, 'value', '0');
        const out = outVar(node.id, 'triggered');
        const opRaw = String(node.params.operator ?? '>');
        const safeOp = ['>', '>=', '<', '<=', '==', '!='].includes(opRaw) ? opRaw : '>';
        const thresh = pyNum(node.params.threshold, 1);
        const hyst = Math.max(0, pyNum(node.params.hysteresis, 0));
        body.push(`    _val_${v} = float(${valIn})`);
        if (hyst > 0 && (safeOp === '>' || safeOp === '>=')) {
          body.push(`    if not cmp_state_${v}:`);
          body.push(`        cmp_state_${v} = (_val_${v} ${safeOp} (${thresh} + ${hyst}))`);
          body.push(`    elif _val_${v} < (${thresh} - ${hyst}):`);
          body.push(`        cmp_state_${v} = False`);
          body.push(`    ${out} = cmp_state_${v}`);
        } else if (hyst > 0 && (safeOp === '<' || safeOp === '<=')) {
          body.push(`    if not cmp_state_${v}:`);
          body.push(`        cmp_state_${v} = (_val_${v} ${safeOp} (${thresh} - ${hyst}))`);
          body.push(`    elif _val_${v} > (${thresh} + ${hyst}):`);
          body.push(`        cmp_state_${v} = False`);
          body.push(`    ${out} = cmp_state_${v}`);
        } else {
          body.push(`    cmp_state_${v} = (_val_${v} ${safeOp} ${thresh})`);
          body.push(`    ${out} = cmp_state_${v}`);
        }
        break;
      }
      case 'signal_latch': {
        const trigIn = resolveInput(node.id, 'trigger', 'False');
        const out = outVar(node.id, 'active');
        const holdMs = pyNum(node.params.holdMs, 1500);
        body.push(`    _now_${v} = time.ticks_ms()`);
        body.push(`    if bool(${trigIn}):`);
        body.push(`        latch_until_${v} = time.ticks_add(_now_${v}, ${holdMs})`);
        body.push(`    ${out} = (time.ticks_diff(latch_until_${v}, _now_${v}) > 0)`);
        break;
      }
      default:
        body.push(`    pass`);
        break;
    }

    const range = pushLines(body);
    const existing = nodeLineRanges[node.id];
    nodeLineRanges[node.id] = {
      start: range.start,
      end: range.end,
      initStart: existing?.initStart,
      initEnd: existing?.initEnd,
    };
  }

  const hasDisplayOverlay = nodes.some(
    (n) => n.type === 'lcd_display' || n.type === 'osd_annotator' || n.type === 'custom_drawing'
  );
  if (hasDisplayOverlay && hasBlockingFrameSource) {
    lines.push('    try:');
    lines.push('        sensor.flush()');
    lines.push('    except Exception:');
    lines.push('        pass');
  }
  if (!hasBlockingFrameSource) {
    lines.push('    time.sleep_ms(10)');
  }

  return {
    code: lines.join('\n'),
    problems,
    isValid: !problems.some((p) => p.severity === 'error'),
    sortedNodeIds,
    nodeLineRanges,
  };
}
