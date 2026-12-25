import {
  AiEdgeSpec,
  AiNodeSpec,
  materializeAiFlowGraph,
} from '../ai/studioKnowledge';
import { NODE_LIBRARY_CATALOG } from './nodeCatalog';
import { FlowEdge, FlowNode, PinCategory, Stm32PinConfig } from '../types/studio';

export type PresetCategory =
  | 'AI & Vision'
  | 'Tracking & Analytics'
  | 'Robotics & Control'
  | 'Industrial Inspection'
  | 'Security & Logging'
  | 'Hardware & Peripherals';

export interface PresetPinOverride {
  pinId: string;
  activeFunction: string;
  category: PinCategory;
}

export interface ProjectPreset {
  id: string;
  number: number;
  name: string;
  category: PresetCategory;
  description: string;
  hardwareNotes: string;
  nodes: AiNodeSpec[];
  edges: AiEdgeSpec[];
  pinOverrides?: PresetPinOverride[];
}

/**
 * 21 Production OpenMV v4.4.1 / WeAct STM32H743VIT6 Preset Projects.
 * Collectively covers 100% (56 / 56) of all compilable blocks in NODE_LIBRARY_CATALOG.
 */
export const PROJECT_PRESETS: ProjectPreset[] = [
  // 01
  {
    id: 'preset_01_camera_to_lcd',
    number: 1,
    name: 'Simple Camera to 0.96" LCD',
    category: 'AI & Vision',
    description:
      'Demo default minimal: streaming langsung kamera DCMI (QQVGA RGB565) ke layar 0.96" ST7735 SPI4 (type=2, PE10 Active-LOW) dengan kalibrasi penuh ISP OV7670 (0x76: 24MHz PLL, 16x AGC, Black-Sun OFF, Gamma ON).',
    hardwareNotes: 'OV7670/OV5640 DCMI (QQVGA RGB565) · 0.96" ST7735 SPI4 (type=2, PE10)',
    nodes: [
      {
        id: 'cam',
        nodeType: 'camera_input',
        params: {
          sensor: 'OV7670',
          framesize: 'QQVGA',
          pixformat: 'RGB565',
          autoGain: true,
          autoWhitebal: true,
          colorFix: 'ov7670_isp_clean',
        },
      },
      {
        id: 'lcd',
        nodeType: 'lcd_display',
        params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1, bgr: true, backlight: true },
      },
    ],
    edges: [{ sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'lcd', targetPortId: 'image' }],
  },

  // 02
  {
    id: 'preset_02_smart_tflite_inspector',
    number: 2,
    name: 'Smart Edge TFLite Inspector',
    category: 'AI & Vision',
    description:
      'Pipeline lengkap AI inspection: akuisisi kamera, koreksi lensa, inferensi TFLite Micro, decision logic dengan tombol K1, tampilan ST7735 (type=2), logger SD Card & alarm PWM.',
    hardwareNotes: 'OV7670/OV5640 DCMI · ST7735 SPI4 · SDMMC1 · Key K1 (PC13) · Buzzer (PB13)',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV7670', framesize: 'QQVGA', pixformat: 'RGB565', colorFix: 'ov7670_isp_clean' } },
      { id: 'preproc', nodeType: 'image_preprocessor', params: { filter: 'lens_corr', strength: 1.4, grayscale: false } },
      { id: 'tflite', nodeType: 'tflite_inference', params: { model: 'trained.tflite', minConfidence: 0.7, labels: 'labels.txt' } },
      { id: 'btn_k1', nodeType: 'push_button', params: { pin: 'PC13', pullMode: 'PULL_DOWN', triggerMode: 'momentary', debounceMs: 30 } },
      { id: 'logic', nodeType: 'decision_logic', params: { condition: 'len(detections) > 0', minArea: 120, alertOnMatch: true } },
      { id: 'draw', nodeType: 'custom_drawing', params: { canvasWidth: 160, canvasHeight: 80, bgColor: '#000000', bgTransparent: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1, bgr: true, bgColor: 'black', backlight: true } },
      { id: 'sd_img', nodeType: 'sd_card_storage', params: { filepath: '/sd/capture.jpg', quality: 85 } },
      { id: 'sd_csv', nodeType: 'sd_card_mount', params: { mountPoint: '/sd', logCsv: '/sd/telemetry.csv' } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
      { id: 'buzzer', nodeType: 'pwm_buzzer', params: { pin: 'PB13', timer: 1, freqHz: 2400, dutyPct: 50 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'preproc', targetPortId: 'image' },
      { sourceNodeId: 'preproc', sourcePortId: 'image', targetNodeId: 'tflite', targetPortId: 'image' },
      { sourceNodeId: 'preproc', sourcePortId: 'image', targetNodeId: 'logic', targetPortId: 'image' },
      { sourceNodeId: 'tflite', sourcePortId: 'detections', targetNodeId: 'logic', targetPortId: 'detections' },
      { sourceNodeId: 'btn_k1', sourcePortId: 'pressed', targetNodeId: 'logic', targetPortId: 'button' },
      { sourceNodeId: 'tflite', sourcePortId: 'annotated', targetNodeId: 'draw', targetPortId: 'image' },
      { sourceNodeId: 'logic', sourcePortId: 'display_out', targetNodeId: 'draw', targetPortId: 'label' },
      { sourceNodeId: 'draw', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'lcd', sourcePortId: 'frame_out', targetNodeId: 'sd_img', targetPortId: 'image' },
      { sourceNodeId: 'logic', sourcePortId: 'sd_log', targetNodeId: 'sd_img', targetPortId: 'trigger' },
      { sourceNodeId: 'logic', sourcePortId: 'sd_log', targetNodeId: 'sd_csv', targetPortId: 'log_data' },
      { sourceNodeId: 'logic', sourcePortId: 'vcp_tx', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'logic', sourcePortId: 'alarm_out', targetNodeId: 'buzzer', targetPortId: 'enable' },
    ],
  },

  // 03
  {
    id: 'preset_02_fomo_counting_line',
    number: 3,
    name: 'Conveyor & Traffic FOMO Counting Line',
    category: 'Tracking & Analytics',
    description:
      'Deteksi objek Edge Impulse FOMO (96x96 INT8) dilanjutkan Centroid Multi-ID Tracker dan garis tripwire bi-directional untuk menghitung objek masuk/keluar secara real-time.',
    hardwareNotes: 'QQVGA -> 96x96 Crop · CMSIS-NN FOMO · ST7735 · MicroSD CSV · Buzzer',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'crop', nodeType: 'crop_resize', params: { width: 96, height: 96, roi: '0,0,160,120', keepAspect: true } },
      { id: 'fomo', nodeType: 'object_detection', params: { model: '/sd/fomo_96x96.tflite', threshold: 0.6, labels: 'bg,item' } },
      { id: 'tracker', nodeType: 'object_tracker', params: { maxDistPx: 28, maxDisappeared: 10, drawTrails: true } },
      { id: 'line', nodeType: 'counting_line', params: { x1: 8, y1: 48, x2: 88, y2: 48, direction: 'BOTH', drawHud: true } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'CNT:', x: 4, y: 4, showFps: true, showCrosshair: false } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
      { id: 'sd_csv', nodeType: 'sd_card_mount', params: { mountPoint: '/sd', logCsv: '/sd/counts.csv' } },
      { id: 'buzzer', nodeType: 'pwm_buzzer', params: { pin: 'PB13', timer: 1, freqHz: 2600, dutyPct: 45 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'crop', targetPortId: 'image' },
      { sourceNodeId: 'crop', sourcePortId: 'image', targetNodeId: 'fomo', targetPortId: 'image' },
      { sourceNodeId: 'fomo', sourcePortId: 'annotated', targetNodeId: 'tracker', targetPortId: 'image' },
      { sourceNodeId: 'fomo', sourcePortId: 'detections', targetNodeId: 'tracker', targetPortId: 'detections' },
      { sourceNodeId: 'tracker', sourcePortId: 'annotated', targetNodeId: 'line', targetPortId: 'image' },
      { sourceNodeId: 'tracker', sourcePortId: 'tracks', targetNodeId: 'line', targetPortId: 'tracks' },
      { sourceNodeId: 'line', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'line', sourcePortId: 'total', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'line', sourcePortId: 'stats', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'line', sourcePortId: 'stats', targetNodeId: 'sd_csv', targetPortId: 'log_data' },
      { sourceNodeId: 'line', sourcePortId: 'crossed', targetNodeId: 'buzzer', targetPortId: 'enable' },
    ],
  },

  // 04
  {
    id: 'preset_03_polygon_intrusion_zone',
    number: 4,
    name: 'Restricted Polygon Zone Intrusion Alert',
    category: 'Tracking & Analytics',
    description:
      'Memantau area terlarang berbentuk poligon (ray-casting ROI). Ketika objek terdeteksi masuk zona, Signal Latch menahan alarm buzzer, menyalakan LED PE3, dan menyimpan bukti JPG.',
    hardwareNotes: 'OV5640 · Polygon Ray-Cast · Signal Latch 2000ms · LED PE3 · Buzzer PB13 · SD',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'preproc', nodeType: 'image_preprocessor', params: { filter: 'lens_corr', strength: 1.3, grayscale: false } },
      { id: 'fomo', nodeType: 'object_detection', params: { model: '/sd/intruder_fomo.tflite', threshold: 0.55, labels: 'bg,person' } },
      { id: 'poly', nodeType: 'polygon_zone', params: { points: '25,18;135,18;148,105;12,105', alertThreshold: 1, drawPolygon: true } },
      { id: 'latch', nodeType: 'signal_latch', params: { holdMs: 2000 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'buzzer', nodeType: 'pwm_buzzer', params: { pin: 'PB13', timer: 1, freqHz: 2200, dutyPct: 60 } },
      { id: 'sd_img', nodeType: 'sd_card_storage', params: { filepath: '/sd/intrusion.jpg', quality: 90 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'preproc', targetPortId: 'image' },
      { sourceNodeId: 'preproc', sourcePortId: 'image', targetNodeId: 'fomo', targetPortId: 'image' },
      { sourceNodeId: 'fomo', sourcePortId: 'annotated', targetNodeId: 'poly', targetPortId: 'image' },
      { sourceNodeId: 'fomo', sourcePortId: 'detections', targetNodeId: 'poly', targetPortId: 'detections' },
      { sourceNodeId: 'poly', sourcePortId: 'intrusion', targetNodeId: 'latch', targetPortId: 'trigger' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'buzzer', targetPortId: 'enable' },
      { sourceNodeId: 'poly', sourcePortId: 'annotated', targetNodeId: 'sd_img', targetPortId: 'image' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'sd_img', targetPortId: 'trigger' },
      { sourceNodeId: 'poly', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
  },

  // 05
  {
    id: 'preset_04_face_recognition_access',
    number: 5,
    name: 'Biometric Face Detection & LBP Access Control',
    category: 'AI & Vision',
    description:
      'Sistem akses wajah offline di STM32H743: kamera GRAYSCALE + CLAHE contrast, deteksi wajah HaarCascade, pencocokan descriptor LBP dari database /sd/faces, dan output relay GPIO.',
    hardwareNotes: 'GRAYSCALE · HaarCascade + LBP (/sd/faces) · ST7735 · GPIO Relay PD10',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'tone', nodeType: 'color_gamma_corr', params: { gamma: 1.0, contrast: 1.2, brightness: 0.0, adaptiveHistEq: true } },
      { id: 'fdet', nodeType: 'face_detection', params: { engine: 'haar_frontalface', threshold: 0.75, scaleFactor: 1.25, stages: 25 } },
      { id: 'frec', nodeType: 'face_recognition', params: { dbDir: '/sd/faces', subjects: 's1,s2,s3', samplesPerSubject: 5, maxDistance: 5000 } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'ID:', x: 4, y: 4, showFps: true, showCrosshair: false } },
      { id: 'cmp', nodeType: 'threshold_comparator', params: { operator: '<', threshold: 4500, hysteresis: 200 } },
      { id: 'relay', nodeType: 'gpio_pin', params: { pin: 'PD10', mode: 'OUT_PP' } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'tone', targetPortId: 'image' },
      { sourceNodeId: 'tone', sourcePortId: 'image', targetNodeId: 'fdet', targetPortId: 'image' },
      { sourceNodeId: 'fdet', sourcePortId: 'annotated', targetNodeId: 'frec', targetPortId: 'image' },
      { sourceNodeId: 'fdet', sourcePortId: 'faces', targetNodeId: 'frec', targetPortId: 'faces' },
      { sourceNodeId: 'frec', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'frec', sourcePortId: 'identity', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'frec', sourcePortId: 'distance', targetNodeId: 'cmp', targetPortId: 'value' },
      { sourceNodeId: 'cmp', sourcePortId: 'triggered', targetNodeId: 'relay', targetPortId: 'level' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'frec', sourcePortId: 'identity', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
    pinOverrides: [{ pinId: 'PD10', activeFunction: 'GPIO_Output', category: 'gpio' }],
  },

  // 06
  {
    id: 'preset_05_pose_estimation_skeleton',
    number: 6,
    name: 'Real-Time MoveNet 17-Keypoint Pose Estimation',
    category: 'AI & Vision',
    description:
      'Estimasi pose tubuh manusia 17-keypoint menggunakan TFLite INT8 MoveNet pada STM32H743, menggambar skeleton overlay secara langsung dan mengirim koordinat ke UART3 & USB VCP.',
    hardwareNotes: 'Crop 96x96 · MoveNet INT8 CMSIS-NN · ST7735 · UART3 (PD8/PD9)',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'crop', nodeType: 'crop_resize', params: { width: 96, height: 96, roi: '0,0,160,120', keepAspect: true } },
      { id: 'pose', nodeType: 'pose_estimation', params: { model: '/sd/movenet_int8.tflite', minScore: 0.35, drawSkeleton: true } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'POSE', x: 4, y: 4, showFps: true, showCrosshair: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
      { id: 'uart', nodeType: 'uart_serial', params: { bus: 3, baudRate: 115200, timeoutMs: 20 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'crop', targetPortId: 'image' },
      { sourceNodeId: 'crop', sourcePortId: 'image', targetNodeId: 'pose', targetPortId: 'image' },
      { sourceNodeId: 'pose', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'pose', sourcePortId: 'keypoints', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'pose', sourcePortId: 'keypoints', targetNodeId: 'uart', targetPortId: 'tx_data' },
    ],
  },

  // 07
  {
    id: 'preset_06_industrial_classifier_qc',
    number: 7,
    name: 'Industrial Defect Image Classification (QC)',
    category: 'AI & Vision',
    description:
      'Klasifikasi kualitas produk (OK / Defect) menggunakan TFLite MobileNet setelah Gaussian denoising, dengan ambang skor otomatis ke indikator LED PE3 dan telemetri USB.',
    hardwareNotes: 'Spatial Gaussian · tf.classify INT8 · Threshold Comparator · LED PE3',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'filt', nodeType: 'spatial_filter', params: { method: 'gaussian', kernelSize: 1, unsharp: false } },
      { id: 'cls', nodeType: 'classification', params: { model: '/sd/mobilenet.tflite', labels: '/sd/labels.txt', minScore: 0.65, scaleMul: 0.8 } },
      { id: 'cmp', nodeType: 'threshold_comparator', params: { operator: '>', threshold: 0.75, hysteresis: 0.05 } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'CLS:', x: 4, y: 4, showFps: true, showCrosshair: false } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'filt', targetPortId: 'image' },
      { sourceNodeId: 'filt', sourcePortId: 'image', targetNodeId: 'cls', targetPortId: 'image' },
      { sourceNodeId: 'cls', sourcePortId: 'confidence', targetNodeId: 'cmp', targetPortId: 'value' },
      { sourceNodeId: 'cmp', sourcePortId: 'triggered', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'cls', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'cls', sourcePortId: 'class_out', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'cls', sourcePortId: 'class_out', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
  },

  // 08
  {
    id: 'preset_07_semantic_segmentation_road',
    number: 8,
    name: 'Autonomous Drivable Semantic Segmentation',
    category: 'AI & Vision',
    description:
      'Segmentasi piksel jalur kendaraan (tf.segment) diikuti pembersihan mask morfologi (open/close) dan pengiriman region area bebas hambatan ke kontroler eksternal via UART3.',
    hardwareNotes: 'Crop 96x96 · tf.segment Mask · Morphology Clean · ST7735 · UART3',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'crop', nodeType: 'crop_resize', params: { width: 96, height: 96, roi: '0,0,160,120', keepAspect: true } },
      { id: 'seg', nodeType: 'semantic_segmentation', params: { model: '/sd/seg_road.tflite', classIndex: 1, threshold: 128 } },
      { id: 'morph', nodeType: 'morphology_filter', params: { operation: 'close', kernelSize: 1, threshold: 2 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'uart', nodeType: 'uart_serial', params: { bus: 3, baudRate: 115200, timeoutMs: 20 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'crop', targetPortId: 'image' },
      { sourceNodeId: 'crop', sourcePortId: 'image', targetNodeId: 'seg', targetPortId: 'image' },
      { sourceNodeId: 'seg', sourcePortId: 'mask', targetNodeId: 'morph', targetPortId: 'image' },
      { sourceNodeId: 'morph', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'seg', sourcePortId: 'regions', targetNodeId: 'uart', targetPortId: 'tx_data' },
    ],
  },

  // 09
  {
    id: 'preset_08_person_detector_mjpeg',
    number: 9,
    name: 'Built-in Person Detector + MJPEG Event DVR',
    category: 'Security & Logging',
    description:
      'Memanfaatkan model bawaan firmware OpenMV 4.4.1 (`person_detection` Visual Wake Words) tanpa perlu file eksternal. Saat manusia terdeteksi, otomatis merekam klip video MJPEG ke MicroSD.',
    hardwareNotes: 'Built-in VWW Model · Signal Latch 4000ms · MJPEG /sd/clip.mjpeg · LED PE3',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'person', nodeType: 'person_detector', params: { builtinModel: 'person_detection', minConfidence: 0.65 } },
      { id: 'latch', nodeType: 'signal_latch', params: { holdMs: 4000 } },
      { id: 'mjpeg', nodeType: 'mjpeg_recorder', params: { filepath: '/sd/person_event.mjpeg', quality: 80, maxFrames: 300 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'person', targetPortId: 'image' },
      { sourceNodeId: 'person', sourcePortId: 'detected', targetNodeId: 'latch', targetPortId: 'trigger' },
      { sourceNodeId: 'person', sourcePortId: 'annotated', targetNodeId: 'mjpeg', targetPortId: 'image' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'mjpeg', targetPortId: 'record' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'person', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'person', sourcePortId: 'score', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
  },

  // 10
  {
    id: 'preset_09_line_follower_pid_servo',
    number: 10,
    name: 'Autonomous Line Follower (Regression + PID Servo)',
    category: 'Robotics & Control',
    description:
      'Robot pengikut garis berkecepatan tinggi: threshold biner + filter morfologi + regresi linear (`get_regression`) menuju PID Controller untuk menggerakkan servo kemudi 50Hz di PB0.',
    hardwareNotes: 'GRAYSCALE · Binary + Morph · PID Closed-Loop · Servo PB0 (TIM3_CH3)',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'bin', nodeType: 'binary_threshold', params: { minVal: 0, maxVal: 65, invert: false, zero: false } },
      { id: 'morph', nodeType: 'morphology_filter', params: { operation: 'open', kernelSize: 1, threshold: 2 } },
      { id: 'reg', nodeType: 'line_regression', params: { threshold: '0,60', robust: true } },
      { id: 'pid', nodeType: 'pid_controller', params: { kp: 0.45, ki: 0.02, kd: 0.14, setpoint: 0.0, outLimit: 60.0 } },
      { id: 'servo', nodeType: 'servo_controller', params: { pin: 'PB0', timer: 3, channel: 3, minDeg: -60, maxDeg: 60 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'uart', nodeType: 'uart_serial', params: { bus: 3, baudRate: 115200, timeoutMs: 20 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'bin', targetPortId: 'image' },
      { sourceNodeId: 'bin', sourcePortId: 'image', targetNodeId: 'morph', targetPortId: 'image' },
      { sourceNodeId: 'morph', sourcePortId: 'image', targetNodeId: 'reg', targetPortId: 'image' },
      { sourceNodeId: 'reg', sourcePortId: 'error_px', targetNodeId: 'pid', targetPortId: 'error' },
      { sourceNodeId: 'pid', sourcePortId: 'output', targetNodeId: 'servo', targetPortId: 'angle' },
      { sourceNodeId: 'reg', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'pid', sourcePortId: 'output', targetNodeId: 'uart', targetPortId: 'tx_data' },
    ],
    pinOverrides: [{ pinId: 'PB0', activeFunction: 'TIM3_CH3', category: 'system' }],
  },

  // 11
  {
    id: 'preset_10_apriltag_6dof_can',
    number: 11,
    name: 'AprilTag 6-DoF AGV Localization (CAN & UART)',
    category: 'Robotics & Control',
    description:
      'Estimasi posisi 3D dan rotasi 6-DoF marker AprilTag (TAG36H11) pasca koreksi distorsi lensa, memancarkan pose presisi melalui industrial FDCAN (PD0/PD1) dan UART3.',
    hardwareNotes: 'Lens Corr · AprilTag TAG36H11 · FDCAN1 (PD0/PD1) · UART3 · ST7735',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'preproc', nodeType: 'image_preprocessor', params: { filter: 'lens_corr', strength: 1.5, grayscale: false } },
      { id: 'tag', nodeType: 'apriltag_detector', params: { family: 'TAG36H11', fx: 120.0, fy: 120.0, tagSizeMm: 50 } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'TAG:', x: 4, y: 4, showFps: true, showCrosshair: true } },
      { id: 'can', nodeType: 'can_bus', params: { bus: 1, canId: '0x210', baudRate: 500000 } },
      { id: 'uart', nodeType: 'uart_serial', params: { bus: 3, baudRate: 115200, timeoutMs: 20 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'preproc', targetPortId: 'image' },
      { sourceNodeId: 'preproc', sourcePortId: 'image', targetNodeId: 'tag', targetPortId: 'image' },
      { sourceNodeId: 'tag', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'tag', sourcePortId: 'pose', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'tag', sourcePortId: 'pose', targetNodeId: 'can', targetPortId: 'tx_msg' },
      { sourceNodeId: 'tag', sourcePortId: 'pose', targetNodeId: 'uart', targetPortId: 'tx_data' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
  },

  // 12
  {
    id: 'preset_11_qr_barcode_scanner',
    number: 12,
    name: 'High-Speed QR & Barcode Warehouse Scanner',
    category: 'Industrial Inspection',
    description:
      'Pemindai QR Code / Barcode / DataMatrix untuk lini logistik dengan optimasi gamma/kontras, overlay hasil bacaan pada LCD ST7735, beep konfirmasi buzzer, dan kirim payload ke USB/UART.',
    hardwareNotes: 'QVGA GRAYSCALE · Gamma/Contrast · Code Scanner · Buzzer PB13 · UART3',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QVGA', pixformat: 'GRAYSCALE' } },
      { id: 'tone', nodeType: 'color_gamma_corr', params: { gamma: 0.9, contrast: 1.3, brightness: 0.0, adaptiveHistEq: true } },
      { id: 'qr', nodeType: 'code_scanner', params: { codeType: 'QRCODE', drawBox: true } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'QR:', x: 4, y: 4, showFps: true, showCrosshair: true } },
      { id: 'logic', nodeType: 'decision_logic', params: { condition: 'len(detections) > 0', minArea: 1, alertOnMatch: true } },
      { id: 'buzzer', nodeType: 'pwm_buzzer', params: { pin: 'PB13', timer: 1, freqHz: 3100, dutyPct: 40 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'TEXT' } },
      { id: 'uart', nodeType: 'uart_serial', params: { bus: 3, baudRate: 115200, timeoutMs: 20 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'tone', targetPortId: 'image' },
      { sourceNodeId: 'tone', sourcePortId: 'image', targetNodeId: 'qr', targetPortId: 'image' },
      { sourceNodeId: 'qr', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'qr', sourcePortId: 'payload', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'qr', sourcePortId: 'annotated', targetNodeId: 'logic', targetPortId: 'image' },
      { sourceNodeId: 'qr', sourcePortId: 'codes', targetNodeId: 'logic', targetPortId: 'detections' },
      { sourceNodeId: 'logic', sourcePortId: 'alarm_out', targetNodeId: 'buzzer', targetPortId: 'enable' },
      { sourceNodeId: 'logic', sourcePortId: 'sd_log', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'qr', sourcePortId: 'payload', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'qr', sourcePortId: 'payload', targetNodeId: 'uart', targetPortId: 'tx_data' },
    ],
  },

  // 13
  {
    id: 'preset_12_color_blob_sorting',
    number: 13,
    name: 'LAB Multi-Color Blob Sorter & Tracker',
    category: 'Robotics & Control',
    description:
      'Pelacakan objek warna ruang LAB secara deterministik dengan Median denoising, Multi-ID Centroid Tracker, dan aktuator ejector pneumatik via GPIO output.',
    hardwareNotes: 'RGB565 · Spatial Median · LAB Blobs · Centroid ID · GPIO Ejector PD10',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'RGB565' } },
      { id: 'filt', nodeType: 'spatial_filter', params: { method: 'median', kernelSize: 1, unsharp: false } },
      { id: 'blob', nodeType: 'blob_detector', params: { labThreshold: '30,100,15,127,15,127', pixelsThreshold: 120, areaThreshold: 120, merge: true } },
      { id: 'tracker', nodeType: 'object_tracker', params: { maxDistPx: 30, maxDisappeared: 10, drawTrails: true } },
      { id: 'logic', nodeType: 'decision_logic', params: { condition: 'len(detections) > 0', minArea: 120, alertOnMatch: true } },
      { id: 'gpio', nodeType: 'gpio_pin', params: { pin: 'PD10', mode: 'OUT_PP' } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'filt', targetPortId: 'image' },
      { sourceNodeId: 'filt', sourcePortId: 'image', targetNodeId: 'blob', targetPortId: 'image' },
      { sourceNodeId: 'blob', sourcePortId: 'annotated', targetNodeId: 'tracker', targetPortId: 'image' },
      { sourceNodeId: 'blob', sourcePortId: 'detections', targetNodeId: 'tracker', targetPortId: 'detections' },
      { sourceNodeId: 'tracker', sourcePortId: 'annotated', targetNodeId: 'logic', targetPortId: 'image' },
      { sourceNodeId: 'tracker', sourcePortId: 'tracks', targetNodeId: 'logic', targetPortId: 'detections' },
      { sourceNodeId: 'logic', sourcePortId: 'alarm_out', targetNodeId: 'gpio', targetPortId: 'level' },
      { sourceNodeId: 'tracker', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'logic', sourcePortId: 'vcp_tx', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
    pinOverrides: [{ pinId: 'PD10', activeFunction: 'GPIO_Output', category: 'gpio' }],
  },

  // 14
  {
    id: 'preset_13_drone_optical_flow',
    number: 14,
    name: 'Drone Hover Stabilization — Optical Flow',
    category: 'Robotics & Control',
    description:
      'Mengukur pergeseran vektor (dx, dy) dan kecepatan drift menggunakan Phase Correlation Optical Flow berkecepatan tinggi, memancarkan telemetri ke flight controller via FDCAN & USB.',
    hardwareNotes: 'QQVGA GRAYSCALE · Phase Correlation · FDCAN1 (PD0/PD1) · Threshold Alert',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'flow', nodeType: 'optical_flow', params: { minResponse: 0.1, scaleVector: 4.0 } },
      { id: 'cmp', nodeType: 'threshold_comparator', params: { operator: '>', threshold: 2.5, hysteresis: 0.3 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'VEL:', x: 4, y: 4, showFps: true, showCrosshair: true } },
      { id: 'can', nodeType: 'can_bus', params: { bus: 1, canId: '0x180', baudRate: 500000 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'flow', targetPortId: 'image' },
      { sourceNodeId: 'flow', sourcePortId: 'speed', targetNodeId: 'cmp', targetPortId: 'value' },
      { sourceNodeId: 'cmp', sourcePortId: 'triggered', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'flow', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'flow', sourcePortId: 'speed', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'flow', sourcePortId: 'vector', targetNodeId: 'can', targetPortId: 'tx_msg' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'flow', sourcePortId: 'vector', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
  },

  // 15
  {
    id: 'preset_14_keypoint_feature_lock',
    number: 15,
    name: 'AGAST/FAST Keypoint Target Lock + SPI Bus',
    category: 'Tracking & Analytics',
    description:
      'Mengunci objek unik berdasarkan deskriptor sudut AGAST/FAST secara real-time, menyalakan indikator lock melalui Signal Latch, dan mengirim koordinat target ke MCU master lewat SPI2.',
    hardwareNotes: 'GRAYSCALE · CORNER_AGAST · SPI2 Peripheral (PB13-PB15) · Signal Latch · LED PE3',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'kpt', nodeType: 'keypoint_tracker', params: { cornerDetector: 'CORNER_AGAST', threshold: 20, maxKeypoints: 100, matchThreshold: 85 } },
      { id: 'latch', nodeType: 'signal_latch', params: { holdMs: 800 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'spi', nodeType: 'spi_device', params: { bus: 2, baudRate: 12000000 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'kpt', targetPortId: 'image' },
      { sourceNodeId: 'kpt', sourcePortId: 'matched', targetNodeId: 'latch', targetPortId: 'trigger' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'kpt', sourcePortId: 'match', targetNodeId: 'spi', targetPortId: 'tx' },
      { sourceNodeId: 'kpt', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
    pinOverrides: [{ pinId: 'PB13', activeFunction: 'SPI2_SCK', category: 'comm' }],
  },

  // 16
  {
    id: 'preset_15_pcb_template_matching',
    number: 16,
    name: 'PCB Fiducial Perspective Warp & Template Match',
    category: 'Industrial Inspection',
    description:
      'Meluruskan sudut kamera miring dengan 3D Perspective/Rotation Warp lalu mencocokkan komponen fiducial PCB menggunakan Normalized Cross-Correlation (NCC) dari `/sd/template.pgm`.',
    hardwareNotes: 'GRAYSCALE · rotation_corr 3D · NCC Template (/sd) · GPIO Pass PD10 · SD Snapshot',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'warp', nodeType: 'rotation_warp', params: { xRotDeg: 5.0, yRotDeg: 0.0, zRotDeg: 0.0, zoom: 1.05 } },
      { id: 'tpl', nodeType: 'template_matching', params: { templatePath: '/sd/template.pgm', threshold: 0.72, step: 4, searchMode: 'SEARCH_EX' } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'FID:', x: 4, y: 4, showFps: true, showCrosshair: true } },
      { id: 'gpio', nodeType: 'gpio_pin', params: { pin: 'PD10', mode: 'OUT_PP' } },
      { id: 'sd_img', nodeType: 'sd_card_storage', params: { filepath: '/sd/pcb_ok.jpg', quality: 90 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'warp', targetPortId: 'image' },
      { sourceNodeId: 'warp', sourcePortId: 'image', targetNodeId: 'tpl', targetPortId: 'image' },
      { sourceNodeId: 'tpl', sourcePortId: 'annotated', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'tpl', sourcePortId: 'found', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'tpl', sourcePortId: 'found', targetNodeId: 'gpio', targetPortId: 'level' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'sd_img', targetPortId: 'image' },
      { sourceNodeId: 'tpl', sourcePortId: 'found', targetNodeId: 'sd_img', targetPortId: 'trigger' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
    pinOverrides: [{ pinId: 'PD10', activeFunction: 'GPIO_Output', category: 'gpio' }],
  },

  // 17
  {
    id: 'preset_16_motion_diff_surveillance',
    number: 17,
    name: 'Smart Motion Diff Security Camera (MJPEG + JPG)',
    category: 'Security & Logging',
    description:
      'Kamera pengawas adaptif berbasis Background Frame Difference: memicu perekaman klip MJPEG dan foto JPG ke MicroSD serta membunyikan buzzer saat terdeteksi gerakan signifikan.',
    hardwareNotes: 'Frame Diff Blend · Signal Latch 3000ms · MJPEG + JPG /sd · Buzzer PB13',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'motion', nodeType: 'motion_diff', params: { triggerThreshold: 12, bgBlendAlpha: 0.05, minArea: 80 } },
      { id: 'latch', nodeType: 'signal_latch', params: { holdMs: 3000 } },
      { id: 'mjpeg', nodeType: 'mjpeg_recorder', params: { filepath: '/sd/motion.mjpeg', quality: 80, maxFrames: 240 } },
      { id: 'sd_img', nodeType: 'sd_card_storage', params: { filepath: '/sd/motion_snap.jpg', quality: 88 } },
      { id: 'buzzer', nodeType: 'pwm_buzzer', params: { pin: 'PB13', timer: 1, freqHz: 2000, dutyPct: 45 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'motion', targetPortId: 'image' },
      { sourceNodeId: 'motion', sourcePortId: 'motion', targetNodeId: 'latch', targetPortId: 'trigger' },
      { sourceNodeId: 'motion', sourcePortId: 'diff_img', targetNodeId: 'mjpeg', targetPortId: 'image' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'mjpeg', targetPortId: 'record' },
      { sourceNodeId: 'motion', sourcePortId: 'diff_img', targetNodeId: 'sd_img', targetPortId: 'image' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'sd_img', targetPortId: 'trigger' },
      { sourceNodeId: 'latch', sourcePortId: 'active', targetNodeId: 'buzzer', targetPortId: 'enable' },
      { sourceNodeId: 'motion', sourcePortId: 'diff_img', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
  },

  // 18
  {
    id: 'preset_17_geometry_metrology_suite',
    number: 18,
    name: 'Machine Vision Geometry Metrology Suite',
    category: 'Industrial Inspection',
    description:
      'Inspeksi dimensi mekanik lengkap: deteksi tepi Canny Edges dilanjutkan ekstraksi segmen garis (LSD), lingkaran (Hough Circles), dan persegi panjang (Find Rects) dalam satu pipeline.',
    hardwareNotes: 'GRAYSCALE · Canny Edges · Find Lines · Find Circles · Find Rects · USB VCP',
    nodes: [
      { id: 'cam', nodeType: 'camera_input', params: { sensor: 'OV5640', framesize: 'QQVGA', pixformat: 'GRAYSCALE' } },
      { id: 'canny', nodeType: 'canny_edges', params: { lowThreshold: 50, highThreshold: 85, convertGray: true } },
      { id: 'lines', nodeType: 'find_lines', params: { mode: 'line_segments', mergeDistance: 5, maxThetaDiff: 15, threshold: 1000 } },
      { id: 'circles', nodeType: 'find_circles', params: { threshold: 2000, rMin: 6, rMax: 40, rStep: 2 } },
      { id: 'rects', nodeType: 'find_rects', params: { threshold: 10000, drawCorners: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
    ],
    edges: [
      { sourceNodeId: 'cam', sourcePortId: 'frame', targetNodeId: 'canny', targetPortId: 'image' },
      { sourceNodeId: 'canny', sourcePortId: 'image', targetNodeId: 'lines', targetPortId: 'image' },
      { sourceNodeId: 'lines', sourcePortId: 'annotated', targetNodeId: 'circles', targetPortId: 'image' },
      { sourceNodeId: 'circles', sourcePortId: 'annotated', targetNodeId: 'rects', targetPortId: 'image' },
      { sourceNodeId: 'rects', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'rects', sourcePortId: 'rects', targetNodeId: 'vcp', targetPortId: 'data' },
    ],
  },

  // 19
  {
    id: 'preset_18_timelapse_triggered_capture',
    number: 19,
    name: 'Periodic Time-Lapse Triggered Capture Station',
    category: 'Security & Logging',
    description:
      'Stasiun fotografi time-lapse hemat daya menggunakan Periodic Timer Trigger -> DCMI Triggered Frame Grabber, koreksi warna/gamma otomatis, OSD timestamp, dan simpan ke MicroSD.',
    hardwareNotes: 'Timer 2000ms · Triggered Frame Grabber · Gamma Corr · SDMMC1 · LED PE3',
    nodes: [
      { id: 'timer', nodeType: 'timer_trigger', params: { intervalMs: 2000 } },
      { id: 'grabber', nodeType: 'frame_grabber', params: { skipFramesMs: 500 } },
      { id: 'tone', nodeType: 'color_gamma_corr', params: { gamma: 1.05, contrast: 1.1, brightness: 0.0, adaptiveHistEq: false } },
      { id: 'osd', nodeType: 'osd_annotator', params: { prefix: 'TL:', x: 4, y: 4, showFps: true, showCrosshair: false } },
      { id: 'sd_img', nodeType: 'sd_card_storage', params: { filepath: '/sd/timelapse.jpg', quality: 92 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
    ],
    edges: [
      { sourceNodeId: 'timer', sourcePortId: 'tick', targetNodeId: 'grabber', targetPortId: 'trigger' },
      { sourceNodeId: 'grabber', sourcePortId: 'frame', targetNodeId: 'tone', targetPortId: 'image' },
      { sourceNodeId: 'tone', sourcePortId: 'image', targetNodeId: 'osd', targetPortId: 'image' },
      { sourceNodeId: 'timer', sourcePortId: 'tick', targetNodeId: 'osd', targetPortId: 'label' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'sd_img', targetPortId: 'image' },
      { sourceNodeId: 'timer', sourcePortId: 'tick', targetNodeId: 'sd_img', targetPortId: 'trigger' },
      { sourceNodeId: 'timer', sourcePortId: 'tick', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'osd', sourcePortId: 'image', targetNodeId: 'lcd', targetPortId: 'image' },
    ],
  },

  // 20
  {
    id: 'preset_19_offline_sd_video_playback',
    number: 20,
    name: 'Offline MicroSD Video & Reference Image Analyzer',
    category: 'Hardware & Peripherals',
    description:
      'Pengujian algoritma visi secara deterministik tanpa kamera fisik: membaca rekaman stream MJPEG/BIN (`/sd/input.bin`) dan gambar referensi (`/sd/reference.pgm`) dari MicroSD untuk validasi blob & CSV.',
    hardwareNotes: 'SDMMC1 Playback · Video Reader + Image File Loader · LAB Blob · CSV Logger',
    nodes: [
      { id: 'vid', nodeType: 'video_reader', params: { path: '/sd/input.bin', loop: true } },
      { id: 'ref_img', nodeType: 'image_file_loader', params: { path: '/sd/reference.pgm', copyToFb: false } },
      { id: 'preproc', nodeType: 'image_preprocessor', params: { filter: 'histeq', strength: 1.0, grayscale: false } },
      { id: 'blob', nodeType: 'blob_detector', params: { labThreshold: '30,100,15,127,15,127', pixelsThreshold: 90, areaThreshold: 90, merge: true } },
      { id: 'ref_edges', nodeType: 'canny_edges', params: { lowThreshold: 40, highThreshold: 90, convertGray: true } },
      { id: 'ref_save', nodeType: 'sd_card_storage', params: { filepath: '/sd/ref_edges.jpg', quality: 88 } },
      { id: 'lcd', nodeType: 'lcd_display', params: { spiBus: 'SPI4', width: 160, height: 80, rotation: 1 } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
      { id: 'sd_csv', nodeType: 'sd_card_mount', params: { mountPoint: '/sd', logCsv: '/sd/replay_stats.csv' } },
    ],
    edges: [
      { sourceNodeId: 'vid', sourcePortId: 'frame', targetNodeId: 'preproc', targetPortId: 'image' },
      { sourceNodeId: 'preproc', sourcePortId: 'image', targetNodeId: 'blob', targetPortId: 'image' },
      { sourceNodeId: 'blob', sourcePortId: 'annotated', targetNodeId: 'lcd', targetPortId: 'image' },
      { sourceNodeId: 'ref_img', sourcePortId: 'frame', targetNodeId: 'ref_edges', targetPortId: 'image' },
      { sourceNodeId: 'ref_edges', sourcePortId: 'image', targetNodeId: 'ref_save', targetPortId: 'image' },
      { sourceNodeId: 'blob', sourcePortId: 'detections', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'blob', sourcePortId: 'detections', targetNodeId: 'sd_csv', targetPortId: 'log_data' },
    ],
  },

  // 21
  {
    id: 'preset_20_hardware_sensor_fusion_bench',
    number: 21,
    name: 'Closed-Loop Sensor Fusion & Analog/Bus Lab',
    category: 'Hardware & Peripherals',
    description:
      'Bench pengujian peripheral lengkap STM32H743 bebas konflik kamera/LCD: pembacaan 12-bit ADC1 (PA0) + I2C1 Sensor (PB8/PB9), kontrol PID ke 12-bit DAC1_OUT2 (PA5) & Servo (PB0), sinkronisasi SPI2, FDCAN, dan SD CSV.',
    hardwareNotes: 'ADC1 PA0 · I2C1 PB8/PB9 · DAC1_OUT2 PA5 · Servo PB0 · SPI2 · FDCAN1 · SD CSV',
    nodes: [
      { id: 'adc', nodeType: 'adc_input', params: { pin: 'PA0', resolutionBits: 12 } },
      { id: 'i2c', nodeType: 'i2c_sensor', params: { bus: 1, address: '0x3C', freqHz: 400000 } },
      { id: 'btn', nodeType: 'push_button', params: { pin: 'PC13', pullMode: 'PULL_DOWN', triggerMode: 'momentary', debounceMs: 30 } },
      { id: 'timer', nodeType: 'timer_trigger', params: { intervalMs: 500 } },
      { id: 'pid', nodeType: 'pid_controller', params: { kp: 0.5, ki: 0.05, kd: 0.1, setpoint: 1650.0, outLimit: 90.0 } },
      { id: 'cmp', nodeType: 'threshold_comparator', params: { operator: '>', threshold: 2000, hysteresis: 50 } },
      { id: 'dac', nodeType: 'dac_output', params: { channel: 2, bits: 12 } },
      { id: 'servo', nodeType: 'servo_controller', params: { pin: 'PB0', timer: 3, channel: 3, minDeg: -90, maxDeg: 90 } },
      { id: 'can', nodeType: 'can_bus', params: { bus: 1, canId: '0x301', baudRate: 500000 } },
      { id: 'spi', nodeType: 'spi_device', params: { bus: 2, baudRate: 12000000 } },
      { id: 'led', nodeType: 'onboard_led', params: { pin: 'PE3', activeHigh: true } },
      { id: 'vcp', nodeType: 'usb_vcp_debug', params: { baudRate: 115200, format: 'JSON' } },
      { id: 'sd_csv', nodeType: 'sd_card_mount', params: { mountPoint: '/sd', logCsv: '/sd/sensor_bench.csv' } },
    ],
    edges: [
      { sourceNodeId: 'adc', sourcePortId: 'voltage', targetNodeId: 'pid', targetPortId: 'error' },
      { sourceNodeId: 'adc', sourcePortId: 'voltage', targetNodeId: 'cmp', targetPortId: 'value' },
      { sourceNodeId: 'pid', sourcePortId: 'output', targetNodeId: 'dac', targetPortId: 'value' },
      { sourceNodeId: 'pid', sourcePortId: 'output', targetNodeId: 'servo', targetPortId: 'angle' },
      { sourceNodeId: 'i2c', sourcePortId: 'reading', targetNodeId: 'can', targetPortId: 'tx_msg' },
      { sourceNodeId: 'i2c', sourcePortId: 'reading', targetNodeId: 'spi', targetPortId: 'tx' },
      { sourceNodeId: 'cmp', sourcePortId: 'triggered', targetNodeId: 'led', targetPortId: 'state' },
      { sourceNodeId: 'btn', sourcePortId: 'pressed', targetNodeId: 'vcp', targetPortId: 'data' },
      { sourceNodeId: 'timer', sourcePortId: 'tick', targetNodeId: 'sd_csv', targetPortId: 'log_data' },
    ],
    pinOverrides: [
      { pinId: 'PB0', activeFunction: 'TIM3_CH3', category: 'system' },
      { pinId: 'PA5', activeFunction: 'DAC1_OUT2', category: 'analog' },
      { pinId: 'PB13', activeFunction: 'SPI2_SCK', category: 'comm' },
    ],
  },
];

export function applyPresetPinOverrides(
  basePins: Stm32PinConfig[],
  preset: ProjectPreset
): Stm32PinConfig[] {
  if (!preset.pinOverrides || preset.pinOverrides.length === 0) return basePins;
  const overrideMap = new Map(preset.pinOverrides.map((o) => [o.pinId, o]));
  return basePins.map((p) => {
    const ov = overrideMap.get(p.id);
    if (!ov) return p;
    return {
      ...p,
      activeFunction: ov.activeFunction,
      category: ov.category,
      calloutVisible: true,
    };
  });
}

export function materializeProjectPreset(preset: ProjectPreset): {
  nodes: FlowNode[];
  edges: FlowEdge[];
} {
  const mat = materializeAiFlowGraph(preset.nodes, preset.edges, [], [], 'replace');
  return { nodes: mat.nodes, edges: mat.edges };
}

export function getPresetCoverageStats(): {
  totalCatalogBlocks: number;
  coveredBlocks: number;
  missingBlocks: string[];
} {
  const used = new Set<string>();
  for (const preset of PROJECT_PRESETS) {
    for (const n of preset.nodes) {
      used.add(n.nodeType);
    }
  }
  const allTypes = NODE_LIBRARY_CATALOG.map((t) => t.type);
  const missingBlocks = allTypes.filter((t) => !used.has(t));
  return {
    totalCatalogBlocks: allTypes.length,
    coveredBlocks: allTypes.length - missingBlocks.length,
    missingBlocks,
  };
}
