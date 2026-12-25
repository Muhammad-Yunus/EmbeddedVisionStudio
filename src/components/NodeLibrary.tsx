import React, { useMemo, useState } from 'react';
import {
  Camera,
  Video,
  Scan,
  Image as ImageIcon,
  Cpu,
  Box,
  Tags,
  UserCheck,
  ScanFace,
  PersonStanding,
  Layers,
  User,
  Crosshair,
  GitCommitHorizontal,
  Pentagon,
  Move,
  Sparkles,
  Focus,
  Activity,
  Sliders,
  Contrast,
  Grid,
  Waves,
  Sun,
  RotateCw,
  Crop,
  Minus,
  Circle,
  Square,
  TrendingUp,
  QrCode,
  Monitor,
  Type,
  HardDrive,
  Film,
  Usb,
  Cable,
  Radio,
  Share2,
  Network,
  Lightbulb,
  CircleDot,
  Volume2,
  Gauge,
  ToggleLeft,
  SlidersHorizontal,
  GitBranch,
  Clock,
  Scale,
  Timer,
  ChevronDown,
  ChevronRight,
  Search,
} from 'lucide-react';
import { NODE_LIBRARY_CATALOG, NodeTemplate } from '../data/nodeCatalog';
import { NodeCategory } from '../types/studio';

interface NodeLibraryProps {
  onAddNode: (template: NodeTemplate, x?: number, y?: number) => void;
}

const CATEGORY_ORDER: NodeCategory[] = [
  'SOURCES',
  'AI & DEEP LEARNING',
  'TRACKING & ANALYTICS',
  'IMAGE PROCESSING',
  'DISPLAY & OSD',
  'PERIPHERALS & COMM',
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
    case 'image_file_loader':
      return <ImageIcon className={cls} />;
    case 'tflite_inference':
      return <Cpu className={cls} />;
    case 'object_detection':
      return <Box className={cls} />;
    case 'classification':
      return <Tags className={cls} />;
    case 'face_detection':
      return <ScanFace className={cls} />;
    case 'face_recognition':
      return <UserCheck className={cls} />;
    case 'pose_estimation':
      return <PersonStanding className={cls} />;
    case 'semantic_segmentation':
      return <Layers className={cls} />;
    case 'person_detector':
      return <User className={cls} />;
    case 'object_tracker':
      return <Crosshair className={cls} />;
    case 'counting_line':
      return <GitCommitHorizontal className={cls} />;
    case 'polygon_zone':
      return <Pentagon className={cls} />;
    case 'blob_detector':
      return <Focus className={cls} />;
    case 'optical_flow':
      return <Move className={cls} />;
    case 'keypoint_tracker':
      return <Sparkles className={cls} />;
    case 'template_matching':
      return <Scan className={cls} />;
    case 'motion_diff':
      return <Activity className={cls} />;
    case 'image_preprocessor':
      return <Sliders className={cls} />;
    case 'binary_threshold':
      return <Contrast className={cls} />;
    case 'morphology_filter':
      return <Grid className={cls} />;
    case 'canny_edges':
      return <Waves className={cls} />;
    case 'spatial_filter':
      return <SlidersHorizontal className={cls} />;
    case 'color_gamma_corr':
      return <Sun className={cls} />;
    case 'rotation_warp':
      return <RotateCw className={cls} />;
    case 'crop_resize':
      return <Crop className={cls} />;
    case 'find_lines':
      return <Minus className={cls} />;
    case 'find_circles':
      return <Circle className={cls} />;
    case 'find_rects':
      return <Square className={cls} />;
    case 'line_regression':
      return <TrendingUp className={cls} />;
    case 'apriltag_detector':
    case 'code_scanner':
      return <QrCode className={cls} />;
    case 'lcd_display':
      return <Monitor className={cls} />;
    case 'osd_annotator':
    case 'custom_drawing':
      return <Type className={cls} />;
    case 'sd_card_storage':
    case 'sd_card_mount':
      return <HardDrive className={cls} />;
    case 'mjpeg_recorder':
      return <Film className={cls} />;
    case 'usb_vcp_debug':
      return <Usb className={cls} />;
    case 'uart_serial':
      return <Cable className={cls} />;
    case 'i2c_sensor':
      return <Radio className={cls} />;
    case 'spi_device':
      return <Share2 className={cls} />;
    case 'can_bus':
      return <Network className={cls} />;
    case 'onboard_led':
      return <Lightbulb className={cls} />;
    case 'push_button':
      return <CircleDot className={cls} />;
    case 'pwm_buzzer':
      return <Volume2 className={cls} />;
    case 'servo_controller':
      return <Gauge className={cls} />;
    case 'gpio_pin':
      return <ToggleLeft className={cls} />;
    case 'adc_input':
    case 'dac_output':
      return <Activity className={cls} />;
    case 'pid_controller':
      return <Gauge className={cls} />;
    case 'timer_trigger':
      return <Clock className={cls} />;
    case 'threshold_comparator':
      return <Scale className={cls} />;
    case 'signal_latch':
      return <Timer className={cls} />;
    case 'decision_logic':
    default:
      return <GitBranch className={cls} />;
  }
}

export const NodeLibrary: React.FC<NodeLibraryProps> = ({ onAddNode }) => {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const visibleCatalogCount = useMemo(
    () => NODE_LIBRARY_CATALOG.filter((item) => !item.hiddenInLibrary).length,
    []
  );

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<NodeCategory, NodeTemplate[]>();
    for (const cat of CATEGORY_ORDER) {
      map.set(cat, []);
    }
    for (const item of NODE_LIBRARY_CATALOG) {
      if (item.hiddenInLibrary) continue;
      if (
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q) ||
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
          NODE LIBRARY ({visibleCatalogCount})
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
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-1.5">
        {CATEGORY_ORDER.map((category) => {
          const items = grouped.get(category) ?? [];
          if (items.length === 0 && query.trim() !== '') return null;
          const isCollapsed = collapsed[category] && query.trim() === '';

          return (
            <div key={category}>
              <button
                type="button"
                onClick={() => toggleCategory(category)}
                className="w-full flex items-center justify-between gap-1 px-1 py-1 text-[9.5px] font-semibold text-[#6B7280] tracking-[0.035em] hover:text-[#1F2328] transition-colors"
              >
                <span className="flex items-center gap-1 min-w-0">
                  {isCollapsed ? (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  )}
                  <span className="truncate">{category}</span>
                </span>
                <span className="text-[8.5px] font-mono text-[#9CA3AF] shrink-0">
                  {items.length}
                </span>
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
                      title={`${item.label} — ${item.subtitle}`}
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
