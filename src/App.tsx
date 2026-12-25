/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StudioHeader, WorkspaceViewMode } from './components/StudioHeader';
import { PinoutPanel } from './components/PinoutPanel';
import { NodeLibrary } from './components/NodeLibrary';
import { FlowCanvas } from './components/FlowCanvas';
import { ConsolePanel } from './components/ConsolePanel';
import { RightSidebarTab, VideoStreamPanel } from './components/VideoStreamPanel';
import { CodeEditorPanel } from './components/CodeEditorPanel';
import { MlTrainingStudio } from './components/MlTrainingStudio';
import { AiAssistantPanel } from './components/AiAssistantPanel';
import { PresetGalleryModal } from './components/PresetGalleryModal';
import { ProjectListModal } from './components/ProjectListModal';
import { VersionHistoryModal } from './components/VersionHistoryModal';
import { FirmwareFlashModal } from './components/FirmwareFlashModal';
import {
  activateProjectOnServer,
  createProjectOnServer,
  createProjectVersionOnServer,
  deleteProjectOnServer,
  deleteProjectVersionOnServer,
  duplicateProjectOnServer,
  fetchActiveProject,
  fetchProjectsList,
  fetchProjectVersions,
  formatApiErrorMessage,
  ProjectSummary,
  ProjectVersionSummary,
  restoreProjectVersionOnServer,
  StoredProject,
  updateProjectOnServer,
} from './api/projectsApi';
import {
  AiStudioAction,
  buildStudioLiveContext,
  materializeAiFlowGraph,
} from './ai/studioKnowledge';
import {
  applyPresetPinOverrides,
  materializeProjectPreset,
  ProjectPreset,
} from './data/projectPresets';
import { INITIAL_STM32H743_PINS } from './data/stm32h743Pinout';
import { resolveSyncedNodeUpdates } from './data/blockParamSchemas';
import { isPortTypeCompatible } from './data/portCompatibility';
import { INITIAL_FLOW_EDGES, INITIAL_FLOW_NODES, NODE_LIBRARY_CATALOG, NodeTemplate } from './data/nodeCatalog';
import { compileFlowGraphToMicroPython } from './compiler/micropythonCompiler';
import {
  MappedBlockParamEdit,
  validateManualCodeAgainstGraph,
} from './compiler/codeToBlockValidator';
import { ATTR_IDS, DecodedOpenMVFrame, OpenMVSerialDriver } from './hardware/openmvProtocol';
import {
  deployBinaryFileHardware,
  listSdCardHardware,
  readAdcPinHardware,
  readGpioPinHardware,
  resolveWritableStorageDirHardware,
  scanI2cBusHardware,
  writeGpioPinHardware,
  writePwmPinHardware,
} from './hardware/peripheralRpc';
import { CompiledTfliteArtifact } from './ml/types';
import {
  computeRgbHistogram,
  detectColorBlobs,
  drawLiveOverlays,
} from './hardware/visionProcessor';
import {
  ConnectionMode,
  DeviceInfo,
  FlowEdge,
  FlowNode,
  HistogramData,
  LiveFrameStats,
  LogEntry,
  PinCategory,
  Stm32PinConfig,
} from './types/studio';

function getTimestamp(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

export default function App() {
  // === Workspace Layout State ===
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>(() => {
    const q = new URLSearchParams(window.location.search).get('view');
    if (q === 'graph' || q === 'split' || q === 'code' || q === 'train') return q;
    return 'graph';
  });
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>('stream');
  const [showAiPanel, setShowAiPanel] = useState<boolean>(() => {
    const q = new URLSearchParams(window.location.search).get('ai');
    return q === '1' || q === 'true';
  });

  // === Resizable & Expandable Docked Panels (VS Code-style) ===
  const BOTTOM_DOCK_DEFAULT_HEIGHT = 238;
  const BOTTOM_DOCK_MIN_HEIGHT = 120;
  const BOTTOM_DOCK_COLLAPSE_SNAP = 92;
  const BOTTOM_DOCK_HEADER_HEIGHT = 40;
  const RIGHT_PANEL_DEFAULT_WIDTH = 356;
  const RIGHT_PANEL_WIDE_WIDTH = 540;
  const RIGHT_PANEL_MIN_WIDTH = 280;
  const AI_PANEL_DEFAULT_WIDTH = 380;
  const AI_PANEL_WIDE_WIDTH = 560;
  const AI_PANEL_MIN_WIDTH = 300;

  const centerMainRef = useRef<HTMLElement | null>(null);
  const [bottomDockHeight, setBottomDockHeight] = useState<number>(BOTTOM_DOCK_DEFAULT_HEIGHT);
  const [isBottomDockCollapsed, setIsBottomDockCollapsed] = useState<boolean>(false);
  const [isBottomDockMaximized, setIsBottomDockMaximized] = useState<boolean>(false);
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(RIGHT_PANEL_DEFAULT_WIDTH);
  const [aiPanelWidth, setAiPanelWidth] = useState<number>(AI_PANEL_DEFAULT_WIDTH);

  const bottomDockDragStartRef = useRef<{ height: number; wasCollapsed: boolean }>({
    height: BOTTOM_DOCK_DEFAULT_HEIGHT,
    wasCollapsed: false,
  });
  const lastBottomDockHeightRef = useRef<number>(BOTTOM_DOCK_DEFAULT_HEIGHT);
  const rightPanelDragStartRef = useRef<number>(RIGHT_PANEL_DEFAULT_WIDTH);
  const aiPanelDragStartRef = useRef<number>(AI_PANEL_DEFAULT_WIDTH);

  const getMaxBottomDockHeight = useCallback(() => {
    const containerH = centerMainRef.current?.clientHeight ?? window.innerHeight - 60;
    return Math.max(BOTTOM_DOCK_MIN_HEIGHT, containerH - 120);
  }, []);

  const getMaxSidePanelWidth = useCallback(
    (panel: 'right' | 'ai') => {
      const otherWidth =
        panel === 'right'
          ? showAiPanel
            ? aiPanelWidth
            : 0
          : showRightPanel
            ? rightPanelWidth
            : 0;
      const available = window.innerWidth - 360 - 280 - otherWidth;
      return Math.max(320, Math.min(780, available));
    },
    [showAiPanel, showRightPanel, aiPanelWidth, rightPanelWidth]
  );

  useEffect(() => {
    const handleWindowResize = () => {
      const maxBottom = getMaxBottomDockHeight();
      setBottomDockHeight((h) => (h > maxBottom ? maxBottom : h));
      setRightPanelWidth((w) =>
        Math.min(w, Math.max(RIGHT_PANEL_MIN_WIDTH, getMaxSidePanelWidth('right')))
      );
      setAiPanelWidth((w) =>
        Math.min(w, Math.max(AI_PANEL_MIN_WIDTH, getMaxSidePanelWidth('ai')))
      );
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [getMaxBottomDockHeight, getMaxSidePanelWidth]);

  const handleBottomDockResizeStart = useCallback(() => {
    const startHeight = isBottomDockMaximized
      ? (centerMainRef.current?.clientHeight ?? window.innerHeight - 60)
      : isBottomDockCollapsed
        ? BOTTOM_DOCK_HEADER_HEIGHT
        : bottomDockHeight;
    bottomDockDragStartRef.current = {
      height: startHeight,
      wasCollapsed: isBottomDockCollapsed,
    };
  }, [isBottomDockMaximized, isBottomDockCollapsed, bottomDockHeight]);

  const handleBottomDockResizeDelta = useCallback(
    (deltaY: number) => {
      const start = bottomDockDragStartRef.current;
      const proposed = start.height - deltaY;
      if (proposed < BOTTOM_DOCK_COLLAPSE_SNAP) {
        setIsBottomDockMaximized(false);
        setIsBottomDockCollapsed(true);
        return;
      }
      const maxH = getMaxBottomDockHeight();
      const clamped = Math.max(BOTTOM_DOCK_MIN_HEIGHT, Math.min(maxH, proposed));
      setIsBottomDockCollapsed(false);
      setIsBottomDockMaximized(false);
      setBottomDockHeight(clamped);
      lastBottomDockHeightRef.current = clamped;
    },
    [getMaxBottomDockHeight]
  );

  const handleToggleBottomDockCollapse = useCallback(() => {
    if (isBottomDockCollapsed) {
      const restoreH = Math.min(
        getMaxBottomDockHeight(),
        Math.max(BOTTOM_DOCK_MIN_HEIGHT, lastBottomDockHeightRef.current)
      );
      setBottomDockHeight(restoreH);
      setIsBottomDockCollapsed(false);
      return;
    }
    if (isBottomDockMaximized) {
      setIsBottomDockMaximized(false);
      setIsBottomDockCollapsed(true);
      return;
    }
    lastBottomDockHeightRef.current = bottomDockHeight;
    setIsBottomDockCollapsed(true);
  }, [isBottomDockCollapsed, isBottomDockMaximized, bottomDockHeight, getMaxBottomDockHeight]);

  const handleToggleBottomDockMaximize = useCallback(() => {
    if (isBottomDockMaximized) {
      const restoreH = Math.min(
        getMaxBottomDockHeight(),
        Math.max(BOTTOM_DOCK_MIN_HEIGHT, lastBottomDockHeightRef.current)
      );
      setBottomDockHeight(restoreH);
      setIsBottomDockMaximized(false);
      setIsBottomDockCollapsed(false);
      return;
    }
    if (!isBottomDockCollapsed) {
      lastBottomDockHeightRef.current = bottomDockHeight;
    }
    setIsBottomDockCollapsed(false);
    setIsBottomDockMaximized(true);
  }, [isBottomDockMaximized, isBottomDockCollapsed, bottomDockHeight, getMaxBottomDockHeight]);

  const handleExpandBottomDockFromTab = useCallback(() => {
    if (isBottomDockCollapsed) {
      const restoreH = Math.min(
        getMaxBottomDockHeight(),
        Math.max(BOTTOM_DOCK_MIN_HEIGHT, lastBottomDockHeightRef.current)
      );
      setBottomDockHeight(restoreH);
      setIsBottomDockCollapsed(false);
    }
  }, [isBottomDockCollapsed, getMaxBottomDockHeight]);

  const handleRightPanelResizeStart = useCallback(() => {
    rightPanelDragStartRef.current = rightPanelWidth;
  }, [rightPanelWidth]);

  const handleRightPanelResizeDelta = useCallback(
    (deltaX: number) => {
      // Dragging left (negative deltaX) expands the right panel
      const maxW = getMaxSidePanelWidth('right');
      const nextW = Math.max(
        RIGHT_PANEL_MIN_WIDTH,
        Math.min(maxW, rightPanelDragStartRef.current - deltaX)
      );
      setRightPanelWidth(nextW);
    },
    [getMaxSidePanelWidth]
  );

  const handleToggleRightPanelWide = useCallback(() => {
    const maxW = getMaxSidePanelWidth('right');
    setRightPanelWidth((w) =>
      w > RIGHT_PANEL_DEFAULT_WIDTH + 20
        ? RIGHT_PANEL_DEFAULT_WIDTH
        : Math.min(maxW, RIGHT_PANEL_WIDE_WIDTH)
    );
  }, [getMaxSidePanelWidth]);

  const handleAiPanelResizeStart = useCallback(() => {
    aiPanelDragStartRef.current = aiPanelWidth;
  }, [aiPanelWidth]);

  const handleAiPanelResizeDelta = useCallback(
    (deltaX: number) => {
      const maxW = getMaxSidePanelWidth('ai');
      const nextW = Math.max(
        AI_PANEL_MIN_WIDTH,
        Math.min(maxW, aiPanelDragStartRef.current - deltaX)
      );
      setAiPanelWidth(nextW);
    },
    [getMaxSidePanelWidth]
  );

  const handleToggleAiPanelWide = useCallback(() => {
    const maxW = getMaxSidePanelWidth('ai');
    setAiPanelWidth((w) =>
      w > AI_PANEL_DEFAULT_WIDTH + 20
        ? AI_PANEL_DEFAULT_WIDTH
        : Math.min(maxW, AI_PANEL_WIDE_WIDTH)
    );
  }, [getMaxSidePanelWidth]);
  const [showPresetsModal, setShowPresetsModal] = useState<boolean>(() => {
    const q = new URLSearchParams(window.location.search).get('presets');
    return q === '1' || q === 'true';
  });
  const [showFirmwareModal, setShowFirmwareModal] = useState<boolean>(false);
  const [activePresetId, setActivePresetId] = useState<string | null>('preset_01_camera_to_lcd');
  const [showNodePreviews, setShowNodePreviews] = useState(true);
  const [fitRequestVersion, setFitRequestVersion] = useState(0);
  const [highlightedResource, setHighlightedResource] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // === Server-Side SQLite Project State (zero localStorage / IndexedDB) ===
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeProjectName, setActiveProjectName] = useState<string>('Simple Camera to 0.96" LCD');
  const [showProjectsModal, setShowProjectsModal] = useState<boolean>(false);
  const [isSavingProject, setIsSavingProject] = useState<boolean>(false);
  const [isProjectBusy, setIsProjectBusy] = useState<boolean>(false);
  const [showVersionModal, setShowVersionModal] = useState<boolean>(false);
  const [versionTargetProject, setVersionTargetProject] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [projectVersions, setProjectVersions] = useState<ProjectVersionSummary[]>([]);
  const [isLoadingVersions, setIsLoadingVersions] = useState<boolean>(false);
  const [isVersionBusy, setIsVersionBusy] = useState<boolean>(false);
  const [versionError, setVersionError] = useState<string | null>(null);
  const versionLoadSeqRef = useRef<number>(0);
  const versionBusyRef = useRef<boolean>(false);

  // === STM32H743 Pinout & Software Module State ===
  const [pins, setPins] = useState<Stm32PinConfig[]>(INITIAL_STM32H743_PINS);
  const [softwareModules, setSoftwareModules] = useState<string[]>(['sensor', 'image', 'time', 'pyb']);

  // === Visual Flow Graph State ===
  const [nodes, setNodes] = useState<FlowNode[]>(INITIAL_FLOW_NODES);
  const [edges, setEdges] = useState<FlowEdge[]>(INITIAL_FLOW_EDGES);

  const [customCode, setCustomCode] = useState<string | null>(null);

  // === App-Wide Undo / Redo History (Shared by User & AI Agent) ===
  const MAX_HISTORY_STEPS = 40;
  type HistorySnapshot = {
    nodes: FlowNode[];
    edges: FlowEdge[];
    pins: Stm32PinConfig[];
    customCode: string | null;
    presetId: string | null;
    softwareModules: string[];
    label: string;
  };
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);
  const nodesRef = useRef<FlowNode[]>(nodes);
  const edgesRef = useRef<FlowEdge[]>(edges);
  const pinsRef = useRef<Stm32PinConfig[]>(pins);
  const customCodeRef = useRef<string | null>(customCode);
  const activePresetIdRef = useRef<string | null>(activePresetId);
  const softwareModulesRef = useRef<string[]>(softwareModules);
  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);
  const lastMoveSnapshotAtRef = useRef<number>(0);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);
  useEffect(() => {
    pinsRef.current = pins;
  }, [pins]);
  useEffect(() => {
    customCodeRef.current = customCode;
  }, [customCode]);
  useEffect(() => {
    activePresetIdRef.current = activePresetId;
  }, [activePresetId]);
  useEffect(() => {
    softwareModulesRef.current = softwareModules;
  }, [softwareModules]);

  // === Hardware USB Connection & Live Video State ===
  const serialDriverRef = useRef<OpenMVSerialDriver>(new OpenMVSerialDriver());
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uvcVideoRef = useRef<HTMLVideoElement | null>(null);
  const uvcStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('disconnected');
  const [baudRate, setBaudRate] = useState<number>(115200);
  const [fbEnabled, setFbEnabled] = useState<boolean>(true);
  const [isStreamPaused, setIsStreamPaused] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [uvcDevices, setUvcDevices] = useState<MediaDeviceInfo[]>([]);

  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo>({
    portLabel: 'USB — STM32H743',
    architecture: 'WeAct STM32H743VIT6',
    firmwareVersion: '—',
    sensorName: '—',
    scriptRunning: false,
  });

  const [frameStats, setFrameStats] = useState<LiveFrameStats>({
    width: 0,
    height: 0,
    pixelFormat: 'RGB565',
    fps: 0,
    frameCount: 0,
    byteLength: 0,
    transferMs: 0,
  });
  const [frameVersion, setFrameVersion] = useState(0);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);
  const [isIoBusy, setIsIoBusy] = useState(false);
  const [pinLiveValues, setPinLiveValues] = useState<Record<string, string>>({});

  // Double-buffered USB frame staging queue: USB bulk reader writes latest decoded frame here,
  // decoupled rAF presenter renders smoothly without blocking Web Serial reads.
  const bufferedUsbFrameRef = useRef<DecodedOpenMVFrame | null>(null);
  const lastDeployedModelDirRef = useRef<string>('');

  // === Real Camera Processing Controls ===
  const [thresholdGain, setThresholdGain] = useState<number>(52);
  const [showColorTracking, setShowColorTracking] = useState<boolean>(true);
  const [showGridOverlay, setShowGridOverlay] = useState<boolean>(false);
  const [showFpsOverlay, setShowFpsOverlay] = useState<boolean>(true);

  // Refs to read fresh overlay/control flags inside high-FPS loops without restarting loops
  const controlsRef = useRef({
    isStreamPaused,
    thresholdGain,
    showColorTracking,
    showGridOverlay,
    showFpsOverlay,
    fbEnabled,
    isDeploying,
  });
  controlsRef.current = {
    isStreamPaused,
    thresholdGain,
    showColorTracking,
    showGridOverlay,
    showFpsOverlay,
    fbEnabled,
    isDeploying,
  };

  // === Logs & Latest REPL Line (strictly real events, zero fabricated telemetry) ===
  const [logs, setLogs] = useState<LogEntry[]>(() => [
    {
      id: 'init_sys_1',
      timestamp: getTimestamp(),
      channel: 'system',
      direction: 'info',
      text: 'Embedded Vision Studio initialized for WeAct STM32H743VIT6 (2x21 Dual-Row). Ready for USB connection.',
    },
  ]);
  const [latestReplLine, setLatestReplLine] = useState<string>(
    'Standby — Connect OpenMV STM32H743 via USB'
  );

  const appendLog = useCallback(
    (
      channel: 'system' | 'serial',
      text: string,
      direction: 'rx' | 'tx' | 'info' | 'success' | 'error' = 'info'
    ) => {
      const cleaned = String(text ?? '').replace(/\r/g, '').trimEnd();
      if (!cleaned) return;
      const lines = cleaned.split('\n');
      const ts = getTimestamp();
      setLogs((prev) => {
        const next = [
          ...prev,
          ...lines.map((line, i) => ({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${i}`,
            timestamp: ts,
            channel,
            direction,
            text: line,
          })),
        ];
        return next.slice(-500);
      });
      if (channel === 'serial' || direction === 'error') {
        setLatestReplLine(lines[lines.length - 1]);
      }
    },
    []
  );

  // === Compile Graph to MicroPython & Validate DAG/Pinout ===
  const compilation = useMemo(
    () => compileFlowGraphToMicroPython(nodes, edges, pins, softwareModules),
    [nodes, edges, pins, softwareModules]
  );

  const activeCode = customCode ?? compilation.code;

  const codeValidation = useMemo(
    () =>
      validateManualCodeAgainstGraph(
        compilation.code,
        customCode,
        nodes,
        compilation.nodeLineRanges
      ),
    [compilation.code, customCode, nodes, compilation.nodeLineRanges]
  );

  const allProblems = useMemo(
    () => [...compilation.problems, ...codeValidation.problems],
    [compilation.problems, codeValidation.problems]
  );

  const isWorkspaceValid = compilation.isValid && !codeValidation.hasUnmappedErrors;

  const activeResources = useMemo(() => {
    const s = new Set<string>();
    nodes.forEach((n) => {
      if (n.peripheralResource) s.add(n.peripheralResource);
    });
    pins.forEach((p) => {
      if (p.peripheralGroup && p.category !== 'unassigned') s.add(p.peripheralGroup);
    });
    return s;
  }, [nodes, pins]);

  const { boundPinsFromGraph, boundPinNodes } = useMemo(() => {
    const set = new Set<string>();
    const map: Record<string, { id: string; title: string; type: string }[]> = {};
    nodes.forEach((n) => {
      const nodePins = new Set<string>(n.boundPins ?? []);
      if (typeof n.params.pin === 'string' && /^P[A-K]\d{1,2}$/i.test(n.params.pin)) {
        nodePins.add(n.params.pin.toUpperCase());
      }
      nodePins.forEach((pinId) => {
        set.add(pinId);
        if (!map[pinId]) map[pinId] = [];
        map[pinId].push({ id: n.id, title: n.title, type: n.type });
      });
    });
    return { boundPinsFromGraph: set, boundPinNodes: map };
  }, [nodes]);

  const pinConflicts = useMemo(() => {
    const map: Record<string, string> = {};
    compilation.problems.forEach((prob) => {
      if (prob.pinId) {
        map[prob.pinId] = map[prob.pinId] ? `${map[prob.pinId]} · ${prob.message}` : prob.message;
      }
    });
    return map;
  }, [compilation.problems]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [edges, selectedEdgeId]
  );

  const handleOpenNodeProperties = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    setShowRightPanel(true);
    setRightSidebarTab('properties');
    if (window.innerWidth < 1520) {
      setShowAiPanel(false);
    }
  }, []);

  const handleOpenEdgeProperties = useCallback((edgeId: string) => {
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    setShowRightPanel(true);
    setRightSidebarTab('properties');
    if (window.innerWidth < 1520) {
      setShowAiPanel(false);
    }
  }, []);

  // === Shared Frame Ingestion Pipeline (OpenMV VCP & USB UVC both pipe real pixels here) ===
  const fpsWindowRef = useRef<{ timestamps: number[]; frameCount: number }>({
    timestamps: [],
    frameCount: 0,
  });

  const processLiveFrameSource = useCallback(
    (
      source: CanvasImageSource | ImageData,
      width: number,
      height: number,
      pixelFormat: string,
      byteLength: number,
      transferMs = 0
    ) => {
      const mainCanvas = mainCanvasRef.current;

      // Lazy create offscreen raw canvas for node previews, ST7735 twin & pixel analysis
      // even when the right-hand Video Stream panel is hidden or collapsed.
      if (!rawFrameCanvasRef.current) {
        rawFrameCanvasRef.current = document.createElement('canvas');
      }
      const rawCanvas = rawFrameCanvasRef.current;
      if (rawCanvas.width !== width || rawCanvas.height !== height) {
        rawCanvas.width = width;
        rawCanvas.height = height;
      }
      const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
      if (!rawCtx) return;

      if (source instanceof ImageData) {
        rawCtx.putImageData(source, 0, 0);
      } else {
        rawCtx.drawImage(source, 0, 0, width, height);
      }

      // Compute real FPS over rolling 1-second window
      const now = performance.now();
      fpsWindowRef.current.frameCount += 1;
      fpsWindowRef.current.timestamps.push(now);
      while (
        fpsWindowRef.current.timestamps.length > 0 &&
        now - fpsWindowRef.current.timestamps[0] > 1000
      ) {
        fpsWindowRef.current.timestamps.shift();
      }
      const fps = fpsWindowRef.current.timestamps.length;
      const frameCount = fpsWindowRef.current.frameCount;

      // Extract real pixels for real RGB histogram & real blob tracking
      const imageData = rawCtx.getImageData(0, 0, width, height);
      const hist = computeRgbHistogram(imageData);
      const blobs = controlsRef.current.showColorTracking
        ? detectColorBlobs(imageData, controlsRef.current.thresholdGain)
        : [];

      // Render into main visible right-hand video canvas when mounted
      if (mainCanvas) {
        if (mainCanvas.width !== width || mainCanvas.height !== height) {
          mainCanvas.width = width;
          mainCanvas.height = height;
        }
        const mainCtx = mainCanvas.getContext('2d');
        if (mainCtx) {
          mainCtx.drawImage(rawCanvas, 0, 0, width, height);
          drawLiveOverlays(mainCtx, width, height, {
            showColorTracking: controlsRef.current.showColorTracking,
            showGrid: controlsRef.current.showGridOverlay,
            showFpsOverlay: controlsRef.current.showFpsOverlay,
            blobs,
            fps,
            frameCount,
          });
        }
      }

      setHistogram(hist);
      setFrameStats({
        width,
        height,
        pixelFormat,
        fps,
        frameCount,
        byteLength,
        transferMs,
      });
      setFrameVersion((v) => v + 1);
    },
    []
  );

  // === Stop Any Active Recording Cleanly ===
  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    setRecordingSeconds(0);
  }, []);

  // === Disconnect All Active Hardware Streams ===
  const handleDisconnect = useCallback(async () => {
    stopRecording();

    if (uvcStreamRef.current) {
      uvcStreamRef.current.getTracks().forEach((t) => t.stop());
      uvcStreamRef.current = null;
    }
    if (uvcVideoRef.current) {
      uvcVideoRef.current.srcObject = null;
    }

    if (bufferedUsbFrameRef.current?.bitmap) {
      bufferedUsbFrameRef.current.bitmap.close();
    }
    bufferedUsbFrameRef.current = null;
    await serialDriverRef.current.disconnect();
    setConnectionMode('disconnected');
    setPinLiveValues({});
    setDeviceInfo({
      portLabel: 'USB — STM32H743',
      architecture: 'WeAct STM32H743VIT6',
      firmwareVersion: '—',
      sensorName: '—',
      scriptRunning: false,
    });
    setFrameStats({
      width: 0,
      height: 0,
      pixelFormat: 'RGB565',
      fps: 0,
      frameCount: 0,
      byteLength: 0,
      transferMs: 0,
    });
    setHistogram(null);
    fpsWindowRef.current = { timestamps: [], frameCount: 0 };
    setLatestReplLine('Disconnected — Connect OpenMV STM32H743 via USB');
    appendLog('system', 'Hardware USB connection closed.', 'info');
  }, [appendLog, stopRecording]);

  // === Connect: OpenMV USB VCP Binary Debug Protocol (Magic Baud 921600 / 12000000) ===
  const handleConnectOpenMV = useCallback(async () => {
    try {
      if (connectionMode !== 'disconnected' || serialDriverRef.current.isConnected()) {
        await handleDisconnect();
      }
      const targetDbgBaud = OpenMVSerialDriver.OPENMV_DBG_BAUD_SLOW;
      appendLog(
        'system',
        `Requesting OpenMV USB VCP port (${targetDbgBaud} baud USBDBG magic handshake)...`,
        'info'
      );
      const driver = serialDriverRef.current;
      const { usbVid, usbPid, negotiatedBaud } = await driver.connect(
        targetDbgBaud,
        'openmv-vcp',
        undefined,
        () => {
          setConnectionMode('disconnected');
          appendLog('system', 'USB VCP device disconnected.', 'error');
        }
      );

      const vidHex = usbVid ? `0x${usbVid.toString(16).toUpperCase().padStart(4, '0')}` : 'USB';
      const pidHex = usbPid ? `0x${usbPid.toString(16).toUpperCase().padStart(4, '0')}` : 'VCP';
      const portLabel = `VCP ${vidHex}:${pidHex}`;

      let fw = 'OpenMV';
      let arch = 'STM32H743VIT6';
      let sensorName = 'Unknown';
      let isRunning = false;
      const probeWarnings: string[] = [];

      try {
        fw = await driver.getFirmwareVersion();
      } catch (e) {
        probeWarnings.push(`FW: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        arch = await driver.getArchString();
      } catch (e) {
        probeWarnings.push(`ARCH: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        sensorName = await driver.getSensorId();
      } catch (e) {
        probeWarnings.push(`SENSOR: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        isRunning = await driver.isScriptRunning();
      } catch {
        // non-fatal
      }
      // Always enable framebuffer independently so a sensor/arch probe timeout never skips FB_ENABLE
      try {
        await driver.setFramebufferEnable(controlsRef.current.fbEnabled);
      } catch (e) {
        probeWarnings.push(`FB_ENABLE: ${e instanceof Error ? e.message : String(e)}`);
      }

      if (probeWarnings.length > 0) {
        appendLog(
          'system',
          `USBDBG probe notice @ ${negotiatedBaud} baud (${probeWarnings.join(' | ')}). Close OpenMV IDE if open on the same COM port, or unplug/replug USB.`,
          'error'
        );
      }

      setDeviceInfo({
        portLabel,
        architecture: arch,
        firmwareVersion: fw,
        sensorName,
        usbVid,
        usbPid,
        scriptRunning: isRunning,
      });
      setConnectionMode('openmv-vcp');
      appendLog(
        'serial',
        `USB VCP connected (${portLabel} @ ${negotiatedBaud} baud) · ${arch} · FW ${fw} · Sensor: ${sensorName} · Script: ${
          isRunning ? 'RUNNING' : 'IDLE'
        }`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog('system', `OpenMV USB VCP connection failed: ${msg}`, 'error');
    }
  }, [connectionMode, handleDisconnect, appendLog]);

  // === Connect: Raw MicroPython REPL Serial ===
  const handleConnectRepl = useCallback(async () => {
    try {
      await handleDisconnect();
      appendLog('system', `Opening MicroPython REPL Serial port (${baudRate} baud)...`, 'info');
      const driver = serialDriverRef.current;
      const { usbVid, usbPid } = await driver.connect(
        baudRate,
        'micropython-repl',
        (chunk) => {
          appendLog('serial', chunk, 'rx');
        },
        () => {
          setConnectionMode('disconnected');
          appendLog('system', 'Serial REPL port disconnected.', 'error');
        }
      );

      const portLabel = usbVid
        ? `REPL 0x${usbVid.toString(16).toUpperCase()}`
        : `REPL ${baudRate}`;
      setDeviceInfo({
        portLabel,
        architecture: 'STM32H743VIT6 (REPL)',
        firmwareVersion: 'MicroPython',
        sensorName: 'Serial Console',
        usbVid,
        usbPid,
        scriptRunning: false,
      });
      setConnectionMode('micropython-repl');
      appendLog('system', `MicroPython REPL connected on ${portLabel}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog('system', `MicroPython REPL connection failed: ${msg}`, 'error');
    }
  }, [baudRate, handleDisconnect, appendLog]);

  // === Refresh Available USB UVC Cameras ===
  const handleRefreshUvcDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      setUvcDevices(list.filter((d) => d.kind === 'videoinput'));
    } catch {
      // ignore
    }
  }, []);

  // === Connect: Real USB UVC Video Capture (`getUserMedia`) ===
  const handleConnectUvcCamera = useCallback(
    async (deviceId?: string) => {
      try {
        await handleDisconnect();
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('MediaDevices getUserMedia API is unavailable in this browser.');
        }

        const constraints: MediaStreamConstraints = {
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }
            : { width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        uvcStreamRef.current = stream;

        const videoEl = document.createElement('video');
        videoEl.srcObject = stream;
        videoEl.muted = true;
        videoEl.playsInline = true;
        await videoEl.play();
        uvcVideoRef.current = videoEl;

        const track = stream.getVideoTracks()[0];
        const settings = track.getSettings();
        const label = track.label || 'USB UVC Video';

        setDeviceInfo({
          portLabel: label.slice(0, 20),
          architecture: 'USB UVC Camera',
          firmwareVersion: 'UVC 1.1',
          sensorName: `${settings.width ?? 640}x${settings.height ?? 480}`,
          scriptRunning: true,
        });
        setConnectionMode('uvc-camera');
        appendLog('serial', `USB UVC Video connected: ${label} (${settings.width ?? '?'}x${settings.height ?? '?'})`, 'rx');
        await handleRefreshUvcDevices();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog(
          'system',
          `Webcam / UVC capture failed: ${msg}. Ensure camera access is allowed in this browser tab.`,
          'error'
        );
      }
    },
    [handleDisconnect, appendLog, handleRefreshUvcDevices]
  );

  // === OpenMV USB VCP Double-Buffered Frame Reader + rAF Presenter ===
  useEffect(() => {
    if (connectionMode !== 'openmv-vcp') return;
    let active = true;
    let rafId = 0;
    const driver = serialDriverRef.current;

    // Producer loop: continuously pulls stdout & JPEG/RGB565 frames over USB into buffered staging slot
    const usbReaderLoop = async () => {
      let consecutiveErrors = 0;
      let lastErrorLogAt = 0;

      while (active && driver.isConnected()) {
        // Pause background polling cleanly during flash deploy so TX_BUF verification is never interleaved
        if (controlsRef.current.isDeploying) {
          await new Promise((r) => setTimeout(r, 60));
          continue;
        }

        try {
          const txText = await driver.pollTxBuffer();
          if (txText) {
            appendLog(
              'serial',
              txText,
              txText.includes('Traceback') || txText.includes('Error:') ? 'error' : 'rx'
            );
          }

          if (controlsRef.current.fbEnabled && !controlsRef.current.isStreamPaused) {
            const frame = await driver.grabFrame();
            if (frame && active) {
              // Drop superseded frame cleanly to keep latency minimal while double-buffered
              if (bufferedUsbFrameRef.current?.bitmap) {
                bufferedUsbFrameRef.current.bitmap.close();
              }
              bufferedUsbFrameRef.current = frame;
            }
          }
          consecutiveErrors = 0;
        } catch (err) {
          consecutiveErrors += 1;
          const now = performance.now();
          if (consecutiveErrors >= 5 && now - lastErrorLogAt > 8000) {
            lastErrorLogAt = now;
            appendLog(
              'system',
              `USB VCP polling warning: ${err instanceof Error ? err.message : String(err)}`,
              'error'
            );
          }
          await new Promise((r) => setTimeout(r, 120));
        }
        await new Promise((r) => setTimeout(r, 8));
      }
    };

    // Consumer loop: presents latest buffered USB frame on display VSync
    const presentBufferedFrame = () => {
      const nextFrame = bufferedUsbFrameRef.current;
      if (nextFrame && active) {
        bufferedUsbFrameRef.current = null;
        if (nextFrame.bitmap) {
          processLiveFrameSource(
            nextFrame.bitmap,
            nextFrame.width,
            nextFrame.height,
            nextFrame.pixelFormat,
            nextFrame.byteLength,
            nextFrame.transferMs
          );
          nextFrame.bitmap.close();
        } else if (nextFrame.imageData) {
          processLiveFrameSource(
            nextFrame.imageData,
            nextFrame.width,
            nextFrame.height,
            nextFrame.pixelFormat,
            nextFrame.byteLength,
            nextFrame.transferMs
          );
        }
      }
      if (active) {
        rafId = requestAnimationFrame(presentBufferedFrame);
      }
    };

    void usbReaderLoop();
    rafId = requestAnimationFrame(presentBufferedFrame);

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      if (bufferedUsbFrameRef.current?.bitmap) {
        bufferedUsbFrameRef.current.bitmap.close();
      }
      bufferedUsbFrameRef.current = null;
    };
  }, [connectionMode, appendLog, processLiveFrameSource]);

  // === USB UVC Live Capture Animation Loop ===
  useEffect(() => {
    if (connectionMode !== 'uvc-camera') return;
    let rafId = 0;

    const tick = () => {
      const videoEl = uvcVideoRef.current;
      if (
        videoEl &&
        videoEl.readyState >= 2 &&
        videoEl.videoWidth > 0 &&
        !controlsRef.current.isStreamPaused
      ) {
        processLiveFrameSource(
          videoEl,
          videoEl.videoWidth,
          videoEl.videoHeight,
          'RGB888',
          videoEl.videoWidth * videoEl.videoHeight * 3
        );
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [connectionMode, processLiveFrameSource]);

  // === Recording Timer ===
  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  // === Clean up hardware streams on unmount ===
  useEffect(() => {
    return () => {
      if (uvcStreamRef.current) {
        uvcStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      void serialDriverRef.current.disconnect();
    };
  }, []);

  // === Run / Stop / Flash / Reset Hardware Actions ===
  const handleRunScript = async () => {
    if (codeValidation.hasUnmappedErrors) {
      appendLog(
        'system',
        `Run diblokir: custom code tidak disupport karena tidak ada implementasi block-nya (baris ${codeValidation.errorLineNumbers.join(', ')}). Klik "Resync 1:1" di Code Editor.`,
        'error'
      );
      return;
    }
    const driver = serialDriverRef.current;
    if (connectionMode === 'openmv-vcp' && driver.isConnected()) {
      const prevDeploying = controlsRef.current.isDeploying;
      controlsRef.current.isDeploying = true;
      try {
        await driver.stopScript();
        await new Promise((r) => setTimeout(r, 60));
        await driver.setFramebufferEnable(fbEnabled);
        await driver.execScript(activeCode);
        await new Promise((r) => setTimeout(r, 180));

        const running = await driver.isScriptRunning().catch(() => true);
        const startupTx = await driver.pollTxBuffer().catch(() => '');
        setDeviceInfo((d) => ({ ...d, scriptRunning: running }));
        appendLog(
          'system',
          `Executed MicroPython script (${activeCode.length} bytes) on STM32H743 (status: ${
            running ? 'RUNNING' : 'STOPPED/EXITED'
          }).`,
          running ? 'success' : 'error'
        );
        if (startupTx.trim()) {
          appendLog(
            'serial',
            startupTx,
            startupTx.includes('Traceback') || startupTx.includes('Error') ? 'error' : 'rx'
          );
        }
      } catch (err) {
        appendLog('system', `Script execution failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        controlsRef.current.isDeploying = prevDeploying;
      }
    } else if (connectionMode === 'micropython-repl' && driver.isConnected()) {
      try {
        await driver.execReplPasteScript(activeCode);
        setDeviceInfo((d) => ({ ...d, scriptRunning: true }));
        appendLog('system', 'Uploaded & started script via MicroPython REPL Paste Mode.', 'success');
      } catch (err) {
        appendLog('system', `REPL upload failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    } else {
      appendLog(
        'system',
        'No STM32H743 board connected. Click Connect -> OpenMV USB VCP or MicroPython REPL to execute script on hardware.',
        'error'
      );
    }
  };

  const handleQuickCameraPreview = async () => {
    const driver = serialDriverRef.current;
    if (connectionMode !== 'openmv-vcp' || !driver.isConnected()) {
      appendLog('system', 'Connect WeAct STM32H743 via OpenMV USB VCP first to stream camera frames.', 'error');
      return;
    }
    const previewScript = [
      'import sensor, time',
      'def _init_cam(framesize, fb_count):',
      '    sensor.reset()',
      '    sensor.set_pixformat(sensor.RGB565)',
      '    sensor.set_framesize(framesize)',
      '    try:',
      '        sensor.set_framebuffers(fb_count)',
      '    except Exception:',
      '        pass',
      '    try:',
      '        if sensor.get_id() == 0x76:',
      '            for _r, _v in ((0x09, 0x03), (0x11, 0x00), (0x6B, 0x0A), (0x14, 0x38), (0x1E, 0x00), (0x41, 0x38), (0x24, 0x78), (0x25, 0x38), (0x26, 0xC3), (0xC9, 0x40), (0xB1, 0x0C), (0x76, 0xE1), (0x3A, 0x04), (0x15, 0x00), (0x3D, 0xC1), (0x40, 0xD0), (0x4F, 0xB3), (0x50, 0xB3), (0x51, 0x00), (0x52, 0x3D), (0x53, 0xA7), (0x54, 0xE4), (0x58, 0x9E), (0x13, 0xE7)):',
      '                sensor.__write_reg(_r, _v)',
      '    except Exception:',
      '        pass',
      '    sensor.skip_frames(time=1500)',
      '    return sensor.snapshot()',
      'sid = 0',
      'try:',
      '    sensor.reset()',
      '    sid = sensor.get_id()',
      'except Exception as e:',
      '    print("[EVS] sensor.reset() error:", e)',
      '    raise',
      'mode_label = "QVGA RGB565"',
      'try:',
      '    _init_cam(sensor.QVGA, 1 if sid in (0x76, 0x73) else 2)',
      'except RuntimeError as e:',
      '    print("[EVS] QVGA capture failed (" + str(e) + ") on sensor 0x%02X, retrying QQVGA single-buffer..." % sid)',
      '    mode_label = "QQVGA RGB565 (1-FB)"',
      '    try:',
      '        _init_cam(sensor.QQVGA, 1)',
      '    except RuntimeError as e2:',
      '        print("[EVS] DCMI timeout on sensor 0x%02X: I2C/SCCB OK, but no VSYNC/PCLK frame received. Check 24-pin DVP ribbon, camera orientation, or OV7670 vs OV2640/OV7725 wiring." % sid)',
      '        raise e2',
      'clock = time.clock()',
      'print("[EVS] Live camera test started:", mode_label, "sensor=0x%02X" % sid)',
      'while True:',
      '    clock.tick()',
      '    img = sensor.snapshot()',
    ].join('\n');
    const prevDeploying = controlsRef.current.isDeploying;
    controlsRef.current.isDeploying = true;
    try {
      setFbEnabled(true);
      setIsStreamPaused(false);
      await new Promise((r) => setTimeout(r, 35));
      await driver.stopScript();
      await new Promise((r) => setTimeout(r, 90));
      await driver.setFramebufferEnable(true);
      await new Promise((r) => setTimeout(r, 30));
      await driver.execScript(previewScript);
      setDeviceInfo((d) => ({ ...d, scriptRunning: true }));
      appendLog('system', 'Started live OpenMV camera stream test (QVGA -> QQVGA 1-FB auto-fallback + USBDBG_FB_ENABLE=1).', 'info');
    } catch (err) {
      appendLog(
        'system',
        `Live camera test failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      controlsRef.current.isDeploying = prevDeploying;
    }
  };

  const handleStopScript = async () => {
    const driver = serialDriverRef.current;
    if (connectionMode === 'openmv-vcp' && driver.isConnected()) {
      await driver.stopScript().catch(() => {});
      setDeviceInfo((d) => ({ ...d, scriptRunning: false }));
      appendLog('system', 'Sent USBDBG_SCRIPT_STOP to STM32H743.', 'info');
    } else if (connectionMode === 'micropython-repl' && driver.isConnected()) {
      await driver.sendReplText('\x03\x03').catch(() => {});
      setDeviceInfo((d) => ({ ...d, scriptRunning: false }));
      appendLog('system', 'Sent Ctrl-C interrupt to MicroPython REPL.', 'info');
    }
  };

  const handleDeployMainPy = async (rebootAfterDeploy: boolean) => {
    if (codeValidation.hasUnmappedErrors) {
      appendLog(
        'system',
        `Deploy diblokir: custom code tidak disupport karena tidak ada implementasi block-nya (baris ${codeValidation.errorLineNumbers.join(', ')}). Klik "Resync 1:1" di Code Editor.`,
        'error'
      );
      return;
    }
    const driver = serialDriverRef.current;
    if (
      (connectionMode !== 'openmv-vcp' && connectionMode !== 'micropython-repl') ||
      !driver.isConnected()
    ) {
      appendLog(
        'system',
        'Connect STM32H743 via OpenMV USB VCP or MicroPython REPL before deploying main.py.',
        'error'
      );
      return;
    }

    setIsDeploying(true);
    controlsRef.current.isDeploying = true;
    try {
      appendLog(
        'system',
        `Writing & verifying main.py (${new TextEncoder().encode(activeCode).length} bytes) on STM32H743 flash...`,
        'info'
      );
      const res = await driver.deployMainPy(activeCode, {
        rebootAfterDeploy,
        runImmediately: !rebootAfterDeploy && connectionMode === 'openmv-vcp',
        enableFb: controlsRef.current.fbEnabled,
      });
      setDeviceInfo((d) => ({ ...d, scriptRunning: res.scriptRunning }));
      const crcHex = `0x${res.crc32.toString(16).toUpperCase().padStart(8, '0')}`;
      appendLog(
        'system',
        `Verified flash write: ${res.filePath} (${res.bytesWritten} B, CRC32=${crcHex}) via ${res.method}.${
          res.resetTriggered
            ? ' Software reset triggered — board is now booting main.py standalone.'
            : res.scriptRunning
              ? ' Script is RUNNING live on STM32H743.'
              : ' Saved to flash, but script exited immediately — check Serial Monitor for Python error.'
        }`,
        res.resetTriggered || res.scriptRunning ? 'success' : 'error'
      );
      if (res.startupOutput) {
        appendLog(
          'serial',
          res.startupOutput,
          res.startupOutput.includes('Traceback') || res.startupOutput.includes('Error') ? 'error' : 'rx'
        );
      }
    } catch (err) {
      appendLog(
        'system',
        `Deploy main.py failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      controlsRef.current.isDeploying = false;
      setIsDeploying(false);
    }
  };

  const handleSysResetBoard = async () => {
    const driver = serialDriverRef.current;
    if (connectionMode === 'openmv-vcp' && driver.isConnected()) {
      await driver.sysReset().catch(() => {});
      appendLog('system', 'Issued USBDBG_SYS_RESET (NVIC_SystemReset) to STM32H743.', 'info');
    } else if (connectionMode === 'micropython-repl' && driver.isConnected()) {
      await driver.sendReplText('\x03\x04').catch(() => {});
      appendLog('system', 'Issued MicroPython soft reset (Ctrl-D) to STM32H743.', 'info');
    }
  };

  const handleEnterBootloaderFromSerial = useCallback(async () => {
    const driver = serialDriverRef.current;
    if (
      (connectionMode !== 'openmv-vcp' && connectionMode !== 'micropython-repl') ||
      !driver.isConnected()
    ) {
      throw new Error('Board tidak terkoneksi via OpenMV USB VCP atau MicroPython REPL.');
    }
    const prevDeploying = controlsRef.current.isDeploying;
    controlsRef.current.isDeploying = true;
    try {
      await new Promise((r) => setTimeout(r, 40));
      await driver.enterDfuBootloader();
    } finally {
      controlsRef.current.isDeploying = prevDeploying;
    }
    if (bufferedUsbFrameRef.current?.bitmap) {
      bufferedUsbFrameRef.current.bitmap.close();
    }
    bufferedUsbFrameRef.current = null;
    setConnectionMode('disconnected');
    setPinLiveValues({});
    setDeviceInfo({
      portLabel: 'USB — DFU Mode',
      architecture: 'WeAct STM32H743VIT6',
      firmwareVersion: 'DFU Bootloader',
      sensorName: '—',
      scriptRunning: false,
    });
    setLatestReplLine('STM32H743 rebooted into USB DFU Bootloader (0x0483:0xDF11)');
    appendLog('system', 'STM32H743 rebooted to USB DFU Bootloader (0x0483:0xDF11). Ready for WebUSB flash.', 'info');
  }, [connectionMode, appendLog]);

  // === Real Hardware Peripheral Read / Write Handlers over USB ===
  const runPeripheralIo = async (label: string, fn: () => Promise<void>) => {
    if (isIoBusy) return;
    setIsIoBusy(true);
    const prevDeploying = controlsRef.current.isDeploying;
    controlsRef.current.isDeploying = true;
    try {
      // Allow any in-flight OpenMV USB poll tick to yield before issuing exclusive peripheral RPC
      await new Promise((r) => setTimeout(r, 35));
      await fn();
    } catch (err) {
      appendLog(
        'system',
        `${label} error: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      controlsRef.current.isDeploying = prevDeploying;
      setIsIoBusy(false);
    }
  };

  const handleReadGpio = (pinName: string) =>
    void runPeripheralIo(`GPIO Read ${pinName}`, async () => {
      const res = await readGpioPinHardware(serialDriverRef.current, pinName);
      if (!res.ok) throw new Error(res.error || 'GPIO read failed');
      const valStr = res.value === 1 ? 'HIGH (1)' : 'LOW (0)';
      setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
      appendLog('serial', `[HW READ] Pin ${res.pin} = ${valStr}`, 'rx');
    });

  const handleWriteGpio = (pinName: string, value: 0 | 1) =>
    void runPeripheralIo(`GPIO Write ${pinName}`, async () => {
      const res = await writeGpioPinHardware(serialDriverRef.current, pinName, value);
      if (!res.ok) throw new Error(res.error || 'GPIO write failed');
      const valStr = res.value === 1 ? 'HIGH (1)' : 'LOW (0)';
      setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
      appendLog('serial', `[HW WRITE] Pin ${res.pin} -> ${valStr}`, 'tx');
    });

  const handleReadAdc = (pinName: string) =>
    void runPeripheralIo(`ADC Read ${pinName}`, async () => {
      const res = await readAdcPinHardware(serialDriverRef.current, pinName);
      if (!res.ok) throw new Error(res.error || 'ADC read failed');
      const valStr = `${res.millivolts} mV (${res.raw})`;
      setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
      appendLog('serial', `[HW ADC] ${res.pin} = ${res.millivolts} mV (raw=${res.raw})`, 'rx');
    });

  const handleWritePwm = (
    pinName: string,
    timerNum: number,
    channelNum: number,
    freqHz: number,
    dutyPct: number
  ) =>
    void runPeripheralIo(`PWM Write ${pinName}`, async () => {
      const res = await writePwmPinHardware(
        serialDriverRef.current,
        pinName,
        timerNum,
        channelNum,
        freqHz,
        dutyPct
      );
      if (!res.ok) throw new Error(res.error || 'PWM write failed');
      const valStr = `PWM ${res.freqHz}Hz ${res.dutyPct}%`;
      setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
      appendLog('serial', `[HW PWM] ${res.pin} TIM${timerNum}CH${channelNum} -> ${res.freqHz} Hz @ ${res.dutyPct}%`, 'tx');
    });

  const handleScanI2c = (bus: number) =>
    void runPeripheralIo(`I2C${bus} Scan`, async () => {
      const res = await scanI2cBusHardware(serialDriverRef.current, bus);
      if (!res.ok) throw new Error(res.error || 'I2C scan failed');
      const summary = res.addresses.length > 0 ? res.addresses.join(', ') : 'No devices';
      appendLog('serial', `[HW I2C${res.bus} SCAN] Found: ${summary}`, 'rx');
    });

  const handleListSd = (mountPoint = '/sd') =>
    void runPeripheralIo(`SD Read ${mountPoint}`, async () => {
      const res = await listSdCardHardware(serialDriverRef.current, mountPoint);
      if (!res.ok) throw new Error(res.error || 'MicroSD list failed');
      const list = res.files.length > 0 ? res.files.join(', ') : '(empty)';
      appendLog('serial', `[HW SD ${res.path}] Files: ${list}`, 'rx');
    });

  const handleToggleFbEnabled = async (enabled: boolean) => {
    setFbEnabled(enabled);
    if (connectionMode === 'openmv-vcp' && serialDriverRef.current.isConnected()) {
      await serialDriverRef.current.setFramebufferEnable(enabled).catch(() => {});
    }
  };

  const handleChangeThresholdGain = (val: number) => {
    setThresholdGain(val);
    if (connectionMode === 'openmv-vcp' && serialDriverRef.current.isConnected()) {
      const gainVal = Math.round((val / 100) * 6);
      void serialDriverRef.current.writeAttr(ATTR_IDS.GAINCEILING, gainVal).catch(() => {});
    }
  };

  const handleSendSerialCommand = async (cmd: string, lineEnding: string): Promise<void> => {
    const driver = serialDriverRef.current;
    if (!driver.isConnected()) {
      appendLog('serial', cmd, 'tx');
      appendLog(
        'serial',
        '[REPL] Board belum terhubung. Klik Connect → OpenMV USB VCP (atau MicroPython REPL) terlebih dahulu.',
        'error'
      );
      appendLog('system', 'Cannot transmit serial bytes: no USB Serial port connected.', 'error');
      return;
    }
    appendLog('serial', cmd, 'tx');
    const prevDeploying = controlsRef.current.isDeploying;
    if (connectionMode === 'openmv-vcp') {
      controlsRef.current.isDeploying = true;
    }
    try {
      if (connectionMode === 'openmv-vcp') {
        const { output, scriptRunning, stoppedBeforeExec, timedOut } = await driver.execReplCommand(
          cmd,
          lineEnding,
          2500
        );
        setDeviceInfo((d) => ({ ...d, scriptRunning }));
        if (!stoppedBeforeExec) {
          appendLog(
            'serial',
            '[REPL] Could not stop running script on STM32H743 (USBDBG SCRIPT_STOP timed out). Click Stop, wait 1s, then Send again.',
            'error'
          );
        } else if (output.trim()) {
          appendLog(
            'serial',
            output,
            output.includes('Traceback') || output.includes('Error:') ? 'error' : 'rx'
          );
        } else if (timedOut) {
          appendLog(
            'serial',
            '[REPL] Timed out waiting for output from STM32H743 (2.5s). Script may still be busy or no output was printed.',
            'error'
          );
        } else {
          appendLog('serial', '[REPL] Executed (no output printed).', 'info');
        }
      } else {
        const lower = cmd.trim().toLowerCase();
        if (lower === 'ctrl-c' || lower === '^c') {
          await driver.sendReplText('\x03\x03');
          appendLog('serial', '[REPL] Sent Ctrl-C interrupt.', 'info');
        } else if (lower === 'ctrl-d' || lower === '^d') {
          await driver.sendReplText('\x04');
          appendLog('serial', '[REPL] Sent Ctrl-D soft reset.', 'info');
        } else if (lower === 'ctrl-b' || lower === '^b') {
          await driver.sendReplText('\x02');
          appendLog('serial', '[REPL] Sent Ctrl-B (exit raw REPL).', 'info');
        } else {
          const rxBefore = logs.filter((l) => l.channel === 'serial' && l.direction === 'rx').length;
          await driver.sendReplText(cmd + lineEnding);
          // Give raw REPL a moment to echo; log a hint only if board appears stuck silently
          setTimeout(() => {
            setLogs((curr) => {
              const rxAfter = curr.filter((l) => l.channel === 'serial' && l.direction === 'rx').length;
              if (rxAfter === rxBefore) {
                return [
                  ...curr,
                  {
                    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    timestamp: new Date().toTimeString().slice(0, 8),
                    channel: 'serial',
                    direction: 'info',
                    text: '[REPL] No echo received from MicroPython REPL. Click Ctrl-C first if main.py is running, or reconnect in OpenMV USB VCP mode.',
                  },
                ];
              }
              return curr;
            });
          }, 900);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog('serial', `[REPL] TX error: ${msg}`, 'error');
      appendLog('system', `Serial TX error: ${msg}`, 'error');
    } finally {
      if (connectionMode === 'openmv-vcp') {
        controlsRef.current.isDeploying = prevDeploying;
      }
    }
  };

  // === Video Snapshot & WebM Recording (Real MediaRecorder API) ===
  const handleCaptureSnapshot = () => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `openmv_h743_frame_${Date.now()}.png`;
      a.click();
      URL.revokeObjectURL(url);
      appendLog('system', 'Captured live USB video frame snapshot (.png).', 'success');
    }, 'image/png');
  };

  const handleToggleRecording = () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    const canvas = mainCanvasRef.current;
    if (!canvas || typeof canvas.captureStream !== 'function') {
      appendLog('system', 'Canvas MediaRecorder capture is unsupported in this browser.', 'error');
      return;
    }

    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordedChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (recordedChunksRef.current.length > 0) {
          const blob = new Blob(recordedChunksRef.current, { type: mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `openmv_h743_capture_${Date.now()}.webm`;
          a.click();
          URL.revokeObjectURL(url);
          appendLog('system', `Saved recorded USB video (${(blob.size / 1024).toFixed(1)} KB .webm).`, 'success');
        }
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordingSeconds(0);
      appendLog('system', 'Started recording live OpenMV USB video stream (.webm).', 'info');
    } catch (err) {
      appendLog('system', `Video recording error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  // === Server SQLite Project Hydration & CRUD ===
  const applyStoredProject = useCallback(
    (project: StoredProject, options?: { resetHistory?: boolean }) => {
      const resetHistory = options?.resetHistory !== false;
      const nextMods =
        project.softwareModules.length > 0 ? project.softwareModules : ['sensor', 'image', 'time', 'pyb'];
      const nextPins = project.pins.length > 0 ? project.pins : INITIAL_STM32H743_PINS;
      const activeLcdTriggerNodeIds = new Set(
        project.edges
          .filter((e) => e.targetPortId === 'trigger')
          .map((e) => e.targetNodeId)
      );
      const hydratedNodes = project.nodes.map((node) => {
        if (node.type === 'lcd_display') {
          if (activeLcdTriggerNodeIds.has(node.id)) return node;
          const nextInputs = node.inputs.filter((p) => p.id !== 'trigger');
          if (nextInputs.length === node.inputs.length) return node;
          return {
            ...node,
            subtitle: '0.96" ST7735 160×80 [SPI4 · Image]',
            inputs: nextInputs,
          };
        }
        if (
          node.type !== 'object_detection' &&
          node.type !== 'semantic_segmentation' &&
          node.type !== 'custom_drawing'
        ) {
          return node;
        }
        const tpl = NODE_LIBRARY_CATALOG.find((t) => t.type === node.type);
        if (!tpl) return node;
        let nextInputs = node.inputs;
        let nextOutputs = node.outputs;
        let changed = false;
        const existingInIds = new Set(node.inputs.map((p) => p.id));
        if (tpl.inputs.some((p) => !existingInIds.has(p.id))) {
          changed = true;
          nextInputs = tpl.inputs.map((tp) => node.inputs.find((p) => p.id === tp.id) ?? { ...tp });
          for (const prev of node.inputs) {
            if (!nextInputs.some((p) => p.id === prev.id)) nextInputs.push(prev);
          }
        }
        const existingOutIds = new Set(node.outputs.map((p) => p.id));
        if (tpl.outputs.some((p) => !existingOutIds.has(p.id))) {
          changed = true;
          nextOutputs = tpl.outputs.map((tp) => node.outputs.find((p) => p.id === tp.id) ?? { ...tp });
          for (const prev of node.outputs) {
            if (!nextOutputs.some((p) => p.id === prev.id)) nextOutputs.push(prev);
          }
        }
        if (!changed) return node;
        return { ...node, inputs: nextInputs, outputs: nextOutputs };
      });
      setActiveProjectId(project.id);
      setActiveProjectName(project.name);
      setActivePresetId(project.presetId);
      setPins(nextPins);
      setNodes(hydratedNodes);
      setEdges(project.edges);
      setSoftwareModules(nextMods);
      setCustomCode(project.customCode);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setFitRequestVersion((v) => v + 1);
      nodesRef.current = hydratedNodes;
      edgesRef.current = project.edges;
      pinsRef.current = nextPins;
      customCodeRef.current = project.customCode;
      activePresetIdRef.current = project.presetId;
      softwareModulesRef.current = nextMods;
      if (resetHistory) {
        undoStackRef.current = [];
        redoStackRef.current = [];
        setUndoStack([]);
        setRedoStack([]);
      }
    },
    []
  );

  const refreshProjectsList = useCallback(async () => {
    const data = await fetchProjectsList();
    setProjects(data.projects);
    return data;
  }, []);

  const refreshProjectsListSafe = useCallback(
    async (context: string) => {
      try {
        await refreshProjectsList();
      } catch (refreshErr) {
        appendLog(
          'system',
          `[DB] ${context} succeeded, but refreshing projects list failed: ${formatApiErrorMessage(refreshErr)}`,
          'error'
        );
      }
    },
    [refreshProjectsList, appendLog]
  );

  useEffect(() => {
    let cancelled = false;
    const bootstrapFromServer = async () => {
      try {
        const [listData, activeProject] = await Promise.all([
          fetchProjectsList(),
          fetchActiveProject(),
        ]);
        if (cancelled) return;
        setProjects(listData.projects);
        applyStoredProject(activeProject);
        appendLog(
          'system',
          `Loaded project "${activeProject.name}" (${activeProject.nodes.length} nodes, ${activeProject.edges.length} links) from server SQLite database.`,
          'info'
        );
      } catch (err) {
        if (cancelled) return;
        appendLog(
          'system',
          `Unable to load projects from server SQLite DB: ${formatApiErrorMessage(err)}`,
          'error'
        );
      }
    };
    void bootstrapFromServer();
    return () => {
      cancelled = true;
    };
  }, [applyStoredProject, appendLog]);

  const handleSaveProject = useCallback(async () => {
    setIsSavingProject(true);
    try {
      let saved: StoredProject;
      if (activeProjectId) {
        saved = await updateProjectOnServer(activeProjectId, {
          name: activeProjectName,
          presetId: activePresetId,
          pins,
          nodes,
          edges,
          softwareModules,
          customCode,
          isActive: true,
        });
      } else {
        saved = await createProjectOnServer({
          name: activeProjectName || 'Untitled STM32H7 Project',
          presetId: activePresetId,
          pins,
          nodes,
          edges,
          softwareModules,
          customCode,
          activate: true,
        });
        setActiveProjectId(saved.id);
      }
      await refreshProjectsListSafe(`Save project "${saved.name}"`);
      appendLog(
        'system',
        `Saved project "${saved.name}" (${saved.nodes.length} nodes, ${saved.edges.length} links) to server SQLite database.`,
        'success'
      );
    } catch (err) {
      appendLog(
        'system',
        `Failed to save project to server SQLite DB: ${formatApiErrorMessage(err)}`,
        'error'
      );
    } finally {
      setIsSavingProject(false);
    }
  }, [
    activeProjectId,
    activeProjectName,
    activePresetId,
    pins,
    nodes,
    edges,
    softwareModules,
    customCode,
    refreshProjectsListSafe,
    appendLog,
  ]);

  const handleOpenProject = useCallback(
    async (id: string) => {
      setIsProjectBusy(true);
      try {
        const project = await activateProjectOnServer(id);
        applyStoredProject(project);
        await refreshProjectsListSafe(`Open project "${project.name}"`);
        setShowProjectsModal(false);
        appendLog(
          'system',
          `Opened project "${project.name}" (${project.nodes.length} nodes, ${project.edges.length} links) from SQLite DB.`,
          'info'
        );
      } catch (err) {
        appendLog(
          'system',
          `Failed to open project: ${formatApiErrorMessage(err)}`,
          'error'
        );
      } finally {
        setIsProjectBusy(false);
      }
    },
    [applyStoredProject, refreshProjectsListSafe, appendLog]
  );

  const handleCreateProject = useCallback(
    async (name: string, description: string, mode: 'blank' | 'from-current') => {
      setIsProjectBusy(true);
      try {
        const created = await createProjectOnServer(
          mode === 'from-current'
            ? {
                name,
                description,
                presetId: activePresetId,
                pins,
                nodes,
                edges,
                softwareModules,
                customCode,
                activate: true,
              }
            : {
                name,
                description,
                presetId: null,
                pins: INITIAL_STM32H743_PINS,
                nodes: [],
                edges: [],
                softwareModules: ['sensor', 'image', 'time', 'pyb'],
                customCode: null,
                activate: true,
              }
        );
        applyStoredProject(created);
        await refreshProjectsListSafe(`Create project "${created.name}"`);
        setShowProjectsModal(false);
        appendLog('system', `Created project "${created.name}" in server SQLite database.`, 'success');
      } catch (err) {
        appendLog(
          'system',
          `Failed to create project: ${formatApiErrorMessage(err)}`,
          'error'
        );
      } finally {
        setIsProjectBusy(false);
      }
    },
    [
      activePresetId,
      pins,
      nodes,
      edges,
      softwareModules,
      customCode,
      applyStoredProject,
      refreshProjectsListSafe,
      appendLog,
    ]
  );

  const handleRenameProject = useCallback(
    async (id: string, name: string, description: string) => {
      setIsProjectBusy(true);
      try {
        const updated = await updateProjectOnServer(id, { name, description });
        if (id === activeProjectId) {
          setActiveProjectName(updated.name);
        }
        setVersionTargetProject((prev) =>
          prev && prev.id === id ? { ...prev, name: updated.name } : prev
        );
        await refreshProjectsListSafe(`Rename project "${updated.name}"`);
        appendLog('system', `Updated project details for "${updated.name}" in SQLite DB.`, 'success');
      } catch (err) {
        appendLog(
          'system',
          `Failed to rename project: ${formatApiErrorMessage(err)}`,
          'error'
        );
      } finally {
        setIsProjectBusy(false);
      }
    },
    [activeProjectId, refreshProjectsListSafe, appendLog]
  );

  const handleDuplicateProject = useCallback(
    async (id: string) => {
      setIsProjectBusy(true);
      try {
        const copy = await duplicateProjectOnServer(id);
        applyStoredProject(copy);
        await refreshProjectsListSafe(`Duplicate project "${copy.name}"`);
        appendLog('system', `Duplicated project as "${copy.name}" in SQLite DB.`, 'success');
      } catch (err) {
        appendLog(
          'system',
          `Failed to duplicate project: ${formatApiErrorMessage(err)}`,
          'error'
        );
      } finally {
        setIsProjectBusy(false);
      }
    },
    [applyStoredProject, refreshProjectsListSafe, appendLog]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      setIsProjectBusy(true);
      try {
        const res = await deleteProjectOnServer(id);
        if (res.nextActiveProject && (id === activeProjectId || !activeProjectId)) {
          applyStoredProject(res.nextActiveProject);
        }
        if (versionTargetProject?.id === id) {
          versionLoadSeqRef.current += 1;
          setShowVersionModal(false);
          setVersionTargetProject(null);
          setProjectVersions([]);
          setVersionError(null);
        }
        await refreshProjectsListSafe(`Delete project ${id}`);
        appendLog('system', 'Deleted project from server SQLite database.', 'info');
      } catch (err) {
        appendLog(
          'system',
          `Failed to delete project: ${formatApiErrorMessage(err)}`,
          'error'
        );
      } finally {
        setIsProjectBusy(false);
      }
    },
    [activeProjectId, versionTargetProject, applyStoredProject, refreshProjectsListSafe, appendLog]
  );

  const handleExportJson = () => {
    const payload = JSON.stringify(
      {
        name: activeProjectName,
        board: 'WeAct_STM32H743VIT6',
        pins,
        nodes,
        edges,
        softwareModules,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProjectName.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'stm32h743_openmv_flow'}.omvflow.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const nextNodes = Array.isArray(parsed.nodes) ? parsed.nodes : nodes;
      const nextEdges = Array.isArray(parsed.edges) ? parsed.edges : edges;
      const nextPins = Array.isArray(parsed.pins) ? parsed.pins : pins;
      const nextMods = Array.isArray(parsed.softwareModules)
        ? parsed.softwareModules
        : softwareModules;
      const importedName =
        typeof parsed.name === 'string' && parsed.name.trim()
          ? parsed.name.trim()
          : file.name.replace(/\.(omvflow\.)?json$/i, '') || 'Imported Flow Project';

      const created = await createProjectOnServer({
        name: importedName,
        description: `Imported from ${file.name}`,
        nodes: nextNodes,
        edges: nextEdges,
        pins: nextPins,
        softwareModules: nextMods,
        customCode: null,
        activate: true,
      });
      applyStoredProject(created);
      await refreshProjectsList();
      appendLog(
        'system',
        `Imported "${created.name}" from ${file.name} and saved to server SQLite DB.`,
        'success'
      );
    } catch (err) {
      appendLog('system', `Invalid flow JSON file: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleExportPython = () => {
    const blob = new Blob([activeCode], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'main.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  // === History Snapshot Helpers (Undo / Redo) ===
  const cloneSnapshot = useCallback(
    (label: string): HistorySnapshot => ({
      nodes: nodesRef.current.map((n) => ({
        ...n,
        params: { ...n.params },
        boundPins: n.boundPins ? [...n.boundPins] : undefined,
      })),
      edges: edgesRef.current.map((e) => ({ ...e })),
      pins: pinsRef.current.map((p) => ({ ...p })),
      customCode: customCodeRef.current,
      presetId: activePresetIdRef.current,
      softwareModules: [...softwareModulesRef.current],
      label,
    }),
    []
  );

  const commitHistorySnapshot = useCallback((snap: HistorySnapshot) => {
    const nextUndo = [...undoStackRef.current, snap].slice(-MAX_HISTORY_STEPS);
    undoStackRef.current = nextUndo;
    redoStackRef.current = [];
    setUndoStack(nextUndo);
    setRedoStack([]);
  }, []);

  const pushHistorySnapshot = useCallback(
    (label: string) => {
      commitHistorySnapshot(cloneSnapshot(label));
    },
    [cloneSnapshot, commitHistorySnapshot]
  );

  // === Server SQLite Project Version History ===
  const handleOpenVersionHistory = useCallback(
    async (projectId?: string) => {
      if (versionBusyRef.current) {
        appendLog('system', '[VersionHistory] Operation in progress; please wait before switching.', 'info');
        return;
      }
      const seq = ++versionLoadSeqRef.current;
      const resolvedId = projectId ?? activeProjectId;
      if (!resolvedId) {
        setVersionTargetProject(null);
        setProjectVersions([]);
        setIsLoadingVersions(false);
        setVersionError('Simpan proyek terlebih dahulu ke server sebelum membuka riwayat versi.');
        setShowProjectsModal(false);
        setShowVersionModal(true);
        appendLog('system', '[VersionHistory] Opened without an active server project ID.', 'info');
        return;
      }
      const summary = projects.find((p) => p.id === resolvedId);
      const targetName =
        summary?.name ?? (resolvedId === activeProjectId ? activeProjectName : 'Project');
      setShowProjectsModal(false);
      setVersionTargetProject({ id: resolvedId, name: targetName });
      setProjectVersions([]);
      setVersionError(null);
      setIsLoadingVersions(true);
      setShowVersionModal(true);
      try {
        const list = await fetchProjectVersions(resolvedId);
        if (seq !== versionLoadSeqRef.current) {
          console.debug('[VersionHistory] Ignored stale version list response', { resolvedId, seq });
          return;
        }
        setProjectVersions(list);
      } catch (err) {
        if (seq !== versionLoadSeqRef.current) return;
        setProjectVersions([]);
        const message = formatApiErrorMessage(err);
        setVersionError(message);
        appendLog(
          'system',
          `[VersionHistory] Failed to load versions for "${targetName}" (${resolvedId}): ${message}`,
          'error'
        );
      } finally {
        if (seq === versionLoadSeqRef.current) {
          setIsLoadingVersions(false);
        }
      }
    },
    [activeProjectId, activeProjectName, projects, appendLog]
  );

  const handleCloseVersionHistory = useCallback(() => {
    if (versionBusyRef.current) {
      appendLog('system', '[VersionHistory] Cannot close dialog while a DB operation is running.', 'info');
      return;
    }
    versionLoadSeqRef.current += 1;
    setIsLoadingVersions(false);
    setShowVersionModal(false);
  }, [appendLog]);

  const handleSaveVersion = useCallback(
    async (label: string, note: string): Promise<boolean> => {
      if (!versionTargetProject || versionBusyRef.current) return false;
      versionBusyRef.current = true;
      setIsVersionBusy(true);
      setVersionError(null);
      const target = versionTargetProject;
      const isTargetActive = target.id === activeProjectId;
      try {
        const created = await createProjectVersionOnServer(
          target.id,
          isTargetActive
            ? {
                label: label || undefined,
                note: note || undefined,
                presetId: activePresetIdRef.current,
                nodes: nodesRef.current,
                edges: edgesRef.current,
                pins: pinsRef.current,
                softwareModules: softwareModulesRef.current,
                customCode: customCodeRef.current,
              }
            : {
                label: label || undefined,
                note: note || undefined,
              }
        );
        setProjectVersions((prev) =>
          [created, ...prev.filter((v) => v.id !== created.id)].sort(
            (a, b) => b.versionNumber - a.versionNumber
          )
        );
        appendLog(
          'system',
          `[VersionHistory] Saved v${created.versionNumber} "${created.label}" (${created.nodeCount} nodes, ${created.edgeCount} links, ${isTargetActive ? 'live canvas' : 'stored DB'}) for "${target.name}".`,
          'success'
        );
        return true;
      } catch (err) {
        const message = formatApiErrorMessage(err);
        setVersionError(message);
        appendLog(
          'system',
          `[VersionHistory] Failed to save version for "${target.name}" (${target.id}): ${message}`,
          'error'
        );
        return false;
      } finally {
        versionBusyRef.current = false;
        setIsVersionBusy(false);
      }
    },
    [versionTargetProject, activeProjectId, appendLog]
  );

  const handleRestoreVersion = useCallback(
    async (versionId: string) => {
      if (!versionTargetProject || versionBusyRef.current) return;
      versionBusyRef.current = true;
      setIsVersionBusy(true);
      setVersionError(null);
      const target = versionTargetProject;
      const isTargetActive = target.id === activeProjectId;
      const targetMeta = projectVersions.find((v) => v.id === versionId);
      // Capture snapshot BEFORE async call, commit ONLY if server restore succeeds (prevents phantom Undo)
      const preRestoreSnapshot = isTargetActive
        ? cloneSnapshot(targetMeta ? `Restore v${targetMeta.versionNumber}` : 'Restore version')
        : null;
      try {
        const restored = await restoreProjectVersionOnServer(target.id, versionId);
        if (preRestoreSnapshot) {
          commitHistorySnapshot(preRestoreSnapshot);
        }
        applyStoredProject(restored.project, { resetHistory: !isTargetActive });
        await refreshProjectsListSafe(`Restore v${restored.version.versionNumber}`);
        versionLoadSeqRef.current += 1;
        setShowVersionModal(false);
        appendLog(
          'system',
          `[VersionHistory] Restored "${restored.project.name}" to v${restored.version.versionNumber} "${restored.version.label}" (${restored.version.nodeCount} nodes, ${restored.version.edgeCount} links)${isTargetActive ? ' — Undo (Ctrl+Z) available.' : '.'}`,
          'success'
        );
      } catch (err) {
        const message = formatApiErrorMessage(err);
        setVersionError(message);
        appendLog(
          'system',
          `[VersionHistory] Failed to restore ${versionId} on "${target.name}" (${target.id}): ${message}`,
          'error'
        );
      } finally {
        versionBusyRef.current = false;
        setIsVersionBusy(false);
      }
    },
    [
      versionTargetProject,
      activeProjectId,
      projectVersions,
      cloneSnapshot,
      commitHistorySnapshot,
      applyStoredProject,
      refreshProjectsListSafe,
      appendLog,
    ]
  );

  const handleDeleteVersion = useCallback(
    async (versionId: string) => {
      if (!versionTargetProject || versionBusyRef.current) return;
      versionBusyRef.current = true;
      setIsVersionBusy(true);
      setVersionError(null);
      const target = versionTargetProject;
      try {
        const targetMeta = projectVersions.find((v) => v.id === versionId);
        await deleteProjectVersionOnServer(target.id, versionId);
        setProjectVersions((prev) => prev.filter((v) => v.id !== versionId));
        appendLog(
          'system',
          targetMeta
            ? `[VersionHistory] Deleted v${targetMeta.versionNumber} "${targetMeta.label}" from "${target.name}".`
            : `[VersionHistory] Deleted version ${versionId} from "${target.name}".`,
          'info'
        );
      } catch (err) {
        const message = formatApiErrorMessage(err);
        setVersionError(message);
        appendLog(
          'system',
          `[VersionHistory] Failed to delete ${versionId} on "${target.name}" (${target.id}): ${message}`,
          'error'
        );
      } finally {
        versionBusyRef.current = false;
        setIsVersionBusy(false);
      }
    },
    [versionTargetProject, projectVersions, appendLog]
  );

  const applySnapshot = useCallback((snap: HistorySnapshot) => {
    nodesRef.current = snap.nodes;
    edgesRef.current = snap.edges;
    pinsRef.current = snap.pins;
    customCodeRef.current = snap.customCode;
    activePresetIdRef.current = snap.presetId;
    softwareModulesRef.current = snap.softwareModules;
    setNodes(snap.nodes);
    setEdges(snap.edges);
    setPins(snap.pins);
    setCustomCode(snap.customCode);
    setActivePresetId(snap.presetId);
    setSoftwareModules(snap.softwareModules);
    setSelectedNodeId((prev) => (prev && snap.nodes.some((n) => n.id === prev) ? prev : null));
    setSelectedEdgeId((prev) => (prev && snap.edges.some((e) => e.id === prev) ? prev : null));
  }, []);

  const handleUndo = useCallback(
    (steps = 1): { ok: boolean; count: number; message: string } => {
      const currentUndo = undoStackRef.current;
      if (currentUndo.length === 0) {
        return { ok: false, count: 0, message: 'Tidak ada riwayat perubahan untuk di-undo.' };
      }
      const n = Math.min(Math.max(1, Math.round(steps)), currentUndo.length);
      const workingUndo = [...currentUndo];
      const workingRedo = [...redoStackRef.current];
      let target: HistorySnapshot | null = null;
      let currentLabel = 'Current state';

      for (let i = 0; i < n; i++) {
        const popped = workingUndo.pop()!;
        if (i === 0) {
          workingRedo.push(cloneSnapshot(popped.label));
        } else if (target) {
          workingRedo.push({ ...target, label: popped.label });
        }
        currentLabel = popped.label;
        target = popped;
      }

      if (!target) {
        return { ok: false, count: 0, message: 'Tidak ada riwayat perubahan untuk di-undo.' };
      }

      const trimmedRedo = workingRedo.slice(-MAX_HISTORY_STEPS);
      undoStackRef.current = workingUndo;
      redoStackRef.current = trimmedRedo;
      setUndoStack(workingUndo);
      setRedoStack(trimmedRedo);
      applySnapshot(target);

      const msg =
        n > 1
          ? `Undo ${n} langkah (kembali sebelum "${currentLabel}").`
          : `Undo: ${currentLabel}.`;
      appendLog('system', `[History] ${msg}`, 'info');
      return { ok: true, count: n, message: msg };
    },
    [applySnapshot, appendLog, cloneSnapshot]
  );

  const handleRedo = useCallback(
    (steps = 1): { ok: boolean; count: number; message: string } => {
      const currentRedo = redoStackRef.current;
      if (currentRedo.length === 0) {
        return { ok: false, count: 0, message: 'Tidak ada riwayat undo untuk di-redo.' };
      }
      const n = Math.min(Math.max(1, Math.round(steps)), currentRedo.length);
      const workingUndo = [...undoStackRef.current];
      const workingRedo = [...currentRedo];
      let target: HistorySnapshot | null = null;
      let appliedLabel = 'Next state';

      for (let i = 0; i < n; i++) {
        const popped = workingRedo.pop()!;
        if (i === 0) {
          workingUndo.push(cloneSnapshot(popped.label));
        } else if (target) {
          workingUndo.push({ ...target, label: popped.label });
        }
        appliedLabel = popped.label;
        target = popped;
      }

      if (!target) {
        return { ok: false, count: 0, message: 'Tidak ada riwayat undo untuk di-redo.' };
      }

      const trimmedUndo = workingUndo.slice(-MAX_HISTORY_STEPS);
      undoStackRef.current = trimmedUndo;
      redoStackRef.current = workingRedo;
      setUndoStack(trimmedUndo);
      setRedoStack(workingRedo);
      applySnapshot(target);

      const msg =
        n > 1
          ? `Redo ${n} langkah ("${appliedLabel}").`
          : `Redo: ${appliedLabel}.`;
      appendLog('system', `[History] ${msg}`, 'info');
      return { ok: true, count: n, message: msg };
    },
    [applySnapshot, appendLog, cloneSnapshot]
  );

  // Global Keyboard Shortcuts: Ctrl/Cmd+Z (Undo), Ctrl+Y or Ctrl/Cmd+Shift+Z (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable ||
          target.closest('.cm-editor') ||
          target.closest('[data-code-editor="true"]')
        ) {
          return;
        }
      }
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (undoStackRef.current.length > 0) {
          e.preventDefault();
          handleUndo(1);
        }
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (redoStackRef.current.length > 0) {
          e.preventDefault();
          handleRedo(1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  // === Pinout & Flow Graph Mutations ===
  const handleUpdatePin = (
    pinId: string,
    activeFunction: string,
    category: PinCategory,
    peripheralGroup?: Stm32PinConfig['peripheralGroup']
  ) => {
    pushHistorySnapshot(`Configure pin ${pinId} -> ${activeFunction}`);
    setPins((prev) =>
      prev.map((p) =>
        p.id === pinId
          ? {
              ...p,
              activeFunction,
              category,
              peripheralGroup: category === 'unassigned' ? undefined : peripheralGroup,
              calloutVisible: category !== 'unassigned',
            }
          : p
      )
    );
    setCustomCode(null);
    appendLog('system', `Pin ${pinId} configured -> ${activeFunction}.`, 'info');
  };

  const handleAddNode = (template: NodeTemplate, x?: number, y?: number) => {
    pushHistorySnapshot(`Add ${template.title}`);
    const id = `node_${template.type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newNode: FlowNode = {
      id,
      type: template.type,
      title: template.title,
      subtitle: template.subtitle,
      category: template.category,
      theme: template.theme,
      x: x ?? 120 + (nodes.length % 5) * 42,
      y: y ?? 90 + (nodes.length % 4) * 48,
      width: template.width,
      inputs: template.inputs,
      outputs: template.outputs,
      params: { ...template.defaultParams },
      hasPreview: template.hasPreview,
      previewEnabled: true,
      previewStage: template.previewStage,
      boundPins: template.boundPins,
      peripheralResource: template.peripheralResource,
    };
    setNodes((prev) => [...prev, newNode]);
    setCustomCode(null);
    setSelectedNodeId(id);
  };

  const handleAddNodeAndConnect = (
    template: NodeTemplate,
    x: number,
    y: number,
    sourceNodeId: string,
    sourcePortId: string,
    targetPortId: string
  ) => {
    const srcNode = nodes.find((n) => n.id === sourceNodeId);
    const srcPort = srcNode?.outputs.find((p) => p.id === sourcePortId);
    const tgtPort = template.inputs.find((p) => p.id === targetPortId);
    if (!srcPort || !tgtPort || !isPortTypeCompatible(srcPort.dataType, tgtPort.dataType)) {
      return;
    }

    pushHistorySnapshot(`Add & connect ${template.title}`);
    const id = `node_${template.type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newNode: FlowNode = {
      id,
      type: template.type,
      title: template.title,
      subtitle: template.subtitle,
      category: template.category,
      theme: template.theme,
      x,
      y,
      width: template.width,
      inputs: template.inputs,
      outputs: template.outputs,
      params: { ...template.defaultParams },
      hasPreview: template.hasPreview,
      previewEnabled: true,
      previewStage: template.previewStage,
      boundPins: template.boundPins,
      peripheralResource: template.peripheralResource,
    };
    const newEdge: FlowEdge = {
      id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sourceNodeId,
      sourcePortId,
      targetNodeId: id,
      targetPortId,
    };
    setNodes((prev) => [...prev, newNode]);
    setEdges((prev) => [...prev, newEdge]);
    setCustomCode(null);
    setSelectedNodeId(id);
  };

  const handleMoveNode = useCallback(
    (nodeId: string, x: number, y: number) => {
      const now = Date.now();
      if (now - lastMoveSnapshotAtRef.current > 450) {
        const moved = nodesRef.current.find((n) => n.id === nodeId);
        pushHistorySnapshot(`Move ${moved?.title ?? nodeId}`);
      }
      lastMoveSnapshotAtRef.current = now;
      setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, x, y } : n)));
    },
    [pushHistorySnapshot]
  );

  const handleUpdateNodeParam = (nodeId: string, key: string, value: string | number | boolean) => {
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (!target || target.params[key] === value) return;
    pushHistorySnapshot(`Update ${target.title}.${key}`);
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const synced = resolveSyncedNodeUpdates(n.type, key, value);
        const nextParams = {
          ...n.params,
          ...(synced.extraParams ?? {}),
          [key]: value,
        };
        const nextBoundPins = synced.boundPins ?? n.boundPins;
        return { ...n, params: nextParams, boundPins: nextBoundPins };
      })
    );
    setCustomCode(null);
  };

  const handleApplyMappedCodeEdits = (edits: MappedBlockParamEdit[]) => {
    if (edits.length === 0) return;
    pushHistorySnapshot(`Sync ${edits.length} code edit(s)`);
    setNodes((prev) =>
      prev.map((n) => {
        const nodeEdits = edits.filter((e) => e.nodeId === n.id);
        if (nodeEdits.length === 0) return n;
        let nextParams = { ...n.params };
        let nextBoundPins = n.boundPins;
        for (const edit of nodeEdits) {
          const synced = resolveSyncedNodeUpdates(n.type, edit.key, edit.nextValue);
          nextParams = {
            ...nextParams,
            ...(synced.extraParams ?? {}),
            [edit.key]: edit.nextValue,
          };
          if (synced.boundPins) nextBoundPins = synced.boundPins;
        }
        return { ...n, params: nextParams, boundPins: nextBoundPins };
      })
    );
    setCustomCode(null);
    appendLog(
      'system',
      `1:1 Code sync applied to Flow Graph (${edits.map((e) => `${e.nodeTitle}.${e.key}=${String(e.nextValue)}`).join(', ')}).`,
      'info'
    );
  };

  const handleToggleSinglePreview = (nodeId: string) => {
    setNodes((prev) =>
      prev.map((n) =>
        n.id === nodeId ? { ...n, previewEnabled: n.previewEnabled === false ? true : false } : n
      )
    );
  };

  const handleDeleteNode = (nodeId: string) => {
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (!target) return;
    pushHistorySnapshot(`Delete ${target.title}`);
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId));
    setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    setCustomCode(null);
  };

  const handleAddEdge = (
    sourceNodeId: string,
    sourcePortId: string,
    targetNodeId: string,
    targetPortId: string
  ) => {
    if (sourceNodeId === targetNodeId) return;
    const srcNode = nodes.find((n) => n.id === sourceNodeId);
    const tgtNode = nodes.find((n) => n.id === targetNodeId);
    const srcPort = srcNode?.outputs.find((p) => p.id === sourcePortId);
    const tgtPort = tgtNode?.inputs.find((p) => p.id === targetPortId);
    if (!srcPort || !tgtPort || !isPortTypeCompatible(srcPort.dataType, tgtPort.dataType)) {
      return;
    }
    const alreadyExists = edgesRef.current.some(
      (e) =>
        e.sourceNodeId === sourceNodeId &&
        e.sourcePortId === sourcePortId &&
        e.targetNodeId === targetNodeId &&
        e.targetPortId === targetPortId
    );
    if (alreadyExists) return;
    pushHistorySnapshot(`Connect ${srcNode?.title ?? sourceNodeId} -> ${tgtNode?.title ?? targetNodeId}`);
    setEdges((prev) => [
      ...prev,
      {
        id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        sourceNodeId,
        sourcePortId,
        targetNodeId,
        targetPortId,
      },
    ]);
    setCustomCode(null);
  };

  const handleDeleteEdge = (edgeId: string) => {
    if (!edgesRef.current.some((e) => e.id === edgeId)) return;
    pushHistorySnapshot('Disconnect wire');
    setEdges((prev) => prev.filter((e) => e.id !== edgeId));
    setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
    setCustomCode(null);
  };

  const handleUpdateEdge = (
    edgeId: string,
    nextSourcePortId: string,
    nextTargetPortId: string
  ) => {
    const existing = edgesRef.current.find((e) => e.id === edgeId);
    if (!existing) {
      appendLog('system', `[Wire] Rewire ignored: edge ${edgeId} no longer exists.`, 'error');
      return;
    }
    if (
      existing.sourcePortId === nextSourcePortId &&
      existing.targetPortId === nextTargetPortId
    ) {
      return;
    }
    const srcNode = nodesRef.current.find((n) => n.id === existing.sourceNodeId);
    const tgtNode = nodesRef.current.find((n) => n.id === existing.targetNodeId);
    const srcPort = srcNode?.outputs.find((p) => p.id === nextSourcePortId);
    const tgtPort = tgtNode?.inputs.find((p) => p.id === nextTargetPortId);
    if (!srcPort || !tgtPort) {
      appendLog(
        'system',
        `[Wire] Rewire rejected: port not found (${existing.sourceNodeId}.${nextSourcePortId} -> ${existing.targetNodeId}.${nextTargetPortId}).`,
        'error'
      );
      return;
    }
    if (!isPortTypeCompatible(srcPort.dataType, tgtPort.dataType)) {
      appendLog(
        'system',
        `[Wire] Rewire rejected: incompatible port types (${srcPort.dataType} -> ${tgtPort.dataType}).`,
        'error'
      );
      return;
    }
    const duplicate = edgesRef.current.some(
      (e) =>
        e.id !== edgeId &&
        e.sourceNodeId === existing.sourceNodeId &&
        e.sourcePortId === nextSourcePortId &&
        e.targetNodeId === existing.targetNodeId &&
        e.targetPortId === nextTargetPortId
    );
    if (duplicate) {
      appendLog(
        'system',
        `[Wire] Rewire rejected: duplicate connection ${srcNode?.title ?? existing.sourceNodeId}.${srcPort.label} -> ${tgtNode?.title ?? existing.targetNodeId}.${tgtPort.label} already exists.`,
        'info'
      );
      return;
    }
    pushHistorySnapshot(`Rewire ${srcNode?.title ?? existing.sourceNodeId}.${srcPort.label} -> ${tgtNode?.title ?? existing.targetNodeId}.${tgtPort.label}`);
    setEdges((prev) =>
      prev.map((e) =>
        e.id === edgeId
          ? { ...e, sourcePortId: nextSourcePortId, targetPortId: nextTargetPortId }
          : e
      )
    );
    setCustomCode(null);
    appendLog(
      'system',
      `[Wire] Rewired ${srcNode?.title ?? existing.sourceNodeId}.${srcPort.label} -> ${tgtNode?.title ?? existing.targetNodeId}.${tgtPort.label}.`,
      'info'
    );
  };

  // === Real STM32H743 Binary .tflite + labels.txt Flash Deployment ===
  const handleDeployTfliteToHardware = useCallback(
    async (
      artifact: CompiledTfliteArtifact,
      onProgress: (pct: number, stage: string) => void
    ): Promise<{ ok: boolean; modelPath: string; labelsPath: string; syncModelPath: string; syncLabelsPath: string; hasSd: boolean; error?: string }> => {
      if (connectionMode !== 'openmv-vcp' && connectionMode !== 'micropython-repl') {
        const error = 'Connect WeAct STM32H743 via OpenMV USB VCP or MicroPython REPL before deploying .tflite.';
        appendLog('system', error, 'error');
        return { ok: false, modelPath: '', labelsPath: '', syncModelPath: '', syncLabelsPath: '', hasSd: false, error };
      }
      setIsIoBusy(true);
      setIsDeploying(true);
      controlsRef.current.isDeploying = true;
      try {
        onProgress(2, 'Checking STM32H743 storage (/sd vs internal flash)...');
        const dirProbe = await resolveWritableStorageDirHardware(serialDriverRef.current);
        const hasSd = Boolean(dirProbe.ok && dirProbe.hasSd);
        const targetDir = hasSd ? '/sd' : (dirProbe.ok && dirProbe.dir ? dirProbe.dir.replace(/\/+$/, '') : '');
        const syncDir = hasSd ? '/sd' : '';
        lastDeployedModelDirRef.current = syncDir;
        const prefix = targetDir ? `${targetDir}/` : '';
        const modelPath = `${prefix}${artifact.filename}`;
        const labelsPath = `${prefix}labels.txt`;
        const syncPrefix = syncDir ? `${syncDir}/` : '';
        const syncModelPath = `${syncPrefix}${artifact.filename}`;
        const syncLabelsPath = `${syncPrefix}labels.txt`;

        onProgress(5, `Writing ${modelPath} (${(artifact.bytes.length / 1024).toFixed(1)} KB)...`);
        const resModel = await deployBinaryFileHardware(
          serialDriverRef.current,
          modelPath,
          artifact.bytes,
          (pct) => onProgress(Math.round(pct * 0.85), `Flashing ${modelPath} (${pct}%)...`)
        );
        if (!resModel.ok) {
          const error = resModel.error ?? 'Unknown error';
          appendLog('system', `Failed writing ${modelPath}: ${error}`, 'error');
          return { ok: false, modelPath, labelsPath, syncModelPath, syncLabelsPath, hasSd, error };
        }
        onProgress(90, `Writing ${labelsPath}...`);
        const labelsBytes = new TextEncoder().encode(artifact.labelsText);
        const resLabels = await deployBinaryFileHardware(
          serialDriverRef.current,
          labelsPath,
          labelsBytes,
          (pct) => onProgress(90 + Math.round(pct * 0.1), `Finalizing ${labelsPath}...`)
        );
        if (!resLabels.ok) {
          const error = resLabels.error ?? 'Unknown error';
          appendLog('system', `Model written, but ${labelsPath} failed: ${error}`, 'error');
          return { ok: false, modelPath, labelsPath, syncModelPath, syncLabelsPath, hasSd, error };
        }
        onProgress(100, `Deployed ${syncModelPath} + ${syncLabelsPath}`);
        appendLog(
          'system',
          `Deployed ${modelPath} (${resModel.bytesWritten} B) and ${labelsPath} (${resLabels.bytesWritten} B) to WeAct STM32H743 ${hasSd ? 'MicroSD (/sd/)' : 'internal Flash Root'}. Node path: ${syncModelPath} / ${syncLabelsPath}.`,
          'success'
        );
        return { ok: true, modelPath, labelsPath, syncModelPath, syncLabelsPath, hasSd };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        appendLog('system', `TFLite hardware deploy failed: ${error}`, 'error');
        return { ok: false, modelPath: '', labelsPath: '', syncModelPath: '', syncLabelsPath: '', hasSd: false, error };
      } finally {
        controlsRef.current.isDeploying = false;
        setIsDeploying(false);
        setIsIoBusy(false);
      }
    },
    [connectionMode, appendLog]
  );

  // === Sync Compiled TFLite Artifact Directly Into Visual Flow Graph & 1:1 MicroPython ===
  const handleSyncModelToFlowGraph = useCallback(
    (artifact: CompiledTfliteArtifact, labels: string[]) => {
      const targetNodeType =
        artifact.task === 'classification'
          ? 'classification'
          : artifact.task === 'object_detection'
            ? 'object_detection'
            : artifact.task === 'semantic_segmentation'
              ? 'semantic_segmentation'
              : 'pose_estimation';
      const tpl = NODE_LIBRARY_CATALOG.find((t) => t.type === targetNodeType);
      const baseDir = lastDeployedModelDirRef.current.replace(/\/+$/, '');
      const prefix = baseDir ? `${baseDir}/` : '';
      const modelPath = `${prefix}${artifact.filename}`;
      const labelsPath = `${prefix}labels.txt`;

      const syncedParams: Record<string, string | number | boolean> = {
        ...(tpl?.defaultParams ?? {}),
        model: modelPath,
        loadToFb: true,
      };
      if (artifact.task === 'classification') {
        syncedParams.labels = labelsPath;
      } else if (artifact.task === 'object_detection') {
        syncedParams.labels = ['background', ...labels].join(',');
      } else if (artifact.task === 'semantic_segmentation') {
        syncedParams.classIndex = 1;
        syncedParams.threshold = 128;
        syncedParams.labels = ['background', ...labels].join(',');
      } else if (artifact.task === 'pose_estimation') {
        syncedParams.outputFormat = 'heatmap';
        syncedParams.skeletonPreset = artifact.skeletonPreset ?? 'upper_body_7';
        syncedParams.drawSkeleton = true;
      }

      // Check if an AI inference node already exists so we can update it in-place and preserve all graph links
      const existingAiNode = nodes.find(
        (n) =>
          n.type === targetNodeType ||
          n.type === 'tflite_inference' ||
          n.type === 'classification' ||
          n.type === 'object_detection' ||
          n.type === 'semantic_segmentation' ||
          n.type === 'pose_estimation'
      );

      if (existingAiNode && tpl) {
        pushHistorySnapshot(`Sync ML model (${artifact.filename})`);
        setNodes((prev) =>
          prev.map((n) => {
            if (n.id === existingAiNode.id) {
              return {
                ...n,
                type: tpl.type,
                title: tpl.title,
                subtitle: `${tpl.subtitle} (${artifact.inputSize}px ${artifact.profile.quantization === 'int8_cmsis_nn' ? 'INT8' : 'FP'})`,
                inputs: tpl.inputs,
                outputs: tpl.outputs,
                params: syncedParams,
              };
            }
            if (n.type === 'camera_input') {
              return {
                ...n,
                params: {
                  ...n.params,
                  pixformat: artifact.colorMode === 'GRAYSCALE' ? 'GRAYSCALE' : 'RGB565',
                },
              };
            }
            return n;
          })
        );
        // Remap outgoing edge sourcePortId if port IDs differ (e.g., detections -> keypoints/mask/label)
        setEdges((prev) =>
          prev.map((e) => {
            if (e.sourceNodeId !== existingAiNode.id) return e;
            const validPort = tpl.outputs.some((p) => p.id === e.sourcePortId);
            if (validPort) return e;
            const fallbackOut =
              e.targetPortId === 'image'
                ? tpl.outputs.find((p) => p.dataType === 'image') ?? tpl.outputs[0]
                : tpl.outputs[0];
            return fallbackOut ? { ...e, sourcePortId: fallbackOut.id } : e;
          })
        );
        setSelectedNodeId(existingAiNode.id);
      } else if (tpl) {
        const newId = `node_${targetNodeType}_${Date.now().toString().slice(-4)}`;
        const sourceImageNode =
          nodes.find((n) => n.type === 'image_preprocessor') ??
          nodes.find((n) => n.type === 'camera_input');
        const newNode: FlowNode = {
          id: newId,
          type: tpl.type,
          title: tpl.title,
          subtitle: `${tpl.subtitle} (${artifact.inputSize}px ${artifact.profile.quantization === 'int8_cmsis_nn' ? 'INT8' : 'FP'})`,
          category: tpl.category,
          theme: tpl.theme,
          x: 256,
          y: 260,
          width: tpl.width,
          inputs: tpl.inputs,
          outputs: tpl.outputs,
          params: syncedParams,
          hasPreview: tpl.hasPreview,
          previewEnabled: Boolean(tpl.hasPreview),
          previewStage: tpl.previewStage,
          boundPins: tpl.boundPins,
          peripheralResource: tpl.peripheralResource,
        };
        pushHistorySnapshot(`Add ML model (${artifact.filename})`);
        setNodes((prev) => [
          ...prev.map((n) =>
            n.type === 'camera_input'
              ? {
                  ...n,
                  params: {
                    ...n.params,
                    pixformat: artifact.colorMode === 'GRAYSCALE' ? 'GRAYSCALE' : 'RGB565',
                  },
                }
              : n
          ),
          newNode,
        ]);
        if (sourceImageNode) {
          const srcOutPort = sourceImageNode.outputs.find((p) => p.dataType === 'image') ?? sourceImageNode.outputs[0];
          const tgtInPort = tpl.inputs[0];
          if (srcOutPort && tgtInPort) {
            setEdges((prev) => [
              ...prev,
              {
                id: `e_sync_${Date.now()}`,
                sourceNodeId: sourceImageNode.id,
                sourcePortId: srcOutPort.id,
                targetNodeId: newId,
                targetPortId: tgtInPort.id,
              },
            ]);
          }
        }
        setSelectedNodeId(newId);
      }

      setCustomCode(null);
      setViewMode('split');
      appendLog(
        'system',
        `Synced ${modelPath} (${artifact.task}, ${artifact.inputSize}x${artifact.inputSize} ${artifact.colorMode}, ${labels.length} labels) to Flow Graph & 1:1 MicroPython compiler.`,
        'info'
      );
    },
    [nodes, appendLog, pushHistorySnapshot]
  );

  // === Live Studio Context & Real Action Executor for AI Pipeline Assistant ===
  const studioContext = useMemo(
    () =>
      buildStudioLiveContext({
        viewMode,
        connectionMode,
        deviceInfo,
        baudRate,
        frameStats,
        isGraphValid: isWorkspaceValid,
        nodes,
        edges,
        problems: allProblems,
        generatedCode: activeCode,
        pins,
        pinLiveValues,
        logs,
        latestReplLine,
        undoStack: {
          canUndo: undoStack.length > 0,
          canRedo: redoStack.length > 0,
          undoCount: undoStack.length,
          redoCount: redoStack.length,
          lastUndoLabel: undoStack[undoStack.length - 1]?.label,
          lastRedoLabel: redoStack[redoStack.length - 1]?.label,
        },
      }),
    [
      viewMode,
      connectionMode,
      deviceInfo,
      baudRate,
      frameStats,
      isWorkspaceValid,
      allProblems,
      nodes,
      edges,
      activeCode,
      pins,
      pinLiveValues,
      logs,
      latestReplLine,
      undoStack,
      redoStack,
    ]
  );

  const handleLoadPreset = useCallback(
    (preset: ProjectPreset) => {
      pushHistorySnapshot(`Load Preset #${String(preset.number).padStart(2, '0')} ${preset.name}`);
      const { nodes: nextNodes, edges: nextEdges } = materializeProjectPreset(preset);
      setNodes(nextNodes);
      setEdges(nextEdges);
      setPins(applyPresetPinOverrides(INITIAL_STM32H743_PINS, preset));
      setActivePresetId(preset.id);
      setSelectedNodeId(null);
      setCustomCode(null);
      setFitRequestVersion((v) => v + 1);
      if (viewMode === 'train') setViewMode('graph');
      appendLog(
        'system',
        `Loaded Preset #${String(preset.number).padStart(2, '0')} "${preset.name}" (${nextNodes.length} nodes, ${nextEdges.length} links).`,
        'info'
      );
    },
    [viewMode, appendLog, pushHistorySnapshot]
  );

  const handleToggleAiPanel = useCallback(() => {
    setShowAiPanel((prev) => {
      const next = !prev;
      if (next && window.innerWidth < 1520) {
        setShowRightPanel(false);
      }
      return next;
    });
  }, []);

  const handleExecuteAiAction = useCallback(
    async (action: AiStudioAction): Promise<{ ok: boolean; message: string }> => {
      const driver = serialDriverRef.current;
      const isHwReady =
        (connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl') &&
        driver.isConnected();

      switch (action.type) {
        case 'replace_flow_graph': {
          const built = materializeAiFlowGraph(action.nodes, action.edges, nodes, edges, 'replace');
          if (built.nodes.length === 0) {
            return { ok: false, message: 'Tidak ada blok OpenMV valid yang dihasilkan.' };
          }
          pushHistorySnapshot(`AI: ${action.title}`);
          setNodes(built.nodes);
          setEdges(built.edges);
          setCustomCode(null);
          setFitRequestVersion((v) => v + 1);
          if (viewMode === 'train') setViewMode('graph');
          const check = compileFlowGraphToMicroPython(built.nodes, built.edges, pins, softwareModules);
          const warnSummary = built.skippedWarnings.length > 0 ? ` (${built.skippedWarnings.join('; ')})` : '';
          const msg = `Applied ${built.nodes.length} nodes & ${built.edges.length} links · Graph ${
            check.isValid ? 'Valid' : `${check.problems.length} issue(s)`
          }${warnSummary}`;
          appendLog('system', `[AI Assistant] ${msg}`, 'info');
          return { ok: true, message: msg };
        }

        case 'add_nodes_and_edges': {
          const built = materializeAiFlowGraph(action.nodes, action.edges, nodes, edges, 'append');
          if (built.addedNodeCount === 0 && built.addedEdgeCount === 0) {
            const warnSummary = built.skippedWarnings.length > 0 ? ` (${built.skippedWarnings.join('; ')})` : '';
            return { ok: false, message: `Tidak ada node/link valid yang ditambahkan${warnSummary}.` };
          }
          pushHistorySnapshot(`AI: ${action.title}`);
          setNodes(built.nodes);
          setEdges(built.edges);
          setCustomCode(null);
          setFitRequestVersion((v) => v + 1);
          if (viewMode === 'train') setViewMode('graph');
          const warnSummary = built.skippedWarnings.length > 0 ? ` (${built.skippedWarnings.join('; ')})` : '';
          const msg = `Added ${built.addedNodeCount} node(s) & ${built.addedEdgeCount} link(s) to canvas.${warnSummary}`;
          appendLog('system', `[AI Assistant] ${msg}`, 'info');
          return { ok: true, message: msg };
        }

        case 'update_node_params': {
          const target = nodes.find((n) => n.id === action.nodeId);
          if (!target) {
            return { ok: false, message: `Node ID "${action.nodeId}" tidak ditemukan pada canvas saat ini.` };
          }
          pushHistorySnapshot(`AI: Update ${target.title}`);
          setNodes((prev) =>
            prev.map((n) => {
              if (n.id !== action.nodeId) return n;
              let nextParams = { ...n.params };
              let nextBoundPins = n.boundPins;
              for (const [k, v] of Object.entries(action.params)) {
                const synced = resolveSyncedNodeUpdates(n.type, k, v);
                nextParams = {
                  ...nextParams,
                  ...(synced.extraParams ?? {}),
                  [k]: v,
                };
                if (synced.boundPins) nextBoundPins = synced.boundPins;
              }
              return { ...n, params: nextParams, boundPins: nextBoundPins };
            })
          );
          setCustomCode(null);
          setSelectedNodeId(action.nodeId);
          const msg = `Updated ${target.title} (${action.nodeId}): ${Object.entries(action.params)
            .map(([k, v]) => `${k}=${String(v)}`)
            .join(', ')}`;
          appendLog('system', `[AI Assistant] ${msg}`, 'info');
          return { ok: true, message: msg };
        }

        case 'remove_nodes': {
          const idSet = new Set(action.nodeIds);
          const existingCount = nodes.filter((n) => idSet.has(n.id)).length;
          if (existingCount === 0) {
            return { ok: false, message: `Node ID (${action.nodeIds.join(', ')}) tidak ditemukan.` };
          }
          pushHistorySnapshot(`AI: Remove ${existingCount} node(s)`);
          setNodes((prev) => prev.filter((n) => !idSet.has(n.id)));
          setEdges((prev) =>
            prev.filter((e) => !idSet.has(e.sourceNodeId) && !idSet.has(e.targetNodeId))
          );
          setCustomCode(null);
          const msg = `Removed ${existingCount} node(s) & connected wires.`;
          appendLog('system', `[AI Assistant] ${msg}`, 'info');
          return { ok: true, message: msg };
        }

        case 'update_pin_config': {
          const exists = pins.some((p) => p.id === action.pinId);
          if (!exists) {
            return { ok: false, message: `Pin STM32H743 "${action.pinId}" tidak valid.` };
          }
          handleUpdatePin(action.pinId, action.activeFunction, action.category);
          return { ok: true, message: `Configured pin ${action.pinId} -> ${action.activeFunction}` };
        }

        case 'undo': {
          const res = handleUndo(action.steps ?? 1);
          return { ok: res.ok, message: res.message };
        }

        case 'redo': {
          const res = handleRedo(action.steps ?? 1);
          return { ok: res.ok, message: res.message };
        }

        case 'read_serial_snapshot': {
          const limit = action.maxLines ?? 30;
          const serialEntries = logs.filter((l) => l.channel === 'serial' || l.direction === 'error').slice(-limit);
          if (serialEntries.length === 0) {
            return {
              ok: true,
              message: `Serial buffer kosong. Status terakhir: ${latestReplLine}`,
            };
          }
          const formatted = serialEntries
            .map((l) => `[${l.timestamp}] ${l.direction ? l.direction.toUpperCase() + ': ' : ''}${l.text}`)
            .join('\n');
          return { ok: true, message: formatted };
        }

        case 'send_serial': {
          if (!isHwReady) {
            return {
              ok: false,
              message: 'Board STM32H743 belum terhubung. Klik Connect -> OpenMV USB VCP atau MicroPython REPL.',
            };
          }
          const ending = action.lineEnding ?? '\r\n';
          appendLog('serial', action.command, 'tx');
          let rxReply = '';
          if (connectionMode === 'openmv-vcp') {
            const prevDeploying = controlsRef.current.isDeploying;
            controlsRef.current.isDeploying = true;
            try {
              const { output, scriptRunning, stoppedBeforeExec, timedOut } =
                await driver.execReplCommand(action.command, ending, 2500);
              setDeviceInfo((d) => ({ ...d, scriptRunning }));
              if (!stoppedBeforeExec) {
                return {
                  ok: false,
                  message: 'Could not stop running script before executing REPL command.',
                };
              }
              if (output) {
                rxReply = output.trim();
                appendLog(
                  'serial',
                  output,
                  output.includes('Traceback') || output.includes('Error:') ? 'error' : 'rx'
                );
              } else if (timedOut) {
                appendLog('serial', '[REPL] Timed out waiting for output (2.5s).', 'error');
              }
            } finally {
              controlsRef.current.isDeploying = prevDeploying;
            }
          } else {
            await driver.sendReplText(action.command + ending);
          }
          return {
            ok: true,
            message: rxReply ? `TX: ${action.command}\nRX: ${rxReply}` : `TX sent: ${action.command}`,
          };
        }

        case 'flash_deploy_main_py': {
          if (codeValidation.hasUnmappedErrors) {
            return {
              ok: false,
              message: `Deploy diblokir: custom code tidak disupport karena tidak ada implementasi block-nya (baris ${codeValidation.errorLineNumbers.join(', ')}). Klik "Resync 1:1" di Code Editor.`,
            };
          }
          if (!isHwReady) {
            return {
              ok: false,
              message: 'Hubungkan WeAct STM32H743 via OpenMV USB VCP atau MicroPython REPL sebelum flash main.py.',
            };
          }
          setIsDeploying(true);
          controlsRef.current.isDeploying = true;
          try {
            const res = await driver.deployMainPy(activeCode, {
              rebootAfterDeploy: action.rebootAfterDeploy,
              runImmediately: !action.rebootAfterDeploy && connectionMode === 'openmv-vcp',
              enableFb: controlsRef.current.fbEnabled,
            });
            setDeviceInfo((d) => ({ ...d, scriptRunning: res.scriptRunning }));
            const crcHex = `0x${res.crc32.toString(16).toUpperCase().padStart(8, '0')}`;
            const msg = `Verified flash: ${res.filePath} (${res.bytesWritten} B, CRC32=${crcHex}) via ${res.method}${
              res.resetTriggered
                ? ' + software reset (standalone boot).'
                : res.scriptRunning
                  ? ' & running live.'
                  : ' (script exited — cek Serial Monitor).'
            }`;
            appendLog('system', `[AI Assistant] ${msg}`, res.resetTriggered || res.scriptRunning ? 'success' : 'error');
            if (res.startupOutput) {
              appendLog(
                'serial',
                res.startupOutput,
                res.startupOutput.includes('Traceback') ? 'error' : 'rx'
              );
            }
            return { ok: true, message: res.startupOutput ? `${msg}\n${res.startupOutput}` : msg };
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            appendLog('system', `Deploy main.py failed: ${errMsg}`, 'error');
            return { ok: false, message: errMsg };
          } finally {
            controlsRef.current.isDeploying = false;
            setIsDeploying(false);
          }
        }

        case 'run_script': {
          if (codeValidation.hasUnmappedErrors) {
            return {
              ok: false,
              message: `Run diblokir: custom code tidak disupport karena tidak ada implementasi block-nya (baris ${codeValidation.errorLineNumbers.join(', ')}). Klik "Resync 1:1" di Code Editor.`,
            };
          }
          if (!isHwReady) {
            return { ok: false, message: 'Tidak ada board STM32H743 terhubung.' };
          }
          await handleRunScript();
          return { ok: true, message: `Script (${activeCode.length} bytes) dieksekusi di STM32H743.` };
        }

        case 'stop_script': {
          if (!isHwReady) {
            return { ok: false, message: 'Tidak ada board STM32H743 terhubung.' };
          }
          await handleStopScript();
          return { ok: true, message: 'Eksekusi script pada STM32H743 dihentikan.' };
        }

        case 'reset_board': {
          if (!isHwReady) {
            return { ok: false, message: 'Tidak ada board STM32H743 terhubung.' };
          }
          await handleSysResetBoard();
          return { ok: true, message: 'Soft reset dikirim ke WeAct STM32H743.' };
        }

        case 'hardware_peripheral_io': {
          if (!isHwReady) {
            return {
              ok: false,
              message: 'Hubungkan WeAct STM32H743 via USB VCP / REPL untuk membaca atau menulis peripheral.',
            };
          }
          setIsIoBusy(true);
          const prevDeploying = controlsRef.current.isDeploying;
          controlsRef.current.isDeploying = true;
          try {
            await new Promise((r) => setTimeout(r, 35));
            switch (action.operation) {
              case 'read_gpio': {
                const pin = action.pin || 'PC13';
                const res = await readGpioPinHardware(driver, pin);
                if (!res.ok) return { ok: false, message: res.error || 'GPIO read failed' };
                const valStr = res.value === 1 ? 'HIGH (1)' : 'LOW (0)';
                setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
                appendLog('serial', `[HW READ] Pin ${res.pin} = ${valStr}`, 'rx');
                return { ok: true, message: `Pin ${res.pin} = ${valStr}` };
              }
              case 'write_gpio': {
                const pin = action.pin || 'PE3';
                const val: 0 | 1 = action.value === 0 ? 0 : 1;
                const res = await writeGpioPinHardware(driver, pin, val);
                if (!res.ok) return { ok: false, message: res.error || 'GPIO write failed' };
                const valStr = res.value === 1 ? 'HIGH (1)' : 'LOW (0)';
                setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
                appendLog('serial', `[HW WRITE] Pin ${res.pin} -> ${valStr}`, 'tx');
                return { ok: true, message: `Pin ${res.pin} set to ${valStr}` };
              }
              case 'read_adc': {
                const pin = action.pin || 'PA0';
                const res = await readAdcPinHardware(driver, pin);
                if (!res.ok) return { ok: false, message: res.error || 'ADC read failed' };
                const valStr = `${res.millivolts} mV (raw=${res.raw})`;
                setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
                appendLog('serial', `[HW ADC] ${res.pin} = ${valStr}`, 'rx');
                return { ok: true, message: `ADC ${res.pin} = ${valStr}` };
              }
              case 'write_pwm': {
                const pin = action.pin || 'PB13';
                const timer = action.timer ?? 1;
                const ch = action.channel ?? 1;
                const freq = action.freqHz ?? 2400;
                const duty = action.dutyPct ?? 50;
                const res = await writePwmPinHardware(driver, pin, timer, ch, freq, duty);
                if (!res.ok) return { ok: false, message: res.error || 'PWM write failed' };
                const valStr = `PWM ${res.freqHz}Hz ${res.dutyPct}%`;
                setPinLiveValues((prev) => ({ ...prev, [res.pin]: valStr }));
                appendLog('serial', `[HW PWM] ${res.pin} TIM${timer}CH${ch} -> ${res.freqHz}Hz @ ${res.dutyPct}%`, 'tx');
                return { ok: true, message: `${res.pin} TIM${timer}CH${ch} -> ${res.freqHz} Hz @ ${res.dutyPct}%` };
              }
              case 'scan_i2c': {
                const bus = action.bus ?? 1;
                const res = await scanI2cBusHardware(driver, bus);
                if (!res.ok) return { ok: false, message: res.error || 'I2C scan failed' };
                const summary = res.addresses.length > 0 ? res.addresses.join(', ') : 'No I2C devices found';
                appendLog('serial', `[HW I2C${res.bus} SCAN] ${summary}`, 'rx');
                return { ok: true, message: `I2C${res.bus} addresses: ${summary}` };
              }
              case 'list_sd': {
                const mount = action.path || '/sd';
                const res = await listSdCardHardware(driver, mount);
                if (!res.ok) return { ok: false, message: res.error || 'MicroSD list failed' };
                const list = res.files.length > 0 ? res.files.join(', ') : '(empty)';
                appendLog('serial', `[HW SD ${res.path}] Files: ${list}`, 'rx');
                return { ok: true, message: `${res.path}: ${list}` };
              }
            }
          } finally {
            controlsRef.current.isDeploying = prevDeploying;
            setIsIoBusy(false);
          }
        }
      }
    },
    [
      connectionMode,
      nodes,
      edges,
      pins,
      softwareModules,
      viewMode,
      logs,
      latestReplLine,
      activeCode,
      codeValidation,
      appendLog,
      pushHistorySnapshot,
      handleUndo,
      handleRedo,
    ]
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#FBF9F1] text-[#1F2328]">
      {/* Exact Golden-Yellow OpenMV Studio Top Header */}
      <StudioHeader
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        scriptName="main.py"
        onSaveProject={handleSaveProject}
        onDeployMainPy={handleDeployMainPy}
        isDeploying={isDeploying}
        hasCodeErrors={codeValidation.hasUnmappedErrors}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onExportPython={handleExportPython}
        onResetWorkspace={() => {
          pushHistorySnapshot('Reset workspace');
          setNodes(INITIAL_FLOW_NODES);
          setEdges(INITIAL_FLOW_EDGES);
          setPins(INITIAL_STM32H743_PINS);
          setCustomCode(null);
          appendLog('system', 'Workspace reset to default STM32H743 OpenMV topology.', 'info');
        }}
        onRunScript={handleRunScript}
        onStopScript={handleStopScript}
        onSysResetBoard={handleSysResetBoard}
        isScriptRunning={deviceInfo.scriptRunning}
        connectionMode={connectionMode}
        deviceInfo={deviceInfo}
        onConnectOpenMV={handleConnectOpenMV}
        onConnectRepl={handleConnectRepl}
        onConnectUvc={() => handleConnectUvcCamera()}
        onDisconnect={handleDisconnect}
        showRightPanel={showRightPanel}
        onShowRightPanel={() => setShowRightPanel(true)}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        showAiPanel={showAiPanel}
        onToggleAiPanel={handleToggleAiPanel}
        onOpenPresets={() => setShowPresetsModal(true)}
        activeProjectName={activeProjectName}
        projectCount={projects.length}
        isSavingProject={isSavingProject}
        onOpenProjects={() => setShowProjectsModal(true)}
        onOpenVersionHistory={() => void handleOpenVersionHistory()}
        onOpenFirmwareFlash={() => setShowFirmwareModal(true)}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        undoCount={undoStack.length}
        redoCount={redoStack.length}
        lastUndoLabel={undoStack[undoStack.length - 1]?.label}
        lastRedoLabel={redoStack[redoStack.length - 1]?.label}
        onUndo={() => handleUndo(1)}
        onRedo={() => handleRedo(1)}
      />

      {/* Main 3-Column IDE Workspace matching exact mockup geometry */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT PANEL: Device Preview & Pinout Configurator + Digital Twin */}
        <PinoutPanel
          pins={pins}
          onUpdatePin={handleUpdatePin}
          onResetPins={() => {
            pushHistorySnapshot('Reset pinout');
            setPins(INITIAL_STM32H743_PINS);
            setCustomCode(null);
          }}
          highlightedResource={highlightedResource}
          onSelectResource={setHighlightedResource}
          activeResources={activeResources}
          softwareModules={softwareModules}
          onAddSoftwareModule={(mod) => {
            setSoftwareModules((prev) => (prev.includes(mod) ? prev : [...prev, mod]));
            setCustomCode(null);
          }}
          onRemoveSoftwareModule={(mod) => {
            setSoftwareModules((prev) => prev.filter((m) => m !== mod));
            setCustomCode(null);
          }}
          connectionMode={connectionMode}
          deviceInfo={deviceInfo}
          nodes={nodes}
          edges={edges}
          liveFrameCanvas={rawFrameCanvasRef.current}
          frameVersion={frameVersion}
          frameStats={frameStats}
          latestReplLine={latestReplLine}
          boundPinsFromGraph={boundPinsFromGraph}
          boundPinNodes={boundPinNodes}
          pinConflicts={pinConflicts}
          onSelectBoundNode={handleOpenNodeProperties}
          isHardwareConnected={connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl'}
          isIoBusy={isIoBusy}
          pinLiveValues={pinLiveValues}
          onReadGpio={handleReadGpio}
          onWriteGpio={handleWriteGpio}
          onReadAdc={handleReadAdc}
          onWritePwm={handleWritePwm}
          onScanI2c={handleScanI2c}
          onListSd={handleListSd}
          onResetBoard={handleSysResetBoard}
        />

        {/* CENTER WORKSPACE: (Node Library + Flow Canvas / Code / Train ML) stacked above Bottom Console */}
        <main ref={centerMainRef} className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-white">
          <div
            aria-hidden={isBottomDockMaximized}
            className={
              isBottomDockMaximized
                ? 'h-0 min-h-0 flex-none flex overflow-hidden'
                : 'flex-1 min-h-0 flex overflow-hidden'
            }
          >
            {(viewMode === 'graph' || viewMode === 'split') && (
              <NodeLibrary onAddNode={handleAddNode} />
            )}

            {(viewMode === 'graph' || viewMode === 'split') && (
              <FlowCanvas
                nodes={nodes}
                edges={edges}
                problems={allProblems}
                isValid={isWorkspaceValid}
                showNodePreviews={showNodePreviews}
                onToggleNodePreviews={() => setShowNodePreviews((v) => !v)}
                onSaveGraph={handleSaveProject}
                onMoveNode={handleMoveNode}
                onUpdateNodeParam={handleUpdateNodeParam}
                onToggleSinglePreview={handleToggleSinglePreview}
                onDeleteNode={handleDeleteNode}
                onAddEdge={handleAddEdge}
                onDeleteEdge={handleDeleteEdge}
                onDropNewNode={handleAddNode}
                onAddNodeAndConnect={handleAddNodeAndConnect}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                onOpenNodeProperties={handleOpenNodeProperties}
                selectedEdgeId={selectedEdgeId}
                onSelectEdge={setSelectedEdgeId}
                onOpenEdgeProperties={handleOpenEdgeProperties}
                liveFrameCanvas={rawFrameCanvasRef.current}
                frameVersion={frameVersion}
                connectionMode={connectionMode}
                fitRequestVersion={fitRequestVersion}
              />
            )}

            {(viewMode === 'split' || viewMode === 'code') && (
              <CodeEditorPanel
                code={activeCode}
                isCustomCode={customCode !== null}
                onChangeCode={(next) => setCustomCode(next === compilation.code ? null : next)}
                onResetToCompiled={() => setCustomCode(null)}
                onApplyMappedCodeEdits={handleApplyMappedCodeEdits}
                onDeployMainPy={handleDeployMainPy}
                isDeploying={isDeploying}
                connectionMode={connectionMode}
                selectedNodeId={selectedNodeId}
                nodeLineRanges={compilation.nodeLineRanges}
                codeValidation={codeValidation}
              />
            )}

            {/* Keep MlTrainingStudio mounted when hidden so trained TF.js models & captured datasets survive tab switching */}
            <div className={viewMode === 'train' ? 'flex-1 min-w-0 h-full flex' : 'hidden'}>
              <MlTrainingStudio
                connectionMode={connectionMode}
                liveFrameCanvas={rawFrameCanvasRef.current}
                frameVersion={frameVersion}
                onLog={appendLog}
                onDeployTfliteToHardware={handleDeployTfliteToHardware}
                onSyncModelToFlowGraph={handleSyncModelToFlowGraph}
              />
            </div>
          </div>

          {/* BOTTOM CONSOLE: System Log | Serial Monitor | Problems */}
          <ConsolePanel
            logs={logs}
            problems={allProblems}
            baudRate={baudRate}
            onChangeBaudRate={setBaudRate}
            onClearLogs={() => setLogs([])}
            onSendSerialCommand={handleSendSerialCommand}
            onSelectProblemNode={(nodeId) => {
              if (nodeId) setSelectedNodeId(nodeId);
            }}
            isConnected={connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl'}
            connectionMode={connectionMode}
            onSendInterrupt={() => {
              void handleSendSerialCommand('ctrl-c', '');
            }}
            heightPx={bottomDockHeight}
            isCollapsed={isBottomDockCollapsed}
            isMaximized={isBottomDockMaximized}
            onToggleCollapse={handleToggleBottomDockCollapse}
            onToggleMaximize={handleToggleBottomDockMaximize}
            onExpandFromTab={handleExpandBottomDockFromTab}
            onResizeStart={handleBottomDockResizeStart}
            onResizeDelta={handleBottomDockResizeDelta}
          />
        </main>

        {/* RIGHT PANEL: Docked 2-Tab Sidebar (Tab 1: Video Stream | Tab 2: Block Properties) */}
        {showRightPanel && (
          <VideoStreamPanel
            activeTab={rightSidebarTab}
            onChangeTab={setRightSidebarTab}
            selectedNode={selectedNode}
            nodes={nodes}
            selectedEdge={selectedEdge}
            edges={edges}
            pins={pins}
            pinLiveValues={pinLiveValues}
            problems={allProblems}
            onUpdateNodeParam={handleUpdateNodeParam}
            onToggleSinglePreview={handleToggleSinglePreview}
            onInspectNodeCode={(nodeId) => {
              setSelectedNodeId(nodeId);
              setViewMode('split');
            }}
            onDeleteNode={handleDeleteNode}
            onSelectNode={setSelectedNodeId}
            onSelectEdge={setSelectedEdgeId}
            onDeleteEdge={handleDeleteEdge}
            onUpdateEdge={handleUpdateEdge}
            connectionMode={connectionMode}
            fbEnabled={fbEnabled}
            onToggleFbEnabled={handleToggleFbEnabled}
            isStreamPaused={isStreamPaused}
            onTogglePause={() => setIsStreamPaused((p) => !p)}
            isRecording={isRecording}
            recordingSeconds={recordingSeconds}
            onToggleRecording={handleToggleRecording}
            onCaptureSnapshot={handleCaptureSnapshot}
            frameStats={frameStats}
            histogram={histogram}
            thresholdGain={thresholdGain}
            onChangeThresholdGain={handleChangeThresholdGain}
            showColorTracking={showColorTracking}
            onToggleColorTracking={() => setShowColorTracking((v) => !v)}
            showGridOverlay={showGridOverlay}
            onToggleGridOverlay={() => setShowGridOverlay((v) => !v)}
            showFpsOverlay={showFpsOverlay}
            onToggleFpsOverlay={() => setShowFpsOverlay((v) => !v)}
            latestReplLine={latestReplLine}
            mainCanvasRef={mainCanvasRef}
            onConnectOpenMV={handleConnectOpenMV}
            onConnectUvcCamera={handleConnectUvcCamera}
            onDisconnect={handleDisconnect}
            onQuickCameraPreview={handleQuickCameraPreview}
            hasCameraNode={nodes.some((n) => n.type === 'camera_input' || n.type === 'frame_grabber')}
            uvcDevices={uvcDevices}
            onRefreshUvcDevices={handleRefreshUvcDevices}
            onClosePanel={() => setShowRightPanel(false)}
            widthPx={rightPanelWidth}
            onResizeStart={handleRightPanelResizeStart}
            onResizeDelta={handleRightPanelResizeDelta}
            onToggleWideWidth={handleToggleRightPanelWide}
          />
        )}

        {/* DOCKED AI PIPELINE & HARDWARE ASSISTANT PANEL */}
        {showAiPanel && (
          <AiAssistantPanel
            studioContext={studioContext}
            onExecuteAction={handleExecuteAiAction}
            onClose={() => setShowAiPanel(false)}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            undoCount={undoStack.length}
            redoCount={redoStack.length}
            lastUndoLabel={undoStack[undoStack.length - 1]?.label}
            lastRedoLabel={redoStack[redoStack.length - 1]?.label}
            onUndo={() => handleUndo(1)}
            onRedo={() => handleRedo(1)}
            widthPx={aiPanelWidth}
            onResizeStart={handleAiPanelResizeStart}
            onResizeDelta={handleAiPanelResizeDelta}
            onToggleWideWidth={handleToggleAiPanelWide}
          />
        )}
      </div>

      {/* 20 OPENMV PROJECT PRESETS GALLERY MODAL */}
      <PresetGalleryModal
        isOpen={showPresetsModal}
        activePresetId={activePresetId}
        onSelectPreset={handleLoadPreset}
        onClose={() => setShowPresetsModal(false)}
      />

      {/* SERVER-SIDE SQLITE PROJECT LIST MODAL */}
      <ProjectListModal
        isOpen={showProjectsModal}
        projects={projects}
        activeProjectId={activeProjectId}
        isBusy={isProjectBusy}
        onClose={() => setShowProjectsModal(false)}
        onOpenProject={handleOpenProject}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
        onOpenVersions={(id) => void handleOpenVersionHistory(id)}
      />

      {/* SERVER-SIDE SQLITE PROJECT VERSION HISTORY MODAL */}
      <VersionHistoryModal
        isOpen={showVersionModal}
        projectName={versionTargetProject?.name ?? activeProjectName}
        isActiveProject={Boolean(
          versionTargetProject && versionTargetProject.id === activeProjectId
        )}
        versions={projectVersions}
        isLoading={isLoadingVersions}
        isBusy={isVersionBusy}
        error={versionError}
        onClose={handleCloseVersionHistory}
        onSaveVersion={handleSaveVersion}
        onRestoreVersion={handleRestoreVersion}
        onDeleteVersion={handleDeleteVersion}
      />

      {/* WEACT STM32H743 OPENMV v4.4.1 FIRMWARE FLASHER MODAL (WebUSB DFU) */}
      <FirmwareFlashModal
        isOpen={showFirmwareModal}
        connectionMode={connectionMode}
        onClose={() => setShowFirmwareModal(false)}
        onEnterBootloaderFromSerial={handleEnterBootloaderFromSerial}
        onLog={appendLog}
      />
    </div>
  );
}
