import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Grid,
  Layers,
  Minus,
  MousePointer2,
  Paintbrush,
  Pencil,
  Plus,
  Scan,
  Sparkles,
  Square,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  COLOR_RULE_FIELDS,
  COLOR_RULE_NUM_OPERATORS,
  COLOR_RULE_TEXT_OPERATORS,
  ColorRule,
  ColorRuleEvalContext,
  ColorRuleField,
  ColorRuleOperator,
  ColorRuleTarget,
  createColorRuleId,
  createDrawingLayerId,
  DrawingFontStyle,
  DrawingFontWeight,
  DrawingLayer,
  DrawingLayerType,
  DrawingSkeletonPreset,
  evaluateColorRulePreview,
  evaluateTemplatePreview,
  isColorRuleTextField,
  parseCustomDrawingLayers,
  renderCustomDrawingLayers,
  resolveDrawingHex,
  ruleMatchesTarget,
  serializeCustomDrawingLayers,
} from '../drawing/customDrawingTypes';

type EditorTool = 'select' | 'text' | 'rect' | 'circle' | 'line' | 'freehand';

interface CustomDrawingEditorModalProps {
  isOpen: boolean;
  nodeTitle: string;
  canvasWidth: number;
  canvasHeight: number;
  bgColor: string;
  bgTransparent: boolean;
  layersJson: string;
  liveFrameCanvas: HTMLCanvasElement | null;
  onClose: () => void;
  onSave: (updates: {
    canvasWidth: number;
    canvasHeight: number;
    bgColor: string;
    bgTransparent: boolean;
    layersJson: string;
  }) => void;
}

const PRESET_SIZES = [
  { label: '160×80 (ST7735)', w: 160, h: 80 },
  { label: '160×120 (QQVGA)', w: 160, h: 120 },
  { label: '240×240 (ST7789)', w: 240, h: 240 },
  { label: '320×240 (QVGA)', w: 320, h: 240 },
];

const QUICK_COLORS = [
  '#000000',
  '#FFFFFF',
  '#FACC15',
  '#00FF88',
  '#00FFFF',
  '#38BDF8',
  '#FF3B30',
  '#FF9500',
];

const VARIABLE_CHIPS = [
  { label: 'label', insert: '{{label}}' },
  { label: 'LABEL', insert: '{{label.upper()}}' },
  { label: 'value %', insert: '{{value * 100:.0f}}%' },
  { label: 'score', insert: '{{score:.2f}}' },
  { label: 'count', insert: '{{count}}' },
  { label: 'fps', insert: 'FPS:{{fps:.1f}}' },
];

function hitTestLayer(layer: DrawingLayer, x: number, y: number): boolean {
  if (!layer.visible) return false;
  if (layer.type === 'rect') {
    return x >= layer.x - 4 && x <= layer.x + layer.w + 4 && y >= layer.y - 4 && y <= layer.y + layer.h + 4;
  }
  if (layer.type === 'circle') {
    const dx = x - layer.cx;
    const dy = y - layer.cy;
    return Math.hypot(dx, dy) <= layer.r + 6;
  }
  if (layer.type === 'line') {
    const len = Math.hypot(layer.x2 - layer.x1, layer.y2 - layer.y1);
    if (len < 1) return Math.hypot(x - layer.x1, y - layer.y1) < 8;
    const t = Math.max(0, Math.min(1, ((x - layer.x1) * (layer.x2 - layer.x1) + (y - layer.y1) * (layer.y2 - layer.y1)) / (len * len)));
    const px = layer.x1 + t * (layer.x2 - layer.x1);
    const py = layer.y1 + t * (layer.y2 - layer.y1);
    return Math.hypot(x - px, y - py) < 8;
  }
  if (layer.type === 'text') {
    const estW = Math.max(24, evaluateTemplatePreview(layer.text).length * 6 * layer.fontSize + layer.padding * 2);
    const estH = 11 * layer.fontSize + layer.padding;
    return x >= layer.x - 4 && x <= layer.x + estW + 4 && y >= layer.y - 4 && y <= layer.y + estH + 4;
  }
  if (layer.type === 'freehand' && layer.points.length > 0) {
    return layer.points.some(([px, py]) => Math.hypot(x - px, y - py) < 8);
  }
  return false;
}

function ColorPickerRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#374151]">{label}</span>
        <div className="flex items-center gap-1.5">
          <input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
            onChange={(e) => onChange(e.target.value)}
            className="w-6 h-5 rounded border border-[#DCD6C8] cursor-pointer bg-white p-0"
          />
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-[70px] px-1.5 py-0.5 text-[10.5px] font-mono rounded border border-[#DCD6C8] bg-white"
          />
        </div>
      </div>
      <div className="flex items-center gap-1 flex-wrap">
        {QUICK_COLORS.map((hex) => (
          <button
            key={hex}
            type="button"
            title={hex}
            onClick={() => onChange(hex)}
            style={{ backgroundColor: hex }}
            className={`w-4 h-4 rounded-sm border transition-transform hover:scale-110 ${
              value.toLowerCase() === hex.toLowerCase()
                ? 'border-[#C99616] ring-1 ring-[#F3CC38]'
                : 'border-[#CBD5E1]'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
const OVERRIDE_LABEL_CHIPS = [
  { label: 'label', insert: '{{label}}' },
  { label: 'LABEL', insert: '{{label.upper()}}' },
  { label: 'pct%', insert: '{{pct:.0f}}%' },
  { label: 'w×h', insert: '{{w}}x{{h}}' },
  { label: 'area', insert: '{{area}}' },
];

function ColorRulesEditor({
  layer,
  evalCtx,
  onChange,
}: {
  layer: DrawingLayer;
  evalCtx: ColorRuleEvalContext;
  onChange: (nextRules: ColorRule[]) => void;
}) {
  const rules = layer.colorRules ?? [];
  const baseHex = resolveDrawingHex(
    layer.color,
    layer.type === 'detections' ? '#00FF88' : '#FFFFFF'
  );
  const RULE_SWATCHES = ['#38BDF8', '#FF3B30', '#00FF88', '#FACC15', '#FF9500', '#FFFFFF'];

  const winningIds = new Set<string>();
  const targetChecks: Array<'box' | 'text' | 'bg' | 'label' | 'primary'> =
    layer.type === 'detections'
      ? ['box', 'text', 'label']
      : layer.type === 'text'
      ? ['text', 'bg', 'label']
      : ['primary'];
  for (const tgt of targetChecks) {
    for (const r of rules) {
      if (!ruleMatchesTarget(r, layer.type, tgt)) continue;
      if (evaluateColorRulePreview(r, evalCtx)) {
        winningIds.add(r.id);
        break;
      }
    }
  }

  const evalSampleCtx = {
    label: evalCtx.label,
    value: evalCtx.value,
    score: evalCtx.score,
    fps: evalCtx.fps,
    count: evalCtx.count,
    boxes: [
      {
        x: evalCtx.x,
        y: evalCtx.y,
        w: evalCtx.w,
        h: evalCtx.h,
        label: evalCtx.label,
        score: evalCtx.score,
      },
    ],
  };

  const addRule = () => {
    const defaultTarget: ColorRuleTarget | undefined =
      layer.type === 'detections' ? 'both' : layer.type === 'text' ? 'text' : undefined;
    const next: ColorRule =
      rules.length === 0
        ? {
            id: createColorRuleId(),
            field: 'label',
            operator: '==',
            value: 'blue',
            color: '#38BDF8',
            ...(defaultTarget ? { target: defaultTarget } : {}),
          }
        : {
            id: createColorRuleId(),
            field: 'pct',
            operator: '>=',
            value: '80',
            color: '#00FF88',
            ...(defaultTarget ? { target: defaultTarget } : {}),
          };
    onChange([...rules, next]);
  };

  const patchRule = (id: string, patch: Partial<ColorRule>) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const moveRule = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= rules.length) return;
    const copy = [...rules];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onChange(copy);
  };

  return (
    <div className="pt-2.5 mt-2 border-t border-[#E7E2D6] space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[#C99616] shrink-0" />
          <span className="text-[11px] font-bold text-[#1F2328] truncate">
            Dynamic Rules
          </span>
          {rules.length > 0 && (
            <span className="px-1.5 py-0.5 text-[9.5px] font-mono rounded bg-[#FEF3C7] text-[#9A6B0A] border border-[#E5CD7B]">
              {rules.length}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={addRule}
          className="px-2 py-1 rounded-md text-[10.5px] font-semibold inline-flex items-center gap-1 border border-[#E5CD7B] bg-[#FEF6D0] text-[#614A0E] hover:brightness-95 shrink-0"
        >
          <Plus className="w-3 h-3" /> Add Rule
        </button>
      </div>

      {rules.length === 0 ? (
        <div className="text-[10.5px] text-[#6B7280] bg-[#FBF9F1] border border-dashed border-[#DCD6C8] rounded-lg px-2.5 py-2 leading-snug">
          Change color or override label by <span className="font-mono">label</span>,{' '}
          <span className="font-mono">pct (%)</span>, or box size (<span className="font-mono">w / h / area</span>).
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] text-[#6B7280]">
            <span>Top rule wins · else fallback</span>
            <span className="inline-flex items-center gap-1 font-mono">
              <span
                className="w-2.5 h-2.5 rounded-sm border border-[#CBD5E1] inline-block"
                style={{ backgroundColor: baseHex }}
              />
              {baseHex}
            </span>
          </div>
          {rules.map((rule, idx) => {
            const isText = isColorRuleTextField(rule.field);
            const ops = isText ? COLOR_RULE_TEXT_OPERATORS : COLOR_RULE_NUM_OPERATORS;
            const fieldMeta = COLOR_RULE_FIELDS.find((f) => f.id === rule.field) ?? COLOR_RULE_FIELDS[0];
            const isWinner = winningIds.has(rule.id);
            const isLabelOverride =
              (layer.type === 'detections' || layer.type === 'text') && rule.target === 'label';
            const invalidNum =
              !isText && (rule.value.trim() === '' || !Number.isFinite(Number(rule.value.replace(',', '.'))));
            const overridePreview = isLabelOverride
              ? evaluateTemplatePreview(rule.labelOverride ?? '', evalSampleCtx)
              : '';

            return (
              <div
                key={rule.id}
                className={`p-2 rounded-lg border space-y-1.5 transition-colors ${
                  isWinner
                    ? 'bg-[#FEFCE8] border-[#D9B636]'
                    : 'bg-white border-[#E7E2D6]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9.5px] font-mono font-semibold text-[#6B7280]">
                      {idx === 0 ? 'IF' : 'ELSE IF'}
                    </span>
                    {isWinner && (
                      <span className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-[#DAF2E5] text-[#14492E] border border-[#99D4B5]">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      title="Move rule up"
                      disabled={idx === 0}
                      onClick={() => moveRule(idx, -1)}
                      className="p-0.5 rounded hover:bg-black/5 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Move rule down"
                      disabled={idx === rules.length - 1}
                      onClick={() => moveRule(idx, 1)}
                      className="p-0.5 rounded hover:bg-black/5 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete rule"
                      onClick={() => onChange(rules.filter((r) => r.id !== rule.id))}
                      className="p-0.5 rounded hover:bg-red-100 text-red-600"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Condition row */}
                <div className="grid grid-cols-[1fr_64px] gap-1">
                  <select
                    value={rule.field}
                    onChange={(e) => {
                      const nextField = e.target.value as ColorRuleField;
                      const nextIsText = isColorRuleTextField(nextField);
                      const validOps = nextIsText ? COLOR_RULE_TEXT_OPERATORS : COLOR_RULE_NUM_OPERATORS;
                      const nextOp = validOps.some((o) => o.id === rule.operator)
                        ? rule.operator
                        : nextIsText
                        ? '=='
                        : '>=';
                      patchRule(rule.id, {
                        field: nextField,
                        operator: nextOp,
                        value: nextIsText !== isText ? '' : rule.value,
                      });
                    }}
                    className="px-1.5 py-1 text-[10.5px] font-mono rounded border border-[#DCD6C8] bg-[#FBF9F1] min-w-0"
                  >
                    {COLOR_RULE_FIELDS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.operator}
                    onChange={(e) => patchRule(rule.id, { operator: e.target.value as ColorRuleOperator })}
                    title={ops.map((o) => `${o.label} ${o.hint}`).join(' · ')}
                    className="px-1 py-1 text-[11px] font-mono font-semibold text-center rounded border border-[#DCD6C8] bg-[#FBF9F1]"
                  >
                    {ops.map((o) => (
                      <option key={o.id} value={o.id} title={`${o.label} (${o.hint})`}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Value + Optional Target */}
                <div
                  className={`grid gap-1 ${
                    layer.type === 'detections' || layer.type === 'text'
                      ? 'grid-cols-[1fr_106px]'
                      : 'grid-cols-1'
                  }`}
                >
                  <input
                    type="text"
                    inputMode={isText ? 'text' : 'decimal'}
                    value={rule.value}
                    onChange={(e) => patchRule(rule.id, { value: e.target.value })}
                    placeholder={fieldMeta.placeholder}
                    className={`px-2 py-1 text-[10.5px] font-mono rounded border bg-white min-w-0 ${
                      invalidNum ? 'border-red-400 bg-red-50' : 'border-[#DCD6C8]'
                    }`}
                  />
                  {layer.type === 'detections' && (
                    <select
                      value={rule.target ?? 'both'}
                      onChange={(e) => {
                        const nextTarget = e.target.value as ColorRuleTarget;
                        patchRule(rule.id, {
                          target: nextTarget,
                          ...(nextTarget === 'label' && rule.labelOverride === undefined
                            ? { labelOverride: '{{label.upper()}} {{pct:.0f}}%' }
                            : {}),
                        });
                      }}
                      className="px-1 py-1 text-[10px] rounded border border-[#DCD6C8] bg-[#FBF9F1]"
                      title="Rule action target"
                    >
                      <option value="both">Box &amp; Text</option>
                      <option value="box">Box Only</option>
                      <option value="text">Label/% Color</option>
                      <option value="label">Override Label</option>
                    </select>
                  )}
                  {layer.type === 'text' && (
                    <select
                      value={rule.target ?? 'text'}
                      onChange={(e) => {
                        const nextTarget = e.target.value as ColorRuleTarget;
                        patchRule(rule.id, {
                          target: nextTarget,
                          ...(nextTarget === 'label' && rule.labelOverride === undefined
                            ? { labelOverride: '{{label.upper()}} {{pct:.0f}}%' }
                            : {}),
                        });
                      }}
                      className="px-1 py-1 text-[10px] rounded border border-[#DCD6C8] bg-[#FBF9F1]"
                      title="Rule action target"
                    >
                      <option value="text">Text Color</option>
                      <option value="bg">Badge BG</option>
                      <option value="label">Override Label</option>
                    </select>
                  )}
                </div>

                {/* THEN action row: Expression input (Override Label) OR Color picker */}
                {isLabelOverride ? (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center gap-1">
                      <span className="text-[9.5px] font-mono text-[#6B7280] shrink-0">THEN</span>
                      <input
                        type="text"
                        value={rule.labelOverride ?? ''}
                        onChange={(e) => patchRule(rule.id, { labelOverride: e.target.value })}
                        placeholder="{{label.upper()}} {{pct:.0f}}%"
                        className="flex-1 min-w-0 px-2 py-1 text-[10.5px] font-mono rounded border border-[#DCD6C8] bg-white"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        {OVERRIDE_LABEL_CHIPS.map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() =>
                              patchRule(rule.id, {
                                labelOverride: `${rule.labelOverride ?? ''}${chip.insert}`,
                              })
                            }
                            className="px-1 py-0.5 text-[9px] font-mono rounded border border-[#DCD6C8] bg-[#FBF9F1] hover:bg-[#FEF6D0] text-[#374151]"
                          >
                            +{chip.label}
                          </button>
                        ))}
                      </div>
                      {overridePreview && (
                        <span
                          className="text-[9.5px] font-mono text-[#14492E] bg-[#DAF2E5] px-1.5 py-0.5 rounded truncate max-w-[110px]"
                          title={overridePreview}
                        >
                          {overridePreview}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <div className="flex items-center gap-1">
                      <span className="text-[9.5px] font-mono text-[#6B7280]">THEN</span>
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(rule.color) ? rule.color : '#38bdf8'}
                        onChange={(e) => patchRule(rule.id, { color: e.target.value })}
                        className="w-5 h-4 rounded border border-[#DCD6C8] cursor-pointer bg-white p-0"
                      />
                      <input
                        type="text"
                        value={rule.color}
                        onChange={(e) => patchRule(rule.id, { color: e.target.value })}
                        className="w-[62px] px-1 py-0.5 text-[10px] font-mono rounded border border-[#DCD6C8] bg-white"
                      />
                    </div>
                    <div className="flex items-center gap-0.5">
                      {RULE_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          title={hex}
                          onClick={() => patchRule(rule.id, { color: hex })}
                          style={{ backgroundColor: hex }}
                          className={`w-3.5 h-3.5 rounded-sm border transition-transform hover:scale-110 ${
                            rule.color.toLowerCase() === hex.toLowerCase()
                              ? 'border-[#C99616] ring-1 ring-[#F3CC38]'
                              : 'border-[#CBD5E1]'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
export const CustomDrawingEditorModal: React.FC<CustomDrawingEditorModalProps> = ({
  isOpen,
  nodeTitle,
  canvasWidth: initialW,
  canvasHeight: initialH,
  bgColor: initialBg,
  bgTransparent: initialBgTransparent,
  layersJson,
  liveFrameCanvas,
  onClose,
  onSave,
}) => {
  const [canvasW, setCanvasW] = useState(initialW);
  const [canvasH, setCanvasH] = useState(initialH);
  const [bgColor, setBgColor] = useState(initialBg);
  const [bgTransparent, setBgTransparent] = useState(initialBgTransparent);
  const [layers, setLayers] = useState<DrawingLayer[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<EditorTool>('select');
  const [showGrid, setShowGrid] = useState(true);
  const [sampleLabel, setSampleLabel] = useState('Red');
  const [sampleValue, setSampleValue] = useState(0.934);
  const [sampleBoxW, setSampleBoxW] = useState(64);
  const [sampleBoxH, setSampleBoxH] = useState(42);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{
    mode: 'move' | 'draw_rect' | 'draw_circle' | 'draw_line' | 'draw_freehand';
    layerId: string;
    startX: number;
    startY: number;
    origLayer: DrawingLayer;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCanvasW(Math.max(40, Math.min(640, initialW || 160)));
    setCanvasH(Math.max(40, Math.min(480, initialH || 80)));
    setBgColor(initialBg || '#000000');
    setBgTransparent(Boolean(initialBgTransparent));
    const parsed = parseCustomDrawingLayers(layersJson);
    setLayers(parsed);
    setSelectedId(parsed[parsed.length - 1]?.id ?? null);
    setTool('select');
  }, [isOpen, initialW, initialH, initialBg, initialBgTransparent, layersJson]);

  const selectedLayer = useMemo(
    () => layers.find((l) => l.id === selectedId) ?? null,
    [layers, selectedId]
  );

  // Display scale so canvas fits nicely at ~560px wide max
  const displayScale = useMemo(() => {
    const sx = 540 / Math.max(1, canvasW);
    const sy = 360 / Math.max(1, canvasH);
    return Math.max(1, Math.min(sx, sy, 4));
  }, [canvasW, canvasH]);

  const displayW = Math.round(canvasW * displayScale);
  const displayH = Math.round(canvasH * displayScale);

  const updateLayer = useCallback((id: string, updater: (l: DrawingLayer) => DrawingLayer) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? updater(l) : l)));
  }, []);

  const addLayer = useCallback((type: DrawingLayerType, x?: number, y?: number) => {
    const cx = x ?? Math.round(canvasW / 2);
    const cy = y ?? Math.round(canvasH / 2);
    let created: DrawingLayer;
    if (type === 'text') {
      created = {
        id: createDrawingLayerId('txt'),
        type: 'text',
        name: 'Text / Expression',
        visible: true,
        text: '{{label}} {{value * 100:.0f}}%',
        x: x ?? 6,
        y: y ?? 6,
        color: '#000000',
        bgColor: '#FFFFFF',
        bgTransparent: false,
        padding: 2,
        fontSize: 1,
        fontStyle: 'mono',
        fontWeight: 'bold',
      };
    } else if (type === 'rect') {
      created = {
        id: createDrawingLayerId('rect'),
        type: 'rect',
        name: 'Rectangle',
        visible: true,
        x: x ?? Math.max(2, cx - 20),
        y: y ?? Math.max(2, cy - 12),
        w: 40,
        h: 24,
        color: '#00FFFF',
        fill: false,
        fillColor: '#00FFFF',
        thickness: 1,
      };
    } else if (type === 'circle') {
      created = {
        id: createDrawingLayerId('cir'),
        type: 'circle',
        name: 'Circle',
        visible: true,
        cx,
        cy,
        r: Math.max(8, Math.round(Math.min(canvasW, canvasH) * 0.18)),
        color: '#FACC15',
        fill: false,
        fillColor: '#FACC15',
        thickness: 1,
      };
    } else if (type === 'line') {
      created = {
        id: createDrawingLayerId('line'),
        type: 'line',
        name: 'Line',
        visible: true,
        x1: Math.max(4, cx - 25),
        y1: cy,
        x2: Math.min(canvasW - 4, cx + 25),
        y2: cy,
        color: '#FFFFFF',
        thickness: 1,
      };
    } else if (type === 'freehand') {
      created = {
        id: createDrawingLayerId('free'),
        type: 'freehand',
        name: 'Freehand',
        visible: true,
        points: [],
        closed: false,
        fill: false,
        fillColor: '#FACC15',
        color: '#FACC15',
        thickness: 2,
      };
    } else if (type === 'detections') {
      created = {
        id: createDrawingLayerId('det'),
        type: 'detections',
        name: 'Bound Boxes',
        visible: true,
        color: '#00FF88',
        showLabel: true,
        fontSize: 1,
        thickness: 1,
        drawMode: 'corners',
      };
    } else if (type === 'mask') {
      created = {
        id: createDrawingLayerId('msk'),
        type: 'mask',
        name: 'Segmentation Mask',
        visible: true,
        color: '#22D3EE',
        opacity: 0.45,
        threshold: 128,
        drawOutline: true,
      };
    } else {
      created = {
        id: createDrawingLayerId('kpt'),
        type: 'keypoints',
        name: 'Bound Keypoints',
        visible: true,
        color: '#38BDF8',
        radius: 3,
        drawSkeleton: true,
        skeletonPreset: 'coco_17',
        minScore: 0.35,
        lineColor: '#38BDF8',
      };
    }
    setLayers((prev) => [...prev, created]);
    setSelectedId(created.id);
    return created;
  }, [canvasW, canvasH]);

  const toLogical = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * canvasW);
    const y = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * canvasH);
    return {
      x: Math.max(0, Math.min(canvasW, x)),
      y: Math.max(0, Math.min(canvasH, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toLogical(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === 'select') {
      for (let i = layers.length - 1; i >= 0; i--) {
        if (hitTestLayer(layers[i], pt.x, pt.y)) {
          const hit = layers[i];
          setSelectedId(hit.id);
          dragStateRef.current = {
            mode: 'move',
            layerId: hit.id,
            startX: pt.x,
            startY: pt.y,
            origLayer: JSON.parse(JSON.stringify(hit)),
          };
          return;
        }
      }
      setSelectedId(null);
      return;
    }

    if (tool === 'text') {
      addLayer('text', pt.x, pt.y);
      setTool('select');
      return;
    }

    if (tool === 'rect') {
      const created: DrawingLayer = {
        id: createDrawingLayerId('rect'),
        type: 'rect',
        name: 'Rectangle',
        visible: true,
        x: pt.x,
        y: pt.y,
        w: 2,
        h: 2,
        color: '#00FFFF',
        fill: false,
        fillColor: '#00FFFF',
        thickness: 1,
      };
      setLayers((prev) => [...prev, created]);
      setSelectedId(created.id);
      dragStateRef.current = { mode: 'draw_rect', layerId: created.id, startX: pt.x, startY: pt.y, origLayer: created };
      return;
    }

    if (tool === 'circle') {
      const created: DrawingLayer = {
        id: createDrawingLayerId('cir'),
        type: 'circle',
        name: 'Circle',
        visible: true,
        cx: pt.x,
        cy: pt.y,
        r: 2,
        color: '#FACC15',
        fill: false,
        fillColor: '#FACC15',
        thickness: 1,
      };
      setLayers((prev) => [...prev, created]);
      setSelectedId(created.id);
      dragStateRef.current = { mode: 'draw_circle', layerId: created.id, startX: pt.x, startY: pt.y, origLayer: created };
      return;
    }

    if (tool === 'line') {
      const created: DrawingLayer = {
        id: createDrawingLayerId('line'),
        type: 'line',
        name: 'Line',
        visible: true,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color: '#FFFFFF',
        thickness: 1,
      };
      setLayers((prev) => [...prev, created]);
      setSelectedId(created.id);
      dragStateRef.current = { mode: 'draw_line', layerId: created.id, startX: pt.x, startY: pt.y, origLayer: created };
      return;
    }

    if (tool === 'freehand') {
      const created: DrawingLayer = {
        id: createDrawingLayerId('free'),
        type: 'freehand',
        name: 'Freehand',
        visible: true,
        points: [[pt.x, pt.y]],
        closed: false,
        fill: false,
        fillColor: '#FACC15',
        color: '#FACC15',
        thickness: 2,
      };
      setLayers((prev) => [...prev, created]);
      setSelectedId(created.id);
      dragStateRef.current = { mode: 'draw_freehand', layerId: created.id, startX: pt.x, startY: pt.y, origLayer: created };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (!ds) return;
    const pt = toLogical(e);
    const dx = pt.x - ds.startX;
    const dy = pt.y - ds.startY;

    if (ds.mode === 'move') {
      const orig = ds.origLayer;
      updateLayer(ds.layerId, (l) => {
        if (l.type === 'text' && orig.type === 'text') return { ...l, x: orig.x + dx, y: orig.y + dy };
        if (l.type === 'rect' && orig.type === 'rect') return { ...l, x: orig.x + dx, y: orig.y + dy };
        if (l.type === 'circle' && orig.type === 'circle') return { ...l, cx: orig.cx + dx, cy: orig.cy + dy };
        if (l.type === 'line' && orig.type === 'line') {
          return { ...l, x1: orig.x1 + dx, y1: orig.y1 + dy, x2: orig.x2 + dx, y2: orig.y2 + dy };
        }
        if (l.type === 'freehand' && orig.type === 'freehand') {
          return { ...l, points: orig.points.map(([px, py]) => [px + dx, py + dy]) };
        }
        return l;
      });
    } else if (ds.mode === 'draw_rect') {
      updateLayer(ds.layerId, (l) =>
        l.type === 'rect'
          ? { ...l, x: Math.min(ds.startX, pt.x), y: Math.min(ds.startY, pt.y), w: Math.max(2, Math.abs(dx)), h: Math.max(2, Math.abs(dy)) }
          : l
      );
    } else if (ds.mode === 'draw_circle') {
      const r = Math.max(2, Math.round(Math.hypot(dx, dy)));
      updateLayer(ds.layerId, (l) => (l.type === 'circle' ? { ...l, r } : l));
    } else if (ds.mode === 'draw_line') {
      updateLayer(ds.layerId, (l) => (l.type === 'line' ? { ...l, x2: pt.x, y2: pt.y } : l));
    } else if (ds.mode === 'draw_freehand') {
      updateLayer(ds.layerId, (l) => {
        if (l.type !== 'freehand' || l.points.length >= 64) return l;
        const last = l.points[l.points.length - 1];
        if (!last || Math.hypot(pt.x - last[0], pt.y - last[1]) >= 4) {
          return { ...l, points: [...l.points, [pt.x, pt.y]] };
        }
        return l;
      });
    }
  };

  const handlePointerUp = () => {
    const ds = dragStateRef.current;
    dragStateRef.current = null;
    if (ds && ds.mode !== 'move' && ds.mode !== 'draw_freehand') {
      setTool('select');
    }
  };

  // Render preview canvas
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, displayW, displayH);

    // Checkerboard when transparent bg
    if (bgTransparent) {
      const cell = 10;
      for (let y = 0; y < displayH; y += cell) {
        for (let x = 0; x < displayW; x += cell) {
          ctx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? '#E2E8F0' : '#F8FAFC';
          ctx.fillRect(x, y, cell, cell);
        }
      }
    } else {
      ctx.fillStyle = bgColor || '#000000';
      ctx.fillRect(0, 0, displayW, displayH);
    }

    if (liveFrameCanvas && liveFrameCanvas.width > 0) {
      ctx.save();
      ctx.globalAlpha = bgTransparent ? 0.92 : 0.88;
      ctx.drawImage(liveFrameCanvas, 0, 0, displayW, displayH);
      ctx.restore();
    }

    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      const stepX = Math.max(10, Math.round(canvasW / 8));
      const stepY = Math.max(10, Math.round(canvasH / 6));
      for (let x = stepX; x < canvasW; x += stepX) {
        ctx.beginPath();
        ctx.moveTo(x * displayScale, 0);
        ctx.lineTo(x * displayScale, displayH);
        ctx.stroke();
      }
      for (let y = stepY; y < canvasH; y += stepY) {
        ctx.beginPath();
        ctx.moveTo(0, y * displayScale);
        ctx.lineTo(displayW, y * displayScale);
        ctx.stroke();
      }
      ctx.restore();
    }

    const safeBW = Math.max(4, Math.min(canvasW, Math.round(sampleBoxW) || 64));
    const safeBH = Math.max(4, Math.min(canvasH, Math.round(sampleBoxH) || 42));
    const sampleBoxX = Math.max(0, Math.round((canvasW - safeBW) / 2));
    const sampleBoxY = Math.max(0, Math.round((canvasH - safeBH) / 2));
    renderCustomDrawingLayers(ctx, canvasW, canvasH, displayW, displayH, layers, {
      selectedLayerId: selectedId,
      drawSampleWhenEmpty: true,
      sampleCtx: {
        label: sampleLabel,
        value: sampleValue,
        score: sampleValue,
        fps: 24.5,
        count: 1,
        boxes: [
          {
            x: sampleBoxX,
            y: sampleBoxY,
            w: safeBW,
            h: safeBH,
            label: sampleLabel,
            score: sampleValue,
          },
        ],
      },
    });
  }, [isOpen, displayW, displayH, displayScale, canvasW, canvasH, bgColor, bgTransparent, showGrid, layers, selectedId, liveFrameCanvas, sampleLabel, sampleValue, sampleBoxW, sampleBoxH]);

  const previewEvalCtx = useMemo<ColorRuleEvalContext>(() => {
    const safeBW = Math.max(4, Math.min(canvasW, Math.round(sampleBoxW) || 64));
    const safeBH = Math.max(4, Math.min(canvasH, Math.round(sampleBoxH) || 42));
    const bx = Math.max(0, Math.round((canvasW - safeBW) / 2));
    const by = Math.max(0, Math.round((canvasH - safeBH) / 2));
    const sNum = Number(sampleValue) || 0;
    return {
      label: sampleLabel,
      score: sNum > 1 ? sNum / 100 : sNum,
      pct: sNum > 1 ? sNum : sNum * 100,
      value: sNum,
      w: safeBW,
      h: safeBH,
      area: safeBW * safeBH,
      x: bx,
      y: by,
      cx: bx + safeBW / 2,
      cy: by + safeBH / 2,
      count: 1,
      fps: 24.5,
    };
  }, [canvasW, canvasH, sampleBoxW, sampleBoxH, sampleLabel, sampleValue]);

  if (!isOpen) return null;

  const moveLayer = (id: string, delta: number) => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      if (idx < 0) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const duplicateLayer = (layer: DrawingLayer) => {
    const clone = JSON.parse(JSON.stringify(layer)) as DrawingLayer;
    clone.id = createDrawingLayerId();
    clone.name = `${layer.name} copy`;
    if (clone.type === 'text' || clone.type === 'rect') {
      clone.x += 6;
      clone.y += 6;
    } else if (clone.type === 'circle') {
      clone.cx += 6;
      clone.cy += 6;
    }
    setLayers((prev) => [...prev, clone]);
    setSelectedId(clone.id);
  };

  const toolButtons: Array<{ id: EditorTool; label: string; icon: React.ReactNode }> = [
    { id: 'select', label: 'Move', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
    { id: 'text', label: 'Text', icon: <Type className="w-3.5 h-3.5" /> },
    { id: 'rect', label: 'Rect', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'circle', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'line', label: 'Line', icon: <Minus className="w-3.5 h-3.5" /> },
    { id: 'freehand', label: 'Freehand', icon: <Pencil className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-[1060px] max-h-[90vh] bg-[#FBF9F1] border border-[#DCD6C8] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#FFFDF7] border-b border-[#E7E2D6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#FEF3C7] border border-[#F3CC38] flex items-center justify-center shrink-0">
              <Paintbrush className="w-4 h-4 text-[#9A6B0A]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-bold text-[#1F2328] truncate">
                Custom Drawing Designer — {nodeTitle}
              </h2>
              <p className="text-[11px] text-[#6B7280] truncate">
                Bind shapes, masks &amp; expressions to image, label, value, boxes, keypoints, and mask (1:1 MicroPython)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={`${canvasW}x${canvasH}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) {
                  setCanvasW(w);
                  setCanvasH(h);
                }
              }}
              className="px-2 py-1 text-[11px] font-mono rounded-lg border border-[#DCD6C8] bg-white"
            >
              {PRESET_SIZES.map((p) => (
                <option key={p.label} value={`${p.w}x${p.h}`}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-[#F1ECE0] text-[#4B5563]"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] overflow-hidden">
          {/* Left: Toolbar + Canvas */}
          <div className="flex flex-col min-w-0 p-4 gap-3 overflow-auto bg-[#F4F0E6]">
            {/* Tool bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E7E2D6] rounded-xl p-2">
              <div className="flex flex-wrap items-center gap-1">
                {toolButtons.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setTool(btn.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-colors ${
                      tool === btn.id
                        ? 'bg-[#2B2B2E] text-white border-[#2B2B2E]'
                        : 'bg-[#FBF9F1] text-[#374151] border-[#E7E2D6] hover:bg-[#FEF6D0]'
                    }`}
                  >
                    {btn.icon}
                    {btn.label}
                  </button>
                ))}
                <span className="h-5 w-px bg-[#E7E2D6] mx-1" />
                <button
                  type="button"
                  onClick={() => addLayer('detections')}
                  className="px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border border-[#99D4B5] bg-[#DAF2E5] text-[#14492E] hover:brightness-95"
                >
                  <Scan className="w-3.5 h-3.5" /> + Boxes
                </button>
                <button
                  type="button"
                  onClick={() => addLayer('keypoints')}
                  className="px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border border-[#9ACAE8] bg-[#DFF0FA] text-[#16455E] hover:brightness-95"
                >
                  <Crosshair className="w-3.5 h-3.5" /> + Keypoints
                </button>
                <button
                  type="button"
                  onClick={() => addLayer('mask')}
                  className="px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border border-[#C4B5FD] bg-[#F3E8FF] text-[#5B21B6] hover:brightness-95"
                >
                  <Layers className="w-3.5 h-3.5" /> + Mask
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowGrid((g) => !g)}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border ${
                  showGrid ? 'bg-[#FEF6D0] border-[#E5CD7B] text-[#614A0E]' : 'bg-white border-[#DCD6C8] text-[#6B7280]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" /> Grid
              </button>
            </div>

            {/* Interactive Canvas */}
            <div className="flex-1 min-h-[280px] flex items-center justify-center bg-[#181A1F] rounded-xl border border-[#2C3038] p-4 overflow-auto">
              <canvas
                ref={canvasRef}
                width={displayW}
                height={displayH}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`rounded shadow-lg border border-white/20 touch-none ${
                  tool === 'select' ? 'cursor-move' : 'cursor-crosshair'
                }`}
              />
            </div>

            {/* Background & Sample Preview Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 bg-white border border-[#E7E2D6] rounded-xl p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#1F2328]">Canvas Background</span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#374151] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bgTransparent}
                      onChange={(e) => setBgTransparent(e.target.checked)}
                    />
                    Transparent
                  </label>
                </div>
                {!bgTransparent && (
                  <ColorPickerRow label="Bg Color" value={bgColor} onChange={setBgColor} />
                )}
              </div>
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[#1F2328]">Preview Test Variables</span>
                <div className="grid grid-cols-[1fr_72px_48px_48px] gap-1.5">
                  <input
                    type="text"
                    value={sampleLabel}
                    onChange={(e) => setSampleLabel(e.target.value)}
                    placeholder="label"
                    title="Test label"
                    className="px-2 py-1 text-[11px] font-mono rounded border border-[#DCD6C8] min-w-0"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={sampleValue}
                    onChange={(e) => setSampleValue(Number(e.target.value) || 0)}
                    placeholder="score"
                    title="Test score (0–1) or value"
                    className="px-1.5 py-1 text-[11px] font-mono rounded border border-[#DCD6C8]"
                  />
                  <input
                    type="number"
                    min={4}
                    max={canvasW}
                    value={sampleBoxW}
                    onChange={(e) => setSampleBoxW(Math.max(4, Math.min(canvasW, Math.round(Number(e.target.value) || 4))))}
                    placeholder="W"
                    title="Test box width (px)"
                    className="px-1.5 py-1 text-[11px] font-mono rounded border border-[#DCD6C8]"
                  />
                  <input
                    type="number"
                    min={4}
                    max={canvasH}
                    value={sampleBoxH}
                    onChange={(e) => setSampleBoxH(Math.max(4, Math.min(canvasH, Math.round(Number(e.target.value) || 4))))}
                    placeholder="H"
                    title="Test box height (px)"
                    className="px-1.5 py-1 text-[11px] font-mono rounded border border-[#DCD6C8]"
                  />
                </div>
                <div className="text-[10px] text-[#6B7280] font-mono">
                  {canvasW}×{canvasH} px · {layers.length} layers · {Math.round(previewEvalCtx.pct)}% · {previewEvalCtx.area} px²
                </div>
              </div>
            </div>
          </div>

          {/* Right: Layers Stack + Selected Layer Inspector */}
          <div className="flex flex-col min-h-0 border-l border-[#E7E2D6] bg-[#FFFDF7] overflow-hidden">
            {/* Layer list */}
            <div className="p-3 border-b border-[#E7E2D6] max-h-[210px] overflow-y-auto space-y-1">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11.5px] font-bold text-[#1F2328]">Layers ({layers.length})</span>
                <span className="text-[10px] text-[#6B7280]">Top draws last</span>
              </div>
              {layers.length === 0 ? (
                <div className="text-[11px] text-[#6B7280] py-3 text-center">
                  Pick a tool on the left to add text, shapes, or bound overlays.
                </div>
              ) : (
                [...layers].reverse().map((layer) => {
                  const active = layer.id === selectedId;
                  return (
                    <div
                      key={layer.id}
                      onClick={() => setSelectedId(layer.id)}
                      className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 cursor-pointer text-[11px] ${
                        active
                          ? 'bg-[#FEF6D0] border-[#E5CD7B] text-[#1F2328] font-semibold'
                          : 'bg-white border-[#ECE7DC] text-[#374151] hover:bg-[#FBF9F1]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="uppercase font-mono text-[9px] px-1 py-0.5 rounded bg-[#F1ECE0] text-[#6B7280]">
                          {layer.type}
                        </span>
                        <span className="truncate">{layer.name}</span>
                        {layer.colorRules && layer.colorRules.length > 0 && (
                          <span
                            title={`${layer.colorRules.length} dynamic color rule(s)`}
                            className="px-1 py-0.5 rounded bg-[#FEF3C7] text-[#9A6B0A] border border-[#E5CD7B] text-[8.5px] font-mono shrink-0"
                          >
                            {layer.colorRules.length}R
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button type="button" title="Move up" onClick={() => moveLayer(layer.id, 1)} className="p-0.5 hover:bg-black/5 rounded">
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button type="button" title="Move down" onClick={() => moveLayer(layer.id, -1)} className="p-0.5 hover:bg-black/5 rounded">
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title={layer.visible ? 'Hide' : 'Show'}
                          onClick={() => updateLayer(layer.id, (l) => ({ ...l, visible: !l.visible }))}
                          className="p-0.5 hover:bg-black/5 rounded"
                        >
                          {layer.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-50" />}
                        </button>
                        <button type="button" title="Duplicate" onClick={() => duplicateLayer(layer)} className="p-0.5 hover:bg-black/5 rounded">
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          onClick={() => {
                            setLayers((prev) => prev.filter((x) => x.id !== layer.id));
                            if (selectedId === layer.id) setSelectedId(null);
                          }}
                          className="p-0.5 hover:bg-red-100 text-red-600 rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Selected Layer Properties */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {!selectedLayer ? (
                <div className="text-[11px] text-[#6B7280] text-center py-6">
                  Select a layer to customize color, font, size, fill, and variable bindings.
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-[#374151]">Layer Name</label>
                    <input
                      type="text"
                      value={selectedLayer.name}
                      onChange={(e) => updateLayer(selectedLayer.id, (l) => ({ ...l, name: e.target.value }))}
                      className="w-full px-2 py-1 text-[11.5px] rounded-lg border border-[#DCD6C8] bg-white"
                    />
                  </div>

                  {selectedLayer.type === 'text' && (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-[#374151]">
                          Text / Expression Template
                        </label>
                        <textarea
                          rows={2}
                          value={selectedLayer.text}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'text' ? { ...l, text: e.target.value } : l
                            )
                          }
                          className="w-full px-2 py-1.5 text-[11px] font-mono rounded-lg border border-[#DCD6C8] bg-white"
                        />
                        <div className="flex flex-wrap gap-1">
                          {VARIABLE_CHIPS.map((chip) => (
                            <button
                              key={chip.label}
                              type="button"
                              onClick={() =>
                                updateLayer(selectedLayer.id, (l) =>
                                  l.type === 'text' ? { ...l, text: `${l.text}${chip.insert}` } : l
                                )
                              }
                              className="px-1.5 py-0.5 text-[9.5px] font-mono rounded border border-[#E5CD7B] bg-[#FCF2CE] text-[#614A0E] hover:brightness-95"
                            >
                              +{chip.label}
                            </button>
                          ))}
                        </div>
                        <div className="text-[10.5px] font-mono bg-[#F4F0E6] rounded px-2 py-1 text-[#1F2328]">
                          Preview: {evaluateTemplatePreview(selectedLayer.text, { label: sampleLabel, value: sampleValue, score: sampleValue, fps: 24.5, count: 1 })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>X (px)</span>
                          <input
                            type="number"
                            value={selectedLayer.x}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) => (l.type === 'text' ? { ...l, x: Number(e.target.value) || 0 } : l))
                            }
                            className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                          />
                        </label>
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Y (px)</span>
                          <input
                            type="number"
                            value={selectedLayer.y}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) => (l.type === 'text' ? { ...l, y: Number(e.target.value) || 0 } : l))
                            }
                            className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Size</span>
                          <select
                            value={selectedLayer.fontSize}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'text' ? { ...l, fontSize: Number(e.target.value) } : l
                              )
                            }
                            className="w-full px-1.5 py-1 text-[11px] font-mono rounded border border-[#DCD6C8] bg-white"
                          >
                            {[1, 2, 3, 4, 5].map((s) => (
                              <option key={s} value={s}>{s}x</option>
                            ))}
                          </select>
                        </label>
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Style</span>
                          <select
                            value={selectedLayer.fontStyle}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'text' ? { ...l, fontStyle: e.target.value as DrawingFontStyle } : l
                              )
                            }
                            className="w-full px-1.5 py-1 text-[11px] rounded border border-[#DCD6C8] bg-white"
                          >
                            <option value="mono">Mono</option>
                            <option value="sans">Sans</option>
                            <option value="serif">Serif</option>
                          </select>
                        </label>
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Weight</span>
                          <select
                            value={selectedLayer.fontWeight}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'text' ? { ...l, fontWeight: e.target.value as DrawingFontWeight } : l
                              )
                            }
                            className="w-full px-1.5 py-1 text-[11px] rounded border border-[#DCD6C8] bg-white"
                          >
                            <option value="normal">Normal</option>
                            <option value="bold">Bold</option>
                          </select>
                        </label>
                      </div>

                      <ColorPickerRow
                        label="Text Color"
                        value={selectedLayer.color}
                        onChange={(color) =>
                          updateLayer(selectedLayer.id, (l) => (l.type === 'text' ? { ...l, color } : l))
                        }
                      />

                      <div className="space-y-1.5 pt-1 border-t border-[#ECE7DC]">
                        <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedLayer.bgTransparent}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'text' ? { ...l, bgTransparent: e.target.checked } : l
                              )
                            }
                          />
                          Transparent Background
                        </label>
                        {!selectedLayer.bgTransparent && (
                          <>
                            <ColorPickerRow
                              label="Bg Color"
                              value={selectedLayer.bgColor}
                              onChange={(bgColor) =>
                                updateLayer(selectedLayer.id, (l) => (l.type === 'text' ? { ...l, bgColor } : l))
                              }
                            />
                            <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                              <span>Padding (px)</span>
                              <input
                                type="number"
                                min={0}
                                max={12}
                                value={selectedLayer.padding}
                                onChange={(e) =>
                                  updateLayer(selectedLayer.id, (l) =>
                                    l.type === 'text' ? { ...l, padding: Math.max(0, Math.min(12, Number(e.target.value) || 0)) } : l
                                  )
                                }
                                className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                              />
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedLayer.type === 'rect' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        {(['x', 'y', 'w', 'h'] as const).map((field) => (
                          <label key={field} className="text-[11px] font-medium text-[#374151] space-y-1">
                            <span>{field.toUpperCase()} (px)</span>
                            <input
                              type="number"
                              value={selectedLayer[field]}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, (l) =>
                                  l.type === 'rect' ? { ...l, [field]: Number(e.target.value) || 0 } : l
                                )
                              }
                              className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                            />
                          </label>
                        ))}
                      </div>
                      <ColorPickerRow
                        label="Outline Color"
                        value={selectedLayer.color}
                        onChange={(color) => updateLayer(selectedLayer.id, (l) => (l.type === 'rect' ? { ...l, color } : l))}
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Thickness</span>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={selectedLayer.thickness}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'rect' ? { ...l, thickness: Math.max(1, Math.min(6, Number(e.target.value) || 1)) } : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.fill}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) => (l.type === 'rect' ? { ...l, fill: e.target.checked } : l))
                          }
                        />
                        Fill Shape
                      </label>
                      {selectedLayer.fill && (
                        <ColorPickerRow
                          label="Fill Color"
                          value={selectedLayer.fillColor}
                          onChange={(fillColor) =>
                            updateLayer(selectedLayer.id, (l) => (l.type === 'rect' ? { ...l, fillColor } : l))
                          }
                        />
                      )}
                    </div>
                  )}

                  {selectedLayer.type === 'circle' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        {(['cx', 'cy', 'r'] as const).map((field) => (
                          <label key={field} className="text-[11px] font-medium text-[#374151] space-y-1">
                            <span>{field.toUpperCase()}</span>
                            <input
                              type="number"
                              value={selectedLayer[field]}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, (l) =>
                                  l.type === 'circle' ? { ...l, [field]: Number(e.target.value) || 0 } : l
                                )
                              }
                              className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                            />
                          </label>
                        ))}
                      </div>
                      <ColorPickerRow
                        label="Outline Color"
                        value={selectedLayer.color}
                        onChange={(color) => updateLayer(selectedLayer.id, (l) => (l.type === 'circle' ? { ...l, color } : l))}
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Thickness</span>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={selectedLayer.thickness}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'circle' ? { ...l, thickness: Math.max(1, Math.min(6, Number(e.target.value) || 1)) } : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.fill}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) => (l.type === 'circle' ? { ...l, fill: e.target.checked } : l))
                          }
                        />
                        Fill Circle
                      </label>
                      {selectedLayer.fill && (
                        <ColorPickerRow
                          label="Fill Color"
                          value={selectedLayer.fillColor}
                          onChange={(fillColor) =>
                            updateLayer(selectedLayer.id, (l) => (l.type === 'circle' ? { ...l, fillColor } : l))
                          }
                        />
                      )}
                    </div>
                  )}

                  {selectedLayer.type === 'line' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        {(['x1', 'y1', 'x2', 'y2'] as const).map((field) => (
                          <label key={field} className="text-[11px] font-medium text-[#374151] space-y-1">
                            <span>{field.toUpperCase()}</span>
                            <input
                              type="number"
                              value={selectedLayer[field]}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, (l) =>
                                  l.type === 'line' ? { ...l, [field]: Number(e.target.value) || 0 } : l
                                )
                              }
                              className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                            />
                          </label>
                        ))}
                      </div>
                      <ColorPickerRow
                        label="Line Color"
                        value={selectedLayer.color}
                        onChange={(color) => updateLayer(selectedLayer.id, (l) => (l.type === 'line' ? { ...l, color } : l))}
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Thickness</span>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={selectedLayer.thickness}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'line' ? { ...l, thickness: Math.max(1, Math.min(6, Number(e.target.value) || 1)) } : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                    </div>
                  )}

                  {selectedLayer.type === 'freehand' && (
                    <div className="space-y-2.5">
                      <div className="text-[10.5px] font-mono text-[#6B7280]">
                        {selectedLayer.points.length} vertices (draw on canvas with Freehand tool)
                      </div>
                      <ColorPickerRow
                        label="Stroke Color"
                        value={selectedLayer.color}
                        onChange={(color) => updateLayer(selectedLayer.id, (l) => (l.type === 'freehand' ? { ...l, color } : l))}
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Thickness</span>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={selectedLayer.thickness}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'freehand' ? { ...l, thickness: Math.max(1, Math.min(6, Number(e.target.value) || 1)) } : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.closed}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'freehand' ? { ...l, closed: e.target.checked } : l
                            )
                          }
                        />
                        Close Polygon Shape
                      </label>
                      {selectedLayer.closed && (
                        <>
                          <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedLayer.fill}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, (l) =>
                                  l.type === 'freehand' ? { ...l, fill: e.target.checked } : l
                                )
                              }
                            />
                            Fill Polygon
                          </label>
                          {selectedLayer.fill && (
                            <ColorPickerRow
                              label="Fill Color"
                              value={selectedLayer.fillColor}
                              onChange={(fillColor) =>
                                updateLayer(selectedLayer.id, (l) => (l.type === 'freehand' ? { ...l, fillColor } : l))
                              }
                            />
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {selectedLayer.type === 'detections' && (
                    <div className="space-y-2.5">
                      <label className="text-[11px] font-medium text-[#374151] space-y-1 block">
                        <span>Box Style (binds to boxes port)</span>
                        <select
                          value={selectedLayer.drawMode}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'detections'
                                ? { ...l, drawMode: e.target.value as 'box' | 'corners' | 'center' }
                                : l
                            )
                          }
                          className="w-full px-2 py-1 text-[11px] rounded border border-[#DCD6C8] bg-white"
                        >
                          <option value="box">Full Rectangle</option>
                          <option value="corners">Corner Brackets (HUD)</option>
                          <option value="center">Center Crosshair</option>
                        </select>
                      </label>
                      <ColorPickerRow
                        label="Box Color"
                        value={selectedLayer.color}
                        onChange={(color) =>
                          updateLayer(selectedLayer.id, (l) => (l.type === 'detections' ? { ...l, color } : l))
                        }
                      />
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.showLabel}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'detections' ? { ...l, showLabel: e.target.checked } : l
                            )
                          }
                        />
                        Show Box Label &amp; Score
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Font Size</span>
                          <select
                            value={selectedLayer.fontSize}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'detections' ? { ...l, fontSize: Number(e.target.value) } : l
                              )
                            }
                            className="w-full px-1.5 py-1 text-[11px] font-mono rounded border border-[#DCD6C8] bg-white"
                          >
                            {[1, 2, 3, 4].map((s) => (
                              <option key={s} value={s}>{s}x</option>
                            ))}
                          </select>
                        </label>
                        <label className="text-[11px] font-medium text-[#374151] space-y-1">
                          <span>Thickness</span>
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={selectedLayer.thickness}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, (l) =>
                                l.type === 'detections' ? { ...l, thickness: Math.max(1, Math.min(5, Number(e.target.value) || 1)) } : l
                              )
                            }
                            className="w-full px-2 py-1 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {selectedLayer.type === 'keypoints' && (
                    <div className="space-y-2.5">
                      <label className="text-[11px] font-medium text-[#374151] space-y-1 block">
                        <span>Skeleton Topology</span>
                        <select
                          value={selectedLayer.skeletonPreset}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'keypoints'
                                ? { ...l, skeletonPreset: e.target.value as DrawingSkeletonPreset }
                                : l
                            )
                          }
                          className="w-full px-2 py-1 text-[11px] rounded border border-[#DCD6C8] bg-white"
                        >
                          <option value="coco_17">COCO 17 (MoveNet)</option>
                          <option value="upper_body_7">Upper Body 7</option>
                          <option value="full_body_13">Full Body 13</option>
                          <option value="hand_5">Hand 5</option>
                          <option value="sequential">Sequential (0→1→2)</option>
                        </select>
                      </label>
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Min Score ({selectedLayer.minScore.toFixed(2)})</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={selectedLayer.minScore}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'keypoints' ? { ...l, minScore: Number(e.target.value) } : l
                            )
                          }
                          className="w-24 accent-[#C99616]"
                        />
                      </label>
                      <ColorPickerRow
                        label="Point Color"
                        value={selectedLayer.color}
                        onChange={(color) =>
                          updateLayer(selectedLayer.id, (l) => (l.type === 'keypoints' ? { ...l, color } : l))
                        }
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Point Radius (px)</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={selectedLayer.radius}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'keypoints' ? { ...l, radius: Math.max(1, Math.min(10, Number(e.target.value) || 3)) } : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.drawSkeleton}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'keypoints' ? { ...l, drawSkeleton: e.target.checked } : l
                            )
                          }
                        />
                        Connect Keypoint Lines
                      </label>
                      {selectedLayer.drawSkeleton && (
                        <ColorPickerRow
                          label="Line Color"
                          value={selectedLayer.lineColor}
                          onChange={(lineColor) =>
                            updateLayer(selectedLayer.id, (l) => (l.type === 'keypoints' ? { ...l, lineColor } : l))
                          }
                        />
                      )}
                    </div>
                  )}

                  {selectedLayer.type === 'mask' && (
                    <div className="space-y-2.5">
                      <div className="text-[10.5px] font-mono text-[#6B7280]">
                        Binds to <span className="font-semibold">mask</span> port (grayscale/LAB segmentation mask).
                      </div>
                      <ColorPickerRow
                        label="Mask Color"
                        value={selectedLayer.color}
                        onChange={(color) =>
                          updateLayer(selectedLayer.id, (l) => (l.type === 'mask' ? { ...l, color } : l))
                        }
                      />
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Threshold (1–255)</span>
                        <input
                          type="number"
                          min={1}
                          max={255}
                          value={selectedLayer.threshold}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'mask'
                                ? { ...l, threshold: Math.max(1, Math.min(255, Math.round(Number(e.target.value) || 128))) }
                                : l
                            )
                          }
                          className="w-16 px-2 py-0.5 font-mono text-[11px] rounded border border-[#DCD6C8] bg-white"
                        />
                      </label>
                      <label className="text-[11px] font-medium text-[#374151] flex items-center justify-between">
                        <span>Fill Strength ({Math.round(selectedLayer.opacity * 100)}%)</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={selectedLayer.opacity}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'mask' ? { ...l, opacity: Number(e.target.value) } : l
                            )
                          }
                          className="w-24 accent-[#C99616]"
                        />
                      </label>
                      <div className="text-[10px] text-[#6B7280] leading-tight">
                        Firmware draws crisp outline below 50% and filled region box at 50%+ (zero extra RAM).
                      </div>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[#374151] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.drawOutline}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, (l) =>
                              l.type === 'mask' ? { ...l, drawOutline: e.target.checked } : l
                            )
                          }
                        />
                        Draw Region Outline
                      </label>
                    </div>
                  )}

                  <ColorRulesEditor
                    layer={selectedLayer}
                    evalCtx={previewEvalCtx}
                    onChange={(colorRules) =>
                      updateLayer(selectedLayer.id, (l) => ({
                        ...l,
                        colorRules: colorRules.length > 0 ? colorRules : undefined,
                      }))
                    }
                  />
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-[#FFFDF7] border-t border-[#E7E2D6] flex items-center justify-between gap-3">
          <div className="text-[10.5px] text-[#6B7280]">
            Tip: OpenMV firmware uses bold double-stroke simulation &amp; integer font scale (<span className="font-mono">1x–5x</span>).
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-[#DCD6C8] bg-white hover:bg-[#F4F0E6] text-[12px] font-medium text-[#374151]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave({
                  canvasWidth: canvasW,
                  canvasHeight: canvasH,
                  bgColor,
                  bgTransparent,
                  layersJson: serializeCustomDrawingLayers(layers),
                });
                onClose();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#2B2B2E] hover:bg-[#1F2328] text-white text-[12px] font-semibold"
            >
              Save Drawing Layers
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
