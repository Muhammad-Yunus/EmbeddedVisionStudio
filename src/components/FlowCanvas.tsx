import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  Save,
  Plus,
  Minus,
  Maximize2,
  Scan,
  Trash2,
  Camera,
  Sliders,
  Cpu,
  GitBranch,
  Monitor,
  HardDrive,
  CircleDot,
  Usb,
  Volume2,
  Radio,
  Lightbulb,
  ScanFace,
  PersonStanding,
  Crosshair,
  Pentagon,
  QrCode,
  Gauge,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ConnectionMode,
  FlowEdge,
  FlowNode,
  GraphProblem,
  NodeThemeColor,
} from '../types/studio';
import { NODE_LIBRARY_CATALOG, NodeTemplate } from '../data/nodeCatalog';
import { resolveLcdHexColor } from '../hardware/st7735TwinRenderer';
import {
  parseCustomDrawingLayers,
  renderCustomDrawingLayers,
} from '../drawing/customDrawingTypes';
import {
  PORT_TYPE_META,
  PORT_TYPE_ORDER,
  PortDataType,
  getPortTooltip,
  getSuggestedNextNodes,
  isPortTypeCompatible,
} from '../data/portCompatibility';

interface FlowCanvasProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  problems: GraphProblem[];
  isValid: boolean;
  showNodePreviews: boolean;
  onToggleNodePreviews: () => void;
  onSaveGraph: () => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onUpdateNodeParam: (nodeId: string, key: string, value: string | number | boolean) => void;
  onToggleSinglePreview: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onAddEdge: (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDropNewNode: (template: NodeTemplate, x: number, y: number) => void;
  onAddNodeAndConnect?: (
    template: NodeTemplate,
    x: number,
    y: number,
    sourceNodeId: string,
    sourcePortId: string,
    targetPortId: string
  ) => void;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onOpenNodeProperties: (nodeId: string) => void;
  selectedEdgeId?: string | null;
  onSelectEdge?: (edgeId: string | null) => void;
  onOpenEdgeProperties?: (edgeId: string) => void;
  liveFrameCanvas: HTMLCanvasElement | null;
  frameVersion: number;
  connectionMode: ConnectionMode;
  fitRequestVersion?: number;
}

// Fluent Design System pastel header + crisp border tokens matching attachments 1 & 3
const THEME_STYLES: Record<
  NodeThemeColor,
  { headerBg: string; border: string; headerText: string; accent: string }
> = {
  peach: { headerBg: '#FDE7DC', border: '#F0B89E', headerText: '#552919', accent: '#E07A5F' },
  sky: { headerBg: '#E0EEFC', border: '#9EC3EC', headerText: '#1D3E63', accent: '#3B82F6' },
  periwinkle: { headerBg: '#E1ECFA', border: '#A3C2ED', headerText: '#213B66', accent: '#4F74C9' },
  lavender: { headerBg: '#ECE4FC', border: '#C2ACED', headerText: '#3E2769', accent: '#8B5CF6' },
  mint: { headerBg: '#DAF2E5', border: '#99D4B5', headerText: '#14492E', accent: '#10B981' },
  butter: { headerBg: '#FCF2CE', border: '#E5CD7B', headerText: '#614A0E', accent: '#D99B00' },
  cyan: { headerBg: '#DFF0FA', border: '#9ACAE8', headerText: '#16455E', accent: '#0284C7' },
};

function renderHeaderIcon(type: string) {
  const cls = 'w-3.5 h-3.5 shrink-0 opacity-80';
  switch (type) {
    case 'camera_input':
    case 'video_reader':
    case 'frame_grabber':
    case 'image_file_loader':
      return <Camera className={cls} />;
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
      return <Sliders className={cls} />;
    case 'face_detection':
    case 'face_recognition':
      return <ScanFace className={cls} />;
    case 'pose_estimation':
      return <PersonStanding className={cls} />;
    case 'object_tracker':
    case 'counting_line':
    case 'optical_flow':
    case 'keypoint_tracker':
    case 'template_matching':
    case 'motion_diff':
      return <Crosshair className={cls} />;
    case 'polygon_zone':
      return <Pentagon className={cls} />;
    case 'apriltag_detector':
    case 'code_scanner':
      return <QrCode className={cls} />;
    case 'tflite_inference':
    case 'object_detection':
    case 'classification':
    case 'semantic_segmentation':
    case 'person_detector':
    case 'blob_detector':
      return <Cpu className={cls} />;
    case 'pid_controller':
    case 'servo_controller':
      return <Gauge className={cls} />;
    case 'decision_logic':
    case 'threshold_comparator':
    case 'signal_latch':
    case 'timer_trigger':
      return <GitBranch className={cls} />;
    case 'lcd_display':
    case 'osd_annotator':
    case 'custom_drawing':
      return <Monitor className={cls} />;
    case 'sd_card_storage':
    case 'sd_card_mount':
    case 'mjpeg_recorder':
      return <HardDrive className={cls} />;
    case 'push_button':
      return <CircleDot className={cls} />;
    case 'usb_vcp_debug':
    case 'uart_serial':
      return <Usb className={cls} />;
    case 'pwm_buzzer':
      return <Volume2 className={cls} />;
    case 'i2c_sensor':
    case 'spi_device':
    case 'can_bus':
      return <Radio className={cls} />;
    default:
      return <Lightbulb className={cls} />;
  }
}

interface NodeLivePreviewProps {
  node: FlowNode;
  allNodes: FlowNode[];
  allEdges: FlowEdge[];
  hasUpstreamImage: boolean;
  hasDetectionsInput?: boolean;
  liveFrameCanvas: HTMLCanvasElement | null;
  frameVersion: number;
  stage?: 'raw' | 'preprocess' | 'detect' | 'display' | 'storage';
  connectionMode: ConnectionMode;
}

const IMAGE_SOURCE_TYPES = new Set([
  'camera_input',
  'video_reader',
  'frame_grabber',
  'image_file_loader',
]);

function collectUpstreamImageNodes(
  startNodeId: string,
  portId: string,
  allNodes: FlowNode[],
  allEdges: FlowEdge[]
): FlowNode[] {
  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const ordered: FlowNode[] = [];
  const dfs = (nid: string, requiredPort: string | null) => {
    const incoming = allEdges.filter(
      (e) => e.targetNodeId === nid && (requiredPort === null || e.targetPortId === requiredPort)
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

const NodeLivePreview: React.FC<NodeLivePreviewProps> = ({
  node,
  allNodes,
  allEdges,
  hasUpstreamImage,
  hasDetectionsInput = false,
  liveFrameCanvas,
  frameVersion,
  stage = 'raw',
  connectionMode,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawPlaceholder = (label: string, accent = '#94A3B8') => {
      ctx.fillStyle = '#181B20';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, w / 2, h / 2 + 3);
    };

    const isSource = IMAGE_SOURCE_TYPES.has(node.type);
    const hasLiveVideo = Boolean(liveFrameCanvas && connectionMode !== 'disconnected' && frameVersion > 0);

    // Special handling for onboard 0.96" ST7735 LCD Display:
    // supports standalone canvas text mode even without a camera stream wired!
    if (node.type === 'lcd_display') {
      const customText = typeof node.params.text === 'string' ? node.params.text.trim() : '';
      const bgCss = resolveLcdHexColor(node.params.bgColor, '#090D14');
      const textCss = resolveLcdHexColor(node.params.textColor, '#FFE033');
      const backlightOn = node.params.backlight !== false;
      const rot = ((Math.round(Number(node.params.rotation ?? 1)) % 4) + 4) % 4;
      const padX = 6;
      const padY = 5;
      const innerW = w - padX * 2;
      const innerH = h - padY * 2;

      ctx.fillStyle = '#111317';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = backlightOn ? bgCss : '#07090D';
      ctx.fillRect(padX, padY, innerW, innerH);

      if (hasUpstreamImage && hasLiveVideo && liveFrameCanvas) {
        ctx.save();
        if (rot === 2 || rot === 3) {
          ctx.translate(padX + innerW, padY + innerH);
          ctx.scale(-1, -1);
          ctx.drawImage(liveFrameCanvas, 0, 0, innerW, innerH);
        } else {
          ctx.drawImage(liveFrameCanvas, padX, padY, innerW, innerH);
        }
        ctx.restore();
      }

      const drawShape = typeof node.params.drawShape === 'string' ? node.params.drawShape : 'none';
      const scaleX = innerW / Math.max(1, Number(node.params.width ?? 160));
      const scaleY = innerH / Math.max(1, Number(node.params.height ?? 80));

      if (drawShape !== 'none') {
        const sx = Number(node.params.shapeX ?? 8);
        const sy = Number(node.params.shapeY ?? 8);
        const sw = Number(node.params.shapeW ?? 40);
        const sh = Number(node.params.shapeH ?? 24);
        const shapeCss = resolveLcdHexColor(node.params.shapeColor, '#00FFFF');
        ctx.save();
        ctx.strokeStyle = shapeCss;
        ctx.fillStyle = shapeCss;
        ctx.lineWidth = 1.25;
        if (drawShape === 'rect') {
          ctx.strokeRect(padX + sx * scaleX, padY + sy * scaleY, sw * scaleX, sh * scaleY);
        } else if (drawShape === 'filled_rect') {
          ctx.fillRect(padX + sx * scaleX, padY + sy * scaleY, sw * scaleX, sh * scaleY);
        } else if (drawShape === 'circle') {
          ctx.beginPath();
          ctx.arc(padX + sx * scaleX, padY + sy * scaleY, Math.max(1, sw * ((scaleX + scaleY) / 2)), 0, Math.PI * 2);
          ctx.stroke();
        } else if (drawShape === 'line') {
          ctx.beginPath();
          ctx.moveTo(padX + sx * scaleX, padY + sy * scaleY);
          ctx.lineTo(padX + sw * scaleX, padY + sh * scaleY);
          ctx.stroke();
        } else if (drawShape === 'cross') {
          const cx = padX + sx * scaleX;
          const cy = padY + sy * scaleY;
          const r = Math.max(2, sw * scaleX);
          ctx.beginPath();
          ctx.moveTo(cx - r, cy);
          ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx, cy + r);
          ctx.stroke();
        }
        ctx.restore();
      }

      const upstreamChain = collectUpstreamImageNodes(node.id, 'image', allNodes, allEdges);
      const hasUpstreamCustomDraw = upstreamChain.some(
        (n) => n.type === 'custom_drawing' || n.type === 'osd_annotator' || n.type === 'counting_line'
      );

      // Render upstream wired visual overlay stages (custom_drawing, counting_line, osd_annotator)
      if (hasUpstreamCustomDraw) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padX, padY, innerW, innerH);
        ctx.clip();
        ctx.translate(padX, padY);
        for (const up of upstreamChain) {
          if (up.type === 'counting_line') {
            const x1 = (Number(up.params.x1 ?? 0) / 160) * innerW;
            const y1 = (Number(up.params.y1 ?? 60) / 120) * innerH;
            const x2 = (Number(up.params.x2 ?? 160) / 160) * innerW;
            const y2 = (Number(up.params.y2 ?? 60) / 120) * innerH;
            ctx.strokeStyle = '#FACC15';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          } else if (up.type === 'osd_annotator') {
            const ox = Math.max(0, Math.min(innerW - 20, Number(up.params.x ?? 4) * scaleX));
            const oy = Math.max(0, Math.min(innerH - 10, Number(up.params.y ?? 4) * scaleY));
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.font = 'bold 8px "JetBrains Mono", monospace';
            ctx.fillStyle = '#FFFF00';
            ctx.fillText(String(up.params.prefix ?? 'VAL:').slice(0, 18), ox, oy);
            if (up.params.showCrosshair) {
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(innerW / 2 - 5, innerH / 2);
              ctx.lineTo(innerW / 2 + 5, innerH / 2);
              ctx.moveTo(innerW / 2, innerH / 2 - 5);
              ctx.lineTo(innerW / 2, innerH / 2 + 5);
              ctx.stroke();
            }
          } else if (up.type === 'custom_drawing') {
            const cw = Math.max(40, Number(up.params.canvasWidth ?? 160) || 160);
            const ch = Math.max(40, Number(up.params.canvasHeight ?? 80) || 80);
            const parsedLayers = parseCustomDrawingLayers(up.params.layersJson);
            renderCustomDrawingLayers(ctx, cw, ch, innerW, innerH, parsedLayers, {
              drawSampleWhenEmpty: false,
              sampleCtx: { label: '', value: 0, score: 0, fps: 0, count: 0, boxes: [], keypoints: [] },
            });
          }
        }
        ctx.restore();
      }

      if (customText) {
        const textX = Number(node.params.textX ?? 4);
        const textY = Number(node.params.textY ?? 4);
        const fontScale = Math.max(1, Math.min(4, Math.round(Number(node.params.fontSize ?? 1) || 1)));
        const fontPx = Math.min(34, 9 * fontScale);
        const lineH = Math.round(fontPx * 1.22);
        ctx.font = `600 ${fontPx}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        customText
          .split(/\\n|\r?\n/)
          .slice(0, 5)
          .forEach((line, idx) => {
            const dx = padX + textX * scaleX;
            const dy = padY + (textY + idx * 12 * fontScale) * scaleY;
            const tw = Math.ceil(ctx.measureText(line).width);
            ctx.fillStyle = bgCss;
            ctx.fillRect(Math.max(padX, dx - 2), Math.max(padY, dy - 1), tw + 4, lineH);
            ctx.fillStyle = textCss;
            ctx.fillText(line, dx, dy);
          });
      } else if (drawShape === 'none' && !hasUpstreamImage && !hasUpstreamCustomDraw) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('ST7735 IDLE', w / 2, h / 2);
      } else if (drawShape === 'none' && !hasLiveVideo && !hasUpstreamCustomDraw) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('AWAITING STREAM', w / 2, h / 2);
      }

      if (!backlightOn) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(padX, padY, innerW, innerH);
      }

      ctx.strokeStyle = '#64748B';
      ctx.strokeRect(padX - 0.5, padY - 0.5, innerW + 1, innerH + 1);
      return;
    }

    if (node.type === 'custom_drawing') {
      const cw = Math.max(40, Number(node.params.canvasWidth ?? 160) || 160);
      const ch = Math.max(40, Number(node.params.canvasHeight ?? 80) || 80);
      const bgTransparent = Boolean(node.params.bgTransparent);
      const bgCss = resolveLcdHexColor(node.params.bgColor, '#0B0F17');
      ctx.fillStyle = bgTransparent ? '#0E1218' : bgCss;
      ctx.fillRect(0, 0, w, h);
      if (hasUpstreamImage && hasLiveVideo && liveFrameCanvas) {
        ctx.drawImage(liveFrameCanvas, 0, 0, w, h);
      }
      const parsedLayers = parseCustomDrawingLayers(node.params.layersJson);
      renderCustomDrawingLayers(ctx, cw, ch, w, h, parsedLayers, {
        drawSampleWhenEmpty: false,
        sampleCtx: { label: '', value: 0, score: 0, fps: 0, count: 0, boxes: [], keypoints: [] },
      });
      return;
    }

    // Downstream processing / AI blocks with NO wired upstream image source MUST NOT show camera pixels
    if (!isSource && !hasUpstreamImage) {
      drawPlaceholder('NO IMAGE INPUT', '#F59E0B');
      return;
    }

    if (!hasLiveVideo || !liveFrameCanvas) {
      drawPlaceholder('AWAITING STREAM');
      return;
    }

    ctx.save();
    if (node.type === 'binary_threshold') {
      ctx.filter = node.params.invert
        ? 'grayscale(1) contrast(6) invert(1)'
        : 'grayscale(1) contrast(6)';
    } else if (node.type === 'canny_edges') {
      ctx.filter = 'grayscale(1) contrast(3.2) brightness(0.9)';
    } else if (node.type === 'image_preprocessor') {
      ctx.filter = node.params.grayscale ? 'grayscale(1) contrast(1.12)' : 'contrast(1.12) saturate(1.15)';
    } else if (node.type === 'color_gamma_corr') {
      const c = Math.max(0.2, Math.min(3, Number(node.params.contrast ?? 1.15)));
      const b = Math.max(0.3, Math.min(2.5, 1 + Number(node.params.brightness ?? 0)));
      ctx.filter = `contrast(${c.toFixed(2)}) brightness(${b.toFixed(2)})`;
    } else if (stage === 'preprocess') {
      ctx.filter = 'contrast(1.1) saturate(1.1)';
    }

    if (node.type === 'rotation_warp') {
      const zRot = (Number(node.params.zRotDeg ?? 0) * Math.PI) / 180;
      const zoom = Math.max(0.3, Math.min(3, Number(node.params.zoom ?? 1)));
      ctx.fillStyle = '#0F131A';
      ctx.fillRect(0, 0, w, h);
      ctx.translate(w / 2, h / 2);
      ctx.rotate(zRot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(liveFrameCanvas, -w / 2, -h / 2, w, h);
    } else {
      ctx.drawImage(liveFrameCanvas, 0, 0, w, h);
    }
    ctx.restore();

    if (node.type === 'osd_annotator') {
      const prefix = String(node.params.prefix ?? 'VAL:');
      const boxCss = resolveLcdHexColor(node.params.boxColor, '#00FF00');
      const drawMode = String(node.params.drawMode ?? 'box');
      if (hasDetectionsInput) {
        const bx = 42;
        const by = 22;
        const bw = 62;
        const bh = 38;
        ctx.save();
        ctx.strokeStyle = boxCss;
        ctx.fillStyle = boxCss;
        ctx.lineWidth = 1.25;
        if (drawMode === 'box') {
          ctx.strokeRect(bx, by, bw, bh);
        } else if (drawMode === 'corners') {
          const cl = 10;
          ctx.beginPath();
          ctx.moveTo(bx, by + cl); ctx.lineTo(bx, by); ctx.lineTo(bx + cl, by);
          ctx.moveTo(bx + bw - cl, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cl);
          ctx.moveTo(bx, by + bh - cl); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + cl, by + bh);
          ctx.moveTo(bx + bw - cl, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - cl);
          ctx.stroke();
        } else if (drawMode === 'center') {
          const cx = bx + bw / 2;
          const cy = by + bh / 2;
          ctx.beginPath();
          ctx.moveTo(cx - 5, cy); ctx.lineTo(cx + 5, cy);
          ctx.moveTo(cx, cy - 5); ctx.lineTo(cx, cy + 5);
          ctx.stroke();
        }
        if (node.params.showLabels !== false) {
          ctx.font = '600 7.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText('BOX 92%', bx, by - 3);
        }
        ctx.restore();
      }
      ctx.fillStyle = '#FFE033';
      ctx.font = '600 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(prefix, Math.min(w - 30, Math.max(3, Number(node.params.x ?? 4))), Math.min(h - 6, Math.max(10, Number(node.params.y ?? 4) + 8)));
      if (node.params.showCrosshair) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(w / 2 - 7, h / 2);
        ctx.lineTo(w / 2 + 7, h / 2);
        ctx.moveTo(w / 2, h / 2 - 7);
        ctx.lineTo(w / 2, h / 2 + 7);
        ctx.stroke();
      }
    }
  }, [node, allNodes, allEdges, hasUpstreamImage, hasDetectionsInput, liveFrameCanvas, frameVersion, stage, connectionMode]);

  return (
    <div
      className={`rounded-[6px] overflow-hidden border bg-[#181B20] my-1.5 ${
        stage === 'display' ? 'border-[#374151] p-1 bg-[#23262B]' : 'border-[#D4D8DF]'
      }`}
    >
      <canvas ref={canvasRef} width={152} height={84} className="w-full h-[74px] block rounded-[3px]" />
    </div>
  );
};

export const FlowCanvas: React.FC<FlowCanvasProps> = ({
  nodes,
  edges,
  problems,
  isValid,
  showNodePreviews,
  onToggleNodePreviews,
  onSaveGraph,
  onMoveNode,
  onUpdateNodeParam,
  onToggleSinglePreview,
  onDeleteNode,
  onAddEdge,
  onDeleteEdge,
  onDropNewNode,
  onAddNodeAndConnect,
  selectedNodeId,
  onSelectNode,
  onOpenNodeProperties,
  selectedEdgeId: controlledSelectedEdgeId,
  onSelectEdge: controlledOnSelectEdge,
  onOpenEdgeProperties,
  liveFrameCanvas,
  frameVersion,
  connectionMode,
  fitRequestVersion = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const userInteractedRef = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;
  const [internalSelectedEdgeId, setInternalSelectedEdgeId] = useState<string | null>(null);
  const selectedEdgeId =
    controlledSelectedEdgeId !== undefined ? controlledSelectedEdgeId : internalSelectedEdgeId;
  const setSelectedEdgeId = useCallback(
    (edgeId: string | null) => {
      if (controlledOnSelectEdge) {
        controlledOnSelectEdge(edgeId);
      } else {
        setInternalSelectedEdgeId(edgeId);
      }
    },
    [controlledOnSelectEdge]
  );
  const [wireToast, setWireToast] = useState<string | null>(null);
  const wireToastTimerRef = useRef<number | null>(null);
  const [quickConnect, setQuickConnect] = useState<{
    sourceNodeId: string;
    sourcePortId: string;
    sourceType: PortDataType;
    worldX: number;
    worldY: number;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [quickSearch, setQuickSearch] = useState('');
  const quickSearchInputRef = useRef<HTMLInputElement | null>(null);

  const showWireError = useCallback((msg: string) => {
    setWireToast(msg);
    if (wireToastTimerRef.current) window.clearTimeout(wireToastTimerRef.current);
    wireToastTimerRef.current = window.setTimeout(() => setWireToast(null), 3200);
  }, []);

  useEffect(() => {
    if (quickConnect) {
      const t = window.setTimeout(() => quickSearchInputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [quickConnect]);

  useEffect(() => {
    return () => {
      if (wireToastTimerRef.current) window.clearTimeout(wireToastTimerRef.current);
    };
  }, []);

  const dragRef = useRef<{
    type: 'node' | 'pan' | 'wire';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    sourcePortId?: string;
    sourceType?: PortDataType;
    pointerId?: number;
    hasMoved?: boolean;
  } | null>(null);
  const lastNodeTapRef = useRef<{ nodeId: string; time: number } | null>(null);

  const [wireDraft, setWireDraft] = useState<{
    sourceNodeId: string;
    sourcePortId: string;
    sourceType: PortDataType;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  // Compute which nodes actually receive an upstream image frame along image-typed edges
  const imageReachableNodeIds = useMemo(() => {
    const nodeMap = new Map<string, FlowNode>();
    nodes.forEach((n) => nodeMap.set(n.id, n));

    const reachable = new Set<string>();
    const queue: string[] = [];
    for (const n of nodes) {
      if (IMAGE_SOURCE_TYPES.has(n.type)) {
        reachable.add(n.id);
        queue.push(n.id);
      }
    }

    while (queue.length > 0) {
      const currId = queue.shift()!;
      const currNode = nodeMap.get(currId);
      if (!currNode) continue;

      for (const edge of edges) {
        if (edge.sourceNodeId !== currId) continue;
        const srcPort = currNode.outputs.find((p) => p.id === edge.sourcePortId);
        const tgtNode = nodeMap.get(edge.targetNodeId);
        const tgtPort = tgtNode?.inputs.find((p) => p.id === edge.targetPortId);
        if (srcPort?.dataType === 'image' && tgtPort?.dataType === 'image' && !reachable.has(edge.targetNodeId)) {
          reachable.add(edge.targetNodeId);
          queue.push(edge.targetNodeId);
        }
      }
    }

    return reachable;
  }, [nodes, edges]);

  const handleFitView = useCallback(() => {
    const el = containerRef.current;
    if (!el || nodes.length === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return false;

    const cardEls = el.querySelectorAll<HTMLElement>('[data-node-id-card]');
    const measuredHeightById = new Map<string, number>();
    cardEls.forEach((card) => {
      const id = card.dataset.nodeIdCard;
      if (id && card.offsetHeight > 0) {
        measuredHeightById.set(id, card.offsetHeight);
      }
    });

    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + n.width));
    const maxY = Math.max(
      ...nodes.map((n) => n.y + (measuredHeightById.get(n.id) ?? (n.hasPreview ? 204 : 114)))
    );

    const padX = 28;
    const topToolbarH = 56;
    const padBottom = 20;
    const availW = Math.max(200, rect.width - padX * 2);
    const availH = Math.max(200, rect.height - topToolbarH - padBottom);
    const contentW = Math.max(200, maxX - minX);
    const contentH = Math.max(200, maxY - minY);

    const nextZoom = Math.min(1.25, Math.max(0.45, Math.min(availW / contentW, availH / contentH)));
    const centeredX = Math.round((rect.width - contentW * nextZoom) / 2 - minX * nextZoom);
    const centeredY = Math.round(topToolbarH + (availH - contentH * nextZoom) / 2 - minY * nextZoom);

    setZoom(Number(nextZoom.toFixed(3)));
    setPan({ x: centeredX, y: Math.max(Math.round(topToolbarH - minY * nextZoom), centeredY) });
    return true;
  }, [nodes]);

  const handleFitViewRef = useRef(handleFitView);
  handleFitViewRef.current = handleFitView;

  // Trigger clean fit only when an explicit fitRequestVersion bump occurs (preset/project load or AI graph replace)
  useEffect(() => {
    if (fitRequestVersion <= 0) return;
    userInteractedRef.current = false;
    const raf = requestAnimationFrame(() => handleFitViewRef.current());
    const t = window.setTimeout(() => handleFitViewRef.current(), 80);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [fitRequestVersion]);

  // Fit immediately on mount, font load, and container resize (until the user manually pans or zooms)
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const fitIfAuto = () => {
      if (!userInteractedRef.current) {
        handleFitView();
      }
    };

    fitIfAuto();
    const timer = window.setTimeout(fitIfAuto, 60);
    const raf = requestAnimationFrame(fitIfAuto);

    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) fitIfAuto();
    });

    const ro = new ResizeObserver(() => {
      fitIfAuto();
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [handleFitView]);

  const PORT_Y_OFFSET = 66.5;
  const PORT_ROW_HEIGHT = 18;

  const getPortPosition = useCallback((node: FlowNode, portId: string, direction: 'in' | 'out') => {
    const list = direction === 'in' ? node.inputs : node.outputs;
    const idx = Math.max(
      0,
      list.findIndex((p) => p.id === portId)
    );
    const x = direction === 'in' ? node.x : node.x + node.width;
    const y = node.y + PORT_Y_OFFSET + idx * PORT_ROW_HEIGHT;
    return { x, y };
  }, []);

  // Clear selectedEdgeId if that edge was removed externally (e.g. node deletion or graph switch)
  useEffect(() => {
    if (selectedEdgeId && !edges.some((e) => e.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [edges, selectedEdgeId, setSelectedEdgeId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active?.tagName === 'INPUT' ||
        active?.tagName === 'SELECT' ||
        active?.tagName === 'TEXTAREA' ||
        active?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setSelectedEdgeId(null);
        onSelectNode(null);
        setWireDraft(null);
        setQuickConnect(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId) {
          e.preventDefault();
          onDeleteEdge(selectedEdgeId);
          setSelectedEdgeId(null);
        } else if (selectedNodeId) {
          e.preventDefault();
          onDeleteNode(selectedNodeId);
          onSelectNode(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEdgeId, selectedNodeId, onDeleteEdge, onDeleteNode, onSelectNode, setSelectedEdgeId]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-node-card]')) return;
    if ((e.target as HTMLElement).closest('[data-edge-id]')) return;
    if ((e.target as HTMLElement).closest('[data-canvas-ui]')) return;
    containerRef.current?.focus({ preventScroll: true });
    onSelectNode(null);
    setSelectedEdgeId(null);
    setQuickConnect(null);
    dragRef.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.type === 'pan') {
      userInteractedRef.current = true;
      setPan({
        x: drag.origX + (e.clientX - drag.startX),
        y: drag.origY + (e.clientY - drag.startY),
      });
    } else if (drag.type === 'node' && drag.nodeId) {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.hasMoved) {
        if (dist < 4) return;
        drag.hasMoved = true;
        if (drag.pointerId !== undefined) {
          try {
            containerRef.current?.setPointerCapture(drag.pointerId);
          } catch {
            // ignore if pointer already released
          }
        }
      }
      userInteractedRef.current = true;
      const dx = (e.clientX - drag.startX) / zoom;
      const dy = (e.clientY - drag.startY) / zoom;
      onMoveNode(drag.nodeId, Math.round(drag.origX + dx), Math.round(drag.origY + dy));
    } else if (drag.type === 'wire' && wireDraft) {
      const world = screenToWorld(e.clientX, e.clientY);
      setWireDraft((prev) => (prev ? { ...prev, x2: world.x, y2: world.y } : null));
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.type === 'wire' && wireDraft) {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const targetPort = el?.closest('[data-port-in]') as HTMLElement | null;
      if (targetPort) {
        const targetNodeId = targetPort.dataset.nodeId;
        const targetPortId = targetPort.dataset.portId;
        if (targetNodeId && targetPortId && targetNodeId !== wireDraft.sourceNodeId) {
          const tgtNode = nodes.find((n) => n.id === targetNodeId);
          const tgtPort = tgtNode?.inputs.find((p) => p.id === targetPortId);
          if (tgtPort && isPortTypeCompatible(wireDraft.sourceType, tgtPort.dataType)) {
            onAddEdge(wireDraft.sourceNodeId, wireDraft.sourcePortId, targetNodeId, targetPortId);
          } else if (tgtPort) {
            const srcMeta = PORT_TYPE_META[wireDraft.sourceType];
            const tgtMeta = PORT_TYPE_META[tgtPort.dataType];
            showWireError(
              `Incompatible wire: ${srcMeta.shortLabel} cannot connect to "${tgtPort.label}" (${tgtMeta.shortLabel}). Expected ${tgtMeta.acceptsHint}.`
            );
          }
        }
      } else {
        const movedDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        const rect = containerRef.current?.getBoundingClientRect();
        if (movedDist >= 10 && rect && onAddNodeAndConnect) {
          const world = screenToWorld(e.clientX, e.clientY);
          const popW = 264;
          const popH = 330;
          const sx = Math.min(Math.max(12, e.clientX - rect.left), Math.max(12, rect.width - popW - 12));
          const sy = Math.min(Math.max(52, e.clientY - rect.top), Math.max(52, rect.height - popH - 12));
          setQuickSearch('');
          setQuickConnect({
            sourceNodeId: wireDraft.sourceNodeId,
            sourcePortId: wireDraft.sourcePortId,
            sourceType: wireDraft.sourceType,
            worldX: Math.round(world.x),
            worldY: Math.round(world.y - 38),
            screenX: sx,
            screenY: sy,
          });
        }
      }
      setWireDraft(null);
    } else if (drag?.type === 'node' && drag.nodeId && !drag.hasMoved) {
      const now = performance.now();
      const prev = lastNodeTapRef.current;
      if (prev && prev.nodeId === drag.nodeId && now - prev.time <= 420) {
        lastNodeTapRef.current = null;
        onSelectNode(drag.nodeId);
        onOpenNodeProperties(drag.nodeId);
      } else {
        lastNodeTapRef.current = { nodeId: drag.nodeId, time: now };
      }
    }
    if (containerRef.current?.hasPointerCapture(e.pointerId)) {
      try {
        containerRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    dragRef.current = null;
  };

  const handleCanvasPointerCancel = () => {
    dragRef.current = null;
    setWireDraft(null);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-canvas-ui]')) return;
      if (e.deltaY === 0) return;

      e.preventDefault();
      userInteractedRef.current = true;

      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const prevZoom = zoomRef.current;
      const prevPan = panRef.current;
      const step = Math.abs(e.deltaY) < 40 ? 0.06 : 0.12;
      const factor = e.deltaY < 0 ? 1 + step : 1 / (1 + step);
      const nextZoom = Math.min(2.0, Math.max(0.35, Number((prevZoom * factor).toFixed(3))));
      if (nextZoom === prevZoom) return;

      const worldX = (mouseX - prevPan.x) / prevZoom;
      const worldY = (mouseY - prevPan.y) / prevZoom;
      const nextPan = {
        x: mouseX - worldX * nextZoom,
        y: mouseY - worldY * nextZoom,
      };

      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    };

    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const nodeType = e.dataTransfer.getData('application/openmv-node-type');
    if (!nodeType) return;
    const template = NODE_LIBRARY_CATALOG.find((t) => t.type === nodeType);
    if (!template) return;
    const world = screenToWorld(e.clientX, e.clientY);
    onDropNewNode(template, Math.round(world.x - template.width / 2), Math.round(world.y - 30));
  };

  const nodeMap = useMemo(() => {
    const m = new Map<string, FlowNode>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  const quickConnectSuggestions = useMemo(() => {
    if (!quickConnect) return [];
    const srcNode = nodeMap.get(quickConnect.sourceNodeId);
    const srcPort = srcNode?.outputs.find((p) => p.id === quickConnect.sourcePortId);
    if (!srcNode || !srcPort) return [];
    return getSuggestedNextNodes(srcNode, srcPort, quickSearch);
  }, [quickConnect, nodeMap, quickSearch]);

  const buildBezierPath = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(46, Math.abs(x2 - x1) * 0.44);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerCancel}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="relative flex-1 h-full studio-dot-grid overflow-hidden select-none outline-none cursor-grab active:cursor-grabbing"
    >
      {/* Top Floating Canvas Toolbar matching mockup exact layout */}
      <div
        data-canvas-ui
        className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between pointer-events-none"
      >
        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${
            isValid
              ? 'bg-[#ECFDF4] border-[#9FE2BF] text-[#177843]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {isValid ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
          )}
          <span className="whitespace-nowrap">
            {isValid
              ? `Execution Graph Valid (${edges.length} links)`
              : `Graph Errors (${problems.filter((p) => p.severity === 'error').length})`}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleNodePreviews}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${
              showNodePreviews
                ? 'bg-white border-[#DADCE0] text-[#1F2328] hover:bg-[#F7F5F0]'
                : 'bg-[#F3F4F6] border-[#D1D5DB] text-[#6B7280]'
            }`}
          >
            {showNodePreviews ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span className="whitespace-nowrap">Node Previews</span>
          </button>

          <button
            type="button"
            onClick={onSaveGraph}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#DADCE0] text-[#1F2328] text-[12px] font-medium hover:bg-[#F7F5F0] transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
          >
            <Save className="w-3.5 h-3.5 text-[#4B5563]" />
            <span className="whitespace-nowrap">Save Graph</span>
          </button>
        </div>
      </div>

      {/* Bottom-Left Floating Zoom Control Stack matching mockup */}
      <div
        data-canvas-ui
        className="absolute bottom-3 left-3 z-20 flex flex-col bg-white border border-[#DCDCE0] rounded-lg shadow-xs overflow-hidden"
      >
        <button
          type="button"
          onClick={() => {
            userInteractedRef.current = true;
            setZoom((z) => Math.min(2.0, Number((z + 0.1).toFixed(2))));
          }}
          title="Zoom In"
          className="w-7 h-7 flex items-center justify-center text-[#374151] hover:bg-[#F5F2EB] border-b border-[#ECECE8]"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            userInteractedRef.current = true;
            setZoom((z) => Math.max(0.35, Number((z - 0.1).toFixed(2))));
          }}
          title="Zoom Out"
          className="w-7 h-7 flex items-center justify-center text-[#374151] hover:bg-[#F5F2EB] border-b border-[#ECECE8]"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            userInteractedRef.current = false;
            handleFitView();
          }}
          title="Fit Graph to Viewport"
          className="w-7 h-7 flex items-center justify-center text-[#374151] hover:bg-[#F5F2EB] border-b border-[#ECECE8]"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            userInteractedRef.current = true;
            setZoom(1);
            setPan({ x: 24, y: 24 });
          }}
          title="Reset Zoom"
          className="w-7 h-7 flex items-center justify-center text-[#374151] hover:bg-[#F5F2EB]"
        >
          <Scan className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Bottom-Right Compact Wire Type Legend */}
      <div
        data-canvas-ui
        className="absolute bottom-3 right-3 z-20 hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/95 border border-[#DCDCE0] shadow-xs text-[10px] font-mono text-[#4B5563]"
      >
        {PORT_TYPE_ORDER.map((dt) => {
          const meta = PORT_TYPE_META[dt];
          return (
            <span
              key={dt}
              title={`${meta.label}: ${meta.description}`}
              className="inline-flex items-center gap-1 cursor-help"
            >
              <span
                style={{ backgroundColor: meta.color }}
                className="w-2 h-2 rounded-full shrink-0"
              />
              <span>{meta.shortLabel}</span>
            </span>
          );
        })}
      </div>

      {/* Wire Incompatibility Feedback Toast */}
      {wireToast && (
        <div
          data-canvas-ui
          className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-[#991B1B] text-[11.5px] font-medium shadow-md max-w-[90%]"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
          <span className="truncate">{wireToast}</span>
        </div>
      )}

      {/* Quick-Connect Next-Node Suggestion Popover */}
      {quickConnect && (() => {
        const srcNode = nodeMap.get(quickConnect.sourceNodeId);
        const srcPort = srcNode?.outputs.find((p) => p.id === quickConnect.sourcePortId);
        if (!srcNode || !srcPort) return null;
        const srcMeta = PORT_TYPE_META[srcPort.dataType];
        const recommended = quickConnectSuggestions.filter((s) => s.recommended);
        const others = quickConnectSuggestions.filter((s) => !s.recommended);

        const renderRow = (item: typeof quickConnectSuggestions[number]) => {
          const tgtMeta = PORT_TYPE_META[item.targetPort.dataType];
          return (
            <button
              key={item.template.type}
              type="button"
              onClick={() => {
                onAddNodeAndConnect?.(
                  item.template,
                  quickConnect.worldX,
                  quickConnect.worldY,
                  quickConnect.sourceNodeId,
                  quickConnect.sourcePortId,
                  item.targetPort.id
                );
                setQuickConnect(null);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#F5F2EB] flex items-start gap-2 transition-colors group"
            >
              <span
                style={{
                  backgroundColor: THEME_STYLES[item.template.theme]?.headerBg ?? '#EFF6FF',
                  borderColor: THEME_STYLES[item.template.theme]?.border ?? '#BFDBFE',
                  color: THEME_STYLES[item.template.theme]?.headerText ?? '#1E3A8A',
                }}
                className="mt-0.5 p-1 rounded-md border shrink-0"
              >
                {renderHeaderIcon(item.template.type)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11.5px] font-semibold text-[#1F2328] truncate">
                    {item.template.title}
                  </span>
                  <span
                    style={{
                      backgroundColor: tgtMeta.bg,
                      borderColor: tgtMeta.border,
                      color: tgtMeta.color,
                    }}
                    className="px-1 py-px rounded border font-mono text-[8.5px] font-semibold shrink-0"
                  >
                    → {item.targetPort.label}
                  </span>
                </div>
                <div className="text-[10px] text-[#6B7280] truncate">{item.reason}</div>
              </div>
            </button>
          );
        };

        return (
          <div
            data-canvas-ui
            style={{ left: quickConnect.screenX, top: quickConnect.screenY }}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute z-40 w-[264px] max-h-[330px] flex flex-col bg-white border border-[#DCDCE0] rounded-xl shadow-[0_10px_30px_rgba(15,23,42,0.16)] overflow-hidden"
          >
            <div className="px-3 py-2 bg-[#FAF9F6] border-b border-[#EAE6DC] flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#C99616] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[#1F2328] truncate">
                    Connect from {srcNode.title}
                  </div>
                  <div className="flex items-center gap-1 text-[9.5px] text-[#6B7280]">
                    <span className="font-mono truncate">{srcPort.label}</span>
                    <span
                      style={{
                        backgroundColor: srcMeta.bg,
                        borderColor: srcMeta.border,
                        color: srcMeta.color,
                      }}
                      className="px-1 py-px rounded border font-mono text-[8.5px] font-semibold"
                    >
                      {srcMeta.shortLabel}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickConnect(null)}
                className="p-0.5 rounded hover:bg-black/10 text-[#6B7280]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-2.5 py-1.5 border-b border-[#F1EFEA]">
              <div className="relative">
                <Search className="w-3 h-3 text-[#9CA3AF] absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  ref={quickSearchInputRef}
                  type="text"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setQuickConnect(null);
                    if (e.key === 'Enter' && quickConnectSuggestions.length > 0) {
                      const top = quickConnectSuggestions[0];
                      onAddNodeAndConnect?.(
                        top.template,
                        quickConnect.worldX,
                        quickConnect.worldY,
                        quickConnect.sourceNodeId,
                        quickConnect.sourcePortId,
                        top.targetPort.id
                      );
                      setQuickConnect(null);
                    }
                  }}
                  placeholder="Filter compatible nodes..."
                  className="w-full pl-6 pr-2 py-1 rounded-md border border-[#E2E6ED] bg-[#FAFBFD] text-[11px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {quickConnectSuggestions.length === 0 ? (
                <div className="py-5 px-3 text-center text-[11px] text-[#6B7280]">
                  No compatible nodes match "{quickSearch}".
                </div>
              ) : (
                <>
                  {recommended.length > 0 && (
                    <div>
                      <div className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-[#9A7410]">
                        Recommended Next
                      </div>
                      <div className="space-y-0.5">{recommended.map(renderRow)}</div>
                    </div>
                  )}
                  {others.length > 0 && (
                    <div>
                      <div className="px-2 pt-1.5 pb-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-[#6B7280]">
                        Other Compatible ({others.length})
                      </div>
                      <div className="space-y-0.5">{others.map(renderRow)}</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* Transformed World Space */}
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
        }}
        className="absolute inset-0 pointer-events-none"
      >
        {/* SVG Edges Layer */}
        <svg className="overflow-visible absolute top-0 left-0 w-1 h-1 pointer-events-none">
          {edges.map((edge) => {
            const src = nodeMap.get(edge.sourceNodeId);
            const tgt = nodeMap.get(edge.targetNodeId);
            if (!src || !tgt) return null;
            const srcPort = src.outputs.find((p) => p.id === edge.sourcePortId);
            const tgtPort = tgt.inputs.find((p) => p.id === edge.targetPortId);
            const srcType: PortDataType = srcPort?.dataType ?? 'any';
            const tgtType: PortDataType = tgtPort?.dataType ?? 'any';
            const compatible = isPortTypeCompatible(srcType, tgtType);
            const typeColor = PORT_TYPE_META[srcType].color;
            const p1 = getPortPosition(src, edge.sourcePortId, 'out');
            const p2 = getPortPosition(tgt, edge.targetPortId, 'in');
            const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y);
            const isSelected = selectedEdgeId === edge.id;
            const midX = (p1.x + p2.x) / 2;
            const midY = (p1.y + p2.y) / 2;

            return (
              <g
                key={edge.id}
                data-edge-id={edge.id}
                className="pointer-events-auto cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  containerRef.current?.focus({ preventScroll: true });
                  setSelectedEdgeId(edge.id);
                  onSelectNode(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setSelectedEdgeId(edge.id);
                  onSelectNode(null);
                  onOpenEdgeProperties?.(edge.id);
                }}
              >
                <title>
                  {`${src.title}.${srcPort?.label ?? edge.sourcePortId} [${PORT_TYPE_META[srcType].shortLabel}] → ${tgt.title}.${tgtPort?.label ?? edge.targetPortId} [${PORT_TYPE_META[tgtType].shortLabel}] — Double-click for Wire Properties`}
                </title>
                {/* Wide invisible hit target for easy wire selection */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  pointerEvents="stroke"
                />
                {isSelected && (
                  <path
                    d={d}
                    fill="none"
                    stroke="rgba(243, 204, 56, 0.42)"
                    strokeWidth={7}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                )}
                <path
                  d={d}
                  fill="none"
                  stroke={isSelected ? '#C99616' : compatible ? typeColor : '#DC2626'}
                  strokeOpacity={isSelected ? 1 : compatible ? 0.78 : 0.95}
                  strokeWidth={isSelected ? 2.8 : compatible ? 2 : 2.2}
                  strokeDasharray={compatible ? undefined : '5 3'}
                  strokeLinecap="round"
                  pointerEvents="none"
                />
                {isSelected && (
                  <g
                    transform={`translate(${midX}, ${midY})`}
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onDeleteEdge(edge.id);
                      setSelectedEdgeId(null);
                    }}
                  >
                    <title>Delete wire (or press Delete / Backspace)</title>
                    <circle r={8} fill="#FFFFFF" stroke="#C99616" strokeWidth={1.6} />
                    <path
                      d="M -3 -3 L 3 3 M 3 -3 L -3 3"
                      stroke="#B91C1C"
                      strokeWidth={1.6}
                      strokeLinecap="round"
                    />
                  </g>
                )}
              </g>
            );
          })}

          {wireDraft && (
            <path
              d={buildBezierPath(wireDraft.x1, wireDraft.y1, wireDraft.x2, wireDraft.y2)}
              fill="none"
              stroke={PORT_TYPE_META[wireDraft.sourceType].color}
              strokeWidth={2.2}
              strokeDasharray="5 3"
            />
          )}
        </svg>

        {/* Nodes Layer */}
        {nodes.map((node) => {
          const theme = THEME_STYLES[node.theme] ?? THEME_STYLES.sky;
          const isSelected = selectedNodeId === node.id;
          const isDisplayNode = node.type === 'lcd_display' || node.type === 'custom_drawing';
          const canRenderImagePreview =
            Boolean(node.hasPreview) &&
            (isDisplayNode || node.outputs.some((p) => p.dataType === 'image'));

          const previewToggleRow = canRenderImagePreview ? (
            <div className="mt-1 pt-1 flex items-center justify-between">
              <span className="text-[9.5px] text-[#5F6672]">Preview</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSinglePreview(node.id);
                }}
                className={`w-7 h-3.5 rounded-full transition-colors relative ${
                  node.previewEnabled !== false ? 'bg-[#27AE60]' : 'bg-[#CBD5E1]'
                }`}
              >
                <span
                  className={`block w-2.5 h-2.5 rounded-full bg-white shadow-xs transition-transform ${
                    node.previewEnabled !== false ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          ) : null;

          return (
            <div
              key={node.id}
              data-node-card
              data-node-id-card={node.id}
              style={{
                left: node.x,
                top: node.y,
                width: node.width,
                borderColor: isSelected ? '#C99616' : theme.border,
              }}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('button, input, select')) return;
                e.stopPropagation();
                containerRef.current?.focus({ preventScroll: true });
                onSelectNode(node.id);
                setSelectedEdgeId(null);
                dragRef.current = {
                  type: 'node',
                  nodeId: node.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: node.x,
                  origY: node.y,
                  pointerId: e.pointerId,
                  hasMoved: false,
                };
              }}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('button, input, select')) return;
                e.stopPropagation();
                lastNodeTapRef.current = null;
                onSelectNode(node.id);
                onOpenNodeProperties(node.id);
              }}
              className={`absolute pointer-events-auto rounded-[10px] bg-white border-[1.5px] shadow-[0_2px_6px_rgba(15,23,42,0.05)] transition-shadow ${
                isSelected ? 'ring-2 ring-[#F3CC38]/70 shadow-md z-10' : 'hover:shadow-sm'
              }`}
            >
              {/* Fluent Pastel Header Band (fixed 28px height for deterministic port alignment) */}
              <div
                style={{
                  backgroundColor: theme.headerBg,
                  borderBottomColor: theme.border,
                  color: theme.headerText,
                }}
                title="Double-click to open Block Properties"
                className="h-[28px] box-border px-2.5 rounded-t-[8.5px] border-b flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {renderHeaderIcon(node.type)}
                  <span className="text-[11px] leading-[16px] font-semibold truncate">{node.title}</span>
                </div>
                {isSelected && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteNode(node.id);
                      onSelectNode(null);
                    }}
                    title="Delete Node"
                    className="p-0.5 rounded hover:bg-black/10 text-current shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Subtitle Row (fixed 28px box: 8px top + 16px line + 4px bottom) */}
              <div className="px-2.5 pt-[8px] pb-[4px] text-[10px] text-[#374151]">
                <div className="h-[16px] leading-[16px] font-semibold text-[10.5px] text-[#1F2328] truncate">
                  {node.subtitle}
                </div>
              </div>

              {/* Port Rows — each socket pin is rendered INSIDE its own 18px row so pin & label stay pixel-aligned */}
              {(node.inputs.length > 0 || node.outputs.length > 0) && (
                <div className="flex flex-col">
                  {Array.from({ length: Math.max(node.inputs.length, node.outputs.length) }).map((_, idx) => {
                    const inPort = node.inputs[idx];
                    const outPort = node.outputs[idx];
                    const inMeta = inPort ? PORT_TYPE_META[inPort.dataType] : null;
                    const outMeta = outPort ? PORT_TYPE_META[outPort.dataType] : null;
                    const inCompatible =
                      Boolean(wireDraft && inPort) &&
                      node.id !== wireDraft!.sourceNodeId &&
                      isPortTypeCompatible(wireDraft!.sourceType, inPort!.dataType);
                    const inDimmed = Boolean(wireDraft && inPort && !inCompatible);
                    const inConnected = inPort
                      ? edges.some((e) => e.targetNodeId === node.id && e.targetPortId === inPort.id)
                      : false;
                    const outConnected = outPort
                      ? edges.some((e) => e.sourceNodeId === node.id && e.sourcePortId === outPort.id)
                      : false;

                    return (
                      <div
                        key={idx}
                        className="relative h-[18px] px-2.5 flex items-center justify-between gap-2"
                      >
                        {inPort && inMeta ? (
                          <div
                            data-port-in
                            data-node-id={node.id}
                            data-port-id={inPort.id}
                            className={`flex items-center gap-1 min-w-0 transition-opacity ${
                              inDimmed ? 'opacity-30' : 'opacity-100'
                            }`}
                          >
                            <div
                              data-port-in
                              data-node-id={node.id}
                              data-port-id={inPort.id}
                              title={getPortTooltip('in', inPort, node.title)}
                              style={{
                                left: -6.5,
                                borderColor: inMeta.color,
                                backgroundColor: inConnected || inCompatible ? inMeta.color : '#FFFFFF',
                                boxShadow: inCompatible ? `0 0 0 3px ${inMeta.border}` : undefined,
                              }}
                              className={`absolute top-1/2 -translate-y-1/2 w-[10px] h-[10px] rounded-full border-[2px] transition-transform ${
                                inCompatible
                                  ? 'scale-125 cursor-crosshair'
                                  : inDimmed
                                    ? 'cursor-not-allowed'
                                    : 'hover:scale-125 cursor-crosshair'
                              }`}
                            />
                            <span className="text-[8.6px] text-[#4B5563] font-mono leading-none truncate">
                              {inPort.label}
                            </span>
                            <span
                              style={{ color: inMeta.color }}
                              className="text-[7px] font-mono font-bold leading-none opacity-80 shrink-0"
                            >
                              {inMeta.shortLabel}
                            </span>
                          </div>
                        ) : (
                          <span />
                        )}

                        {outPort && outMeta ? (
                          <div className="flex items-center justify-end gap-1 min-w-0 ml-auto">
                            <span
                              style={{ color: outMeta.color }}
                              className="text-[7px] font-mono font-bold leading-none opacity-80 shrink-0"
                            >
                              {outMeta.shortLabel}
                            </span>
                            <span className="text-[8.6px] text-[#374151] font-mono leading-none truncate text-right">
                              {outPort.label}
                            </span>
                            <div
                              title={getPortTooltip('out', outPort, node.title)}
                              style={{
                                right: -6.5,
                                borderColor: outMeta.color,
                                backgroundColor: outConnected ? outMeta.color : '#FFFFFF',
                              }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                containerRef.current?.focus({ preventScroll: true });
                                setQuickConnect(null);
                                const pos = getPortPosition(node, outPort.id, 'out');
                                dragRef.current = {
                                  type: 'wire',
                                  nodeId: node.id,
                                  sourcePortId: outPort.id,
                                  sourceType: outPort.dataType,
                                  startX: e.clientX,
                                  startY: e.clientY,
                                  origX: pos.x,
                                  origY: pos.y,
                                };
                                setWireDraft({
                                  sourceNodeId: node.id,
                                  sourcePortId: outPort.id,
                                  sourceType: outPort.dataType,
                                  x1: pos.x,
                                  y1: pos.y,
                                  x2: pos.x,
                                  y2: pos.y,
                                });
                                containerRef.current?.setPointerCapture(e.pointerId);
                              }}
                              className="absolute top-1/2 -translate-y-1/2 w-[10px] h-[10px] rounded-full border-[2px] hover:scale-125 transition-transform cursor-crosshair"
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Lower Node Body (Preview & Inline Parameters) */}
              <div className="px-2.5 pb-2 pt-0.5 text-[10px] text-[#374151]">
                {/* Display node places Preview switch above screen bezel matching mockup */}
                {isDisplayNode && previewToggleRow}

                {/* Live Frame Preview (strictly for image-producing / display blocks) */}
                {showNodePreviews && canRenderImagePreview && node.previewEnabled !== false && (
                  <NodeLivePreview
                    node={node}
                    allNodes={nodes}
                    allEdges={edges}
                    hasUpstreamImage={imageReachableNodeIds.has(node.id)}
                    hasDetectionsInput={
                      node.type === 'osd_annotator' &&
                      edges.some((e) => e.targetNodeId === node.id && e.targetPortId === 'detections')
                    }
                    liveFrameCanvas={liveFrameCanvas}
                    frameVersion={frameVersion}
                    stage={node.previewStage}
                    connectionMode={connectionMode}
                  />
                )}

                {/* Real Inline Hardware Parameters */}
                <div className="mt-1 space-y-1">
                  {node.type === 'camera_input' && (
                    <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-[#5F6672]">
                      <select
                        value={String(node.params.framesize)}
                        onChange={(e) => onUpdateNodeParam(node.id, 'framesize', e.target.value)}
                        className="bg-[#F8F9FB] border border-[#E2E6ED] rounded px-1 py-0.5 text-[9px] text-[#1F2328] max-w-[92px]"
                      >
                        {!['QQVGA', 'HQQVGA', 'QVGA', 'VGA', 'HQVGA', 'QQCIF', 'QCIF', 'CIF', 'B64X64', 'B128X128', 'B160X160', 'B320X320', 'LCD'].includes(
                          String(node.params.framesize)
                        ) && (
                          <option value={String(node.params.framesize)}>
                            {String(node.params.framesize)}
                          </option>
                        )}
                        <option value="QQVGA">160x120</option>
                        <option value="HQQVGA">160x80 (LCD)</option>
                        <option value="QVGA">320x240</option>
                        <option value="VGA">640x480</option>
                        <option value="HQVGA">240x160</option>
                        <option value="QQCIF">88x72</option>
                        <option value="QCIF">176x144</option>
                        <option value="CIF">352x288</option>
                        <option value="B64X64">64x64</option>
                        <option value="B128X128">128x128</option>
                        <option value="B160X160">160x160</option>
                        <option value="B320X320">320x320</option>
                        <option value="LCD">128x160</option>
                      </select>
                      <select
                        value={String(node.params.pixformat)}
                        onChange={(e) => onUpdateNodeParam(node.id, 'pixformat', e.target.value)}
                        className="bg-[#F8F9FB] border border-[#E2E6ED] rounded px-1 py-0.5 text-[9px] text-[#1F2328]"
                      >
                        <option value="RGB565">RGB565</option>
                        <option value="GRAYSCALE">GRAY8</option>
                      </select>
                    </div>
                  )}

                  {node.type === 'tflite_inference' && (
                    <div className="text-[9px] font-mono text-[#5F6672] flex items-center justify-between">
                      <span>Model:</span>
                      <span className="text-[#1F2328] truncate max-w-[104px]">
                        {String(node.params.model)}
                      </span>
                    </div>
                  )}

                  {node.type === 'sd_card_storage' && (
                    <div className="text-[9px] font-mono text-[#5F6672] truncate">
                      {String(node.params.filepath)}
                    </div>
                  )}

                  {node.type === 'usb_vcp_debug' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      PA11/PA12 · {String(node.params.baudRate)} bps
                    </div>
                  )}

                  {node.type === 'pwm_buzzer' && (
                    <div className="text-[9px] font-mono text-[#5F6672] flex items-center justify-between">
                      <span>{String(node.params.pin)}</span>
                      <span>{String(node.params.freqHz)} Hz</span>
                    </div>
                  )}

                  {node.type === 'push_button' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      Pin {String(node.params.pin)} · {String(node.params.pullMode)}
                    </div>
                  )}

                  {node.type === 'sd_card_mount' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      4-bit · {String(node.params.mountPoint)}
                    </div>
                  )}

                  {node.type === 'counting_line' && (
                    <div className="text-[9px] font-mono text-[#5F6672] truncate">
                      ({String(node.params.x1)},{String(node.params.y1)})→({String(node.params.x2)},{String(node.params.y2)}) · {String(node.params.direction)}
                    </div>
                  )}

                  {node.type === 'polygon_zone' && (
                    <div className="text-[9px] font-mono text-[#5F6672] truncate">
                      Poly: {String(node.params.points).split(';').length} pts · Alert ≥{String(node.params.alertThreshold)}
                    </div>
                  )}

                  {(node.type === 'pose_estimation' ||
                    node.type === 'classification' ||
                    node.type === 'object_detection' ||
                    node.type === 'semantic_segmentation') && (
                    <div className="text-[9px] font-mono text-[#5F6672] truncate">
                      {String(node.params.model)}
                      {node.type === 'pose_estimation' && node.params.outputFormat
                        ? ` · ${String(node.params.outputFormat)}`
                        : ''}
                    </div>
                  )}

                  {node.type === 'face_recognition' && (
                    <div className="text-[9px] font-mono text-[#5F6672] truncate">
                      LBP DB: {String(node.params.dbDir)}
                    </div>
                  )}

                  {node.type === 'apriltag_detector' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      {String(node.params.family)} · {String(node.params.tagSizeMm)}mm
                    </div>
                  )}

                  {node.type === 'code_scanner' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      Mode: {String(node.params.codeType)}
                    </div>
                  )}

                  {node.type === 'pid_controller' && (
                    <div className="text-[9px] font-mono text-[#5F6672]">
                      P:{String(node.params.kp)} I:{String(node.params.ki)} D:{String(node.params.kd)}
                    </div>
                  )}
                </div>

                {/* Standard image-producing nodes place Preview switch at bottom */}
                {!isDisplayNode && canRenderImagePreview && previewToggleRow}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
