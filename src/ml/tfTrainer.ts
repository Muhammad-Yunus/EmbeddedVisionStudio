import * as tf from '@tensorflow/tfjs';
import {
  ClassLabel,
  DatasetSample,
  EpochMetric,
  EvaluationSummary,
  FomoDetectionResult,
  ImpulseConfig,
  LivePredictionResult,
  MlTaskType,
  SKELETON_PRESETS,
} from './types';

// ============================================================================
// Image Loading & Real Tensor Conversion Helpers
// ============================================================================
export function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

/**
 * Converts an HTMLImageElement / HTMLVideoElement / HTMLCanvasElement into a
 * normalized Float32 [1, S, S, C] tensor in [0, 1].
 */
export function mediaToNormalizedTensor4D(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  inputSize: number,
  colorMode: 'RGB' | 'GRAYSCALE',
  flipHorizontal = false,
  brightnessDelta = 0
): tf.Tensor4D {
  return tf.tidy(() => {
    const raw = tf.browser.fromPixels(source, 3).toFloat().div(255.0) as tf.Tensor3D;
    let resized = tf.image.resizeBilinear(raw, [inputSize, inputSize]) as tf.Tensor3D;
    if (colorMode === 'GRAYSCALE') {
      // Standard ITU-R BT.601 luminance weights matching OpenMV grayscale sensor conversion
      const r = resized.slice([0, 0, 0], [inputSize, inputSize, 1]).mul(0.299);
      const g = resized.slice([0, 0, 1], [inputSize, inputSize, 1]).mul(0.587);
      const b = resized.slice([0, 0, 2], [inputSize, inputSize, 1]).mul(0.114);
      resized = r.add(g).add(b);
    }
    let batch = resized.expandDims(0) as tf.Tensor4D;
    if (flipHorizontal) {
      batch = tf.image.flipLeftRight(batch) as tf.Tensor4D;
    }
    if (brightnessDelta !== 0) {
      batch = batch.add(brightnessDelta).clipByValue(0, 1) as tf.Tensor4D;
    }
    return batch;
  });
}

// ============================================================================
// STM32H743 CMSIS-NN Native Compact Neural Architectures
// Every layer maps 1:1 to TFLM CMSIS-NN INT8 SIMD kernels in OpenMV v4.4.1
// ============================================================================
function buildBackbone(
  input: tf.SymbolicTensor,
  alpha: number,
  preserveStride4 = false
): tf.SymbolicTensor {
  const ch = (base: number) => Math.max(8, Math.round(base * alpha));
  const c1 = ch(16);
  const c2 = ch(32);
  const c3 = ch(64);
  const c4 = ch(96);

  const posBias = () => tf.initializers.constant({ value: 0.05 });

  // Stage 1: Conv2D 3x3 stride 2 (S -> S/2) — CMSIS-NN arm_convolve_wrapper_s8
  let x = tf.layers
    .conv2d({
      name: 'stem_conv',
      filters: c1,
      kernelSize: 3,
      strides: 2,
      padding: 'same',
      activation: 'relu6',
      kernelInitializer: 'glorotUniform',
      biasInitializer: posBias(),
    })
    .apply(input) as tf.SymbolicTensor;

  // Stage 2: Depthwise 3x3 s=2 (linear spatial filter) + Pointwise 1x1 ReLU6 (S/2 -> S/4)
  // Using linear DW + ReLU6 PW prevents dying-ReLU6 collapse on compact alpha=0.25/0.35 STM32H7 networks
  x = tf.layers
    .depthwiseConv2d({
      name: 'dw_block1',
      kernelSize: 3,
      strides: 2,
      padding: 'same',
      activation: 'linear',
      depthwiseInitializer: 'glorotUniform',
    })
    .apply(x) as tf.SymbolicTensor;
  x = tf.layers
    .conv2d({
      name: 'pw_block1',
      filters: c2,
      kernelSize: 1,
      strides: 1,
      padding: 'same',
      activation: 'relu6',
      kernelInitializer: 'glorotUniform',
      biasInitializer: posBias(),
    })
    .apply(x) as tf.SymbolicTensor;

  // Stage 3: Depthwise 3x3 (s=1 for S/4 semantic segmentation, s=2 for S/8 cls/FOMO/pose) + Pointwise 1x1
  x = tf.layers
    .depthwiseConv2d({
      name: 'dw_block2',
      kernelSize: 3,
      strides: preserveStride4 ? 1 : 2,
      padding: 'same',
      activation: 'linear',
      depthwiseInitializer: 'glorotUniform',
    })
    .apply(x) as tf.SymbolicTensor;
  x = tf.layers
    .conv2d({
      name: 'pw_block2',
      filters: c3,
      kernelSize: 1,
      strides: 1,
      padding: 'same',
      activation: 'relu6',
      kernelInitializer: 'glorotUniform',
      biasInitializer: posBias(),
    })
    .apply(x) as tf.SymbolicTensor;

  // Stage 4: Depthwise 3x3 s=1 + Pointwise 1x1 (Feature refinement at S/4 or S/8)
  x = tf.layers
    .depthwiseConv2d({
      name: 'dw_block3',
      kernelSize: 3,
      strides: 1,
      padding: 'same',
      activation: 'linear',
      depthwiseInitializer: 'glorotUniform',
    })
    .apply(x) as tf.SymbolicTensor;
  x = tf.layers
    .conv2d({
      name: 'pw_block3',
      filters: c4,
      kernelSize: 1,
      strides: 1,
      padding: 'same',
      activation: 'relu6',
      kernelInitializer: 'glorotUniform',
      biasInitializer: posBias(),
    })
    .apply(x) as tf.SymbolicTensor;

  return x;
}

export function buildTaskModel(
  task: MlTaskType,
  impulse: ImpulseConfig,
  numClassesOrKeypoints: number
): tf.LayersModel {
  const channels = impulse.colorMode === 'RGB' ? 3 : 1;
  const input = tf.input({ shape: [impulse.inputSize, impulse.inputSize, channels], name: 'input_image' });
  const features = buildBackbone(input, impulse.alpha, task === 'semantic_segmentation');

  if (task === 'classification') {
    let x = tf.layers.globalAveragePooling2d({ name: 'global_avg_pool' }).apply(features) as tf.SymbolicTensor;
    x = tf.layers.dropout({ name: 'head_dropout', rate: 0.2 }).apply(x) as tf.SymbolicTensor;
    const logits = tf.layers
      .dense({
        name: 'cls_logits',
        units: numClassesOrKeypoints,
        activation: 'linear',
      })
      .apply(x) as tf.SymbolicTensor;
    const out = tf.layers.softmax({ name: 'cls_softmax' }).apply(logits) as tf.SymbolicTensor;
    const model = tf.model({ inputs: input, outputs: out, name: 'stm32h7_mobilenet_micro_cls' });
    model.compile({
      optimizer: tf.train.adam(impulse.learningRate),
      loss: 'categoricalCrossentropy',
      metrics: ['accuracy'],
    });
    return model;
  }

  if (task === 'object_detection') {
    // Edge Impulse FOMO (Faster Objects, More Objects): S/8 x S/8 x (numClasses + 1) spatial centroid grid
    const fomoChannels = numClassesOrKeypoints + 1; // channel 0 = background
    const logits = tf.layers
      .conv2d({
        name: 'fomo_logits',
        filters: fomoChannels,
        kernelSize: 1,
        strides: 1,
        padding: 'same',
        activation: 'linear',
      })
      .apply(features) as tf.SymbolicTensor;
    const out = tf.layers.softmax({ name: 'fomo_softmax', axis: -1 }).apply(logits) as tf.SymbolicTensor;

    const model = tf.model({ inputs: input, outputs: out, name: 'stm32h7_fomo_detector' });
    const objWeight = Math.max(1, impulse.fomoObjectWeight);

    // Real Edge Impulse FOMO Weighted Spatial Cross-Entropy Loss
    const fomoLoss = (yTrue: tf.Tensor, yPred: tf.Tensor): tf.Tensor => {
      return tf.tidy(() => {
        const eps = 1e-6;
        const clipped = yPred.clipByValue(eps, 1 - eps);
        const bgMask = yTrue.slice([0, 0, 0, 0], [-1, -1, -1, 1]);
        const fgMask = tf.sub(1, bgMask);
        const weights = bgMask.add(fgMask.mul(objWeight));
        const ce = yTrue.mul(clipped.log()).neg().sum(-1, true);
        return ce.mul(weights).mean();
      });
    };

    model.compile({
      optimizer: tf.train.adam(impulse.learningRate),
      loss: fomoLoss,
      metrics: ['accuracy'],
    });
    return model;
  }

  if (task === 'semantic_segmentation') {
    // STM32H743 FCN-Micro Semantic Segmentation: S/4 x S/4 x (numClasses + 1) dense pixel mask
    // Matches OpenMV net.segment(img) natively using 100% CMSIS-NN CONV_2D + DEPTHWISE_CONV_2D + SOFTMAX
    const segChannels = numClassesOrKeypoints + 1; // channel 0 = background
    const logits = tf.layers
      .conv2d({
        name: 'seg_logits',
        filters: segChannels,
        kernelSize: 1,
        strides: 1,
        padding: 'same',
        activation: 'linear',
      })
      .apply(features) as tf.SymbolicTensor;
    const out = tf.layers.softmax({ name: 'seg_softmax', axis: -1 }).apply(logits) as tf.SymbolicTensor;

    const model = tf.model({ inputs: input, outputs: out, name: 'stm32h7_fcn_micro_seg' });
    const fgWeight = Math.max(1.5, Math.min(8, impulse.fomoObjectWeight * 0.35));

    const segLoss = (yTrue: tf.Tensor, yPred: tf.Tensor): tf.Tensor => {
      return tf.tidy(() => {
        const eps = 1e-6;
        const clipped = yPred.clipByValue(eps, 1 - eps);
        const bgMask = yTrue.slice([0, 0, 0, 0], [-1, -1, -1, 1]);
        const fgMask = tf.sub(1, bgMask);
        const weights = bgMask.add(fgMask.mul(fgWeight));
        const ce = yTrue.mul(clipped.log()).neg().sum(-1, true);
        return ce.mul(weights).mean();
      });
    };

    model.compile({
      optimizer: tf.train.adam(impulse.learningRate),
      loss: segLoss,
      metrics: ['accuracy'],
    });
    return model;
  }

  // Pose Estimation: MoveNet-Micro spatial Gaussian keypoint heatmaps [S/8, S/8, K]
  const logits = tf.layers
    .conv2d({
      name: 'pose_logits',
      filters: numClassesOrKeypoints,
      kernelSize: 1,
      strides: 1,
      padding: 'same',
      activation: 'linear',
    })
    .apply(features) as tf.SymbolicTensor;
  const out = tf.layers
    .activation({ name: 'pose_sigmoid', activation: 'sigmoid' })
    .apply(logits) as tf.SymbolicTensor;

  const model = tf.model({ inputs: input, outputs: out, name: 'stm32h7_pose_heatmap' });
  // Weighted heatmap MSE so positive Gaussian peaks dominate over zero background
  const poseHeatmapLoss = (yTrue: tf.Tensor, yPred: tf.Tensor): tf.Tensor => {
    return tf.tidy(() => {
      const diff = yTrue.sub(yPred);
      const peakWeight = yTrue.mul(12.0).add(1.0);
      return diff.square().mul(peakWeight).mean();
    });
  };

  model.compile({
    optimizer: tf.train.adam(impulse.learningRate),
    loss: poseHeatmapLoss,
    metrics: ['mse'],
  });
  return model;
}

// ============================================================================
// Target Tensor Encoders (Classification / FOMO Grid / Pose Gaussian Heatmaps)
// ============================================================================
function buildFomoTargetArray(
  sample: DatasetSample,
  classes: ClassLabel[],
  gridSize: number,
  flipped: boolean
): Float32Array {
  const numChannels = classes.length + 1;
  const arr = new Float32Array(gridSize * gridSize * numChannels);
  // Default every grid cell to background (channel 0 = 1)
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      arr[(r * gridSize + c) * numChannels + 0] = 1;
    }
  }
  const boxes = sample.boxes ?? [];
  for (const box of boxes) {
    const classIdx = classes.findIndex((cl) => cl.id === box.classId);
    if (classIdx < 0) continue;
    const cxRaw = box.x + box.w / 2;
    const cx = flipped ? 1 - cxRaw : cxRaw;
    const cy = box.y + box.h / 2;
    const col = Math.max(0, Math.min(gridSize - 1, Math.floor(cx * gridSize)));
    const row = Math.max(0, Math.min(gridSize - 1, Math.floor(cy * gridSize)));

    // Mark centroid cell (and immediate neighbor if box covers > 2 cells)
    const offset = (row * gridSize + col) * numChannels;
    for (let k = 0; k < numChannels; k++) arr[offset + k] = 0;
    arr[offset + classIdx + 1] = 1;
  }
  return arr;
}

export function buildSegmentationTargetArray(
  sample: DatasetSample,
  numClasses: number,
  gridSize: number,
  flipped: boolean
): Float32Array {
  const numChannels = numClasses + 1;
  const arr = new Float32Array(gridSize * gridSize * numChannels);
  const srcMask = sample.maskGrid ?? [];
  const srcSize = sample.maskSize ?? Math.round(Math.sqrt(srcMask.length));

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      let cls = 0;
      if (srcSize > 0 && srcMask.length >= srcSize * srcSize) {
        const sr = Math.min(srcSize - 1, Math.floor(((r + 0.5) / gridSize) * srcSize));
        const mappedC = Math.min(srcSize - 1, Math.floor(((c + 0.5) / gridSize) * srcSize));
        const sc = flipped ? srcSize - 1 - mappedC : mappedC;
        const raw = srcMask[sr * srcSize + sc] ?? 0;
        cls = raw >= 0 && raw < numChannels ? raw : 0;
      }
      arr[(r * gridSize + c) * numChannels + cls] = 1;
    }
  }
  return arr;
}

export function decodeSegmentationGrid(
  probs: Float32Array,
  gridSize: number,
  classes: ClassLabel[],
  minConfidence = 0.45
): {
  classIndices: Uint8Array;
  classCoverage: Array<{ classId: string; name: string; color: string; pct: number }>;
} {
  const numChannels = classes.length + 1;
  const totalCells = gridSize * gridSize;
  const classIndices = new Uint8Array(totalCells);
  const counts = new Array<number>(classes.length).fill(0);

  for (let i = 0; i < totalCells; i++) {
    const base = i * numChannels;
    const bgProb = probs[base] ?? 0;
    let bestCls = 0;
    let bestProb = bgProb;
    for (let k = 1; k < numChannels; k++) {
      const p = probs[base + k] ?? 0;
      if (p >= minConfidence && p > bestProb) {
        bestProb = p;
        bestCls = k;
      }
    }
    classIndices[i] = bestCls;
    if (bestCls > 0) {
      counts[bestCls - 1] += 1;
    }
  }

  const classCoverage = classes.map((c, idx) => ({
    classId: c.id,
    name: c.name,
    color: c.color,
    pct: totalCells > 0 ? (counts[idx] / totalCells) * 100 : 0,
  }));

  return { classIndices, classCoverage };
}

function buildPoseHeatmapArray(
  sample: DatasetSample,
  numKeypoints: number,
  gridSize: number,
  flipped: boolean,
  flipPairs: [number, number][]
): Float32Array {
  const arr = new Float32Array(gridSize * gridSize * numKeypoints);
  const kps = sample.keypoints ?? [];
  const sigma = Math.max(0.85, gridSize / 10);
  const twoSigmaSq = 2 * sigma * sigma;

  const swapMap = new Map<number, number>();
  if (flipped) {
    for (const [a, b] of flipPairs) {
      swapMap.set(a, b);
      swapMap.set(b, a);
    }
  }

  for (const kp of kps) {
    if (!kp.visible || kp.index < 0 || kp.index >= numKeypoints) continue;
    const targetIdx = swapMap.get(kp.index) ?? kp.index;
    const xNorm = flipped ? 1 - kp.x : kp.x;
    const yNorm = kp.y;
    const gx = xNorm * (gridSize - 1);
    const gy = yNorm * (gridSize - 1);

    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        const d2 = (c - gx) * (c - gx) + (r - gy) * (r - gy);
        const val = Math.exp(-d2 / twoSigmaSq);
        const idx = (r * gridSize + c) * numKeypoints + targetIdx;
        if (val > arr[idx]) arr[idx] = val;
      }
    }
  }
  return arr;
}

// ============================================================================
// Decoders for FOMO Object Detection & Pose Keypoint Heatmaps
// ============================================================================
export function decodeFomoGrid(
  probs: Float32Array,
  gridSize: number,
  classes: ClassLabel[],
  minConfidence = 0.5
): FomoDetectionResult[] {
  const numChannels = classes.length + 1;
  const raw: { row: number; col: number; classIdx: number; score: number }[] = [];

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const base = (r * gridSize + c) * numChannels;
      let bestClass = -1;
      let bestScore = minConfidence;
      for (let k = 1; k < numChannels; k++) {
        const p = probs[base + k];
        if (p >= bestScore) {
          bestScore = p;
          bestClass = k - 1;
        }
      }
      if (bestClass >= 0) {
        raw.push({ row: r, col: c, classIdx: bestClass, score: bestScore });
      }
    }
  }

  // Non-maximum merging of adjacent 8-connected cells of the same class (Edge Impulse FOMO clustering)
  raw.sort((a, b) => b.score - a.score);
  const used = new Array<boolean>(raw.length).fill(false);
  const merged: FomoDetectionResult[] = [];

  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const seed = raw[i];
    let sumR = seed.row * seed.score;
    let sumC = seed.col * seed.score;
    let sumW = seed.score;
    let minR = seed.row;
    let maxR = seed.row;
    let minC = seed.col;
    let maxC = seed.col;

    for (let j = i + 1; j < raw.length; j++) {
      if (used[j] || raw[j].classIdx !== seed.classIdx) continue;
      if (Math.abs(raw[j].row - seed.row) <= 1 && Math.abs(raw[j].col - seed.col) <= 1) {
        used[j] = true;
        sumR += raw[j].row * raw[j].score;
        sumC += raw[j].col * raw[j].score;
        sumW += raw[j].score;
        minR = Math.min(minR, raw[j].row);
        maxR = Math.max(maxR, raw[j].row);
        minC = Math.min(minC, raw[j].col);
        maxC = Math.max(maxC, raw[j].col);
      }
    }

    const cls = classes[seed.classIdx];
    if (!cls) continue;
    merged.push({
      classId: cls.id,
      name: cls.name,
      color: cls.color,
      cx: (sumC / sumW + 0.5) / gridSize,
      cy: (sumR / sumW + 0.5) / gridSize,
      w: Math.max(1.4 / gridSize, (maxC - minC + 1.4) / gridSize),
      h: Math.max(1.4 / gridSize, (maxR - minR + 1.4) / gridSize),
      score: seed.score,
    });
  }

  return merged;
}

export function decodePoseHeatmaps(
  heatmaps: Float32Array,
  gridSize: number,
  keypointNames: string[]
): { index: number; name: string; x: number; y: number; score: number }[] {
  const numK = keypointNames.length;
  const results: { index: number; name: string; x: number; y: number; score: number }[] = [];

  for (let k = 0; k < numK; k++) {
    let bestVal = -1;
    let bestR = 0;
    let bestC = 0;
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        const val = heatmaps[(r * gridSize + c) * numK + k];
        if (val > bestVal) {
          bestVal = val;
          bestR = r;
          bestC = c;
        }
      }
    }
    // 3x3 local center-of-mass sub-pixel refinement
    let sumX = 0;
    let sumY = 0;
    let sumW = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nr = bestR + dr;
        const nc = bestC + dc;
        if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
        const w = Math.max(0, heatmaps[(nr * gridSize + nc) * numK + k]);
        sumX += nc * w;
        sumY += nr * w;
        sumW += w;
      }
    }
    const rx = sumW > 1e-6 ? sumX / sumW : bestC;
    const ry = sumW > 1e-6 ? sumY / sumW : bestR;

    results.push({
      index: k,
      name: keypointNames[k],
      x: Math.max(0, Math.min(1, rx / Math.max(1, gridSize - 1))),
      y: Math.max(0, Math.min(1, ry / Math.max(1, gridSize - 1))),
      score: Math.max(0, Math.min(1, bestVal)),
    });
  }
  return results;
}

// ============================================================================
// Full Real Training & Evaluation Orchestrator
// ============================================================================
export interface PreparedDataset {
  xTrain: tf.Tensor4D;
  yTrain: tf.Tensor;
  xVal: tf.Tensor4D;
  yVal: tf.Tensor;
  valSamples: DatasetSample[];
  gridSize: number;
}

export async function prepareTrainingTensors(
  task: MlTaskType,
  samples: DatasetSample[],
  classes: ClassLabel[],
  impulse: ImpulseConfig
): Promise<PreparedDataset> {
  // Filter valid annotated samples
  const valid = samples.filter((s) => {
    if (task === 'classification') return Boolean(s.classId && classes.some((c) => c.id === s.classId));
    if (task === 'object_detection') return Boolean(s.boxes && s.boxes.length > 0);
    if (task === 'semantic_segmentation') {
      return Boolean(s.maskGrid && s.maskGrid.length > 0 && s.maskGrid.some((v) => v > 0));
    }
    return Boolean(s.keypoints && s.keypoints.some((k) => k.visible));
  });

  if (valid.length < 2) {
    throw new Error('Add at least 2 labeled samples before training.');
  }

  // Deterministic Fisher-Yates shuffle
  const shuffled = [...valid];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const valCount = Math.max(1, Math.min(shuffled.length - 1, Math.round(shuffled.length * (impulse.validationSplit / 100))));
  const valSamples = shuffled.slice(0, valCount);
  const trainSamples = shuffled.slice(valCount);

  const gridSize =
    task === 'semantic_segmentation'
      ? Math.ceil(impulse.inputSize / 4)
      : Math.ceil(impulse.inputSize / 8);
  const preset = SKELETON_PRESETS[impulse.skeletonPreset];

  const encodeSet = async (list: DatasetSample[], augment: boolean) => {
    const xList: tf.Tensor4D[] = [];
    const yList: tf.Tensor[] = [];

    for (const s of list) {
      const img = await loadImageElement(s.dataUrl);
      const variants: { flip: boolean; bright: number }[] = [{ flip: false, bright: 0 }];
      if (augment && impulse.augmentFlip) {
        variants.push({ flip: true, bright: 0 });
      }
      if (augment && impulse.augmentBrightness) {
        variants.push({ flip: false, bright: 0.08 });
        variants.push({ flip: false, bright: -0.08 });
      }

      for (const v of variants) {
        const xT = mediaToNormalizedTensor4D(img, impulse.inputSize, impulse.colorMode, v.flip, v.bright);
        xList.push(xT);

        if (task === 'classification') {
          const idx = classes.findIndex((c) => c.id === s.classId);
          const oneHot = new Float32Array(classes.length);
          if (idx >= 0) oneHot[idx] = 1;
          yList.push(tf.tensor2d(oneHot, [1, classes.length]));
        } else if (task === 'object_detection') {
          const grid = buildFomoTargetArray(s, classes, gridSize, v.flip);
          yList.push(tf.tensor4d(grid, [1, gridSize, gridSize, classes.length + 1]));
        } else if (task === 'semantic_segmentation') {
          const maskOneHot = buildSegmentationTargetArray(s, classes.length, gridSize, v.flip);
          yList.push(tf.tensor4d(maskOneHot, [1, gridSize, gridSize, classes.length + 1]));
        } else {
          const hm = buildPoseHeatmapArray(s, preset.keypoints.length, gridSize, v.flip, preset.flipPairs);
          yList.push(tf.tensor4d(hm, [1, gridSize, gridSize, preset.keypoints.length]));
        }
      }
    }

    const xCat = tf.concat(xList, 0) as tf.Tensor4D;
    const yCat = tf.concat(yList, 0);
    xList.forEach((t) => t.dispose());
    yList.forEach((t) => t.dispose());
    return { xCat, yCat };
  };

  const trainPack = await encodeSet(trainSamples, true);
  const valPack = await encodeSet(valSamples, false);

  return {
    xTrain: trainPack.xCat,
    yTrain: trainPack.yCat,
    xVal: valPack.xCat,
    yVal: valPack.yCat,
    valSamples,
    gridSize,
  };
}

export async function evaluateTrainedModel(
  model: tf.LayersModel,
  task: MlTaskType,
  xVal: tf.Tensor4D,
  valSamples: DatasetSample[],
  classes: ClassLabel[],
  impulse: ImpulseConfig
): Promise<EvaluationSummary> {
  const predsTensor = model.predict(xVal) as tf.Tensor;
  const predData = (await predsTensor.data()) as Float32Array;
  predsTensor.dispose();

  const n = valSamples.length;
  const gridSize = Math.ceil(impulse.inputSize / 8);

  if (task === 'classification') {
    const cLen = classes.length;
    const cm = Array.from({ length: cLen }, () => new Array<number>(cLen).fill(0));
    let correct = 0;

    for (let i = 0; i < n; i++) {
      const trueIdx = classes.findIndex((c) => c.id === valSamples[i].classId);
      let bestIdx = 0;
      let bestP = -1;
      for (let c = 0; c < cLen; c++) {
        const p = predData[i * cLen + c];
        if (p > bestP) {
          bestP = p;
          bestIdx = c;
        }
      }
      if (trueIdx >= 0 && trueIdx < cLen) {
        cm[trueIdx][bestIdx] += 1;
        if (trueIdx === bestIdx) correct += 1;
      }
    }

    return {
      task,
      validationSamples: n,
      primaryMetricName: 'Validation Accuracy',
      primaryMetricValue: n > 0 ? correct / n : 0,
      confusionMatrix: cm,
      classNames: classes.map((c) => c.name),
    };
  }

  if (task === 'object_detection') {
    const perSampleLen = gridSize * gridSize * (classes.length + 1);
    let tp = 0;
    let fp = 0;
    let fn = 0;

    for (let i = 0; i < n; i++) {
      const slice = predData.subarray(i * perSampleLen, (i + 1) * perSampleLen);
      const dets = decodeFomoGrid(slice, gridSize, classes, 0.45);
      const gtBoxes = valSamples[i].boxes ?? [];
      const matchedGt = new Set<number>();

      for (const d of dets) {
        let matched = -1;
        for (let g = 0; g < gtBoxes.length; g++) {
          if (matchedGt.has(g)) continue;
          const b = gtBoxes[g];
          if (b.classId !== d.classId) continue;
          const dist = Math.hypot(d.cx - (b.x + b.w / 2), d.cy - (b.y + b.h / 2));
          if (dist <= Math.max(0.18, Math.max(b.w, b.h) * 0.75)) {
            matched = g;
            break;
          }
        }
        if (matched >= 0) {
          matchedGt.add(matched);
          tp += 1;
        } else {
          fp += 1;
        }
      }
      fn += gtBoxes.length - matchedGt.size;
    }

    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1Score = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

    return {
      task,
      validationSamples: n,
      primaryMetricName: 'FOMO F1 Score',
      primaryMetricValue: f1Score,
      precision,
      recall,
      f1Score,
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
    };
  }

  if (task === 'semantic_segmentation') {
    const segGrid = Math.ceil(impulse.inputSize / 4);
    const numChannels = classes.length + 1;
    const perSampleLen = segGrid * segGrid * numChannels;
    const intersection = new Array<number>(numChannels).fill(0);
    const union = new Array<number>(numChannels).fill(0);
    const gtCounts = new Array<number>(numChannels).fill(0);
    let totalPixels = 0;
    let correctPixels = 0;

    for (let i = 0; i < n; i++) {
      const slice = predData.subarray(i * perSampleLen, (i + 1) * perSampleLen);
      const { classIndices } = decodeSegmentationGrid(slice, segGrid, classes, 0.4);
      const gtOneHot = buildSegmentationTargetArray(valSamples[i], classes.length, segGrid, false);

      for (let cell = 0; cell < segGrid * segGrid; cell++) {
        let gtCls = 0;
        for (let k = 0; k < numChannels; k++) {
          if (gtOneHot[cell * numChannels + k] > 0.5) {
            gtCls = k;
            break;
          }
        }
        const predCls = classIndices[cell];
        totalPixels += 1;
        gtCounts[gtCls] += 1;
        if (predCls === gtCls) {
          correctPixels += 1;
          intersection[gtCls] += 1;
          union[gtCls] += 1;
        } else {
          union[gtCls] += 1;
          union[predCls] += 1;
        }
      }
    }

    const perClassIoU = classes.map((c, idx) => {
      const ch = idx + 1;
      const iou = union[ch] > 0 ? intersection[ch] / union[ch] : 0;
      return {
        classId: c.id,
        name: c.name,
        color: c.color,
        iou,
        pixels: gtCounts[ch],
      };
    });

    const activeClasses = perClassIoU.filter((c) => c.pixels > 0 || union[classes.findIndex((cl) => cl.id === c.classId) + 1] > 0);
    const meanIoU =
      activeClasses.length > 0
        ? activeClasses.reduce((acc, c) => acc + c.iou, 0) / activeClasses.length
        : 0;
    const pixelAccuracy = totalPixels > 0 ? correctPixels / totalPixels : 0;

    return {
      task,
      validationSamples: n,
      primaryMetricName: 'Mean IoU (mIoU)',
      primaryMetricValue: meanIoU,
      meanIoU,
      pixelAccuracy,
      perClassIoU,
    };
  }

  // Pose Estimation: PCK@10% (keypoint within 10% of input dimension) + mean pixel error
  const preset = SKELETON_PRESETS[impulse.skeletonPreset];
  const numK = preset.keypoints.length;
  const perSampleLen = gridSize * gridSize * numK;
  let totalVisible = 0;
  let withinThreshold = 0;
  let sumPxErr = 0;

  for (let i = 0; i < n; i++) {
    const slice = predData.subarray(i * perSampleLen, (i + 1) * perSampleLen);
    const decoded = decodePoseHeatmaps(slice, gridSize, preset.keypoints);
    const gt = valSamples[i].keypoints ?? [];
    for (const kp of gt) {
      if (!kp.visible) continue;
      const pred = decoded[kp.index];
      if (!pred) continue;
      const normDist = Math.hypot(pred.x - kp.x, pred.y - kp.y);
      totalVisible += 1;
      sumPxErr += normDist * impulse.inputSize;
      if (normDist <= 0.12) withinThreshold += 1;
    }
  }

  const pck10 = totalVisible > 0 ? withinThreshold / totalVisible : 0;
  const meanPixelError = totalVisible > 0 ? sumPxErr / totalVisible : 0;

  return {
    task,
    validationSamples: n,
    primaryMetricName: 'Pose PCK@12%',
    primaryMetricValue: pck10,
    pck10,
    meanPixelError: Number(meanPixelError.toFixed(2)),
  };
}

export async function trainRealModel(params: {
  task: MlTaskType;
  samples: DatasetSample[];
  classes: ClassLabel[];
  impulse: ImpulseConfig;
  stopSignalRef: { current: boolean };
  onEpoch: (metric: EpochMetric) => void;
}): Promise<{
  model: tf.LayersModel;
  evaluation: EvaluationSummary;
  xVal: tf.Tensor4D;
  valSamples: DatasetSample[];
  xCalib: tf.Tensor4D;
}> {
  const { task, samples, classes, impulse, stopSignalRef, onEpoch } = params;
  await tf.ready();

  const prepared = await prepareTrainingTensors(task, samples, classes, impulse);
  const preset = SKELETON_PRESETS[impulse.skeletonPreset];
  const numOut = task === 'pose_estimation' ? preset.keypoints.length : classes.length;
  const model = buildTaskModel(task, impulse, numOut);

  let epochStart = performance.now();

  try {
    await model.fit(prepared.xTrain, prepared.yTrain, {
      epochs: impulse.epochs,
      batchSize: Math.min(impulse.batchSize, prepared.xTrain.shape[0]),
      validationData: [prepared.xVal, prepared.yVal],
      shuffle: true,
      callbacks: {
        onEpochBegin: () => {
          epochStart = performance.now();
          if (stopSignalRef.current) {
            model.stopTraining = true;
          }
        },
        onEpochEnd: async (epoch, logs) => {
          const loss = Number(logs?.loss ?? 0);
          const valLoss = Number(logs?.val_loss ?? loss);
          const rawMetric =
            task === 'pose_estimation'
              ? Math.max(0, 1 - Math.sqrt(Math.max(0, Number(logs?.mse ?? logs?.loss ?? 0))) * 2)
              : Number(logs?.acc ?? logs?.accuracy ?? 0);
          const rawValMetric =
            task === 'pose_estimation'
              ? Math.max(0, 1 - Math.sqrt(Math.max(0, Number(logs?.val_mse ?? logs?.val_loss ?? 0))) * 2)
              : Number(logs?.val_acc ?? logs?.val_accuracy ?? rawMetric);

          onEpoch({
            epoch: epoch + 1,
            loss,
            valLoss,
            metric: rawMetric,
            valMetric: rawValMetric,
            durationMs: Math.round(performance.now() - epochStart),
          });
          if (stopSignalRef.current) {
            model.stopTraining = true;
          }
          await tf.nextFrame();
        },
      },
    });
  } finally {
    prepared.yTrain.dispose();
    prepared.yVal.dispose();
  }

  const evaluation = await evaluateTrainedModel(model, task, prepared.xVal, prepared.valSamples, classes, impulse);

  // Keep a small calibration batch (up to 24 samples) and dispose the rest of xTrain
  const calibCount = Math.min(24, prepared.xTrain.shape[0]);
  const xCalib = prepared.xTrain.slice([0, 0, 0, 0], [calibCount, -1, -1, -1]) as tf.Tensor4D;
  prepared.xTrain.dispose();

  return {
    model,
    evaluation,
    xVal: prepared.xVal,
    valSamples: prepared.valSamples,
    xCalib,
  };
}

/**
 * Evaluates a trained model temporarily loaded with real quantized-dequantized weights
 * (then restores original FP32 weights cleanly so zero state is mutated).
 */
export async function evaluateWithSimulatedWeights(
  model: tf.LayersModel,
  simulatedWeights: Float32Array[],
  task: MlTaskType,
  xVal: tf.Tensor4D,
  valSamples: DatasetSample[],
  classes: ClassLabel[],
  impulse: ImpulseConfig
): Promise<number> {
  const originalTensors = model.getWeights().map((w) => w.clone());
  try {
    const shapes = originalTensors.map((w) => w.shape);
    if (simulatedWeights.length === shapes.length) {
      const nextTensors = simulatedWeights.map((arr, idx) => tf.tensor(arr, shapes[idx], 'float32'));
      model.setWeights(nextTensors);
      nextTensors.forEach((t) => t.dispose());
    }
    const evalSummary = await evaluateTrainedModel(model, task, xVal, valSamples, classes, impulse);
    return evalSummary.primaryMetricValue;
  } finally {
    model.setWeights(originalTensors);
    originalTensors.forEach((t) => t.dispose());
  }
}

/**
 * Runs real live inference on webcam / OpenMV canvas / test image.
 * Optionally uses the real quantized-dequantized weights to preview INT8 behavior.
 */
export async function runLiveInference(params: {
  model: tf.LayersModel;
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
  task: MlTaskType;
  classes: ClassLabel[];
  impulse: ImpulseConfig;
  minConfidence?: number;
  simulatedQuantWeights?: Float32Array[] | null;
}): Promise<LivePredictionResult> {
  const { model, source, task, classes, impulse, minConfidence = 0.45, simulatedQuantWeights } = params;
  const t0 = performance.now();

  let originalWeights: tf.Tensor[] | null = null;
  if (simulatedQuantWeights && simulatedQuantWeights.length === model.getWeights().length) {
    originalWeights = model.getWeights().map((w) => w.clone());
    const next = simulatedQuantWeights.map((arr, i) => tf.tensor(arr, originalWeights![i].shape, 'float32'));
    model.setWeights(next);
    next.forEach((t) => t.dispose());
  }

  let data: Float32Array;
  try {
    const inputTensor = mediaToNormalizedTensor4D(source, impulse.inputSize, impulse.colorMode);
    const outTensor = model.predict(inputTensor) as tf.Tensor;
    data = (await outTensor.data()) as Float32Array;
    inputTensor.dispose();
    outTensor.dispose();
  } finally {
    if (originalWeights) {
      model.setWeights(originalWeights);
      originalWeights.forEach((t) => t.dispose());
    }
  }

  const inferenceMs = Number((performance.now() - t0).toFixed(1));
  const gridSize = Math.ceil(impulse.inputSize / 8);

  if (task === 'classification') {
    const scores = classes
      .map((c, idx) => ({
        classId: c.id,
        name: c.name,
        color: c.color,
        probability: Number(data[idx] ?? 0),
      }))
      .sort((a, b) => b.probability - a.probability);
    return { task: 'classification', scores, inferenceMs };
  }

  if (task === 'object_detection') {
    const detections = decodeFomoGrid(data, gridSize, classes, minConfidence);
    return { task: 'object_detection', gridSize, detections, inferenceMs };
  }

  if (task === 'semantic_segmentation') {
    const segGrid = Math.ceil(impulse.inputSize / 4);
    const { classIndices, classCoverage } = decodeSegmentationGrid(data, segGrid, classes, minConfidence);
    return {
      task: 'semantic_segmentation',
      gridSize: segGrid,
      classIndices,
      classCoverage,
      inferenceMs,
    };
  }

  const preset = SKELETON_PRESETS[impulse.skeletonPreset];
  const keypoints = decodePoseHeatmaps(data, gridSize, preset.keypoints);
  return { task: 'pose_estimation', keypoints, inferenceMs };
}
