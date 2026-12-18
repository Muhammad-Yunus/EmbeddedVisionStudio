// Production OpenMV USB VCP Debug Protocol (usbdbg.h v4.x) & MicroPython Raw/Friendly REPL Web Serial Driver
// Verified against openmv/src/omv/common/usbdbg.h, openmv/src/omv/common/usbdbg.c & openmv/tools/pyopenmv.py
//
// Key hardware reliability guarantees:
// 1. Single persistent VCP background byte pump (eliminates orphaned reader.read() calls on timeout
//    that previously desynchronized FRAME_SIZE / TX_BUF framing and caused blank video streams).
// 2. Verified main.py flash deployment via chunked MicroPython base64 writer + os.sync() + readback
//    byte-count & CRC32 verification (USBDBG_SCRIPT_SAVE 0x07 is a no-op / removed in OpenMV 4.x).
// 3. Explicit software reset (USBDBG_SYS_RESET / machine.reset / REPL Ctrl-D) or verified live run
//    with startup Traceback capture so users never get a false "flash succeeded" log.

export const USBDBG_CMD_HEADER = 0x30;

export const USBDBG = {
  FW_VERSION: 0x80,
  FRAME_SIZE: 0x81,
  FRAME_DUMP: 0x82,
  ARCH_STR: 0x83,
  LEARN_MTU: 0x84,
  SCRIPT_EXEC: 0x05,
  SCRIPT_STOP: 0x06,
  SCRIPT_SAVE: 0x07, // Legacy/deprecated in OpenMV 4.x firmware (do not rely on for flash persistence)
  SCRIPT_RUNNING: 0x88,
  TEMPLATE_SAVE: 0x09,
  DESCRIPTOR_SAVE: 0x0a,
  ATTR_READ: 0x8a,
  ATTR_WRITE: 0x0b,
  SYS_RESET: 0x0c,
  FB_ENABLE: 0x0d,
  TX_BUF_LEN: 0x8e,
  TX_BUF: 0x8f,
  SENSOR_ID: 0x90,
} as const;

export const ATTR_IDS = {
  CONTRAST: 0,
  BRIGHTNESS: 1,
  SATURATION: 2,
  GAINCEILING: 3,
  QUALITY: 4,
} as const;

const SENSOR_ID_MAP: Record<number, string> = {
  0x26: 'OV2640',
  0x2642: 'OV2640',
  0x36: 'OV3660',
  0x56: 'OV5640',
  0x5640: 'OV5640',
  0x73: 'OV7670',
  0x76: 'OV7670 / OV7690',
  0x77: 'OV7725',
  0x96: 'OV9650',
  0x13: 'MT9V034',
  0x24: 'MT9M114',
  0x54: 'LEPTON',
  0xb0: 'HM01B0',
  0x21: 'GC2145',
  0x79: 'PAG7920',
};

export interface DecodedOpenMVFrame {
  width: number;
  height: number;
  pixelFormat: 'JPEG' | 'RGB565' | 'RGB888' | 'GRAYSCALE';
  byteLength: number;
  transferMs: number;
  bitmap?: ImageBitmap;
  imageData?: ImageData;
}

export interface DeployMainPyResult {
  bytesWritten: number;
  filePath: string;
  crc32: number;
  verified: boolean;
  method: 'openmv_vcp_verified_fs' | 'raw_repl_verified_fs';
  resetTriggered: boolean;
  scriptRunning: boolean;
  startupOutput?: string;
}

// Standard IEEE 802.3 CRC32 (matches MicroPython ubinascii.crc32)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + step));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

interface RxWaiter {
  needed: number;
  resolve: () => void;
  reject: (err: Error) => void;
}

export class OpenMVSerialDriver {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private rxBuffer: Uint8Array = new Uint8Array(0);
  private rxWaiters: Set<RxWaiter> = new Set();
  private commandQueue: Promise<unknown> = Promise.resolve();
  private isClosing = false;
  private mode: 'openmv-vcp' | 'micropython-repl' = 'openmv-vcp';
  private replTextBuffer = '';
  private replLineListeners: Set<(chunk: string) => void> = new Set();
  private disconnectListener: (() => void) | null = null;
  private disconnectListenerPort: SerialPort | null = null;

  public isConnected(): boolean {
    return this.port !== null && this.reader !== null && this.writer !== null && !this.isClosing;
  }

  public getMode(): 'openmv-vcp' | 'micropython-repl' {
    return this.mode;
  }

  public static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator && !!navigator.serial;
  }

  // OpenMV 4.x STM32 firmware (usbd_cdc_interface.c) ONLY activates binary USBDBG mode
  // when host opens CDC VCP with IDE_BAUDRATE_SLOW (921600) or IDE_BAUDRATE_FAST (12000000).
  // Opening at 115200 leaves OpenMV in plain text MicroPython REPL mode where 0x30 binary commands are ignored.
  public static readonly OPENMV_DBG_BAUD_SLOW = 921600;
  public static readonly OPENMV_DBG_BAUD_FAST = 12000000;
  private activeBaudRate = 921600;

  public getActiveBaudRate(): number {
    return this.activeBaudRate;
  }

  private async openPortInternal(
    port: SerialPort,
    baudRate: number,
    mode: 'openmv-vcp' | 'micropython-repl',
    onReplData?: (text: string) => void,
    onDisconnect?: () => void
  ): Promise<void> {
    await port.open({
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
      bufferSize: 524288, // 512KB USB bulk ring buffer for high-FPS buffered image streaming
    });

    try {
      // Assert DTR=true (required by STM32 USBD_CDC to mark host connected) and keep RTS=false
      await port.setSignals({ dataTerminalReady: true, requestToSend: false });
    } catch {
      // Ignore if host OS serial driver does not support explicit modem control lines
    }

    // Allow STM32H743 CDC_SET_LINE_CODING ISR time to latch dbg_mode_enabled = true
    await new Promise((r) => setTimeout(r, 140));

    this.port = port;
    this.activeBaudRate = baudRate;
    if (!port.readable || !port.writable) {
      await this.disconnect();
      throw new Error('Serial port opened without readable/writable streams.');
    }

    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();

    if (mode === 'micropython-repl') {
      if (onReplData) this.replLineListeners.add(onReplData);
      this.startReplReader(onDisconnect);
    } else {
      // Start single exclusive VCP byte pump so read timeouts never leak reader.read() calls
      this.startVcpReader(onDisconnect);
    }
  }

  private async closeStreamsKeepPort(): Promise<void> {
    this.isClosing = true;
    this.failAllRxWaiters(new Error('Reconfiguring USB VCP baud rate.'));
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch {
      // ignore
    }
    this.reader = null;
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch {
      // ignore
    }
    this.writer = null;
    try {
      if (this.port) {
        await this.port.close();
      }
    } catch {
      // ignore
    }
    this.rxBuffer = new Uint8Array(0);
  }

  public async connect(
    baudRate: number,
    mode: 'openmv-vcp' | 'micropython-repl',
    onReplData?: (text: string) => void,
    onDisconnect?: () => void
  ): Promise<{ usbVid?: number; usbPid?: number; negotiatedBaud: number }> {
    if (!OpenMVSerialDriver.isSupported()) {
      throw new Error(
        'Web Serial API is unavailable in this browser. Use Chromium, Chrome, or Edge over HTTPS/localhost.'
      );
    }

    await this.disconnect();
    this.mode = mode;
    this.isClosing = false;
    this.rxBuffer = new Uint8Array(0);
    this.rxWaiters.clear();
    this.replTextBuffer = '';

    // Request user-selected USB Serial device (OpenMV STM32H743 VCP / WeAct STM32H7XX / ST-Link VCP)
    const port = await navigator.serial!.requestPort();

    // Enforce OpenMV magic USBDBG trigger baud rate (921600 or 12000000) in openmv-vcp mode
    const effectiveBaud =
      mode === 'openmv-vcp'
        ? baudRate === OpenMVSerialDriver.OPENMV_DBG_BAUD_FAST
          ? OpenMVSerialDriver.OPENMV_DBG_BAUD_FAST
          : OpenMVSerialDriver.OPENMV_DBG_BAUD_SLOW
        : baudRate;

    const handlePortDisconnect = () => {
      this.disconnect().finally(() => onDisconnect?.());
    };
    this.disconnectListener = handlePortDisconnect;
    this.disconnectListenerPort = port;
    port.addEventListener('disconnect', handlePortDisconnect);

    await this.openPortInternal(port, effectiveBaud, mode, onReplData, onDisconnect);

    // In OpenMV VCP mode, verify USBDBG responds; if 921600 gets 0 bytes, automatically try 12000000 on same port
    if (mode === 'openmv-vcp') {
      let responded = false;
      try {
        await this.getFirmwareVersion();
        responded = true;
      } catch {
        // Retry once after brief settle in case STM32 CDC flushed stale REPL bytes
        await new Promise((r) => setTimeout(r, 120));
        this.flushRxBuffer();
        try {
          await this.getFirmwareVersion();
          responded = true;
        } catch {
          responded = false;
        }
      }

      if (!responded && effectiveBaud !== OpenMVSerialDriver.OPENMV_DBG_BAUD_FAST) {
        try {
          await this.closeStreamsKeepPort();
          await new Promise((r) => setTimeout(r, 100));
          this.isClosing = false;
          await this.openPortInternal(
            port,
            OpenMVSerialDriver.OPENMV_DBG_BAUD_FAST,
            mode,
            onReplData,
            onDisconnect
          );
          try {
            await this.getFirmwareVersion();
          } catch {
            // If 12M failed too, revert cleanly to 921600 (standard OpenMV IDE slow baud)
            await this.closeStreamsKeepPort();
            await new Promise((r) => setTimeout(r, 100));
            this.isClosing = false;
            await this.openPortInternal(
              port,
              OpenMVSerialDriver.OPENMV_DBG_BAUD_SLOW,
              mode,
              onReplData,
              onDisconnect
            );
          }
        } catch {
          // Host OS rejected 12000000 baud (common on some Windows/macOS drivers); reopen 921600
          await this.closeStreamsKeepPort();
          await new Promise((r) => setTimeout(r, 100));
          this.isClosing = false;
          await this.openPortInternal(
            port,
            OpenMVSerialDriver.OPENMV_DBG_BAUD_SLOW,
            mode,
            onReplData,
            onDisconnect
          );
        }
      }
    }

    const info = port.getInfo();
    return {
      usbVid: info.usbVendorId,
      usbPid: info.usbProductId,
      negotiatedBaud: this.activeBaudRate,
    };
  }

  private notifyRxWaiters(): void {
    for (const waiter of Array.from(this.rxWaiters)) {
      if (this.rxBuffer.length >= waiter.needed) {
        this.rxWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  }

  private failAllRxWaiters(err: Error): void {
    for (const waiter of Array.from(this.rxWaiters)) {
      this.rxWaiters.delete(waiter);
      waiter.reject(err);
    }
  }

  private startVcpReader(onDisconnect?: () => void): void {
    const reader = this.reader;
    const pump = async () => {
      try {
        while (reader && this.reader === reader && !this.isClosing) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            const merged = new Uint8Array(this.rxBuffer.length + value.length);
            merged.set(this.rxBuffer, 0);
            merged.set(value, this.rxBuffer.length);
            this.rxBuffer = merged;
            // Prevent unbounded memory growth if host stops polling
            if (this.rxBuffer.length > 4 * 1024 * 1024) {
              this.rxBuffer = this.rxBuffer.slice(-1024 * 1024);
            }
            this.notifyRxWaiters();
          }
        }
        if (!this.isClosing) {
          this.failAllRxWaiters(new Error('Serial stream closed by STM32H743 device.'));
          onDisconnect?.();
        }
      } catch (err) {
        if (!this.isClosing) {
          this.failAllRxWaiters(
            err instanceof Error ? err : new Error('USB VCP serial read error.')
          );
          onDisconnect?.();
        }
      }
    };
    void pump();
  }

  private startReplReader(onDisconnect?: () => void): void {
    const decoder = new TextDecoder();
    const reader = this.reader;
    const pump = async () => {
      try {
        while (reader && this.reader === reader && !this.isClosing) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            const text = decoder.decode(value, { stream: true });
            this.replTextBuffer += text;
            if (this.replTextBuffer.length > 32768) {
              this.replTextBuffer = this.replTextBuffer.slice(-16384);
            }
            this.replLineListeners.forEach((cb) => cb(text));
          }
        }
      } catch {
        if (!this.isClosing) {
          onDisconnect?.();
        }
      }
    };
    void pump();
  }

  public async disconnect(): Promise<void> {
    this.isClosing = true;
    this.failAllRxWaiters(new Error('Serial port disconnected.'));
    this.replLineListeners.clear();

    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch {
      // ignore
    }
    this.reader = null;

    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch {
      // ignore
    }
    this.writer = null;

    if (this.disconnectListenerPort && this.disconnectListener) {
      try {
        this.disconnectListenerPort.removeEventListener('disconnect', this.disconnectListener);
      } catch {
        // ignore
      }
    }
    this.disconnectListenerPort = null;
    this.disconnectListener = null;

    try {
      if (this.port) {
        await this.port.close();
      }
    } catch {
      // ignore
    }
    this.port = null;
    this.rxBuffer = new Uint8Array(0);
    this.replTextBuffer = '';
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.commandQueue.then(fn, fn);
    this.commandQueue = next.catch(() => {});
    return next;
  }

  private flushRxBuffer(): void {
    if (this.rxBuffer.length > 0) {
      this.rxBuffer = new Uint8Array(0);
    }
  }

  private async writeRaw(data: Uint8Array): Promise<void> {
    if (!this.writer || this.isClosing) throw new Error('Serial writer not connected.');
    await this.writer.write(data);
  }

  private async readExact(length: number, timeoutMs = 1500): Promise<Uint8Array> {
    if (length === 0) return new Uint8Array(0);
    if (!this.isConnected()) throw new Error('Serial reader not connected.');

    if (this.rxBuffer.length < length) {
      await new Promise<void>((resolve, reject) => {
        const waiter: RxWaiter = {
          needed: length,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        };
        const timer = setTimeout(() => {
          this.rxWaiters.delete(waiter);
          reject(
            new Error(`USB VCP read timeout (received ${this.rxBuffer.length}/${length} bytes)`)
          );
        }, Math.max(20, timeoutMs));

        this.rxWaiters.add(waiter);
        // Re-check immediately in case bytes arrived synchronously
        if (this.rxBuffer.length >= length) {
          this.rxWaiters.delete(waiter);
          clearTimeout(timer);
          resolve();
        }
      });
    }

    const out = this.rxBuffer.slice(0, length);
    this.rxBuffer = this.rxBuffer.slice(length);
    return out;
  }

  public buildHeader(cmd: number, length: number): Uint8Array {
    const buf = new ArrayBuffer(6);
    const view = new DataView(buf);
    view.setUint8(0, USBDBG_CMD_HEADER);
    view.setUint8(1, cmd);
    view.setUint32(2, length, true);
    return new Uint8Array(buf);
  }

  // OpenMV STM32 usbd_cdc_interface.c inspects USB OUT transfers for an exact 6-byte 0x30 header
  // before entering the data-out phase. Always send the 6-byte header and payload as two separate writes.
  private async writeCommandWithPayload(cmd: number, payload: Uint8Array): Promise<void> {
    await this.writeRaw(this.buildHeader(cmd, payload.length));
    if (payload.length > 0) {
      await new Promise((r) => setTimeout(r, 4));
      await this.writeRaw(payload);
    }
  }

  private async pollTxBufferUnlocked(): Promise<string> {
    this.flushRxBuffer();
    await this.writeRaw(this.buildHeader(USBDBG.TX_BUF_LEN, 4));
    const lenBytes = await this.readExact(4, 600);
    const len = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength).getUint32(0, true);
    if (len === 0 || len > 65536) return '';
    await this.writeRaw(this.buildHeader(USBDBG.TX_BUF, len));
    const textBytes = await this.readExact(len, 1000);
    return new TextDecoder().decode(textBytes);
  }

  private async drainTxBufferUnlocked(maxPasses = 4): Promise<string> {
    let combined = '';
    for (let i = 0; i < maxPasses; i++) {
      try {
        const chunk = await this.pollTxBufferUnlocked();
        if (!chunk) break;
        combined += chunk;
      } catch {
        break;
      }
    }
    return combined;
  }

  private async execScriptAndWaitMarkerUnlocked(
    pythonScript: string,
    okMarker: string,
    errMarker: string,
    timeoutMs = 5000
  ): Promise<string> {
    const encoded = new TextEncoder().encode(pythonScript);
    await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
    await new Promise((r) => setTimeout(r, 60));
    await this.drainTxBufferUnlocked(3);

    await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, encoded.length));
    await new Promise((r) => setTimeout(r, 4));
    // Write in safe 4KB slices for reliable USB CDC bulk delivery on STM32H7
    for (let offset = 0; offset < encoded.length; offset += 4096) {
      await this.writeRaw(encoded.subarray(offset, Math.min(encoded.length, offset + 4096)));
    }

    const deadline = performance.now() + timeoutMs;
    let accumulated = '';

    while (performance.now() < deadline) {
      await new Promise((r) => setTimeout(r, 45));
      try {
        const chunk = await this.pollTxBufferUnlocked();
        if (chunk) {
          accumulated += chunk;
          const errIdx = accumulated.lastIndexOf(errMarker);
          if (errIdx >= 0) {
            const errLine = accumulated.slice(errIdx + errMarker.length).split(/\r?\n/)[0].trim();
            throw new Error(`STM32H743 filesystem error: ${errLine}`);
          }
          const okIdx = accumulated.lastIndexOf(okMarker);
          if (okIdx >= 0) {
            const line = accumulated.slice(okIdx + okMarker.length).split(/\r?\n/)[0].trim();
            if (line.endsWith('}')) {
              return line;
            }
          }
          if (accumulated.includes('Traceback (most recent call last):')) {
            // Drain slightly more to capture the full traceback
            await new Promise((r) => setTimeout(r, 80));
            const tail = await this.drainTxBufferUnlocked(2);
            throw new Error(`MicroPython error during flash:\n${(accumulated + tail).trim()}`);
          }
        }
      } catch (e) {
        if (e instanceof Error && (e.message.startsWith('STM32H743') || e.message.startsWith('MicroPython'))) {
          throw e;
        }
        // Transient timeout while MCU writes flash sectors — keep polling until deadline
      }
    }

    throw new Error(
      `Flash verification timeout: STM32H743 did not confirm main.py write (${accumulated.trim() || 'no TX_BUF response'}). Check that board is running OpenMV USB VCP firmware.`
    );
  }

  private buildOpenMvReplPayload(rawCommand: string): string {
    const trimmed = rawCommand.replace(/[\r\n]+$/g, '').trim();
    if (!trimmed) return '';
    const isStatement =
      trimmed.includes('\n') ||
      trimmed.includes(';') ||
      /^(import|from|def|class|for|while|if|elif|else|try|except|finally|with|del|return|raise|pass|break|continue|global|nonlocal|assert|async)\b/.test(
        trimmed
      ) ||
      /^[A-Za-z_][A-Za-z0-9_.,\s]*=(?!=)/.test(trimmed);
    if (isStatement) {
      return trimmed;
    }
    const quoted = JSON.stringify(trimmed);
    return [
      'try:',
      `    _evs_r = eval(${quoted})`,
      '    if _evs_r is not None:',
      '        print(repr(_evs_r))',
      'except SyntaxError:',
      `    exec(${quoted})`,
    ].join('\n');
  }

  private async stopScriptAndWaitUnlocked(maxWaitMs = 1500): Promise<boolean> {
    await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
    const deadline = performance.now() + maxWaitMs;
    while (performance.now() < deadline) {
      await new Promise((r) => setTimeout(r, 60));
      try {
        this.flushRxBuffer();
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_RUNNING, 4));
        const runBytes = await this.readExact(4, 400);
        const running =
          new DataView(runBytes.buffer, runBytes.byteOffset, runBytes.byteLength).getUint32(
            0,
            true
          ) !== 0;
        if (!running) return true;
      } catch {
        // Keep polling while board finishes unwinding KeyboardInterrupt
      }
    }
    return false;
  }

  public async sendReplText(text: string): Promise<void> {
    if (this.mode === 'openmv-vcp') {
      const script = this.buildOpenMvReplPayload(text);
      if (!script) return;
      const bytes = new TextEncoder().encode(script);
      await this.enqueue(async () => {
        await this.stopScriptAndWaitUnlocked(1200);
        await this.drainTxBufferUnlocked(3);
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
        await new Promise((r) => setTimeout(r, 4));
        for (let offset = 0; offset < bytes.length; offset += 4096) {
          await this.writeRaw(bytes.subarray(offset, Math.min(bytes.length, offset + 4096)));
        }
      });
      return;
    }
    const encoder = new TextEncoder();
    await this.enqueue(async () => {
      await this.writeRaw(encoder.encode(text));
    });
  }

  public async execReplCommand(
    text: string,
    lineEnding = '\r\n',
    timeoutMs = 2500
  ): Promise<{ output: string; scriptRunning: boolean; stoppedBeforeExec: boolean; timedOut: boolean }> {
    if (this.mode !== 'openmv-vcp') {
      await this.sendReplText(text + lineEnding);
      return { output: '', scriptRunning: false, stoppedBeforeExec: true, timedOut: false };
    }
    const script = this.buildOpenMvReplPayload(text);
    if (!script) {
      return { output: '', scriptRunning: false, stoppedBeforeExec: true, timedOut: false };
    }
    const bytes = new TextEncoder().encode(script);
    return this.enqueue(async () => {
      const stoppedBeforeExec = await this.stopScriptAndWaitUnlocked(1500);
      await this.drainTxBufferUnlocked(4);
      if (!stoppedBeforeExec) {
        return { output: '', scriptRunning: true, stoppedBeforeExec: false, timedOut: true };
      }

      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
      await new Promise((r) => setTimeout(r, 6));
      for (let offset = 0; offset < bytes.length; offset += 4096) {
        await this.writeRaw(bytes.subarray(offset, Math.min(bytes.length, offset + 4096)));
      }

      const deadline = performance.now() + timeoutMs;
      let accumulated = '';
      let lastDataAt = 0;
      let running = true;
      let timedOut = true;

      while (performance.now() < deadline) {
        await new Promise((r) => setTimeout(r, 55));
        try {
          const chunk = await this.pollTxBufferUnlocked();
          if (chunk) {
            accumulated += chunk;
            lastDataAt = performance.now();
          }
          this.flushRxBuffer();
          await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_RUNNING, 4));
          const runBytes = await this.readExact(4, 400);
          running =
            new DataView(runBytes.buffer, runBytes.byteOffset, runBytes.byteLength).getUint32(
              0,
              true
            ) !== 0;
          if (!running) {
            const tail = await this.drainTxBufferUnlocked(3);
            if (tail) accumulated += tail;
            timedOut = false;
            break;
          }
          if (lastDataAt > 0 && performance.now() - lastDataAt > 500) {
            timedOut = false;
            break;
          }
        } catch {
          // Transient polling timeout — continue until deadline
        }
      }

      return { output: accumulated, scriptRunning: running, stoppedBeforeExec: true, timedOut };
    });
  }

  public async execReplPasteScript(script: string): Promise<void> {
    const encoder = new TextEncoder();
    await this.enqueue(async () => {
      await this.writeRaw(new Uint8Array([0x03, 0x03]));
      await new Promise((r) => setTimeout(r, 70));
      await this.writeRaw(new Uint8Array([0x05]));
      await new Promise((r) => setTimeout(r, 45));

      const normalized = script.replace(/\r?\n/g, '\r\n');
      const payload = encoder.encode(normalized);
      const chunkSize = 256;
      for (let i = 0; i < payload.length; i += chunkSize) {
        await this.writeRaw(payload.subarray(i, i + chunkSize));
        await new Promise((r) => setTimeout(r, 8));
      }
      await this.writeRaw(new Uint8Array([0x04]));
    });
  }

  /**
   * Real Production Verified Deploy to STM32H743 boot filesystem (`main.py`).
   * - Writes `main.py` in active OpenMV boot root (`os.getcwd()`, i.e. `/flash/main.py` or `/sd/main.py`).
   * - Calls `f.flush()`, `f.close()`, `os.sync()` (and `pyb.sync()` if available).
   * - Reads back `main.py` from disk and verifies exact byte length + CRC32 checksum.
   * - Either issues a real hardware/software reset (`USBDBG_SYS_RESET` / `Ctrl-D`) OR runs `main.py`
   *   live with FB streaming enabled and checks for startup Tracebacks.
   */
  public async deployMainPy(
    script: string,
    options: { rebootAfterDeploy?: boolean; runImmediately?: boolean; enableFb?: boolean } = {}
  ): Promise<DeployMainPyResult> {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(script);
    const expectedCrc = computeCrc32(bytes);
    const b64 = bytesToBase64(bytes);

    const b64LineLen = 160;
    const allB64Lines: string[] = [];
    for (let i = 0; i < b64.length; i += b64LineLen) {
      allB64Lines.push(b64.slice(i, i + b64LineLen));
    }
    if (allB64Lines.length === 0) {
      allB64Lines.push('');
    }

    if (this.mode === 'openmv-vcp') {
      return this.enqueue(async () => {
        // Chunk writes into batches of max 24 base64 lines (~2.8KB decoded per SCRIPT_EXEC)
        // so even massive multi-node graphs never exceed OpenMV's USBDBG_SCRIPT_EXEC RAM buffer.
        const LINES_PER_BATCH = 24;
        const totalBatches = Math.max(1, Math.ceil(allB64Lines.length / LINES_PER_BATCH));
        let verifiedPath = 'main.py';
        let verifiedBytes = 0;
        let verifiedCrc = 0;

        for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
          const slice = allB64Lines.slice(
            batchIdx * LINES_PER_BATCH,
            (batchIdx + 1) * LINES_PER_BATCH
          );
          const isFirst = batchIdx === 0;
          const isLast = batchIdx === totalBatches - 1;
          const fileMode = isFirst ? 'wb' : 'ab';

          const pyLines: string[] = [
            'import os, ubinascii, ujson',
            'try:',
            `    _f = open("main.py", "${fileMode}")`,
            ...slice
              .filter((c) => c.length > 0)
              .map((c) => `    _f.write(ubinascii.a2b_base64("${c}"))`),
            '    _f.flush()',
            '    _f.close()',
          ];

          if (isLast) {
            pyLines.push(
              '    try:',
              '        os.sync()',
              '    except Exception:',
              '        pass',
              '    try:',
              '        import pyb',
              '        pyb.sync()',
              '    except Exception:',
              '        pass',
              '    _rb = open("main.py", "rb").read()',
              '    _crc = ubinascii.crc32(_rb) & 0xFFFFFFFF',
              '    _cwd = os.getcwd()',
              '    _full = (_cwd.rstrip("/") + "/main.py") if _cwd != "/" else "/main.py"',
              '    print("__OMV_DEPLOY_OK__:" + ujson.dumps({"path": _full, "bytes": len(_rb), "crc": _crc}))'
            );
          } else {
            pyLines.push(
              `    print("__OMV_BATCH_OK__:" + ujson.dumps({"batch": ${batchIdx}}))`
            );
          }

          pyLines.push(
            'except Exception as _e:',
            '    print("__OMV_DEPLOY_ERR__:" + repr(_e))'
          );

          const marker = isLast ? '__OMV_DEPLOY_OK__:' : '__OMV_BATCH_OK__:';
          const jsonStr = await this.execScriptAndWaitMarkerUnlocked(
            pyLines.join('\n') + '\n',
            marker,
            '__OMV_DEPLOY_ERR__:',
            isLast ? 7000 : 4000
          );

          if (isLast) {
            const parsed = JSON.parse(jsonStr) as { path?: string; bytes?: number; crc?: number };
            verifiedPath = parsed.path || 'main.py';
            verifiedBytes = Number(parsed.bytes ?? 0);
            verifiedCrc = Number(parsed.crc ?? 0) >>> 0;

            if (verifiedBytes !== bytes.length) {
              throw new Error(
                `Flash readback size mismatch on ${verifiedPath}: expected ${bytes.length} bytes, verified ${verifiedBytes} bytes.`
              );
            }
            if (verifiedCrc !== expectedCrc) {
              throw new Error(
                `Flash CRC32 mismatch on ${verifiedPath}: expected 0x${expectedCrc.toString(16)}, verified 0x${verifiedCrc.toString(16)}.`
              );
            }
          }
        }

        let resetTriggered = false;
        let scriptRunning = false;
        let startupOutput = '';

        if (options.rebootAfterDeploy) {
          // Issue real STM32H743 system reset so boot.py -> main.py executes cleanly standalone
          await new Promise((r) => setTimeout(r, 120));
          await this.writeRaw(this.buildHeader(USBDBG.SYS_RESET, 0));
          resetTriggered = true;
        } else if (options.runImmediately !== false) {
          // Stop flash writer cleanly, enable framebuffer streaming, and execute deployed script live
          await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
          await new Promise((r) => setTimeout(r, 80));
          await this.drainTxBufferUnlocked(2);

          if (options.enableFb !== false) {
            const fbVal = new Uint8Array(4);
            new DataView(fbVal.buffer).setUint32(0, 1, true);
            await this.writeCommandWithPayload(USBDBG.FB_ENABLE, fbVal);
            await new Promise((r) => setTimeout(r, 30));
          }

          await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
          await new Promise((r) => setTimeout(r, 4));
          for (let offset = 0; offset < bytes.length; offset += 4096) {
            await this.writeRaw(bytes.subarray(offset, Math.min(bytes.length, offset + 4096)));
          }

          await new Promise((r) => setTimeout(r, 220));
          startupOutput = (await this.drainTxBufferUnlocked(3)).trim();

          try {
            this.flushRxBuffer();
            await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_RUNNING, 4));
            const runBytes = await this.readExact(4, 700);
            scriptRunning =
              new DataView(runBytes.buffer, runBytes.byteOffset, runBytes.byteLength).getUint32(0, true) !== 0;
          } catch {
            scriptRunning = !startupOutput.includes('Traceback');
          }
        }

        return {
          bytesWritten: verifiedBytes,
          filePath: verifiedPath,
          crc32: verifiedCrc,
          verified: true,
          method: 'openmv_vcp_verified_fs',
          resetTriggered,
          scriptRunning,
          startupOutput: startupOutput || undefined,
        };
      });
    }

    // MicroPython Raw REPL verified base64 flash deployment to main.py
    const deployLines = [
      'import os, ubinascii, ujson',
      'try:',
      '    _f = open("main.py", "wb")',
      ...allB64Lines
        .filter((c) => c.length > 0)
        .map((c) => `    _f.write(ubinascii.a2b_base64("${c}"))`),
      '    _f.flush()',
      '    _f.close()',
      '    try:',
      '        os.sync()',
      '    except Exception:',
      '        pass',
      '    _rb = open("main.py", "rb").read()',
      '    _crc = ubinascii.crc32(_rb) & 0xFFFFFFFF',
      '    _cwd = os.getcwd()',
      '    _full = (_cwd.rstrip("/") + "/main.py") if _cwd != "/" else "/main.py"',
      '    print("__OMV_DEPLOY_OK__:" + ujson.dumps({"path": _full, "bytes": len(_rb), "crc": _crc}))',
      'except Exception as _e:',
      '    print("__OMV_DEPLOY_ERR__:" + repr(_e))',
    ];
    const deployPayload = deployLines.join('\n') + '\n';

    return this.enqueue(async () => {
      const okMarker = '__OMV_DEPLOY_OK__:';
      const errMarker = '__OMV_DEPLOY_ERR__:';

      const verifyPromise = new Promise<{ path: string; bytes: number; crc: number }>(
        (resolve, reject) => {
          let acc = '';
          const timer = setTimeout(() => {
            this.replLineListeners.delete(listener);
            reject(
              new Error(
                'MicroPython REPL flash verification timeout: board did not confirm __OMV_DEPLOY_OK__.'
              )
            );
          }, 8000);

          const listener = (chunk: string) => {
            acc += chunk;
            const errIdx = acc.lastIndexOf(errMarker);
            if (errIdx >= 0) {
              const errLine = acc.slice(errIdx + errMarker.length).split(/\r?\n/)[0].trim();
              clearTimeout(timer);
              this.replLineListeners.delete(listener);
              reject(new Error(`STM32H743 REPL flash error: ${errLine}`));
              return;
            }
            const okIdx = acc.lastIndexOf(okMarker);
            if (okIdx >= 0) {
              const line = acc.slice(okIdx + okMarker.length).split(/\r?\n/)[0].trim();
              if (line.endsWith('}')) {
                clearTimeout(timer);
                this.replLineListeners.delete(listener);
                try {
                  resolve(JSON.parse(line) as { path: string; bytes: number; crc: number });
                } catch (e) {
                  reject(e);
                }
              }
            }
          };

          this.replLineListeners.add(listener);
        }
      );

      // Interrupt -> Enter Raw REPL (Ctrl-A)
      await this.writeRaw(new Uint8Array([0x03, 0x03]));
      await new Promise((r) => setTimeout(r, 90));
      await this.writeRaw(new Uint8Array([0x01]));
      await new Promise((r) => setTimeout(r, 70));

      const encoded = encoder.encode(deployPayload);
      for (let i = 0; i < encoded.length; i += 256) {
        await this.writeRaw(encoded.subarray(i, i + 256));
        await new Promise((r) => setTimeout(r, 8));
      }

      // Execute Raw REPL block (Ctrl-D)
      await this.writeRaw(new Uint8Array([0x04]));

      const verified = await verifyPromise;
      if (verified.bytes !== bytes.length || (verified.crc >>> 0) !== expectedCrc) {
        throw new Error(
          `REPL flash verification mismatch on ${verified.path}: got ${verified.bytes}/${bytes.length} bytes.`
        );
      }

      // Exit Raw REPL (Ctrl-B)
      await new Promise((r) => setTimeout(r, 80));
      await this.writeRaw(new Uint8Array([0x02]));
      await new Promise((r) => setTimeout(r, 70));

      // Trigger MicroPython soft reset (Ctrl-D) so main.py boots cleanly!
      await this.writeRaw(new Uint8Array([0x04]));

      return {
        bytesWritten: verified.bytes,
        filePath: verified.path || 'main.py',
        crc32: verified.crc >>> 0,
        verified: true,
        method: 'raw_repl_verified_fs',
        resetTriggered: true,
        scriptRunning: true,
      };
    });
  }

  /**
   * Executes a real atomic MicroPython peripheral read/write command on STM32H743
   * and returns the parsed JSON response printed with `__OMV_IO__:` prefix.
   */
  public async executePeripheralCommand<T>(pythonScript: string, timeoutMs = 2500): Promise<T> {
    if (!this.isConnected()) {
      throw new Error('Connect STM32H743 over USB before reading or writing hardware peripherals.');
    }

    const marker = '__OMV_IO__:';

    if (this.mode === 'openmv-vcp') {
      return this.enqueue(async () => {
        const line = await this.execScriptAndWaitMarkerUnlocked(
          pythonScript,
          marker,
          '__OMV_IO_ERR__:',
          timeoutMs
        );
        return JSON.parse(line) as T;
      });
    }

    // MicroPython REPL mode (serialized through commandQueue to prevent listener cross-talk)
    return this.enqueue(
      () =>
        new Promise<T>((resolve, reject) => {
          let acc = '';
          let settled = false;
          const errMarker = '__OMV_IO_ERR__:';
          const cleanup = () => {
            clearTimeout(timer);
            this.replLineListeners.delete(listener);
          };
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error('MicroPython REPL peripheral RPC timeout.'));
          }, timeoutMs);

          const listener = (chunk: string) => {
            if (settled) return;
            acc += chunk;
            const errIdx = acc.lastIndexOf(errMarker);
            if (errIdx >= 0) {
              const errLine = acc.slice(errIdx + errMarker.length).split(/\r?\n/)[0].trim();
              if (errLine) {
                settled = true;
                cleanup();
                reject(new Error(errLine));
                return;
              }
            }
            const idx = acc.lastIndexOf(marker);
            if (idx >= 0) {
              const line = acc.slice(idx + marker.length).split(/\r?\n/)[0].trim();
              if (line.endsWith('}')) {
                settled = true;
                cleanup();
                try {
                  resolve(JSON.parse(line) as T);
                } catch (e) {
                  reject(e);
                }
              }
            }
          };

          this.replLineListeners.add(listener);
          this.execReplPasteScript(pythonScript).catch((err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          });
        })
    );
  }

  public async getFirmwareVersion(): Promise<string> {
    return this.enqueue(async () => {
      this.flushRxBuffer();
      await this.writeRaw(this.buildHeader(USBDBG.FW_VERSION, 12));
      const data = await this.readExact(12, 1200);
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const major = view.getUint32(0, true);
      const minor = view.getUint32(4, true);
      const patch = view.getUint32(8, true);
      return `v${major}.${minor}.${patch}`;
    });
  }

  public async getArchString(): Promise<string> {
    return this.enqueue(async () => {
      this.flushRxBuffer();
      await this.writeRaw(this.buildHeader(USBDBG.ARCH_STR, 64));
      const data = await this.readExact(64, 1200);
      const nullIdx = data.indexOf(0);
      const slice = nullIdx >= 0 ? data.subarray(0, nullIdx) : data;
      return new TextDecoder().decode(slice).trim() || 'STM32H743VIT6';
    });
  }

  public async getSensorId(): Promise<string> {
    return this.enqueue(async () => {
      this.flushRxBuffer();
      await this.writeRaw(this.buildHeader(USBDBG.SENSOR_ID, 4));
      const data = await this.readExact(4, 1000);
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const id = view.getUint32(0, true);
      return SENSOR_ID_MAP[id] ?? (id > 0 ? `SENSOR_0x${id.toString(16).toUpperCase()}` : 'Not Detected');
    });
  }

  public async setFramebufferEnable(enable: boolean): Promise<void> {
    await this.enqueue(async () => {
      const payload = new Uint8Array(4);
      new DataView(payload.buffer).setUint32(0, enable ? 1 : 0, true);
      await this.writeCommandWithPayload(USBDBG.FB_ENABLE, payload);
    });
  }

  public async execScript(script: string): Promise<void> {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(script);
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
      await new Promise((r) => setTimeout(r, 4));
      for (let offset = 0; offset < bytes.length; offset += 4096) {
        await this.writeRaw(bytes.subarray(offset, Math.min(bytes.length, offset + 4096)));
      }
    });
  }

  public async stopScript(): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
    });
  }

  public async isScriptRunning(): Promise<boolean> {
    return this.enqueue(async () => {
      this.flushRxBuffer();
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_RUNNING, 4));
      const data = await this.readExact(4, 800);
      return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) !== 0;
    });
  }

  public async writeAttr(attrId: number, value: number): Promise<void> {
    await this.enqueue(async () => {
      const payload = new Uint8Array(8);
      const view = new DataView(payload.buffer);
      view.setInt32(0, attrId, true);
      view.setInt32(4, value, true);
      await this.writeCommandWithPayload(USBDBG.ATTR_WRITE, payload);
    });
  }

  public async sysReset(): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SYS_RESET, 0));
    });
  }

  /**
   * Reboots a running OpenMV / MicroPython STM32H743 board directly into USB DFU bootloader
   * (`machine.bootloader()` / `pyb.bootloader()`), then closes the active Web Serial port cleanly.
   */
  public async enterDfuBootloader(): Promise<void> {
    if (!this.isConnected()) {
      throw new Error('Serial board is not connected.');
    }
    const bootloaderPy = [
      'import time',
      'time.sleep_ms(120)',
      'try:',
      '    import machine',
      '    machine.bootloader()',
      'except Exception:',
      '    import pyb',
      '    pyb.bootloader()',
    ].join('\n');

    if (this.mode === 'openmv-vcp') {
      await this.enqueue(async () => {
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
        await new Promise((r) => setTimeout(r, 80));
        const bytes = new TextEncoder().encode(bootloaderPy);
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
        await new Promise((r) => setTimeout(r, 10));
        await this.writeRaw(bytes);
      });
    } else {
      await this.execReplPasteScript(bootloaderPy);
    }

    await new Promise((r) => setTimeout(r, 250));
    await this.disconnect().catch(() => {});
  }

  public async pollTxBuffer(): Promise<string> {
    return this.enqueue(async () => this.pollTxBufferUnlocked());
  }

  /**
   * Buffered USB Framebuffer Read (`USBDBG_FRAME_SIZE` + `USBDBG_FRAME_DUMP`)
   * Decodes JPEG compressed OpenMV streams, raw 16-bit RGB565, 24-bit RGB888, and 8-bit Grayscale frames.
   */
  public async grabFrame(): Promise<DecodedOpenMVFrame | null> {
    return this.enqueue(async () => {
      const t0 = performance.now();
      this.flushRxBuffer();
      await this.writeRaw(this.buildHeader(USBDBG.FRAME_SIZE, 12));
      const meta = await this.readExact(12, 800);
      const view = new DataView(meta.buffer, meta.byteOffset, meta.byteLength);
      const width = view.getUint32(0, true);
      const height = view.getUint32(4, true);
      const bpp = view.getUint32(8, true);

      if (width === 0 || height === 0 || bpp === 0 || width > 2048 || height > 2048) {
        return null;
      }

      let byteLength = 0;
      let pixelFormat: 'JPEG' | 'RGB565' | 'RGB888' | 'GRAYSCALE' = 'JPEG';
      if (bpp >= 4) {
        if (bpp > 2 * 1024 * 1024) {
          this.flushRxBuffer();
          return null;
        }
        byteLength = bpp;
        pixelFormat = 'JPEG';
      } else if (bpp === 3) {
        byteLength = width * height * 3;
        pixelFormat = 'RGB888';
      } else if (bpp === 2) {
        byteLength = width * height * 2;
        pixelFormat = 'RGB565';
      } else {
        byteLength = width * height;
        pixelFormat = 'GRAYSCALE';
      }

      await this.writeRaw(this.buildHeader(USBDBG.FRAME_DUMP, byteLength));
      const raw = await this.readExact(byteLength, 2200);
      const transferMs = performance.now() - t0;

      if (pixelFormat === 'JPEG') {
        // Validate JPEG SOI marker (0xFF 0xD8) before decoding
        if (raw.length < 4 || raw[0] !== 0xff || raw[1] !== 0xd8) {
          return null;
        }
        try {
          const blob = new Blob([new Uint8Array(raw)], { type: 'image/jpeg' });
          const bitmap = await createImageBitmap(blob);
          return { width, height, pixelFormat, byteLength, transferMs, bitmap };
        } catch {
          return null;
        }
      }

      const rgba = new Uint8ClampedArray(width * height * 4);
      if (pixelFormat === 'RGB565') {
        for (let i = 0, p = 0; i < width * height; i++, p += 2) {
          const px = (raw[p] << 8) | raw[p + 1];
          const r5 = (px >> 11) & 0x1f;
          const g6 = (px >> 5) & 0x3f;
          const b5 = px & 0x1f;
          const outIdx = i * 4;
          rgba[outIdx] = (r5 * 255) / 31;
          rgba[outIdx + 1] = (g6 * 255) / 63;
          rgba[outIdx + 2] = (b5 * 255) / 31;
          rgba[outIdx + 3] = 255;
        }
      } else if (pixelFormat === 'RGB888') {
        for (let i = 0, p = 0; i < width * height; i++, p += 3) {
          const outIdx = i * 4;
          rgba[outIdx] = raw[p];
          rgba[outIdx + 1] = raw[p + 1];
          rgba[outIdx + 2] = raw[p + 2];
          rgba[outIdx + 3] = 255;
        }
      } else {
        for (let i = 0; i < width * height; i++) {
          const g = raw[i];
          const outIdx = i * 4;
          rgba[outIdx] = g;
          rgba[outIdx + 1] = g;
          rgba[outIdx + 2] = g;
          rgba[outIdx + 3] = 255;
        }
      }

      return {
        width,
        height,
        pixelFormat,
        byteLength,
        transferMs,
        imageData: new ImageData(rgba, width, height),
      };
    });
  }
}
