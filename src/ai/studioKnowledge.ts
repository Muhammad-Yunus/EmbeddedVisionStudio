import { NODE_LIBRARY_CATALOG, NodeTemplate } from '../data/nodeCatalog';
import { isPortTypeCompatible, PORT_TYPE_META } from '../data/portCompatibility';
import {
  ConnectionMode,
  DeviceInfo,
  FlowEdge,
  FlowNode,
  GraphProblem,
  LiveFrameStats,
  LogEntry,
  PinCategory,
  Stm32PinConfig,
} from '../types/studio';

// ============================================================================
// AI Assistant Action & Context Contracts (Shared between Server & Client)
// ============================================================================

export interface AiNodeSpec {
  id: string;
  nodeType: string;
  title?: string;
  params?: Record<string, string | number | boolean>;
}

export interface AiEdgeSpec {
  sourceNodeId: string;
  sourcePortId: string;
  targetNodeId: string;
  targetPortId: string;
}

export type AiStudioAction =
  | {
      type: 'replace_flow_graph';
      title: string;
      summary: string;
      nodes: AiNodeSpec[];
      edges: AiEdgeSpec[];
    }
  | {
      type: 'add_nodes_and_edges';
      title: string;
      summary: string;
      nodes: AiNodeSpec[];
      edges: AiEdgeSpec[];
    }
  | {
      type: 'update_node_params';
      title: string;
      nodeId: string;
      params: Record<string, string | number | boolean>;
    }
  | {
      type: 'remove_nodes';
      title: string;
      nodeIds: string[];
    }
  | {
      type: 'update_pin_config';
      title: string;
      pinId: string;
      activeFunction: string;
      category: PinCategory;
    }
  | {
      type: 'send_serial';
      title: string;
      command: string;
      lineEnding?: '\r\n' | '\n' | '\r' | '';
    }
  | {
      type: 'read_serial_snapshot';
      title: string;
      maxLines?: number;
    }
  | {
      type: 'flash_deploy_main_py';
      title: string;
      rebootAfterDeploy: boolean;
    }
  | {
      type: 'run_script';
      title: string;
    }
  | {
      type: 'stop_script';
      title: string;
    }
  | {
      type: 'reset_board';
      title: string;
    }
  | {
      type: 'undo';
      title: string;
      steps?: number;
    }
  | {
      type: 'redo';
      title: string;
      steps?: number;
    }
  | {
      type: 'hardware_peripheral_io';
      title: string;
      operation: 'read_gpio' | 'write_gpio' | 'read_adc' | 'write_pwm' | 'scan_i2c' | 'list_sd';
      pin?: string;
      value?: 0 | 1;
      timer?: number;
      channel?: number;
      freqHz?: number;
      dutyPct?: number;
      bus?: number;
      path?: string;
    };

export interface AiActionExecutionRecord {
  action: AiStudioAction;
  status: 'pending' | 'executed' | 'error';
  resultMessage?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  actions?: AiActionExecutionRecord[];
  error?: string;
}

export interface StudioLiveContext {
  viewMode: string;
  connectionMode: ConnectionMode;
  deviceInfo: DeviceInfo;
  baudRate: number;
  frameStats: LiveFrameStats;
  isGraphValid: boolean;
  nodes: Array<{
    id: string;
    type: string;
    title: string;
    params: Record<string, string | number | boolean>;
  }>;
  edges: Array<{
    sourceNodeId: string;
    sourcePortId: string;
    targetNodeId: string;
    targetPortId: string;
  }>;
  problems: GraphProblem[];
  generatedCode: string;
  activePins: Array<{
    id: string;
    activeFunction: string;
    category: PinCategory;
    peripheralGroup?: string;
    liveValue?: string;
  }>;
  recentLogs: Array<{
    timestamp: string;
    channel: 'system' | 'serial';
    direction?: 'rx' | 'tx' | 'info' | 'success' | 'error';
    text: string;
  }>;
  latestReplLine: string;
  undoStack?: {
    canUndo: boolean;
    canRedo: boolean;
    undoCount: number;
    redoCount: number;
    lastUndoLabel?: string;
    lastRedoLabel?: string;
  };
}

export interface AiChatApiResponse {
  reply: string;
  actions: AiStudioAction[];
  model: string;
}

// ============================================================================
// Hardware & Knowledge Graph Specification (WeAct STM32H743 + OpenMV v4.4.1)
// ============================================================================

export const WEACT_STM32H743_HARDWARE_SPEC = `
TARGET HARDWARE: WeAct Studio STM32H743VIT6 CoreBoard V1.0 (OpenMV Firmware v4.4.1)
- MCU: ARM Cortex-M7 @ 480 MHz (Double-precision FPU, DSP SIMD, CMSIS-NN INT8 acceleration)
- Memory: 2048 KB Internal Flash, 1024 KB SRAM (512 KB AXI SRAM shared for OpenMV Framebuffer + TFLite Micro Tensor Arena, 128 KB DTCM, 64 KB ITCM), 8 MB QSPI Flash (W25Q64)
- Camera Interface (DCMI 24-pin DVP): OV5640 / OV2640 / OV7725 / OV7670 bound to PA4(HSYNC), PA6(PIXCK), PA8(XCLK), PC6(D0), PC7(D1), PE0(D2), PE1(D3), PE4(D4), PD3(D5), PE5(D6), PE6(D7), PB7(VSYNC), PB8(I2C1_SCL), PB9(I2C1_SDA).
  * IMPORTANT PIN CONFLICT RULE: PA4 is shared between DCMI_HSYNC and DAC1_OUT1; PE4/PE5 are DCMI_D4/D6; PB7 is DCMI_VSYNC; PB8/PB9 are shared with I2C1 (camera SCCB). Do NOT assign conflicting GPIO/DAC functions when camera_input is active.
- Onboard Display: 0.96" 160x80 ST7735 IPS TFT on SPI4 -> PE10(BL Active-LOW), PE11(CS/RS), PE12(SCLK), PE13(DC/GPIO), PE14(MOSI).
- MicroSD Storage (SDMMC1 4-bit): PC8(D0), PC9(D1), PC10(D2), PC11(D3), PC12(CK), PD2(CMD), mounted at /sd.
- User I/O & Actuators:
  * User Blue LED: PE3 (active high)
  * User Push Button K1: PC13 (PULL_DOWN, Active High to +3.3V; supports triggerMode='momentary' or 'toggle')
  * PWM Buzzer: PB13 (TIM1_CH1N)
  * Servo / Gimbal PWM: PB0 (TIM3_CH3, 50Hz)
  * ADC1 12-bit Native Analog Input (0–4095 -> 0–3300 mV): PA0
  * UART3 TX/RX: PD8 (TX), PD9 (RX)
  * I2C1 Bus: PB8 (SCL), PB9 (SDA)
  * FDCAN1 Bus: PD0 (RX), PD1 (TX)
  * USB OTG FS VCP Debug/REPL: PA11 (DM), PA12 (DP), PA9 (VBUS)
- OpenMV v4.4.1 Runtime Constraints:
  * Always keep TFLite models INT8 quantized for CMSIS-NN speed on STM32H743 (typical tensor arena < 380 KB).
  * Recommended framesize for real-time AI/tracking on H743: QQVGA (160x120) or QVGA (320x240); for FOMO/MobileNet/MoveNet, QQVGA or 96x96/128x128 crop_resize gives 15-45 FPS.
  * For Face Recognition (LBP) or Haar Face Detection or Canny Edges or Line Regression, GRAYSCALE pixformat is faster and required by several OpenMV DSP APIs.
`.trim();

export const INTERCONNECTION_KNOWLEDGE_GRAPH = `
FLOW GRAPH INTERCONNECTION KNOWLEDGE GRAPH (STRICT DAG & WIRE TYPING RULES):
1. Strict DAG: Execution compiles via Kahn's topological sort into 1:1 OpenMV v4.4.1 MicroPython main.py. NEVER create cycles or self-loops.
2. Strict Port Data-Type Compatibility Matrix (enforced by isPortTypeCompatible):
   - image [IMG] -> image ONLY. CRITICAL: raw OpenMV 'image' frames CANNOT connect to 'any' ports (e.g. do NOT wire image -> custom_drawing.label or usb_vcp_debug.data)!
     Valid sources: camera_input.frame, video_reader.frame, frame_grabber.frame, image_file_loader.frame, or *.annotated / *.image / *.mask / *.diff_img / *.frame_out.
     Note exact port IDs: canny_edges output port ID is "image" (NOT "edges").
   - detections [DET] -> detections OR any (object_detection.detections, face_detection.faces, blob_detector.detections, semantic_segmentation.regions, pose_estimation.keypoints, object_tracker.tracks, polygon_zone.inside_objs, apriltag_detector.tags, code_scanner.codes).
     CRITICAL: For bounding-box overlays, wire detector.detections -> custom_drawing.detections ("boxes"). For skeleton poses, wire pose_estimation.keypoints -> custom_drawing.keypoints. For segmentation masks, wire semantic_segmentation.mask -> custom_drawing.mask.
   - boolean [BOOL] -> boolean OR any (decision_logic.sd_log/alarm_out, push_button.pressed, counting_line.crossed, polygon_zone.intrusion, motion_diff.motion, threshold_comparator.triggered, signal_latch.active, timer_trigger.tick).
   - number [NUM] -> number OR any (object_tracker.count, counting_line.total, polygon_zone.in_zone, classification.confidence, object_detection.confidence, semantic_segmentation.confidence, line_regression.error_px/theta_deg, optical_flow.speed, adc_input.voltage, i2c_sensor.reading, pid_controller.output).
   - string [STR] -> string OR any (classification.class_out, object_detection.class_out, semantic_segmentation.class_out, face_recognition.identity, code_scanner.payload, decision_logic.vcp_tx, uart_serial.rx_data).
   - any [ANY] -> any ONLY (decision_logic.display_out, counting_line.stats, apriltag_detector.pose, optical_flow.vector -> usb_vcp_debug.data, sd_card_mount.log_data, uart_serial.tx_data, custom_drawing.label/value). Never wire an 'any' output into a strongly typed input like 'image', 'boolean', 'number', 'string', or 'detections'.
3. Display & Custom Drawing Architecture:
   - custom_drawing: unified overlay compositor accepting image + label(any) + value(any) + detections(boxes) + keypoints(any) + mask(image)! Supports shapes, freehand, font size/style/weight, safe expressions, skeleton topology presets + minScore filtering, and tinted mask overlays.
   - lcd_display: clean image-only SPI4 ST7735 hardware display sink (accepts image -> outputs frame_out). Always compose text/boxes/masks/keypoints in custom_drawing before routing into lcd_display.image.
4. Canonical High-Performance OpenMV 4.4.1 Pipeline Topologies:
   - [Object Detection + Custom Drawing + LCD]: camera_input(frame) -> object_detection(image -> detections, class_out, confidence) -> custom_drawing(image + detections + label + value -> image) -> lcd_display(image) & usb_vcp_debug(data)
   - [Semantic Segmentation + Mask Overlay + LCD]: camera_input(frame) -> semantic_segmentation(image -> mask, regions, class_out, confidence) -> custom_drawing(image + mask + label + value -> image) -> lcd_display(image)
   - [Pose Estimation Skeleton + Custom Drawing + LCD]: camera_input(frame) -> crop_resize(image -> image) -> pose_estimation(image -> keypoints) -> custom_drawing(image + keypoints -> image) -> lcd_display(image)
   - [Object Detection + Tracking + Line Counter]: camera_input(frame) -> image_preprocessor(image->image) -> object_detection(image -> detections, annotated) -> object_tracker(image + detections -> tracks, count, annotated) -> counting_line(image + tracks -> total, crossed, stats, annotated) -> lcd_display(image) & usb_vcp_debug(data) & pwm_buzzer(enable)
   - [Polygon Intrusion Zone Alert]: camera_input(frame) -> object_detection(image -> detections, annotated) -> polygon_zone(image + detections -> in_zone, intrusion, annotated) -> signal_latch(trigger -> active) -> pwm_buzzer(enable) & onboard_led(state) & sd_card_storage(image + trigger)
   - [Face Detection + LBP Face Recognition]: camera_input(pixformat='GRAYSCALE', frame) -> face_detection(image -> faces, annotated) -> face_recognition(image + faces -> identity, annotated) -> custom_drawing(image + label -> image) -> lcd_display(image) & usb_vcp_debug(data)
   - [Image Classification]: camera_input(frame) -> image_preprocessor(image -> image) -> classification(image -> class_out, confidence) -> custom_drawing(image + label + value -> image) -> lcd_display(image) & usb_vcp_debug(data)
   - [Autonomous Line Follower / PID Servo]: camera_input(pixformat='GRAYSCALE', frame) -> binary_threshold(image -> image) -> line_regression(image -> error_px, annotated) -> pid_controller(error -> output) -> servo_controller(angle) & lcd_display(image)
   - [AprilTag 6-DoF Robotics]: camera_input(frame) -> image_preprocessor(filter='lens_corr') -> apriltag_detector(image -> tags, pose) -> custom_drawing(image + tags -> image) -> lcd_display(image) & uart_serial(tx_data)
   - [QR/Barcode Industrial Scanner]: camera_input(frame) -> color_gamma_corr(image -> image) -> code_scanner(image -> payload, codes) -> custom_drawing(image + codes + payload -> image) -> lcd_display(image) & usb_vcp_debug(data)
`.trim();

/**
 * Dynamically compiles a compact, authoritative reference of ALL 56 OpenMV v4.4.1 blocks
 * directly from NODE_LIBRARY_CATALOG so the AI never hallucinates invalid block types or port IDs.
 */
export function serializeBlockCatalogForPrompt(): string {
  const byCategory = new Map<string, NodeTemplate[]>();
  for (const tpl of NODE_LIBRARY_CATALOG) {
    const list = byCategory.get(tpl.category) ?? [];
    list.push(tpl);
    byCategory.set(tpl.category, list);
  }

  const lines: string[] = [
    `OPENMV v4.4.1 VISUAL BLOCK LIBRARY (${NODE_LIBRARY_CATALOG.length} REAL COMPILABLE BLOCKS):`,
  ];

  for (const [cat, templates] of byCategory.entries()) {
    lines.push(`\n[${cat}]`);
    for (const t of templates) {
      const ins = t.inputs.length
        ? t.inputs.map((p) => `${p.id}:${p.dataType}`).join(', ')
        : 'none';
      const outs = t.outputs.length
        ? t.outputs.map((p) => `${p.id}:${p.dataType}`).join(', ')
        : 'none';
      const params = Object.entries(t.defaultParams)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(', ');
      const pins = t.boundPins?.length ? ` | pins:[${t.boundPins.join(',')}]` : '';
      lines.push(`- type="${t.type}" (${t.title}) | in:[${ins}] | out:[${outs}] | params:{${params}}${pins}`);
    }
  }

  return lines.join('\n');
}

export function buildStudioLiveContext(params: {
  viewMode: string;
  connectionMode: ConnectionMode;
  deviceInfo: DeviceInfo;
  baudRate: number;
  frameStats: LiveFrameStats;
  isGraphValid: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
  problems: GraphProblem[];
  generatedCode: string;
  pins: Stm32PinConfig[];
  pinLiveValues: Record<string, string>;
  logs: LogEntry[];
  latestReplLine: string;
  undoStack?: StudioLiveContext['undoStack'];
}): StudioLiveContext {
  return {
    viewMode: params.viewMode,
    connectionMode: params.connectionMode,
    deviceInfo: params.deviceInfo,
    baudRate: params.baudRate,
    frameStats: params.frameStats,
    isGraphValid: params.isGraphValid,
    nodes: params.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      params: n.params,
    })),
    edges: params.edges.map((e) => ({
      sourceNodeId: e.sourceNodeId,
      sourcePortId: e.sourcePortId,
      targetNodeId: e.targetNodeId,
      targetPortId: e.targetPortId,
    })),
    problems: params.problems.slice(0, 30),
    generatedCode: params.generatedCode.slice(0, 12000),
    activePins: params.pins
      .filter((p) => p.category !== 'unassigned' && p.category !== 'power' && p.category !== 'ground')
      .map((p) => ({
        id: p.id,
        activeFunction: p.activeFunction,
        category: p.category,
        peripheralGroup: p.peripheralGroup,
        liveValue: params.pinLiveValues[p.id],
      })),
    recentLogs: params.logs.slice(-40).map((l) => ({
      timestamp: l.timestamp,
      channel: l.channel,
      direction: l.direction,
      text: l.text.slice(0, 300),
    })),
    latestReplLine: params.latestReplLine,
    undoStack: params.undoStack,
  };
}

// ============================================================================
// Deterministic Graph Materializer & Topological Column Auto-Layout Engine
// ============================================================================

const templateByType = new Map<string, NodeTemplate>(
  NODE_LIBRARY_CATALOG.map((t) => [t.type, t])
);

function findOutputPortStrict(
  node: FlowNode,
  requestedId: string
): FlowNode['outputs'][number] | null {
  if (node.outputs.length === 0) return null;
  const exact = node.outputs.find((p) => p.id === requestedId);
  if (exact) return exact;
  const byLabel = node.outputs.find((p) => p.label === requestedId);
  if (byLabel) return byLabel;
  return null;
}

function findInputPortStrict(
  node: FlowNode,
  requestedId: string
): FlowNode['inputs'][number] | null {
  if (node.inputs.length === 0) return null;
  const exact = node.inputs.find((p) => p.id === requestedId);
  if (exact) return exact;
  const byLabel = node.inputs.find((p) => p.label === requestedId);
  if (byLabel) return byLabel;
  return null;
}

function resolveCompatiblePortPair(
  srcNode: FlowNode,
  requestedSrcId: string,
  tgtNode: FlowNode,
  requestedTgtId: string
): {
  srcPort: FlowNode['outputs'][number] | null;
  tgtPort: FlowNode['inputs'][number] | null;
  reason?: string;
} {
  if (srcNode.outputs.length === 0) {
    return { srcPort: null, tgtPort: null, reason: `${srcNode.type} has no output ports` };
  }
  if (tgtNode.inputs.length === 0) {
    return { srcPort: null, tgtPort: null, reason: `${tgtNode.type} has no input ports` };
  }

  const exactSrc = findOutputPortStrict(srcNode, requestedSrcId);
  const exactTgt = findInputPortStrict(tgtNode, requestedTgtId);

  // Case 1: Both ports matched by exact ID/label — validate strict compatibility
  if (exactSrc && exactTgt) {
    if (isPortTypeCompatible(exactSrc.dataType, exactTgt.dataType)) {
      return { srcPort: exactSrc, tgtPort: exactTgt };
    }
    const srcMeta = PORT_TYPE_META[exactSrc.dataType]?.shortLabel ?? exactSrc.dataType;
    const tgtMeta = PORT_TYPE_META[exactTgt.dataType]?.shortLabel ?? exactTgt.dataType;
    return {
      srcPort: null,
      tgtPort: null,
      reason: `incompatible port types (${exactSrc.id}:${srcMeta} -> ${exactTgt.id}:${tgtMeta})`,
    };
  }

  // Case 2: One side matched; only infer the missing side if strictly compatible
  if (exactSrc && !exactTgt) {
    const exactTypeTgt = tgtNode.inputs.find((p) => p.dataType === exactSrc.dataType);
    if (exactTypeTgt && isPortTypeCompatible(exactSrc.dataType, exactTypeTgt.dataType)) {
      return { srcPort: exactSrc, tgtPort: exactTypeTgt };
    }
    const compatTgt = tgtNode.inputs.find((p) => isPortTypeCompatible(exactSrc.dataType, p.dataType));
    if (compatTgt) {
      return { srcPort: exactSrc, tgtPort: compatTgt };
    }
    const srcMeta = PORT_TYPE_META[exactSrc.dataType]?.shortLabel ?? exactSrc.dataType;
    return {
      srcPort: null,
      tgtPort: null,
      reason: `target port "${requestedTgtId}" not found on ${tgtNode.type} and none accepts ${srcMeta}`,
    };
  }

  if (!exactSrc && exactTgt) {
    const exactTypeSrc = srcNode.outputs.find((p) => p.dataType === exactTgt.dataType);
    if (exactTypeSrc && isPortTypeCompatible(exactTypeSrc.dataType, exactTgt.dataType)) {
      return { srcPort: exactTypeSrc, tgtPort: exactTgt };
    }
    const compatSrc = srcNode.outputs.find((p) => isPortTypeCompatible(p.dataType, exactTgt.dataType));
    if (compatSrc) {
      return { srcPort: compatSrc, tgtPort: exactTgt };
    }
    const tgtMeta = PORT_TYPE_META[exactTgt.dataType]?.shortLabel ?? exactTgt.dataType;
    return {
      srcPort: null,
      tgtPort: null,
      reason: `source port "${requestedSrcId}" not found on ${srcNode.type} and none provides ${tgtMeta}`,
    };
  }

  // Case 3: Neither port ID matched — refuse blind fallback to [0]
  return {
    srcPort: null,
    tgtPort: null,
    reason: `ports "${requestedSrcId}" / "${requestedTgtId}" not found on ${srcNode.type} -> ${tgtNode.type}`,
  };
}

function estimateNodeHeight(node: FlowNode): number {
  const portRows = Math.max(node.inputs.length, node.outputs.length, 1);
  const previewH = node.hasPreview ? 88 : 0;
  return 68 + portRows * 22 + previewH;
}

/**
 * Validates AI-designed nodes & edges against NODE_LIBRARY_CATALOG, resolves port IDs,
 * strips invalid or cyclic edges, and computes clean non-overlapping topological column coordinates.
 */
export function materializeAiFlowGraph(
  nodeSpecs: AiNodeSpec[],
  edgeSpecs: AiEdgeSpec[],
  existingNodes: FlowNode[] = [],
  existingEdges: FlowEdge[] = [],
  mode: 'replace' | 'append' = 'replace'
): {
  nodes: FlowNode[];
  edges: FlowEdge[];
  addedNodeCount: number;
  addedEdgeCount: number;
  skippedWarnings: string[];
} {
  const skippedWarnings: string[] = [];
  const baseNodes = mode === 'append' ? [...existingNodes] : [];
  const baseEdges = mode === 'append' ? [...existingEdges] : [];

  const existingIds = new Set(baseNodes.map((n) => n.id));
  const idRemap = new Map<string, string>();
  const createdNodes: FlowNode[] = [];

  for (const spec of nodeSpecs) {
    const tpl = templateByType.get(spec.nodeType);
    if (!tpl) {
      skippedWarnings.push(`Unknown block type "${spec.nodeType}" ignored.`);
      continue;
    }

    let safeId = (spec.id || `node_${tpl.type}`).replace(/[^a-zA-Z0-9_]/g, '_');
    if (existingIds.has(safeId)) {
      let idx = 2;
      while (existingIds.has(`${safeId}_${idx}`)) idx++;
      const remapped = `${safeId}_${idx}`;
      idRemap.set(spec.id, remapped);
      safeId = remapped;
    } else {
      idRemap.set(spec.id, safeId);
    }
    existingIds.add(safeId);

    // Coerce params safely against defaultParams types
    const mergedParams: Record<string, string | number | boolean> = { ...tpl.defaultParams };
    if (spec.params && typeof spec.params === 'object') {
      for (const [k, v] of Object.entries(spec.params)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          mergedParams[k] = v;
        }
      }
    }

    const node: FlowNode = {
      id: safeId,
      type: tpl.type,
      title: spec.title?.trim() || tpl.title,
      subtitle: tpl.subtitle,
      category: tpl.category,
      theme: tpl.theme,
      x: 24,
      y: 44,
      width: tpl.width,
      inputs: tpl.inputs,
      outputs: tpl.outputs,
      params: mergedParams,
      hasPreview: tpl.hasPreview,
      previewEnabled: Boolean(tpl.hasPreview),
      previewStage: tpl.previewStage,
      boundPins: tpl.boundPins,
      peripheralResource: tpl.peripheralResource,
    };
    createdNodes.push(node);
  }

  const allNodes = [...baseNodes, ...createdNodes];
  const nodeMap = new Map<string, FlowNode>(allNodes.map((n) => [n.id, n]));

  // Validate & build edges while preventing duplicates and cycles
  const validEdges: FlowEdge[] = [...baseEdges];
  const edgeKeys = new Set(
    validEdges.map((e) => `${e.sourceNodeId}:${e.sourcePortId}->${e.targetNodeId}:${e.targetPortId}`)
  );

  // Reachability helper to prevent introducing a cycle
  const createsCycle = (src: string, dst: string): boolean => {
    if (src === dst) return true;
    const visited = new Set<string>();
    const stack = [dst];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === src) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const e of validEdges) {
        if (e.sourceNodeId === curr) stack.push(e.targetNodeId);
      }
    }
    return false;
  };

  let addedEdgeCount = 0;
  for (let i = 0; i < edgeSpecs.length; i++) {
    const es = edgeSpecs[i];
    const srcId = idRemap.get(es.sourceNodeId) ?? es.sourceNodeId;
    const tgtId = idRemap.get(es.targetNodeId) ?? es.targetNodeId;
    const srcNode = nodeMap.get(srcId);
    const tgtNode = nodeMap.get(tgtId);

    if (!srcNode || !tgtNode) {
      skippedWarnings.push(`Skipped edge ${es.sourceNodeId} -> ${es.targetNodeId} (node not found).`);
      continue;
    }

    const { srcPort, tgtPort, reason } = resolveCompatiblePortPair(
      srcNode,
      es.sourcePortId,
      tgtNode,
      es.targetPortId
    );

    if (!srcPort || !tgtPort) {
      skippedWarnings.push(`Skipped edge ${srcId}.${es.sourcePortId} -> ${tgtId}.${es.targetPortId} (${reason ?? 'incompatible ports'}).`);
      continue;
    }

    const key = `${srcId}:${srcPort.id}->${tgtId}:${tgtPort.id}`;
    if (edgeKeys.has(key)) continue;

    if (createsCycle(srcId, tgtId)) {
      skippedWarnings.push(`Skipped cyclic edge ${srcId} -> ${tgtId}.`);
      continue;
    }

    edgeKeys.add(key);
    validEdges.push({
      id: `e_ai_${Date.now().toString(36)}_${i}`,
      sourceNodeId: srcId,
      sourcePortId: srcPort.id,
      targetNodeId: tgtId,
      targetPortId: tgtPort.id,
    });
    addedEdgeCount++;
  }

  // Topological column layout
  const targetNodesToLayout = mode === 'replace' ? allNodes : createdNodes;
  if (mode === 'replace') {
    const depth = new Map<string, number>();
    const inDeg = new Map<string, number>();
    const adj = new Map<string, string[]>();
    for (const n of allNodes) {
      depth.set(n.id, 0);
      inDeg.set(n.id, 0);
      adj.set(n.id, []);
    }
    for (const e of validEdges) {
      if (adj.has(e.sourceNodeId) && inDeg.has(e.targetNodeId)) {
        adj.get(e.sourceNodeId)!.push(e.targetNodeId);
        inDeg.set(e.targetNodeId, (inDeg.get(e.targetNodeId) ?? 0) + 1);
      }
    }

    const queue: string[] = [];
    for (const [id, deg] of inDeg.entries()) {
      if (deg === 0) queue.push(id);
    }

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currDepth = depth.get(curr) ?? 0;
      for (const nxt of adj.get(curr) ?? []) {
        depth.set(nxt, Math.max(depth.get(nxt) ?? 0, currDepth + 1));
        const nextDeg = (inDeg.get(nxt) ?? 1) - 1;
        inDeg.set(nxt, nextDeg);
        if (nextDeg === 0) queue.push(nxt);
      }
    }

    // Group into columns
    const columns = new Map<number, FlowNode[]>();
    for (const n of allNodes) {
      const col = depth.get(n.id) ?? 0;
      const list = columns.get(col) ?? [];
      list.push(n);
      columns.set(col, list);
    }

    const colKeys = Array.from(columns.keys()).sort((a, b) => a - b);
    const colGapX = 238;
    const rowGapY = 26;

    for (const col of colKeys) {
      const colNodes = columns.get(col)!;
      let cursorY = 44;
      for (const n of colNodes) {
        n.x = 24 + col * colGapX;
        n.y = cursorY;
        cursorY += estimateNodeHeight(n) + rowGapY;
      }
    }
  } else if (targetNodesToLayout.length > 0) {
    // Place newly appended nodes neatly to the right of existing graph
    const maxX = baseNodes.reduce((acc, n) => Math.max(acc, n.x + n.width), 24);
    let cursorY = 48;
    for (const n of targetNodesToLayout) {
      n.x = maxX + 64;
      n.y = cursorY;
      cursorY += estimateNodeHeight(n) + 26;
    }
  }

  return {
    nodes: allNodes,
    edges: validEdges,
    addedNodeCount: createdNodes.length,
    addedEdgeCount,
    skippedWarnings,
  };
}
