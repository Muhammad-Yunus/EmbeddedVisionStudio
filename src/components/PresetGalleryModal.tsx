import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  Layers,
  CheckCircle2,
  ArrowRight,
  Cpu,
  Workflow,
} from 'lucide-react';
import {
  getPresetCoverageStats,
  PresetCategory,
  PROJECT_PRESETS,
  ProjectPreset,
} from '../data/projectPresets';
import { NODE_LIBRARY_CATALOG } from '../data/nodeCatalog';

interface PresetGalleryModalProps {
  isOpen: boolean;
  activePresetId: string | null;
  onSelectPreset: (preset: ProjectPreset) => void;
  onClose: () => void;
}

const CATEGORIES: Array<'ALL' | PresetCategory> = [
  'ALL',
  'AI & Vision',
  'Tracking & Analytics',
  'Robotics & Control',
  'Industrial Inspection',
  'Security & Logging',
  'Hardware & Peripherals',
];

const CATEGORY_STYLE: Record<PresetCategory, string> = {
  'AI & Vision': 'bg-[#F3E8FF] text-[#5B21B6] border-[#DDD6FE]',
  'Tracking & Analytics': 'bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]',
  'Robotics & Control': 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
  'Industrial Inspection': 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]',
  'Security & Logging': 'bg-[#FFE4E6] text-[#9F1239] border-[#FECDD3]',
  'Hardware & Peripherals': 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
};

export const PresetGalleryModal: React.FC<PresetGalleryModalProps> = ({
  isOpen,
  activePresetId,
  onSelectPreset,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | PresetCategory>('ALL');

  const coverage = useMemo(() => getPresetCoverageStats(), []);
  const blockTitleMap = useMemo(
    () => new Map(NODE_LIBRARY_CATALOG.map((b) => [b.type, b.title])),
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PROJECT_PRESETS.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!q) return true;
      const inMeta =
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.hardwareNotes.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      if (inMeta) return true;
      return p.nodes.some(
        (n) =>
          n.nodeType.toLowerCase().includes(q) ||
          (blockTitleMap.get(n.nodeType)?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [search, selectedCategory, blockTitleMap]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[1080px] max-h-[88vh] bg-[#FBF9F1] border border-[#D8D0BE] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 bg-[#F3CC38] border-b border-[#DFB520] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#2B2B2E] flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4 text-[#F3CC38]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[15px] font-bold text-[#1D1B14]">
                  OpenMV v4.4.1 Preset Projects ({PROJECT_PRESETS.length})
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-[#2B2B2E] text-[#F3CC38] text-[10.5px] font-mono font-semibold inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>
                    {coverage.coveredBlocks}/{coverage.totalCatalogBlocks} Blocks Covered
                  </span>
                </span>
              </div>
              <p className="text-[11.5px] text-[#3B3522]">
                Pilih arsitektur pipeline siap pakai untuk WeAct STM32H743VIT6 — langsung terkompilasi 1:1 ke MicroPython.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/10 text-[#1D1B14] transition-colors shrink-0"
            title="Close Presets (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Search Bar */}
        <div className="px-5 py-3 bg-[#F6F1DF] border-b border-[#E6E0D2] space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-[#7A7465] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari preset berdasarkan skenario atau nama block (misal: fomo, pose, apriltag, polygon_zone, dac, can, mjpeg, face_recognition)..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-white border border-[#DCD4C0] focus:border-[#C99616] focus:outline-none text-[12.5px] text-[#1F2328] placeholder:text-[#8A8475]"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {CATEGORIES.map((cat) => {
              const count =
                cat === 'ALL'
                  ? PROJECT_PRESETS.length
                  : PROJECT_PRESETS.filter((p) => p.category === cat).length;
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    active
                      ? 'bg-[#2B2B2E] border-[#1F1F22] text-white'
                      : 'bg-white border-[#DDD6C5] text-[#374151] hover:bg-[#FEF6D0]'
                  }`}
                >
                  {cat === 'ALL' ? `Semua (${count})` : `${cat} (${count})`}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable 2-Column Preset Grid */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {filteredPresets.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#6B7280]">
              Tidak ada preset yang cocok dengan pencarian &ldquo;{search}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredPresets.map((preset) => {
                const isActive = activePresetId === preset.id;
                const uniqueTypes = Array.from(new Set(preset.nodes.map((n) => n.nodeType)));

                return (
                  <div
                    key={preset.id}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-all bg-white ${
                      isActive
                        ? 'border-[#C99616] ring-2 ring-[#F3CC38]/50 shadow-sm'
                        : 'border-[#E6E0D2] hover:border-[#D4B648] hover:shadow-xs'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-1.5 py-0.5 rounded bg-[#2B2B2E] text-[#F3CC38] font-mono text-[10px] font-bold">
                            #{String(preset.number).padStart(2, '0')}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${CATEGORY_STYLE[preset.category]}`}
                          >
                            {preset.category}
                          </span>
                        </div>
                        <span className="text-[10.5px] font-mono text-[#6B7280] inline-flex items-center gap-1 shrink-0">
                          <Workflow className="w-3 h-3" />
                          {preset.nodes.length}N · {preset.edges.length}E
                        </span>
                      </div>

                      <div>
                        <h3 className="text-[13.5px] font-bold text-[#1F2328] leading-snug">
                          {preset.name}
                        </h3>
                        <p className="text-[11.5px] text-[#4B5563] mt-1 leading-relaxed">
                          {preset.description}
                        </p>
                      </div>

                      {/* Exact Block Chips Used */}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {uniqueTypes.map((type) => (
                          <span
                            key={type}
                            className="px-1.5 py-0.5 rounded bg-[#FBF9F1] border border-[#E5DEC9] text-[10px] font-mono text-[#37332A]"
                          >
                            {blockTitleMap.get(type) ?? type}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[#F0EAE0] flex items-center justify-between gap-2">
                      <div className="text-[10px] font-mono text-[#6B6656] flex items-center gap-1.5 min-w-0">
                        <Cpu className="w-3 h-3 text-[#C99616] shrink-0" />
                        <span className="truncate">{preset.hardwareNotes}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectPreset(preset);
                          onClose();
                        }}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          isActive
                            ? 'bg-[#FEF6D0] border border-[#D4B648] text-[#5C4400] hover:bg-[#FDEBA0]'
                            : 'bg-[#2B2B2E] hover:bg-[#19191B] text-white'
                        }`}
                      >
                        <span>{isActive ? 'Reload Preset' : 'Load Preset'}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-[#F3CC38]" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
