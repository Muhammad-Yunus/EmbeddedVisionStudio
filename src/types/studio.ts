export type PinCategory = 'gpio' | 'comm' | 'analog' | 'system' | 'power' | 'ground' | 'unassigned';

export interface PinAlternateFunction {
  name: string;
  category: PinCategory;
  peripheral: string;
  description: string;
}

export interface Stm32PinConfig {
  id: string; // e.g. 'PA5', 'PC8', '3V3', 'GND_L1'
  label: string; // physical silkscreen name e.g. 'A5', 'C8', '3V3', 'GND'
  portName: string; // full STM32 pin e.g. 'PA5', 'PE3', '3V3'
  side: 'left' | 'right';
  row: 'outer' | 'inner';
  index: number; // 0..21 top to bottom on the 2x22 header
  activeFunction: string; // e.g. 'LCD_SCLK', 'SD_D0', 'GPIO_Output', 'Unassigned'
  category: PinCategory;
  peripheralGroup?: 'Camera' | 'TFT' | 'SD' | 'PWM' | 'I2C' | 'SPI' | 'UART' | 'ADC' | 'USB' | 'SWD' | 'GPIO';
  calloutVisible?: boolean;
  alternateFunctions: PinAlternateFunction[];
}

export type NodeCategory =
  | 'SOURCES'
  | 'AI & DEEP LEARNING'
  | 'TRACKING & ANALYTICS'
  | 'IMAGE PROCESSING'
  | 'DISPLAY & OSD'
  | 'PERIPHERALS & COMM'
  | 'GPIO & HARDWARE'
  | 'LOGIC & CONTROL';

export type NodeThemeColor =
  | 'peach'
  | 'sky'
  | 'periwinkle'
  | 'lavender'
  | 'mint'
  | 'butter'
  | 'cyan';

export interface NodePort {
  id: string;
  label: string;
  dataType: 'image' | 'detections' | 'boolean' | 'number' | 'string' | 'any';
}

export interface FlowNodeParam {
  key: string;
  label: string;
  type: 'select' | 'text' | 'number' | 'boolean';
  value: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
}

export interface FlowNode {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  category: NodeCategory;
  theme: NodeThemeColor;
  x: number;
  y: number;
  width: number;
  inputs: NodePort[];
  outputs: NodePort[];
  params: Record<string, string | number | boolean>;
  hasPreview?: boolean;
  previewEnabled?: boolean;
  previewStage?: 'raw' | 'preprocess' | 'detect' | 'display' | 'storage';
  boundPins?: string[];
  peripheralResource?: 'Camera' | 'TFT' | 'SD' | 'PWM' | 'I2C' | 'SPI' | 'UART' | 'ADC';
}

export interface FlowEdge {
  id: string;
  sourceNodeId: string;
  sourcePortId: string;
  targetNodeId: string;
  targetPortId: string;
}

export interface GraphProblem {
  id: string;
  severity: 'error' | 'warning';
  nodeId?: string;
  pinId?: string;
  message: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  channel: 'system' | 'serial';
  direction?: 'rx' | 'tx' | 'info' | 'success' | 'error';
  text: string;
}

export type ConnectionMode = 'disconnected' | 'openmv-vcp' | 'micropython-repl' | 'uvc-camera';

export interface DeviceInfo {
  portLabel: string;
  architecture: string;
  firmwareVersion: string;
  sensorName: string;
  usbVid?: number;
  usbPid?: number;
  scriptRunning: boolean;
}

export interface LiveFrameStats {
  width: number;
  height: number;
  pixelFormat: string;
  fps: number;
  frameCount: number;
  byteLength: number;
  transferMs: number;
}

export interface DetectedBlob {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  area: number;
  colorName: string;
  hex: string;
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  maxCount: number;
}
