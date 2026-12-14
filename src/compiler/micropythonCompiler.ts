import { FlowEdge, FlowNode, GraphProblem, Stm32PinConfig } from '../types/studio';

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

function safePin(val: unknown, fallback: string): string {
  const s = String(val ?? fallback).trim().toUpperCase();
  return /^P[A-K]\d{1,2}$/.test(s) ? s : fallback;
}

/**
 * Production 1:1 Visual Flow DAG -> OpenMV MicroPython Compiler for WeAct STM32H743VIT6.
 * - Validates DAG topology (Kahn's topological sort + cycle detection) and STM32H743 pin assignments.
 * - Compiles ALL 22 peripheral, AI, image, GPIO, and logic node types with true edge-driven variable wiring.
 * - Produces an exact 1:1 nodeLineRanges source map so every visual block maps to its exact MicroPython lines.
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

  // Incoming edge lookup: `${targetNodeId}:${targetPortId}` -> FlowEdge[]
  const incomingByPort = new Map<string, FlowEdge[]>();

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

  // 2. Validate Sources & Critical Input Connections
  const hasFrameSource = nodes.some(
    (n) => n.type === 'camera_input' || n.type === 'video_reader' || n.type === 'frame_grabber'
  );
  if (!hasFrameSource && nodes.length > 0) {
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

  // 3. Validate STM32H743 Hardware Pinout Assignments
  const pinMap = new Map<string, Stm32PinConfig>();
  pins.forEach((p) => pinMap.set(p.id, p));

  for (const node of nodes) {
    const pinParam =
      typeof node.params.pin === 'string' && /^P[A-K]\d{1,2}$/i.test(node.params.pin)
        ? node.params.pin.toUpperCase()
        : null;
    if (pinParam) {
      const pinCfg = pinMap.get(pinParam);
      if (pinCfg && pinCfg.category === 'unassigned') {
        problems.push({
          id: `prob_pin_${node.id}`,
          severity: 'warning',
          nodeId: node.id,
          pinId: pinParam,
          message: `"${node.title}" uses ${pinParam}, which is marked Unassigned in Pinout Configurator.`,
        });
      }
    }
  }

  // Helper to resolve the exact Python variable wired into (node.id, portId)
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

  // 4. Compute exact required MicroPython imports from active nodes
  const imports = new Set<string>(['time', ...softwareModules]);
  const execOrder = sortedNodeIds.length === nodes.length ? sortedNodeIds : nodes.map((n) => n.id);
  const orderedNodes = execOrder.map((id) => nodeById.get(id)!).filter(Boolean);

  for (const n of orderedNodes) {
    switch (n.type) {
      case 'camera_input':
      case 'frame_grabber':
        imports.add('sensor');
        imports.add('image');
        break;
      case 'video_reader':
        imports.add('image');
        imports.add('mjpeg');
        imports.add('os');
        break;
      case 'tflite_inference':
      case 'object_detection':
      case 'classification':
        imports.add('ml');
        imports.add('image');
        break;
      case 'blob_detector':
      case 'image_preprocessor':
      case 'crop_resize':
        imports.add('image');
        break;
      case 'lcd_display':
        imports.add('display');
        break;
      case 'sd_card_storage':
      case 'sd_card_mount':
        imports.add('os');
        break;
      case 'usb_vcp_debug':
        imports.add('ujson');
        break;
      case 'i2c_sensor':
      case 'spi_device':
        imports.add('machine');
        break;
      case 'onboard_led':
      case 'push_button':
      case 'pwm_buzzer':
      case 'gpio_pin':
      case 'adc_input':
        imports.add('pyb');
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
  lines.push('# WeAct OpenMV Studio — 1:1 Compiled MicroPython Firmware (main.py)');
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
      lines.push(`# ${p.portName.padEnd(5, ' ')} -> ${p.activeFunction} [${p.category}]`);
    }
  }

  // 5. Emit 1:1 Hardware & Model Initialization Blocks per Node
  lines.push('');
  lines.push('# === Peripheral & Resource Initialization ===');
  lines.push('clock = time.clock()');
  lines.push('frame_idx = 0');

  let sensorAlreadyInit = false;

  for (const node of orderedNodes) {
    const v = varNameById.get(node.id)!;
    const initChunk: string[] = [];

    switch (node.type) {
      case 'camera_input': {
        const pixformat = String(node.params.pixformat ?? 'RGB565');
        const framesize = String(node.params.framesize ?? 'QQVGA');
        const autoGain = pyBool(node.params.autoGain, true);
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push('sensor.reset()');
        initChunk.push(`sensor.set_pixformat(sensor.${pixformat})`);
        initChunk.push(`sensor.set_framesize(sensor.${framesize})`);
        initChunk.push('sensor.skip_frames(time=2000)');
        initChunk.push(`sensor.set_auto_gain(${autoGain})`);
        initChunk.push('sensor.set_auto_whitebal(False)');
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
          sensorAlreadyInit = true;
        }
        break;
      }
      case 'video_reader': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`reader_${v} = image.ImageReader(${pyStr(node.params.path ?? '/sd/input.mjpeg')})`);
        break;
      }
      case 'tflite_inference':
      case 'object_detection':
      case 'classification': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`try:`);
        initChunk.push(`    net_${v} = ml.Model(${pyStr(node.params.model ?? 'trained.tflite')}, load_to_fb=True)`);
        initChunk.push(`except Exception as _e:`);
        initChunk.push(`    net_${v} = None`);
        initChunk.push(`    print("Model load skipped [${node.id}]:", _e)`);
        break;
      }
      case 'blob_detector': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`thresholds_${v} = [(30, 100, 15, 127, 15, 127)]`);
        break;
      }
      case 'lcd_display': {
        initChunk.push(`# @init ${node.id} (${node.title} — ${String(node.params.spiBus ?? 'SPI4')})`);
        initChunk.push(
          `lcd_${v} = display.SPIDisplay(width=${pyNum(node.params.width, 160)}, height=${pyNum(node.params.height, 80)})`
        );
        break;
      }
      case 'sd_card_mount': {
        const logCsv = pyStr(node.params.logCsv ?? '/sd/telemetry.csv');
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`sd_csv_${v} = ${logCsv}`);
        break;
      }
      case 'i2c_sensor': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(
          `i2c_${v} = machine.I2C(${pyNum(node.params.bus, 1)}, freq=${pyNum(node.params.freqHz, 400000)})`
        );
        initChunk.push(`i2c_addr_${v} = int(${pyStr(node.params.address ?? '0x3C')}, 0)`);
        break;
      }
      case 'spi_device': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(
          `spi_${v} = machine.SPI(${pyNum(node.params.bus, 4)}, baudrate=${pyNum(node.params.baudRate, 12000000)})`
        );
        break;
      }
      case 'onboard_led': {
        const pin = safePin(node.params.pin, 'PE3');
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`led_${v} = pyb.Pin("${pin}", pyb.Pin.OUT_PP)`);
        break;
      }
      case 'push_button': {
        const pin = safePin(node.params.pin, 'PC13');
        const pull = String(node.params.pullMode ?? 'PULL_UP').replace(/[^A-Z0-9_]/g, '') || 'PULL_UP';
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`btn_${v} = pyb.Pin("${pin}", pyb.Pin.IN, pyb.Pin.${pull})`);
        break;
      }
      case 'pwm_buzzer': {
        const pin = safePin(node.params.pin, 'PB13');
        const tim = pyNum(node.params.timer, 1);
        const freq = pyNum(node.params.freqHz, 2400);
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`pwm_tim_${v} = pyb.Timer(${tim}, freq=${freq})`);
        initChunk.push(`pwm_ch_${v} = pwm_tim_${v}.channel(1, pyb.Timer.PWM, pin=pyb.Pin("${pin}"))`);
        initChunk.push(`pwm_ch_${v}.pulse_width_percent(0)`);
        break;
      }
      case 'gpio_pin': {
        const pin = safePin(node.params.pin, 'PE13');
        const mode = String(node.params.mode ?? 'OUT_PP').replace(/[^A-Z0-9_]/g, '') || 'OUT_PP';
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`gpio_${v} = pyb.Pin("${pin}", pyb.Pin.${mode})`);
        break;
      }
      case 'adc_input': {
        const pin = safePin(node.params.pin, 'PA0');
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`adc_${v} = pyb.ADC(pyb.Pin("${pin}"))`);
        break;
      }
      case 'timer_trigger': {
        initChunk.push(`# @init ${node.id} (${node.title})`);
        initChunk.push(`last_tick_${v} = time.ticks_ms()`);
        break;
      }
      default:
        break;
    }

    if (initChunk.length > 0) {
      lines.push('');
      const range = pushLines(initChunk);
      nodeLineRanges[node.id] = {
        start: range.start,
        end: range.end,
        initStart: range.start,
        initEnd: range.end,
      };
    }
  }

  // 6. Emit 1:1 Main Real-Time Pipeline Loop (every node in topological order)
  lines.push('');
  lines.push('# === Main Real-Time Execution Pipeline (1:1 Flow Graph) ===');
  lines.push('while True:');
  lines.push('    clock.tick()');
  lines.push('    frame_idx += 1');

  for (const node of orderedNodes) {
    const v = varNameById.get(node.id)!;
    const body: string[] = [`    # @node ${node.id} [${node.type}] — ${node.title}`];

    switch (node.type) {
      case 'camera_input': {
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = sensor.snapshot()`);
        break;
      }
      case 'video_reader': {
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = reader_${v}.next_frame(copy_to_fb=True, loop=${pyBool(node.params.loop, true)})`);
        break;
      }
      case 'frame_grabber': {
        const trig = resolveInput(node.id, 'trigger', 'True');
        const out = outVar(node.id, 'frame');
        body.push(`    ${out} = sensor.snapshot() if bool(${trig}) else None`);
        break;
      }
      case 'image_preprocessor': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const imgOut = outVar(node.id, 'image');
        const filter = String(node.params.filter ?? 'lens_corr');
        body.push(`    ${imgOut} = ${imgIn}`);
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
      case 'crop_resize': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const imgOut = outVar(node.id, 'image');
        body.push(`    ${imgOut} = ${imgIn}`);
        body.push(`    if ${imgOut} is not None:`);
        body.push(
          `        ${imgOut}.scale(x_size=${pyNum(node.params.width, 96)}, y_size=${pyNum(node.params.height, 96)})`
        );
        break;
      }
      case 'tflite_inference': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const detOut = outVar(node.id, 'detections');
        const annOut = outVar(node.id, 'annotated');
        const minConf = pyNum(node.params.minConfidence, 0.7);
        body.push(`    ${annOut} = ${imgIn}`);
        body.push(`    ${detOut} = []`);
        body.push(`    if ${annOut} is not None:`);
        body.push(`        if net_${v} is not None:`);
        body.push(`            _res_${v} = net_${v}.predict([${annOut}])`);
        body.push(`            ${detOut} = [r for r in _res_${v} if hasattr(r, "__len__")]`);
        body.push(`        else:`);
        body.push(`            for _b in ${annOut}.find_blobs([(30, 100, 15, 127, 15, 127)], pixels_threshold=100, area_threshold=100, merge=True):`);
        body.push(`                ${annOut}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
        body.push(`                ${annOut}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        body.push(`                ${detOut}.append({"cx": _b.cx(), "cy": _b.cy(), "area": _b.area(), "conf": ${minConf}})`);
        break;
      }
      case 'object_detection': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const detOut = outVar(node.id, 'detections');
        const thresh = pyNum(node.params.threshold, 0.6);
        body.push(`    ${detOut} = []`);
        body.push(`    if ${imgIn} is not None and net_${v} is not None:`);
        body.push(`        for _det in net_${v}.predict([${imgIn}]):`);
        body.push(`            ${detOut}.append(_det)`);
        body.push(`    elif ${imgIn} is not None:`);
        body.push(`        for _b in ${imgIn}.find_blobs([(30, 100, 15, 127, 15, 127)], pixels_threshold=80, merge=True):`);
        body.push(`            ${imgIn}.draw_rectangle(_b.rect(), color=(255, 200, 0))`);
        body.push(`            ${detOut}.append({"cx": _b.cx(), "cy": _b.cy(), "area": _b.area(), "score": ${thresh}})`);
        break;
      }
      case 'classification': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const clsOut = outVar(node.id, 'class_out');
        body.push(`    ${clsOut} = "none"`);
        body.push(`    if ${imgIn} is not None and net_${v} is not None:`);
        body.push(`        _scores_${v} = net_${v}.predict([${imgIn}])`);
        body.push(`        ${clsOut} = str(_scores_${v}[0]) if _scores_${v} else "none"`);
        break;
      }
      case 'blob_detector': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const detOut = outVar(node.id, 'detections');
        const pxThresh = pyNum(node.params.pixelsThreshold, 120);
        const areaThresh = pyNum(node.params.areaThreshold, 120);
        const merge = pyBool(node.params.merge, true);
        body.push(`    ${detOut} = []`);
        body.push(`    if ${imgIn} is not None:`);
        body.push(
          `        for _b in ${imgIn}.find_blobs(thresholds_${v}, pixels_threshold=${pxThresh}, area_threshold=${areaThresh}, merge=${merge}):`
        );
        body.push(`            ${imgIn}.draw_rectangle(_b.rect(), color=(0, 255, 0))`);
        body.push(`            ${imgIn}.draw_cross(_b.cx(), _b.cy(), color=(0, 255, 0))`);
        body.push(`            ${detOut}.append({"cx": _b.cx(), "cy": _b.cy(), "area": _b.area()})`);
        break;
      }
      case 'push_button': {
        const out = outVar(node.id, 'pressed');
        const pullUp = String(node.params.pullMode ?? 'PULL_UP') === 'PULL_UP';
        body.push(`    ${out} = (btn_${v}.value() == ${pullUp ? '0' : '1'})`);
        break;
      }
      case 'adc_input': {
        const out = outVar(node.id, 'voltage');
        body.push(`    ${out} = int((adc_${v}.read() * 3300) / 4095)`);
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
        body.push(`    ${rxOut} = spi_${v}.read(4, 0x00) if ${txIn} is not None else b""`);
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
      case 'decision_logic': {
        const detIn = resolveInput(node.id, 'detections', '[]');
        const btnIn = resolveInput(node.id, 'button', 'False');
        const condRaw = String(node.params.condition || 'len(detections) > 0').replace(/\r?\n/g, ' ');
        const sdOut = outVar(node.id, 'sd_log');
        const dispOut = outVar(node.id, 'display_out');
        const vcpOut = outVar(node.id, 'vcp_tx');
        const alarmOut = outVar(node.id, 'alarm_out');
        body.push(`    detections = ${detIn}`);
        body.push(`    button_pressed = bool(${btnIn})`);
        body.push(`    _cond_${v} = bool((${condRaw}) or button_pressed)`);
        body.push(`    ${sdOut} = _cond_${v}`);
        body.push(`    ${dispOut} = {"active": _cond_${v}, "count": len(detections), "fps": round(clock.fps(), 1)}`);
        body.push(`    ${vcpOut} = {"frame": frame_idx, "active": _cond_${v}, "count": len(detections), "fps": round(clock.fps(), 1)}`);
        body.push(`    ${alarmOut} = _cond_${v} and ${pyBool(node.params.alertOnMatch, true)}`);
        break;
      }
      case 'lcd_display': {
        const imgIn = resolveInput(node.id, 'image', 'None');
        const overlayIn = resolveInput(node.id, 'trigger', 'None');
        const imgOut = outVar(node.id, 'frame_out');
        body.push(`    ${imgOut} = ${imgIn}`);
        body.push(`    if ${imgOut} is not None:`);
        body.push(`        if ${overlayIn} is not None:`);
        body.push(`            ${imgOut}.draw_string(2, 2, str(${overlayIn})[:26], color=(255, 255, 0))`);
        body.push(`        lcd_${v}.write(${imgOut})`);
        break;
      }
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
        const fmt = String(node.params.format ?? 'JSON');
        if (fmt === 'JSON') {
          body.push(`    print(ujson.dumps(${dataIn}))`);
        } else {
          body.push(`    print("VCP:", ${dataIn})`);
        }
        break;
      }
      case 'pwm_buzzer': {
        const trigIn = resolveInput(node.id, 'enable', 'False');
        const duty = pyNum(node.params.dutyPct, 50);
        body.push(`    pwm_ch_${v}.pulse_width_percent(${duty} if bool(${trigIn}) else 0)`);
        break;
      }
      case 'onboard_led': {
        const stateIn = resolveInput(node.id, 'state', 'False');
        const activeHigh = node.params.activeHigh !== false;
        body.push(`    led_${v}.value(${activeHigh ? '1' : '0'} if bool(${stateIn}) else ${activeHigh ? '0' : '1'})`);
        break;
      }
      case 'gpio_pin': {
        const levelIn = resolveInput(node.id, 'level', 'False');
        body.push(`    gpio_${v}.value(1 if bool(${levelIn}) else 0)`);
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

  return {
    code: lines.join('\n'),
    problems,
    isValid: !problems.some((p) => p.severity === 'error'),
    sortedNodeIds,
    nodeLineRanges,
  };
}
