// Production OpenMV USB VCP Debug Protocol (usbdbg.h) & MicroPython Raw/Friendly REPL Web Serial Driver
// Verified against official openmv/src/omv/common/usbdbg.h & openmv/tools/pyopenmv.py

export const USBDBG_CMD_HEADER = 0x30;

export const USBDBG = {
  FW_VERSION: 0x80,
  FRAME_SIZE: 0x81,
  FRAME_DUMP: 0x82,
  ARCH_STR: 0x83,
  LEARN_MTU: 0x84,
  SCRIPT_EXEC: 0x05,
  SCRIPT_STOP: 0x06,
  SCRIPT_SAVE: 0x07,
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
  0x56: 'OV5640',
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
  pixelFormat: 'JPEG' | 'RGB565' | 'GRAYSCALE';
  byteLength: number;
  transferMs: number;
  bitmap?: ImageBitmap;
  imageData?: ImageData;
}

export class OpenMVSerialDriver {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private rxBuffer: Uint8Array = new Uint8Array(0);
  private commandQueue: Promise<unknown> = Promise.resolve();
  private isClosing = false;
  private mode: 'openmv-vcp' | 'micropython-repl' = 'openmv-vcp';
  private replTextBuffer = '';
  private replLineListeners: Set<(chunk: string) => void> = new Set();

  public isConnected(): boolean {
    return this.port !== null && this.reader !== null && this.writer !== null;
  }

  public getMode(): 'openmv-vcp' | 'micropython-repl' {
    return this.mode;
  }

  public static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator && !!navigator.serial;
  }

  public async connect(
    baudRate: number,
    mode: 'openmv-vcp' | 'micropython-repl',
    onReplData?: (text: string) => void,
    onDisconnect?: () => void
  ): Promise<{ usbVid?: number; usbPid?: number }> {
    if (!OpenMVSerialDriver.isSupported()) {
      throw new Error(
        'Web Serial API is unavailable in this browser. Use Chromium, Chrome, or Edge over HTTPS/localhost.'
      );
    }

    await this.disconnect();
    this.mode = mode;
    this.isClosing = false;
    this.rxBuffer = new Uint8Array(0);
    this.replTextBuffer = '';

    // Request user-selected USB Serial device (OpenMV STM32H743 VCP / WeAct STM32H7XX / ST-Link VCP)
    const port = await navigator.serial!.requestPort();
    await port.open({
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      bufferSize: 524288, // 512KB USB bulk ring buffer for high-FPS buffered image streaming
    });

    try {
      await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    } catch {
      // Ignore if host OS serial driver does not support explicit modem control lines
    }

    this.port = port;
    if (!port.readable || !port.writable) {
      await this.disconnect();
      throw new Error('Serial port opened without readable/writable streams.');
    }

    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();

    port.addEventListener('disconnect', () => {
      this.disconnect().finally(() => onDisconnect?.());
    });

    if (mode === 'micropython-repl') {
      if (onReplData) this.replLineListeners.add(onReplData);
      this.startReplReader(onDisconnect);
    }

    const info = port.getInfo();
    return {
      usbVid: info.usbVendorId,
      usbPid: info.usbProductId,
    };
  }

  private startReplReader(onDisconnect?: () => void): void {
    const decoder = new TextDecoder();
    const pump = async () => {
      try {
        while (this.reader && !this.isClosing) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value && value.length > 0) {
            const text = decoder.decode(value, { stream: true });
            this.replTextBuffer += text;
            if (this.replTextBuffer.length > 16384) {
              this.replTextBuffer = this.replTextBuffer.slice(-8192);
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

  private async writeRaw(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('Serial writer not connected.');
    await this.writer.write(data);
  }

  private async readExact(length: number, timeoutMs = 1500): Promise<Uint8Array> {
    if (length === 0) return new Uint8Array(0);
    if (!this.reader) throw new Error('Serial reader not connected.');

    const deadline = performance.now() + timeoutMs;

    while (this.rxBuffer.length < length) {
      const remainingMs = Math.max(10, deadline - performance.now());
      const readPromise = this.reader.read();
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error(`USB VCP read timeout (received ${this.rxBuffer.length}/${length} bytes)`)),
          remainingMs
        );
      });

      const result = await Promise.race([readPromise, timeoutPromise]);
      if (result.done) {
        throw new Error('Serial stream closed by STM32H743 device.');
      }
      if (result.value && result.value.length > 0) {
        const merged = new Uint8Array(this.rxBuffer.length + result.value.length);
        merged.set(this.rxBuffer, 0);
        merged.set(result.value, this.rxBuffer.length);
        this.rxBuffer = merged;
      }
    }

    const out = this.rxBuffer.slice(0, length);
    this.rxBuffer = this.rxBuffer.slice(length);
    return out;
  }

  private buildHeader(cmd: number, length: number): Uint8Array {
    const buf = new ArrayBuffer(6);
    const view = new DataView(buf);
    view.setUint8(0, USBDBG_CMD_HEADER);
    view.setUint8(1, cmd);
    view.setUint32(2, length, true);
    return new Uint8Array(buf);
  }

  public async sendReplText(text: string): Promise<void> {
    const encoder = new TextEncoder();
    await this.enqueue(async () => {
      await this.writeRaw(encoder.encode(text));
    });
  }

  public async execReplPasteScript(script: string): Promise<void> {
    const encoder = new TextEncoder();
    await this.enqueue(async () => {
      await this.writeRaw(new Uint8Array([0x03, 0x03]));
      await new Promise((r) => setTimeout(r, 60));
      await this.writeRaw(new Uint8Array([0x05]));
      await new Promise((r) => setTimeout(r, 40));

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
   * Real Production Deploy to STM32H743 onboard flash (`main.py`).
   * Works natively in BOTH OpenMV USB VCP mode (USBDBG_SCRIPT_SAVE) and MicroPython Raw REPL mode!
   */
  public async deployMainPy(
    script: string,
    options: { rebootAfterDeploy?: boolean; runImmediately?: boolean } = {}
  ): Promise<{ bytesWritten: number; method: 'usbdbg_script_save' | 'raw_repl_flash_write' }> {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(script);

    if (this.mode === 'openmv-vcp') {
      await this.enqueue(async () => {
        // 1. Stop any running VM script cleanly
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
        await new Promise((r) => setTimeout(r, 80));

        // 2. Write script directly to onboard flash /main.py via USBDBG_SCRIPT_SAVE
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_SAVE, bytes.length));
        await this.writeRaw(bytes);
        await new Promise((r) => setTimeout(r, 180));

        if (options.rebootAfterDeploy) {
          await this.writeRaw(this.buildHeader(USBDBG.SYS_RESET, 0));
        } else if (options.runImmediately) {
          await this.writeRaw(this.buildHeader(USBDBG.FB_ENABLE, 4));
          const fbPayload = new Uint8Array(4);
          new DataView(fbPayload.buffer).setUint32(0, 1, true);
          await this.writeRaw(fbPayload);

          await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
          await this.writeRaw(bytes);
        }
      });

      return { bytesWritten: bytes.length, method: 'usbdbg_script_save' };
    }

    // MicroPython Raw REPL safe base64 flash deployment to main.py
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const b64 = btoa(binary);
    const chunkLen = 192;
    const chunks: string[] = [];
    for (let i = 0; i < b64.length; i += chunkLen) {
      chunks.push(b64.slice(i, i + chunkLen));
    }

    const deployLines = [
      'import os, ubinascii',
      'f = open("main.py", "wb")',
      ...chunks.map((c) => `f.write(ubinascii.a2b_base64("${c}"))`),
      'f.close()',
      'try:\n    os.sync()\nexcept Exception:\n    pass',
      'print("__OMV_DEPLOY_OK__:" + str(len(open("main.py", "rb").read())))',
    ];
    const deployPayload = deployLines.join('\n') + '\n';

    await this.enqueue(async () => {
      // Interrupt -> Enter Raw REPL (Ctrl-A)
      await this.writeRaw(new Uint8Array([0x03, 0x03]));
      await new Promise((r) => setTimeout(r, 80));
      await this.writeRaw(new Uint8Array([0x01]));
      await new Promise((r) => setTimeout(r, 60));

      const encoded = encoder.encode(deployPayload);
      for (let i = 0; i < encoded.length; i += 256) {
        await this.writeRaw(encoded.subarray(i, i + 256));
        await new Promise((r) => setTimeout(r, 10));
      }
      // Execute Raw REPL block (Ctrl-D), then exit Raw REPL (Ctrl-B)
      await this.writeRaw(new Uint8Array([0x04]));
      await new Promise((r) => setTimeout(r, 250));
      await this.writeRaw(new Uint8Array([0x02]));

      if (options.rebootAfterDeploy) {
        await new Promise((r) => setTimeout(r, 60));
        await this.writeRaw(new Uint8Array([0x04])); // Soft reboot to boot main.py
      }
    });

    return { bytesWritten: bytes.length, method: 'raw_repl_flash_write' };
  }

  /**
   * Executes a real atomic MicroPython peripheral read/write command on STM32H743
   * and returns the parsed JSON response printed with `__OMV_IO__:` prefix.
   */
  public async executePeripheralCommand<T>(pythonScript: string, timeoutMs = 2200): Promise<T> {
    if (!this.isConnected()) {
      throw new Error('Connect STM32H743 over USB before reading or writing hardware peripherals.');
    }

    const marker = '__OMV_IO__:';

    if (this.mode === 'openmv-vcp') {
      const encoded = new TextEncoder().encode(pythonScript);
      return this.enqueue(async () => {
        // Stop any running script, drain tx buffer, execute atomic peripheral script, read result
        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
        await new Promise((r) => setTimeout(r, 40));

        await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, encoded.length));
        await this.writeRaw(encoded);

        const deadline = performance.now() + timeoutMs;
        let accumulated = '';

        while (performance.now() < deadline) {
          await new Promise((r) => setTimeout(r, 45));
          await this.writeRaw(this.buildHeader(USBDBG.TX_BUF_LEN, 4));
          const lenBytes = await this.readExact(4, 500);
          const len = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength).getUint32(0, true);
          if (len > 0 && len <= 65536) {
            await this.writeRaw(this.buildHeader(USBDBG.TX_BUF, len));
            const txtBytes = await this.readExact(len, 800);
            accumulated += new TextDecoder().decode(txtBytes);
            const idx = accumulated.lastIndexOf(marker);
            if (idx >= 0) {
              const line = accumulated.slice(idx + marker.length).split(/\r?\n/)[0].trim();
              if (line.endsWith('}')) {
                return JSON.parse(line) as T;
              }
            }
          }
        }
        throw new Error('STM32H743 peripheral RPC timeout (no __OMV_IO__ response received).');
      });
    }

    // MicroPython REPL mode
    return new Promise<T>((resolve, reject) => {
      let acc = '';
      const timer = setTimeout(() => {
        this.replLineListeners.delete(listener);
        reject(new Error('MicroPython REPL peripheral RPC timeout.'));
      }, timeoutMs);

      const listener = (chunk: string) => {
        acc += chunk;
        const idx = acc.lastIndexOf(marker);
        if (idx >= 0) {
          const line = acc.slice(idx + marker.length).split(/\r?\n/)[0].trim();
          if (line.endsWith('}')) {
            clearTimeout(timer);
            this.replLineListeners.delete(listener);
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
        clearTimeout(timer);
        this.replLineListeners.delete(listener);
        reject(err);
      });
    });
  }

  public async getFirmwareVersion(): Promise<string> {
    return this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.FW_VERSION, 12));
      const data = await this.readExact(12, 1000);
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const major = view.getUint32(0, true);
      const minor = view.getUint32(4, true);
      const patch = view.getUint32(8, true);
      return `v${major}.${minor}.${patch}`;
    });
  }

  public async getArchString(): Promise<string> {
    return this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.ARCH_STR, 64));
      const data = await this.readExact(64, 1000);
      const nullIdx = data.indexOf(0);
      const slice = nullIdx >= 0 ? data.subarray(0, nullIdx) : data;
      return new TextDecoder().decode(slice).trim() || 'STM32H743VIT6';
    });
  }

  public async getSensorId(): Promise<string> {
    return this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SENSOR_ID, 4));
      const data = await this.readExact(4, 1000);
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const id = view.getUint32(0, true);
      return SENSOR_ID_MAP[id] ?? (id > 0 ? `SENSOR_0x${id.toString(16).toUpperCase()}` : 'Not Detected');
    });
  }

  public async setFramebufferEnable(enable: boolean): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.FB_ENABLE, 4));
      const payload = new Uint8Array(4);
      new DataView(payload.buffer).setUint32(0, enable ? 1 : 0, true);
      await this.writeRaw(payload);
    });
  }

  public async execScript(script: string): Promise<void> {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(script);
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_EXEC, bytes.length));
      await this.writeRaw(bytes);
    });
  }

  public async stopScript(): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_STOP, 0));
    });
  }

  public async isScriptRunning(): Promise<boolean> {
    return this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SCRIPT_RUNNING, 4));
      const data = await this.readExact(4, 800);
      return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) !== 0;
    });
  }

  public async writeAttr(attrId: number, value: number): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.ATTR_WRITE, 8));
      const payload = new Uint8Array(8);
      const view = new DataView(payload.buffer);
      view.setInt32(0, attrId, true);
      view.setInt32(4, value, true);
      await this.writeRaw(payload);
    });
  }

  public async sysReset(): Promise<void> {
    await this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.SYS_RESET, 0));
    });
  }

  public async pollTxBuffer(): Promise<string> {
    return this.enqueue(async () => {
      await this.writeRaw(this.buildHeader(USBDBG.TX_BUF_LEN, 4));
      const lenBytes = await this.readExact(4, 600);
      const len = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength).getUint32(0, true);
      if (len === 0 || len > 65536) return '';
      await this.writeRaw(this.buildHeader(USBDBG.TX_BUF, len));
      const textBytes = await this.readExact(len, 1000);
      return new TextDecoder().decode(textBytes);
    });
  }

  /**
   * Buffered USB Framebuffer Read (`USBDBG_FRAME_SIZE` + `USBDBG_FRAME_DUMP`)
   * Decodes JPEG compressed OpenMV streams, raw 16-bit RGB565, and 8-bit Grayscale frames.
   */
  public async grabFrame(): Promise<DecodedOpenMVFrame | null> {
    return this.enqueue(async () => {
      const t0 = performance.now();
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
      let pixelFormat: 'JPEG' | 'RGB565' | 'GRAYSCALE' = 'JPEG';
      if (bpp >= 4) {
        byteLength = bpp;
        pixelFormat = 'JPEG';
      } else if (bpp === 2) {
        byteLength = width * height * 2;
        pixelFormat = 'RGB565';
      } else {
        byteLength = width * height;
        pixelFormat = 'GRAYSCALE';
      }

      await this.writeRaw(this.buildHeader(USBDBG.FRAME_DUMP, byteLength));
      const raw = await this.readExact(byteLength, 2000);
      const transferMs = performance.now() - t0;

      if (pixelFormat === 'JPEG') {
        const blob = new Blob([new Uint8Array(raw)], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(blob);
        return { width, height, pixelFormat, byteLength, transferMs, bitmap };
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
