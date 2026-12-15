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
  Code2,
  X,
  ScanFace,
  PersonStanding,
  Crosshair,
  Pentagon,
  QrCode,
  Gauge,
} from 'lucide-react';
import {
  ConnectionMode,
  FlowEdge,
  FlowNode,
  GraphProblem,
  NodeThemeColor,
} from '../types/studio';
import { NODE_LIBRARY_CATALOG, NodeTemplate } from '../data/nodeCatalog';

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
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onInspectNodeCode: (nodeId: string) => void;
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
  liveFrameCanvas: HTMLCanvasElement | null;
  frameVersion: number;
  stage?: 'raw' | 'preprocess' | 'detect' | 'display' | 'storage';
  connectionMode: ConnectionMode;
}

const NodeLivePreview: React.FC<NodeLivePreviewProps> = ({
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

    if (!liveFrameCanvas || connectionMode === 'disconnected' || frameVersion === 0) {
      ctx.fillStyle = '#181B20';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('AWAITING USB', w / 2, h / 2 + 3);
      return;
    }

    ctx.save();
    if (stage === 'preprocess') {
      ctx.filter = 'contrast(1.12) saturate(1.15)';
    } else if (stage === 'display') {
      ctx.fillStyle = '#111317';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(liveFrameCanvas, 6, 5, w - 12, h - 10);
      ctx.strokeStyle = '#64748B';
      ctx.strokeRect(5.5, 4.5, w - 11, h - 9);
      ctx.restore();
      return;
    }
    ctx.drawImage(liveFrameCanvas, 0, 0, w, h);
    ctx.restore();
  }, [liveFrameCanvas, frameVersion, stage, connectionMode]);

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
  selectedNodeId,
  onSelectNode,
  onInspectNodeCode,
  liveFrameCanvas,
  frameVersion,
  connectionMode,
  fitRequestVersion = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const userInteractedRef = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const dragRef = useRef<{
    type: 'node' | 'pan' | 'wire';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    sourcePortId?: string;
  } | null>(null);

  const [wireDraft, setWireDraft] = useState<{
    sourceNodeId: string;
    sourcePortId: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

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

  // Trigger clean fit whenever an AI-generated pipeline replaces or updates the graph
  useEffect(() => {
    if (fitRequestVersion <= 0) return;
    userInteractedRef.current = false;
    const raf = requestAnimationFrame(() => handleFitView());
    const t = window.setTimeout(() => handleFitView(), 80);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [fitRequestVersion, handleFitView]);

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

  const getPortPosition = useCallback((node: FlowNode, portId: string, direction: 'in' | 'out') => {
    const list = direction === 'in' ? node.inputs : node.outputs;
    const idx = Math.max(
      0,
      list.findIndex((p) => p.id === portId)
    );
    const x = direction === 'in' ? node.x : node.x + node.width;
    const y = node.y + 44 + idx * 19;
    return { x, y };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'SELECT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId) {
          onDeleteEdge(selectedEdgeId);
          setSelectedEdgeId(null);
        } else if (selectedNodeId) {
          onDeleteNode(selectedNodeId);
          onSelectNode(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEdgeId, selectedNodeId, onDeleteEdge, onDeleteNode, onSelectNode]);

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
    if ((e.target as HTMLElement).closest('[data-canvas-ui]')) return;
    onSelectNode(null);
    setSelectedEdgeId(null);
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
          onAddEdge(wireDraft.sourceNodeId, wireDraft.sourcePortId, targetNodeId, targetPortId);
        }
      }
      setWireDraft(null);
    }
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      userInteractedRef.current = true;
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom((z) => Math.min(1.6, Math.max(0.45, Number((z * factor).toFixed(2)))));
    }
  };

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

  const buildBezierPath = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(46, Math.abs(x2 - x1) * 0.44);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onWheel={handleWheel}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="relative flex-1 h-full studio-dot-grid overflow-hidden select-none cursor-grab active:cursor-grabbing"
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
            setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))));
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
            setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))));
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

      {/* Bottom-Right Floating 1:1 Node Parameter Inspector (only visible when a node is selected) */}
      {(() => {
        const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;
        if (!selectedNode) return null;

        const PARAM_SELECT_OPTIONS: Record<string, string[]> = {
          framesize: ['QQVGA', 'QVGA', 'VGA', 'HQVGA', 'B128X128', 'B64X64'],
          pixformat: ['RGB565', 'GRAYSCALE'],
          filter: ['lens_corr', 'histeq', 'gaussian', 'none'],
          pullMode: ['PULL_DOWN', 'PULL_UP', 'PULL_NONE'],
          triggerMode: ['momentary', 'toggle'],
          format: ['JSON', 'TEXT'],
          mode: ['OUT_PP', 'OUT_OD', 'IN', 'line_segments', 'lines'],
          spiBus: ['SPI1', 'SPI2', 'SPI4'],
          engine: ['haar_frontalface', 'haar_eye', 'fomo_face_detection'],
          direction: ['BOTH', 'A_TO_B', 'B_TO_A'],
          operation: ['erode', 'dilate', 'open', 'close'],
          method: ['gaussian', 'median', 'bilateral', 'laplacian', 'cartoon'],
          cornerDetector: ['CORNER_AGAST', 'CORNER_FAST'],
          searchMode: ['SEARCH_EX', 'SEARCH_DS'],
          family: ['TAG36H11', 'TAG25H9', 'TAG16H5', 'TAG36H10', 'ARTOOLKIT'],
          codeType: ['QRCODE', 'BARCODE', 'DATAMATRIX'],
          operator: ['>', '>=', '<', '<=', '==', '!='],
          builtinModel: ['person_detection', 'fomo_face_detection'],
        };

        const entries = Object.entries(selectedNode.params);

        return (
          <div
            data-canvas-ui
            className="absolute bottom-3 right-3 z-20 w-[256px] bg-white border border-[#D8D1C2] rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-3 py-2 bg-[#FBF9F1] border-b border-[#E7E2D6] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-[#1F2328] truncate">
                  {selectedNode.title}
                </div>
                <div className="text-[9.5px] font-mono text-[#6B7280] truncate">
                  {selectedNode.id} · {selectedNode.type}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onInspectNodeCode(selectedNode.id)}
                  title="Inspect 1:1 MicroPython lines for this block"
                  className="px-2 py-1 rounded bg-[#2B2B2E] hover:bg-[#1F2328] text-white text-[10px] font-medium inline-flex items-center gap-1"
                >
                  <Code2 className="w-3 h-3" />
                  <span>1:1 Code</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectNode(null)}
                  className="p-1 rounded hover:bg-[#EFEAE0] text-[#6B7280]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="p-2.5 space-y-2 max-h-[210px] overflow-y-auto text-[11px]">
              {entries.map(([key, val]) => {
                const selectOpts = PARAM_SELECT_OPTIONS[key];
                return (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <label className="font-mono text-[10px] text-[#4B5563] shrink-0">{key}</label>
                    {typeof val === 'boolean' ? (
                      <button
                        type="button"
                        onClick={() => onUpdateNodeParam(selectedNode.id, key, !val)}
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                          val
                            ? 'bg-[#ECFDF4] border-[#86EFAC] text-[#15803D]'
                            : 'bg-[#F3F4F6] border-[#D1D5DB] text-[#4B5563]'
                        }`}
                      >
                        {val ? 'True' : 'False'}
                      </button>
                    ) : selectOpts ? (
                      <select
                        value={String(val)}
                        onChange={(e) => onUpdateNodeParam(selectedNode.id, key, e.target.value)}
                        className="w-[136px] px-1.5 py-0.5 rounded border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[10.5px] text-[#1F2328]"
                      >
                        {Array.from(new Set(selectOpts)).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : typeof val === 'number' ? (
                      <input
                        type="number"
                        step="any"
                        value={val}
                        onChange={(e) =>
                          onUpdateNodeParam(selectedNode.id, key, Number(e.target.value))
                        }
                        className="w-[136px] px-1.5 py-0.5 rounded border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[10.5px] text-[#1F2328]"
                      />
                    ) : (
                      <input
                        type="text"
                        value={String(val)}
                        onChange={(e) => onUpdateNodeParam(selectedNode.id, key, e.target.value)}
                        className="w-[136px] px-1.5 py-0.5 rounded border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[10.5px] text-[#1F2328]"
                      />
                    )}
                  </div>
                );
              })}

              {selectedNode.boundPins && selectedNode.boundPins.length > 0 && (
                <div className="pt-1.5 border-t border-[#ECE7DC] flex items-center justify-between gap-2">
                  <span className="text-[9.5px] text-[#6B7280] shrink-0">STM32 Pins</span>
                  <span className="font-mono text-[9.5px] text-[#1F2328] truncate">
                    {selectedNode.boundPins.join(', ')}
                  </span>
                </div>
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
            const p1 = getPortPosition(src, edge.sourcePortId, 'out');
            const p2 = getPortPosition(tgt, edge.targetPortId, 'in');
            const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y);
            const isSelected = selectedEdgeId === edge.id;

            return (
              <g key={edge.id} className="pointer-events-auto cursor-pointer">
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedEdgeId(isSelected ? null : edge.id);
                    onSelectNode(null);
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={isSelected ? '#C99616' : '#8796AB'}
                  strokeWidth={isSelected ? 2.4 : 1.7}
                />
              </g>
            );
          })}

          {wireDraft && (
            <path
              d={buildBezierPath(wireDraft.x1, wireDraft.y1, wireDraft.x2, wireDraft.y2)}
              fill="none"
              stroke="#C99616"
              strokeWidth={2}
              strokeDasharray="5 3"
            />
          )}
        </svg>

        {/* Nodes Layer */}
        {nodes.map((node) => {
          const theme = THEME_STYLES[node.theme];
          const isSelected = selectedNodeId === node.id;
          const isDisplayNode = node.type === 'lcd_display';

          const previewToggleRow = node.hasPreview ? (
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
                onSelectNode(node.id);
                setSelectedEdgeId(null);
                dragRef.current = {
                  type: 'node',
                  nodeId: node.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: node.x,
                  origY: node.y,
                };
                containerRef.current?.setPointerCapture(e.pointerId);
              }}
              className={`absolute pointer-events-auto rounded-[10px] bg-white border-[1.4px] shadow-[0_2px_6px_rgba(15,23,42,0.05)] transition-shadow ${
                isSelected ? 'ring-2 ring-[#F3CC38]/70 shadow-md z-10' : 'hover:shadow-sm'
              }`}
            >
              {/* Fluent Pastel Header Band */}
              <div
                style={{
                  backgroundColor: theme.headerBg,
                  borderBottomColor: theme.border,
                  color: theme.headerText,
                }}
                className="px-2.5 py-1.5 rounded-t-[8.5px] border-b flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {renderHeaderIcon(node.type)}
                  <span className="text-[11px] font-semibold truncate">{node.title}</span>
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

              {/* Node Body */}
              <div className="px-2.5 py-2 text-[10px] text-[#374151]">
                <div className="font-semibold text-[10.5px] text-[#1F2328] truncate">
                  {node.subtitle}
                </div>

                {(node.inputs.length > 0 || node.outputs.length > 0) && (
                  <div className="mt-1 flex items-start justify-between gap-2 min-h-[14px]">
                    <div className="space-y-0.5">
                      {node.inputs.map((p) => (
                        <div key={p.id} className="text-[8.8px] text-[#6B7280] font-mono leading-[16px]">
                          {p.label}
                        </div>
                      ))}
                    </div>
                    <div className="space-y-0.5 text-right">
                      {node.outputs.map((p) => (
                        <div key={p.id} className="text-[8.8px] text-[#4B5563] font-mono leading-[16px]">
                          {p.label}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Display node places Preview switch above screen bezel matching mockup */}
                {isDisplayNode && previewToggleRow}

                {/* Live USB Frame Preview */}
                {showNodePreviews && node.hasPreview && node.previewEnabled !== false && (
                  <NodeLivePreview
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
                        className="bg-[#F8F9FB] border border-[#E2E6ED] rounded px-1 py-0.5 text-[9px] text-[#1F2328]"
                      >
                        <option value="QQVGA">160x120</option>
                        <option value="QVGA">320x240</option>
                        <option value="VGA">640x480</option>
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

                {/* Standard nodes place Preview switch at bottom matching mockup */}
                {!isDisplayNode && node.type !== 'image_preprocessor' && node.type !== 'sd_card_storage' && previewToggleRow}
              </div>

              {/* Input Sockets (Left) */}
              {node.inputs.map((port, idx) => (
                <div
                  key={port.id}
                  data-port-in
                  data-node-id={node.id}
                  data-port-id={port.id}
                  title={`Input: ${port.label} (${port.dataType})`}
                  style={{ top: 44 + idx * 19 - 5 }}
                  className="absolute -left-[5.5px] w-[10px] h-[10px] rounded-full bg-white border-[2px] border-[#64748B] hover:border-[#C99616] hover:scale-125 transition-transform cursor-crosshair"
                />
              ))}

              {/* Output Sockets (Right) */}
              {node.outputs.map((port, idx) => (
                <div
                  key={port.id}
                  title={`Drag from ${port.label} (${port.dataType}) to connect`}
                  style={{ top: 44 + idx * 19 - 5, borderColor: theme.accent }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const pos = getPortPosition(node, port.id, 'out');
                    dragRef.current = {
                      type: 'wire',
                      nodeId: node.id,
                      sourcePortId: port.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: pos.x,
                      origY: pos.y,
                    };
                    setWireDraft({
                      sourceNodeId: node.id,
                      sourcePortId: port.id,
                      x1: pos.x,
                      y1: pos.y,
                      x2: pos.x,
                      y2: pos.y,
                    });
                    containerRef.current?.setPointerCapture(e.pointerId);
                  }}
                  className="absolute -right-[5.5px] w-[10px] h-[10px] rounded-full bg-white border-[2px] hover:scale-125 transition-transform cursor-crosshair"
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};
