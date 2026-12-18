// Real STM32H743VIT6 USB DFU (ST DfuSe v1.1a / AN3156) WebUSB Firmware Flasher
// Compatible with STM32 ROM Bootloader (VID 0x0483, PID 0xDF11) & OpenMV DFU Bootloader
// Target: WeAct Studio MiniSTM32H743VIT6 Internal Flash (0x08000000, 16x128KB sectors = 2048KB)

import { computeCrc32 } from './openmvProtocol';

export interface WebUsbTransferResult {
  status: 'ok' | 'stall' | 'babble';
  data?: DataView;
  bytesWritten?: number;
}

export interface WebUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize: number;
}

export interface WebUsbAlternate {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  interfaceName?: string;
  endpoints: WebUsbEndpoint[];
}

export interface WebUsbInterface {
  interfaceNumber: number;
  alternate: WebUsbAlternate;
  alternates: WebUsbAlternate[];
  claimed: boolean;
}

export interface WebUsbConfiguration {
  configurationValue: number;
  configurationName?: string;
  interfaces: WebUsbInterface[];
}

export interface WebUsbDevice {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: WebUsbConfiguration | null;
  configurations: WebUsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  selectAlternateInterface(interfaceNumber: number, alternateSetting: number): Promise<void>;
  controlTransferIn(
    setup: {
      requestType: 'standard' | 'class' | 'vendor';
      recipient: 'device' | 'interface' | 'endpoint' | 'other';
      request: number;
      value: number;
      index: number;
    },
    length: number
  ): Promise<WebUsbTransferResult>;
  controlTransferOut(
    setup: {
      requestType: 'standard' | 'class' | 'vendor';
      recipient: 'device' | 'interface' | 'endpoint' | 'other';
      request: number;
      value: number;
      index: number;
    },
    data?: BufferSource
  ): Promise<WebUsbTransferResult>;
  reset(): Promise<void>;
}

interface NavigatorWithUsb extends Navigator {
  usb?: {
    requestDevice(options: {
      filters: Array<{
        vendorId?: number;
        productId?: number;
        classCode?: number;
        subclassCode?: number;
        protocolCode?: number;
      }>;
    }): Promise<WebUsbDevice>;
    getDevices(): Promise<WebUsbDevice[]>;
  };
}

export interface FirmwareTargetDescriptor {
  id: string;
  title: string;
  subtitle: string;
  filename: string;
  flashAddress: number;
  flashAddressHex: string;
  githubBlobUrl: string;
  rawUrl: string;
  recommended: boolean;
  cached: PreparedFirmwareMetadata | null;
}

export interface PreparedFirmwareMetadata {
  id: string;
  title: string;
  filename: string;
  flashAddress: number;
  flashAddressHex: string;
  githubBlobUrl: string;
  rawUrl: string;
  sizeBytes: number;
  sha256: string;
  crc32Hex: string;
  initialSpHex: string;
  resetVectorHex: string;
  fetchedAt: string;
  downloadUrl: string;
}

export interface DfuFlashSector {
  address: number;
  size: number;
}

export interface DfuFlashProgress {
  phase: 'prepare' | 'connect' | 'erase' | 'write' | 'verify' | 'manifest' | 'done';
  percent: number;
  message: string;
}

export interface DfuFlashResult {
  vendorId: number;
  productId: number;
  productName: string;
  serialNumber: string;
  flashAddress: number;
  bytesFlashed: number;
  transferSize: number;
  verified: boolean;
  crc32Hex: string;
  elapsedMs: number;
}

// USB DFU Class Request Codes (USB DFU 1.1 / ST AN3156 DfuSe)
const DFU_REQ = {
  DETACH: 0x00,
  DNLOAD: 0x01,
  UPLOAD: 0x02,
  GETSTATUS: 0x03,
  CLRSTATUS: 0x04,
  GETSTATE: 0x05,
  ABORT: 0x06,
} as const;

const DFU_STATE = {
  appIDLE: 0,
  appDETACH: 1,
  dfuIDLE: 2,
  dfuDNLOAD_SYNC: 3,
  dfuDNBUSY: 4,
  dfuDNLOAD_IDLE: 5,
  dfuMANIFEST_SYNC: 6,
  dfuMANIFEST: 7,
  dfuMANIFEST_WAIT_RESET: 8,
  dfuUPLOAD_IDLE: 9,
  dfuERROR: 10,
} as const;

const DFUSE_CMD = {
  GET_COMMANDS: 0x00,
  SET_ADDRESS_POINTER: 0x21,
  ERASE: 0x41,
  READ_UNPROTECT: 0x92,
} as const;

export function isWebUsbSupported(): boolean {
  const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithUsb) : null;
  return Boolean(nav?.usb && typeof nav.usb.requestDevice === 'function');
}

export async function fetchWeActFirmwareCatalog(): Promise<{
  board: string;
  version: string;
  targets: FirmwareTargetDescriptor[];
}> {
  const res = await fetch('/api/firmware/weact-h743', { cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    board?: string;
    version?: string;
    targets?: FirmwareTargetDescriptor[];
  };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load firmware catalog (${res.status}).`);
  }
  return {
    board: data.board || 'WeAct Studio STM32H743VIT6',
    version: data.version || 'OpenMV v4.4.1',
    targets: Array.isArray(data.targets) ? data.targets : [],
  };
}

export async function prepareWeActFirmwareOnServer(
  targetId: string,
  sourceUrl?: string
): Promise<PreparedFirmwareMetadata> {
  const res = await fetch('/api/firmware/weact-h743/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetId, sourceUrl }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    firmware?: PreparedFirmwareMetadata;
  };
  if (!res.ok || !data.firmware) {
    throw new Error(data.error || `Failed to fetch firmware binary (${res.status}).`);
  }
  return data.firmware;
}

export async function downloadPreparedFirmwareBytes(
  targetId: string,
  sourceUrl?: string
): Promise<{
  bytes: Uint8Array;
  sha256: string;
  crc32Hex: string;
  flashAddress: number;
}> {
  const params = new URLSearchParams();
  params.set('target', targetId);
  if (sourceUrl && sourceUrl.trim()) {
    params.set('url', sourceUrl.trim());
  }
  const res = await fetch(`/api/firmware/weact-h743/download?${params.toString()}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to download firmware binary (${res.status}).`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  const flashAddrHdr = res.headers.get('X-Flash-Address') || '0x08000000';
  const parsedAddr = Number.parseInt(flashAddrHdr, 16);
  const crc = computeCrc32(buf);
  const sha256Header = res.headers.get('X-Firmware-SHA256') || '';
  return {
    bytes: buf,
    sha256: sha256Header,
    crc32Hex: `0x${crc.toString(16).toUpperCase().padStart(8, '0')}`,
    flashAddress: Number.isFinite(parsedAddr) ? parsedAddr : 0x08000000,
  };
}

export function validateStm32H7FirmwareImage(bytes: Uint8Array): {
  initialSpHex: string;
  resetVectorHex: string;
  crc32Hex: string;
} {
  if (bytes.length < 256 || bytes.length > 4 * 1024 * 1024) {
    throw new Error(`Invalid firmware size (${bytes.length} bytes). Expected 4 KB – 2 MB STM32H743 .bin.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sp = view.getUint32(0, true);
  const reset = view.getUint32(4, true);
  const validSp =
    (sp >= 0x00000100 && sp <= 0x00010000) ||
    (sp >= 0x20000000 && sp <= 0x38010000);
  const validReset = reset >= 0x08000000 && reset <= 0x08200000;
  if (!validSp || !validReset) {
    throw new Error(
      `Binary is not a valid STM32H743 Internal Flash image (SP=0x${sp.toString(16)}, Reset=0x${reset.toString(16)}).`
    );
  }
  const crc = computeCrc32(bytes);
  return {
    initialSpHex: `0x${sp.toString(16).toUpperCase().padStart(8, '0')}`,
    resetVectorHex: `0x${reset.toString(16).toUpperCase().padStart(8, '0')}`,
    crc32Hex: `0x${crc.toString(16).toUpperCase().padStart(8, '0')}`,
  };
}

/**
 * Default STM32H743VIT6 Internal Flash sector map (2 MB = 16 sectors x 128 KB).
 */
export function buildStm32H743InternalFlashSectors(): DfuFlashSector[] {
  const sectors: DfuFlashSector[] = [];
  for (let i = 0; i < 16; i++) {
    sectors.push({
      address: 0x08000000 + i * 128 * 1024,
      size: 128 * 1024,
    });
  }
  return sectors;
}

/**
 * Parses ST DfuSe interface descriptor layout string, e.g.:
 * `@Internal Flash  /0x08000000/16*128Kg` or `@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg`
 */
export function parseDfuSeMemoryDescriptor(desc: string): DfuFlashSector[] {
  const sectors: DfuFlashSector[] = [];
  const slashParts = desc.split('/');
  if (slashParts.length < 3) return sectors;

  for (let i = 1; i + 1 < slashParts.length; i += 2) {
    const startAddr = Number.parseInt(slashParts[i].trim(), 16);
    if (!Number.isFinite(startAddr)) continue;
    let cursor = startAddr;
    const segSpecs = slashParts[i + 1].split(',');
    for (const seg of segSpecs) {
      const m = seg.trim().match(/^(\d+)\*(\d+)([BKM])([a-z])?$/i);
      if (!m) continue;
      const count = Number.parseInt(m[1], 10);
      const rawSize = Number.parseInt(m[2], 10);
      const unit = m[3].toUpperCase();
      const mult = unit === 'M' ? 1024 * 1024 : unit === 'K' ? 1024 : 1;
      const sectorBytes = rawSize * mult;
      for (let k = 0; k < count; k++) {
        sectors.push({ address: cursor, size: sectorBytes });
        cursor += sectorBytes;
      }
    }
  }
  return sectors;
}

function uint32ToLe(addr: number): [number, number, number, number] {
  return [addr & 0xff, (addr >>> 8) & 0xff, (addr >>> 16) & 0xff, (addr >>> 24) & 0xff];
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function readConfigurationTransferSize(
  device: WebUsbDevice,
  fallbackSize = 1024
): Promise<number> {
  try {
    const cfgIdx = Math.max(0, (device.configuration?.configurationValue ?? 1) - 1);
    const hdr = await device.controlTransferIn(
      {
        requestType: 'standard',
        recipient: 'device',
        request: 0x06, // GET_DESCRIPTOR
        value: (0x02 << 8) | cfgIdx, // CONFIGURATION
        index: 0,
      },
      9
    );
    if (hdr.status !== 'ok' || !hdr.data || hdr.data.byteLength < 4) return fallbackSize;
    const totalLen = hdr.data.getUint16(2, true);
    if (totalLen < 9 || totalLen > 4096) return fallbackSize;

    const full = await device.controlTransferIn(
      {
        requestType: 'standard',
        recipient: 'device',
        request: 0x06,
        value: (0x02 << 8) | cfgIdx,
        index: 0,
      },
      totalLen
    );
    if (full.status !== 'ok' || !full.data) return fallbackSize;

    const bytes = new Uint8Array(full.data.buffer, full.data.byteOffset, full.data.byteLength);
    let offset = 0;
    while (offset + 2 <= bytes.length) {
      const len = bytes[offset];
      const dtype = bytes[offset + 1];
      if (len < 2) break;
      // DFU Functional Descriptor type = 0x21 (9 bytes): wTransferSize at offset 5..6 LE
      if (dtype === 0x21 && len >= 7 && offset + 7 <= bytes.length) {
        const wTransferSize = bytes[offset + 5] | (bytes[offset + 6] << 8);
        if (wTransferSize >= 64 && wTransferSize <= 2048) {
          return wTransferSize;
        }
      }
      offset += len;
    }
  } catch {
    // Some OS USB stacks restrict raw GET_DESCRIPTOR; safe fallback applies
  }
  return fallbackSize;
}

interface DfuStatus {
  status: number;
  pollTimeoutMs: number;
  state: number;
}

async function dfuGetStatus(device: WebUsbDevice, ifaceNum: number): Promise<DfuStatus> {
  const res = await device.controlTransferIn(
    {
      requestType: 'class',
      recipient: 'interface',
      request: DFU_REQ.GETSTATUS,
      value: 0,
      index: ifaceNum,
    },
    6
  );
  if (res.status !== 'ok' || !res.data || res.data.byteLength < 6) {
    throw new Error('DFU_GETSTATUS failed on STM32 bootloader.');
  }
  const bStatus = res.data.getUint8(0);
  const pollTimeoutMs =
    res.data.getUint8(1) | (res.data.getUint8(2) << 8) | (res.data.getUint8(3) << 16);
  const bState = res.data.getUint8(4);
  return { status: bStatus, pollTimeoutMs, state: bState };
}

async function dfuClearStatus(device: WebUsbDevice, ifaceNum: number): Promise<void> {
  await device.controlTransferOut({
    requestType: 'class',
    recipient: 'interface',
    request: DFU_REQ.CLRSTATUS,
    value: 0,
    index: ifaceNum,
  });
}

async function dfuAbort(device: WebUsbDevice, ifaceNum: number): Promise<void> {
  await device.controlTransferOut({
    requestType: 'class',
    recipient: 'interface',
    request: DFU_REQ.ABORT,
    value: 0,
    index: ifaceNum,
  });
}

async function dfuEnsureIdle(device: WebUsbDevice, ifaceNum: number): Promise<void> {
  let st = await dfuGetStatus(device, ifaceNum);
  if (st.state === DFU_STATE.dfuERROR || st.status !== 0) {
    await dfuClearStatus(device, ifaceNum);
    st = await dfuGetStatus(device, ifaceNum);
  }
  if (st.state !== DFU_STATE.dfuIDLE) {
    await dfuAbort(device, ifaceNum);
    st = await dfuGetStatus(device, ifaceNum);
  }
  if (st.state === DFU_STATE.dfuERROR) {
    await dfuClearStatus(device, ifaceNum);
  }
}

async function dfuDownloadAndWait(
  device: WebUsbDevice,
  ifaceNum: number,
  wValue: number,
  payload: Uint8Array
): Promise<DfuStatus> {
  const outRes = await device.controlTransferOut(
    {
      requestType: 'class',
      recipient: 'interface',
      request: DFU_REQ.DNLOAD,
      value: wValue,
      index: ifaceNum,
    },
    payload as unknown as BufferSource
  );
  if (outRes.status !== 'ok') {
    throw new Error(`DFU_DNLOAD failed (wValue=${wValue}, status=${outRes.status}).`);
  }

  for (let attempt = 0; attempt < 240; attempt++) {
    const st = await dfuGetStatus(device, ifaceNum);
    if (st.state === DFU_STATE.dfuERROR || st.status !== 0) {
      throw new Error(`STM32 DFU bootloader reported status=${st.status} state=${st.state}.`);
    }
    if (
      st.state === DFU_STATE.dfuDNBUSY ||
      st.state === DFU_STATE.dfuDNLOAD_SYNC ||
      st.state === DFU_STATE.dfuMANIFEST_SYNC ||
      st.state === DFU_STATE.dfuMANIFEST
    ) {
      await sleep(Math.max(4, Math.min(250, st.pollTimeoutMs || 8)));
      continue;
    }
    return st;
  }

  throw new Error('Timed out waiting for STM32 DFU operation completion.');
}

async function dfuSetAddressPointer(
  device: WebUsbDevice,
  ifaceNum: number,
  addr: number
): Promise<void> {
  const [b0, b1, b2, b3] = uint32ToLe(addr);
  await dfuDownloadAndWait(device, ifaceNum, 0, new Uint8Array([DFUSE_CMD.SET_ADDRESS_POINTER, b0, b1, b2, b3]));
}

async function dfuEraseSector(
  device: WebUsbDevice,
  ifaceNum: number,
  sectorAddr: number
): Promise<void> {
  const [b0, b1, b2, b3] = uint32ToLe(sectorAddr);
  await dfuDownloadAndWait(device, ifaceNum, 0, new Uint8Array([DFUSE_CMD.ERASE, b0, b1, b2, b3]));
}

export async function flashStm32H743ViaWebUsbDfu(options: {
  firmwareBytes: Uint8Array;
  startAddress: number;
  verifyReadback?: boolean;
  onProgress?: (p: DfuFlashProgress) => void;
  onLog?: (line: string) => void;
}): Promise<DfuFlashResult> {
  const { firmwareBytes, startAddress, verifyReadback = true, onProgress, onLog } = options;
  const nav = navigator as NavigatorWithUsb;
  if (!nav.usb || typeof nav.usb.requestDevice !== 'function') {
    throw new Error(
      'WebUSB API tidak tersedia di browser ini. Gunakan Google Chrome atau Microsoft Edge desktop.'
    );
  }

  const t0 = performance.now();
  const fwValidation = validateStm32H7FirmwareImage(firmwareBytes);

  onProgress?.({
    phase: 'connect',
    percent: 2,
    message: 'Select "STM32 BOOTLOADER" (0x0483:0xDF11) in the browser USB prompt...',
  });

  const device = await nav.usb.requestDevice({
    filters: [
      { vendorId: 0x0483, productId: 0xdf11 }, // STM32 ROM DFU Bootloader
      { vendorId: 0x1209, productId: 0xabd1 }, // OpenMV Bootloader DFU
      { classCode: 0xfe, subclassCode: 0x01 }, // Generic USB DFU
    ],
  });

  let ifaceNum = 0;
  let claimed = false;

  try {
    await device.open();
    if (!device.configuration && device.configurations.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }

    const cfg = device.configuration;
    if (!cfg) {
      throw new Error('USB device has no active configuration.');
    }

    // Find DFU interface & Internal Flash alternate setting
    let altSetting = 0;
    let altName = '';
    let foundDfuIface = false;

    for (const iface of cfg.interfaces) {
      const internalFlashAlt = iface.alternates.find(
        (a) =>
          a.interfaceClass === 0xfe &&
          a.interfaceSubclass === 0x01 &&
          (a.interfaceName?.toLowerCase().includes('internal flash') ?? false)
      );
      const anyDfuAlt =
        internalFlashAlt ??
        iface.alternates.find((a) => a.interfaceClass === 0xfe && a.interfaceSubclass === 0x01);

      if (anyDfuAlt) {
        ifaceNum = iface.interfaceNumber;
        altSetting = anyDfuAlt.alternateSetting;
        altName = anyDfuAlt.interfaceName || '';
        foundDfuIface = true;
        break;
      }
    }

    if (!foundDfuIface) {
      throw new Error(
        `Perangkat USB (${device.productName || 'Unknown'}) tidak berada dalam mode USB DFU Bootloader. Tekan & tahan BOOT0 + tekan NRST lalu coba lagi.`
      );
    }

    try {
      await device.claimInterface(ifaceNum);
      claimed = true;
    } catch (claimErr) {
      const msg = claimErr instanceof Error ? claimErr.message : String(claimErr);
      throw new Error(
        `Gagal mengklaim interface DFU (${msg}). Pada Windows, pastikan driver STM32 BOOTLOADER memakai WinUSB (via STM32CubeProgrammer / Zadig) dan tutup STM32CubeProgrammer / OpenMV IDE lain.`
      );
    }

    await device.selectAlternateInterface(ifaceNum, altSetting);

    const transferSize = await readConfigurationTransferSize(device, 1024);
    const parsedSectors = altName ? parseDfuSeMemoryDescriptor(altName) : [];
    const flashSectors =
      parsedSectors.length > 0 ? parsedSectors : buildStm32H743InternalFlashSectors();

    onLog?.(
      `Connected USB DFU: ${device.productName || 'STM32 BOOTLOADER'} (VID=0x${device.vendorId
        .toString(16)
        .padStart(4, '0')}, PID=0x${device.productId
        .toString(16)
        .padStart(4, '0')}) · Transfer=${transferSize}B${altName ? ` · ${altName}` : ''}`
    );

    await dfuEnsureIdle(device, ifaceNum);

    // Pad firmware to 32-byte alignment (STM32H7 Flash Word = 256-bit)
    const alignedLen = Math.ceil(firmwareBytes.length / 32) * 32;
    const padded = new Uint8Array(alignedLen);
    padded.fill(0xff);
    padded.set(firmwareBytes, 0);

    const writeEndAddr = startAddress + padded.length;
    const sectorsToErase = flashSectors.filter(
      (s) => s.address + s.size > startAddress && s.address < writeEndAddr
    );
    if (sectorsToErase.length === 0) {
      throw new Error(
        `Target address 0x${startAddress.toString(16).toUpperCase()} is outside Internal Flash sectors.`
      );
    }

    // 1. Erase Sectors
    onLog?.(
      `Erasing ${sectorsToErase.length} STM32H743 Internal Flash sector(s) covering 0x${startAddress
        .toString(16)
        .toUpperCase()}..0x${writeEndAddr.toString(16).toUpperCase()}...`
    );

    for (let i = 0; i < sectorsToErase.length; i++) {
      const sec = sectorsToErase[i];
      onProgress?.({
        phase: 'erase',
        percent: 5 + Math.round(((i + 1) / sectorsToErase.length) * 20),
        message: `Erasing sector ${i + 1}/${sectorsToErase.length} @ 0x${sec.address
          .toString(16)
          .toUpperCase()} (${Math.round(sec.size / 1024)} KB)...`,
      });
      await dfuEraseSector(device, ifaceNum, sec.address);
    }

    // 2. Program Blocks (Set Address Pointer per sector so Bank 1 -> Bank 2 transitions are exact)
    onLog?.(
      `Programming ${firmwareBytes.length.toLocaleString()} bytes to Internal Flash @ 0x${startAddress
        .toString(16)
        .toUpperCase()}...`
    );

    let bytesWritten = 0;
    const SEGMENT_LIMIT = 64 * 1024;
    let offset = 0;
    while (offset < padded.length) {
      const segmentAddr = startAddress + offset;
      const segmentEnd = Math.min(padded.length, offset + SEGMENT_LIMIT);
      await dfuSetAddressPointer(device, ifaceNum, segmentAddr);

      let blockIndex = 0;
      while (offset < segmentEnd) {
        const chunkLen = Math.min(transferSize, segmentEnd - offset);
        const chunk = padded.subarray(offset, offset + chunkLen);
        await dfuDownloadAndWait(device, ifaceNum, 2 + blockIndex, chunk);
        offset += chunkLen;
        bytesWritten += chunkLen;
        blockIndex++;

        const pct = 25 + Math.round((bytesWritten / padded.length) * (verifyReadback ? 50 : 70));
        onProgress?.({
          phase: 'write',
          percent: pct,
          message: `Writing Internal Flash: ${Math.min(offset, firmwareBytes.length).toLocaleString()} / ${firmwareBytes.length.toLocaleString()} bytes...`,
        });
      }
    }

    // 3. Optional Readback Verification via DFU_UPLOAD
    let verified = false;
    if (verifyReadback) {
      onLog?.('Verifying flash contents via USB DFU readback...');
      await dfuAbort(device, ifaceNum);
      await dfuEnsureIdle(device, ifaceNum);

      let readOffset = 0;
      while (readOffset < firmwareBytes.length) {
        const segAddr = startAddress + readOffset;
        const segEnd = Math.min(firmwareBytes.length, readOffset + SEGMENT_LIMIT);
        await dfuSetAddressPointer(device, ifaceNum, segAddr);
        await dfuAbort(device, ifaceNum);

        let blockIndex = 0;
        while (readOffset < segEnd) {
          const wantLen = Math.min(transferSize, segEnd - readOffset);
          const upRes = await device.controlTransferIn(
            {
              requestType: 'class',
              recipient: 'interface',
              request: DFU_REQ.UPLOAD,
              value: 2 + blockIndex,
              index: ifaceNum,
            },
            transferSize
          );
          if (upRes.status !== 'ok' || !upRes.data || upRes.data.byteLength < wantLen) {
            throw new Error(`DFU readback verification failed at 0x${(startAddress + readOffset).toString(16)}.`);
          }
          const rx = new Uint8Array(upRes.data.buffer, upRes.data.byteOffset, upRes.data.byteLength);
          for (let i = 0; i < wantLen; i++) {
            if (rx[i] !== firmwareBytes[readOffset + i]) {
              const badAddr = (startAddress + readOffset + i).toString(16).toUpperCase();
              throw new Error(
                `Flash verification mismatch at 0x${badAddr} (expected 0x${firmwareBytes[
                  readOffset + i
                ]
                  .toString(16)
                  .padStart(2, '0')}, got 0x${rx[i].toString(16).padStart(2, '0')}).`
              );
            }
          }
          readOffset += wantLen;
          blockIndex++;

          onProgress?.({
            phase: 'verify',
            percent: 75 + Math.round((readOffset / firmwareBytes.length) * 20),
            message: `Verifying flash: ${readOffset.toLocaleString()} / ${firmwareBytes.length.toLocaleString()} bytes...`,
          });
        }
      }
      verified = true;
      onLog?.(`Readback verification PASSED (CRC32=${fwValidation.crc32Hex}).`);
    }

    // 4. Manifest / Leave DFU Mode -> Boot STM32H743 into OpenMV v4.4.1
    onProgress?.({
      phase: 'manifest',
      percent: 97,
      message: 'Exiting DFU bootloader and booting OpenMV v4.4.1 on STM32H743...',
    });

    await dfuAbort(device, ifaceNum).catch(() => {});
    await dfuSetAddressPointer(device, ifaceNum, 0x08000000);
    await device.controlTransferOut(
      {
        requestType: 'class',
        recipient: 'interface',
        request: DFU_REQ.DNLOAD,
        value: 0,
        index: ifaceNum,
      },
      new Uint8Array(0)
    );
    await dfuGetStatus(device, ifaceNum).catch(() => {});

    onProgress?.({
      phase: 'done',
      percent: 100,
      message: 'OpenMV v4.4.1 firmware flashed & verified! Reconnect via Connect -> OpenMV USB VCP.',
    });
    onLog?.('STM32H743 rebooted out of DFU mode. Ready to connect via OpenMV USB VCP!');

    return {
      vendorId: device.vendorId,
      productId: device.productId,
      productName: device.productName || 'WeAct STM32H743 DFU',
      serialNumber: device.serialNumber || '',
      flashAddress: startAddress,
      bytesFlashed: firmwareBytes.length,
      transferSize,
      verified,
      crc32Hex: fwValidation.crc32Hex,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    if (claimed) {
      await device.releaseInterface(ifaceNum).catch(() => {});
    }
    if (device.opened) {
      await device.close().catch(() => {});
    }
  }
}
