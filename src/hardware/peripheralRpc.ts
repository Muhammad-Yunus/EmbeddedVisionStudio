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

export async function readGpioPinHardware(
  driver: OpenMVSerialDriver,
  pinName: string
): Promise<GpioReadResult> {
  const pin = sanitizePinName(pinName);
  const script = `
import pyb, ujson
try:
    p = pyb.Pin("${pin}", pyb.Pin.IN)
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
try:
    p = pyb.Pin("${pin}", pyb.Pin.OUT_PP)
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
try:
    adc = pyb.ADC(pyb.Pin("${pin}"))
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
try:
    tim = pyb.Timer(${safeTimer}, freq=${safeFreq})
    ch = tim.channel(${safeCh}, pyb.Timer.PWM, pin=pyb.Pin("${pin}"))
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
