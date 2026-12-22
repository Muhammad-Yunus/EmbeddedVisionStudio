import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileUp,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Terminal,
  Usb,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  DfuFlashProgress,
  DfuFlashResult,
  downloadPreparedFirmwareBytes,
  fetchWeActFirmwareCatalog,
  FirmwareTargetDescriptor,
  flashStm32H743ViaWebUsbDfu,
  isWebUsbSupported,
  PreparedFirmwareMetadata,
  prepareWeActFirmwareOnServer,
  validateStm32H7FirmwareImage,
} from '../hardware/stm32DfuFlasher';
import { ConnectionMode } from '../types/studio';

interface FirmwareFlashModalProps {
  isOpen: boolean;
  connectionMode: ConnectionMode;
  onClose: () => void;
  onEnterBootloaderFromSerial: () => Promise<void>;
  onLog: (channel: 'system' | 'serial', text: string, direction?: 'rx' | 'tx' | 'info' | 'success' | 'error') => void;
}

const DEFAULT_GITHUB_BLOB_URL =
  'https://github.com/WeActStudio/MiniSTM32H7xx/blob/master/SDK/openmv/Firmwares/legacy%20version/V4.4.1/Internal%20Flash/openmv.bin';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString()} B)`;
  }
  return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString()} B)`;
}

export const FirmwareFlashModal: React.FC<FirmwareFlashModalProps> = ({
  isOpen,
  connectionMode,
  onClose,
  onEnterBootloaderFromSerial,
  onLog,
}) => {
  const [targets, setTargets] = useState<FirmwareTargetDescriptor[]>([]);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('openmv_v441_internal');
  const [sourceUrl, setSourceUrl] = useState<string>(DEFAULT_GITHUB_BLOB_URL);
  const [preparedMeta, setPreparedMeta] = useState<PreparedFirmwareMetadata | null>(null);
  const [localOverride, setLocalOverride] = useState<{
    filename: string;
    bytes: Uint8Array;
    flashAddress: number;
    initialSpHex: string;
    resetVectorHex: string;
    crc32Hex: string;
  } | null>(null);

  const [verifyReadback, setVerifyReadback] = useState<boolean>(true);
  const [isFetchingFw, setIsFetchingFw] = useState<boolean>(false);
  const [isRebootingBootloader, setIsRebootingBootloader] = useState<boolean>(false);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [progress, setProgress] = useState<DfuFlashProgress | null>(null);
  const [flashResult, setFlashResult] = useState<DfuFlashResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dfuLogs, setDfuLogs] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const appendDfuLog = (line: string) => {
    const ts = new Date().toTimeString().slice(0, 8);
    setDfuLogs((prev) => [...prev.slice(-80), `[${ts}] ${line}`]);
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    let cancelled = false;
    fetchWeActFirmwareCatalog()
      .then((res) => {
        if (cancelled) return;
        setTargets(res.targets);
        setSelectedTargetId((prevId) => {
          const current = res.targets.find((t) => t.id === prevId) ?? res.targets[0];
          if (current) {
            setSourceUrl(current.githubBlobUrl);
            if (current.cached) {
              setPreparedMeta(current.cached);
            }
            return current.id;
          }
          return prevId;
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isFlashing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, isFlashing, onClose]);

  if (!isOpen) return null;

  const isHardwareSerialConnected =
    connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl';
  const webUsbAvailable = isWebUsbSupported();
  const activeTarget = targets.find((t) => t.id === selectedTargetId);
  const activeFlashAddress = localOverride
    ? localOverride.flashAddress
    : preparedMeta?.flashAddress ?? activeTarget?.flashAddress ?? 0x08000000;

  const handleSelectTarget = (targetId: string) => {
    setSelectedTargetId(targetId);
    setLocalOverride(null);
    setFlashResult(null);
    setErrorMsg(null);
    const found = targets.find((t) => t.id === targetId);
    if (found) {
      setSourceUrl(found.githubBlobUrl);
      setPreparedMeta(found.cached ?? null);
    }
  };

  const handleFetchVerifyFromGithub = async (): Promise<PreparedFirmwareMetadata | null> => {
    setErrorMsg(null);
    setLocalOverride(null);
    setIsFetchingFw(true);
    appendDfuLog(`Fetching firmware from WeActStudio/MiniSTM32H7xx (${sourceUrl})...`);
    try {
      const meta = await prepareWeActFirmwareOnServer(selectedTargetId, sourceUrl);
      setPreparedMeta(meta);
      appendDfuLog(
        `Verified ${meta.filename}: ${formatBytes(meta.sizeBytes)} · Addr=${meta.flashAddressHex} · SP=${meta.initialSpHex} · Reset=${meta.resetVectorHex} · CRC32=${meta.crc32Hex}`
      );
      onLog(
        'system',
        `Fetched WeAct STM32H743 ${meta.filename} (${formatBytes(meta.sizeBytes)}, SHA256=${meta.sha256.slice(0, 16)}...)`,
        'info'
      );
      return meta;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      appendDfuLog(`ERROR: ${msg}`);
      return null;
    } finally {
      setIsFetchingFw(false);
    }
  };

  const handleLocalBinUpload = async (file: File) => {
    setErrorMsg(null);
    setFlashResult(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const info = validateStm32H7FirmwareImage(buf);
      const inferredAddr = file.name.toLowerCase().includes('firmware.bin') ? 0x08040000 : 0x08000000;
      setLocalOverride({
        filename: file.name,
        bytes: buf,
        flashAddress: inferredAddr,
        initialSpHex: info.initialSpHex,
        resetVectorHex: info.resetVectorHex,
        crc32Hex: info.crc32Hex,
      });
      appendDfuLog(
        `Loaded local binary "${file.name}" (${formatBytes(buf.length)}) · Addr=0x${inferredAddr
          .toString(16)
          .toUpperCase()
          .padStart(8, '0')} · CRC32=${info.crc32Hex}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      appendDfuLog(`ERROR: ${msg}`);
    }
  };

  const handleDownloadBinaryFile = async () => {
    setErrorMsg(null);
    setIsFetchingFw(true);
    try {
      let meta = preparedMeta;
      if (!meta) {
        meta = await prepareWeActFirmwareOnServer(selectedTargetId, sourceUrl);
        setPreparedMeta(meta);
      }
      const params = new URLSearchParams();
      params.set('target', selectedTargetId);
      if (sourceUrl.trim()) params.set('url', sourceUrl.trim());
      const a = document.createElement('a');
      a.href = `/api/firmware/weact-h743/download?${params.toString()}`;
      a.download = meta.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      appendDfuLog(`Started browser download for ${meta.filename} (${meta.flashAddressHex}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setIsFetchingFw(false);
    }
  };

  const handleRebootBoardToDfu = async () => {
    setErrorMsg(null);
    setIsRebootingBootloader(true);
    appendDfuLog('Sending machine.bootloader() to connected STM32H743...');
    try {
      await onEnterBootloaderFromSerial();
      appendDfuLog(
        'Board reboot command sent! Wait 2 seconds for "STM32 BOOTLOADER" USB DFU device to enumerate, then click Flash.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      appendDfuLog(`ERROR: ${msg}`);
    } finally {
      setIsRebootingBootloader(false);
    }
  };

  const handleStartWebUsbDfuFlash = async () => {
    setErrorMsg(null);
    setFlashResult(null);
    setIsFlashing(true);
    setProgress({
      phase: 'prepare',
      percent: 1,
      message: 'Preparing OpenMV v4.4.1 firmware binary...',
    });

    try {
      let firmwareBytes: Uint8Array;
      let startAddress = activeFlashAddress;

      if (localOverride) {
        firmwareBytes = localOverride.bytes;
        startAddress = localOverride.flashAddress;
        appendDfuLog(
          `Using local binary ${localOverride.filename} (${formatBytes(firmwareBytes.length)}) @ 0x${startAddress
            .toString(16)
            .toUpperCase()
            .padStart(8, '0')}`
        );
      } else {
        appendDfuLog(`Downloading ${activeTarget?.filename || 'openmv.bin'} via server proxy...`);
        const downloaded = await downloadPreparedFirmwareBytes(selectedTargetId, sourceUrl);
        firmwareBytes = downloaded.bytes;
        startAddress = downloaded.flashAddress;
        if (!preparedMeta) {
          const meta = await prepareWeActFirmwareOnServer(selectedTargetId, sourceUrl).catch(() => null);
          if (meta) setPreparedMeta(meta);
        }
        appendDfuLog(
          `Binary ready: ${formatBytes(firmwareBytes.length)} · CRC32=${downloaded.crc32Hex} · Target=0x${startAddress
            .toString(16)
            .toUpperCase()
            .padStart(8, '0')}`
        );
      }

      const result = await flashStm32H743ViaWebUsbDfu({
        firmwareBytes,
        startAddress,
        verifyReadback,
        onProgress: (p) => setProgress(p),
        onLog: (line) => {
          appendDfuLog(line);
          onLog('system', `[DFU Flash] ${line}`, 'info');
        },
      });

      setFlashResult(result);
      onLog(
        'system',
        `OpenMV v4.4.1 flashed successfully to STM32H743 (${formatBytes(result.bytesFlashed)} @ 0x${result.flashAddress
          .toString(16)
          .toUpperCase()
          .padStart(8, '0')}, CRC32=${result.crc32Hex}, ${(result.elapsedMs / 1000).toFixed(1)}s).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      appendDfuLog(`DFU FLASH FAILED: ${msg}`);
      onLog('system', `[DFU Flash Error] ${msg}`, 'error');
    } finally {
      setIsFlashing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isFlashing) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] bg-[#FBF9F1] border border-[#D8D0BE] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#F3CC38] border-b border-[#DFB520] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#2B2B2E] text-[#F3CC38] flex items-center justify-center shrink-0">
              <HardDriveDownload className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14.5px] font-bold text-[#1F2328] leading-tight">
                Flash OpenMV v4.4.1 Firmware — WeAct STM32H743VIT6
              </h2>
              <p className="text-[11px] text-[#3F3717] truncate">
                Official WeActStudio/MiniSTM32H7xx Internal Flash (0x08000000) via WebUSB STM32 DFU
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isFlashing}
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/10 disabled:opacity-40 text-[#1F2328]"
            title="Close Firmware Flasher"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".bin"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLocalBinUpload(f);
              e.target.value = '';
            }}
          />

          {/* Step 1: Firmware Source & Verification */}
          <div className="bg-white border border-[#E5DEC9] rounded-xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#C99616]" />
                <span className="text-[13px] font-bold text-[#1F2328]">
                  1. Firmware Source (WeAct OpenMV v4.4.1 Internal Flash)
                </span>
              </div>
              <a
                href={DEFAULT_GITHUB_BLOB_URL}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-medium text-[#9A6F00] hover:underline inline-flex items-center gap-1"
              >
                <span>Open on GitHub</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            {/* Firmware Target Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(targets.length > 0
                ? targets
                : [
                    {
                      id: 'openmv_v441_internal',
                      title: 'openmv.bin (Full Combined)',
                      subtitle: 'Bootloader + Firmware @ 0x08000000',
                      filename: 'openmv.bin',
                      flashAddress: 0x08000000,
                      flashAddressHex: '0x08000000',
                      githubBlobUrl: DEFAULT_GITHUB_BLOB_URL,
                      rawUrl: '',
                      recommended: true,
                      cached: null,
                    },
                  ]
              ).map((t) => {
                const selected = !localOverride && selectedTargetId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={isFlashing}
                    onClick={() => handleSelectTarget(t.id)}
                    className={`p-2.5 rounded-lg border text-left transition-all ${
                      selected
                        ? 'bg-[#FEF6D0] border-[#D9B126] ring-1 ring-[#D9B126]'
                        : 'bg-[#FAF8F2] border-[#E5DEC9] hover:border-[#C99616]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11.5px] font-bold text-[#1F2328]">
                        {t.filename}
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-[#E5DEC9] text-[#5F6672]">
                        {t.flashAddressHex}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#5F6672] mt-1 leading-snug">
                      {t.recommended ? 'Recommended (Bootloader + App)' : t.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* GitHub URL Input + Action Buttons */}
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold text-[#4B5563]">
                WeActStudio/MiniSTM32H7xx GitHub URL
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  value={sourceUrl}
                  disabled={isFlashing}
                  onChange={(e) => {
                    setSourceUrl(e.target.value);
                    setLocalOverride(null);
                  }}
                  className="flex-1 min-w-[260px] px-3 py-1.5 rounded-lg border border-[#DCD6C8] bg-[#FBF9F1] font-mono text-[11px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
                  placeholder={DEFAULT_GITHUB_BLOB_URL}
                />
                <button
                  type="button"
                  disabled={isFetchingFw || isFlashing}
                  onClick={handleFetchVerifyFromGithub}
                  className="px-3 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-50 text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {isFetchingFw ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F3CC38]" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-[#F3CC38]" />
                  )}
                  <span>Fetch &amp; Verify</span>
                </button>
                <button
                  type="button"
                  disabled={isFetchingFw || isFlashing}
                  onClick={handleDownloadBinaryFile}
                  title="Download verified .bin to computer (for STM32CubeProgrammer / dfu-util)"
                  className="px-3 py-1.5 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#F5F2EB] disabled:opacity-50 text-[#1F2328] text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Download .bin</span>
                </button>
                <button
                  type="button"
                  disabled={isFlashing}
                  onClick={() => fileInputRef.current?.click()}
                  title="Or select a local .bin firmware file from disk"
                  className="px-2.5 py-1.5 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#F5F2EB] disabled:opacity-50 text-[#1F2328] text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Local .bin</span>
                </button>
              </div>
            </div>

            {/* Verified Binary Metadata Strip */}
            {(localOverride || preparedMeta) && (
              <div className="p-2.5 rounded-lg bg-[#ECFDF4] border border-[#A7F3D0] text-[#065F46] text-[11px] flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
                <span className="inline-flex items-center gap-1 font-sans font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
                  {localOverride ? `Local: ${localOverride.filename}` : `Verified: ${preparedMeta!.filename}`}
                </span>
                <span>
                  Size: {formatBytes(localOverride ? localOverride.bytes.length : preparedMeta!.sizeBytes)}
                </span>
                <span>
                  Addr: 0x{activeFlashAddress.toString(16).toUpperCase().padStart(8, '0')}
                </span>
                <span>
                  Reset: {localOverride ? localOverride.resetVectorHex : preparedMeta!.resetVectorHex}
                </span>
                <span>
                  CRC32: {localOverride ? localOverride.crc32Hex : preparedMeta!.crc32Hex}
                </span>
              </div>
            )}
          </div>

          {/* Step 2: Enter DFU Mode & Flash STM32H743 */}
          <div className="bg-white border border-[#E5DEC9] rounded-xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Usb className="w-4 h-4 text-[#C99616]" />
                <span className="text-[13px] font-bold text-[#1F2328]">
                  2. Enter STM32H743 USB DFU Bootloader &amp; Flash
                </span>
              </div>
              {isHardwareSerialConnected && (
                <button
                  type="button"
                  disabled={isRebootingBootloader || isFlashing}
                  onClick={handleRebootBoardToDfu}
                  className="px-2.5 py-1 rounded-lg bg-[#FEF6D0] hover:bg-[#FDEBA0] border border-[#D9B126] text-[11px] font-semibold text-[#1F2328] inline-flex items-center gap-1.5"
                >
                  {isRebootingBootloader ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>Reboot Connected Board to DFU</span>
                </button>
              )}
            </div>

            <div className="p-3 rounded-lg bg-[#FAF8F2] border border-[#EAE4D3] text-[11.5px] text-[#374151] space-y-1.5 leading-relaxed">
              <div>
                <strong>A. Hardware Button DFU (STM32 ROM Bootloader):</strong> Hold{' '}
                <code className="px-1 py-0.5 rounded bg-white border border-[#DCD6C8] font-mono text-[10.5px]">
                  BOOT0
                </code>{' '}
                on the WeAct STM32H743 board, press &amp; release{' '}
                <code className="px-1 py-0.5 rounded bg-white border border-[#DCD6C8] font-mono text-[10.5px]">
                  NRST
                </code>{' '}
                (or plug in USB Type-C while holding BOOT0), then release BOOT0. Device enumerates as{' '}
                <code className="font-mono text-[10.5px]">STM32 BOOTLOADER (0x0483:0xDF11)</code>.
              </div>
              <div className="text-[10.5px] text-[#6B7280]">
                Windows tip: WebUSB requires the <strong>WinUSB</strong> driver on{' '}
                <code>STM32 BOOTLOADER</code> (installed by STM32CubeProgrammer or Zadig). Close
                STM32CubeProgrammer / OpenMV IDE before clicking Flash.
              </div>
            </div>

            {!webUsbAvailable && (
              <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11.5px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  WebUSB tidak tersedia pada browser ini. Gunakan Chrome/Edge desktop, atau klik{' '}
                  <strong>Download .bin</strong> lalu flash menggunakan STM32CubeProgrammer / dfu-util di alamat{' '}
                  <code>0x08000000</code>.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-[12px] font-medium text-[#1F2328] cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifyReadback}
                  disabled={isFlashing}
                  onChange={(e) => setVerifyReadback(e.target.checked)}
                  className="w-4 h-4 accent-[#2B2B2E] rounded"
                />
                <span>Verify Flash Readback (DFU Upload CRC Check)</span>
              </label>

              <button
                type="button"
                disabled={isFlashing || !webUsbAvailable}
                onClick={handleStartWebUsbDfuFlash}
                className="px-4 py-2 rounded-xl bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-semibold inline-flex items-center gap-2 shadow-sm"
              >
                {isFlashing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#F3CC38]" />
                ) : (
                  <Rocket className="w-4 h-4 text-[#F3CC38]" />
                )}
                <span>
                  {isFlashing
                    ? 'Flashing STM32H743...'
                    : `Flash ${localOverride ? localOverride.filename : activeTarget?.filename || 'openmv.bin'} via WebUSB DFU`}
                </span>
              </button>
            </div>

            {/* Live DFU Progress Bar */}
            {progress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#1F2328]">
                  <span className="truncate">{progress.message}</span>
                  <span className="font-mono font-bold tabular-nums">{progress.percent}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-[#ECE7DC] overflow-hidden border border-[#DCD6C8]">
                  <div
                    className={`h-full transition-all duration-150 ${
                      progress.phase === 'done' ? 'bg-[#16A34A]' : 'bg-[#D9A714]'
                    }`}
                    style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {/* Flash Complete Banner */}
            {flashResult && (
              <div className="p-3 rounded-lg bg-[#ECFDF4] border border-[#86EFAC] text-[#14532D] text-[12px] flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">
                    OpenMV v4.4.1 Flash Succeeded ({(flashResult.elapsedMs / 1000).toFixed(1)}s)
                  </div>
                  <div className="text-[11px] font-mono mt-0.5">
                    {flashResult.productName} · {formatBytes(flashResult.bytesFlashed)} @ 0x
                    {flashResult.flashAddress.toString(16).toUpperCase().padStart(8, '0')} · Verified=
                    {flashResult.verified ? 'YES' : 'NO'} · CRC32={flashResult.crc32Hex}
                  </div>
                  <div className="text-[11px] mt-1">
                    Now click <strong>Connect → OpenMV USB VCP (Web Serial)</strong> in the top toolbar to stream frames and run scripts!
                  </div>
                </div>
              </div>
            )}

            {/* Error Banner */}
            {errorMsg && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11.5px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMsg}</span>
              </div>
            )}
          </div>

          {/* DFU Terminal Log */}
          {dfuLogs.length > 0 && (
            <div className="bg-[#181B20] border border-[#2D333B] rounded-xl p-3 text-[#E6EDF3]">
              <div className="flex items-center justify-between mb-1.5 text-[10.5px] font-semibold text-[#9CA3AF]">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-[#F3CC38]" />
                  <span>STM32H743 USB DFU Log</span>
                </span>
                <button
                  type="button"
                  onClick={() => setDfuLogs([])}
                  className="hover:text-white text-[10px]"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto font-mono text-[10.5px] space-y-0.5 text-[#D1D5DB]">
                {dfuLogs.map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-all">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
