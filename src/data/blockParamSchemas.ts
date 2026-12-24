import { Stm32PinConfig } from '../types/studio';

export interface SelectOption {
  value: string | number;
  label: string;
}

export interface SelectParamSpec {
  valueType: 'string' | 'number';
  options: SelectOption[];
  /**
   * When true, renders a dropdown by default with a subtle "Custom" toggle
   * for power users needing non-standard values (e.g. custom I2C hex address or LAB tuple).
   */
  allowCustom?: boolean;
  /** Optional bounds applied when in custom numeric mode */
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

export interface NumericParamConstraint {
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface PwmPinMapping {
  timer: number;
  channel: number;
  afLabel: string;
}

/**
 * Exact WeAct Studio STM32H743VIT6 header PWM pin -> (TIMx, CHy) alternate function map.
 * Verified against STM32H743VIT6 datasheet & src/data/stm32h743Pinout.ts.
 */
export const STM32H743_PWM_PIN_MAP: Record<string, PwmPinMapping> = {
  PB13: { timer: 1, channel: 1, afLabel: 'TIM1_CH1N (Default Buzzer)' },
  PB0: { timer: 3, channel: 3, afLabel: 'TIM3_CH3 (Default Servo)' },
  PB1: { timer: 3, channel: 4, afLabel: 'TIM3_CH4' },
  PE9: { timer: 1, channel: 1, afLabel: 'TIM1_CH1' },
  PD14: { timer: 4, channel: 3, afLabel: 'TIM4_CH3' },
  PD15: { timer: 4, channel: 4, afLabel: 'TIM4_CH4' },
  PA0: { timer: 2, channel: 1, afLabel: 'TIM2_CH1' },
  PA15: { timer: 2, channel: 1, afLabel: 'TIM2_CH1' },
  PE5: { timer: 15, channel: 1, afLabel: 'TIM15_CH1 (Camera D6)' },
  PE6: { timer: 15, channel: 2, afLabel: 'TIM15_CH2 (Camera D7)' },
  PB7: { timer: 4, channel: 2, afLabel: 'TIM4_CH2 (Camera VSYNC)' },
  PB8: { timer: 4, channel: 3, afLabel: 'TIM4_CH3 (I2C1_SCL)' },
  PB9: { timer: 4, channel: 4, afLabel: 'TIM4_CH4 (I2C1_SDA)' },
  PB15: { timer: 1, channel: 3, afLabel: 'TIM1_CH3N (SPI2_MOSI)' },
};

/**
 * Exact STM32H743VIT6 2x21 header pins that physically connect to ADC1/ADC2/ADC3 channels.
 * Calling pyb.ADC() on any non-ADC pin raises ValueError on STM32H743 MicroPython.
 */
export const STM32H743_ADC_PIN_LABELS: Record<string, string> = {
  PA0: 'ADC1_INP16 (Free — Default)',
  PA1: 'ADC1_INP17 (Free)',
  PA2: 'ADC12_INP14 (Free)',
  PA3: 'ADC12_INP15 (Free)',
  PA4: 'ADC12_INP18 (Camera HSYNC)',
  PA5: 'ADC12_INP19 (Free / DAC2)',
  PA6: 'ADC12_INP3 (Camera PCLK)',
  PA7: 'ADC12_INP7 (Camera PWDN)',
  PB0: 'ADC12_INP9 (Free / TIM3_CH3)',
  PB1: 'ADC12_INP5 (TIM3_CH4)',
  PC0: 'ADC123_INP10 (Free)',
  PC1: 'ADC123_INP11 (Free)',
  PC2: 'ADC3_INP0 (Free)',
  PC3: 'ADC3_INP1 (Free)',
  PC4: 'ADC12_INP4 (Free)',
  PC5: 'ADC12_INP8 (Free)',
};

/** Peripheral bus -> STM32H743 header pin bindings for live Pinout & Digital Twin sync */
export const UART_BUS_PINS: Record<number, string[]> = {
  1: ['PA9', 'PA10'],
  2: ['PD5', 'PD6'],
  3: ['PD8', 'PD9'],
  4: ['PA0', 'PA1'],
  7: ['PE7', 'PE8'],
};

export const I2C_BUS_PINS: Record<number, string[]> = {
  1: ['PB8', 'PB9'],
  2: ['PB10', 'PB11'],
  4: ['PD12', 'PD13'],
};

export const SPI_BUS_PINS: Record<number, string[]> = {
  1: ['PA5', 'PB4', 'PB5'],
  2: ['PB13', 'PB14', 'PB15'],
  4: ['PE11', 'PE12', 'PE13', 'PE14'],
};

export const LCD_SPI_BUS_PINS: Record<string, string[]> = {
  SPI4: ['PE10', 'PE11', 'PE12', 'PE13', 'PE14'],
  SPI2: ['PB12', 'PB13', 'PB14', 'PB15'],
  SPI1: ['PA5', 'PB4', 'PB5'],
};

export const CAN_BUS_PINS: Record<number, string[]> = {
  1: ['PD0', 'PD1'],
  2: ['PB12', 'PB13'],
};

export const CAMERA_FRAMESIZE_OPTIONS: SelectOption[] = [
  { value: 'QQVGA', label: 'QQVGA (160×120)' },
  { value: 'HQQVGA', label: 'HQQVGA (160×80 Native 0.96" LCD)' },
  { value: 'QVGA', label: 'QVGA (320×240)' },
  { value: 'VGA', label: 'VGA (640×480)' },
  { value: 'HQVGA', label: 'HQVGA (240×160)' },
  { value: 'QQCIF', label: 'QQCIF (88×72)' },
  { value: 'QCIF', label: 'QCIF (176×144)' },
  { value: 'CIF', label: 'CIF (352×288)' },
  { value: 'B64X64', label: 'B64X64 (64×64 ML)' },
  { value: 'B128X128', label: 'B128X128 (128×128 ML)' },
  { value: 'B160X160', label: 'B160X160 (160×160 ML)' },
  { value: 'B320X320', label: 'B320X320 (320×320 ML)' },
  { value: 'LCD', label: 'LCD (128×160)' },
];

export const CAMERA_PIXFORMAT_OPTIONS: SelectOption[] = [
  { value: 'RGB565', label: 'RGB565 (16-bit Color)' },
  { value: 'GRAYSCALE', label: 'GRAYSCALE (8-bit Mono)' },
];

const SERIAL_BAUD_OPTIONS: SelectOption[] = [
  { value: 9600, label: '9,600 bps' },
  { value: 19200, label: '19,200 bps' },
  { value: 38400, label: '38,400 bps' },
  { value: 57600, label: '57,600 bps' },
  { value: 115200, label: '115,200 bps (Default)' },
  { value: 230400, label: '230,400 bps' },
  { value: 460800, label: '460,800 bps' },
  { value: 921600, label: '921,600 bps (High Speed)' },
];

const KERNEL_SIZE_OPTIONS: SelectOption[] = [
  { value: 1, label: '1 (3×3 Kernel)' },
  { value: 2, label: '2 (5×5 Kernel)' },
  { value: 3, label: '3 (7×7 Kernel)' },
];

const JPEG_QUALITY_OPTIONS: SelectOption[] = [
  { value: 50, label: '50% (Small File)' },
  { value: 65, label: '65% (Medium)' },
  { value: 75, label: '75% (Good)' },
  { value: 80, label: '80% (Balanced)' },
  { value: 85, label: '85% (High — Default)' },
  { value: 88, label: '88% (High+)' },
  { value: 90, label: '90% (Very High)' },
  { value: 92, label: '92% (Fine)' },
  { value: 95, label: '95% (Max Quality)' },
];

const PWM_TIMER_OPTIONS: SelectOption[] = [
  { value: 1, label: 'TIM1 (PB13, PB15, PE9)' },
  { value: 2, label: 'TIM2 (PA0, PA15)' },
  { value: 3, label: 'TIM3 (PB0, PB1)' },
  { value: 4, label: 'TIM4 (PB7–PB9, PD14–PD15)' },
  { value: 15, label: 'TIM15 (PE5, PE6)' },
];

const PWM_CHANNEL_OPTIONS: SelectOption[] = [
  { value: 1, label: 'CH1' },
  { value: 2, label: 'CH2' },
  { value: 3, label: 'CH3' },
  { value: 4, label: 'CH4' },
];

/**
 * Global parameter select specs for unambiguous parameter keys shared cleanly across blocks.
 * Block-specific overrides in NODE_SCOPED_PARAM_SELECTS ALWAYS take precedence.
 */
const GLOBAL_PARAM_SELECTS: Record<string, SelectParamSpec> = {
  sensor: {
    valueType: 'string',
    options: [
      { value: 'OV5640', label: 'OV5640 (5MP DVP)' },
      { value: 'OV2640', label: 'OV2640 (2MP DVP)' },
      { value: 'OV7725', label: 'OV7725 (VGA High-FPS)' },
      { value: 'OV7670', label: 'OV7670 (VGA WeAct 0x76)' },
      { value: 'OV7690', label: 'OV7690 (VGA DVP)' },
      { value: 'OV9650', label: 'OV9650 (SXGA DVP)' },
      { value: 'GC2145', label: 'GC2145 (2MP DVP)' },
      { value: 'MT9V034', label: 'MT9V034 (Global Shutter)' },
      { value: 'HM01B0', label: 'HM01B0 (Low-Power Mono)' },
      { value: 'AUTO', label: 'AUTO (Detect via SCCB)' },
    ],
  },
  framesize: {
    valueType: 'string',
    options: CAMERA_FRAMESIZE_OPTIONS,
  },
  pixformat: {
    valueType: 'string',
    options: CAMERA_PIXFORMAT_OPTIONS,
  },
  colorFix: {
    valueType: 'string',
    options: [
      { value: 'ov7670_isp_clean', label: 'OV7670 Full ISP + Fix Blue (0xC1 + No BlackSun + 16x AGC)' },
      { value: 'ov7670_isp_std', label: 'OV7670 Full ISP Standard (COM13 0xC0, No UV-Swap)' },
      { value: 'ov7670_uv_swap', label: 'OV7670 Full ISP + UV/R↔B Swap (COM13 0xC1)' },
      { value: 'ov7670_byte_swap', label: 'OV7670 Full ISP + RGB565 Byte-Swap (TSLB 0x0C)' },
      { value: 'ov7670_pclk_inv', label: 'OV7670 Full ISP + Fix Blue + PCLK Invert (0xC1 + 0x10)' },
      { value: 'ov7670_mtx_rb', label: 'OV7670 Full ISP + Matrix R↔B Swap' },
      { value: 'ov7670_colorbar', label: 'OV7670 DSP Colorbar Test (0x42=0x08 Hardware vs Firmware Check)' },
      { value: 'none', label: 'None (Raw OpenMV v4.4.1 Default)' },
    ],
  },
  filter: {
    valueType: 'string',
    options: [
      { value: 'lens_corr', label: 'lens_corr (Fisheye Undistort)' },
      { value: 'histeq', label: 'histeq (Histogram Equalize)' },
      { value: 'gaussian', label: 'gaussian (3×3 Denoise Blur)' },
      { value: 'none', label: 'none (Bypass)' },
    ],
  },
  pullMode: {
    valueType: 'string',
    options: [
      { value: 'PULL_DOWN', label: 'PULL_DOWN (Active-High / Key K1)' },
      { value: 'PULL_UP', label: 'PULL_UP (Active-Low)' },
      { value: 'PULL_NONE', label: 'PULL_NONE (External Resistor)' },
    ],
  },
  triggerMode: {
    valueType: 'string',
    options: [
      { value: 'momentary', label: 'momentary (Active While Held)' },
      { value: 'toggle', label: 'toggle (Latched On/Off)' },
    ],
  },
  format: {
    valueType: 'string',
    options: [
      { value: 'JSON', label: 'JSON (Structured ujson)' },
      { value: 'TEXT', label: 'TEXT (Plain Serial Line)' },
    ],
  },
  spiBus: {
    valueType: 'string',
    options: [
      { value: 'SPI4', label: 'SPI4 (Onboard ST7735 PE10–PE14)' },
      { value: 'SPI2', label: 'SPI2 (External PB12–PB15)' },
      { value: 'SPI1', label: 'SPI1 (External PA5/PB4/PB5)' },
    ],
  },
  mountPoint: {
    valueType: 'string',
    options: [
      { value: '/sd', label: '/sd (MicroSD Card SDMMC1)' },
      { value: '/flash', label: '/flash (Internal QSPI Flash)' },
    ],
  },
  engine: {
    valueType: 'string',
    options: [
      { value: 'haar_frontalface', label: 'Haar Frontal Face (Classic)' },
      { value: 'haar_eye', label: 'Haar Eye Cascade' },
      { value: 'fomo_face_detection', label: 'FOMO Face Detection (Built-in CNN)' },
    ],
  },
  direction: {
    valueType: 'string',
    options: [
      { value: 'BOTH', label: 'BOTH (In & Out)' },
      { value: 'A_TO_B', label: 'A_TO_B (Entry Only)' },
      { value: 'B_TO_A', label: 'B_TO_A (Exit Only)' },
    ],
  },
  operation: {
    valueType: 'string',
    options: [
      { value: 'open', label: 'open (Remove Noise Specks)' },
      { value: 'close', label: 'close (Fill Small Holes)' },
      { value: 'erode', label: 'erode (Shrink Bright Regions)' },
      { value: 'dilate', label: 'dilate (Expand Bright Regions)' },
    ],
  },
  method: {
    valueType: 'string',
    options: [
      { value: 'gaussian', label: 'gaussian (Smooth Blur)' },
      { value: 'median', label: 'median (Salt & Pepper Filter)' },
      { value: 'bilateral', label: 'bilateral (Edge-Preserving)' },
      { value: 'laplacian', label: 'laplacian (Edge Highlight)' },
      { value: 'cartoon', label: 'cartoon (Region Quantize)' },
    ],
  },
  kernelSize: {
    valueType: 'number',
    options: KERNEL_SIZE_OPTIONS,
  },
  cornerDetector: {
    valueType: 'string',
    options: [
      { value: 'CORNER_AGAST', label: 'CORNER_AGAST (Accurate)' },
      { value: 'CORNER_FAST', label: 'CORNER_FAST (Faster)' },
    ],
  },
  searchMode: {
    valueType: 'string',
    options: [
      { value: 'SEARCH_EX', label: 'SEARCH_EX (Exhaustive Accurate)' },
      { value: 'SEARCH_DS', label: 'SEARCH_DS (Diamond Fast)' },
    ],
  },
  family: {
    valueType: 'string',
    options: [
      { value: 'TAG36H11', label: 'TAG36H11 (Standard 587 IDs)' },
      { value: 'TAG25H9', label: 'TAG25H9 (35 IDs)' },
      { value: 'TAG25H7', label: 'TAG25H7 (242 IDs)' },
      { value: 'TAG16H5', label: 'TAG16H5 (Long-Range 30 IDs)' },
      { value: 'TAG36H10', label: 'TAG36H10 (2320 IDs)' },
      { value: 'ARTOOLKIT', label: 'ARTOOLKIT (Legacy AR)' },
    ],
  },
  codeType: {
    valueType: 'string',
    options: [
      { value: 'QRCODE', label: 'QR Code (2D Matrix)' },
      { value: 'BARCODE', label: '1D Barcode (EAN/UPC/Code128)' },
      { value: 'DATAMATRIX', label: 'DataMatrix (Industrial 2D)' },
    ],
  },
  operator: {
    valueType: 'string',
    options: [
      { value: '>', label: '> (Greater Than)' },
      { value: '>=', label: '>= (Greater or Equal)' },
      { value: '<', label: '< (Less Than)' },
      { value: '<=', label: '<= (Less or Equal)' },
      { value: '==', label: '== (Equal To)' },
      { value: '!=', label: '!= (Not Equal)' },
    ],
  },
  builtinModel: {
    valueType: 'string',
    options: [
      { value: 'person_detection', label: 'person_detection (Visual Wake Words)' },
      { value: 'fomo_face_detection', label: 'fomo_face_detection (Built-in Face)' },
    ],
  },
  outputFormat: {
    valueType: 'string',
    options: [
      { value: 'movenet_17', label: 'movenet_17 (17-Keypoint Vector)' },
      { value: 'heatmap', label: 'heatmap (Multi-Channel Spatial)' },
    ],
  },
  skeletonPreset: {
    valueType: 'string',
    options: [
      { value: 'coco_17', label: 'coco_17 (17-Joint Full COCO)' },
      { value: 'full_body_13', label: 'full_body_13 (13-Joint Body)' },
      { value: 'upper_body_7', label: 'upper_body_7 (7-Joint Upper)' },
      { value: 'hand_5', label: 'hand_5 (5-Joint Hand)' },
    ],
  },
  textColor: {
    valueType: 'string',
    options: [
      { value: 'yellow', label: 'Yellow (#FFFF00)' },
      { value: 'white', label: 'White (#FFFFFF)' },
      { value: 'green', label: 'Green (#00FF00)' },
      { value: 'cyan', label: 'Cyan (#00FFFF)' },
      { value: 'red', label: 'Red (#FF3B30)' },
      { value: 'orange', label: 'Orange (#FF9500)' },
      { value: 'blue', label: 'Blue (#38BDF8)' },
      { value: 'black', label: 'Black (#000000)' },
    ],
  },
  bgColor: {
    valueType: 'string',
    options: [
      { value: 'black', label: 'Black (#000000)' },
      { value: 'navy', label: 'Navy (#0A192F)' },
      { value: 'blue', label: 'Blue (#38BDF8)' },
      { value: 'white', label: 'White (#FFFFFF)' },
      { value: 'green', label: 'Green (#00FF00)' },
      { value: 'red', label: 'Red (#FF3B30)' },
    ],
  },
  resolutionBits: {
    valueType: 'number',
    options: [
      { value: 12, label: '12-bit Native STM32 pyb.ADC (0–4095 → 0–3300 mV)' },
      { value: 10, label: '10-bit Quantized mV Step (3.2 mV step)' },
      { value: 8, label: '8-bit Coarse mV Step (12.9 mV step)' },
    ],
  },
  bits: {
    valueType: 'number',
    options: [
      { value: 8, label: '8-bit (0–255)' },
      { value: 12, label: '12-bit (0–4095, Full DAC)' },
    ],
  },
  rotation: {
    valueType: 'number',
    options: [
      { value: 0, label: '0 (0° Portrait)' },
      { value: 1, label: '1 (90° Landscape — Onboard)' },
      { value: 2, label: '2 (180° Portrait Flip)' },
      { value: 3, label: '3 (270° Landscape Flip)' },
    ],
  },
};

/**
 * Block-scoped select specifications to prevent any cross-block collisions
 * (e.g. `bus`, `baudRate`, `channel`, `mode`, `width`, `height`, `threshold`, `freqHz`).
 */
const NODE_SCOPED_PARAM_SELECTS: Record<string, Record<string, SelectParamSpec>> = {
  video_reader: {
    path: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/input.bin',
      options: [
        { value: '/sd/input.bin', label: '/sd/input.bin (Default)' },
        { value: '/sd/sample.bin', label: '/sd/sample.bin' },
        { value: '/sd/test.bin', label: '/sd/test.bin' },
        { value: '/flash/input.bin', label: '/flash/input.bin (Internal Flash)' },
      ],
    },
  },
  image_file_loader: {
    path: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/reference.pgm',
      options: [
        { value: '/sd/reference.pgm', label: '/sd/reference.pgm (Grayscale PGM)' },
        { value: '/sd/sample.bmp', label: '/sd/sample.bmp (RGB BMP)' },
        { value: '/sd/sample.ppm', label: '/sd/sample.ppm (RGB PPM)' },
        { value: '/sd/capture.jpg', label: '/sd/capture.jpg (JPEG)' },
        { value: '/flash/reference.pgm', label: '/flash/reference.pgm (Flash)' },
      ],
    },
  },
  frame_grabber: {
    skipFramesMs: {
      valueType: 'number',
      allowCustom: true,
      min: 0,
      max: 10000,
      step: 100,
      options: [
        { value: 0, label: '0 ms (Immediate)' },
        { value: 250, label: '250 ms' },
        { value: 500, label: '500 ms (Fast Warmup)' },
        { value: 1000, label: '1000 ms (1 s)' },
        { value: 2000, label: '2000 ms (2 s — Default)' },
        { value: 3000, label: '3000 ms (3 s)' },
      ],
    },
  },
  tflite_inference: {
    model: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'trained.tflite',
      options: [
        { value: 'trained.tflite', label: 'trained.tflite (Flash Root — Default)' },
        { value: '/sd/trained.tflite', label: '/sd/trained.tflite (MicroSD)' },
        { value: '/sd/model_int8.tflite', label: '/sd/model_int8.tflite (INT8 CMSIS-NN)' },
        { value: 'mobilenet.tflite', label: 'mobilenet.tflite' },
        { value: '/sd/mobilenet.tflite', label: '/sd/mobilenet.tflite' },
      ],
    },
    labels: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'labels.txt',
      options: [
        { value: 'labels.txt', label: 'labels.txt (Flash Root — Default)' },
        { value: '/sd/labels.txt', label: '/sd/labels.txt (MicroSD)' },
      ],
    },
  },
  object_detection: {
    model: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'fomo_96x96.tflite',
      options: [
        { value: 'fomo_96x96.tflite', label: 'fomo_96x96.tflite (Default)' },
        { value: '/sd/fomo_96x96.tflite', label: '/sd/fomo_96x96.tflite (MicroSD)' },
        { value: 'trained.tflite', label: 'trained.tflite (Flash Root)' },
        { value: '/sd/trained.tflite', label: '/sd/trained.tflite (MicroSD)' },
        { value: 'fomo_face.tflite', label: 'fomo_face.tflite' },
      ],
    },
    labels: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'bg,object  or  /sd/labels.txt',
      options: [
        { value: 'bg,object', label: 'bg,object (Default)' },
        { value: 'background,person', label: 'background,person' },
        { value: 'background,defect', label: 'background,defect' },
        { value: 'background,bottle,can', label: 'background,bottle,can' },
        { value: 'labels.txt', label: 'labels.txt (File on Flash)' },
        { value: '/sd/labels.txt', label: '/sd/labels.txt (File on MicroSD)' },
      ],
    },
  },
  classification: {
    model: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'mobilenet.tflite',
      options: [
        { value: 'mobilenet.tflite', label: 'mobilenet.tflite (Default)' },
        { value: '/sd/mobilenet.tflite', label: '/sd/mobilenet.tflite (MicroSD)' },
        { value: 'trained.tflite', label: 'trained.tflite (Flash Root)' },
        { value: '/sd/trained.tflite', label: '/sd/trained.tflite (MicroSD)' },
        { value: '/sd/qc_defect_int8.tflite', label: '/sd/qc_defect_int8.tflite' },
      ],
    },
    labels: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'labels.txt',
      options: [
        { value: 'labels.txt', label: 'labels.txt (Flash Root — Default)' },
        { value: '/sd/labels.txt', label: '/sd/labels.txt (MicroSD)' },
      ],
    },
    scaleMul: {
      valueType: 'number',
      options: [
        { value: 0.5, label: '0.5 (Dense Multi-Scale)' },
        { value: 0.65, label: '0.65 (Medium Multi-Scale)' },
        { value: 0.8, label: '0.8 (Balanced — Default)' },
        { value: 0.9, label: '0.9 (Coarse Multi-Scale)' },
        { value: 1.0, label: '1.0 (Full Frame Single-Pass)' },
      ],
    },
  },
  face_detection: {
    scaleFactor: {
      valueType: 'number',
      options: [
        { value: 1.1, label: '1.10 (Highest Accuracy / Slow)' },
        { value: 1.15, label: '1.15 (Fine)' },
        { value: 1.2, label: '1.20 (Detailed)' },
        { value: 1.25, label: '1.25 (Balanced — Default)' },
        { value: 1.35, label: '1.35 (Fast)' },
        { value: 1.5, label: '1.50 (Fastest)' },
      ],
    },
    stages: {
      valueType: 'number',
      options: [
        { value: 10, label: '10 stages (Ultra Fast)' },
        { value: 15, label: '15 stages (Fast)' },
        { value: 20, label: '20 stages (Balanced)' },
        { value: 25, label: '25 stages (Max Accuracy)' },
      ],
    },
  },
  face_recognition: {
    dbDir: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/faces',
      options: [
        { value: '/sd/faces', label: '/sd/faces (Default)' },
        { value: '/sd/users', label: '/sd/users' },
        { value: '/flash/faces', label: '/flash/faces (Internal Flash)' },
      ],
    },
    subjects: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 's1,s2,s3',
      options: [
        { value: 's1,s2,s3', label: 's1,s2,s3 (Default 3 Subjects)' },
        { value: 's1,s2', label: 's1,s2 (2 Subjects)' },
        { value: 'admin,user', label: 'admin,user' },
        { value: 'alice,bob,charlie', label: 'alice,bob,charlie' },
      ],
    },
    samplesPerSubject: {
      valueType: 'number',
      options: [
        { value: 1, label: '1 sample / subject' },
        { value: 3, label: '3 samples / subject' },
        { value: 5, label: '5 samples / subject (Default)' },
        { value: 8, label: '8 samples / subject' },
        { value: 10, label: '10 samples / subject' },
      ],
    },
  },
  pose_estimation: {
    model: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'movenet_int8.tflite',
      options: [
        { value: 'movenet_int8.tflite', label: 'movenet_int8.tflite (Default)' },
        { value: '/sd/movenet_int8.tflite', label: '/sd/movenet_int8.tflite (MicroSD)' },
        { value: '/sd/pose_heatmap.tflite', label: '/sd/pose_heatmap.tflite' },
        { value: 'trained.tflite', label: 'trained.tflite (Flash Root)' },
      ],
    },
  },
  semantic_segmentation: {
    model: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'seg_model.tflite',
      options: [
        { value: 'seg_model.tflite', label: 'seg_model.tflite (Default)' },
        { value: '/sd/seg_model.tflite', label: '/sd/seg_model.tflite (MicroSD)' },
        { value: '/sd/road_seg_int8.tflite', label: '/sd/road_seg_int8.tflite' },
        { value: 'trained.tflite', label: 'trained.tflite (Flash Root)' },
      ],
    },
    classIndex: {
      valueType: 'number',
      options: [
        { value: 0, label: 'Class 0 (Background)' },
        { value: 1, label: 'Class 1 (Target — Default)' },
        { value: 2, label: 'Class 2' },
        { value: 3, label: 'Class 3' },
        { value: 4, label: 'Class 4' },
        { value: 5, label: 'Class 5' },
        { value: 6, label: 'Class 6' },
        { value: 7, label: 'Class 7' },
      ],
    },
  },
  polygon_zone: {
    points: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'x1,y1;x2,y2;x3,y3;x4,y4',
      options: [
        { value: '30,20;130,20;145,100;15,100', label: 'Trapezoid QQVGA (Default)' },
        { value: '20,20;140,20;140,100;20,100', label: 'Center Box QQVGA' },
        { value: '0,60;160,60;160,120;0,120', label: 'Lower Half QQVGA' },
        { value: '0,0;80,0;80,120;0,120', label: 'Left Half QQVGA' },
        { value: '80,0;160,0;160,120;80,120', label: 'Right Half QQVGA' },
        { value: '60,40;260,40;290,200;30,200', label: 'Trapezoid QVGA (320×240)' },
      ],
    },
  },
  blob_detector: {
    labThreshold: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'Lmin,Lmax,Amin,Amax,Bmin,Bmax',
      options: [
        { value: '30,100,15,127,15,127', label: 'Red Object (30,100,15,127,15,127)' },
        { value: '30,100,-64,-8,-32,32', label: 'Green Object (30,100,-64,-8,-32,32)' },
        { value: '0,45,-20,40,-128,-20', label: 'Blue Object (0,45,-20,40,-128,-20)' },
        { value: '55,100,-20,20,30,127', label: 'Yellow Object (55,100,-20,20,30,127)' },
        { value: '40,100,20,85,30,105', label: 'Orange Object (40,100,20,85,30,105)' },
        { value: '80,100,-15,15,-15,15', label: 'Bright White (80,100,-15,15,-15,15)' },
        { value: '0,25,-15,15,-15,15', label: 'Dark Black (0,25,-15,15,-15,15)' },
      ],
    },
  },
  keypoint_tracker: {
    maxKeypoints: {
      valueType: 'number',
      allowCustom: true,
      min: 10,
      max: 500,
      step: 10,
      options: [
        { value: 25, label: '25 keypoints (Fastest)' },
        { value: 50, label: '50 keypoints (Fast)' },
        { value: 100, label: '100 keypoints (Balanced)' },
        { value: 150, label: '150 keypoints (Detailed)' },
        { value: 200, label: '200 keypoints (High)' },
        { value: 300, label: '300 keypoints (Max)' },
      ],
    },
  },
  template_matching: {
    templatePath: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/template.pgm',
      options: [
        { value: '/sd/template.pgm', label: '/sd/template.pgm (Default)' },
        { value: '/sd/fiducial.pgm', label: '/sd/fiducial.pgm (PCB Fiducial)' },
        { value: '/sd/logo.pgm', label: '/sd/logo.pgm' },
        { value: '/flash/template.pgm', label: '/flash/template.pgm (Flash)' },
      ],
    },
    step: {
      valueType: 'number',
      options: [
        { value: 1, label: '1 px (Pixel-Exact / Slow)' },
        { value: 2, label: '2 px (Fine)' },
        { value: 4, label: '4 px (Balanced — Default)' },
        { value: 8, label: '8 px (Fast Coarse)' },
      ],
    },
  },
  morphology_filter: {
    threshold: {
      valueType: 'number',
      options: [
        { value: 1, label: '1 neighbor' },
        { value: 2, label: '2 neighbors (Default)' },
        { value: 3, label: '3 neighbors' },
        { value: 4, label: '4 neighbors' },
        { value: 5, label: '5 neighbors' },
        { value: 6, label: '6 neighbors' },
        { value: 7, label: '7 neighbors' },
        { value: 8, label: '8 neighbors (Full 3×3)' },
        { value: 12, label: '12 neighbors (5×5)' },
        { value: 16, label: '16 neighbors (5×5/7×7)' },
      ],
    },
  },
  crop_resize: {
    width: {
      valueType: 'number',
      allowCustom: true,
      min: 16,
      max: 640,
      step: 8,
      options: [
        { value: 32, label: '32 px' },
        { value: 48, label: '48 px' },
        { value: 64, label: '64 px (Tiny CNN)' },
        { value: 80, label: '80 px' },
        { value: 96, label: '96 px (FOMO / MoveNet)' },
        { value: 112, label: '112 px' },
        { value: 120, label: '120 px' },
        { value: 128, label: '128 px (MobileNet)' },
        { value: 160, label: '160 px (QQVGA Width)' },
        { value: 192, label: '192 px (MoveNet Full)' },
        { value: 224, label: '224 px (Standard CNN)' },
        { value: 240, label: '240 px' },
        { value: 320, label: '320 px (QVGA Width)' },
      ],
    },
    height: {
      valueType: 'number',
      allowCustom: true,
      min: 16,
      max: 480,
      step: 8,
      options: [
        { value: 32, label: '32 px' },
        { value: 48, label: '48 px' },
        { value: 64, label: '64 px (Tiny CNN)' },
        { value: 80, label: '80 px (ST7735 Height)' },
        { value: 96, label: '96 px (FOMO / MoveNet)' },
        { value: 112, label: '112 px' },
        { value: 120, label: '120 px (QQVGA Height)' },
        { value: 128, label: '128 px (MobileNet)' },
        { value: 160, label: '160 px' },
        { value: 192, label: '192 px (MoveNet Full)' },
        { value: 224, label: '224 px (Standard CNN)' },
        { value: 240, label: '240 px (QVGA Height)' },
      ],
    },
    roi: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'x,y,w,h',
      options: [
        { value: '0,0,160,120', label: 'Full QQVGA (0,0,160,120)' },
        { value: '32,12,96,96', label: 'Center 96×96 QQVGA (32,12,96,96)' },
        { value: '16,0,128,120', label: 'Center 128×120 QQVGA (16,0,128,120)' },
        { value: '0,40,160,80', label: 'Lower Strip QQVGA (0,40,160,80)' },
        { value: '0,0,320,240', label: 'Full QVGA (0,0,320,240)' },
        { value: '96,56,128,128', label: 'Center 128×128 QVGA (96,56,128,128)' },
        { value: '0,0,128,128', label: 'Full 128×128 (0,0,128,128)' },
      ],
    },
  },
  find_lines: {
    mode: {
      valueType: 'string',
      options: [
        { value: 'line_segments', label: 'line_segments (LSD Finite Segments)' },
        { value: 'lines', label: 'lines (Infinite Hough Lines)' },
      ],
    },
  },
  find_circles: {
    rStep: {
      valueType: 'number',
      options: [
        { value: 1, label: '1 px (Finest)' },
        { value: 2, label: '2 px (Balanced — Default)' },
        { value: 3, label: '3 px (Medium)' },
        { value: 4, label: '4 px (Fast)' },
        { value: 5, label: '5 px (Coarse)' },
      ],
    },
  },
  line_regression: {
    threshold: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'min,max (0..255)',
      options: [
        { value: '0,60', label: 'Dark Line on Light Floor (0,60)' },
        { value: '0,80', label: 'Medium-Dark Line (0,80)' },
        { value: '0,100', label: 'Wide Dark Range (0,100)' },
        { value: '180,255', label: 'Bright White Line (180,255)' },
        { value: '140,255', label: 'Light Line on Dark Floor (140,255)' },
      ],
    },
  },
  lcd_display: {
    width: {
      valueType: 'number',
      options: [
        { value: 80, label: '80 px (0.96" Portrait)' },
        { value: 128, label: '128 px (1.44" / 1.8" TFT)' },
        { value: 160, label: '160 px (0.96" ST7735 Landscape)' },
        { value: 240, label: '240 px (1.3" / 2.0" ST7789)' },
        { value: 320, label: '320 px (2.4" ILI9341)' },
      ],
    },
    height: {
      valueType: 'number',
      options: [
        { value: 80, label: '80 px (0.96" ST7735 Landscape)' },
        { value: 128, label: '128 px (1.44" TFT)' },
        { value: 160, label: '160 px (0.96" Portrait / 1.8")' },
        { value: 240, label: '240 px (ST7789 / ILI9341)' },
      ],
    },
    text: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'Optional overlay text (\\n for new line)',
      options: [
        { value: '', label: '(None — Video / Overlay Only)' },
        { value: 'READY', label: 'READY' },
        { value: 'OK', label: 'OK' },
        { value: 'ALERT', label: 'ALERT' },
        { value: 'SCANNING...', label: 'SCANNING...' },
        { value: 'STM32H743', label: 'STM32H743' },
      ],
    },
    fontSize: {
      valueType: 'number',
      options: [
        { value: 1, label: '1x (8px — Default)' },
        { value: 2, label: '2x (16px — Large)' },
        { value: 3, label: '3x (24px — XL)' },
        { value: 4, label: '4x (32px — Huge)' },
      ],
    },
    drawShape: {
      valueType: 'string',
      options: [
        { value: 'none', label: 'None (Text / Video Only)' },
        { value: 'rect', label: 'Rectangle Outline (draw_rectangle)' },
        { value: 'filled_rect', label: 'Filled Box (fill=True)' },
        { value: 'circle', label: 'Circle (shapeW = radius)' },
        { value: 'line', label: 'Line (shapeX,Y → shapeW,H)' },
        { value: 'cross', label: 'Crosshair (shapeW = size)' },
      ],
    },
    shapeColor: {
      valueType: 'string',
      options: [
        { value: 'cyan', label: 'Cyan (#00FFFF)' },
        { value: 'green', label: 'Green (#00FF00)' },
        { value: 'yellow', label: 'Yellow (#FFFF00)' },
        { value: 'red', label: 'Red (#FF3B30)' },
        { value: 'orange', label: 'Orange (#FF9500)' },
        { value: 'blue', label: 'Blue (#38BDF8)' },
        { value: 'white', label: 'White (#FFFFFF)' },
        { value: 'black', label: 'Black (#000000)' },
      ],
    },
  },
  osd_annotator: {
    prefix: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'VAL:',
      options: [
        { value: 'VAL:', label: 'VAL: (Default)' },
        { value: 'CNT:', label: 'CNT:' },
        { value: 'ID:', label: 'ID:' },
        { value: 'CLS:', label: 'CLS:' },
        { value: 'POS:', label: 'POS:' },
        { value: 'ERR:', label: 'ERR:' },
        { value: 'FPS:', label: 'FPS:' },
        { value: '', label: '(No Prefix)' },
      ],
    },
    drawMode: {
      valueType: 'string',
      options: [
        { value: 'box', label: 'Bounding Box (Rectangle)' },
        { value: 'corners', label: 'Corner Brackets (HUD)' },
        { value: 'center', label: 'Center Crosshair Dot' },
        { value: 'label_only', label: 'Label Text Only' },
      ],
    },
    boxColor: {
      valueType: 'string',
      options: [
        { value: 'green', label: 'Green (#00FF00)' },
        { value: 'cyan', label: 'Cyan (#00FFFF)' },
        { value: 'yellow', label: 'Yellow (#FFFF00)' },
        { value: 'red', label: 'Red (#FF3B30)' },
        { value: 'orange', label: 'Orange (#FF9500)' },
        { value: 'white', label: 'White (#FFFFFF)' },
      ],
    },
  },
  custom_drawing: {
    canvasWidth: {
      valueType: 'number',
      options: [
        { value: 160, label: '160 px (ST7735 / QQVGA)' },
        { value: 240, label: '240 px (ST7789)' },
        { value: 320, label: '320 px (QVGA)' },
      ],
    },
    canvasHeight: {
      valueType: 'number',
      options: [
        { value: 80, label: '80 px (ST7735 Landscape)' },
        { value: 120, label: '120 px (QQVGA)' },
        { value: 240, label: '240 px (QVGA / ST7789)' },
      ],
    },
  },
  sd_card_storage: {
    filepath: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/capture.jpg',
      options: [
        { value: '/sd/capture.jpg', label: '/sd/capture.jpg (Default)' },
        { value: '/sd/snapshot.jpg', label: '/sd/snapshot.jpg' },
        { value: '/sd/alert.jpg', label: '/sd/alert.jpg' },
        { value: '/sd/defect.jpg', label: '/sd/defect.jpg' },
        { value: '/flash/capture.jpg', label: '/flash/capture.jpg (Flash)' },
      ],
    },
    quality: {
      valueType: 'number',
      allowCustom: true,
      min: 10,
      max: 100,
      step: 5,
      options: JPEG_QUALITY_OPTIONS,
    },
  },
  mjpeg_recorder: {
    filepath: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/clip.mjpeg',
      options: [
        { value: '/sd/clip.mjpeg', label: '/sd/clip.mjpeg (Default)' },
        { value: '/sd/event.mjpeg', label: '/sd/event.mjpeg' },
        { value: '/sd/motion.mjpeg', label: '/sd/motion.mjpeg' },
        { value: '/sd/timelapse.mjpeg', label: '/sd/timelapse.mjpeg' },
      ],
    },
    quality: {
      valueType: 'number',
      allowCustom: true,
      min: 10,
      max: 100,
      step: 5,
      options: JPEG_QUALITY_OPTIONS,
    },
    maxFrames: {
      valueType: 'number',
      allowCustom: true,
      min: 10,
      max: 10000,
      step: 30,
      options: [
        { value: 60, label: '60 frames (~3 s)' },
        { value: 120, label: '120 frames (~6 s)' },
        { value: 240, label: '240 frames (~12 s)' },
        { value: 300, label: '300 frames (~15 s — Default)' },
        { value: 600, label: '600 frames (~30 s)' },
        { value: 1200, label: '1,200 frames (~1 min)' },
        { value: 3000, label: '3,000 frames (~2.5 min)' },
      ],
    },
  },
  sd_card_mount: {
    logCsv: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '/sd/telemetry.csv',
      options: [
        { value: '/sd/telemetry.csv', label: '/sd/telemetry.csv (Default)' },
        { value: '/sd/events.csv', label: '/sd/events.csv' },
        { value: '/sd/detections.csv', label: '/sd/detections.csv' },
        { value: '/sd/sensor_log.csv', label: '/sd/sensor_log.csv' },
        { value: '/flash/telemetry.csv', label: '/flash/telemetry.csv (Flash)' },
      ],
    },
  },
  usb_vcp_debug: {
    baudRate: {
      valueType: 'number',
      options: SERIAL_BAUD_OPTIONS,
    },
  },
  uart_serial: {
    bus: {
      valueType: 'number',
      options: [
        { value: 1, label: 'UART 1 (PA9 TX / PA10 RX)' },
        { value: 2, label: 'UART 2 (PD5 TX / PD6 RX)' },
        { value: 3, label: 'UART 3 (PD8 TX / PD9 RX — Default)' },
        { value: 4, label: 'UART 4 (PA0 TX / PA1 RX)' },
        { value: 7, label: 'UART 7 (PE7 RX / PE8 TX)' },
      ],
    },
    baudRate: {
      valueType: 'number',
      options: SERIAL_BAUD_OPTIONS,
    },
    timeoutMs: {
      valueType: 'number',
      allowCustom: true,
      min: 1,
      max: 5000,
      step: 5,
      options: [
        { value: 5, label: '5 ms (Low Latency)' },
        { value: 10, label: '10 ms' },
        { value: 20, label: '20 ms (Default)' },
        { value: 50, label: '50 ms' },
        { value: 100, label: '100 ms' },
        { value: 250, label: '250 ms' },
        { value: 500, label: '500 ms' },
        { value: 1000, label: '1000 ms (1 s)' },
      ],
    },
  },
  i2c_sensor: {
    bus: {
      valueType: 'number',
      options: [
        { value: 1, label: 'I2C 1 (PB8 SCL / PB9 SDA — Default)' },
        { value: 2, label: 'I2C 2 (PB10 SCL / PB11 SDA)' },
        { value: 4, label: 'I2C 4 (PD12 SCL / PD13 SDA)' },
      ],
    },
    address: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '0x3C',
      options: [
        { value: '0x3C', label: '0x3C (OLED SSD1306 / Default)' },
        { value: '0x3D', label: '0x3D (OLED SSD1306 Alt)' },
        { value: '0x68', label: '0x68 (MPU6050 IMU / DS3231 RTC)' },
        { value: '0x69', label: '0x69 (MPU6050 / BMI160 Alt)' },
        { value: '0x29', label: '0x29 (VL53L0X / VL53L1X ToF)' },
        { value: '0x76', label: '0x76 (BMP280 / BME280)' },
        { value: '0x77', label: '0x77 (BME280 / BMP180 Alt)' },
        { value: '0x48', label: '0x48 (ADS1115 ADC / TMP102)' },
        { value: '0x20', label: '0x20 (PCF8574 I/O Expander)' },
        { value: '0x27', label: '0x27 (16x2 / 20x4 I2C LCD)' },
        { value: '0x40', label: '0x40 (PCA9685 PWM / INA219)' },
        { value: '0x53', label: '0x53 (ADXL345 Accelerometer)' },
        { value: '0x5A', label: '0x5A (MLX90614 IR Temp)' },
        { value: '0x33', label: '0x33 (MLX90640 Thermal Cam)' },
        { value: '0x1E', label: '0x1E (HMC5883L Compass)' },
      ],
    },
    freqHz: {
      valueType: 'number',
      options: [
        { value: 100000, label: '100 kHz (Standard Mode)' },
        { value: 400000, label: '400 kHz (Fast Mode — Default)' },
        { value: 1000000, label: '1 MHz (Fast Mode Plus)' },
      ],
    },
  },
  spi_device: {
    bus: {
      valueType: 'number',
      options: [
        { value: 1, label: 'SPI 1 (PA5 SCK / PB4 MISO / PB5 MOSI)' },
        { value: 2, label: 'SPI 2 (PB13–PB15 — Default)' },
        { value: 4, label: 'SPI 4 (PE11–PE14 / Onboard TFT)' },
      ],
    },
    baudRate: {
      valueType: 'number',
      options: [
        { value: 1000000, label: '1 MHz' },
        { value: 2000000, label: '2 MHz' },
        { value: 4000000, label: '4 MHz' },
        { value: 8000000, label: '8 MHz' },
        { value: 12000000, label: '12 MHz (Default)' },
        { value: 24000000, label: '24 MHz' },
        { value: 48000000, label: '48 MHz (Max High-Speed)' },
      ],
    },
  },
  can_bus: {
    bus: {
      valueType: 'number',
      options: [
        { value: 1, label: 'FDCAN 1 (PD0 RX / PD1 TX — Default)' },
        { value: 2, label: 'FDCAN 2 (PB12 RX / PB13 TX)' },
      ],
    },
    canId: {
      valueType: 'string',
      allowCustom: true,
      placeholder: '0x123',
      options: [
        { value: '0x100', label: '0x100 (Standard Telemetry)' },
        { value: '0x123', label: '0x123 (Default CAN ID)' },
        { value: '0x180', label: '0x180 (Optical Flow / Nav)' },
        { value: '0x200', label: '0x200 (Control Command)' },
        { value: '0x210', label: '0x210 (AprilTag 6-DoF Pose)' },
        { value: '0x300', label: '0x300 (Sensor Node A)' },
        { value: '0x301', label: '0x301 (Sensor Fusion Bench)' },
        { value: '0x400', label: '0x400 (Diagnostics)' },
      ],
    },
    baudRate: {
      valueType: 'number',
      options: [
        { value: 125000, label: '125 kbps (Long Distance)' },
        { value: 250000, label: '250 kbps (J1939 / Industrial)' },
        { value: 500000, label: '500 kbps (Automotive — Default)' },
        { value: 1000000, label: '1 Mbps (High-Speed CAN)' },
      ],
    },
  },
  push_button: {
    debounceMs: {
      valueType: 'number',
      allowCustom: true,
      min: 0,
      max: 1000,
      step: 5,
      options: [
        { value: 0, label: '0 ms (No Debounce)' },
        { value: 10, label: '10 ms (Fast Switch)' },
        { value: 20, label: '20 ms' },
        { value: 30, label: '30 ms (Tactile K1 — Default)' },
        { value: 50, label: '50 ms (Mechanical)' },
        { value: 100, label: '100 ms (Heavy)' },
        { value: 200, label: '200 ms' },
      ],
    },
  },
  pwm_buzzer: {
    timer: {
      valueType: 'number',
      options: PWM_TIMER_OPTIONS,
    },
    channel: {
      valueType: 'number',
      options: PWM_CHANNEL_OPTIONS,
    },
    freqHz: {
      valueType: 'number',
      allowCustom: true,
      min: 100,
      max: 20000,
      step: 100,
      options: [
        { value: 500, label: '500 Hz (Low Tone)' },
        { value: 1000, label: '1000 Hz (1 kHz Beep)' },
        { value: 1500, label: '1500 Hz (Mid Alert)' },
        { value: 2000, label: '2000 Hz (2 kHz Alert)' },
        { value: 2200, label: '2200 Hz (Intrusion Alarm)' },
        { value: 2400, label: '2400 Hz (Piezo Resonant — Default)' },
        { value: 2600, label: '2600 Hz (Counter Tick)' },
        { value: 2700, label: '2700 Hz (Passive Piezo)' },
        { value: 3100, label: '3100 Hz (Scanner Chime)' },
        { value: 4000, label: '4000 Hz (4 kHz High Piezo)' },
      ],
    },
    dutyPct: {
      valueType: 'number',
      allowCustom: true,
      min: 0,
      max: 100,
      step: 5,
      options: [
        { value: 0, label: '0% (Muted)' },
        { value: 10, label: '10% (Quiet)' },
        { value: 25, label: '25% (Low)' },
        { value: 50, label: '50% (Max Volume — Default)' },
        { value: 75, label: '75% (High Duty)' },
        { value: 100, label: '100% (DC High)' },
      ],
    },
  },
  servo_controller: {
    timer: {
      valueType: 'number',
      options: PWM_TIMER_OPTIONS,
    },
    channel: {
      valueType: 'number',
      options: PWM_CHANNEL_OPTIONS,
    },
    minDeg: {
      valueType: 'number',
      allowCustom: true,
      min: -180,
      max: 180,
      step: 5,
      options: [
        { value: -90, label: '-90° (Standard — Default)' },
        { value: -60, label: '-60°' },
        { value: -45, label: '-45°' },
        { value: 0, label: '0° (0–180° Servo)' },
      ],
    },
    maxDeg: {
      valueType: 'number',
      allowCustom: true,
      min: -180,
      max: 180,
      step: 5,
      options: [
        { value: 45, label: '45°' },
        { value: 60, label: '60°' },
        { value: 90, label: '90° (Standard — Default)' },
        { value: 180, label: '180° (Full Sweep)' },
      ],
    },
  },
  gpio_pin: {
    mode: {
      valueType: 'string',
      options: [
        { value: 'OUT_PP', label: 'OUT_PP (Push-Pull Digital Output)' },
        { value: 'OUT_OD', label: 'OUT_OD (Open-Drain Output)' },
        { value: 'IN', label: 'IN (Digital Input)' },
      ],
    },
  },
  dac_output: {
    channel: {
      valueType: 'number',
      options: [
        { value: 2, label: 'CH 2 — PA5 (DAC1_OUT2, Free — Default)' },
        { value: 1, label: 'CH 1 — PA4 (DAC1_OUT1 / Camera HSYNC)' },
      ],
    },
  },
  decision_logic: {
    condition: {
      valueType: 'string',
      allowCustom: true,
      placeholder: 'len(detections) > 0',
      options: [
        { value: 'len(detections) > 0', label: 'Any Detection (len(detections) > 0)' },
        { value: 'len(detections) >= 2', label: '2+ Detections (len(detections) >= 2)' },
        { value: 'len(detections) >= 3', label: '3+ Detections (len(detections) >= 3)' },
        { value: 'len(detections) == 0', label: 'No Detections (len(detections) == 0)' },
        { value: 'button_pressed', label: 'Button Pressed Only (button_pressed)' },
        { value: 'len(detections) > 0 and button_pressed', label: 'Detection AND Button Pressed' },
        { value: 'frame_idx % 10 == 0', label: 'Every 10th Frame (frame_idx % 10 == 0)' },
        { value: 'True', label: 'Always Active (True)' },
        { value: 'False', label: 'Always Inactive (False)' },
      ],
    },
  },
  timer_trigger: {
    intervalMs: {
      valueType: 'number',
      allowCustom: true,
      min: 10,
      max: 3600000,
      step: 50,
      options: [
        { value: 100, label: '100 ms (10 Hz)' },
        { value: 250, label: '250 ms (4 Hz)' },
        { value: 500, label: '500 ms (2 Hz)' },
        { value: 1000, label: '1,000 ms (1 s — Default)' },
        { value: 2000, label: '2,000 ms (2 s)' },
        { value: 5000, label: '5,000 ms (5 s)' },
        { value: 10000, label: '10,000 ms (10 s)' },
        { value: 30000, label: '30,000 ms (30 s)' },
        { value: 60000, label: '60,000 ms (1 min)' },
      ],
    },
  },
  signal_latch: {
    holdMs: {
      valueType: 'number',
      allowCustom: true,
      min: 50,
      max: 60000,
      step: 100,
      options: [
        { value: 250, label: '250 ms (Short Pulse)' },
        { value: 500, label: '500 ms (0.5 s)' },
        { value: 800, label: '800 ms' },
        { value: 1000, label: '1,000 ms (1 s)' },
        { value: 1500, label: '1,500 ms (1.5 s — Default)' },
        { value: 2000, label: '2,000 ms (2 s)' },
        { value: 3000, label: '3,000 ms (3 s)' },
        { value: 4000, label: '4,000 ms (4 s)' },
        { value: 5000, label: '5,000 ms (5 s)' },
        { value: 10000, label: '10,000 ms (10 s)' },
      ],
    },
  },
};

/**
 * Sensible min/max/step constraints for remaining genuinely continuous numeric parameters.
 */
const NUMERIC_CONSTRAINTS: Record<string, NumericParamConstraint> = {
  minConfidence: { min: 0.05, max: 1.0, step: 0.05 },
  minScore: { min: 0.05, max: 1.0, step: 0.05 },
  minResponse: { min: 0.01, max: 1.0, step: 0.05 },
  bgBlendAlpha: { min: 0.01, max: 0.5, step: 0.01 },
  strength: { min: 0.5, max: 3.0, step: 0.1 },
  gamma: { min: 0.1, max: 4.0, step: 0.05 },
  contrast: { min: 0.1, max: 4.0, step: 0.05 },
  brightness: { min: -1.0, max: 1.0, step: 0.05 },
  zoom: { min: 0.2, max: 4.0, step: 0.05 },
  xRotDeg: { min: -180, max: 180, step: 1, unit: '°' },
  yRotDeg: { min: -180, max: 180, step: 1, unit: '°' },
  zRotDeg: { min: -180, max: 180, step: 1, unit: '°' },
  minDeg: { min: -180, max: 180, step: 5, unit: '°' },
  maxDeg: { min: -180, max: 180, step: 5, unit: '°' },
  dutyPct: { min: 0, max: 100, step: 5, unit: '%' },
  minVal: { min: 0, max: 255, step: 1 },
  maxVal: { min: 0, max: 255, step: 1 },
  lowThreshold: { min: 0, max: 255, step: 5 },
  highThreshold: { min: 0, max: 255, step: 5 },
  triggerThreshold: { min: 1, max: 100, step: 1 },
  matchThreshold: { min: 10, max: 100, step: 5 },
  pixelsThreshold: { min: 1, max: 20000, step: 10 },
  areaThreshold: { min: 1, max: 20000, step: 10 },
  minArea: { min: 0, max: 50000, step: 10 },
  maxDistPx: { min: 4, max: 200, step: 2, unit: 'px' },
  maxDisappeared: { min: 1, max: 200, step: 1 },
  alertThreshold: { min: 1, max: 100, step: 1 },
  scaleVector: { min: 0.5, max: 20, step: 0.5 },
  mergeDistance: { min: 0, max: 50, step: 1, unit: 'px' },
  maxThetaDiff: { min: 1, max: 90, step: 1, unit: '°' },
  rMin: { min: 2, max: 120, step: 1, unit: 'px' },
  rMax: { min: 4, max: 200, step: 1, unit: 'px' },
  fx: { min: 10, max: 1000, step: 5 },
  fy: { min: 10, max: 1000, step: 5 },
  tagSizeMm: { min: 5, max: 1000, step: 5, unit: 'mm' },
  maxDistance: { min: 500, max: 25000, step: 250 },
  kp: { min: 0, max: 20, step: 0.05 },
  ki: { min: 0, max: 10, step: 0.01 },
  kd: { min: 0, max: 10, step: 0.01 },
  setpoint: { min: -10000, max: 10000, step: 1 },
  outLimit: { min: 1, max: 5000, step: 5 },
  x1: { min: 0, max: 640, step: 1, unit: 'px' },
  y1: { min: 0, max: 480, step: 1, unit: 'px' },
  x2: { min: 0, max: 640, step: 1, unit: 'px' },
  y2: { min: 0, max: 480, step: 1, unit: 'px' },
  x: { min: 0, max: 640, step: 1, unit: 'px' },
  y: { min: 0, max: 480, step: 1, unit: 'px' },
  textX: { min: 0, max: 320, step: 1, unit: 'px' },
  textY: { min: 0, max: 240, step: 1, unit: 'px' },
  shapeX: { min: 0, max: 320, step: 1, unit: 'px' },
  shapeY: { min: 0, max: 240, step: 1, unit: 'px' },
  shapeW: { min: 1, max: 320, step: 1, unit: 'px' },
  shapeH: { min: 1, max: 240, step: 1, unit: 'px' },
};

const NODE_SCOPED_NUMERIC_CONSTRAINTS: Record<string, Record<string, NumericParamConstraint>> = {
  object_detection: { threshold: { min: 0.05, max: 1.0, step: 0.05 } },
  face_detection: { threshold: { min: 0.1, max: 1.0, step: 0.05 } },
  template_matching: { threshold: { min: 0.1, max: 1.0, step: 0.05 } },
  semantic_segmentation: { threshold: { min: 0, max: 255, step: 5 } },
  keypoint_tracker: { threshold: { min: 1, max: 100, step: 1 } },
  find_lines: { threshold: { min: 100, max: 20000, step: 100 } },
  find_circles: { threshold: { min: 500, max: 20000, step: 250 } },
  find_rects: { threshold: { min: 1000, max: 100000, step: 500 } },
  threshold_comparator: {
    threshold: { step: 0.5 },
    hysteresis: { min: 0, step: 0.1 },
  },
};

export function getParamSelectSpec(nodeType: string, key: string): SelectParamSpec | undefined {
  return NODE_SCOPED_PARAM_SELECTS[nodeType]?.[key] ?? GLOBAL_PARAM_SELECTS[key];
}

export function getNumericParamConstraint(
  nodeType: string,
  key: string
): NumericParamConstraint | undefined {
  return NODE_SCOPED_NUMERIC_CONSTRAINTS[nodeType]?.[key] ?? NUMERIC_CONSTRAINTS[key];
}

/**
 * Returns a short explanation when a parameter is ignored under the block's currently selected mode
 * (e.g. `strength` when `image_preprocessor.filter !== 'lens_corr'`), or null if active.
 */
export function getParamInactiveReason(
  nodeType: string,
  key: string,
  params: Record<string, string | number | boolean>
): string | null {
  if (nodeType === 'face_detection' && String(params.engine) === 'fomo_face_detection') {
    if (key === 'stages' || key === 'scaleFactor') return 'Haar mode only';
  }
  if (nodeType === 'image_preprocessor' && key === 'strength' && String(params.filter) !== 'lens_corr') {
    return 'lens_corr only';
  }
  if (nodeType === 'spatial_filter') {
    const method = String(params.method);
    if (key === 'unsharp' && method !== 'gaussian') return 'gaussian only';
    if (key === 'kernelSize' && method === 'cartoon') return 'Unused in cartoon';
  }
  if (nodeType === 'find_lines' && String(params.mode) === 'lines') {
    if (key === 'mergeDistance' || key === 'maxThetaDiff') return 'line_segments only';
  }
  if (nodeType === 'lcd_display' && String(params.drawShape ?? 'none') === 'none') {
    if (['shapeX', 'shapeY', 'shapeW', 'shapeH', 'shapeColor'].includes(key)) {
      return 'drawShape is none';
    }
  }
  if (nodeType === 'lcd_display' && ['circle', 'cross'].includes(String(params.drawShape ?? 'none'))) {
    if (key === 'shapeH') return 'Unused for circle/cross';
  }
  return null;
}

/**
 * Returns a mismatch warning when a PWM block's timer/channel diverges from the selected STM32H743 pin.
 */
export function getPwmPinMismatchWarning(
  nodeType: string,
  params: Record<string, string | number | boolean>
): string | null {
  if (nodeType !== 'pwm_buzzer' && nodeType !== 'servo_controller') return null;
  const pin = typeof params.pin === 'string' ? params.pin.trim().toUpperCase() : '';
  const mapping = STM32H743_PWM_PIN_MAP[pin];
  if (!mapping) return null;
  const curTim = Number(params.timer);
  const curCh = Number(params.channel);
  if (curTim !== mapping.timer || curCh !== mapping.channel) {
    return `Pin ${pin} maps to ${mapping.afLabel}, not TIM${curTim}_CH${curCh}. Re-select the pin to auto-sync.`;
  }
  return null;
}

/**
 * Returns STM32H743 pin dropdown options filtered by the block's hardware capability:
 * - `adc_input`: strictly real STM32H743 ADC1/2/3-capable pins
 * - `pwm_buzzer` / `servo_controller`: strictly real STM32H743 TIMx PWM-capable pins
 * - `onboard_led` / `push_button` / `gpio_pin`: all valid STM32H743 GPIO pins (recommended first)
 */
export function getPinOptionsForNode(
  nodeType: string,
  pins: Stm32PinConfig[],
  currentPin?: string
): SelectOption[] {
  const gpioPins = pins
    .filter((p) => /^P[A-K]\d{1,2}$/.test(p.portName))
    .sort((a, b) => a.portName.localeCompare(b.portName, undefined, { numeric: true }));

  const pinByName = new Map<string, Stm32PinConfig>();
  gpioPins.forEach((p) => pinByName.set(p.portName, p));

  let options: SelectOption[] = [];

  if (nodeType === 'adc_input') {
    options = Object.entries(STM32H743_ADC_PIN_LABELS).map(([port, desc]) => ({
      value: port,
      label: `${port} — ${desc}`,
    }));
  } else if (nodeType === 'pwm_buzzer' || nodeType === 'servo_controller') {
    options = Object.entries(STM32H743_PWM_PIN_MAP).map(([port, mapping]) => ({
      value: port,
      label: `${port} — ${mapping.afLabel}`,
    }));
  } else {
    const preferredOrder =
      nodeType === 'onboard_led'
        ? ['PE3', 'PD10', 'PE15', 'PC0', 'PC1', 'PB0', 'PA1']
        : nodeType === 'push_button'
          ? ['PC13', 'PD10', 'PE15', 'PA0', 'PC0', 'PC1']
          : ['PD10', 'PE15', 'PE3', 'PC13', 'PC0', 'PC1', 'PC2', 'PC3', 'PC4', 'PC5', 'PA1', 'PA2', 'PA3', 'PB0'];

    const preferredSet = new Set(preferredOrder);
    const orderedPins = [
      ...preferredOrder.map((name) => pinByName.get(name)).filter((p): p is Stm32PinConfig => Boolean(p)),
      ...gpioPins.filter((p) => !preferredSet.has(p.portName)),
    ];

    const RESERVED_RE = /^(DCMI_|SD_|USB_|QSPI_|LCD_|SWO|SWD)/i;
    options = orderedPins.map((p) => {
      const suffix = RESERVED_RE.test(p.activeFunction)
        ? `${p.activeFunction} [Bus]`
        : p.activeFunction === 'Unassigned'
          ? 'Free GPIO'
          : p.activeFunction;
      return {
        value: p.portName,
        label: `${p.portName} — ${suffix}`,
      };
    });
  }

  const normalizedCurrent = currentPin?.trim().toUpperCase();
  if (normalizedCurrent && !options.some((o) => String(o.value).toUpperCase() === normalizedCurrent)) {
    const cfg = pinByName.get(normalizedCurrent);
    options = [
      {
        value: normalizedCurrent,
        label: cfg ? `${normalizedCurrent} — ${cfg.activeFunction}` : normalizedCurrent,
      },
      ...options,
    ];
  }

  return options;
}

/**
 * Resolves automatic hardware pin & peripheral synchronization when a user changes
 * a hardware-bound parameter (pin, bus, spiBus, channel) on STM32H743.
 */
export function resolveSyncedNodeUpdates(
  nodeType: string,
  key: string,
  value: string | number | boolean
): { extraParams?: Record<string, string | number | boolean>; boundPins?: string[] } {
  if (key === 'pin' && typeof value === 'string' && /^P[A-K]\d{1,2}$/i.test(value.trim())) {
    const pin = value.trim().toUpperCase();
    if (nodeType === 'pwm_buzzer' || nodeType === 'servo_controller') {
      const pwmMap = STM32H743_PWM_PIN_MAP[pin];
      if (pwmMap) {
        return {
          boundPins: [pin],
          extraParams: { timer: pwmMap.timer, channel: pwmMap.channel },
        };
      }
    }
    return { boundPins: [pin] };
  }

  if (key === 'bus') {
    const busNum = Number(value);
    if (nodeType === 'uart_serial' && UART_BUS_PINS[busNum]) {
      return { boundPins: UART_BUS_PINS[busNum] };
    }
    if (nodeType === 'i2c_sensor' && I2C_BUS_PINS[busNum]) {
      return { boundPins: I2C_BUS_PINS[busNum] };
    }
    if (nodeType === 'spi_device' && SPI_BUS_PINS[busNum]) {
      return { boundPins: SPI_BUS_PINS[busNum] };
    }
    if (nodeType === 'can_bus' && CAN_BUS_PINS[busNum]) {
      return { boundPins: CAN_BUS_PINS[busNum] };
    }
  }

  if (key === 'spiBus' && nodeType === 'lcd_display' && typeof value === 'string') {
    const pinsForBus = LCD_SPI_BUS_PINS[value];
    if (pinsForBus) return { boundPins: pinsForBus };
  }

  if (key === 'channel' && nodeType === 'dac_output') {
    return { boundPins: [Number(value) === 1 ? 'PA4' : 'PA5'] };
  }

  return {};
}
