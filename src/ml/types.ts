export type MlTaskType =
  | 'classification'
  | 'object_detection'
  | 'semantic_segmentation'
  | 'pose_estimation';

export type SkeletonPresetId = 'upper_body_7' | 'full_body_13' | 'hand_5' | 'coco_17';

export interface SkeletonPreset {
  id: SkeletonPresetId;
  name: string;
  keypoints: string[];
  /** Pairs of keypoint indices defining skeleton bones */
  bones: [number, number][];
  /** Pairs of left/right indices to swap when applying horizontal-flip augmentation */
  flipPairs: [number, number][];
}

export const SKELETON_PRESETS: Record<SkeletonPresetId, SkeletonPreset> = {
  upper_body_7: {
    id: 'upper_body_7',
    name: 'Upper Body (7 Keypoints)',
    keypoints: ['Nose', 'L_Shoulder', 'R_Shoulder', 'L_Elbow', 'R_Elbow', 'L_Wrist', 'R_Wrist'],
    bones: [
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [3, 5],
      [2, 4],
      [4, 6],
    ],
    flipPairs: [
      [1, 2],
      [3, 4],
      [5, 6],
    ],
  },
  full_body_13: {
    id: 'full_body_13',
    name: 'Full Body (13 Keypoints)',
    keypoints: [
      'Nose',
      'L_Shoulder',
      'R_Shoulder',
      'L_Elbow',
      'R_Elbow',
      'L_Wrist',
      'R_Wrist',
      'L_Hip',
      'R_Hip',
      'L_Knee',
      'R_Knee',
      'L_Ankle',
      'R_Ankle',
    ],
    bones: [
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [3, 5],
      [2, 4],
      [4, 6],
      [1, 7],
      [2, 8],
      [7, 8],
      [7, 9],
      [9, 11],
      [8, 10],
      [10, 12],
    ],
    flipPairs: [
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
      [9, 10],
      [11, 12],
    ],
  },
  hand_5: {
    id: 'hand_5',
    name: 'Hand Tips (5 Keypoints)',
    keypoints: ['Wrist', 'Thumb_Tip', 'Index_Tip', 'Middle_Tip', 'Pinky_Tip'],
    bones: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
    ],
    flipPairs: [],
  },
  coco_17: {
    id: 'coco_17',
    name: 'COCO Body (17 Keypoints)',
    keypoints: [
      'Nose',
      'L_Eye',
      'R_Eye',
      'L_Ear',
      'R_Ear',
      'L_Shoulder',
      'R_Shoulder',
      'L_Elbow',
      'R_Elbow',
      'L_Wrist',
      'R_Wrist',
      'L_Hip',
      'R_Hip',
      'L_Knee',
      'R_Knee',
      'L_Ankle',
      'R_Ankle',
    ],
    bones: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 4],
      [5, 6],
      [5, 7],
      [7, 9],
      [6, 8],
      [8, 10],
      [5, 11],
      [6, 12],
      [11, 12],
      [11, 13],
      [13, 15],
      [12, 14],
      [14, 16],
    ],
    flipPairs: [
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
      [9, 10],
      [11, 12],
      [13, 14],
      [15, 16],
    ],
  },
};

export interface ClassLabel {
  id: string;
  name: string;
  color: string;
}

export interface BoundingBox {
  id: string;
  classId: string;
  /** Normalized coordinates [0..1] */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KeypointPoint {
  index: number;
  /** Normalized coordinates [0..1] */
  x: number;
  y: number;
  visible: boolean;
}

export interface DatasetSample {
  id: string;
  /** Captured or uploaded image data URL */
  dataUrl: string;
  width: number;
  height: number;
  source: 'webcam' | 'openmv' | 'upload';
  /** Classification target classId */
  classId?: string;
  /** Object Detection (FOMO) normalized bounding boxes */
  boxes?: BoundingBox[];
  /** Semantic Segmentation flattened square class-index grid (0 = background, 1..C = class index) */
  maskGrid?: number[];
  /** Side length of the square maskGrid (default 32 -> 32x32 pixel mask) */
  maskSize?: number;
  /** Pose Estimation normalized keypoints */
  keypoints?: KeypointPoint[];
}

export interface ImpulseConfig {
  inputSize: 48 | 64 | 96 | 128;
  colorMode: 'RGB' | 'GRAYSCALE';
  alpha: 0.25 | 0.35 | 0.5 | 1.0;
  epochs: number;
  learningRate: number;
  batchSize: number;
  validationSplit: number;
  augmentFlip: boolean;
  augmentBrightness: boolean;
  fomoObjectWeight: number;
  skeletonPreset: SkeletonPresetId;
}

export type QuantizationMode = 'int8_cmsis_nn' | 'fp16_fpu' | 'fp32';

export interface Stm32OptimizationConfig {
  quantization: QuantizationMode;
  perChannelWeights: boolean;
  calibrateWithDataset: boolean;
  pruningSparsity: number; // 0.0 to 0.6
  inputDtype: 'int8' | 'uint8';
  alignAxiCacheLines32B: boolean;
  loadToFb: boolean;
  modelFilename: string;
}

export interface EpochMetric {
  epoch: number;
  loss: number;
  valLoss: number;
  metric: number; // accuracy (cls/det) or 1-mae / pck proxy (pose)
  valMetric: number;
  durationMs: number;
}

export interface EvaluationSummary {
  task: MlTaskType;
  validationSamples: number;
  primaryMetricName: string;
  primaryMetricValue: number; // 0..1
  /** Classification N×N confusion matrix */
  confusionMatrix?: number[][];
  classNames?: string[];
  /** Detection FOMO metrics */
  precision?: number;
  recall?: number;
  f1Score?: number;
  truePositives?: number;
  falsePositives?: number;
  falseNegatives?: number;
  /** Semantic Segmentation metrics */
  meanIoU?: number;
  pixelAccuracy?: number;
  perClassIoU?: Array<{
    classId: string;
    name: string;
    color: string;
    iou: number;
    pixels: number;
  }>;
  /** Pose metrics */
  pck10?: number;
  meanPixelError?: number;
}

export interface LayerHardwareAudit {
  name: string;
  opType:
    | 'CONV_2D'
    | 'DEPTHWISE_CONV_2D'
    | 'AVERAGE_POOL_2D'
    | 'MAX_POOL_2D'
    | 'RESHAPE'
    | 'FULLY_CONNECTED'
    | 'SOFTMAX'
    | 'LOGISTIC'
    | 'DEQUANTIZE';
  inputShape: number[];
  outputShape: number[];
  params: number;
  macs: number;
  cmsisKernel: string;
  simdAccelerated: boolean;
  activationBytes: number;
  scratchBytes: number;
}

export interface Stm32ProfileReport {
  quantization: QuantizationMode;
  totalParams: number;
  nonZeroParams: number;
  achievedSparsity: number;
  totalMacs: number;
  /** Real serialized FlatBuffer byte counts */
  fp32FlashBytes: number;
  optimizedFlashBytes: number;
  compressionRatio: number;
  /** Peak live tensor arena + CMSIS-NN im2col scratch SRAM */
  fp32ArenaBytes: number;
  optimizedArenaBytes: number;
  /** STM32H743 limits: 2MB internal flash, 512KB AXI SRAM (~384KB usable OpenMV FB/TFLM arena) */
  sramBudgetBytes: number;
  flashBudgetBytes: number;
  fitsSram: boolean;
  fitsFlash: boolean;
  /** Analytical Cortex-M7 @ 480 MHz inference estimate */
  fp32LatencyMs: number;
  optimizedLatencyMs: number;
  estimatedFps: number;
  simdCoveragePct: number;
  /** Real measured post-quantization impact */
  weightQuantMse: number;
  fp32ValidationScore: number;
  quantizedValidationScore: number;
  layerAudits: LayerHardwareAudit[];
}

export interface VerifiedTfliteHeader {
  valid: boolean;
  magic: string;
  schemaVersion: number;
  operatorCodes: number;
  tensors: number;
  operators: number;
  buffers: number;
  totalBytes: number;
}

export interface CompiledTfliteArtifact {
  bytes: Uint8Array;
  filename: string;
  labelsText: string;
  task: MlTaskType;
  inputSize: number;
  colorMode: 'RGB' | 'GRAYSCALE';
  skeletonPreset?: SkeletonPresetId;
  verifiedHeader: VerifiedTfliteHeader;
  profile: Stm32ProfileReport;
  /** Real quantized-dequantized float32 weight arrays matching model.getWeights() for live INT8 simulation */
  simulatedQuantWeights: Float32Array[];
}

export interface LiveClassificationPrediction {
  task: 'classification';
  scores: { classId: string; name: string; color: string; probability: number }[];
  inferenceMs: number;
}

export interface FomoDetectionResult {
  classId: string;
  name: string;
  color: string;
  /** Normalized centroid [0..1] */
  cx: number;
  cy: number;
  /** Approximate cell span normalized [0..1] */
  w: number;
  h: number;
  score: number;
}

export interface LiveDetectionPrediction {
  task: 'object_detection';
  gridSize: number;
  detections: FomoDetectionResult[];
  inferenceMs: number;
}

export interface LiveSegmentationPrediction {
  task: 'semantic_segmentation';
  gridSize: number;
  /** Flattened gridSize*gridSize predicted class indices (0 = background, 1..C = class index) */
  classIndices: Uint8Array;
  classCoverage: Array<{
    classId: string;
    name: string;
    color: string;
    pct: number;
  }>;
  inferenceMs: number;
}

export interface LivePoseKeypointResult {
  index: number;
  name: string;
  x: number;
  y: number;
  score: number;
}

export interface LivePosePrediction {
  task: 'pose_estimation';
  keypoints: LivePoseKeypointResult[];
  inferenceMs: number;
}

export type LivePredictionResult =
  | LiveClassificationPrediction
  | LiveDetectionPrediction
  | LiveSegmentationPrediction
  | LivePosePrediction;
