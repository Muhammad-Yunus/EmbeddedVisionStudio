import React, { useEffect, useRef, useState } from 'react';
import {
  Share2,
  Columns2,
  Code2,
  Save,
  Play,
  Square,
  Plug,
  Cpu,
  PanelRightOpen,
  Usb,
  Terminal,
  Video,
  Unplug,
  Download,
  Upload,
  RotateCcw,
  Rocket,
  BrainCircuit,
  Sparkles,
  Layers,
  ChevronDown,
  FolderOpen,
  HardDriveDownload,
  Undo2,
  Redo2,
  History,
} from 'lucide-react';
import { ConnectionMode, DeviceInfo } from '../types/studio';
import { PROJECT_PRESETS } from '../data/projectPresets';

export type WorkspaceViewMode = 'graph' | 'split' | 'code' | 'train';

interface StudioHeaderProps {
  viewMode: WorkspaceViewMode;
  onChangeViewMode: (mode: WorkspaceViewMode) => void;
  scriptName: string;
  onSaveProject: () => void;
  onDeployMainPy: (rebootAfterDeploy: boolean) => void;
  isDeploying: boolean;
  hasCodeErrors?: boolean;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onExportPython: () => void;
  onResetWorkspace: () => void;
  onRunScript: () => void;
  onStopScript: () => void;
  onSysResetBoard: () => void;
  isScriptRunning: boolean;
  connectionMode: ConnectionMode;
  deviceInfo: DeviceInfo;
  onConnectOpenMV: () => void;
  onConnectRepl: () => void;
  onConnectUvc: () => void;
  onDisconnect: () => void;
  showRightPanel: boolean;
  onShowRightPanel: () => void;
  onToggleRightPanel: () => void;
  showAiPanel: boolean;
  onToggleAiPanel: () => void;
  onOpenPresets: () => void;
  activeProjectName: string;
  projectCount: number;
  isSavingProject: boolean;
  onOpenProjects: () => void;
  onOpenVersionHistory?: () => void;
  onOpenFirmwareFlash: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  undoCount?: number;
  redoCount?: number;
  lastUndoLabel?: string;
  lastRedoLabel?: string;
  onUndo?: () => void;
  onRedo?: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  viewMode,
  onChangeViewMode,
  scriptName,
  onSaveProject,
  onDeployMainPy,
  isDeploying,
  hasCodeErrors = false,
  onExportJson,
  onImportJson,
  onExportPython,
  onResetWorkspace,
  onRunScript,
  onStopScript,
  onSysResetBoard,
  isScriptRunning,
  connectionMode,
  deviceInfo,
  onConnectOpenMV,
  onConnectRepl,
  onConnectUvc,
  onDisconnect,
  showRightPanel,
  onShowRightPanel,
  onToggleRightPanel,
  showAiPanel,
  onToggleAiPanel,
  onOpenPresets,
  activeProjectName,
  projectCount,
  isSavingProject,
  onOpenProjects,
  onOpenVersionHistory,
  onOpenFirmwareFlash,
  canUndo = false,
  canRedo = false,
  undoCount = 0,
  redoCount = 0,
  lastUndoLabel,
  lastRedoLabel,
  onUndo,
  onRedo,
}) => {
  const [openMenu, setOpenMenu] = useState<'file' | 'edit' | 'board' | 'tools' | 'help' | 'connect' | 'deploy' | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, []);

  const isConnected = connectionMode !== 'disconnected';
  const isHardwareConnected =
    connectionMode === 'openmv-vcp' || connectionMode === 'micropython-repl';

  return (
    <header
      ref={headerRef}
      className="w-full shrink-0 bg-[#F3CC38] border-b border-[#DFB520] select-none z-40"
    >
      {/* Hidden JSON import input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.omvflow.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImportJson(file);
          e.target.value = '';
        }}
      />

      {/* Single-Row IDE Title + Menu Bar + Actions */}
      <div className="h-[48px] px-3.5 flex items-center justify-between gap-3 relative">
        {/* Left: App Title + IDE Menu Bar */}
        <nav className="flex items-center gap-1.5 text-[13px] font-medium text-[#1D1B14] min-w-0">
          <div className="flex items-center gap-1.5 pr-2.5 mr-1 border-r border-[#C9A424]/60 shrink-0">
            <Cpu className="w-[18px] h-[18px] text-[#302A12] shrink-0" />
            <span className="text-[14px] leading-none font-semibold tracking-[-0.01em] text-[#232014] whitespace-nowrap">
              Embedded Vision Studio
            </span>
          </div>

          {/* File Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
              className={`px-2 py-1 rounded hover:bg-black/10 transition-colors whitespace-nowrap ${
                openMenu === 'file' ? 'bg-black/10' : ''
              }`}
            >
              File
            </button>
            {openMenu === 'file' && (
              <div className="absolute left-0 top-full mt-1 w-52 bg-white border border-[#DCD6C8] rounded-lg shadow-lg py-1 text-[12px] z-50">
                <button
                  type="button"
                  onClick={() => {
                    onOpenProjects();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-semibold text-[#1F2328]"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>Manage Projects ({projectCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenPresets();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-medium text-[#1F2328]"
                >
                  <Layers className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>Load Preset Project ({PROJECT_PRESETS.length})</span>
                </button>
                <div className="my-1 border-t border-[#ECE7DC]" />
                <button
                  type="button"
                  onClick={() => {
                    onSaveProject();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Save className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Save Project to Server DB</span>
                </button>
                {onOpenVersionHistory && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenVersionHistory();
                      setOpenMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-medium text-[#1F2328]"
                  >
                    <History className="w-3.5 h-3.5 text-[#C99616]" />
                    <span>Version History...</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeployMainPy(true);
                    setOpenMenu(null);
                  }}
                  disabled={!isHardwareConnected || isDeploying || hasCodeErrors}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] disabled:opacity-45 flex items-center gap-2 font-medium text-[#1F2328]"
                >
                  <Rocket className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>Deploy main.py to Flash</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportPython();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Export MicroPython (main.py)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportJson();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Export Flow Graph (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fileInputRef.current?.click();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Upload className="w-3.5 h-3.5 text-[#5F6672]" />
                  <span>Import Flow Graph (.json)</span>
                </button>
              </div>
            )}
          </div>

          {/* Edit Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
              className={`px-2 py-1 rounded hover:bg-black/10 transition-colors whitespace-nowrap ${
                openMenu === 'edit' ? 'bg-black/10' : ''
              }`}
            >
              Edit
            </button>
            {openMenu === 'edit' && (
              <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-[#DCD6C8] rounded-lg shadow-lg py-1 text-[12px] z-50">
                <button
                  type="button"
                  disabled={!canUndo || !onUndo}
                  onClick={() => {
                    onUndo?.();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] disabled:opacity-45 disabled:hover:bg-transparent flex items-center justify-between gap-2 text-[#1F2328]"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Undo2 className="w-3.5 h-3.5 text-[#5F6672] shrink-0" />
                    <span className="truncate">Undo{lastUndoLabel ? `: ${lastUndoLabel}` : ''}</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#6B7280] shrink-0">Ctrl+Z</span>
                </button>
                <button
                  type="button"
                  disabled={!canRedo || !onRedo}
                  onClick={() => {
                    onRedo?.();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] disabled:opacity-45 disabled:hover:bg-transparent flex items-center justify-between gap-2 text-[#1F2328]"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Redo2 className="w-3.5 h-3.5 text-[#5F6672] shrink-0" />
                    <span className="truncate">Redo{lastRedoLabel ? `: ${lastRedoLabel}` : ''}</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#6B7280] shrink-0">Ctrl+Y</span>
                </button>
                <div className="my-1 border-t border-[#ECE7DC]" />
                <button
                  type="button"
                  onClick={() => {
                    onResetWorkspace();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2 text-[#B91C1C]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Default Flow Graph</span>
                </button>
              </div>
            )}
          </div>

          {/* Board Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'board' ? null : 'board')}
              className={`px-2 py-1 rounded hover:bg-black/10 transition-colors whitespace-nowrap ${
                openMenu === 'board' ? 'bg-black/10' : ''
              }`}
            >
              Board
            </button>
            {openMenu === 'board' && (
              <div className="absolute left-0 top-full mt-1 w-60 bg-white border border-[#DCD6C8] rounded-lg shadow-lg py-1.5 px-3 text-[11.5px] z-50 space-y-1.5">
                <div className="font-semibold text-[#1F2328]">WeAct Studio STM32H743VIT6</div>
                <div className="text-[#5F6672] font-mono text-[10.5px]">
                  MCU: ARM Cortex-M7 @ 480 MHz
                  <br />
                  Flash: 2048 KB · SRAM: 1024 KB
                  <br />
                  DVP Camera: 24-pin DCMI
                  <br />
                  Display: 0.96&quot; ST7735 SPI4 (160×80)
                </div>
                <div className="pt-1 border-t border-[#ECE7DC] space-y-1">
                  <button
                    type="button"
                    disabled={!isHardwareConnected || isDeploying || hasCodeErrors}
                    onClick={() => {
                      onDeployMainPy(false);
                      setOpenMenu(null);
                    }}
                    className="w-full py-1 px-2 rounded bg-[#FEF6D0] hover:bg-[#FDEBA0] disabled:opacity-45 text-left font-semibold text-[#1F2328]"
                  >
                    Deploy main.py &amp; Run Live
                  </button>
                  <button
                    type="button"
                    disabled={!isHardwareConnected || isDeploying || hasCodeErrors}
                    onClick={() => {
                      onDeployMainPy(true);
                      setOpenMenu(null);
                    }}
                    className="w-full py-1 px-2 rounded bg-[#FBF9F1] hover:bg-[#FEF6CE] disabled:opacity-45 text-left font-medium text-[#1F2328]"
                  >
                    Deploy main.py &amp; Reboot Standalone
                  </button>
                  <button
                    type="button"
                    disabled={!isHardwareConnected}
                    onClick={() => {
                      onSysResetBoard();
                      setOpenMenu(null);
                    }}
                    className="w-full py-1 px-2 rounded bg-[#FBF9F1] hover:bg-[#FEF6CE] disabled:opacity-45 text-left font-medium text-[#1F2328]"
                  >
                    Soft Reset STM32H743 (USBDBG)
                  </button>
                  <div className="my-1 border-t border-[#ECE7DC]" />
                  <button
                    type="button"
                    onClick={() => {
                      onOpenFirmwareFlash();
                      setOpenMenu(null);
                    }}
                    className="w-full py-1 px-2 rounded bg-[#FEF6D0] hover:bg-[#FDEBA0] text-left font-semibold text-[#1F2328] flex items-center gap-1.5"
                  >
                    <HardDriveDownload className="w-3.5 h-3.5 text-[#C99616] shrink-0" />
                    <span>Flash OpenMV v4.4.1 (USB DFU)</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Tools Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'tools' ? null : 'tools')}
              className={`px-2 py-1 rounded hover:bg-black/10 transition-colors whitespace-nowrap ${
                openMenu === 'tools' ? 'bg-black/10' : ''
              }`}
            >
              Tools
            </button>
            {openMenu === 'tools' && (
              <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-[#DCD6C8] rounded-lg shadow-lg py-1 text-[12px] z-50">
                <button
                  type="button"
                  onClick={() => {
                    onConnectOpenMV();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Usb className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>OpenMV USB VCP Debugger</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onConnectRepl();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#374151]" />
                  <span>MicroPython Raw REPL Serial</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onConnectUvc();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FBF9F1] flex items-center gap-2"
                >
                  <Video className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>USB UVC Video Capture</span>
                </button>
                <div className="my-1 border-t border-[#ECE7DC]" />
                <button
                  type="button"
                  onClick={() => {
                    onOpenFirmwareFlash();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-semibold text-[#1F2328]"
                >
                  <HardDriveDownload className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>Flash OpenMV v4.4.1 (DFU)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeViewMode('train');
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-semibold text-[#1F2328]"
                >
                  <BrainCircuit className="w-3.5 h-3.5 text-[#7C3AED]" />
                  <span>Train TFLite Model (STM32H7)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleAiPanel();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#FEF6D0] flex items-center gap-2 font-semibold text-[#1F2328]"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>{showAiPanel ? 'Hide AI Pipeline Assistant' : 'Open AI Pipeline Assistant'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Help Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'help' ? null : 'help')}
              className={`px-2 py-1 rounded hover:bg-black/10 transition-colors whitespace-nowrap ${
                openMenu === 'help' ? 'bg-black/10' : ''
              }`}
            >
              Help
            </button>
            {openMenu === 'help' && (
              <div className="absolute left-0 top-full mt-1 w-72 bg-white border border-[#DCD6C8] rounded-lg shadow-lg p-3 text-[11.5px] z-50 space-y-1.5 text-[#374151]">
                <div className="font-semibold text-[#1F2328]">OpenMV USB Connection Guide</div>
                <p className="leading-relaxed">
                  1. Flash OpenMV v4.4.1 firmware for WeAct STM32H743 onto your board and connect via USB Type-C.
                </p>
                <p className="leading-relaxed">
                  2. Click <strong>Connect</strong> → <strong>OpenMV USB VCP</strong> (Chrome/Edge Web Serial) to receive real camera video frames, execute compiled scripts, and read stdout.
                </p>
                <p className="leading-relaxed">
                  3. Or choose <strong>USB UVC Video</strong> for standard UVC USB camera capture.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onOpenFirmwareFlash();
                    setOpenMenu(null);
                  }}
                  className="w-full mt-1 py-1.5 px-2.5 rounded-md bg-[#FEF6D0] hover:bg-[#FDEBA0] text-[#1F2328] font-semibold flex items-center justify-center gap-1.5"
                >
                  <HardDriveDownload className="w-3.5 h-3.5 text-[#C99616]" />
                  <span>Open Firmware Flasher (v4.4.1)</span>
                </button>
              </div>
            )}
          </div>
        </nav>

        {/* Center: Exact Segmented Pill Switcher (Node | Split | Code) */}
        <div className="flex items-center p-[3px] rounded-full bg-[#FEF6D0] border border-[#E2C24D]">
          <button
            type="button"
            onClick={() => onChangeViewMode('graph')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              viewMode === 'graph'
                ? 'bg-[#2B2B2E] text-white shadow-xs'
                : 'text-[#2B281E] hover:bg-[#F5E7AE]'
            }`}
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Node</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeViewMode('split')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              viewMode === 'split'
                ? 'bg-[#2B2B2E] text-white shadow-xs'
                : 'text-[#2B281E] hover:bg-[#F5E7AE]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeViewMode('code')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              viewMode === 'code'
                ? 'bg-[#2B2B2E] text-white shadow-xs'
                : 'text-[#2B281E] hover:bg-[#F5E7AE]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Code</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeViewMode('train')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              viewMode === 'train'
                ? 'bg-[#2B2B2E] text-white shadow-xs'
                : 'text-[#2B281E] hover:bg-[#F5E7AE]'
            }`}
          >
            <BrainCircuit className="w-3.5 h-3.5" />
            <span>Train ML</span>
          </button>
        </div>

        {/* Right: Undo/Redo, Active Project, Presets, Save, Deploy, Run/Stop, Framebuffer Checkbox, Connect */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-lg bg-[#FFF9DB] border border-[#D4B648] overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => onUndo?.()}
              disabled={!canUndo || !onUndo}
              title={
                canUndo
                  ? `Undo (${undoCount}) — ${lastUndoLabel ?? 'Last change'} (Ctrl+Z)`
                  : 'Undo (Ctrl+Z)'
              }
              aria-label="Undo"
              className="h-[30px] w-[30px] inline-flex items-center justify-center text-[#2B2614] hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <span className="w-px h-4 bg-[#D4B648]/70" />
            <button
              type="button"
              onClick={() => onRedo?.()}
              disabled={!canRedo || !onRedo}
              title={
                canRedo
                  ? `Redo (${redoCount}) — ${lastRedoLabel ?? 'Next change'} (Ctrl+Y / Ctrl+Shift+Z)`
                  : 'Redo (Ctrl+Y / Ctrl+Shift+Z)'
              }
              aria-label="Redo"
              className="h-[30px] w-[30px] inline-flex items-center justify-center text-[#2B2614] hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenProjects}
            title={`Open Project List (SQLite DB) · Active: ${activeProjectName} (${scriptName})`}
            className="h-[32px] px-2.5 max-w-[180px] rounded-lg bg-[#FFF9DB] hover:bg-white border border-[#D4B648] text-[#1F2328] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#9A6F00] shrink-0" />
            <span className="truncate">{activeProjectName}</span>
            <span className="px-1 py-0.2 rounded bg-[#F3CC38]/60 text-[10px] font-bold text-[#3F3717] shrink-0">
              {projectCount}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleAiPanel}
            title="Toggle AI Pipeline & Hardware Assistant (OpenMV Knowledge Graph + Serial/Flash)"
            className={`h-[32px] px-3 rounded-lg border text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              showAiPanel
                ? 'bg-[#2B2B2E] border-[#1F1F22] text-[#F3CC38] shadow-xs'
                : 'bg-[#FFF9DB] hover:bg-white border-[#D4B648] text-[#1F2328]'
            }`}
          >
            <Sparkles className={`w-3.5 h-3.5 ${showAiPanel ? 'text-[#F3CC38]' : 'text-[#9A6F00]'}`} />
            <span>AI</span>
          </button>

          {!showRightPanel && (
            <button
              type="button"
              onClick={onShowRightPanel}
              title="Show USB Debug Video Stream Panel"
              className="h-[32px] px-2.5 rounded-lg bg-[#FFF9DB] hover:bg-white border border-[#D4B648] text-[#1F2328] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <PanelRightOpen className="w-3.5 h-3.5 text-[#9A6F00]" />
              <span>Video</span>
            </button>
          )}

          <div className="relative inline-flex items-center">
            <button
              type="button"
              onClick={() => onDeployMainPy(false)}
              disabled={!isHardwareConnected || isDeploying || hasCodeErrors}
              title={
                hasCodeErrors
                  ? 'Deploy diblokir: custom code tidak disupport (Resync 1:1 di Code Editor)'
                  : isHardwareConnected
                    ? 'Write & verify main.py on STM32H743 flash (CRC32 + os.sync) and start live execution'
                    : 'Connect STM32H743 via OpenMV USB VCP or MicroPython REPL to deploy'
              }
              className="h-[32px] pl-3 pr-2 rounded-l-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Rocket className="w-3.5 h-3.5 text-[#F3CC38]" />
              <span>{isDeploying ? 'Flashing...' : 'Deploy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'deploy' ? null : 'deploy')}
              disabled={!isHardwareConnected || isDeploying || hasCodeErrors}
                  title={
                    hasCodeErrors
                      ? 'Deploy diblokir: custom code tidak disupport (Resync 1:1 di Code Editor)'
                      : isHardwareConnected
                        ? 'Deploy options (Live Run, Software Reset, or Deploy to RAM)'
                        : 'Connect STM32H743 via OpenMV USB VCP or MicroPython REPL to deploy'
                  }
                  className="h-[32px] px-1.5 rounded-r-lg bg-[#2B2B2E] hover:bg-[#1A1A1D] disabled:opacity-45 disabled:cursor-not-allowed text-[#F3CC38] border-l border-white/15 inline-flex items-center justify-center transition-colors"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                {openMenu === 'deploy' && isHardwareConnected && !hasCodeErrors && (
                  <div className="absolute right-0 top-full mt-1.5 w-64 bg-white border border-[#DCD6C8] rounded-xl shadow-xl py-1.5 text-[11.5px] z-50">
                    <button
                      type="button"
                      onClick={() => {
                        onDeployMainPy(false);
                        setOpenMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#FEF6D0] text-[#1F2328]"
                    >
                      <div className="font-semibold">Deploy main.py &amp; Run Live</div>
                      <div className="text-[10px] text-[#6B7280]">
                        Write + CRC32 verify + os.sync() + keep USB stream active
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeployMainPy(true);
                        setOpenMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#FEF6D0] text-[#1F2328] border-t border-[#ECE7DC]"
                    >
                      <div className="font-semibold">Deploy main.py &amp; Software Reset</div>
                      <div className="text-[10px] text-[#6B7280]">
                        Write + verify + USBDBG_SYS_RESET (boots standalone)
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onRunScript();
                        setOpenMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#FEF6D0] text-[#1F2328] border-t border-[#ECE7DC]"
                    >
                      <div className="font-semibold inline-flex items-center gap-1.5">
                        <Play className="w-3 h-3 text-[#9A6F00] stroke-[2]" />
                        <span>Deploy to RAM</span>
                      </div>
                      <div className="text-[10px] text-[#6B7280]">
                        Run temporarily in RAM (does not overwrite main.py)
                      </div>
                    </button>
                  </div>
                )}
              </div>

              {isScriptRunning && isHardwareConnected && (
                <button
                  type="button"
                  onClick={onStopScript}
                  className="h-[32px] px-2.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}

          {/* Connect Hardware Button + Dropdown matching exact 2-line mockup lockup */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'connect' ? null : 'connect')}
              className="pl-1.5 pr-2 py-1 rounded-lg hover:bg-black/10 transition-colors flex items-center gap-2 text-left"
            >
              <Plug
                className={`w-4 h-4 shrink-0 ${
                  isConnected ? 'text-[#15803D]' : 'text-[#2B2614]'
                }`}
              />
              <div className="leading-tight">
                <div className="text-[12.5px] font-semibold text-[#1F2328] whitespace-nowrap">
                  {isConnected ? 'Connected' : 'Connect'}
                </div>
                <div className="text-[10.5px] text-[#3F3717] whitespace-nowrap">
                  {isConnected ? deviceInfo.portLabel : 'USB — STM32H7'}
                </div>
              </div>
            </button>

            {openMenu === 'connect' && (
              <div className="absolute right-0 top-full mt-1.5 w-64 bg-white border border-[#DCD6C8] rounded-xl shadow-xl py-1.5 text-[12px] z-50">
                <div className="px-3 py-1 text-[10px] font-semibold text-[#6B7280] tracking-wider uppercase">
                  Hardware USB Interface
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onConnectOpenMV();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#FBF9F1] flex items-start gap-2.5"
                >
                  <Usb className="w-4 h-4 text-[#C99616] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#1F2328]">OpenMV USB VCP (Web Serial)</div>
                    <div className="text-[10.5px] text-[#6B7280]">
                      Live framebuffer video, script execution &amp; stdout
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onConnectRepl();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#FBF9F1] flex items-start gap-2.5"
                >
                  <Terminal className="w-4 h-4 text-[#374151] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#1F2328]">MicroPython REPL Serial</div>
                    <div className="text-[10.5px] text-[#6B7280]">
                      Standard UART/VCP serial console &amp; paste-mode run
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onConnectUvc();
                    setOpenMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[#FBF9F1] flex items-start gap-2.5"
                >
                  <Video className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#1F2328]">USB UVC Video Stream</div>
                    <div className="text-[10.5px] text-[#6B7280]">
                      Capture live video from USB UVC camera device
                    </div>
                  </div>
                </button>
                <div className="mt-1 pt-1 border-t border-[#ECE7DC]">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenFirmwareFlash();
                      setOpenMenu(null);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[#FEF6D0] flex items-start gap-2.5"
                  >
                    <HardDriveDownload className="w-4 h-4 text-[#C99616] shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-[#1F2328]">Flash OpenMV v4.4.1 (USB DFU)</div>
                      <div className="text-[10.5px] text-[#6B7280]">
                        WeAct STM32H743 Internal Flash (openmv.bin @ 0x08000000)
                      </div>
                    </div>
                  </button>
                </div>
                {isConnected && (
                  <div className="mt-1 pt-1 border-t border-[#ECE7DC]">
                    <button
                      type="button"
                      onClick={() => {
                        onDisconnect();
                        setOpenMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#FEF2F2] text-[#B91C1C] font-medium flex items-center gap-2"
                    >
                      <Unplug className="w-3.5 h-3.5" />
                      <span>Disconnect Active Device</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
