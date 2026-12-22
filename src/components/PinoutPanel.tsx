import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X, Check, RotateCcw, FlipHorizontal2, Monitor, SlidersHorizontal } from 'lucide-react';
import {
  ConnectionMode,
  DeviceInfo,
  FlowEdge,
  FlowNode,
  LiveFrameStats,
  PinCategory,
  Stm32PinConfig,
} from '../types/studio';
import { HARDWARE_RESOURCES } from '../data/stm32h743Pinout';
import { renderSt7735DigitalTwin, St7735TwinStatus } from '../hardware/st7735TwinRenderer';

interface PinoutPanelProps {
  pins: Stm32PinConfig[];
  onUpdatePin: (
    pinId: string,
    activeFunction: string,
    category: PinCategory,
    peripheralGroup?: Stm32PinConfig['peripheralGroup']
  ) => void;
  onResetPins: () => void;
  highlightedResource: string | null;
  onSelectResource: (res: string | null) => void;
  activeResources: Set<string>;
  softwareModules: string[];
  onAddSoftwareModule: (mod: string) => void;
  onRemoveSoftwareModule: (mod: string) => void;
  connectionMode: ConnectionMode;
  deviceInfo: DeviceInfo;
  nodes: FlowNode[];
  edges: FlowEdge[];
  liveFrameCanvas: HTMLCanvasElement | null;
  frameVersion: number;
  frameStats: LiveFrameStats;
  latestReplLine: string;
  boundPinsFromGraph: Set<string>;
  boundPinNodes?: Record<string, { id: string; title: string; type: string }[]>;
  pinConflicts?: Record<string, string>;
  onSelectBoundNode?: (nodeId: string) => void;
  isHardwareConnected: boolean;
  isIoBusy: boolean;
  pinLiveValues: Record<string, string>;
  onReadGpio: (pinName: string) => void;
  onWriteGpio: (pinName: string, value: 0 | 1) => void;
  onReadAdc: (pinName: string) => void;
  onWritePwm: (pinName: string, timerNum: number, channelNum: number, freqHz: number, dutyPct: number) => void;
  onScanI2c: (bus: number) => void;
  onListSd: (mountPoint?: string) => void;
  onResetBoard: () => void;
}

const CALLOUT_STYLES: Record<PinCategory, { bg: string; border: string; text: string }> = {
  gpio: { bg: '#D6F5DC', border: '#95D6A4', text: '#164526' },
  comm: { bg: '#D9ECFF', border: '#8FBCE8', text: '#173A61' },
  analog: { bg: '#FDF2C6', border: '#E4CA6F', text: '#6D4B09' },
  system: { bg: '#E7E2FA', border: '#BEB2E8', text: '#352269' },
  power: { bg: '#DE695F', border: '#C75248', text: '#FFFFFF' },
  ground: { bg: '#545860', border: '#3E4148', text: '#FFFFFF' },
  unassigned: { bg: '#F3F4F6', border: '#D1D5DB', text: '#6B7280' },
};

const PAD_RING_COLOR: Record<PinCategory, string> = {
  gpio: '#22C55E',
  comm: '#3B82F6',
  analog: '#EAB308',
  system: '#8B5CF6',
  power: '#EF4444',
  ground: '#6B7280',
  unassigned: '#C8A23E',
};

type SignalKey =
  | 'power'
  | 'ground'
  | 'dcmi'
  | 'lcd'
  | 'i2c'
  | 'spi'
  | 'qspi'
  | 'uart'
  | 'can'
  | 'usb'
  | 'sd'
  | 'timer'
  | 'analog'
  | 'system'
  | 'gpio'
  | 'free';

interface SignalStyle {
  key: SignalKey;
  label: string;
  bg: string;
  border: string;
  text: string;
  fnText: string;
  dot: string;
}

const SIGNAL_STYLES: Record<SignalKey, SignalStyle> = {
  power: {
    key: 'power',
    label: 'Power',
    bg: '#FEE2E2',
    border: '#FCA5A5',
    text: '#991B1B',
    fnText: '#B91C1C',
    dot: '#DC2626',
  },
  ground: {
    key: 'ground',
    label: 'GND',
    bg: '#374151',
    border: '#1F2937',
    text: '#FFFFFF',
    fnText: '#D1D5DB',
    dot: '#9CA3AF',
  },
  dcmi: {
    key: 'dcmi',
    label: 'Camera / DCMI',
    bg: '#ECFEFF',
    border: '#A5F3FC',
    text: '#155E75',
    fnText: '#0E7490',
    dot: '#06B6D4',
  },
  lcd: {
    key: 'lcd',
    label: 'LCD / TFT',
    bg: '#E0F2FE',
    border: '#7DD3FC',
    text: '#0C4A6E',
    fnText: '#0369A1',
    dot: '#0284C7',
  },
  i2c: {
    key: 'i2c',
    label: 'I2C',
    bg: '#ECFDF5',
    border: '#6EE7B7',
    text: '#065F46',
    fnText: '#047857',
    dot: '#10B981',
  },
  spi: {
    key: 'spi',
    label: 'SPI',
    bg: '#EFF6FF',
    border: '#93C5FD',
    text: '#1E40AF',
    fnText: '#1D4ED8',
    dot: '#3B82F6',
  },
  qspi: {
    key: 'qspi',
    label: 'QSPI / Flash',
    bg: '#EEF2FF',
    border: '#A5B4FC',
    text: '#3730A3',
    fnText: '#4338CA',
    dot: '#6366F1',
  },
  uart: {
    key: 'uart',
    label: 'USART / UART',
    bg: '#F5F3FF',
    border: '#C4B5FD',
    text: '#5B21B6',
    fnText: '#6D28D9',
    dot: '#8B5CF6',
  },
  can: {
    key: 'can',
    label: 'FDCAN',
    bg: '#FDF2F8',
    border: '#F9A8D4',
    text: '#9D174D',
    fnText: '#BE185D',
    dot: '#EC4899',
  },
  usb: {
    key: 'usb',
    label: 'USB',
    bg: '#FAE8FF',
    border: '#E879F9',
    text: '#701A75',
    fnText: '#86198F',
    dot: '#D946EF',
  },
  sd: {
    key: 'sd',
    label: 'SDMMC / SD',
    bg: '#FFF7ED',
    border: '#FDBA74',
    text: '#9A3412',
    fnText: '#C2410C',
    dot: '#F97316',
  },
  timer: {
    key: 'timer',
    label: 'TIM / PWM',
    bg: '#FEF9C3',
    border: '#FDE047',
    text: '#713F12',
    fnText: '#854D0E',
    dot: '#CA8A04',
  },
  analog: {
    key: 'analog',
    label: 'ADC / DAC',
    bg: '#F7FEE7',
    border: '#BEF264',
    text: '#365314',
    fnText: '#4D7C0F',
    dot: '#65A30D',
  },
  system: {
    key: 'system',
    label: 'SYS / SWD',
    bg: '#F3E8FF',
    border: '#D8B4FE',
    text: '#581C87',
    fnText: '#7E22CE',
    dot: '#A855F7',
  },
  gpio: {
    key: 'gpio',
    label: 'GPIO / LED / BTN',
    bg: '#DCFCE7',
    border: '#86EFAC',
    text: '#14532D',
    fnText: '#15803D',
    dot: '#22C55E',
  },
  free: {
    key: 'free',
    label: 'Unassigned',
    bg: '#FAF9F6',
    border: '#E7E2D6',
    text: '#374151',
    fnText: '#9CA3AF',
    dot: '#D1D5DB',
  },
};

function getPinSignalStyle(pin?: Stm32PinConfig): SignalStyle {
  if (!pin) return SIGNAL_STYLES.free;
  const fn = (pin.activeFunction || '').toUpperCase();
  const port = (pin.portName || '').toUpperCase();

  if (pin.category === 'ground' || port === 'GND' || fn === 'GND') return SIGNAL_STYLES.ground;
  if (pin.category === 'power' || ['5V', '3V3', 'VBAT', 'VREF+'].includes(port)) return SIGNAL_STYLES.power;
  if (fn === 'UNASSIGNED' || fn === '') return SIGNAL_STYLES.free;
  if (/DCMI|DVP/.test(fn)) return SIGNAL_STYLES.dcmi;
  if (/LCD|TFT/.test(fn)) return SIGNAL_STYLES.lcd;
  if (/I2C/.test(fn)) return SIGNAL_STYLES.i2c;
  if (/QSPI|FLASH/.test(fn)) return SIGNAL_STYLES.qspi;
  if (/SPI/.test(fn)) return SIGNAL_STYLES.spi;
  if (/USART|UART/.test(fn)) return SIGNAL_STYLES.uart;
  if (/FDCAN|CAN/.test(fn)) return SIGNAL_STYLES.can;
  if (/USB/.test(fn)) return SIGNAL_STYLES.usb;
  if (/^SD_/.test(fn) || pin.peripheralGroup === 'SD') return SIGNAL_STYLES.sd;
  if (/TIM\d|PWM/.test(fn)) return SIGNAL_STYLES.timer;
  if (/ADC|DAC/.test(fn) || pin.category === 'analog') return SIGNAL_STYLES.analog;
  if (/NRST|SWO|SWD|TRACE|BOOT/.test(fn) || pin.category === 'system') return SIGNAL_STYLES.system;
  return SIGNAL_STYLES.gpio;
}

const AVAILABLE_SW_MODULES = ['sensor', 'image', 'time', 'pyb', 'machine', 'tf', 'lcd', 'os', 'ujson', 'math', 'ustruct'];

/**
 * Strictly monotonic non-crossing vertical layout solver for side pin callouts.
 * Guarantees:
 * 1) Labels stay strictly sorted by physical pin row index (zero line crossings EVER).
 * 2) Every label sits right beside its own pin pad (`labelY === padY` whenever adjacent spacing allows).
 */
function layoutNonCrossingCallouts(
  items: { pin: Stm32PinConfig; padY: number }[],
  minGap: number,
  minY: number,
  maxY: number
): { pin: Stm32PinConfig; padY: number; labelY: number }[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.pin.index - b.pin.index || a.padY - b.padY);
  const ys = sorted.map((it) => it.padY);

  // Forward pass: enforce minimum vertical separation downward
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + minGap) {
      ys[i] = ys[i - 1] + minGap;
    }
  }

  // Clamp bottom and push upward if needed
  if (ys[ys.length - 1] > maxY) {
    ys[ys.length - 1] = maxY;
    for (let i = ys.length - 2; i >= 0; i--) {
      if (ys[i] > ys[i + 1] - minGap) {
        ys[i] = ys[i + 1] - minGap;
      }
    }
  }

  // Clamp top
  if (ys[0] < minY) {
    ys[0] = minY;
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] < ys[i - 1] + minGap) {
        ys[i] = ys[i - 1] + minGap;
      }
    }
  }

  return sorted.map((it, idx) => ({
    pin: it.pin,
    padY: it.padY,
    labelY: Number(ys[idx].toFixed(1)),
  }));
}

export const PinoutPanel: React.FC<PinoutPanelProps> = ({
  pins,
  onUpdatePin,
  onResetPins,
  highlightedResource,
  onSelectResource,
  activeResources,
  softwareModules,
  onAddSoftwareModule,
  onRemoveSoftwareModule,
  connectionMode,
  deviceInfo: _deviceInfo,
  nodes,
  edges,
  liveFrameCanvas,
  frameVersion,
  frameStats,
  latestReplLine,
  boundPinsFromGraph,
  boundPinNodes = {},
  pinConflicts = {},
  onSelectBoundNode,
  isHardwareConnected,
  isIoBusy,
  pinLiveValues,
  onReadGpio,
  onWriteGpio,
  onReadAdc,
  onWritePwm,
  onScanI2c,
  onListSd,
  onResetBoard,
}) => {
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showSwPicker, setShowSwPicker] = useState(false);
  const [showLcdZoom, setShowLcdZoom] = useState(false);
  const [pwmFreqInput, setPwmFreqInput] = useState<number>(2400);
  const [pwmDutyInput, setPwmDutyInput] = useState<number>(50);
  const pcbLcdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomLcdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [lcdTwinStatus, setLcdTwinStatus] = useState<St7735TwinStatus>({
    hasLcdNode: false,
    backlightOn: true,
    width: 160,
    height: 80,
    rotation: 1,
    streamingCamera: false,
    summaryText: 'ST7735 160x80',
    lcdNodeId: null,
  });

  useEffect(() => {
    const renderInput = {
      nodes,
      edges,
      liveFrameCanvas,
      connectionMode,
      frameStats,
      pinLiveValues,
      latestReplLine,
    };
    if (pcbLcdCanvasRef.current) {
      const status = renderSt7735DigitalTwin(pcbLcdCanvasRef.current, renderInput);
      setLcdTwinStatus(status);
    }
    if (showLcdZoom && zoomLcdCanvasRef.current) {
      renderSt7735DigitalTwin(zoomLcdCanvasRef.current, renderInput);
    }
  }, [
    nodes,
    edges,
    liveFrameCanvas,
    frameVersion,
    connectionMode,
    frameStats,
    pinLiveValues,
    latestReplLine,
    showLcdZoom,
  ]);

  const e3IsHigh = pinLiveValues['PE3']?.startsWith('HIGH') ?? false;

  const selectedPin = useMemo(
    () => pins.find((p) => p.id === selectedPinId) ?? null,
    [pins, selectedPinId]
  );

  /**
   * EXACT Physical Aspect Ratio of WeAct Studio STM32H7XX CoreBoard V1.0:
   * Real PCB dimensions: 41.0 mm (W) x 65.5 mm (H) => ratio 1 : 1.598
   * SVG PCB dimensions:  176 px (W) x 281 px (H)   => ratio 1 : 1.597 (exact!)
   */
  const svgW = 376;
  const svgH = 382;
  const pcbW = 176;
  const pcbH = 281;
  const pcbX = (svgW - pcbW) / 2; // 100
  const pcbY = 44;

  // 21 physical rows per side spanning cleanly between top and bottom corner mounting holes
  const padStartY = pcbY + 29;
  const padSpacing = 11.1; // 20 * 11.1 = 222 -> ends at pcbY + 251 (symmetric 30px from bottom)

  const getPadCoords = (pin: Stm32PinConfig) => {
    const y = padStartY + pin.index * padSpacing;
    if (pin.side === 'left') {
      const x = pin.row === 'outer' ? pcbX + 9.5 : pcbX + 19.5;
      return { x, y };
    } else {
      const x = pin.row === 'inner' ? pcbX + pcbW - 19.5 : pcbX + pcbW - 9.5;
      return { x, y };
    }
  };

  // Deduplicate at most one callout per row per side (prefer active/selected pin) & sort strictly monotonically
  const leftCalloutItems = useMemo(() => {
    const byRow = new Map<number, Stm32PinConfig>();
    for (const p of pins) {
      if (p.side === 'left' && p.calloutVisible) {
        if (!byRow.has(p.index) || p.id === selectedPinId) {
          byRow.set(p.index, p);
        }
      }
    }
    const raw = Array.from(byRow.values()).map((pin) => ({
      pin,
      padY: padStartY + pin.index * padSpacing,
    }));
    return layoutNonCrossingCallouts(raw, 17, pcbY + 24, pcbY + pcbH - 18);
  }, [pins, selectedPinId, padStartY, padSpacing, pcbY, pcbH]);

  const rightCalloutItems = useMemo(() => {
    const byRow = new Map<number, Stm32PinConfig>();
    for (const p of pins) {
      if (p.side === 'right' && p.calloutVisible) {
        if (!byRow.has(p.index) || p.id === selectedPinId) {
          byRow.set(p.index, p);
        }
      }
    }
    const raw = Array.from(byRow.values()).map((pin) => ({
      pin,
      padY: padStartY + pin.index * padSpacing,
    }));
    return layoutNonCrossingCallouts(raw, 17, pcbY + 24, pcbY + pcbH - 18);
  }, [pins, selectedPinId, padStartY, padSpacing, pcbY, pcbH]);

  useEffect(() => {
    if (!showPhotoModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPhotoModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPhotoModal]);

  const isPinHighlighted = (pin: Stm32PinConfig) => {
    if (selectedPinId === pin.id || hoveredPinId === pin.id) return true;
    if (highlightedResource && pin.peripheralGroup === highlightedResource) return true;
    return false;
  };

  return (
    <aside className="w-[352px] shrink-0 h-full bg-[#FBF9F1] border-r border-[#E7E2D6] flex flex-col select-none overflow-hidden">
      <div className="flex-1 overflow-y-auto px-3.5 pt-3.5 pb-3.5 flex flex-col gap-2.5">
        {/* Top Panel Title */}
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#1F2328] tracking-[-0.015em] whitespace-nowrap">
            Device Preview &amp; Pinout Configurator
          </h2>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowPhotoModal(true)}
              title="Inspect Original WeAct STM32H7XX Front & Back PCB Photo"
              className="p-1 rounded hover:bg-[#EFEAE0] text-[#6B7280] hover:text-[#1F2328] transition-colors"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetPins}
              title="Reset Pinout Defaults"
              className="p-1 rounded hover:bg-[#EFEAE0] text-[#6B7280] hover:text-[#1F2328] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Exact 1:1.60 Physical Aspect Ratio WeAct Studio STM32H7XX Digital Twin SVG */}
        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full h-auto block"
            role="img"
            aria-label="WeAct Studio STM32H743VIT6 Original PCB Aspect Ratio Digital Twin"
          >
            <defs>
              <linearGradient id="weactPcbBody" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#1D1C1A" />
                <stop offset="50%" stopColor="#131312" />
                <stop offset="100%" stopColor="#1C1B18" />
              </linearGradient>
              <linearGradient id="enigGoldPad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EED480" />
                <stop offset="55%" stopColor="#D6AE44" />
                <stop offset="100%" stopColor="#B58D2B" />
              </linearGradient>
              <linearGradient id="sdCageMetal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ECEFF3" />
                <stop offset="50%" stopColor="#D1D6DD" />
                <stop offset="100%" stopColor="#B3B9C2" />
              </linearGradient>
              <linearGradient id="usbShellMetal" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#B1B7C0" />
                <stop offset="28%" stopColor="#EAECEF" />
                <stop offset="72%" stopColor="#CFD4DC" />
                <stop offset="100%" stopColor="#9DA4AF" />
              </linearGradient>
            </defs>

            {/* Top-Left Outer / Inner Row Legend Headers (above board, zero overlap with pin callouts) */}
            <text x="8" y="34" className="fill-[#5E5B52] text-[7.6px] font-semibold tracking-[0.03em]">
              OUTER / INNER ROW
            </text>
            <polyline
              points={`84,31.5 ${pcbX + 9.5},31.5 ${pcbX + 9.5},${pcbY + 23}`}
              fill="none"
              stroke="#A39D90"
              strokeWidth="0.65"
            />

            {/* Top-Right SWD + 0.96" ST7735 TFT Callout (above board, zero crossing) */}
            <text x="278" y="16" className="fill-[#1F2328] text-[8.5px] font-semibold">
              0.96&quot; ST7735 TFT
            </text>
            <text x="278" y="26" className="fill-[#5F6672] text-[7.8px] font-mono">
              [SPI4 · PE10–PE14]
            </text>
            <polyline
              points={`274,19 258,19 258,${pcbY + 64} ${pcbX + 146},${pcbY + 64}`}
              fill="none"
              stroke="#8A8477"
              strokeWidth="0.7"
              strokeDasharray="2 1.5"
            />
            <text x="292" y="39" className="fill-[#5E5B52] text-[7.6px] font-semibold tracking-[0.03em]">
              INNER / OUTER
            </text>

            {/* === WEACT STUDIO STM32H7XX MATTE BLACK PCB (Exact 1 : 1.60 Aspect Ratio) === */}
            <rect
              x={pcbX + 2}
              y={pcbY + 3}
              width={pcbW}
              height={pcbH}
              rx="9.5"
              fill="rgba(18, 16, 12, 0.16)"
            />
            <rect
              x={pcbX}
              y={pcbY}
              width={pcbW}
              height={pcbH}
              rx="9.5"
              fill="url(#weactPcbBody)"
              stroke="#383226"
              strokeWidth="1.15"
            />

            {/* 4 Corner ENIG Gold Mounting Holes (Matching IMG_42334e22 exact proportions) */}
            {[
              [pcbX + 11.5, pcbY + 11.5],
              [pcbX + pcbW - 11.5, pcbY + 11.5],
              [pcbX + 11.5, pcbY + pcbH - 11.5],
              [pcbX + pcbW - 11.5, pcbY + pcbH - 11.5],
            ].map(([cx, cy], idx) => (
              <g key={idx}>
                <circle cx={cx} cy={cy} r="7.5" fill="url(#enigGoldPad)" stroke="#8D6D22" strokeWidth="0.7" />
                <circle cx={cx} cy={cy} r="4.2" fill="#FBF9F1" stroke="#6E5419" strokeWidth="0.6" />
              </g>
            ))}

            {/* Top Left: E3 Silkscreen + Interactive Real SMD Blue LED (PE3) + 0603 resistor */}
            <g
              onClick={() => {
                if (isHardwareConnected && !isIoBusy) {
                  onWriteGpio('PE3', e3IsHigh ? 0 : 1);
                } else {
                  setSelectedPinId('PE3');
                }
              }}
              className="cursor-pointer"
            >
              <title>
                {isHardwareConnected
                  ? `Click to toggle onboard PE3 Blue LED (current: ${pinLiveValues['PE3'] ?? 'unknown'})`
                  : 'Onboard PE3 LED — Connect STM32H743 via USB to toggle'}
              </title>
              <text x={pcbX + 25} y={pcbY + 13} className="fill-[#ECE8DC] text-[7.5px] font-mono font-bold">
                E3
              </text>
              <rect
                x={pcbX + 25}
                y={pcbY + 16}
                width="7.5"
                height="4.4"
                rx="0.7"
                fill={e3IsHigh ? '#38BDF8' : '#26303F'}
                stroke="#D6AE44"
                strokeWidth="0.7"
              />
              <rect x={pcbX + 25} y={pcbY + 23.5} width="7" height="3" fill="#2A2825" stroke="#B89232" strokeWidth="0.45" />
            </g>

            {/* Top Center-Left: 3 Side-by-Side Metallic Tactile Buttons (NR, B0, K1) */}
            {[
              { x: pcbX + 36.5, lbl: 'NR', title: 'NRST — Click to Soft Reset STM32H743 over USB' },
              { x: pcbX + 54, lbl: 'B0', title: 'BOOT0 Hardware Switch (DFU Bootloader)' },
              { x: pcbX + 71.5, lbl: 'K1', title: 'K1 User Key (PC13) — Click to Read PC13 Hardware State' },
            ].map((btn) => (
              <g
                key={btn.lbl}
                onClick={() => {
                  if (btn.lbl === 'NR' && isHardwareConnected) {
                    onResetBoard();
                  } else if (btn.lbl === 'K1') {
                    if (isHardwareConnected && !isIoBusy) onReadGpio('PC13');
                    else setSelectedPinId('PC13');
                  }
                }}
                className={btn.lbl === 'B0' ? undefined : 'cursor-pointer'}
              >
                <title>{btn.title}</title>
                <rect x={btn.x + 1.5} y={pcbY + 6.5} width="2.5" height="17" fill="#C9D0D8" />
                <rect x={btn.x + 10.5} y={pcbY + 6.5} width="2.5" height="17" fill="#C9D0D8" />
                <rect
                  x={btn.x}
                  y={pcbY + 8}
                  width="14.5"
                  height="14"
                  rx="1.4"
                  fill="#D2D7DF"
                  stroke="#686E78"
                  strokeWidth="0.65"
                />
                <circle cx={btn.x + 7.25} cy={pcbY + 15} r="4.2" fill="#1F2226" stroke="#3D424A" strokeWidth="0.6" />
                <circle cx={btn.x + 6.3} cy={pcbY + 14.1} r="1.1" fill="#3B4049" />
                <text
                  x={btn.x + 7.25}
                  y={pcbY + 29}
                  textAnchor="middle"
                  className="fill-[#E5E1D5] text-[5.6px] font-mono"
                >
                  {btn.lbl}
                </text>
              </g>
            ))}

            {/* Top-Right: 4-Pin SWD Header Box with vertical silkscreen separators matching IMG_42334e22 */}
            <g>
              <line x1={pcbX + 94} y1={pcbY + 22} x2={pcbX + 146} y2={pcbY + 22} stroke="#E2DDD0" strokeWidth="0.7" />
              <rect
                x={pcbX + 94}
                y={pcbY + 22}
                width="52"
                height="10.5"
                fill="none"
                stroke="#E2DDD0"
                strokeWidth="0.65"
              />
              {['GND', 'CLK', 'DIO', '3.3V', '5V'].map((swd, i) => {
                const cx = pcbX + 100 + i * 10.5;
                return (
                  <g key={swd}>
                    {i > 0 && (
                      <line
                        x1={cx - 5.25}
                        y1={pcbY + 7}
                        x2={cx - 5.25}
                        y2={pcbY + 22}
                        stroke="#D6D1C4"
                        strokeWidth="0.55"
                      />
                    )}
                    <text
                      x={cx}
                      y={pcbY + 15}
                      textAnchor="middle"
                      className="fill-[#E5E1D5] text-[4.5px] font-mono"
                    >
                      {swd}
                    </text>
                    {i < 4 && (
                      <>
                        {i === 0 ? (
                          <rect
                            x={cx - 3.2}
                            y={pcbY + 24.2}
                            width="6.4"
                            height="6.4"
                            fill="url(#enigGoldPad)"
                            stroke="#7F621E"
                            strokeWidth="0.5"
                          />
                        ) : (
                          <circle
                            cx={cx}
                            cy={pcbY + 27.4}
                            r="3.2"
                            fill="url(#enigGoldPad)"
                            stroke="#7F621E"
                            strokeWidth="0.5"
                          />
                        )}
                        <circle cx={cx} cy={pcbY + 27.4} r="1.5" fill="#151412" />
                      </>
                    )}
                  </g>
                );
              })}
            </g>

            {/* === 0.96" ST7735S TFT DIGITAL TWIN (Full 4-Corner White Bracket Footprint) === */}
            <g>
              {/* Real 0.96" ST7735S 160x80 Digital Twin LCD Framebuffer sized to full white 4-corner border */}
              <g
                onClick={() => setShowLcdZoom((v) => !v)}
                className="cursor-pointer"
              >
                <title>
                  {`0.96" ST7735 Digital Twin (${lcdTwinStatus.summaryText}) — Click to expand 2× LCD preview`}
                </title>
                <rect
                  x={pcbX + 31}
                  y={pcbY + 39}
                  width="114"
                  height="51.5"
                  rx="1.5"
                  fill="#090B0E"
                  stroke={lcdTwinStatus.hasLcdNode && lcdTwinStatus.backlightOn ? '#38BDF8' : '#2E3440'}
                  strokeWidth={lcdTwinStatus.hasLcdNode ? '0.9' : '0.65'}
                />
                <foreignObject
                  x={pcbX + 32.5}
                  y={pcbY + 40.5}
                  width="111"
                  height="48.5"
                >
                  <div className="w-full h-full overflow-hidden rounded-[1px] bg-black">
                    <canvas
                      ref={pcbLcdCanvasRef}
                      width={160}
                      height={80}
                      style={{ imageRendering: 'pixelated' }}
                      className="w-full h-full block"
                    />
                  </div>
                </foreignObject>
              </g>

              {/* 4-Corner White Silkscreen L-Brackets Framing the LCD Module */}
              <path
                d={`M ${pcbX + 30} ${pcbY + 45} L ${pcbX + 30} ${pcbY + 38} L ${pcbX + 37} ${pcbY + 38}`}
                fill="none"
                stroke="#E8E4D8"
                strokeWidth="1.2"
              />
              <path
                d={`M ${pcbX + 146} ${pcbY + 45} L ${pcbX + 146} ${pcbY + 38} L ${pcbX + 139} ${pcbY + 38}`}
                fill="none"
                stroke="#E8E4D8"
                strokeWidth="1.2"
              />
              <path
                d={`M ${pcbX + 30} ${pcbY + 85} L ${pcbX + 30} ${pcbY + 91.5} L ${pcbX + 37} ${pcbY + 91.5}`}
                fill="none"
                stroke="#E8E4D8"
                strokeWidth="1.2"
              />
              <path
                d={`M ${pcbX + 146} ${pcbY + 85} L ${pcbX + 146} ${pcbY + 91.5} L ${pcbX + 139} ${pcbY + 91.5}`}
                fill="none"
                stroke="#E8E4D8"
                strokeWidth="1.2"
              />
            </g>

            {/* === STM32H743VIT6 LQFP100 IC PACKAGE (Exact IMG_42334e22 size & center placement) === */}
            <g transform={`translate(${pcbX + 55}, ${pcbY + 109})`}>
              {/* White corner alignment dots/marks */}
              <path d="M -6 -2 L -6 -6 L -2 -6" fill="none" stroke="#E2DDD0" strokeWidth="0.8" />
              <path d="M 72 -2 L 72 -6 L 68 -6" fill="none" stroke="#E2DDD0" strokeWidth="0.8" />
              <path d="M -6 68 L -6 72 L -2 72" fill="none" stroke="#E2DDD0" strokeWidth="0.8" />
              <path d="M 72 68 L 72 72 L 68 72" fill="none" stroke="#E2DDD0" strokeWidth="0.8" />

              {/* 22 Fine Metallic Gull-Wing Leads per side */}
              {Array.from({ length: 22 }).map((_, i) => {
                const pos = 3.5 + i * 2.8;
                return (
                  <g key={i}>
                    <rect x={pos} y="-4.5" width="1.2" height="4.5" fill="#C4CBD4" />
                    <rect x={pos} y="66" width="1.2" height="4.5" fill="#C4CBD4" />
                    <rect x="-4.5" y={pos} width="4.5" height="1.2" fill="#C4CBD4" />
                    <rect x="66" y={pos} width="4.5" height="1.2" fill="#C4CBD4" />
                  </g>
                );
              })}

              {/* Matte Dark Epoxy LQFP100 Body */}
              <rect
                x="0"
                y="0"
                width="66"
                height="66"
                rx="2"
                fill="#26282C"
                stroke="#434750"
                strokeWidth="0.9"
              />
              {/* Pin-1 Dimple */}
              <circle cx="8" cy="8" r="2.2" fill="#3D414A" />
              <text
                x="33"
                y="31"
                textAnchor="middle"
                className="fill-[#D4DAE3] text-[8.8px] font-mono font-semibold"
              >
                STM32H7
              </text>
              <text
                x="33"
                y="41.5"
                textAnchor="middle"
                className="fill-[#9BA3B0] text-[6.5px] font-mono"
              >
                43VIT6
              </text>
              <text
                x="33"
                y="51"
                textAnchor="middle"
                className="fill-[#757E8D] text-[5.6px] font-mono"
              >
                ARM M7
              </text>
            </g>

            {/* SMD Power Cluster & PWR LED right above USB-C (Exact IMG_42334e22 placement) */}
            <g transform={`translate(${pcbX + 104}, ${pcbY + 198})`}>
              {/* Row of decoupling caps above MicroSD / USB */}
              <rect x="-36" y="4" width="4" height="5" fill="#7D5A31" stroke="#D6AE44" strokeWidth="0.4" />
              <rect x="-29" y="4" width="4" height="5" fill="#7D5A31" stroke="#D6AE44" strokeWidth="0.4" />
              <rect x="-22" y="4" width="4" height="5" fill="#7D5A31" stroke="#D6AE44" strokeWidth="0.4" />
              {/* PWR Silkscreen + LDO Regulator + Red LED */}
              <text x="19" y="16" textAnchor="middle" className="fill-[#E5E1D5] text-[5.8px] font-mono font-bold">
                PWR
              </text>
              <circle
                cx="19"
                cy="22"
                r="2.2"
                fill={connectionMode !== 'disconnected' ? '#EF4444' : '#7F1D1D'}
                stroke="#D6AE44"
                strokeWidth="0.5"
              />
              <rect x="4" y="20" width="9" height="8" rx="0.8" fill="#1F2227" stroke="#9AA3B2" strokeWidth="0.45" />
              <rect x="16" y="29" width="11" height="7" rx="0.8" fill="#23262C" stroke="#D6AE44" strokeWidth="0.45" />
            </g>

            {/* SB2 Solder Bridge above MicroSD Slot */}
            <text x={pcbX + 55} y={pcbY + 206} className="fill-[#DCD7CA] text-[5.2px] font-mono">
              SB2
            </text>
            <rect x={pcbX + 43} y={pcbY + 201} width="9.5" height="4.5" rx="0.6" fill="#D6AE44" fillOpacity="0.85" />

            {/* === MICROSD CARD METALLIC CAGE (Exact IMG_42334e22 Bottom-Left, Click to List /sd) === */}
            <g
              transform={`translate(${pcbX + 30}, ${pcbY + 210})`}
              onClick={() => {
                if (isHardwareConnected && !isIoBusy) onListSd('/sd');
              }}
              className={isHardwareConnected ? 'cursor-pointer' : undefined}
            >
              <title>
                {isHardwareConnected
                  ? 'MicroSD Slot (SDMMC1) — Click to read /sd files from hardware'
                  : 'MicroSD Card Slot (SDMMC1)'}
              </title>
              <path
                d="M 1 0 L 63 0 L 63 72 L 50 72 Q 32 61 14 72 L 1 72 Z"
                fill="url(#sdCageMetal)"
                stroke="#7E8590"
                strokeWidth="0.85"
              />
              {/* 2 Tall Embossed Spring Arms matching photo */}
              <rect x="7" y="10" width="6.5" height="29" rx="1" fill="#B6BDC7" stroke="#7E8590" strokeWidth="0.6" />
              <rect x="33" y="10" width="6.5" height="29" rx="1" fill="#B6BDC7" stroke="#7E8590" strokeWidth="0.6" />
              <rect x="52" y="12" width="4.5" height="24" rx="0.8" fill="#2A2E35" />
              {/* Lower retention cutouts */}
              <rect x="7" y="48" width="15" height="10" rx="1" fill="#272B32" />
              <rect x="27" y="48" width="15" height="10" rx="1" fill="#272B32" />
              <rect x="48" y="44" width="6" height="16" rx="1" fill="#32363E" />
            </g>

            {/* === USB TYPE-C STAINLESS RECEPTACLE (Protruding flush at bottom edge, Exact IMG_42334e22) === */}
            <g transform={`translate(${pcbX + 104}, ${pcbY + 245})`}>
              <rect
                x="0"
                y="0"
                width="36"
                height="41"
                rx="4"
                fill="url(#usbShellMetal)"
                stroke="#737A84"
                strokeWidth="0.9"
              />
              {/* Top shield crimp tabs */}
              <rect x="5" y="4" width="7" height="3.5" rx="0.8" fill="#686F7A" />
              <rect x="24" y="4" width="7" height="3.5" rx="0.8" fill="#686F7A" />
              <line x1="1" y1="18" x2="35" y2="18" stroke="#8C939E" strokeWidth="0.7" />
              {/* Metallic bottom port rim */}
              <rect x="3" y="25" width="30" height="12" rx="4.5" fill="#24272D" stroke="#8B929D" strokeWidth="0.8" />
              <rect x="8.5" y="29.8" width="19" height="2.4" rx="1" fill="#9CA3AF" />
            </g>

            {/* === 2x21 DUAL-ROW ENIG GOLD HEADER PADS (84 Interactive Pins) === */}
            {pins.map((pin) => {
              const { x, y } = getPadCoords(pin);
              const highlighted = isPinHighlighted(pin);
              const isBound = boundPinsFromGraph.has(pin.id);
              const hasConflict = Boolean(pinConflicts[pin.portName]);
              const ringColor = hasConflict ? '#EF4444' : PAD_RING_COLOR[pin.category];

              return (
                <g
                  key={pin.id}
                  onClick={() => setSelectedPinId(pin.id)}
                  onMouseEnter={() => setHoveredPinId(pin.id)}
                  onMouseLeave={() => setHoveredPinId(null)}
                  className="cursor-pointer"
                >
                  <title>
                    {hasConflict
                      ? `${pin.portName} (${pin.activeFunction}) — CONFLICT: ${pinConflicts[pin.portName]}`
                      : `${pin.portName} (${pin.activeFunction})`}
                  </title>
                  {(highlighted || hasConflict) && (
                    <circle cx={x} cy={y} r="6.0" fill={ringColor} fillOpacity={hasConflict ? '0.55' : '0.4'} />
                  )}
                  <circle
                    cx={x}
                    cy={y}
                    r="3.8"
                    fill="url(#enigGoldPad)"
                    stroke={hasConflict ? '#DC2626' : highlighted ? '#FFFFFF' : isBound ? ringColor : '#8A6B1E'}
                    strokeWidth={hasConflict ? 1.5 : highlighted ? 1.35 : isBound ? 1.1 : 0.65}
                  />
                  <circle cx={x} cy={y} r="1.75" fill="#181612" />
                </g>
              );
            })}

            {/* === LEFT CALLOUTS — STRICTLY MONOTONIC, ZERO CROSSING, DIRECTLY BESIDE PIN === */}
            {leftCalloutItems.map(({ pin, padY, labelY }) => {
              const pad = getPadCoords(pin);
              const style = CALLOUT_STYLES[pin.category];
              const isSel = selectedPinId === pin.id || isPinHighlighted(pin);
              const isShort = pin.category === 'power' || pin.category === 'ground';
              const text = isShort ? pin.portName : `${pin.portName}: ${pin.activeFunction}`;
              const badgeW = isShort ? 34 : 84;
              const badgeX = 88 - badgeW;
              const elbowX = 93;

              return (
                <g
                  key={pin.id}
                  onClick={() => setSelectedPinId(pin.id)}
                  onMouseEnter={() => setHoveredPinId(pin.id)}
                  onMouseLeave={() => setHoveredPinId(null)}
                  className="cursor-pointer"
                >
                  <polyline
                    points={`${badgeX + badgeW},${labelY} ${elbowX},${labelY} ${elbowX},${padY} ${pad.x - 4},${padY}`}
                    fill="none"
                    stroke={isSel ? '#1F2328' : '#8A8477'}
                    strokeWidth={isSel ? 1.25 : 0.75}
                  />
                  <rect
                    x={badgeX}
                    y={labelY - 7.5}
                    width={badgeW}
                    height="15"
                    rx="3"
                    fill={style.bg}
                    stroke={isSel ? '#1F2328' : style.border}
                    strokeWidth={isSel ? 1.3 : 0.85}
                  />
                  <text
                    x={badgeX + badgeW / 2}
                    y={labelY + 2.6}
                    textAnchor="middle"
                    fill={style.text}
                    className="text-[7.4px] font-mono font-semibold"
                  >
                    {text.length > 14 ? text.slice(0, 14) : text}
                  </text>
                </g>
              );
            })}

            {/* === RIGHT CALLOUTS — STRICTLY MONOTONIC, ZERO CROSSING, DIRECTLY BESIDE PIN === */}
            {rightCalloutItems.map(({ pin, padY, labelY }) => {
              const pad = getPadCoords(pin);
              const style = CALLOUT_STYLES[pin.category];
              const isSel = selectedPinId === pin.id || isPinHighlighted(pin);
              const isShort = pin.category === 'power' || pin.category === 'ground';
              const text = isShort ? pin.portName : `${pin.portName}: ${pin.activeFunction}`;
              const badgeW = isShort ? 34 : 84;
              const badgeX = 288;
              const elbowX = 283;

              return (
                <g
                  key={pin.id}
                  onClick={() => setSelectedPinId(pin.id)}
                  onMouseEnter={() => setHoveredPinId(pin.id)}
                  onMouseLeave={() => setHoveredPinId(null)}
                  className="cursor-pointer"
                >
                  <polyline
                    points={`${badgeX},${labelY} ${elbowX},${labelY} ${elbowX},${padY} ${pad.x + 4},${padY}`}
                    fill="none"
                    stroke={isSel ? '#1F2328' : '#8A8477'}
                    strokeWidth={isSel ? 1.25 : 0.75}
                  />
                  <rect
                    x={badgeX}
                    y={labelY - 7.5}
                    width={badgeW}
                    height="15"
                    rx="3"
                    fill={style.bg}
                    stroke={isSel ? '#1F2328' : style.border}
                    strokeWidth={isSel ? 1.3 : 0.85}
                  />
                  <text
                    x={badgeX + badgeW / 2}
                    y={labelY + 2.6}
                    textAnchor="middle"
                    fill={style.text}
                    className="text-[7.4px] font-mono font-semibold"
                  >
                    {text.length > 14 ? text.slice(0, 14) : text}
                  </text>
                </g>
              );
            })}

            {/* Bottom Hardware Annotations (Cleanly spaced below PCB) */}
            <line x1={pcbX + 61} y1={pcbY + 283} x2={pcbX + 61} y2="352" stroke="#7A756A" strokeWidth="0.8" />
            <text x={pcbX + 54} y="364" textAnchor="middle" className="fill-[#1F2328] text-[9px] font-semibold">
              MicroSD Card Slot
            </text>
            <text x={pcbX + 54} y="375" textAnchor="middle" className="fill-[#5F6672] text-[7.8px] font-mono">
              [SDMMC1]
            </text>

            <polyline
              points={`${pcbX + 122},${pcbY + 286} ${pcbX + 122},342 ${pcbX + 178},342 ${pcbX + 178},352`}
              fill="none"
              stroke="#7A756A"
              strokeWidth="0.8"
            />
            <text x={pcbX + 178} y="364" textAnchor="middle" className="fill-[#1F2328] text-[9px] font-semibold">
              STM32H743VIT6
            </text>
            <text x={pcbX + 178} y="375" textAnchor="middle" className="fill-[#5F6672] text-[7.6px]">
              (41×65.5mm · 2×21 Header)
            </text>
          </svg>

          {/* Expanded 2× (320×160) Onboard 0.96" ST7735S Digital Twin LCD Inspector */}
          {showLcdZoom && (
            <div className="mt-1.5 bg-white border border-[#D8D1C2] rounded-lg p-2.5 shadow-md space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Monitor className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                  <span className="text-[11px] font-semibold text-[#1F2328] truncate">
                    0.96&quot; ST7735 Twin (160×80 SPI4)
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {lcdTwinStatus.lcdNodeId && onSelectBoundNode && (
                    <button
                      type="button"
                      onClick={() => onSelectBoundNode(lcdTwinStatus.lcdNodeId!)}
                      title="Edit ST7735 LCD Draw properties"
                      className="px-1.5 py-0.5 rounded bg-[#FEF6D0] hover:bg-[#FCE89F] border border-[#E2C24D] text-[9.5px] font-semibold text-[#614A0E] inline-flex items-center gap-1"
                    >
                      <SlidersHorizontal className="w-2.5 h-2.5" />
                      <span>Props</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowLcdZoom(false)}
                    className="p-0.5 rounded hover:bg-[#F3EFE6] text-[#6B7280]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="rounded-md overflow-hidden border-2 border-[#1F2328] bg-black aspect-[2/1]">
                <canvas
                  ref={zoomLcdCanvasRef}
                  width={160}
                  height={80}
                  style={{ imageRendering: 'pixelated' }}
                  className="w-full h-full block"
                />
              </div>
              <div className="flex items-center justify-between text-[9.5px] font-mono text-[#5F6672]">
                <span className="truncate">{lcdTwinStatus.summaryText}</span>
                <span className={lcdTwinStatus.backlightOn ? 'text-[#15803D]' : 'text-[#9CA3AF]'}>
                  BL(PE10): {lcdTwinStatus.backlightOn ? 'ON' : 'OFF'}
                </span>
              </div>
            </div>
          )}

          {/* Interactive STM32CubeMX Pin Alternate-Function + Real Hardware Read/Write Popover */}
          {selectedPin && (() => {
            const isGpioPin = /^P[A-K]\d{1,2}$/.test(selectedPin.portName);
            const hasAdc = selectedPin.alternateFunctions.some((a) => a.category === 'analog');
            const pwmFn =
              selectedPin.alternateFunctions.find(
                (a) => a.name === selectedPin.activeFunction && /TIM\d+|PWM/i.test(a.name)
              ) ?? selectedPin.alternateFunctions.find((a) => /TIM\d+|PWM/i.test(a.name));
            const i2cFn = selectedPin.alternateFunctions.find((a) => /I2C\d/i.test(a.name));
            const isSdPin = selectedPin.peripheralGroup === 'SD';
            const liveVal = pinLiveValues[selectedPin.portName];
            const boundNodes = boundPinNodes[selectedPin.portName] ?? [];
            const conflictMsg = pinConflicts[selectedPin.portName];

            const pwmSourceStr = `${pwmFn?.name ?? ''} ${pwmFn?.description ?? ''}`;
            const parsedTimer = pwmSourceStr.match(/TIM(?:ER\s*)?(\d+)/i)?.[1];
            const parsedChannel = pwmSourceStr.match(/CH(?:ANNEL\s*)?(\d+)/i)?.[1];
            const timerNum = parsedTimer ? Number(parsedTimer) : 1;
            const channelNum = parsedChannel ? Number(parsedChannel) : 1;
            const parsedBus = i2cFn?.name.match(/I2C(\d)/i)?.[1];
            const i2cBus = parsedBus ? Number(parsedBus) : 1;

            return (
              <div className="mt-1.5 bg-white border border-[#D8D1C2] rounded-lg p-2.5 shadow-md space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[11px] font-bold text-[#1F2328]">
                      {selectedPin.portName}
                    </span>
                    <span className="text-[10px] text-[#6B7280] truncate">
                      ({selectedPin.side.toUpperCase()} · {selectedPin.row.toUpperCase()} #{selectedPin.index + 1})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedPinId(null)}
                    className="p-0.5 rounded hover:bg-[#F3EFE6] text-[#6B7280]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Real Flow Graph Pin Bindings & Conflict Alerts */}
                {conflictMsg && (
                  <div className="px-2 py-1.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[10px] text-[#B91C1C] leading-snug">
                    {conflictMsg}
                  </div>
                )}

                {boundNodes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[9.5px] font-medium text-[#6B7280]">Bound blocks:</span>
                    {boundNodes.map((bn) => (
                      <button
                        key={bn.id}
                        type="button"
                        onClick={() => onSelectBoundNode?.(bn.id)}
                        title={`Open ${bn.title} in Block Properties`}
                        className="px-1.5 py-0.5 rounded bg-[#FEF6D0] hover:bg-[#FCE89F] border border-[#E2C24D] text-[9.5px] font-medium text-[#614A0E] transition-colors"
                      >
                        {bn.title}
                      </button>
                    ))}
                  </div>
                )}

                {/* STM32CubeMX Alternate Function Selector */}
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {selectedPin.alternateFunctions.map((af) => {
                    const active = selectedPin.activeFunction === af.name;
                    return (
                      <button
                        key={af.name}
                        type="button"
                        onClick={() => {
                          const group = af.peripheral as Stm32PinConfig['peripheralGroup'] | undefined;
                          onUpdatePin(selectedPin.id, af.name, af.category, group);
                        }}
                        className={`w-full text-left px-2 py-1 rounded text-[11px] flex items-center justify-between transition-colors ${
                          active
                            ? 'bg-[#FEF6D0] text-[#1F2328] font-semibold border border-[#E2C24D]'
                            : 'hover:bg-[#F5F2EA] text-[#374151]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[10.5px]">{af.name}</div>
                          <div className="text-[9.5px] text-[#6B7280] truncate">{af.description}</div>
                        </div>
                        {active && <Check className="w-3.5 h-3.5 text-[#B58209] shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {/* Real Hardware Peripheral Read / Write Controls over USB */}
                {isGpioPin && (
                  <div className="pt-2 border-t border-[#ECE7DC] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-[#1F2328]">
                        Live Hardware Read / Write
                      </span>
                      {liveVal && (
                        <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#ECFDF4] border border-[#9FE2BF] text-[#15803D]">
                          {liveVal}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        disabled={!isHardwareConnected || isIoBusy}
                        onClick={() => onReadGpio(selectedPin.portName)}
                        title="Read real logic level from STM32H743 pin via USB"
                        className="py-1 rounded border border-[#D4D8DF] bg-[#FAFBFD] hover:bg-[#F1ECE1] disabled:opacity-45 font-mono text-[10px] font-medium text-[#1F2328]"
                      >
                        Read IN
                      </button>
                      <button
                        type="button"
                        disabled={!isHardwareConnected || isIoBusy}
                        onClick={() => onWriteGpio(selectedPin.portName, 1)}
                        title="Drive pin HIGH (3.3V) on STM32H743 hardware"
                        className="py-1 rounded border border-[#86EFAC] bg-[#ECFDF4] hover:bg-[#DCFCE7] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#15803D]"
                      >
                        Write HIGH
                      </button>
                      <button
                        type="button"
                        disabled={!isHardwareConnected || isIoBusy}
                        onClick={() => onWriteGpio(selectedPin.portName, 0)}
                        title="Drive pin LOW (0V) on STM32H743 hardware"
                        className="py-1 rounded border border-[#D4D8DF] bg-[#F3F4F6] hover:bg-[#E5E7EB] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#374151]"
                      >
                        Write LOW
                      </button>
                    </div>

                    {(hasAdc || i2cFn || isSdPin) && (
                      <div className="flex flex-wrap gap-1">
                        {hasAdc && (
                          <button
                            type="button"
                            disabled={!isHardwareConnected || isIoBusy}
                            onClick={() => onReadAdc(selectedPin.portName)}
                            className="flex-1 py-1 px-2 rounded border border-[#E4CA6F] bg-[#FDF2C6] hover:bg-[#FCE89F] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#6D4B09]"
                          >
                            Read ADC (mV)
                          </button>
                        )}
                        {i2cFn && (
                          <button
                            type="button"
                            disabled={!isHardwareConnected || isIoBusy}
                            onClick={() => onScanI2c(i2cBus)}
                            className="flex-1 py-1 px-2 rounded border border-[#8FBCE8] bg-[#D9ECFF] hover:bg-[#C6E2FF] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#173A61]"
                          >
                            Scan I2C{i2cBus}
                          </button>
                        )}
                        {isSdPin && (
                          <button
                            type="button"
                            disabled={!isHardwareConnected || isIoBusy}
                            onClick={() => onListSd('/sd')}
                            className="flex-1 py-1 px-2 rounded border border-[#95D6A4] bg-[#D6F5DC] hover:bg-[#C0ECC8] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#164526]"
                          >
                            Read /sd
                          </button>
                        )}
                      </div>
                    )}

                    {pwmFn && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={10}
                          max={100000}
                          value={pwmFreqInput}
                          onChange={(e) => setPwmFreqInput(Number(e.target.value))}
                          className="w-[72px] px-1.5 py-0.5 rounded border border-[#D4D8DF] font-mono text-[10px]"
                          title="PWM Frequency (Hz)"
                        />
                        <span className="text-[9.5px] text-[#6B7280]">Hz</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={pwmDutyInput}
                          onChange={(e) => setPwmDutyInput(Number(e.target.value))}
                          className="w-[46px] px-1.5 py-0.5 rounded border border-[#D4D8DF] font-mono text-[10px]"
                          title="PWM Duty Cycle (%)"
                        />
                        <span className="text-[9.5px] text-[#6B7280]">%</span>
                        <button
                          type="button"
                          disabled={!isHardwareConnected || isIoBusy}
                          onClick={() => {
                            const safeFreq = Math.max(10, Math.min(100000, Math.round(Number(pwmFreqInput) || 2400)));
                            const safeDuty = Math.max(0, Math.min(100, Math.round(Number(pwmDutyInput) || 0)));
                            setPwmFreqInput(safeFreq);
                            setPwmDutyInput(safeDuty);
                            onWritePwm(selectedPin.portName, timerNum, channelNum, safeFreq, safeDuty);
                          }}
                          title={`Drive TIM${timerNum} CH${channelNum} PWM on ${selectedPin.portName}`}
                          className="flex-1 py-1 px-1.5 rounded bg-[#2B2B2E] hover:bg-[#1F2328] disabled:opacity-45 text-white font-mono text-[9.5px] font-medium whitespace-nowrap"
                        >
                          TIM{timerNum}·CH{channelNum}
                        </button>
                      </div>
                    )}

                    {!isHardwareConnected && (
                      <div className="text-[9.5px] text-[#6B7280]">
                        Connect STM32H743 via USB VCP or REPL to execute live hardware I/O.
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Pin Legend Strip */}
        <div className="flex items-center justify-between gap-1 px-0.5 text-[8.5px] text-[#4B5563] whitespace-nowrap">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-[1.5px] bg-[#22C55E]" />
            Active GPIO
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-[1.5px] bg-[#3B82F6]" />
            Comm (SPI/I2C/SD)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-[1.5px] bg-[#EAB308]" />
            Analog
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-[1.5px] bg-[#8B5CF6]" />
            System
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-[1.5px] bg-[#DE695F]" />
            Power
          </span>
        </div>

        {/* Bottom Resources Card */}
        <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <h3 className="text-[14px] font-semibold text-[#1F2328] mb-3">Resources</h3>

          <div className="space-y-3 text-[12.5px]">
            <div className="flex items-center">
              <span className="w-[96px] shrink-0 text-[#374151] font-medium">SoC:</span>
              <span className="font-semibold text-[#1F2328]">STM32H7</span>
              <span className="ml-2 font-mono text-[10px] text-[#6B7280]">(H743VIT6)</span>
            </div>

            <div>
              <div className="flex items-center">
                <div className="w-[96px] shrink-0 flex items-center gap-2">
                  <span className="text-[#374151] font-medium">Software</span>
                  <button
                    type="button"
                    onClick={() => setShowSwPicker((v) => !v)}
                    title="Manage MicroPython Software Modules"
                    className="w-[18px] h-[18px] rounded-full border border-[#6B7280] flex items-center justify-center text-[#374151] hover:bg-[#F3EFE6] transition-colors"
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {softwareModules.map((mod) => (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => onRemoveSoftwareModule(mod)}
                      title={`Click to remove import ${mod}`}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F4F1E8] text-[#374151] hover:bg-[#FEE2E2] hover:text-[#991B1B] transition-colors"
                    >
                      {mod}
                    </button>
                  ))}
                </div>
              </div>
              {showSwPicker && (
                <div className="mt-2 p-2 bg-[#FBF9F1] border border-[#E7E2D6] rounded-lg flex flex-wrap gap-1">
                  {AVAILABLE_SW_MODULES.map((mod) => {
                    const included = softwareModules.includes(mod);
                    return (
                      <button
                        key={mod}
                        type="button"
                        onClick={() =>
                          included ? onRemoveSoftwareModule(mod) : onAddSoftwareModule(mod)
                        }
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border transition-colors ${
                          included
                            ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                            : 'bg-white text-[#374151] border-[#D6D0C4] hover:border-[#9CA3AF]'
                        }`}
                      >
                        {included ? `✓ ${mod}` : `+ ${mod}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-start">
              <div className="w-[96px] shrink-0 flex items-center gap-2 pt-0.5">
                <span className="text-[#374151] font-medium">Hardware</span>
                <button
                  type="button"
                  onClick={() => onSelectResource(null)}
                  title="Clear hardware pin highlight"
                  className="w-[18px] h-[18px] rounded-full border border-[#6B7280] flex items-center justify-center text-[#374151] hover:bg-[#F3EFE6] transition-colors"
                >
                  <Plus className="w-2.5 h-2.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {HARDWARE_RESOURCES.map((res) => {
                  const isHighlighted = highlightedResource === res.id;
                  const isActive = activeResources.has(res.id);
                  return (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => onSelectResource(isHighlighted ? null : res.id)}
                      style={{
                        backgroundColor: res.bg,
                        color: res.text,
                        borderColor: isHighlighted ? '#1F2328' : res.border,
                      }}
                      className={`px-2 py-0.5 rounded-[5px] text-[11px] font-semibold border transition-all ${
                        isHighlighted ? 'ring-1 ring-[#1F2328]' : ''
                      } ${!isActive ? 'opacity-70' : ''}`}
                      title={`Highlight ${res.label} pins on WeAct STM32H743`}
                    >
                      {res.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Self-Contained WeAct STM32H743VIT6 Hardware Pinout Reference Modal */}
      {showPhotoModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setShowPhotoModal(false)}
        >
          <div
            className="bg-white rounded-xl border border-[#E7E2D6] max-w-4xl w-full p-4 shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2.5 shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-[#1F2328]">
                  WeAct Studio STM32H743VIT6 — Complete 2×21 Dual-Row Pinout Reference
                </h3>
                <p className="text-xs text-[#5F6672]">
                  41.0mm × 65.5mm (1:1.60) · Cortex-M7 480MHz · 0.96&quot; ST7735 SPI4 · 24-Pin DVP Camera · SDMMC1
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPhotoModal(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3EFE6] text-[#5F6672]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Signal / Protocol Color Legend */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 shrink-0">
              {(Object.keys(SIGNAL_STYLES) as SignalKey[])
                .filter((key) => pins.some((p) => getPinSignalStyle(p).key === key))
                .map((key) => {
                  const st = SIGNAL_STYLES[key];
                  return (
                    <span
                      key={key}
                      style={{
                        backgroundColor: st.bg,
                        borderColor: st.border,
                        color: st.text,
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-medium leading-none"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: st.dot }}
                      />
                      {st.label}
                    </span>
                  );
                })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[10.5px] font-mono items-start">
              {(['left', 'right'] as const).map((side) => {
                const col1Label = side === 'left' ? 'OUTER' : 'INNER';
                const col2Label = side === 'left' ? 'INNER' : 'OUTER';
                const renderPinCell = (pin?: Stm32PinConfig) => {
                  const st = getPinSignalStyle(pin);
                  const rawFn = pin && pin.activeFunction !== 'Unassigned' ? pin.activeFunction : '';
                  const fn = pin && rawFn.toUpperCase() === pin.portName.toUpperCase() ? '' : rawFn;
                  return (
                    <div
                      title={
                        pin
                          ? `${pin.portName}${rawFn ? ` — ${rawFn}` : ' (Unassigned)'} [${st.label}]`
                          : ''
                      }
                      style={{
                        backgroundColor: st.bg,
                        borderColor: st.border,
                        color: st.text,
                      }}
                      className="px-2 py-1 rounded-[5px] border flex items-center justify-start gap-1.5 min-w-0 leading-tight"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: st.dot }}
                      />
                      <strong className="shrink-0 min-w-[38px]">{pin?.portName}</strong>
                      {fn && (
                        <span
                          style={{ color: st.fnText }}
                          className="text-[9.5px] font-medium truncate"
                        >
                          {fn}
                        </span>
                      )}
                    </div>
                  );
                };

                return (
                  <div key={side} className="border border-[#E7E2D6] rounded-lg bg-white">
                    <div className="sticky top-0 z-10 rounded-t-lg overflow-hidden">
                      <div className="px-2.5 py-1.5 bg-[#FBF9F1] border-b border-[#E7E2D6] font-semibold text-[#1F2328] uppercase flex items-center justify-between">
                        <span>{side === 'left' ? 'Left Header' : 'Right Header'}</span>
                        <span className="text-[9.5px] font-normal text-[#6B7280]">
                          {col1Label} | {col2Label}
                        </span>
                      </div>
                      <div className="grid grid-cols-[24px_1fr_1fr] bg-[#F6F3E9] border-b border-[#EAE5D7] text-[9.5px] font-semibold text-[#6B7280] uppercase">
                        <span className="py-1 text-center border-r border-[#EAE5D7]">#</span>
                        <span className="py-1 pl-2 pr-2.5 border-r border-[#DCD5C6]">{col1Label}</span>
                        <span className="py-1 pl-2.5 pr-2">{col2Label}</span>
                      </div>
                    </div>
                    <div className="divide-y divide-[#F3EFE6]">
                      {Array.from({ length: 21 }).map((_, rowIdx) => {
                        const rowPins = pins.filter((p) => p.side === side && p.index === rowIdx);
                        const first = rowPins.find((p) => p.row === (side === 'left' ? 'outer' : 'inner'));
                        const second = rowPins.find((p) => p.row === (side === 'left' ? 'inner' : 'outer'));
                        return (
                          <div
                            key={rowIdx}
                            className="grid grid-cols-[24px_1fr_1fr] items-stretch"
                          >
                            <span className="text-[#9CA3AF] text-[9.5px] flex items-center justify-center tabular-nums border-r border-[#F3EFE6]">
                              {rowIdx + 1}
                            </span>
                            <div className="py-0.5 pl-1.5 pr-2.5 border-r border-[#E7E2D6] min-w-0">
                              {renderPinCell(first)}
                            </div>
                            <div className="py-0.5 pl-2.5 pr-1.5 min-w-0">
                              {renderPinCell(second)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
