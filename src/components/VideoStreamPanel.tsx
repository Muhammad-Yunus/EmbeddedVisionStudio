import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Pause,
  Play,
  Camera,
  ZoomIn,
  Maximize2,
  Settings,
  Usb,
  Video,
  VideoOff,
  Square,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ConnectionMode,
  FlowEdge,
  FlowNode,
  GraphProblem,
  HistogramData,
  LiveFrameStats,
  Stm32PinConfig,
} from '../types/studio';
import { BlockPropertiesPanel } from './BlockPropertiesPanel';
import { ResizeHandle } from './ResizeHandle';

export type RightSidebarTab = 'stream' | 'properties';

interface VideoStreamPanelProps {
  activeTab: RightSidebarTab;
  onChangeTab: (tab: RightSidebarTab) => void;
  selectedNode: FlowNode | null;
  nodes?: FlowNode[];
  selectedEdge?: FlowEdge | null;
  edges: FlowEdge[];
  pins: Stm32PinConfig[];
  pinLiveValues: Record<string, string>;
  problems: GraphProblem[];
  onUpdateNodeParam: (nodeId: string, key: string, value: string | number | boolean) => void;
  onToggleSinglePreview: (nodeId: string) => void;
  onInspectNodeCode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onUpdateEdge?: (edgeId: string, nextSourcePortId: string, nextTargetPortId: string) => void;
  connectionMode: ConnectionMode;
  fbEnabled: boolean;
  onToggleFbEnabled: (enabled: boolean) => void;
  isStreamPaused: boolean;
  onTogglePause: () => void;
  isRecording: boolean;
  recordingSeconds: number;
  onToggleRecording: () => void;
  onCaptureSnapshot: () => void;
  frameStats: LiveFrameStats;
  histogram: HistogramData | null;
  thresholdGain: number;
  onChangeThresholdGain: (val: number) => void;
  showColorTracking: boolean;
  onToggleColorTracking: () => void;
  showGridOverlay: boolean;
  onToggleGridOverlay: () => void;
  showFpsOverlay: boolean;
  onToggleFpsOverlay: () => void;
  latestReplLine: string;
  mainCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onConnectOpenMV: () => void;
  onConnectUvcCamera: (deviceId?: string) => void;
  onDisconnect: () => void;
  onQuickCameraPreview: () => void;
  hasCameraNode: boolean;
  uvcDevices: MediaDeviceInfo[];
  onRefreshUvcDevices: () => void;
  onClosePanel: () => void;
  widthPx?: number;
  onResizeStart?: () => void;
  onResizeDelta?: (deltaX: number) => void;
  onResizeEnd?: () => void;
  onToggleWideWidth?: () => void;
}

const ChannelHistogram: React.FC<{
  bins: Uint32Array | null;
  maxCount: number;
  stroke: string;
  fill: string;
}> = ({ bins, maxCount, stroke, fill }) => {
  const width = 94;
  const height = 46;

  let pathD = `M 0 ${height} L ${width} ${height}`;
  let areaD = `M 0 ${height} L ${width} ${height} Z`;

  if (bins && maxCount > 0) {
    const points: string[] = [];
    const step = 4;
    for (let i = 0; i < 64; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) {
        sum += bins[i * step + j];
      }
      const avg = sum / step;
      const norm = Math.min(1, avg / maxCount);
      const x = ((i / 63) * width).toFixed(1);
      const y = (height - norm * (height - 4)).toFixed(1);
      points.push(`${x} ${y}`);
    }
    pathD = `M ${points.join(' L ')}`;
    areaD = `M 0 ${height} L ${points.join(' L ')} L ${width} ${height} Z`;
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[48px] block">
      <line x1="0" y1={height - 0.5} x2={width} y2={height - 0.5} stroke="#D1D5DB" strokeWidth="1" />
      <path d={areaD} fill={fill} />
      <path d={pathD} fill="none" stroke={stroke} strokeWidth="1.2" />
    </svg>
  );
};

export const VideoStreamPanel: React.FC<VideoStreamPanelProps> = ({
  activeTab,
  onChangeTab,
  selectedNode,
  nodes,
  selectedEdge = null,
  edges,
  pins,
  pinLiveValues,
  problems,
  onUpdateNodeParam,
  onToggleSinglePreview,
  onInspectNodeCode,
  onDeleteNode,
  onSelectNode,
  onSelectEdge,
  onDeleteEdge,
  onUpdateEdge,
  connectionMode,
  fbEnabled,
  onToggleFbEnabled,
  isStreamPaused,
  onTogglePause,
  isRecording,
  recordingSeconds,
  onToggleRecording,
  onCaptureSnapshot,
  frameStats,
  histogram,
  thresholdGain,
  onChangeThresholdGain,
  showColorTracking,
  onToggleColorTracking,
  showGridOverlay,
  onToggleGridOverlay,
  showFpsOverlay,
  onToggleFpsOverlay,
  latestReplLine,
  mainCanvasRef,
  onConnectOpenMV,
  onConnectUvcCamera,
  onDisconnect,
  onQuickCameraPreview,
  hasCameraNode,
  uvcDevices,
  onRefreshUvcDevices,
  onClosePanel,
  widthPx = 356,
  onResizeStart,
  onResizeDelta,
  onResizeEnd,
  onToggleWideWidth,
}) => {
  const [videoZoom, setVideoZoom] = useState(1);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedUvcId, setSelectedUvcId] = useState<string>('');
  const isConnected = connectionMode !== 'disconnected';

  const standbyDrawnRef = useRef(false);
  useEffect(() => {
    if (!isConnected && mainCanvasRef.current) {
      const ctx = mainCanvasRef.current.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, mainCanvasRef.current.width, mainCanvasRef.current.height);
      }
      standbyDrawnRef.current = true;
    }
  }, [isConnected, mainCanvasRef]);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <aside
      style={{ width: `${Math.round(widthPx)}px` }}
      className="relative shrink-0 h-full bg-[#FBF9F1] border-l border-[#E7E2D6] flex flex-col select-none overflow-hidden"
    >
      {onResizeDelta && (
        <ResizeHandle
          direction="vertical"
          label="Resize right panel"
          onDragStart={onResizeStart}
          onDragDelta={onResizeDelta}
          onDragEnd={onResizeEnd}
          onDoubleClick={onToggleWideWidth}
          className="absolute top-0 bottom-0 left-0"
        />
      )}
      {/* Docked Right-Sidebar Tab Header: Tab 1 Video Stream | Tab 2 Block Properties */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-[#E7E2D6] bg-[#F6F3E9] flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex-1 grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#EAE5D7]">
          <button
            type="button"
            onClick={() => onChangeTab('stream')}
            className={`px-2 py-1.5 rounded-md text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
              activeTab === 'stream'
                ? 'bg-white text-[#1F2328] shadow-xs'
                : 'text-[#5F6672] hover:text-[#1F2328]'
            }`}
          >
            <Video className="w-3.5 h-3.5 shrink-0" />
            <span>Video Stream</span>
            {isConnected && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isStreamPaused ? 'bg-[#D97706]' : 'bg-[#16A34A]'
                }`}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('properties')}
            className={`px-2 py-1.5 rounded-md text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
              activeTab === 'properties'
                ? 'bg-white text-[#1F2328] shadow-xs'
                : 'text-[#5F6672] hover:text-[#1F2328]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Properties</span>
            {(selectedNode || selectedEdge) && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#C99616] shrink-0" />
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={onClosePanel}
          title="Hide Right Dock Sidebar"
          className="p-1.5 rounded-md hover:bg-[#EAE5D7] text-[#4B5563] hover:text-[#1F2328] transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* TAB 1: USB Debug - Video Stream (kept mounted when hidden so live USB canvas frames never drop) */}
      <div
        className={
          activeTab === 'stream'
            ? 'flex-1 overflow-y-auto px-3.5 pt-3 pb-3.5 flex flex-col gap-3'
            : 'hidden'
        }
      >
        {/* Card 1: USB Debug Stream */}
        <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-[13.5px] font-semibold text-[#1F2328]">USB Debug Stream</div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !isConnected
                    ? 'bg-[#9CA3AF]'
                    : isStreamPaused
                      ? 'bg-[#D97706]'
                      : 'bg-[#16A34A]'
                }`}
              />
              <span
                className={
                  !isConnected
                    ? 'text-[#6B7280]'
                    : isStreamPaused
                      ? 'text-[#B45309]'
                      : 'text-[#15803D]'
                }
              >
                {!isConnected
                  ? 'Disconnected'
                  : isStreamPaused
                    ? 'Paused'
                    : 'Connected (Live)'}
              </span>
            </div>

            <div className="px-2.5 py-1 rounded-md bg-[#F4F2EC] border border-[#E8E4DA] font-mono text-[10.5px] text-[#374151] tabular-nums whitespace-nowrap">
              {frameStats.frameCount > 0
                ? `${frameStats.width}x${frameStats.height} | ${frameStats.pixelFormat} | ${frameStats.fps.toFixed(1)} FPS`
                : 'No USB Frame'}
            </div>
          </div>

          {/* Left Transport Controls (FB Enable + Play/Pause, Record, Snapshot) + Right View Controls */}
          <div className="mt-3 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onToggleFbEnabled(!fbEnabled)}
                aria-label="Enable Live USB Framebuffer Streaming"
                aria-pressed={fbEnabled}
                title={
                  fbEnabled
                    ? 'USB Framebuffer Streaming: ON — click to disable (USBDBG_FB_ENABLE)'
                    : 'USB Framebuffer Streaming: OFF — click to enable (USBDBG_FB_ENABLE)'
                }
                className={`w-8 h-7 rounded-md border flex items-center justify-center transition-colors ${
                  fbEnabled
                    ? 'bg-[#FEF6D0] border-[#C99616] text-[#8A6100] hover:bg-[#FDEEA8]'
                    : 'bg-[#FAF8F4] border-[#DFDAD0] text-[#9CA3AF] hover:bg-[#F1ECE1] hover:text-[#4B5563]'
                }`}
              >
                {fbEnabled ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={onTogglePause}
                disabled={!isConnected}
                title={isStreamPaused ? 'Resume Stream' : 'Pause Stream'}
                className="w-8 h-7 rounded-md border border-[#DFDAD0] bg-[#FAF8F4] hover:bg-[#F1ECE1] disabled:opacity-45 flex items-center justify-center text-[#374151] transition-colors"
              >
                {isStreamPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={onToggleRecording}
                disabled={!isConnected || (!isRecording && frameStats.frameCount === 0)}
                title={isRecording ? 'Stop Recording WebM Video' : 'Record Live USB Video (.webm)'}
                className={`h-7 px-2.5 rounded-md border flex items-center justify-center gap-1 transition-colors disabled:opacity-45 ${
                  isRecording
                    ? 'bg-[#FEF2F2] border-[#EF4444] text-[#DC2626]'
                    : 'bg-[#FAF8F4] border-[#DFDAD0] hover:bg-[#F1ECE1] text-[#DC2626]'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="w-2.5 h-2.5 fill-current" />
                    <span className="text-[10px] font-mono font-semibold tabular-nums">
                      {formatTimer(recordingSeconds)}
                    </span>
                  </>
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" />
                )}
              </button>

              <button
                type="button"
                onClick={onCaptureSnapshot}
                disabled={!isConnected || frameStats.frameCount === 0}
                title="Capture Snapshot (.png)"
                className="w-8 h-7 rounded-md border border-[#DFDAD0] bg-[#FAF8F4] hover:bg-[#F1ECE1] disabled:opacity-45 flex items-center justify-center text-[#374151] transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setVideoZoom((z) => (z >= 2 ? 1 : Number((z + 0.25).toFixed(2))))}
                title={`Zoom Video (${Math.round(videoZoom * 100)}%)`}
                className="w-8 h-7 rounded-md border border-[#DFDAD0] bg-[#FAF8F4] hover:bg-[#F1ECE1] flex items-center justify-center text-[#374151] transition-colors"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setVideoZoom(1)}
                title="Reset Video Zoom"
                className="w-8 h-7 rounded-md border border-[#DFDAD0] bg-[#FAF8F4] hover:bg-[#F1ECE1] flex items-center justify-center text-[#374151] transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !showSettings;
                  setShowSettings(next);
                  if (next && connectionMode === 'uvc-camera') {
                    onRefreshUvcDevices();
                  }
                }}
                title="USB Capture Source Settings"
                className={`w-8 h-7 rounded-md border flex items-center justify-center transition-colors ${
                  showSettings
                    ? 'bg-[#FEF6D0] border-[#C99616] text-[#1F2328]'
                    : 'bg-[#FAF8F4] border-[#DFDAD0] hover:bg-[#F1ECE1] text-[#374151]'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {showSettings && (
            <div className="mt-3 pt-2.5 border-t border-[#ECE7DC] space-y-2 text-[11px]">
              <div className="font-semibold text-[#1F2328]">Video Stream Source</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onConnectOpenMV}
                  className="px-2 py-1.5 rounded-md border border-[#D8D1C2] bg-[#FBF9F1] hover:bg-[#FEF6D0] text-[#1F2328] font-medium flex items-center justify-center gap-1"
                >
                  <Usb className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>OpenMV VCP</span>
                </button>
                <button
                  type="button"
                  onClick={() => onConnectUvcCamera(selectedUvcId || undefined)}
                  className="px-2 py-1.5 rounded-md border border-[#D8D1C2] bg-[#FBF9F1] hover:bg-[#FEF6D0] text-[#1F2328] font-medium flex items-center justify-center gap-1"
                >
                  <Video className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>Webcam / UVC</span>
                </button>
              </div>
              {uvcDevices.length > 0 && (
                <select
                  value={selectedUvcId}
                  onChange={(e) => setSelectedUvcId(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-[#DCD7CC] bg-white text-[11px] text-[#374151]"
                >
                  <option value="">Default USB Video Device</option>
                  {uvcDevices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `USB Video Input ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
              {isConnected && (
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="w-full py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] font-medium hover:bg-[#FEE2E2]"
                >
                  Disconnect Active USB Stream
                </button>
              )}
            </div>
          )}
        </div>

        {/* Live Video Stream Viewport */}
        <div className="relative rounded-[12px] overflow-hidden bg-[#181B20] border-[3px] border-[#25282F] shadow-sm aspect-[4/3] flex items-center justify-center">
          <canvas
            ref={mainCanvasRef}
            width={320}
            height={240}
            style={{ transform: `scale(${videoZoom})` }}
            className="w-full h-full object-contain transition-transform duration-150"
          />

          {!isConnected && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-[#181B20]">
              <div className="flex flex-col items-center gap-2">
                <div className="w-9 h-9 rounded-lg bg-[#232730] border border-[#353B47] flex items-center justify-center">
                  <Usb className="w-4 h-4 text-[#F3CC38]" />
                </div>
                <div className="text-[12px] font-semibold text-[#F1F5F9]">
                  Awaiting OpenMV USB Video Stream
                </div>
                <p className="text-[10.5px] text-[#94A3B8] max-w-[235px] leading-relaxed">
                  Connect WeAct STM32H743 over USB VCP (Web Serial) or attach a USB UVC camera.
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={onConnectOpenMV}
                    className="px-2.5 py-1.5 rounded-md bg-[#F3CC38] hover:bg-[#E5BE28] text-[#1F2328] text-[11px] font-semibold transition-colors"
                  >
                    Connect STM32H743
                  </button>
                  <button
                    type="button"
                    onClick={() => onConnectUvcCamera(selectedUvcId || undefined)}
                    className="px-2.5 py-1.5 rounded-md bg-[#2A2F3A] hover:bg-[#353B48] text-[#E2E8F0] border border-[#3F4654] text-[11px] font-medium transition-colors"
                  >
                    Webcam / UVC
                  </button>
                </div>
              </div>
            </div>
          )}

          {isConnected && frameStats.frameCount === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center bg-[#181B20]/85 gap-2">
              <div className="font-mono text-[10.5px] text-[#E2E8F0] max-w-[260px] leading-relaxed">
                {connectionMode === 'openmv-vcp'
                  ? hasCameraNode
                    ? 'Waiting for sensor.snapshot() frames — press Run or click Start Camera Test.'
                    : 'Current graph has no Camera block (GPIO-only mode). Camera stream stays idle.'
                  : 'Waiting for incoming video frames...'}
              </div>
              {connectionMode === 'openmv-vcp' && (
                <button
                  type="button"
                  onClick={onQuickCameraPreview}
                  className="px-2.5 py-1 rounded-md bg-[#F3CC38] hover:bg-[#E5BE28] text-[#1F2328] text-[10.5px] font-semibold transition-colors"
                >
                  Start Live Camera Test (QVGA)
                </button>
              )}
            </div>
          )}

          {isConnected && frameStats.frameCount > 0 && frameStats.byteLength > 0 && (
            <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/65 text-[#E2E8F0] font-mono text-[9.5px] tabular-nums">
              BUF {(frameStats.byteLength / 1024).toFixed(1)} KB
              {frameStats.transferMs > 0 ? ` · ${frameStats.transferMs.toFixed(0)}ms` : ''}
            </div>
          )}
        </div>

        {/* Card 2: Live Camera Controls + Real RGB Histogram */}
        <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-[13.5px] font-semibold text-[#1F2328] mb-3">
            Live Camera Controls
          </div>

          {/* Threshold / Gain Slider with exact Golden-Filled Left Track matching mockup */}
          <div className="flex items-center gap-3 mb-3.5">
            <label
              htmlFor="threshold-gain-slider"
              className="text-[12px] text-[#374151] whitespace-nowrap"
            >
              Threshold / Gain
            </label>
            <input
              id="threshold-gain-slider"
              type="range"
              min={0}
              max={100}
              value={thresholdGain}
              onChange={(e) => onChangeThresholdGain(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, #E5AB1B 0%, #E5AB1B ${thresholdGain}%, #DFDDD6 ${thresholdGain}%, #DFDDD6 100%)`,
              }}
              className="studio-slider flex-1"
            />
          </div>

          {/* 3 Toggle Buttons matching mockup */}
          <div className="grid grid-cols-3 gap-2 mb-4">
            <button
              type="button"
              onClick={onToggleColorTracking}
              className={`py-1.5 px-1.5 rounded-md border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                showColorTracking
                  ? 'bg-[#FEF6D0] border-[#D4A017] text-[#1F2328]'
                  : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#374151] hover:bg-[#F3EFE6]'
              }`}
            >
              Color Tracking
            </button>
            <button
              type="button"
              onClick={onToggleGridOverlay}
              className={`py-1.5 px-1.5 rounded-md border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                showGridOverlay
                  ? 'bg-[#FEF6D0] border-[#D4A017] text-[#1F2328]'
                  : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#374151] hover:bg-[#F3EFE6]'
              }`}
            >
              Grid Overlay
            </button>
            <button
              type="button"
              onClick={onToggleFpsOverlay}
              className={`py-1.5 px-1.5 rounded-md border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                showFpsOverlay
                  ? 'bg-[#FEF6D0] border-[#D4A017] text-[#1F2328]'
                  : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#374151] hover:bg-[#F3EFE6]'
              }`}
            >
              FPS Overlay
            </button>
          </div>

          {/* Color Histogram */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[13px] font-semibold text-[#1F2328]">Color Histogram</span>
              <span className="font-mono text-[9.5px] text-[#6B7280]">
                {histogram ? 'Live RGB256' : 'Idle'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <ChannelHistogram
                bins={histogram?.r ?? null}
                maxCount={histogram?.maxCount ?? 1}
                stroke="#DC2626"
                fill="rgba(220, 38, 38, 0.16)"
              />
              <ChannelHistogram
                bins={histogram?.g ?? null}
                maxCount={histogram?.maxCount ?? 1}
                stroke="#16A34A"
                fill="rgba(22, 163, 74, 0.16)"
              />
              <ChannelHistogram
                bins={histogram?.b ?? null}
                maxCount={histogram?.maxCount ?? 1}
                stroke="#2563EB"
                fill="rgba(37, 99, 235, 0.16)"
              />
            </div>
          </div>
        </div>

        {/* Card 3: Bottom REPL Strip matching mockup */}
        <div className="bg-white border border-[#E7E2D6] rounded-xl px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="font-mono text-[11.5px] text-[#1F2328] truncate">
            <span className="text-[#6B7280] mr-1.5">&gt;&gt;&gt;</span>
            {latestReplLine}
          </div>
        </div>
      </div>

      {/* TAB 2: Docked Block Properties Inspector */}
      {activeTab === 'properties' && (
        <BlockPropertiesPanel
          node={selectedNode}
          nodes={nodes}
          selectedEdge={selectedEdge}
          edges={edges}
          pins={pins}
          pinLiveValues={pinLiveValues}
          problems={problems}
          liveFrameCanvas={mainCanvasRef.current}
          onUpdateNodeParam={onUpdateNodeParam}
          onToggleSinglePreview={onToggleSinglePreview}
          onInspectNodeCode={onInspectNodeCode}
          onDeleteNode={onDeleteNode}
          onSelectNode={onSelectNode}
          onSelectEdge={onSelectEdge}
          onDeleteEdge={onDeleteEdge}
          onUpdateEdge={onUpdateEdge}
        />
      )}
    </aside>
  );
};
