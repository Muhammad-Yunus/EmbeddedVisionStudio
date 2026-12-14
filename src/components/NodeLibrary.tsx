import React, { useMemo, useState } from 'react';
import {
  Camera,
  Video,
  Scan,
  Cpu,
  Box,
  Tags,
  Sliders,
  Monitor,
  Crop,
  HardDrive,
  Usb,
  Radio,
  Lightbulb,
  CircleDot,
  Volume2,
  GitBranch,
  ChevronDown,
  ChevronRight,
  Search,
  Activity,
  Clock,
  Share2,
} from 'lucide-react';
import { NODE_LIBRARY_CATALOG, NodeTemplate } from '../data/nodeCatalog';
import { NodeCategory } from '../types/studio';

interface NodeLibraryProps {
  onAddNode: (template: NodeTemplate, x?: number, y?: number) => void;
}

const CATEGORY_ORDER: NodeCategory[] = [
  'SOURCES',
  'TENSORFLOW / AI',
  'IMAGE & DISPLAY',
  'PERIPHERALS',
  'GPIO & HARDWARE',
  'LOGIC & CONTROL',
];

function getNodeIcon(type: string) {
  const cls = 'w-3.5 h-3.5 text-[#4B5563] shrink-0';
  switch (type) {
    case 'camera_input':
      return <Camera className={cls} />;
    case 'video_reader':
      return <Video className={cls} />;
    case 'frame_grabber':
      return <Scan className={cls} />;
    case 'tflite_inference':
      return <Cpu className={cls} />;
    case 'object_detection':
      return <Box className={cls} />;
    case 'classification':
      return <Tags className={cls} />;
    case 'blob_detector':
      return <Scan className={cls} />;
    case 'image_preprocessor':
      return <Sliders className={cls} />;
    case 'lcd_display':
      return <Monitor className={cls} />;
    case 'crop_resize':
      return <Crop className={cls} />;
    case 'sd_card_storage':
    case 'sd_card_mount':
      return <HardDrive className={cls} />;
    case 'usb_vcp_debug':
      return <Usb className={cls} />;
    case 'i2c_sensor':
      return <Radio className={cls} />;
    case 'spi_device':
      return <Share2 className={cls} />;
    case 'onboard_led':
      return <Lightbulb className={cls} />;
    case 'push_button':
      return <CircleDot className={cls} />;
    case 'pwm_buzzer':
      return <Volume2 className={cls} />;
    case 'adc_input':
      return <Activity className={cls} />;
    case 'timer_trigger':
      return <Clock className={cls} />;
    case 'decision_logic':
    default:
      return <GitBranch className={cls} />;
  }
}

export const NodeLibrary: React.FC<NodeLibraryProps> = ({ onAddNode }) => {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<NodeCategory, NodeTemplate[]>();
    for (const cat of CATEGORY_ORDER) {
      map.set(cat, []);
    }
    for (const item of NODE_LIBRARY_CATALOG) {
      if (
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      ) {
        map.get(item.category)?.push(item);
      }
    }
    return map;
  }, [query]);

  const toggleCategory = (cat: string) => {
    setCollapsed((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  return (
    <div className="w-[196px] shrink-0 h-full bg-[#FAFAF8] border-r border-[#E5E1D8] flex flex-col select-none">
      {/* Header */}
      <div className="px-3 pt-2.5 pb-2">
        <div className="text-[10.5px] font-semibold text-[#374151] tracking-[0.03em] mb-2">
          NODE LIBRARY ({NODE_LIBRARY_CATALOG.length})
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes..."
            className="w-full pl-7 pr-2.5 py-1.5 text-[11.5px] bg-white border border-[#DCD7CC] rounded-md text-[#1F2328] placeholder-[#9CA3AF] focus:outline-none focus:border-[#C99513]"
          />
        </div>
      </div>

      {/* Category Tree */}
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-2">
        {CATEGORY_ORDER.map((category) => {
          const items = grouped.get(category) ?? [];
          if (items.length === 0 && query.trim() !== '') return null;
          const isCollapsed = collapsed[category];

          return (
            <div key={category}>
              <button
                type="button"
                onClick={() => toggleCategory(category)}
                className="w-full flex items-center gap-1 px-1 py-1 text-[9.5px] font-semibold text-[#6B7280] tracking-[0.04em] hover:text-[#1F2328] transition-colors"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
                <span>{category}</span>
              </button>

              {!isCollapsed && (
                <div className="mt-0.5 space-y-0.5 pl-1">
                  {items.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/openmv-node-type', item.type);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => onAddNode(item)}
                      title={`Click or drag to add ${item.label}`}
                      className="w-full flex items-center gap-2 px-1.5 py-1 rounded text-left text-[11px] text-[#2D333B] hover:bg-[#EFECE4] active:bg-[#E7E1D3] transition-colors cursor-grab active:cursor-grabbing"
                    >
                      {getNodeIcon(item.type)}
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
