import { ConnectionMode, FlowEdge, FlowNode, LiveFrameStats } from '../types/studio';
import {
  parseCustomDrawingLayers,
  renderCustomDrawingLayers,
} from '../drawing/customDrawingTypes';

export interface St7735RenderInput {
  nodes: FlowNode[];
  edges: FlowEdge[];
  liveFrameCanvas: HTMLCanvasElement | null;
  connectionMode: ConnectionMode;
  frameStats: LiveFrameStats;
  pinLiveValues: Record<string, string>;
  latestReplLine: string;
}

export interface St7735TwinStatus {
  hasLcdNode: boolean;
  backlightOn: boolean;
  width: number;
  height: number;
  rotation: number;
  streamingCamera: boolean;
  summaryText: string;
  lcdNodeId: string | null;
}

const COLOR_MAP: Record<string, string> = {
  white: '#FFFFFF',
  yellow: '#FFFF00',
  green: '#00FF00',
  cyan: '#00FFFF',
  red: '#FF3B30',
  orange: '#FF9500',
  blue: '#38BDF8',
  black: '#000000',
  navy: '#0A192F',
};

export function resolveLcdHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase();
  if (COLOR_MAP[clean]) return COLOR_MAP[clean];
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean;
  return fallback;
}

export function resolveLcdRgbTuple(value: unknown, fallback: [number, number, number]): [number, number, number] {
  const hex = resolveLcdHexColor(value, '');
  if (!hex || hex.length !== 7) return fallback;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Walks upstream from a target node/port and returns all ancestor nodes in topological
 * source-to-sink order so we mirror the exact OpenMV MicroPython image & draw_string chain.
 */
function collectUpstreamChain(
  startNodeId: string,
  portId: string | null,
  nodeMap: Map<string, FlowNode>,
  edges: FlowEdge[]
): FlowNode[] {
  const visited = new Set<string>();
  const ordered: FlowNode[] = [];

  const dfs = (nid: string, requiredTargetPort: string | null) => {
    const incoming = edges.filter(
      (e) => e.targetNodeId === nid && (requiredTargetPort === null || e.targetPortId === requiredTargetPort)
    );
    for (const edge of incoming) {
      if (visited.has(edge.sourceNodeId)) continue;
      visited.add(edge.sourceNodeId);
      dfs(edge.sourceNodeId, null);
      const src = nodeMap.get(edge.sourceNodeId);
      if (src) ordered.push(src);
    }
  };

  dfs(startNodeId, portId);
  return ordered;
}

function resolveDynamicSignalLabel(
  node: FlowNode,
  pinLiveValues: Record<string, string>,
  latestReplLine: string
): string {
  switch (node.type) {
    case 'push_button': {
      const pin = String(node.params.pin ?? 'PC13').toUpperCase();
      return pinLiveValues[pin] ?? `${pin}:LOW(0)`;
    }
    case 'adc_input': {
      const pin = String(node.params.pin ?? 'PA0').toUpperCase();
      return pinLiveValues[pin] ?? `${pin}:0mV`;
    }
    case 'decision_logic':
    case 'threshold_comparator':
      return `LOGIC(${String(node.params.operator ?? '>')} ${String(node.params.threshold ?? 0.5)})`;
    case 'tflite_inference':
    case 'classification':
      return String(node.params.model ?? 'trained.tflite').replace(/^\/sd\//, '');
    case 'object_detection':
    case 'person_detector':
      return 'DET:0';
    case 'face_detection':
    case 'face_recognition':
      return 'FACE:0';
    case 'pose_estimation':
      return `POSE:${String(node.params.skeletonPreset ?? 'coco_17')}`;
    case 'semantic_segmentation':
      return `SEG:${String(node.params.classIndex ?? 1)}`;
    case 'apriltag_detector':
      return `TAG:${String(node.params.family ?? 'TAG36H11')}`;
    case 'code_scanner':
      return String(node.params.codeType ?? 'QRCODE');
    case 'blob_detector':
      return 'BLOB:0';
    case 'counting_line':
      return 'CNT:0';
    case 'uart_serial':
    case 'usb_vcp_debug':
      return latestReplLine.slice(0, 18);
    default:
      return node.title.slice(0, 18);
  }
}

/**
 * Renders a 1:1 160x80 digital twin of the WeAct STM32H743VIT6 onboard 0.96" ST7735S SPI4 LCD.
 * Mirrors the exact Flow Graph -> MicroPython drawing pipeline:
 *  - Camera frame streaming (`camera_input` / `frame_grabber` -> `lcd_display`)
 *  - Vision stage effects (`binary_threshold`, `canny_edges`, `image_preprocessor`)
 *  - `osd_annotator` (`draw_string(x, y, prefix + val)`, FPS HUD, `draw_cross`)
 *  - `lcd_display` custom `text` / `overlay` input (`draw_string`) & background clear color
 *  - `PE10` Backlight control & rotation (0/1/2/3)
 */
export function renderSt7735DigitalTwin(
  canvas: HTMLCanvasElement,
  input: St7735RenderInput
): St7735TwinStatus {
  const ctx = canvas.getContext('2d');
  const nodeMap = new Map(input.nodes.map((n) => [n.id, n]));
  const lcdNode = input.nodes.find((n) => n.type === 'lcd_display') ?? null;

  const width = Number(lcdNode?.params.width ?? 160) || 160;
  const height = Number(lcdNode?.params.height ?? 80) || 80;
  const rotation = Number(lcdNode?.params.rotation ?? 1) || 0;
  const backlightParam = lcdNode ? lcdNode.params.backlight !== false : true;
  const pe10Live = input.pinLiveValues['PE10'];
  const backlightOn = backlightParam && !(pe10Live && pe10Live.startsWith('LOW'));

  if (canvas.width !== 160 || canvas.height !== 80) {
    canvas.width = 160;
    canvas.height = 80;
  }

  if (!ctx) {
    return {
      hasLcdNode: Boolean(lcdNode),
      backlightOn,
      width,
      height,
      rotation,
      streamingCamera: false,
      summaryText: 'No canvas context',
      lcdNodeId: lcdNode?.id ?? null,
    };
  }

  ctx.imageSmoothingEnabled = false;

  // Backlight off -> matte dark ST7735 glass
  if (!backlightOn) {
    ctx.fillStyle = '#090B0E';
    ctx.fillRect(0, 0, 160, 80);
    return {
      hasLcdNode: Boolean(lcdNode),
      backlightOn: false,
      width,
      height,
      rotation,
      streamingCamera: false,
      summaryText: 'Backlight OFF (PE10 LOW)',
      lcdNodeId: lcdNode?.id ?? null,
    };
  }

  // No lcd_display block in Flow Graph -> clean hardware standby screen
  if (!lcdNode) {
    ctx.fillStyle = '#0D1016';
    ctx.fillRect(0, 0, 160, 80);

    // Subtle ST7735 160x80 inner border
    ctx.strokeStyle = '#1E2532';
    ctx.lineWidth = 1;
    ctx.strokeRect(1.5, 1.5, 157, 77);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      input.connectionMode !== 'disconnected' ? 'OpenMV LIVE' : '0.96" ST7735',
      80,
      30
    );
    ctx.fillStyle = input.connectionMode !== 'disconnected' ? '#4ADE80' : '#94A3B8';
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillText(
      input.connectionMode !== 'disconnected'
        ? `${input.frameStats.width || 160}x${input.frameStats.height || 80} ${input.frameStats.fps.toFixed(0)}FPS`
        : '160x80 SPI4 IDLE',
      80,
      49
    );
    ctx.fillStyle = '#64748B';
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('Add LCD Display block', 80, 65);

    return {
      hasLcdNode: false,
      backlightOn: true,
      width: 160,
      height: 80,
      rotation: 1,
      streamingCamera: false,
      summaryText: 'Idle — add LCD Display (ST7735) block to draw',
      lcdNodeId: null,
    };
  }

  // Trace real upstream image chain & overlay signal chain into lcd_display
  const imageChain = collectUpstreamChain(lcdNode.id, 'image', nodeMap, input.edges);
  const overlayEdges = input.edges.filter(
    (e) => e.targetNodeId === lcdNode.id && e.targetPortId === 'trigger'
  );
  const overlaySource = overlayEdges.length > 0 ? nodeMap.get(overlayEdges[overlayEdges.length - 1].sourceNodeId) ?? null : null;

  const hasCameraSource = imageChain.some(
    (n) =>
      n.type === 'camera_input' ||
      n.type === 'frame_grabber' ||
      n.type === 'video_reader' ||
      n.type === 'image_file_loader'
  );

  const bgColor = resolveLcdHexColor(lcdNode.params.bgColor, '#000000');
  const textColor = resolveLcdHexColor(lcdNode.params.textColor, '#FFFF00');
  const customText = typeof lcdNode.params.text === 'string' ? lcdNode.params.text.trim() : '';
  const textX = Math.max(0, Math.min(156, Number(lcdNode.params.textX ?? 4) || 0));
  const textY = Math.max(0, Math.min(72, Number(lcdNode.params.textY ?? 4) || 0));

  // Clear 160x80 ST7735 framebuffer with configured background color
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 160, 80);

  let streamingCamera = false;

  // 1. Render live USB/Webcam camera frame if camera chain is wired to lcd_display
  if (
    hasCameraSource &&
    input.connectionMode !== 'disconnected' &&
    input.liveFrameCanvas &&
    input.liveFrameCanvas.width > 0 &&
    input.liveFrameCanvas.height > 0 &&
    input.frameStats.frameCount > 0
  ) {
    streamingCamera = true;
    ctx.save();

    // Mirror upstream MicroPython image filters on the 160x80 ST7735 canvas
    const hasBinary = imageChain.some((n) => n.type === 'binary_threshold');
    const hasCanny = imageChain.some((n) => n.type === 'canny_edges');
    const camNode = imageChain.find((n) => n.type === 'camera_input');
    const isGray = camNode && String(camNode.params.pixformat) === 'GRAYSCALE';

    if (hasCanny) {
      ctx.filter = 'grayscale(1) contrast(3.2) invert(0.1)';
    } else if (hasBinary) {
      ctx.filter = 'grayscale(1) contrast(4.5)';
    } else if (isGray) {
      ctx.filter = 'grayscale(1)';
    }

    // Apply STM32 LCD rotation (0/2 = normal/180°, 1/3 = landscape/flipped)
    const flip180 = rotation === 2 || rotation === 3;
    if (flip180) {
      ctx.translate(160, 80);
      ctx.rotate(Math.PI);
    }

    // Aspect-fill 160x80 ST7735 framebuffer matching OpenMV lcd.write(img) center-crop/scale
    const srcW = input.liveFrameCanvas.width;
    const srcH = input.liveFrameCanvas.height;
    const srcRatio = srcW / srcH;
    const dstRatio = 160 / 80;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > dstRatio) {
      sw = srcH * dstRatio;
      sx = (srcW - sw) / 2;
    } else {
      sh = srcW / dstRatio;
      sy = (srcH - sh) / 2;
    }
    ctx.drawImage(input.liveFrameCanvas, sx, sy, sw, sh, 0, 0, 160, 80);
    ctx.restore();
  } else if (hasCameraSource && !customText && imageChain.every((n) => n.type !== 'osd_annotator' && n.type !== 'custom_drawing')) {
    // Camera wired to LCD, awaiting live USB stream (clean dark viewfinder grid, no fake photo)
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(4.5, 4.5, 151, 71);
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CAM -> ST7735', 80, 32);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText('Waiting USB frame', 80, 48);
  }

  // 2. Mirror upstream OpenMV vision overlay nodes (crosshairs / zones / counting line)
  for (const up of imageChain) {
    if (up.type === 'counting_line') {
      const x1 = Math.round((Number(up.params.x1 ?? 0) / 160) * 160);
      const y1 = Math.round((Number(up.params.y1 ?? 60) / 120) * 80);
      const x2 = Math.round((Number(up.params.x2 ?? 160) / 160) * 160);
      const y2 = Math.round((Number(up.params.y2 ?? 60) / 120) * 80);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (up.type === 'osd_annotator') {
      const osdX = Math.max(0, Math.min(156, Number(up.params.x ?? 4) || 0));
      const osdY = Math.max(0, Math.min(72, Number(up.params.y ?? 4) || 0));
      const prefix = String(up.params.prefix ?? 'VAL:');

      // Resolve text wired to osd_annotator's label port
      const lblEdge = input.edges.find(
        (e) => e.targetNodeId === up.id && e.targetPortId === 'label'
      );
      const lblNode = lblEdge ? nodeMap.get(lblEdge.sourceNodeId) ?? null : null;
      const lblVal = lblNode
        ? resolveDynamicSignalLabel(lblNode, input.pinLiveValues, input.latestReplLine)
        : '';

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FFFF00';
      ctx.fillText(`${prefix}${lblVal}`.slice(0, 24), osdX, osdY);

      if (up.params.showFps !== false) {
        const fpsVal = input.frameStats.fps > 0 ? input.frameStats.fps.toFixed(1) : '0.0';
        ctx.fillStyle = '#00FF00';
        ctx.font = '8.5px "JetBrains Mono", monospace';
        ctx.fillText(`FPS:${fpsVal}`, 4, 68);
      }
      if (up.params.showCrosshair) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(75, 40.5);
        ctx.lineTo(85, 40.5);
        ctx.moveTo(80.5, 35);
        ctx.lineTo(80.5, 45);
        ctx.stroke();
      }
    } else if (up.type === 'custom_drawing') {
      const cw = Math.max(40, Number(up.params.canvasWidth ?? 160) || 160);
      const ch = Math.max(40, Number(up.params.canvasHeight ?? 80) || 80);
      const cdBgTransparent = Boolean(up.params.bgTransparent);
      if (!streamingCamera && !cdBgTransparent) {
        ctx.fillStyle = resolveLcdHexColor(up.params.bgColor, '#000000');
        ctx.fillRect(0, 0, 160, 80);
      }
      const lblEdge = input.edges.find(
        (e) => e.targetNodeId === up.id && e.targetPortId === 'label'
      );
      const lblNode = lblEdge ? nodeMap.get(lblEdge.sourceNodeId) ?? null : null;
      const lblVal = lblNode
        ? resolveDynamicSignalLabel(lblNode, input.pinLiveValues, input.latestReplLine)
        : '';
      const valEdge = input.edges.find(
        (e) => e.targetNodeId === up.id && e.targetPortId === 'value'
      );
      const valNode = valEdge ? nodeMap.get(valEdge.sourceNodeId) ?? null : null;
      const rawVal = valNode
        ? parseFloat(resolveDynamicSignalLabel(valNode, input.pinLiveValues, input.latestReplLine))
        : 0;
      const parsedLayers = parseCustomDrawingLayers(up.params.layersJson);
      renderCustomDrawingLayers(ctx, cw, ch, 160, 80, parsedLayers, {
        drawSampleWhenEmpty: false,
        sampleCtx: {
          label: lblVal,
          value: Number.isFinite(rawVal) ? rawVal : 0,
          score: Number.isFinite(rawVal) ? rawVal : 0,
          fps: input.frameStats.fps > 0 ? input.frameStats.fps : 0,
          count: 0,
          boxes: [],
          keypoints: [],
        },
      });
    }
  }

  // 3. Mirror lcd_display direct `text` parameter (draw_string) & `overlay` input port!
  const overlayText = overlaySource
    ? resolveDynamicSignalLabel(overlaySource, input.pinLiveValues, input.latestReplLine)
    : '';

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const lcdFontScale = Math.max(1, Math.min(4, Math.round(Number(lcdNode.params.fontSize ?? 1) || 1)));
  const mainFontPx = Math.min(40, 10 * lcdFontScale);
  const ovrFontPx = Math.min(36, 9 * lcdFontScale);
  const mainLineH = Math.round(mainFontPx * 1.2);
  const ovrLineH = Math.round(ovrFontPx * 1.22);

  if (customText) {
    const lines = customText.split(/\\n|\r?\n/);
    ctx.font = `bold ${mainFontPx}px "JetBrains Mono", monospace`;
    lines.slice(0, 6).forEach((rawLine, idx) => {
      const line = rawLine.slice(0, 24);
      const ly = textY + idx * mainLineH;
      const tw = Math.ceil(ctx.measureText(line).width);
      ctx.fillStyle = bgColor;
      ctx.fillRect(Math.max(0, textX - 2), Math.max(0, ly - 1), tw + 4, mainLineH);
      ctx.fillStyle = textColor;
      ctx.fillText(line, textX, ly);
    });
  }

  if (overlayText) {
    const ovrLine = overlayText.slice(0, 24);
    const yPos = customText
      ? Math.min(Math.max(0, 80 - ovrLineH), textY + customText.split(/\\n|\r?\n/).slice(0, 6).length * mainLineH + 2)
      : textY;
    ctx.font = `bold ${ovrFontPx}px "JetBrains Mono", monospace`;
    const tw = Math.ceil(ctx.measureText(ovrLine).width);
    ctx.fillStyle = bgColor;
    ctx.fillRect(Math.max(0, textX - 2), Math.max(0, yPos - 1), tw + 4, ovrLineH);
    ctx.fillStyle = textColor;
    ctx.fillText(ovrLine, textX, yPos);
  }

  // Build concise status string for tooltip / zoomed inspector
  const parts: string[] = [`ST7735 ${width}x${height}`];
  if (streamingCamera) parts.push(`CAM LIVE (${input.frameStats.fps.toFixed(0)} FPS)`);
  else if (hasCameraSource) parts.push('CAM WIRED');
  if (customText) parts.push(`TXT "${customText.slice(0, 14)}"`);
  if (overlayText) parts.push(`OVR ${overlayText.slice(0, 14)}`);
  if (!hasCameraSource && !customText && !overlayText && !imageChain.some((n) => n.type === 'osd_annotator' || n.type === 'custom_drawing')) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '8.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ST7735 READY', 80, 32);
    ctx.fillStyle = '#64748B';
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('Wire cam or set text', 80, 48);
    parts.push('READY');
  }

  return {
    hasLcdNode: true,
    backlightOn: true,
    width,
    height,
    rotation,
    streamingCamera,
    summaryText: parts.join(' · '),
    lcdNodeId: lcdNode.id,
  };
}
