import * as tf from '@tensorflow/tfjs';
import {
  CompiledTfliteArtifact,
  ImpulseConfig,
  LayerHardwareAudit,
  MlTaskType,
  QuantizationMode,
  Stm32OptimizationConfig,
  Stm32ProfileReport,
  VerifiedTfliteHeader,
} from './types';

// ============================================================================
// TensorFlow Lite Schema v3 BuiltinOperator & TensorType Enums
// Exact numeric codes from tensorflow/lite/schema/schema_generated.h
// ============================================================================
const TFL_TENSOR_TYPE = {
  FLOAT32: 0,
  FLOAT16: 1,
  INT32: 2,
  UINT8: 3,
  INT8: 9,
} as const;

const TFL_BUILTIN_OP = {
  AVERAGE_POOL_2D: 1,
  CONV_2D: 3,
  DEPTHWISE_CONV_2D: 4,
  DEQUANTIZE: 6,
  FULLY_CONNECTED: 9,
  LOGISTIC: 14,
  MAX_POOL_2D: 17,
  RESHAPE: 22,
  SOFTMAX: 25,
  QUANTIZE: 114,
} as const;

// Exact union member indices from tensorflow/compiler/mlir/lite/schema/schema.fbs
const TFL_BUILTIN_OPTIONS = {
  NONE: 0,
  Conv2DOptions: 1,
  DepthwiseConv2DOptions: 2,
  Pool2DOptions: 5,
  FullyConnectedOptions: 8,
  SoftmaxOptions: 9,
  ReshapeOptions: 17,
} as const;

const TFL_ACTIVATION = {
  NONE: 0,
  RELU: 1,
  RELU6: 3,
} as const;

const TFL_PADDING = {
  SAME: 0,
  VALID: 1,
} as const;

// ============================================================================
// Minimal, Standards-Compliant FlatBuffers Binary Builder (Little-Endian)
// Produces verifiable TensorFlow Lite v3 (`TFL3`) FlatBuffer binaries.
// ============================================================================
class FlatBufferBuilder {
  private buf: Uint8Array;
  private view: DataView;
  private space: number;
  private minalign = 1;
  private vtable: number[] = [];
  private vtableInUse = 0;
  private objectStart = 0;
  private vtables: number[] = [];

  constructor(initialSize = 16384) {
    this.buf = new Uint8Array(initialSize);
    this.view = new DataView(this.buf.buffer);
    this.space = initialSize;
  }

  private grow(needed: number): void {
    if (this.space >= needed) return;
    let newSize = this.buf.length;
    while (newSize - (this.buf.length - this.space) < needed) {
      newSize *= 2;
    }
    const next = new Uint8Array(newSize);
    const used = this.buf.length - this.space;
    next.set(this.buf.subarray(this.space), newSize - used);
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
    this.space = newSize - used;
  }

  public offset(): number {
    return this.buf.length - this.space;
  }

  public prep(size: number, additionalBytes: number): void {
    if (size > this.minalign) this.minalign = size;
    const alignSize = (~(this.buf.length - this.space + additionalBytes) + 1) & (size - 1);
    this.grow(alignSize + size + additionalBytes);
    for (let i = 0; i < alignSize; i++) {
      this.buf[--this.space] = 0;
    }
  }

  private writeInt8(v: number): void {
    this.buf[--this.space] = v & 0xff;
  }

  private writeInt16(v: number): void {
    this.space -= 2;
    this.view.setInt16(this.space, v, true);
  }

  private writeUint16(v: number): void {
    this.space -= 2;
    this.view.setUint16(this.space, v, true);
  }

  private writeInt32(v: number): void {
    this.space -= 4;
    this.view.setInt32(this.space, v, true);
  }

  private writeUint32(v: number): void {
    this.space -= 4;
    this.view.setUint32(this.space, v, true);
  }

  private writeFloat32(v: number): void {
    this.space -= 4;
    this.view.setFloat32(this.space, v, true);
  }

  private writeInt64(v: number): void {
    // Little-endian signed 64-bit integer from JS safe int
    const low = v >>> 0;
    const high = Math.floor(v / 0x100000000) >>> 0;
    this.space -= 8;
    this.view.setUint32(this.space, low, true);
    this.view.setUint32(this.space + 4, high, true);
  }

  public addOffset(off: number): void {
    this.prep(4, 0);
    const rel = this.offset() - off + 4;
    this.writeInt32(rel);
  }

  public createString(str: string): number {
    const utf8 = new TextEncoder().encode(str);
    this.prep(1, 0);
    this.writeInt8(0); // null terminator
    this.prep(4, utf8.length);
    this.grow(utf8.length);
    this.space -= utf8.length;
    this.buf.set(utf8, this.space);
    this.prep(4, 0);
    this.writeInt32(utf8.length);
    return this.offset();
  }

  public createByteVector(bytes: Uint8Array): number {
    this.prep(4, bytes.length);
    this.grow(bytes.length);
    this.space -= bytes.length;
    this.buf.set(bytes, this.space);
    this.prep(4, 0);
    this.writeInt32(bytes.length);
    return this.offset();
  }

  public createInt32Vector(vals: number[]): number {
    this.prep(4, vals.length * 4);
    for (let i = vals.length - 1; i >= 0; i--) {
      this.writeInt32(vals[i]);
    }
    this.prep(4, 0);
    this.writeInt32(vals.length);
    return this.offset();
  }

  public createFloat32Vector(vals: number[]): number {
    this.prep(4, vals.length * 4);
    for (let i = vals.length - 1; i >= 0; i--) {
      this.writeFloat32(vals[i]);
    }
    this.prep(4, 0);
    this.writeInt32(vals.length);
    return this.offset();
  }

  public createInt64Vector(vals: number[]): number {
    this.prep(4, vals.length * 8);
    this.prep(8, vals.length * 8);
    for (let i = vals.length - 1; i >= 0; i--) {
      this.writeInt64(vals[i]);
    }
    this.prep(4, 0);
    this.writeInt32(vals.length);
    return this.offset();
  }

  public createOffsetVector(offsets: number[]): number {
    this.prep(4, offsets.length * 4);
    for (let i = offsets.length - 1; i >= 0; i--) {
      this.addOffset(offsets[i]);
    }
    this.prep(4, 0);
    this.writeInt32(offsets.length);
    return this.offset();
  }

  public startTable(numFields: number): void {
    this.vtable = new Array<number>(numFields).fill(0);
    this.vtableInUse = numFields;
    this.objectStart = this.offset();
  }

  public addFieldInt8(slot: number, val: number, defaultVal: number): void {
    if (val === defaultVal) return;
    this.prep(1, 0);
    this.writeInt8(val);
    this.vtable[slot] = this.offset();
  }

  public addFieldInt32(slot: number, val: number, defaultVal: number): void {
    if (val === defaultVal) return;
    this.prep(4, 0);
    this.writeInt32(val);
    this.vtable[slot] = this.offset();
  }

  public addFieldUint32(slot: number, val: number, defaultVal: number): void {
    if (val === defaultVal) return;
    this.prep(4, 0);
    this.writeUint32(val);
    this.vtable[slot] = this.offset();
  }

  public addFieldFloat32(slot: number, val: number, defaultVal: number): void {
    if (val === defaultVal) return;
    this.prep(4, 0);
    this.writeFloat32(val);
    this.vtable[slot] = this.offset();
  }

  public addFieldOffset(slot: number, off: number): void {
    if (off === 0) return;
    this.addOffset(off);
    this.vtable[slot] = this.offset();
  }

  public endTable(): number {
    this.prep(4, 0);
    this.writeInt32(0); // placeholder for vtable soffset
    const vtableloc = this.offset();

    let trimmed = this.vtableInUse;
    while (trimmed > 0 && this.vtable[trimmed - 1] === 0) {
      trimmed--;
    }

    for (let i = trimmed - 1; i >= 0; i--) {
      const off = this.vtable[i] !== 0 ? vtableloc - this.vtable[i] : 0;
      this.prep(2, 0);
      this.writeUint16(off);
    }

    const standardFields = 2;
    this.prep(2, 0);
    this.writeUint16(vtableloc - this.objectStart); // table size
    this.prep(2, 0);
    this.writeUint16((trimmed + standardFields) * 2); // vtable size

    const vtOffset = this.offset();
    // Write soffset from table back to vtable
    const tablePos = this.buf.length - vtableloc;
    this.view.setInt32(tablePos, vtOffset - vtableloc, true);
    this.vtables.push(vtOffset);
    return vtableloc;
  }

  public finish(rootTable: number, fileIdentifier: string): Uint8Array {
    this.prep(this.minalign, 8);
    if (fileIdentifier.length !== 4) {
      throw new Error('FlatBuffer file identifier must be 4 ASCII chars');
    }
    for (let i = 3; i >= 0; i--) {
      this.writeInt8(fileIdentifier.charCodeAt(i));
    }
    this.addOffset(rootTable);
    return this.buf.slice(this.space);
  }
}

// ============================================================================
// Float32 -> IEEE-754 Float16 Converter (Bit-Exact for FP16 Compression Mode)
// ============================================================================
function float32ToFloat16(val: number): number {
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = val;
  const x = u32[0];
  const sign = (x >> 16) & 0x8000;
  let mantissa = x & 0x007fffff;
  let exp = (x >> 23) & 0xff;
  if (exp === 0xff) {
    return sign | 0x7c00 | (mantissa ? 1 : 0);
  }
  exp = exp - 127 + 15;
  if (exp >= 31) return sign | 0x7c00;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mantissa = (mantissa | 0x00800000) >> (1 - exp);
    return sign | ((mantissa + 0x00001000) >> 13);
  }
  return sign | (exp << 10) | ((mantissa + 0x00001000) >> 13);
}

function float16ToFloat32(h: number): number {
  const sign = (h & 0x8000) << 16;
  const exp = (h >> 10) & 0x1f;
  const mant = h & 0x03ff;
  const u32 = new Uint32Array(1);
  const f32 = new Float32Array(u32.buffer);
  if (exp === 0) {
    if (mant === 0) {
      u32[0] = sign;
      return f32[0];
    }
    let e = -1;
    let m = mant;
    while ((m & 0x0400) === 0) {
      m <<= 1;
      e--;
    }
    m &= ~0x0400;
    u32[0] = sign | ((127 - 14 + e) << 23) | (m << 13);
    return f32[0];
  }
  if (exp === 31) {
    u32[0] = sign | 0x7f800000 | (mant << 13);
    return f32[0];
  }
  u32[0] = sign | ((exp - 15 + 127) << 23) | (mant << 13);
  return f32[0];
}

// ============================================================================
// Tensor Transpose Helpers (TF.js Kernel Layout -> TFLite OHWI / 1HWO Layout)
// ============================================================================
function transposeConv2dToOHWI(
  kernel: Float32Array,
  kH: number,
  kW: number,
  cIn: number,
  cOut: number
): Float32Array {
  // TF.js Conv2D kernel: [kH, kW, cIn, cOut] -> TFLite: [cOut, kH, kW, cIn]
  const out = new Float32Array(kernel.length);
  for (let o = 0; o < cOut; o++) {
    for (let h = 0; h < kH; h++) {
      for (let w = 0; w < kW; w++) {
        for (let i = 0; i < cIn; i++) {
          const srcIdx = ((h * kW + w) * cIn + i) * cOut + o;
          const dstIdx = ((o * kH + h) * kW + w) * cIn + i;
          out[dstIdx] = kernel[srcIdx];
        }
      }
    }
  }
  return out;
}

function transposeDenseToOI(kernel: Float32Array, inUnits: number, outUnits: number): Float32Array {
  // TF.js Dense kernel: [inUnits, outUnits] -> TFLite FullyConnected: [outUnits, inUnits]
  const out = new Float32Array(kernel.length);
  for (let o = 0; o < outUnits; o++) {
    for (let i = 0; i < inUnits; i++) {
      out[o * inUnits + i] = kernel[i * outUnits + o];
    }
  }
  return out;
}

function quantizeAsymmetric(
  minVal: number,
  maxVal: number,
  dtype: 'int8' | 'uint8'
): { scale: number; zeroPoint: number; min: number; max: number } {
  const qmin = dtype === 'int8' ? -128 : 0;
  const qmax = dtype === 'int8' ? 127 : 255;
  const rMin = Math.min(0, minVal);
  const rMax = Math.max(0, maxVal);
  const span = Math.max(1e-6, rMax - rMin);
  const scale = span / (qmax - qmin);
  const zpFloat = qmin - rMin / scale;
  const zeroPoint = Math.max(qmin, Math.min(qmax, Math.round(zpFloat)));
  return { scale, zeroPoint, min: rMin, max: rMax };
}

/**
 * TFLite Micro / CMSIS-NN strict quantization contract for INT8/UINT8 SOFTMAX & LOGISTIC outputs:
 * output->params.scale MUST equal 1/256 (0.00390625) and zero_point MUST equal -128 (INT8) or 0 (UINT8).
 */
function quantizeUnitProbability(
  dtype: 'int8' | 'uint8'
): { scale: number; zeroPoint: number; min: number; max: number } {
  return {
    scale: 1 / 256,
    zeroPoint: dtype === 'int8' ? -128 : 0,
    min: 0,
    max: 255 / 256,
  };
}

function pruneKernelByMagnitude(
  values: Float32Array,
  sparsity: number
): { pruned: Float32Array; zeroed: number } {
  if (sparsity <= 0.001) {
    let z = 0;
    for (let i = 0; i < values.length; i++) if (values[i] === 0) z++;
    return { pruned: new Float32Array(values), zeroed: z };
  }
  const absSorted = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) absSorted[i] = Math.abs(values[i]);
  absSorted.sort();
  const cutIndex = Math.min(values.length - 1, Math.floor(values.length * sparsity));
  const threshold = absSorted[cutIndex];
  const pruned = new Float32Array(values.length);
  let zeroed = 0;
  for (let i = 0; i < values.length; i++) {
    if (Math.abs(values[i]) <= threshold) {
      pruned[i] = 0;
      zeroed++;
    } else {
      pruned[i] = values[i];
    }
  }
  return { pruned, zeroed };
}

function quantizePerChannelSymmetric(
  weights: Float32Array,
  numChannels: number,
  channelAxis: 'first' | 'last',
  perChannel: boolean
): {
  qInt8: Int8Array;
  dequantFloat32: Float32Array;
  scales: number[];
  zeroPoints: number[];
  mse: number;
} {
  const n = weights.length;
  const qInt8 = new Int8Array(n);
  const dequantFloat32 = new Float32Array(n);
  const scales: number[] = [];
  const zeroPoints: number[] = [];

  if (!perChannel || numChannels <= 1) {
    let maxAbs = 1e-7;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(weights[i]);
      if (a > maxAbs) maxAbs = a;
    }
    const scale = maxAbs / 127;
    scales.push(scale);
    zeroPoints.push(0);
    let sqErr = 0;
    for (let i = 0; i < n; i++) {
      const q = Math.max(-127, Math.min(127, Math.round(weights[i] / scale)));
      qInt8[i] = q;
      const dq = q * scale;
      dequantFloat32[i] = dq;
      const diff = weights[i] - dq;
      sqErr += diff * diff;
    }
    return { qInt8, dequantFloat32, scales, zeroPoints, mse: sqErr / Math.max(1, n) };
  }

  const maxPerCh = new Float32Array(numChannels).fill(1e-7);
  const stride = Math.floor(n / numChannels);

  if (channelAxis === 'first') {
    for (let c = 0; c < numChannels; c++) {
      const base = c * stride;
      let maxAbs = 1e-7;
      for (let j = 0; j < stride; j++) {
        const a = Math.abs(weights[base + j]);
        if (a > maxAbs) maxAbs = a;
      }
      maxPerCh[c] = maxAbs;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const c = i % numChannels;
      const a = Math.abs(weights[i]);
      if (a > maxPerCh[c]) maxPerCh[c] = a;
    }
  }

  for (let c = 0; c < numChannels; c++) {
    scales.push(maxPerCh[c] / 127);
    zeroPoints.push(0);
  }

  let sqErr = 0;
  if (channelAxis === 'first') {
    for (let c = 0; c < numChannels; c++) {
      const scale = scales[c];
      const base = c * stride;
      for (let j = 0; j < stride; j++) {
        const idx = base + j;
        const q = Math.max(-127, Math.min(127, Math.round(weights[idx] / scale)));
        qInt8[idx] = q;
        const dq = q * scale;
        dequantFloat32[idx] = dq;
        const diff = weights[idx] - dq;
        sqErr += diff * diff;
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const c = i % numChannels;
      const scale = scales[c];
      const q = Math.max(-127, Math.min(127, Math.round(weights[i] / scale)));
      qInt8[i] = q;
      const dq = q * scale;
      dequantFloat32[i] = dq;
      const diff = weights[i] - dq;
      sqErr += diff * diff;
    }
  }

  return { qInt8, dequantFloat32, scales, zeroPoints, mse: sqErr / Math.max(1, n) };
}

// ============================================================================
// Internal Graph IR for TFLite v3 FlatBuffer Emission
// ============================================================================
interface IrTensor {
  name: string;
  shape: number[];
  type: number;
  bufferIndex: number;
  quant?: {
    min?: number[];
    max?: number[];
    scale: number[];
    zeroPoint: number[];
    quantizedDimension?: number;
  };
}

interface IrOperator {
  builtinCode: number;
  version?: number;
  inputs: number[];
  outputs: number[];
  optionsType: number;
  optionsData?: Record<string, number>;
}

function serializeTfliteGraph(
  tensors: IrTensor[],
  operators: IrOperator[],
  buffers: Uint8Array[],
  inputTensorIndex: number,
  outputTensorIndex: number,
  description: string
): Uint8Array {
  const fb = new FlatBufferBuilder(32768);

  // Deduplicate operator codes by (builtinCode, version) per TFLite Schema v3
  const uniqueCodes: Array<{ code: number; version: number }> = [];
  const codeToIndex = new Map<string, number>();
  for (const op of operators) {
    const version = op.version ?? 1;
    const key = `${op.builtinCode}:${version}`;
    if (!codeToIndex.has(key)) {
      codeToIndex.set(key, uniqueCodes.length);
      uniqueCodes.push({ code: op.builtinCode, version });
    }
  }

  // 1. Build Buffers (buffer 0 must always be empty per TFLite spec)
  const bufferOffsets: number[] = [];
  for (let i = 0; i < buffers.length; i++) {
    const raw = buffers[i];
    const dataVec = raw.length > 0 ? fb.createByteVector(raw) : 0;
    fb.startTable(1);
    if (dataVec !== 0) fb.addFieldOffset(0, dataVec);
    bufferOffsets.push(fb.endTable());
  }
  const buffersVec = fb.createOffsetVector(bufferOffsets);

  // 2. Build OperatorCodes with exact per-op schema versions for TFLM CMSIS-NN
  const opCodeOffsets: number[] = [];
  for (const { code, version } of uniqueCodes) {
    fb.startTable(4);
    fb.addFieldInt8(0, code <= 127 ? code : 127, 0); // deprecated_builtin_code
    fb.addFieldInt32(2, version, 1); // version (default 1 in schema)
    fb.addFieldInt32(3, code, 0); // builtin_code
    opCodeOffsets.push(fb.endTable());
  }
  const opCodesVec = fb.createOffsetVector(opCodeOffsets);

  // 3. Build Tensors
  const tensorOffsets: number[] = [];
  for (const t of tensors) {
    const shapeVec = fb.createInt32Vector(t.shape);
    const nameOff = fb.createString(t.name);
    let quantOff = 0;
    if (t.quant) {
      const minVec = t.quant.min ? fb.createFloat32Vector(t.quant.min) : 0;
      const maxVec = t.quant.max ? fb.createFloat32Vector(t.quant.max) : 0;
      const scaleVec = fb.createFloat32Vector(t.quant.scale);
      const zpVec = fb.createInt64Vector(t.quant.zeroPoint);
      fb.startTable(7);
      if (minVec) fb.addFieldOffset(0, minVec);
      if (maxVec) fb.addFieldOffset(1, maxVec);
      fb.addFieldOffset(2, scaleVec);
      fb.addFieldOffset(3, zpVec);
      fb.addFieldInt32(6, t.quant.quantizedDimension ?? 0, 0);
      quantOff = fb.endTable();
    }
    fb.startTable(8);
    fb.addFieldOffset(0, shapeVec);
    fb.addFieldInt8(1, t.type, 0);
    fb.addFieldUint32(2, t.bufferIndex, 0);
    fb.addFieldOffset(3, nameOff);
    if (quantOff) fb.addFieldOffset(4, quantOff);
    tensorOffsets.push(fb.endTable());
  }
  const tensorsVec = fb.createOffsetVector(tensorOffsets);

  // 4. Build Operators
  const opOffsets: number[] = [];
  for (const op of operators) {
    const inVec = fb.createInt32Vector(op.inputs);
    const outVec = fb.createInt32Vector(op.outputs);
    let optsOff = 0;
    const d = op.optionsData ?? {};
    if (op.optionsType === TFL_BUILTIN_OPTIONS.Conv2DOptions) {
      fb.startTable(6);
      fb.addFieldInt8(0, d.padding ?? TFL_PADDING.SAME, 0);
      fb.addFieldInt32(1, d.strideW ?? 1, 0);
      fb.addFieldInt32(2, d.strideH ?? 1, 0);
      fb.addFieldInt8(3, d.fusedActivation ?? TFL_ACTIVATION.NONE, 0);
      fb.addFieldInt32(4, 1, 1);
      fb.addFieldInt32(5, 1, 1);
      optsOff = fb.endTable();
    } else if (op.optionsType === TFL_BUILTIN_OPTIONS.DepthwiseConv2DOptions) {
      fb.startTable(7);
      fb.addFieldInt8(0, d.padding ?? TFL_PADDING.SAME, 0);
      fb.addFieldInt32(1, d.strideW ?? 1, 0);
      fb.addFieldInt32(2, d.strideH ?? 1, 0);
      fb.addFieldInt32(3, d.depthMultiplier ?? 1, 0);
      fb.addFieldInt8(4, d.fusedActivation ?? TFL_ACTIVATION.NONE, 0);
      fb.addFieldInt32(5, 1, 1);
      fb.addFieldInt32(6, 1, 1);
      optsOff = fb.endTable();
    } else if (op.optionsType === TFL_BUILTIN_OPTIONS.Pool2DOptions) {
      fb.startTable(6);
      fb.addFieldInt8(0, d.padding ?? TFL_PADDING.VALID, 0);
      fb.addFieldInt32(1, d.strideW ?? 2, 0);
      fb.addFieldInt32(2, d.strideH ?? 2, 0);
      fb.addFieldInt32(3, d.filterW ?? 2, 0);
      fb.addFieldInt32(4, d.filterH ?? 2, 0);
      fb.addFieldInt8(5, TFL_ACTIVATION.NONE, 0);
      optsOff = fb.endTable();
    } else if (op.optionsType === TFL_BUILTIN_OPTIONS.FullyConnectedOptions) {
      fb.startTable(4);
      fb.addFieldInt8(0, d.fusedActivation ?? TFL_ACTIVATION.NONE, 0);
      optsOff = fb.endTable();
    } else if (op.optionsType === TFL_BUILTIN_OPTIONS.SoftmaxOptions) {
      fb.startTable(1);
      fb.addFieldFloat32(0, 1.0, 0.0);
      optsOff = fb.endTable();
    } else if (op.optionsType === TFL_BUILTIN_OPTIONS.ReshapeOptions) {
      const ns = op.optionsData?.newShapeLen
        ? fb.createInt32Vector([1, op.optionsData.newShapeLen])
        : 0;
      fb.startTable(1);
      if (ns) fb.addFieldOffset(0, ns);
      optsOff = fb.endTable();
    }

    const opKey = `${op.builtinCode}:${op.version ?? 1}`;
    fb.startTable(6);
    fb.addFieldUint32(0, codeToIndex.get(opKey) ?? 0, 0);
    fb.addFieldOffset(1, inVec);
    fb.addFieldOffset(2, outVec);
    if (optsOff) {
      fb.addFieldInt8(3, op.optionsType, 0);
      fb.addFieldOffset(4, optsOff);
    }
    opOffsets.push(fb.endTable());
  }
  const opsVec = fb.createOffsetVector(opOffsets);

  // 5. Build SubGraph
  const sgInputsVec = fb.createInt32Vector([inputTensorIndex]);
  const sgOutputsVec = fb.createInt32Vector([outputTensorIndex]);
  const sgNameOff = fb.createString('main');
  fb.startTable(5);
  fb.addFieldOffset(0, tensorsVec);
  fb.addFieldOffset(1, sgInputsVec);
  fb.addFieldOffset(2, sgOutputsVec);
  fb.addFieldOffset(3, opsVec);
  fb.addFieldOffset(4, sgNameOff);
  const sgOff = fb.endTable();
  const subgraphsVec = fb.createOffsetVector([sgOff]);

  // 6. Build Root Model Table (TFLite Schema v3)
  const descOff = fb.createString(description);
  fb.startTable(5);
  fb.addFieldUint32(0, 3, 0); // schema version 3
  fb.addFieldOffset(1, opCodesVec);
  fb.addFieldOffset(2, subgraphsVec);
  fb.addFieldOffset(3, descOff);
  fb.addFieldOffset(4, buffersVec);
  const rootOff = fb.endTable();

  return fb.finish(rootOff, 'TFL3');
}

// ============================================================================
// Binary Structural Verifier: Reads emitted `.tflite` FlatBuffer back from disk
// ============================================================================
export function verifyTfliteFlatBuffer(bytes: Uint8Array): VerifiedTfliteHeader {
  try {
    if (bytes.length < 32) {
      return { valid: false, magic: '', schemaVersion: 0, operatorCodes: 0, tensors: 0, operators: 0, buffers: 0, totalBytes: bytes.length };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rootOffset = view.getUint32(0, true);
    const magic = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);

    const readFieldPos = (tablePos: number, fieldIndex: number): number => {
      const vtablePos = tablePos - view.getInt32(tablePos, true);
      const vtableLen = view.getUint16(vtablePos, true);
      const slotOffset = 4 + fieldIndex * 2;
      if (slotOffset >= vtableLen) return 0;
      const rel = view.getUint16(vtablePos + slotOffset, true);
      return rel === 0 ? 0 : tablePos + rel;
    };

    const readVectorLen = (fieldPos: number): number => {
      if (fieldPos === 0) return 0;
      const vecPos = fieldPos + view.getUint32(fieldPos, true);
      return view.getUint32(vecPos, true);
    };

    const versionPos = readFieldPos(rootOffset, 0);
    const schemaVersion = versionPos ? view.getUint32(versionPos, true) : 0;
    const opCodesPos = readFieldPos(rootOffset, 1);
    const subgraphsPos = readFieldPos(rootOffset, 2);
    const buffersPos = readFieldPos(rootOffset, 4);

    const operatorCodes = readVectorLen(opCodesPos);
    const buffers = readVectorLen(buffersPos);

    let tensors = 0;
    let operators = 0;
    if (subgraphsPos) {
      const sgVecPos = subgraphsPos + view.getUint32(subgraphsPos, true);
      const sgCount = view.getUint32(sgVecPos, true);
      if (sgCount > 0) {
        const sgEntryPos = sgVecPos + 4;
        const sgTablePos = sgEntryPos + view.getUint32(sgEntryPos, true);
        tensors = readVectorLen(readFieldPos(sgTablePos, 0));
        operators = readVectorLen(readFieldPos(sgTablePos, 3));
      }
    }

    return {
      valid: magic === 'TFL3' && schemaVersion === 3 && tensors > 0 && operators > 0,
      magic,
      schemaVersion,
      operatorCodes,
      tensors,
      operators,
      buffers,
      totalBytes: bytes.length,
    };
  } catch {
    return { valid: false, magic: 'ERR', schemaVersion: 0, operatorCodes: 0, tensors: 0, operators: 0, buffers: 0, totalBytes: bytes.length };
  }
}

// ============================================================================
// Real Calibration & STM32H743 Optimization Compiler
// ============================================================================
function resolveActivationCode(layer: tf.layers.Layer): number {
  const cfg = layer.getConfig() as Record<string, unknown>;
  const act = String(cfg.activation ?? '').toLowerCase();
  if (act === 'relu') return TFL_ACTIVATION.RELU;
  if (act === 'relu6') return TFL_ACTIVATION.RELU6;
  return TFL_ACTIVATION.NONE;
}

function align32(bytes: number, enabled: boolean): number {
  if (!enabled) return bytes;
  return Math.ceil(bytes / 32) * 32;
}

/**
 * Computes analytical STM32H743 feasibility BEFORE training so the user can tune
 * input resolution, color mode, and alpha in Edge Impulse style.
 */
export function estimateStm32PreTrainingBudget(
  task: MlTaskType,
  impulse: ImpulseConfig,
  numOutputs: number,
  quantization: QuantizationMode
): {
  estimatedMacs: number;
  estimatedArenaKb: number;
  estimatedFlashKb: number;
  estimatedLatencyMs: number;
  fitsSram: boolean;
} {
  const S = impulse.inputSize;
  const C0 = impulse.colorMode === 'RGB' ? 3 : 1;
  const ch = (base: number) => Math.max(8, Math.round(base * impulse.alpha));
  const c1 = ch(16);
  const c2 = ch(32);
  const c3 = ch(64);
  const c4 = ch(96);

  // Stage 1: Conv3x3 s=2 (S/2)
  const s1 = Math.ceil(S / 2);
  const mac1 = s1 * s1 * c1 * (3 * 3 * C0);
  // Stage 2: DW3x3 s=2 + PW1x1 (S/4)
  const s2 = Math.ceil(s1 / 2);
  const mac2 = s2 * s2 * c1 * 9 + s2 * s2 * c2 * c1;
  // Stage 3: DW3x3 (s=1 for semantic segmentation S/4, s=2 for S/8) + PW1x1
  const s3 = task === 'semantic_segmentation' ? s2 : Math.ceil(s2 / 2);
  const mac3 = s3 * s3 * c2 * 9 + s3 * s3 * c3 * c2;
  // Stage 4: DW3x3 s=1 + PW1x1
  const mac4 = s3 * s3 * c3 * 9 + s3 * s3 * c4 * c3;
  // Head
  const macHead =
    task === 'classification'
      ? c4 * Math.max(2, numOutputs)
      : s3 * s3 * c4 * Math.max(2, numOutputs);

  const totalMacs = mac1 + mac2 + mac3 + mac4 + macHead;
  const params =
    3 * 3 * C0 * c1 +
    c1 +
    (9 * c1 + c1 * c2 + c2) +
    (9 * c2 + c2 * c3 + c3) +
    (9 * c3 + c3 * c4 + c4) +
    c4 * Math.max(2, numOutputs) +
    Math.max(2, numOutputs);

  const elemBytes = quantization === 'int8_cmsis_nn' ? 1 : quantization === 'fp16_fpu' ? 2 : 4;
  const actBytes = quantization === 'int8_cmsis_nn' ? 1 : 4;
  const peakPairBytes = Math.max(
    S * S * C0 * actBytes + s1 * s1 * c1 * actBytes,
    s1 * s1 * c1 * actBytes + s2 * s2 * c2 * actBytes,
    s2 * s2 * c2 * actBytes + s3 * s3 * c3 * actBytes,
    s3 * s3 * c3 * actBytes + s3 * s3 * c4 * actBytes
  );
  const im2colBytes = quantization === 'int8_cmsis_nn' ? 2 * 9 * c3 * 2 : 0;
  const arenaBytes = peakPairBytes + im2colBytes + 12288; // TFLM runtime overhead
  const flashBytes = params * elemBytes + 6144; // FlatBuffer metadata overhead

  // STM32H743 Cortex-M7 @ 480 MHz: CMSIS-NN INT8 ~1.85 MACs/cycle vs FP32 FPU ~0.35 MACs/cycle
  const macsPerSec =
    quantization === 'int8_cmsis_nn' ? 480e6 * 1.65 : quantization === 'fp16_fpu' ? 480e6 * 0.42 : 480e6 * 0.34;
  const latencyMs = (totalMacs / macsPerSec) * 1000 + 2.4;

  return {
    estimatedMacs: Math.round(totalMacs),
    estimatedArenaKb: Number((arenaBytes / 1024).toFixed(1)),
    estimatedFlashKb: Number((flashBytes / 1024).toFixed(1)),
    estimatedLatencyMs: Number(latencyMs.toFixed(1)),
    fitsSram: arenaBytes <= 384 * 1024,
  };
}

/**
 * Compiles a REAL trained tf.LayersModel into a verified TensorFlow Lite v3 (.tflite)
 * FlatBuffer binary with STM32H743 CMSIS-NN INT8 quantization, pruning, calibration,
 * and hardware profiling.
 */
export async function optimizeAndCompileForStm32H7(params: {
  model: tf.LayersModel;
  task: MlTaskType;
  impulse: ImpulseConfig;
  optConfig: Stm32OptimizationConfig;
  labels: string[];
  calibrationInputs: tf.Tensor4D | null;
  fp32ValidationScore: number;
  evaluateQuantizedModel: (simulatedWeights: Float32Array[]) => Promise<number>;
}): Promise<CompiledTfliteArtifact> {
  const {
    model,
    task,
    impulse,
    optConfig,
    labels,
    calibrationInputs,
    fp32ValidationScore,
    evaluateQuantizedModel,
  } = params;

  // Step 1: Real Representative Dataset Activation Calibration (safe single-pass sequential apply; NEVER disposes parent layers)
  const layerRanges = new Map<string, { min: number; max: number }>();
  layerRanges.set('__input__', { min: 0, max: 1 });

  if (optConfig.calibrateWithDataset && calibrationInputs && calibrationInputs.shape[0] > 0) {
    const sampleCount = Math.min(24, calibrationInputs.shape[0]);
    const calibBatch = calibrationInputs.slice([0, 0, 0, 0], [sampleCount, -1, -1, -1]);
    let curr: tf.Tensor = calibBatch;
    try {
      for (const layer of model.layers) {
        if (layer.getClassName() === 'InputLayer') continue;
        const applied = layer.apply(curr, { training: false });
        const next = (Array.isArray(applied) ? applied[0] : applied) as tf.Tensor;
        const minT = next.min();
        const maxT = next.max();
        const minVal = (await minT.data())[0];
        const maxVal = (await maxT.data())[0];
        minT.dispose();
        maxT.dispose();
        layerRanges.set(layer.name, {
          min: Number.isFinite(minVal) ? minVal : 0,
          max: Number.isFinite(maxVal) ? maxVal : 1,
        });
        if (curr !== calibBatch) curr.dispose();
        curr = next;
      }
    } finally {
      if (curr !== calibBatch) curr.dispose();
      calibBatch.dispose();
    }
  } else {
    // Fallback deterministic bounds for ReLU6/Softmax/Sigmoid activations
    for (const layer of model.layers) {
      const cls = layer.getClassName();
      if (cls === 'Softmax' || cls === 'Activation') layerRanges.set(layer.name, { min: 0, max: 1 });
      else if (cls === 'ReLU') layerRanges.set(layer.name, { min: 0, max: 6 });
      else layerRanges.set(layer.name, { min: -2, max: 6 });
    }
  }

  // Helper to build a serialized binary for a given quantization mode
  const buildForMode = (mode: QuantizationMode, recordSimWeights: boolean) => {
    const buffers: Uint8Array[] = [new Uint8Array(0)]; // buffer 0 empty
    const tensors: IrTensor[] = [];
    const operators: IrOperator[] = [];
    const layerAudits: LayerHardwareAudit[] = [];
    const simulatedWeights: Float32Array[] = [];

    const isInt8 = mode === 'int8_cmsis_nn';
    const isFp16 = mode === 'fp16_fpu';
    // TFLM CMSIS-NN Conv2D/DepthwiseConv2D/FC INT8 kernels require homogeneous INT8 internal activations + INT8 weights.
    // When user selects `uint8` model input, insert a standard TFLite QUANTIZE (UINT8 -> INT8) adapter op at entry.
    const actDtypeCode = isInt8 ? TFL_TENSOR_TYPE.INT8 : TFL_TENSOR_TYPE.FLOAT32;
    const inputDtypeCode = isInt8
      ? optConfig.inputDtype === 'uint8'
        ? TFL_TENSOR_TYPE.UINT8
        : TFL_TENSOR_TYPE.INT8
      : TFL_TENSOR_TYPE.FLOAT32;

    const inChannels = impulse.colorMode === 'RGB' ? 3 : 1;
    const inputShape = [1, impulse.inputSize, impulse.inputSize, inChannels];
    const inRange = layerRanges.get('__input__') ?? { min: 0, max: 1 };
    const inQuant = isInt8 ? quantizeAsymmetric(inRange.min, inRange.max, optConfig.inputDtype) : null;

    tensors.push({
      name: 'input_image',
      shape: inputShape,
      type: inputDtypeCode,
      bufferIndex: 0,
      quant: inQuant
        ? { min: [inQuant.min], max: [inQuant.max], scale: [inQuant.scale], zeroPoint: [inQuant.zeroPoint] }
        : undefined,
    });

    let prevTensorIdx = 0;
    let prevShape = inputShape;
    let prevScale = inQuant ? inQuant.scale : 1.0;

    if (isInt8 && optConfig.inputDtype === 'uint8') {
      const int8EntryQuant = quantizeAsymmetric(inRange.min, inRange.max, 'int8');
      const int8EntryIdx = tensors.length;
      tensors.push({
        name: 'input_image/quantize_int8',
        shape: inputShape,
        type: TFL_TENSOR_TYPE.INT8,
        bufferIndex: 0,
        quant: {
          min: [int8EntryQuant.min],
          max: [int8EntryQuant.max],
          scale: [int8EntryQuant.scale],
          zeroPoint: [int8EntryQuant.zeroPoint],
        },
      });
      operators.push({
        builtinCode: TFL_BUILTIN_OP.QUANTIZE,
        version: 2,
        inputs: [0],
        outputs: [int8EntryIdx],
        optionsType: TFL_BUILTIN_OPTIONS.NONE,
      });
      prevTensorIdx = int8EntryIdx;
      prevScale = int8EntryQuant.scale;
    }

    let totalParams = 0;
    let nonZeroParams = 0;
    let totalMacs = 0;
    let totalSqErr = 0;
    let totalQuantWeights = 0;
    let peakArenaBytes = 0;

    const pushBuffer = (arr: ArrayBufferView): number => {
      const idx = buffers.length;
      buffers.push(new Uint8Array(arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength)));
      return idx;
    };

    const actElemBytes = isInt8 ? 1 : 4;

    for (const layer of model.layers) {
      const cls = layer.getClassName();
      if (cls === 'InputLayer' || cls === 'Dropout' || cls === 'SpatialDropout2D') continue;

      const outShapeRaw = layer.outputShape as number[];
      const outShape = outShapeRaw.map((d, idx) => (idx === 0 || d === null ? 1 : Number(d)));
      const range = layerRanges.get(layer.name) ?? { min: 0, max: 6 };
      const outQuant = isInt8 ? quantizeAsymmetric(range.min, range.max, 'int8') : null;

      const rawWeights = layer.getWeights();

      if (cls === 'Conv2D' || cls === 'DepthwiseConv2D') {
        const cfg = layer.getConfig() as Record<string, unknown>;
        const strides = (cfg.strides as number[]) ?? [1, 1];
        const padding = String(cfg.padding ?? 'same').toLowerCase() === 'valid' ? TFL_PADDING.VALID : TFL_PADDING.SAME;
        const fusedAct = resolveActivationCode(layer);

        const kernelData = rawWeights[0].dataSync() as Float32Array;
        const biasData = rawWeights.length > 1 ? (rawWeights[1].dataSync() as Float32Array) : new Float32Array(outShape[3]);
        const kShape = rawWeights[0].shape; // [kH, kW, cIn, cOut/mult]
        const [kH, kW, cIn, c4] = kShape;
        const isDepthwise = cls === 'DepthwiseConv2D';
        const cOut = isDepthwise ? cIn * c4 : c4;

        // 1. Real Magnitude Pruning
        const { pruned, zeroed } = pruneKernelByMagnitude(kernelData, optConfig.pruningSparsity);
        totalParams += pruned.length + biasData.length;
        nonZeroParams += pruned.length - zeroed + biasData.length;

        // Transpose to TFLite layout: Conv2D -> [cOut, kH, kW, cIn], Depthwise -> [1, kH, kW, cOut]
        const origTflKernel = isDepthwise ? new Float32Array(kernelData) : transposeConv2dToOHWI(kernelData, kH, kW, cIn, cOut);
        const tflKernel = isDepthwise ? new Float32Array(pruned) : transposeConv2dToOHWI(pruned, kH, kW, cIn, cOut);
        const tflKernelShape = isDepthwise ? [1, kH, kW, cOut] : [cOut, kH, kW, cIn];

        let weightTensorIdx = 0;
        let biasTensorIdx = 0;

        if (isInt8) {
          const q = quantizePerChannelSymmetric(
            tflKernel,
            cOut,
            isDepthwise ? 'last' : 'first',
            optConfig.perChannelWeights
          );
          let layerSqErr = 0;
          for (let i = 0; i < origTflKernel.length; i++) {
            const diff = origTflKernel[i] - q.dequantFloat32[i];
            layerSqErr += diff * diff;
          }
          totalSqErr += layerSqErr;
          totalQuantWeights += origTflKernel.length;

          const wBuf = pushBuffer(q.qInt8);
          weightTensorIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/kernel`,
            shape: tflKernelShape,
            type: TFL_TENSOR_TYPE.INT8,
            bufferIndex: wBuf,
            quant: {
              scale: q.scales,
              zeroPoint: q.zeroPoints,
              quantizedDimension: isDepthwise ? 3 : 0,
            },
          });

          // Int32 bias quantized by (prevScale * wScale[c])
          const biasInt32 = new Int32Array(cOut);
          const biasScales: number[] = [];
          const biasZps: number[] = [];
          for (let c = 0; c < cOut; c++) {
            const ws = q.scales[Math.min(c, q.scales.length - 1)];
            const bs = Math.max(1e-9, prevScale * ws);
            biasScales.push(bs);
            biasZps.push(0);
            biasInt32[c] = Math.round(biasData[c] / bs);
          }
          const bBuf = pushBuffer(biasInt32);
          biasTensorIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/bias`,
            shape: [cOut],
            type: TFL_TENSOR_TYPE.INT32,
            bufferIndex: bBuf,
            quant: { scale: biasScales, zeroPoint: biasZps, quantizedDimension: 0 },
          });

          if (recordSimWeights) {
            // Re-transpose dequantized kernel back into TF.js layout for live INT8 simulation
            if (isDepthwise) {
              simulatedWeights.push(new Float32Array(q.dequantFloat32));
            } else {
              const back = new Float32Array(q.dequantFloat32.length);
              for (let o = 0; o < cOut; o++) {
                for (let h = 0; h < kH; h++) {
                  for (let w = 0; w < kW; w++) {
                    for (let i = 0; i < cIn; i++) {
                      back[((h * kW + w) * cIn + i) * cOut + o] =
                        q.dequantFloat32[((o * kH + h) * kW + w) * cIn + i];
                    }
                  }
                }
              }
              simulatedWeights.push(back);
            }
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        } else if (isFp16) {
          const w16 = new Uint16Array(tflKernel.length);
          const dq = new Float32Array(tflKernel.length);
          let sqErr = 0;
          for (let i = 0; i < tflKernel.length; i++) {
            w16[i] = float32ToFloat16(tflKernel[i]);
            dq[i] = float16ToFloat32(w16[i]);
            const d = tflKernel[i] - dq[i];
            sqErr += d * d;
          }
          totalSqErr += sqErr;
          totalQuantWeights += tflKernel.length;

          const b16 = new Uint16Array(biasData.length);
          for (let i = 0; i < biasData.length; i++) b16[i] = float32ToFloat16(biasData[i]);

          const w16Idx = tensors.length;
          tensors.push({ name: `${layer.name}/kernel_fp16`, shape: tflKernelShape, type: TFL_TENSOR_TYPE.FLOAT16, bufferIndex: pushBuffer(w16) });
          weightTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/kernel_dequant`, shape: tflKernelShape, type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: 0 });
          operators.push({
            builtinCode: TFL_BUILTIN_OP.DEQUANTIZE,
            version: 2,
            inputs: [w16Idx],
            outputs: [weightTensorIdx],
            optionsType: TFL_BUILTIN_OPTIONS.NONE,
          });

          const b16Idx = tensors.length;
          tensors.push({ name: `${layer.name}/bias_fp16`, shape: [cOut], type: TFL_TENSOR_TYPE.FLOAT16, bufferIndex: pushBuffer(b16) });
          biasTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/bias_dequant`, shape: [cOut], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: 0 });
          operators.push({
            builtinCode: TFL_BUILTIN_OP.DEQUANTIZE,
            version: 2,
            inputs: [b16Idx],
            outputs: [biasTensorIdx],
            optionsType: TFL_BUILTIN_OPTIONS.NONE,
          });

          if (recordSimWeights) {
            const simK = new Float32Array(pruned.length);
            for (let i = 0; i < pruned.length; i++) simK[i] = float16ToFloat32(float32ToFloat16(pruned[i]));
            simulatedWeights.push(simK);
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        } else {
          weightTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/kernel`, shape: tflKernelShape, type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: pushBuffer(tflKernel) });
          biasTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/bias`, shape: [cOut], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: pushBuffer(biasData) });
          if (recordSimWeights) {
            simulatedWeights.push(new Float32Array(pruned));
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        }

        const outTensorIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/output`,
          shape: outShape,
          type: actDtypeCode,
          bufferIndex: 0,
          quant: outQuant
            ? { min: [outQuant.min], max: [outQuant.max], scale: [outQuant.scale], zeroPoint: [outQuant.zeroPoint] }
            : undefined,
        });

        operators.push({
          builtinCode: isDepthwise ? TFL_BUILTIN_OP.DEPTHWISE_CONV_2D : TFL_BUILTIN_OP.CONV_2D,
          version: isInt8 ? 3 : 1,
          inputs: [prevTensorIdx, weightTensorIdx, biasTensorIdx],
          outputs: [outTensorIdx],
          optionsType: isDepthwise ? TFL_BUILTIN_OPTIONS.DepthwiseConv2DOptions : TFL_BUILTIN_OPTIONS.Conv2DOptions,
          optionsData: {
            padding,
            strideH: strides[0] ?? 1,
            strideW: strides[1] ?? 1,
            depthMultiplier: isDepthwise ? c4 : 1,
            fusedActivation: fusedAct,
          },
        });

        const macs = isDepthwise
          ? outShape[1] * outShape[2] * cOut * (kH * kW)
          : outShape[1] * outShape[2] * cOut * (kH * kW * cIn);
        totalMacs += macs;

        const inBytes = align32(prevShape.reduce((a, b) => a * b, 1) * actElemBytes, optConfig.alignAxiCacheLines32B);
        const outBytes = align32(outShape.reduce((a, b) => a * b, 1) * actElemBytes, optConfig.alignAxiCacheLines32B);
        const scratchBytes = isInt8
          ? align32(2 * kH * kW * (isDepthwise ? cOut : cIn) * 2, optConfig.alignAxiCacheLines32B)
          : 0;
        peakArenaBytes = Math.max(peakArenaBytes, inBytes + outBytes + scratchBytes);

        layerAudits.push({
          name: layer.name,
          opType: isDepthwise ? 'DEPTHWISE_CONV_2D' : 'CONV_2D',
          inputShape: [...prevShape],
          outputShape: [...outShape],
          params: pruned.length + biasData.length,
          macs,
          cmsisKernel: isInt8
            ? isDepthwise
              ? 'arm_depthwise_conv_s8_opt (SIMD)'
              : kH === 1 && kW === 1
                ? 'arm_convolve_1x1_s8_fast (SIMD)'
                : 'arm_convolve_wrapper_s8 (SIMD)'
            : 'TFLM Reference FPUv5',
          simdAccelerated: isInt8,
          activationBytes: outBytes,
          scratchBytes,
        });

        prevTensorIdx = outTensorIdx;
        prevShape = outShape;
        prevScale = outQuant ? outQuant.scale : 1.0;

        // If layer has sigmoid/softmax activation on Conv2D (FOMO / Segmentation / Pose head), append op
        const actName = String(cfg.activation ?? '').toLowerCase();
        if (actName === 'softmax' || actName === 'sigmoid') {
          const postIdx = tensors.length;
          const postQuant = isInt8 ? quantizeUnitProbability('int8') : null;
          tensors.push({
            name: `${layer.name}/${actName}`,
            shape: outShape,
            type: actDtypeCode,
            bufferIndex: 0,
            quant: postQuant
              ? { min: [postQuant.min], max: [postQuant.max], scale: [postQuant.scale], zeroPoint: [postQuant.zeroPoint] }
              : undefined,
          });
          operators.push({
            builtinCode: actName === 'softmax' ? TFL_BUILTIN_OP.SOFTMAX : TFL_BUILTIN_OP.LOGISTIC,
            version: isInt8 ? 2 : 1,
            inputs: [prevTensorIdx],
            outputs: [postIdx],
            optionsType: actName === 'softmax' ? TFL_BUILTIN_OPTIONS.SoftmaxOptions : TFL_BUILTIN_OPTIONS.NONE,
          });
          layerAudits.push({
            name: `${layer.name}_${actName}`,
            opType: actName === 'softmax' ? 'SOFTMAX' : 'LOGISTIC',
            inputShape: [...outShape],
            outputShape: [...outShape],
            params: 0,
            macs: outShape.reduce((a, b) => a * b, 1),
            cmsisKernel: isInt8
              ? actName === 'softmax'
                ? 'arm_softmax_s8 (LUT SIMD)'
                : 'arm_elementwise_logistic_s8'
              : 'FPUv5 Math',
            simdAccelerated: isInt8,
            activationBytes: outBytes,
            scratchBytes: 0,
          });
          prevTensorIdx = postIdx;
          prevScale = postQuant ? postQuant.scale : 1.0;
        }
      } else if (cls === 'GlobalAveragePooling2D' || cls === 'AveragePooling2D' || cls === 'MaxPooling2D') {
        const isGlobal = cls === 'GlobalAveragePooling2D';
        const isMax = cls === 'MaxPooling2D';
        const filterH = isGlobal ? prevShape[1] : 2;
        const filterW = isGlobal ? prevShape[2] : 2;
        const poolOutShape = isGlobal ? [1, 1, 1, prevShape[3]] : outShape;

        const outIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/pool`,
          shape: poolOutShape,
          type: actDtypeCode,
          bufferIndex: 0,
          quant: outQuant
            ? { min: [outQuant.min], max: [outQuant.max], scale: [outQuant.scale], zeroPoint: [outQuant.zeroPoint] }
            : undefined,
        });
        operators.push({
          builtinCode: isMax ? TFL_BUILTIN_OP.MAX_POOL_2D : TFL_BUILTIN_OP.AVERAGE_POOL_2D,
          version: isInt8 ? 2 : 1,
          inputs: [prevTensorIdx],
          outputs: [outIdx],
          optionsType: TFL_BUILTIN_OPTIONS.Pool2DOptions,
          optionsData: { padding: TFL_PADDING.VALID, strideH: filterH, strideW: filterW, filterH, filterW },
        });

        const inBytes = align32(prevShape.reduce((a, b) => a * b, 1) * actElemBytes, optConfig.alignAxiCacheLines32B);
        const outBytes = align32(poolOutShape.reduce((a, b) => a * b, 1) * actElemBytes, optConfig.alignAxiCacheLines32B);
        peakArenaBytes = Math.max(peakArenaBytes, inBytes + outBytes);

        layerAudits.push({
          name: layer.name,
          opType: isMax ? 'MAX_POOL_2D' : 'AVERAGE_POOL_2D',
          inputShape: [...prevShape],
          outputShape: [...poolOutShape],
          params: 0,
          macs: prevShape.reduce((a, b) => a * b, 1),
          cmsisKernel: isInt8 ? (isMax ? 'arm_max_pool_s8 (SIMD)' : 'arm_avgpool_s8 (SIMD)') : 'TFLM Reference FPUv5',
          simdAccelerated: isInt8,
          activationBytes: outBytes,
          scratchBytes: 0,
        });

        prevTensorIdx = outIdx;
        prevShape = poolOutShape;
        prevScale = outQuant ? outQuant.scale : 1.0;

        // GlobalAveragePooling2D flattens [1,1,1,C] -> [1,C] with explicit int32 shape tensor for TFLM
        if (isGlobal) {
          const flatShape = [1, prevShape[3]];
          const shapeTensorIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/reshape_shape`,
            shape: [2],
            type: TFL_TENSOR_TYPE.INT32,
            bufferIndex: pushBuffer(new Int32Array(flatShape)),
          });
          const flatIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/reshape`,
            shape: flatShape,
            type: actDtypeCode,
            bufferIndex: 0,
            quant: outQuant
              ? { min: [outQuant.min], max: [outQuant.max], scale: [outQuant.scale], zeroPoint: [outQuant.zeroPoint] }
              : undefined,
          });
          operators.push({
            builtinCode: TFL_BUILTIN_OP.RESHAPE,
            inputs: [prevTensorIdx, shapeTensorIdx],
            outputs: [flatIdx],
            optionsType: TFL_BUILTIN_OPTIONS.ReshapeOptions,
            optionsData: { newShapeLen: prevShape[3] },
          });
          prevTensorIdx = flatIdx;
          prevShape = flatShape;
        }
      } else if (cls === 'Flatten') {
        const flatLen = prevShape.reduce((a, b) => a * b, 1);
        const flatShape = [1, flatLen];
        const shapeTensorIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/flatten_shape`,
          shape: [2],
          type: TFL_TENSOR_TYPE.INT32,
          bufferIndex: pushBuffer(new Int32Array(flatShape)),
        });
        const flatIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/flatten`,
          shape: flatShape,
          type: actDtypeCode,
          bufferIndex: 0,
          quant: outQuant
            ? { min: [outQuant.min], max: [outQuant.max], scale: [outQuant.scale], zeroPoint: [outQuant.zeroPoint] }
            : undefined,
        });
        operators.push({
          builtinCode: TFL_BUILTIN_OP.RESHAPE,
          inputs: [prevTensorIdx, shapeTensorIdx],
          outputs: [flatIdx],
          optionsType: TFL_BUILTIN_OPTIONS.ReshapeOptions,
          optionsData: { newShapeLen: flatLen },
        });
        prevTensorIdx = flatIdx;
        prevShape = flatShape;
      } else if (cls === 'Softmax' || cls === 'Activation') {
        const cfg = layer.getConfig() as Record<string, unknown>;
        const isSoftmax = cls === 'Softmax' || String(cfg.activation ?? '').toLowerCase() === 'softmax';
        const probQuant = isInt8 ? quantizeUnitProbability('int8') : null;
        const probIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/output`,
          shape: [...prevShape],
          type: actDtypeCode,
          bufferIndex: 0,
          quant: probQuant
            ? { min: [probQuant.min], max: [probQuant.max], scale: [probQuant.scale], zeroPoint: [probQuant.zeroPoint] }
            : undefined,
        });
        operators.push({
          builtinCode: isSoftmax ? TFL_BUILTIN_OP.SOFTMAX : TFL_BUILTIN_OP.LOGISTIC,
          version: isInt8 ? 2 : 1,
          inputs: [prevTensorIdx],
          outputs: [probIdx],
          optionsType: isSoftmax ? TFL_BUILTIN_OPTIONS.SoftmaxOptions : TFL_BUILTIN_OPTIONS.NONE,
        });
        const elemCount = prevShape.reduce((a, b) => a * b, 1);
        const actBytes = align32(elemCount * actElemBytes, optConfig.alignAxiCacheLines32B);
        layerAudits.push({
          name: layer.name,
          opType: isSoftmax ? 'SOFTMAX' : 'LOGISTIC',
          inputShape: [...prevShape],
          outputShape: [...prevShape],
          params: 0,
          macs: elemCount,
          cmsisKernel: isInt8
            ? isSoftmax
              ? 'arm_softmax_s8 (LUT SIMD)'
              : 'arm_elementwise_logistic_s8'
            : 'FPUv5 Math',
          simdAccelerated: isInt8,
          activationBytes: actBytes,
          scratchBytes: 0,
        });
        prevTensorIdx = probIdx;
        prevScale = probQuant ? probQuant.scale : 1.0;
      } else if (cls === 'Dense') {
        const cfg = layer.getConfig() as Record<string, unknown>;
        const kernelData = rawWeights[0].dataSync() as Float32Array;
        const biasData = rawWeights.length > 1 ? (rawWeights[1].dataSync() as Float32Array) : new Float32Array(outShape[1]);
        const [inUnits, outUnits] = rawWeights[0].shape;

        const { pruned, zeroed } = pruneKernelByMagnitude(kernelData, optConfig.pruningSparsity);
        totalParams += pruned.length + biasData.length;
        nonZeroParams += pruned.length - zeroed + biasData.length;

        const tflKernel = transposeDenseToOI(pruned, inUnits, outUnits);
        let weightTensorIdx = 0;
        let biasTensorIdx = 0;

        if (isInt8) {
          const q = quantizePerChannelSymmetric(tflKernel, outUnits, 'first', false); // FC uses per-tensor in TFLM CMSIS-NN
          totalSqErr += q.mse * tflKernel.length;
          totalQuantWeights += tflKernel.length;

          weightTensorIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/weights`,
            shape: [outUnits, inUnits],
            type: TFL_TENSOR_TYPE.INT8,
            bufferIndex: pushBuffer(q.qInt8),
            quant: { scale: q.scales, zeroPoint: q.zeroPoints, quantizedDimension: 0 },
          });

          const bs = Math.max(1e-9, prevScale * q.scales[0]);
          const biasInt32 = new Int32Array(outUnits);
          for (let o = 0; o < outUnits; o++) biasInt32[o] = Math.round(biasData[o] / bs);
          biasTensorIdx = tensors.length;
          tensors.push({
            name: `${layer.name}/bias`,
            shape: [outUnits],
            type: TFL_TENSOR_TYPE.INT32,
            bufferIndex: pushBuffer(biasInt32),
            quant: { scale: [bs], zeroPoint: [0], quantizedDimension: 0 },
          });

          if (recordSimWeights) {
            const back = new Float32Array(inUnits * outUnits);
            for (let o = 0; o < outUnits; o++) {
              for (let i = 0; i < inUnits; i++) {
                back[i * outUnits + o] = q.dequantFloat32[o * inUnits + i];
              }
            }
            simulatedWeights.push(back);
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        } else if (isFp16) {
          const w16 = new Uint16Array(tflKernel.length);
          let sqErr = 0;
          for (let i = 0; i < tflKernel.length; i++) {
            w16[i] = float32ToFloat16(tflKernel[i]);
            const d = tflKernel[i] - float16ToFloat32(w16[i]);
            sqErr += d * d;
          }
          totalSqErr += sqErr;
          totalQuantWeights += tflKernel.length;

          const b16 = new Uint16Array(biasData.length);
          for (let i = 0; i < biasData.length; i++) b16[i] = float32ToFloat16(biasData[i]);

          const w16Idx = tensors.length;
          tensors.push({ name: `${layer.name}/weights_fp16`, shape: [outUnits, inUnits], type: TFL_TENSOR_TYPE.FLOAT16, bufferIndex: pushBuffer(w16) });
          weightTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/weights_dequant`, shape: [outUnits, inUnits], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: 0 });
          operators.push({
            builtinCode: TFL_BUILTIN_OP.DEQUANTIZE,
            version: 2,
            inputs: [w16Idx],
            outputs: [weightTensorIdx],
            optionsType: TFL_BUILTIN_OPTIONS.NONE,
          });

          const b16Idx = tensors.length;
          tensors.push({ name: `${layer.name}/bias_fp16`, shape: [outUnits], type: TFL_TENSOR_TYPE.FLOAT16, bufferIndex: pushBuffer(b16) });
          biasTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/bias_dequant`, shape: [outUnits], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: 0 });
          operators.push({
            builtinCode: TFL_BUILTIN_OP.DEQUANTIZE,
            version: 2,
            inputs: [b16Idx],
            outputs: [biasTensorIdx],
            optionsType: TFL_BUILTIN_OPTIONS.NONE,
          });

          if (recordSimWeights) {
            const simK = new Float32Array(pruned.length);
            for (let i = 0; i < pruned.length; i++) simK[i] = float16ToFloat32(float32ToFloat16(pruned[i]));
            simulatedWeights.push(simK);
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        } else {
          weightTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/weights`, shape: [outUnits, inUnits], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: pushBuffer(tflKernel) });
          biasTensorIdx = tensors.length;
          tensors.push({ name: `${layer.name}/bias`, shape: [outUnits], type: TFL_TENSOR_TYPE.FLOAT32, bufferIndex: pushBuffer(biasData) });
          if (recordSimWeights) {
            simulatedWeights.push(new Float32Array(pruned));
            if (rawWeights.length > 1) simulatedWeights.push(new Float32Array(biasData));
          }
        }

        const fcOutIdx = tensors.length;
        tensors.push({
          name: `${layer.name}/logits`,
          shape: [1, outUnits],
          type: actDtypeCode,
          bufferIndex: 0,
          quant: outQuant
            ? { min: [outQuant.min], max: [outQuant.max], scale: [outQuant.scale], zeroPoint: [outQuant.zeroPoint] }
            : undefined,
        });
        operators.push({
          builtinCode: TFL_BUILTIN_OP.FULLY_CONNECTED,
          version: isInt8 ? 4 : 1,
          inputs: [prevTensorIdx, weightTensorIdx, biasTensorIdx],
          outputs: [fcOutIdx],
          optionsType: TFL_BUILTIN_OPTIONS.FullyConnectedOptions,
          optionsData: { fusedActivation: resolveActivationCode(layer) },
        });

        const macs = inUnits * outUnits;
        totalMacs += macs;
        const outBytes = align32(outUnits * actElemBytes, optConfig.alignAxiCacheLines32B);
        peakArenaBytes = Math.max(peakArenaBytes, align32(inUnits * actElemBytes, optConfig.alignAxiCacheLines32B) + outBytes);

        layerAudits.push({
          name: layer.name,
          opType: 'FULLY_CONNECTED',
          inputShape: [1, inUnits],
          outputShape: [1, outUnits],
          params: pruned.length + biasData.length,
          macs,
          cmsisKernel: isInt8 ? 'arm_fully_connected_s8 (SIMD)' : 'TFLM Reference FPUv5',
          simdAccelerated: isInt8,
          activationBytes: outBytes,
          scratchBytes: 0,
        });

        prevTensorIdx = fcOutIdx;
        prevShape = [1, outUnits];
        prevScale = outQuant ? outQuant.scale : 1.0;

        const actName = String(cfg.activation ?? '').toLowerCase();
        if (actName === 'softmax' || actName === 'sigmoid') {
          const probIdx = tensors.length;
          const probQuant = isInt8 ? quantizeUnitProbability('int8') : null;
          tensors.push({
            name: `${layer.name}/${actName}`,
            shape: [1, outUnits],
            type: actDtypeCode,
            bufferIndex: 0,
            quant: probQuant
              ? { min: [probQuant.min], max: [probQuant.max], scale: [probQuant.scale], zeroPoint: [probQuant.zeroPoint] }
              : undefined,
          });
          operators.push({
            builtinCode: actName === 'softmax' ? TFL_BUILTIN_OP.SOFTMAX : TFL_BUILTIN_OP.LOGISTIC,
            version: isInt8 ? 2 : 1,
            inputs: [prevTensorIdx],
            outputs: [probIdx],
            optionsType: actName === 'softmax' ? TFL_BUILTIN_OPTIONS.SoftmaxOptions : TFL_BUILTIN_OPTIONS.NONE,
          });
          layerAudits.push({
            name: `${layer.name}_${actName}`,
            opType: actName === 'softmax' ? 'SOFTMAX' : 'LOGISTIC',
            inputShape: [1, outUnits],
            outputShape: [1, outUnits],
            params: 0,
            macs: outUnits,
            cmsisKernel: isInt8 ? 'arm_softmax_s8 (LUT SIMD)' : 'FPUv5 Math',
            simdAccelerated: isInt8,
            activationBytes: outBytes,
            scratchBytes: 0,
          });
          prevTensorIdx = probIdx;
          prevScale = probQuant ? probQuant.scale : 1.0;
        }
      } else {
        // Any remaining layer with weights (preserve weight array alignment)
        if (recordSimWeights) {
          for (const w of rawWeights) simulatedWeights.push(new Float32Array(w.dataSync() as Float32Array));
        }
      }
    }

    const bytes = serializeTfliteGraph(
      tensors,
      operators,
      buffers,
      0,
      prevTensorIdx,
      `Embedded Vision Studio | STM32H743 CMSIS-NN | ${task} | ${mode}`
    );

    const arenaBytes = peakArenaBytes + 12288; // TFLM runtime metadata & resolver overhead
    return {
      bytes,
      layerAudits,
      totalParams,
      nonZeroParams,
      totalMacs,
      arenaBytes,
      weightQuantMse: totalQuantWeights > 0 ? totalSqErr / totalQuantWeights : 0,
      simulatedWeights,
    };
  };

  // Build both FP32 baseline (for honest before/after comparison) and target optimized binary
  const fp32Build = buildForMode('fp32', optConfig.quantization === 'fp32');
  const optBuild =
    optConfig.quantization === 'fp32' ? fp32Build : buildForMode(optConfig.quantization, true);

  const verifiedHeader = verifyTfliteFlatBuffer(optBuild.bytes);

  // Run REAL validation evaluation using quantized-dequantized weights
  const quantizedValidationScore =
    optConfig.quantization === 'fp32' && optConfig.pruningSparsity <= 0.001
      ? fp32ValidationScore
      : await evaluateQuantizedModel(optBuild.simulatedWeights);

  const simdOps = optBuild.layerAudits.filter((l) => l.simdAccelerated).length;
  const simdCoveragePct =
    optBuild.layerAudits.length > 0 ? Math.round((simdOps / optBuild.layerAudits.length) * 100) : 0;

  // Cortex-M7 @ 480 MHz analytical throughput: CMSIS-NN INT8 SIMD (~1.65 MAC/cycle) vs FPUv5 (~0.34 MAC/cycle)
  const fp32LatencyMs = Number(((fp32Build.totalMacs / (480e6 * 0.34)) * 1000 + 2.4).toFixed(1));
  const optMacRate =
    optConfig.quantization === 'int8_cmsis_nn'
      ? 480e6 * 1.65
      : optConfig.quantization === 'fp16_fpu'
        ? 480e6 * 0.42
        : 480e6 * 0.34;
  const optimizedLatencyMs = Number(((optBuild.totalMacs / optMacRate) * 1000 + 2.1).toFixed(1));
  const estimatedFps = Number((1000 / Math.max(1, optimizedLatencyMs)).toFixed(1));

  const sramBudgetBytes = 384 * 1024; // 384 KB safe OpenMV H743 TFLM arena budget inside 512 KB AXI SRAM
  const flashBudgetBytes = 1536 * 1024; // 1.5 MB usable flash inside 2 MB STM32H743 flash

  const profile: Stm32ProfileReport = {
    quantization: optConfig.quantization,
    totalParams: optBuild.totalParams,
    nonZeroParams: optBuild.nonZeroParams,
    achievedSparsity:
      optBuild.totalParams > 0
        ? Number((((optBuild.totalParams - optBuild.nonZeroParams) / optBuild.totalParams) * 100).toFixed(1))
        : 0,
    totalMacs: optBuild.totalMacs,
    fp32FlashBytes: fp32Build.bytes.length,
    optimizedFlashBytes: optBuild.bytes.length,
    compressionRatio: Number((fp32Build.bytes.length / Math.max(1, optBuild.bytes.length)).toFixed(2)),
    fp32ArenaBytes: fp32Build.arenaBytes,
    optimizedArenaBytes: optBuild.arenaBytes,
    sramBudgetBytes,
    flashBudgetBytes,
    fitsSram: optBuild.arenaBytes <= sramBudgetBytes,
    fitsFlash: optBuild.bytes.length <= flashBudgetBytes,
    fp32LatencyMs,
    optimizedLatencyMs,
    estimatedFps,
    simdCoveragePct,
    weightQuantMse: optBuild.weightQuantMse,
    fp32ValidationScore,
    quantizedValidationScore,
    layerAudits: optBuild.layerAudits,
  };

  const labelsText =
    task === 'object_detection' || task === 'semantic_segmentation'
      ? ['background', ...labels].join('\n') + '\n'
      : labels.join('\n') + '\n';

  return {
    bytes: optBuild.bytes,
    filename: optConfig.modelFilename.endsWith('.tflite')
      ? optConfig.modelFilename
      : `${optConfig.modelFilename}.tflite`,
    labelsText,
    task,
    inputSize: impulse.inputSize,
    colorMode: impulse.colorMode,
    skeletonPreset: task === 'pose_estimation' ? impulse.skeletonPreset : undefined,
    verifiedHeader,
    profile,
    simulatedQuantWeights: optBuild.simulatedWeights,
  };
}
