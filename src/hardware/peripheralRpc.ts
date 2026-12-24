import { OpenMVSerialDriver } from './openmvProtocol';

export interface GpioReadResult {
  ok: boolean;
  pin: string;
  value: 0 | 1;
  error?: string;
}

export interface AdcReadResult {
  ok: boolean;
  pin: string;
  raw: number;
  millivolts: number;
  error?: string;
}

export interface PwmWriteResult {
  ok: boolean;
  pin: string;
  freqHz: number;
  dutyPct: number;
  error?: string;
}

export interface I2cScanResult {
  ok: boolean;
  bus: number;
  addresses: string[];
  error?: string;
}

export interface SdListResult {
  ok: boolean;
  path: string;
  files: string[];
  error?: string;
}

function sanitizePinName(pin: string): string {
  const clean = pin.trim().toUpperCase();
  if (!/^P[A-K]\d{1,2}$/.test(clean)) {
    throw new Error(`Invalid STM32H743 GPIO pin identifier: ${pin}`);
  }
  return clean;
}

const PY_PIN_RESOLVER = `def _p(n):
    try:
        return pyb.Pin(n)
    except ValueError:
        return pyb.Pin(getattr(pyb.Pin.cpu, n[1:] if len(n) >= 3 and n[0] == "P" else n))`;

export async function readGpioPinHardware(
  driver: OpenMVSerialDriver,
  pinName: string,
  pullMode?: 'PULL_DOWN' | 'PULL_UP' | 'PULL_NONE'
): Promise<GpioReadResult> {
  const pin = sanitizePinName(pinName);
  const effectivePull = pullMode ?? (pin === 'PC13' ? 'PULL_DOWN' : 'PULL_NONE');
  const pullExpr =
    effectivePull === 'PULL_DOWN'
      ? ', pyb.Pin.PULL_DOWN'
      : effectivePull === 'PULL_UP'
        ? ', pyb.Pin.PULL_UP'
        : '';
  const script = `
import pyb, ujson
${PY_PIN_RESOLVER}
try:
    p = _p("${pin}")
    p.init(pyb.Pin.IN${pullExpr})
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "pin": "${pin}", "value": int(p.value())}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "pin": "${pin}", "value": 0, "error": str(e)}))
`;
  return driver.executePeripheralCommand<GpioReadResult>(script);
}

export async function writeGpioPinHardware(
  driver: OpenMVSerialDriver,
  pinName: string,
  value: 0 | 1
): Promise<GpioReadResult> {
  const pin = sanitizePinName(pinName);
  const script = `
import pyb, ujson
${PY_PIN_RESOLVER}
try:
    p = _p("${pin}")
    p.init(pyb.Pin.OUT_PP)
    p.value(${value})
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "pin": "${pin}", "value": int(p.value())}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "pin": "${pin}", "value": 0, "error": str(e)}))
`;
  return driver.executePeripheralCommand<GpioReadResult>(script);
}

export async function readAdcPinHardware(
  driver: OpenMVSerialDriver,
  pinName: string
): Promise<AdcReadResult> {
  const pin = sanitizePinName(pinName);
  const script = `
import pyb, ujson
${PY_PIN_RESOLVER}
try:
    adc = pyb.ADC(_p("${pin}"))
    raw = int(adc.read())
    mv = int((raw * 3300) / 4095)
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "pin": "${pin}", "raw": raw, "millivolts": mv}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "pin": "${pin}", "raw": 0, "millivolts": 0, "error": str(e)}))
`;
  return driver.executePeripheralCommand<AdcReadResult>(script);
}

export async function writePwmPinHardware(
  driver: OpenMVSerialDriver,
  pinName: string,
  timerNum: number,
  channelNum: number,
  freqHz: number,
  dutyPct: number
): Promise<PwmWriteResult> {
  const pin = sanitizePinName(pinName);
  const safeTimer = Math.max(1, Math.min(17, Math.round(timerNum)));
  const safeCh = Math.max(1, Math.min(4, Math.round(channelNum)));
  const safeFreq = Math.max(10, Math.min(100000, Math.round(freqHz)));
  const safeDuty = Math.max(0, Math.min(100, Math.round(dutyPct)));
  const script = `
import pyb, ujson
${PY_PIN_RESOLVER}
try:
    tim = pyb.Timer(${safeTimer}, freq=${safeFreq})
    ch = tim.channel(${safeCh}, pyb.Timer.PWM, pin=_p("${pin}"))
    ch.pulse_width_percent(${safeDuty})
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "pin": "${pin}", "freqHz": ${safeFreq}, "dutyPct": ${safeDuty}}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "pin": "${pin}", "freqHz": ${safeFreq}, "dutyPct": ${safeDuty}, "error": str(e)}))
`;
  return driver.executePeripheralCommand<PwmWriteResult>(script);
}

export async function scanI2cBusHardware(
  driver: OpenMVSerialDriver,
  bus: number
): Promise<I2cScanResult> {
  const safeBus = Math.max(1, Math.min(4, Math.round(bus)));
  const script = `
import machine, ujson
try:
    i2c = machine.I2C(${safeBus}, freq=400000)
    addrs = ["0x%02X" % a for a in i2c.scan()]
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "bus": ${safeBus}, "addresses": addrs}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "bus": ${safeBus}, "addresses": [], "error": str(e)}))
`;
  return driver.executePeripheralCommand<I2cScanResult>(script);
}

export async function listSdCardHardware(
  driver: OpenMVSerialDriver,
  mountPoint = '/sd'
): Promise<SdListResult> {
  const safePath = mountPoint.replace(/[^a-zA-Z0-9/_-]/g, '') || '/sd';
  const script = `
import os, ujson
try:
    files = os.listdir("${safePath}")[:32]
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "path": "${safePath}", "files": files}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "path": "${safePath}", "files": [], "error": str(e)}))
`;
  return driver.executePeripheralCommand<SdListResult>(script);
}

export interface BinaryDeployResult {
  ok: boolean;
  path: string;
  bytesWritten: number;
  error?: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export interface StorageDirResult {
  ok: boolean;
  dir: string;
  hasSd: boolean;
  error?: string;
}

/**
 * Checks whether `/sd` is mounted and writable on the connected WeAct STM32H743.
 * Falls back cleanly to internal flash (`""` / `os.getcwd()`) when no MicroSD card is inserted.
 */
export async function resolveWritableStorageDirHardware(
  driver: OpenMVSerialDriver
): Promise<StorageDirResult> {
  const script = `
import os, ujson
try:
    has_sd = False
    try:
        os.stat("/sd")
        os.listdir("/sd")
        has_sd = True
    except Exception:
        has_sd = False
    cwd = os.getcwd().rstrip("/")
    target = "/sd" if has_sd else cwd
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "dir": target, "hasSd": has_sd}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "dir": "", "hasSd": False, "error": str(e)}))
`;
  return driver.executePeripheralCommand<StorageDirResult>(script, 5000);
}

/**
 * Writes a real binary file (such as a compiled `.tflite` model or `labels.txt`)
 * directly onto the connected WeAct STM32H743VIT6 filesystem (`/sd/...` or internal flash)
 * in safe 1.5 KB base64 chunks via MicroPython `ubinascii.a2b_base64` with `os.sync()`.
 */
export async function deployBinaryFileHardware(
  driver: OpenMVSerialDriver,
  remotePath: string,
  data: Uint8Array,
  onProgress?: (pct: number) => void
): Promise<BinaryDeployResult> {
  const cleanedSegments = remotePath
    .replace(/[^a-zA-Z0-9/._-]/g, '')
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
  const safePath =
    cleanedSegments.length > 0
      ? `${remotePath.trim().startsWith('/') ? '/' : ''}${cleanedSegments.join('/')}`
      : 'trained.tflite';
  const chunkSize = 1536;
  const totalChunks = Math.max(1, Math.ceil(data.length / chunkSize));
  let written = 0;

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * chunkSize;
    const slice = data.subarray(start, Math.min(data.length, start + chunkSize));
    const b64 = uint8ToBase64(slice);
    const mode = idx === 0 ? 'wb' : 'ab';
    const isLast = idx === totalChunks - 1;
    const script = `
import os, ubinascii, ujson
try:
    with open("${safePath}", "${mode}") as f:
        n = f.write(ubinascii.a2b_base64("${b64}"))
    ${isLast ? 'try:\n        os.sync()\n    except Exception:\n        pass' : ''}
    print("__OMV_IO__:" + ujson.dumps({"ok": True, "path": "${safePath}", "bytesWritten": n}))
except Exception as e:
    print("__OMV_IO__:" + ujson.dumps({"ok": False, "path": "${safePath}", "bytesWritten": 0, "error": str(e)}))
`;
    const res = await driver.executePeripheralCommand<BinaryDeployResult>(script, 8000);
    if (!res.ok) {
      return { ok: false, path: safePath, bytesWritten: written, error: res.error ?? 'Flash write failed' };
    }
    written += res.bytesWritten;
    onProgress?.(Math.round(((idx + 1) / totalChunks) * 100));
  }

  return { ok: true, path: safePath, bytesWritten: written };
}

