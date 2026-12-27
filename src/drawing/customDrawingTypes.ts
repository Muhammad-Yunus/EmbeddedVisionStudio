import { resolveLcdHexColor, resolveLcdRgbTuple } from '../hardware/st7735TwinRenderer';

export type DrawingLayerType =
  | 'text'
  | 'rect'
  | 'circle'
  | 'line'
  | 'freehand'
  | 'detections'
  | 'keypoints'
  | 'mask';

export type DrawingFontStyle = 'mono' | 'sans' | 'serif';
export type DrawingFontWeight = 'normal' | 'bold';
export type DrawingDetectionMode = 'box' | 'corners' | 'center';
export type DrawingSkeletonPreset =
  | 'coco_17'
  | 'upper_body_7'
  | 'full_body_13'
  | 'hand_5'
  | 'sequential';

export const POSE_SKELETON_EDGES: Record<
  Exclude<DrawingSkeletonPreset, 'sequential'>,
  [number, number][]
> = {
  upper_body_7: [[0, 1], [0, 2], [1, 2], [1, 3], [3, 5], [2, 4], [4, 6]],
  full_body_13: [
    [0, 1], [0, 2], [1, 2], [1, 3], [3, 5], [2, 4], [4, 6],
    [1, 7], [2, 8], [7, 8], [7, 9], [9, 11], [8, 10], [10, 12],
  ],
  hand_5: [[0, 1], [0, 2], [0, 3], [0, 4]],
  coco_17: [
    [0, 1], [0, 2], [1, 3], [2, 4], [5, 6], [5, 7], [7, 9], [6, 8],
    [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  ],
};

export type ColorRuleField =
  | 'label'
  | 'score'
  | 'pct'
  | 'value'
  | 'w'
  | 'h'
  | 'area'
  | 'x'
  | 'y'
  | 'cx'
  | 'cy'
  | 'count'
  | 'fps';

export type ColorRuleOperator =
  | '=='
  | '!='
  | '>'
  | '>='
  | '<'
  | '<='
  | 'contains'
  | 'starts_with';

export type ColorRuleTarget = 'both' | 'box' | 'text' | 'bg' | 'label';

export interface ColorRule {
  id: string;
  field: ColorRuleField;
  operator: ColorRuleOperator;
  value: string;
  color: string;
  target?: ColorRuleTarget;
  labelOverride?: string;
}

export interface ColorRuleFieldMeta {
  id: ColorRuleField;
  label: string;
  kind: 'string' | 'number';
  placeholder: string;
  hint?: string;
}

export const COLOR_RULE_FIELDS: ColorRuleFieldMeta[] = [
  { id: 'label', label: 'label', kind: 'string', placeholder: 'blue' },
  { id: 'pct', label: 'percent (%)', kind: 'number', placeholder: '80', hint: '0–100' },
  { id: 'score', label: 'score (0–1)', kind: 'number', placeholder: '0.8', hint: '0–1' },
  { id: 'value', label: 'value port', kind: 'number', placeholder: '0.5' },
  { id: 'w', label: 'box width (px)', kind: 'number', placeholder: '40' },
  { id: 'h', label: 'box height (px)', kind: 'number', placeholder: '40' },
  { id: 'area', label: 'box area (px²)', kind: 'number', placeholder: '1200' },
  { id: 'x', label: 'box x (px)', kind: 'number', placeholder: '20' },
  { id: 'y', label: 'box y (px)', kind: 'number', placeholder: '20' },
  { id: 'cx', label: 'center x (px)', kind: 'number', placeholder: '80' },
  { id: 'cy', label: 'center y (px)', kind: 'number', placeholder: '40' },
  { id: 'count', label: 'box count', kind: 'number', placeholder: '1' },
  { id: 'fps', label: 'fps', kind: 'number', placeholder: '15' },
];

export const COLOR_RULE_TEXT_OPERATORS: Array<{ id: ColorRuleOperator; label: string; hint: string }> = [
  { id: '==', label: '==', hint: 'equal' },
  { id: '!=', label: '!=', hint: 'not equal' },
  { id: 'contains', label: '*=', hint: 'contains' },
  { id: 'starts_with', label: '^=', hint: 'starts with' },
];

export const COLOR_RULE_NUM_OPERATORS: Array<{ id: ColorRuleOperator; label: string; hint: string }> = [
  { id: '==', label: '==', hint: 'equal' },
  { id: '!=', label: '!=', hint: 'not equal' },
  { id: '>', label: '>', hint: 'greater than' },
  { id: '>=', label: '>=', hint: 'greater or equal' },
  { id: '<', label: '<', hint: 'less than' },
  { id: '<=', label: '<=', hint: 'less or equal' },
];

const VALID_RULE_FIELDS = new Set<ColorRuleField>(COLOR_RULE_FIELDS.map((f) => f.id));
const VALID_RULE_OPS = new Set<ColorRuleOperator>([
  '==',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  'contains',
  'starts_with',
]);
const VALID_RULE_TARGETS = new Set<ColorRuleTarget>(['both', 'box', 'text', 'bg', 'label']);

export function isColorRuleTextField(field: ColorRuleField): boolean {
  return field === 'label';
}

export function createColorRuleId(): string {
  return `cr_${Math.random().toString(36).slice(2, 8)}`;
}

export function parseColorRules(raw: unknown): ColorRule[] {
  if (!Array.isArray(raw)) return [];
  const out: ColorRule[] = [];
  for (let i = 0; i < raw.length && out.length < 24; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawField = String(rec.field ?? 'label') as ColorRuleField;
    const field: ColorRuleField = VALID_RULE_FIELDS.has(rawField) ? rawField : 'label';
    const rawOp = String(rec.operator ?? '==') as ColorRuleOperator;
    let operator: ColorRuleOperator = VALID_RULE_OPS.has(rawOp) ? rawOp : '==';
    if (isColorRuleTextField(field) && !COLOR_RULE_TEXT_OPERATORS.some((o) => o.id === operator)) {
      operator = '==';
    } else if (!isColorRuleTextField(field) && !COLOR_RULE_NUM_OPERATORS.some((o) => o.id === operator)) {
      operator = '>=';
    }
    const rawTarget = String(rec.target ?? '') as ColorRuleTarget;
    const target: ColorRuleTarget | undefined = VALID_RULE_TARGETS.has(rawTarget) ? rawTarget : undefined;
    const labelOverride =
      typeof rec.labelOverride === 'string' && rec.labelOverride.length > 0
        ? rec.labelOverride.slice(0, 64)
        : undefined;
    out.push({
      id: typeof rec.id === 'string' && rec.id ? rec.id : `cr_${i}`,
      field,
      operator,
      value: typeof rec.value === 'string' ? rec.value.slice(0, 48) : String(rec.value ?? '').slice(0, 48),
      color: typeof rec.color === 'string' && rec.color.trim() ? rec.color.trim() : '#38BDF8',
      ...(target ? { target } : {}),
      ...(labelOverride !== undefined ? { labelOverride } : {}),
    });
  }
  return out;
}

export interface BaseDrawingLayer {
  id: string;
  type: DrawingLayerType;
  name: string;
  visible: boolean;
  colorRules?: ColorRule[];
}

export interface TextDrawingLayer extends BaseDrawingLayer {
  type: 'text';
  text: string;
  x: number;
  y: number;
  color: string;
  bgColor: string;
  bgTransparent: boolean;
  padding: number;
  fontSize: number;
  fontStyle: DrawingFontStyle;
  fontWeight: DrawingFontWeight;
}

export interface RectDrawingLayer extends BaseDrawingLayer {
  type: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  fill: boolean;
  fillColor: string;
  thickness: number;
}

export interface CircleDrawingLayer extends BaseDrawingLayer {
  type: 'circle';
  cx: number;
  cy: number;
  r: number;
  color: string;
  fill: boolean;
  fillColor: string;
  thickness: number;
}

export interface LineDrawingLayer extends BaseDrawingLayer {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  thickness: number;
}

export interface FreehandDrawingLayer extends BaseDrawingLayer {
  type: 'freehand';
  points: [number, number][];
  closed: boolean;
  fill: boolean;
  fillColor: string;
  color: string;
  thickness: number;
}

export interface DetectionsDrawingLayer extends BaseDrawingLayer {
  type: 'detections';
  color: string;
  showLabel: boolean;
  fontSize: number;
  thickness: number;
  drawMode: DrawingDetectionMode;
}

export interface KeypointsDrawingLayer extends BaseDrawingLayer {
  type: 'keypoints';
  color: string;
  radius: number;
  drawSkeleton: boolean;
  skeletonPreset: DrawingSkeletonPreset;
  minScore: number;
  lineColor: string;
}

export interface MaskDrawingLayer extends BaseDrawingLayer {
  type: 'mask';
  color: string;
  opacity: number;
  threshold: number;
  drawOutline: boolean;
}

export type DrawingLayer =
  | TextDrawingLayer
  | RectDrawingLayer
  | CircleDrawingLayer
  | LineDrawingLayer
  | FreehandDrawingLayer
  | DetectionsDrawingLayer
  | KeypointsDrawingLayer
  | MaskDrawingLayer;

export interface DrawingSampleContext {
  label?: string;
  value?: number | string | null;
  score?: number | null;
  fps?: number;
  count?: number;
  boxes?: Array<{ x: number; y: number; w: number; h: number; label?: string; score?: number }>;
  keypoints?: Array<{ x: number; y: number; score?: number; label?: string }>;
}

export const DEFAULT_CUSTOM_DRAWING_LAYERS: DrawingLayer[] = [
  {
    id: 'lyr_det',
    type: 'detections',
    name: 'Detection Boxes',
    visible: true,
    color: '#00FF88',
    showLabel: true,
    fontSize: 1,
    thickness: 1,
    drawMode: 'corners',
  },
  {
    id: 'lyr_kpt',
    type: 'keypoints',
    name: 'Keypoints',
    visible: true,
    color: '#38BDF8',
    radius: 3,
    drawSkeleton: true,
    skeletonPreset: 'coco_17',
    minScore: 0.35,
    lineColor: '#38BDF8',
  },
  {
    id: 'lyr_lbl',
    type: 'text',
    name: 'Bound Label',
    visible: true,
    text: '{{label.upper()}} {{value * 100:.0f}}%',
    x: 4,
    y: 4,
    color: '#000000',
    bgColor: '#FFFFFF',
    bgTransparent: false,
    padding: 2,
    fontSize: 1,
    fontStyle: 'mono',
    fontWeight: 'bold',
  },
];

export const DEFAULT_CUSTOM_DRAWING_LAYERS_JSON = JSON.stringify(DEFAULT_CUSTOM_DRAWING_LAYERS);

export function createDrawingLayerId(prefix = 'lyr'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

export function parseCustomDrawingLayers(raw: unknown): DrawingLayer[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return DEFAULT_CUSTOM_DRAWING_LAYERS.map((l) => ({ ...l }));
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return DEFAULT_CUSTOM_DRAWING_LAYERS.map((l) => ({ ...l }));
    }
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx): DrawingLayer | null => {
        const type = String(item.type ?? '');
        const id = typeof item.id === 'string' && item.id ? item.id : `lyr_${idx}`;
        const name = typeof item.name === 'string' && item.name ? item.name : type;
        const visible = item.visible !== false;
        const colorRules = parseColorRules(item.colorRules);
        const ruleProp = colorRules.length > 0 ? { colorRules } : {};
        if (type === 'text') {
          return {
            id,
            type: 'text',
            name,
            visible,
            ...ruleProp,
            text: typeof item.text === 'string' ? item.text : '',
            x: Number.isFinite(Number(item.x)) ? Number(item.x) : 4,
            y: Number.isFinite(Number(item.y)) ? Number(item.y) : 4,
            color: typeof item.color === 'string' ? item.color : '#FFFFFF',
            bgColor: typeof item.bgColor === 'string' ? item.bgColor : '#000000',
            bgTransparent: Boolean(item.bgTransparent),
            padding: Math.max(0, Math.min(12, Number(item.padding ?? 2) || 0)),
            fontSize: Math.max(1, Math.min(5, Math.round(Number(item.fontSize ?? 1) || 1))),
            fontStyle: item.fontStyle === 'sans' || item.fontStyle === 'serif' ? item.fontStyle : 'mono',
            fontWeight: item.fontWeight === 'bold' ? 'bold' : 'normal',
          };
        }
        if (type === 'rect') {
          return {
            id,
            type: 'rect',
            name,
            visible,
            ...ruleProp,
            x: Number(item.x ?? 8) || 0,
            y: Number(item.y ?? 8) || 0,
            w: Math.max(1, Number(item.w ?? 40) || 1),
            h: Math.max(1, Number(item.h ?? 24) || 1),
            color: typeof item.color === 'string' ? item.color : '#00FFFF',
            fill: Boolean(item.fill),
            fillColor: typeof item.fillColor === 'string' ? item.fillColor : '#00FFFF',
            thickness: Math.max(1, Math.min(6, Math.round(Number(item.thickness ?? 1) || 1))),
          };
        }
        if (type === 'circle') {
          return {
            id,
            type: 'circle',
            name,
            visible,
            ...ruleProp,
            cx: Number(item.cx ?? 40) || 0,
            cy: Number(item.cy ?? 40) || 0,
            r: Math.max(1, Number(item.r ?? 14) || 1),
            color: typeof item.color === 'string' ? item.color : '#FACC15',
            fill: Boolean(item.fill),
            fillColor: typeof item.fillColor === 'string' ? item.fillColor : '#FACC15',
            thickness: Math.max(1, Math.min(6, Math.round(Number(item.thickness ?? 1) || 1))),
          };
        }
        if (type === 'line') {
          return {
            id,
            type: 'line',
            name,
            visible,
            ...ruleProp,
            x1: Number(item.x1 ?? 8) || 0,
            y1: Number(item.y1 ?? 40) || 0,
            x2: Number(item.x2 ?? 80) || 0,
            y2: Number(item.y2 ?? 40) || 0,
            color: typeof item.color === 'string' ? item.color : '#FFFFFF',
            thickness: Math.max(1, Math.min(6, Math.round(Number(item.thickness ?? 1) || 1))),
          };
        }
        if (type === 'freehand') {
          const ptsRaw = Array.isArray(item.points) ? item.points : [];
          const points: [number, number][] = ptsRaw
            .filter((p): p is unknown[] => Array.isArray(p) && p.length >= 2)
            .map((p) => [Math.round(Number(p[0]) || 0), Math.round(Number(p[1]) || 0)]);
          return {
            id,
            type: 'freehand',
            name,
            visible,
            ...ruleProp,
            points,
            closed: Boolean(item.closed),
            fill: Boolean(item.fill),
            fillColor: typeof item.fillColor === 'string' ? item.fillColor : '#FACC15',
            color: typeof item.color === 'string' ? item.color : '#FACC15',
            thickness: Math.max(1, Math.min(6, Math.round(Number(item.thickness ?? 1) || 1))),
          };
        }
        if (type === 'detections') {
          const mode = item.drawMode === 'corners' || item.drawMode === 'center' ? item.drawMode : 'box';
          return {
            id,
            type: 'detections',
            name,
            visible,
            ...ruleProp,
            color: typeof item.color === 'string' ? item.color : '#00FF88',
            showLabel: item.showLabel !== false,
            fontSize: Math.max(1, Math.min(4, Math.round(Number(item.fontSize ?? 1) || 1))),
            thickness: Math.max(1, Math.min(5, Math.round(Number(item.thickness ?? 1) || 1))),
            drawMode: mode,
          };
        }
        if (type === 'keypoints') {
          const rawPreset = String(item.skeletonPreset ?? 'coco_17');
          const skeletonPreset: DrawingSkeletonPreset =
            rawPreset === 'upper_body_7' ||
            rawPreset === 'full_body_13' ||
            rawPreset === 'hand_5' ||
            rawPreset === 'sequential'
              ? rawPreset
              : 'coco_17';
          const rawMinScore = Number(item.minScore ?? 0.35);
          return {
            id,
            type: 'keypoints',
            name,
            visible,
            ...ruleProp,
            color: typeof item.color === 'string' ? item.color : '#38BDF8',
            radius: Math.max(1, Math.min(10, Math.round(Number(item.radius ?? 3) || 3))),
            drawSkeleton: item.drawSkeleton !== false,
            skeletonPreset,
            minScore: Number.isFinite(rawMinScore) ? Math.max(0, Math.min(1, rawMinScore)) : 0.35,
            lineColor: typeof item.lineColor === 'string' ? item.lineColor : '#38BDF8',
          };
        }
        if (type === 'mask') {
          const rawOpacity = Number(item.opacity ?? 0.45);
          const rawThreshold = Number(item.threshold ?? 128);
          return {
            id,
            type: 'mask',
            name,
            visible,
            ...ruleProp,
            color: typeof item.color === 'string' ? item.color : '#22D3EE',
            opacity: Number.isFinite(rawOpacity) ? Math.max(0, Math.min(1, rawOpacity)) : 0.45,
            threshold: Number.isFinite(rawThreshold) ? Math.max(1, Math.min(255, Math.round(rawThreshold))) : 128,
            drawOutline: item.drawOutline !== false,
          };
        }
        return null;
      })
      .filter((x): x is DrawingLayer => x !== null);
  } catch {
    return DEFAULT_CUSTOM_DRAWING_LAYERS.map((l) => ({ ...l }));
  }
}

export function serializeCustomDrawingLayers(layers: DrawingLayer[]): string {
  return JSON.stringify(layers);
}

// ============================================================================
// Safe Expression Validation & Dual-Target Evaluation (Preview + MicroPython)
// ============================================================================

const ALLOWED_IDENTIFIERS = new Set([
  'label',
  'value',
  'score',
  'pct',
  'w',
  'h',
  'area',
  'x',
  'y',
  'cx',
  'cy',
  'fps',
  'count',
  'boxes',
  'keypoints',
  'frame',
  'round',
  'abs',
  'int',
  'float',
  'str',
  'len',
  'min',
  'max',
  'upper',
  'lower',
  'strip',
  'True',
  'False',
]);

export function sanitizeTemplateExpression(exprRaw: string): string | null {
  const expr = exprRaw.trim();
  if (!expr || expr.length > 100) return null;
  if (/[\r\n;#\\`'"{}]/.test(expr)) return null;
  if (/[^\x20-\x7E]/.test(expr)) return null;
  if (/__|\b(import|exec|eval|open|lambda|def|class|del|raise|yield|while|for)\b/.test(expr)) {
    return null;
  }

  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return null;
    }
  }
  if (depth !== 0) return null;

  // Allow safe chars only
  if (!/^[a-zA-Z0-9_.\s+\-*/%(),<>=!]+$/.test(expr)) return null;

  // Check every identifier / attribute name against whitelist
  const tokens = expr.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  for (const tok of tokens) {
    if (!ALLOWED_IDENTIFIERS.has(tok)) return null;
  }
  return expr;
}

function splitExprAndFormat(raw: string): { expr: string; fmt: string | null } {
  // Support `{{value * 100:.1f}}` or `{{value * 100 | .1f}}`
  const pipeIdx = raw.lastIndexOf('|');
  if (pipeIdx > 0) {
    const e = raw.slice(0, pipeIdx).trim();
    const f = raw.slice(pipeIdx + 1).trim();
    if (/^\.?\d*[fFdDsS]$/.test(f)) return { expr: e, fmt: f };
  }
  const colonIdx = raw.lastIndexOf(':');
  if (colonIdx > 0) {
    const e = raw.slice(0, colonIdx).trim();
    const f = raw.slice(colonIdx + 1).trim();
    if (/^\.?\d*[fFdDsS]$/.test(f)) return { expr: e, fmt: f };
  }
  return { expr: raw.trim(), fmt: null };
}

function pyQuote(s: string): string {
  return JSON.stringify(s);
}

/**
 * Compiles a text template containing `{{expr}}` / `{{expr:.1f}}` into a safe
 * MicroPython expression using local variables:
 *   label (str), value (float), score (float), fps (float), count (int), boxes (list), keypoints (list), frame (int)
 */
export function compileTemplateToMicroPython(
  template: string,
  varMap?: Partial<ColorRuleMicroPythonVars>
): string {
  const parts: string[] = [];
  const regex = /\{\{([^}]+)\}\}/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const rewriteVars = (expr: string): string => {
    if (!varMap) return expr;
    return expr.replace(/\.?[a-zA-Z_][a-zA-Z0-9_]*/g, (tok) => {
      if (tok.startsWith('.')) return tok;
      const mapped = varMap[tok as keyof ColorRuleMicroPythonVars];
      return mapped ?? tok;
    });
  };

  while ((match = regex.exec(template)) !== null) {
    if (match.index > lastIdx) {
      parts.push(pyQuote(template.slice(lastIdx, match.index)));
    }
    const { expr, fmt } = splitExprAndFormat(match[1]);
    const safeExpr = sanitizeTemplateExpression(expr);
    if (!safeExpr) {
      parts.push(pyQuote(match[0]));
    } else {
      const mapped = rewriteVars(safeExpr);
      if (fmt) {
        parts.push(`("%${fmt}" % (${mapped}))`);
      } else {
        parts.push(`str(${mapped})`);
      }
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < template.length) {
    parts.push(pyQuote(template.slice(lastIdx)));
  }

  if (parts.length === 0) return '""';
  return parts.join(' + ');
}

type ExprToken =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma' }
  | { type: 'dot' };

function tokenizeSafeExpr(expr: string): ExprToken[] | null {
  const tokens: ExprToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j++;
      tokens.push({ type: 'id', value: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'dot' });
      i++;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '//' || two === '<=' || two === '>=' || two === '==' || two === '!=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    return null;
  }
  return tokens;
}

function evalSafePreviewExpr(expr: string, ctx: Required<DrawingSampleContext>): unknown {
  const safe = sanitizeTemplateExpression(expr);
  if (!safe) return '';
  const tokens = tokenizeSafeExpr(safe);
  if (!tokens || tokens.length === 0) return '';

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const firstBox = ctx.boxes[0];
  const rawScore = Number(ctx.score ?? ctx.value) || 0;
  const vars: Record<string, unknown> = {
    label: ctx.label,
    value: Number(ctx.value) || 0,
    score: rawScore > 1 ? rawScore / 100 : rawScore,
    pct: rawScore > 1 ? rawScore : rawScore * 100,
    w: firstBox ? firstBox.w : 0,
    h: firstBox ? firstBox.h : 0,
    area: firstBox ? firstBox.w * firstBox.h : 0,
    x: firstBox ? firstBox.x : 0,
    y: firstBox ? firstBox.y : 0,
    cx: firstBox ? firstBox.x + firstBox.w / 2 : 0,
    cy: firstBox ? firstBox.y + firstBox.h / 2 : 0,
    fps: Number(ctx.fps) || 0,
    count: Number(ctx.count) || 0,
    boxes: ctx.boxes,
    keypoints: ctx.keypoints,
    frame: 1,
    True: true,
    False: false,
  };

  const fns: Record<string, (...args: unknown[]) => unknown> = {
    round: (n, d = 0) => {
      const f = Math.pow(10, Math.max(0, Math.min(6, Number(d) || 0)));
      return Math.round((Number(n) || 0) * f) / f;
    },
    abs: (n) => Math.abs(Number(n) || 0),
    int: (n) => Math.trunc(Number(n) || 0),
    float: (n) => Number(n) || 0,
    str: (v) => String(v ?? ''),
    len: (v) => (typeof v === 'string' || Array.isArray(v) ? v.length : 0),
    min: (...args) => Math.min(...args.map((a) => Number(a) || 0)),
    max: (...args) => Math.max(...args.map((a) => Number(a) || 0)),
  };

  const peekOp = (): string | null => {
    const t = peek();
    return t && t.type === 'op' ? t.value : null;
  };
  const peekParen = (): '(' | ')' | null => {
    const t = peek();
    return t && t.type === 'paren' ? t.value : null;
  };

  const parseComparison = (): unknown => {
    let left = parseAddSub();
    while (true) {
      const op = peekOp();
      if (!op || !['<', '<=', '>', '>=', '==', '!='].includes(op)) break;
      consume();
      const right = parseAddSub();
      if (op === '<') left = Number(left) < Number(right);
      else if (op === '<=') left = Number(left) <= Number(right);
      else if (op === '>') left = Number(left) > Number(right);
      else if (op === '>=') left = Number(left) >= Number(right);
      else if (op === '==') left = left === right;
      else if (op === '!=') left = left !== right;
    }
    return left;
  };

  const parseAddSub = (): unknown => {
    let left = parseMulDiv();
    while (true) {
      const op = peekOp();
      if (op !== '+' && op !== '-') break;
      consume();
      const right = parseMulDiv();
      if (op === '+') {
        left = typeof left === 'string' || typeof right === 'string'
          ? `${String(left ?? '')}${String(right ?? '')}`
          : (Number(left) || 0) + (Number(right) || 0);
      } else {
        left = (Number(left) || 0) - (Number(right) || 0);
      }
    }
    return left;
  };

  const parseMulDiv = (): unknown => {
    let left = parseUnary();
    while (true) {
      const op = peekOp();
      if (!op || !['*', '/', '//', '%'].includes(op)) break;
      consume();
      const right = parseUnary();
      const l = Number(left) || 0;
      const r = Number(right) || 0;
      if (op === '*') left = l * r;
      else if (op === '/') left = r === 0 ? 0 : l / r;
      else if (op === '//') left = r === 0 ? 0 : Math.floor(l / r);
      else if (op === '%') left = r === 0 ? 0 : l % r;
    }
    return left;
  };

  const parseUnary = (): unknown => {
    const op = peekOp();
    if (op === '+' || op === '-') {
      consume();
      const val = Number(parseUnary()) || 0;
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): unknown => {
    const tok = peek();
    if (!tok) return '';
    let val: unknown;
    if (tok.type === 'num') {
      consume();
      val = tok.value;
    } else if (tok.type === 'paren' && tok.value === '(') {
      consume();
      val = parseComparison();
      if (peekParen() === ')') consume();
    } else if (tok.type === 'id') {
      consume();
      if (peekParen() === '(' && Object.prototype.hasOwnProperty.call(fns, tok.value)) {
        consume();
        const args: unknown[] = [];
        while (peek() && peekParen() !== ')') {
          args.push(parseComparison());
          if (peek()?.type === 'comma') consume();
          else break;
        }
        if (peekParen() === ')') consume();
        val = fns[tok.value](...args);
      } else if (Object.prototype.hasOwnProperty.call(vars, tok.value)) {
        val = vars[tok.value];
      } else {
        return '';
      }
    } else {
      return '';
    }

    // Chained safe string methods: .upper(), .lower(), .strip()
    while (peek()?.type === 'dot') {
      consume();
      const method = peek();
      if (!method || method.type !== 'id') break;
      consume();
      if (peekParen() === '(') {
        consume();
        if (peekParen() === ')') consume();
        const s = String(val ?? '');
        if (method.value === 'upper') val = s.toUpperCase();
        else if (method.value === 'lower') val = s.toLowerCase();
        else if (method.value === 'strip') val = s.trim();
      }
    }
    return val;
  };

  try {
    const result = parseComparison();
    if (pos !== tokens.length) return '';
    return result;
  } catch {
    return '';
  }
}

export function evaluateTemplatePreview(
  template: string,
  partialCtx?: DrawingSampleContext
): string {
  const ctx: Required<DrawingSampleContext> = {
    label: partialCtx?.label !== undefined ? String(partialCtx.label) : '',
    value: partialCtx?.value !== undefined && partialCtx.value !== null ? partialCtx.value : 0,
    score: partialCtx?.score !== undefined && partialCtx.score !== null ? partialCtx.score : 0,
    fps: partialCtx?.fps ?? 0,
    count: partialCtx?.count ?? (partialCtx?.boxes?.length ?? 0),
    boxes: partialCtx?.boxes ?? [],
    keypoints: partialCtx?.keypoints ?? [],
  };

  return template.replace(/\{\{([^}]+)\}\}/g, (_, raw) => {
    const { expr, fmt } = splitExprAndFormat(String(raw));
    const val = evalSafePreviewExpr(expr, ctx);
    if (fmt && typeof val === 'number' && Number.isFinite(val)) {
      const m = fmt.match(/^\.?(\d*)([fFdD])$/);
      if (m) {
        if (m[2] === 'd' || m[2] === 'D') return String(Math.round(val));
        const decimals = m[1] === '' ? 2 : Math.min(6, Number(m[1]));
        return val.toFixed(decimals);
      }
    }
    return String(val ?? '');
  });
}

// ============================================================================
// Shared Color Helper & Canvas 2D Preview Renderer
// ============================================================================

export interface ColorRuleEvalContext {
  label: string;
  score: number;
  pct: number;
  value: number;
  w: number;
  h: number;
  area: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
  count: number;
  fps: number;
}

export function ruleMatchesTarget(
  rule: ColorRule,
  layerType: DrawingLayerType,
  wantedTarget: 'box' | 'text' | 'bg' | 'label' | 'primary'
): boolean {
  if (wantedTarget === 'label') {
    return (layerType === 'detections' || layerType === 'text') && rule.target === 'label';
  }
  if (rule.target === 'label') return false;
  if (wantedTarget === 'primary') return true;
  if (layerType === 'detections') {
    const t = rule.target ?? 'both';
    return t === 'both' || t === wantedTarget;
  }
  if (layerType === 'text') {
    const t = rule.target ?? 'text';
    return t === wantedTarget;
  }
  return true;
}

export function evaluateColorRulePreview(rule: ColorRule, ctx: ColorRuleEvalContext): boolean {
  if (isColorRuleTextField(rule.field)) {
    const left = String(ctx.label ?? '').trim().toLowerCase();
    const right = String(rule.value ?? '').trim().toLowerCase();
    if (rule.operator === '==') return left === right;
    if (rule.operator === '!=') return left !== right;
    if (rule.operator === 'contains') return right.length > 0 && left.includes(right);
    if (rule.operator === 'starts_with') return right.length > 0 && left.startsWith(right);
    return false;
  }
  const left = Number(ctx[rule.field]) || 0;
  const right = Number(String(rule.value ?? '').replace(',', '.'));
  if (!Number.isFinite(right)) return false;
  if (rule.operator === '==') return Math.abs(left - right) < 1e-6;
  if (rule.operator === '!=') return Math.abs(left - right) >= 1e-6;
  if (rule.operator === '>') return left > right;
  if (rule.operator === '>=') return left >= right;
  if (rule.operator === '<') return left < right;
  if (rule.operator === '<=') return left <= right;
  return false;
}

export function resolveColorWithRulesPreview(
  rules: ColorRule[] | undefined,
  layerType: DrawingLayerType,
  wantedTarget: 'box' | 'text' | 'bg' | 'primary',
  baseHex: string,
  ctx: ColorRuleEvalContext
): string {
  if (!rules || rules.length === 0) return baseHex;
  for (const rule of rules) {
    if (!ruleMatchesTarget(rule, layerType, wantedTarget)) continue;
    if (evaluateColorRulePreview(rule, ctx)) {
      return resolveDrawingHex(rule.color, baseHex);
    }
  }
  return baseHex;
}

export interface ColorRuleMicroPythonVars {
  label: string;
  score: string;
  pct: string;
  value: string;
  w: string;
  h: string;
  area: string;
  x: string;
  y: string;
  cx: string;
  cy: string;
  count: string;
  fps: string;
}

function buildMicroPythonRuleCondition(
  rule: ColorRule,
  vars: ColorRuleMicroPythonVars
): string {
  if (isColorRuleTextField(rule.field)) {
    const lit = pyQuote(String(rule.value ?? '').trim().toLowerCase());
    const lv = `str(${vars.label}).strip().lower()`;
    if (rule.operator === '==') return `${lv} == ${lit}`;
    if (rule.operator === '!=') return `${lv} != ${lit}`;
    if (rule.operator === 'contains') return `(${lit} != "" and ${lit} in ${lv})`;
    if (rule.operator === 'starts_with') return `(${lit} != "" and ${lv}.startswith(${lit}))`;
    return '';
  }
  const numVal = Number(String(rule.value ?? '').replace(',', '.'));
  if (!Number.isFinite(numVal)) return '';
  const lhs = vars[rule.field];
  const rhs = String(numVal);
  if (rule.operator === '==') return `abs(float(${lhs}) - ${rhs}) < 1e-4`;
  if (rule.operator === '!=') return `abs(float(${lhs}) - ${rhs}) >= 1e-4`;
  if (rule.operator === '>' || rule.operator === '>=' || rule.operator === '<' || rule.operator === '<=') {
    return `float(${lhs}) ${rule.operator} ${rhs}`;
  }
  return '';
}

export function resolveLabelOverridePreview(
  rules: ColorRule[] | undefined,
  layerType: DrawingLayerType,
  evalCtx: ColorRuleEvalContext,
  sampleCtx?: DrawingSampleContext
): string | null {
  if (!rules || rules.length === 0) return null;
  const tplCtx: DrawingSampleContext = {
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
    keypoints: sampleCtx?.keypoints ?? [],
  };
  for (const rule of rules) {
    if (!ruleMatchesTarget(rule, layerType, 'label')) continue;
    if (evaluateColorRulePreview(rule, evalCtx)) {
      return evaluateTemplatePreview(rule.labelOverride ?? '', tplCtx);
    }
  }
  return null;
}

/**
 * Compiles a layer's colorRules list into safe `if/elif/else` MicroPython statements
 * assigning an `(r, g, b)` tuple to `targetVar`.
 */
export function compileColorRulesToMicroPython(
  rules: ColorRule[] | undefined,
  layerType: DrawingLayerType,
  wantedTarget: 'box' | 'text' | 'bg' | 'primary',
  baseRgb: [number, number, number],
  targetVar: string,
  vars: ColorRuleMicroPythonVars,
  indent: string
): string[] {
  const baseTuple = `(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]})`;
  const active = (rules ?? []).filter((r) => ruleMatchesTarget(r, layerType, wantedTarget));
  if (active.length === 0) {
    return [`${indent}${targetVar} = ${baseTuple}`];
  }
  const lines: string[] = [];
  let emitted = 0;
  for (const rule of active) {
    const cond = buildMicroPythonRuleCondition(rule, vars);
    if (!cond) continue;
    const [rr, rg, rb] = resolveDrawingRgbTuple(rule.color, baseRgb);
    lines.push(`${indent}${emitted === 0 ? 'if' : 'elif'} ${cond}:`);
    lines.push(`${indent}    ${targetVar} = (${rr}, ${rg}, ${rb})`);
    emitted++;
  }
  if (emitted === 0) {
    return [`${indent}${targetVar} = ${baseTuple}`];
  }
  lines.push(`${indent}else:`);
  lines.push(`${indent}    ${targetVar} = ${baseTuple}`);
  return lines;
}

/**
 * Compiles a layer's `target === 'label'` rules into safe `if/elif/else` MicroPython
 * statements assigning the formatted override string (or `fallbackLines`) to `targetVar`.
 */
export function compileLabelOverrideRulesToMicroPython(
  rules: ColorRule[] | undefined,
  layerType: DrawingLayerType,
  targetVar: string,
  vars: ColorRuleMicroPythonVars,
  fallbackExpr: string,
  indent: string,
  maxLen = 48
): string[] {
  const active = (rules ?? []).filter((r) => ruleMatchesTarget(r, layerType, 'label'));
  const varMap: Partial<Record<string, string>> = {
    label: vars.label,
    score: vars.score,
    pct: vars.pct,
    value: vars.value,
    w: vars.w,
    h: vars.h,
    area: vars.area,
    x: vars.x,
    y: vars.y,
    cx: vars.cx,
    cy: vars.cy,
    count: vars.count,
    fps: vars.fps,
  };
  const lines: string[] = [];
  let emitted = 0;
  for (const rule of active) {
    const cond = buildMicroPythonRuleCondition(rule, vars);
    if (!cond) continue;
    const expr = compileTemplateToMicroPython(rule.labelOverride ?? '', varMap);
    lines.push(`${indent}${emitted === 0 ? 'if' : 'elif'} ${cond}:`);
    lines.push(`${indent}    try:`);
    lines.push(`${indent}        ${targetVar} = str(${expr})[:${maxLen}]`);
    lines.push(`${indent}    except Exception:`);
    lines.push(`${indent}        ${targetVar} = ""`);
    emitted++;
  }
  if (emitted === 0) {
    return [
      `${indent}try:`,
      `${indent}    ${targetVar} = str(${fallbackExpr})[:${maxLen}]`,
      `${indent}except Exception:`,
      `${indent}    ${targetVar} = ""`,
    ];
  }
  lines.push(`${indent}else:`);
  lines.push(`${indent}    try:`);
  lines.push(`${indent}        ${targetVar} = str(${fallbackExpr})[:${maxLen}]`);
  lines.push(`${indent}    except Exception:`);
  lines.push(`${indent}        ${targetVar} = ""`);
  return lines;
}

export function resolveDrawingHex(input: string | undefined, fallback: string): string {
  return resolveLcdHexColor(input, fallback);
}

export function resolveDrawingRgbTuple(
  input: string | undefined,
  fallback: [number, number, number]
): [number, number, number] {
  return resolveLcdRgbTuple(input, fallback);
}

function resolveCanvasFontFamily(style: DrawingFontStyle): string {
  if (style === 'sans') return 'Inter, system-ui, sans-serif';
  if (style === 'serif') return 'Georgia, "Times New Roman", serif';
  return '"JetBrains Mono", ui-monospace, monospace';
}

export function renderCustomDrawingLayers(
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  destW: number,
  destH: number,
  layers: DrawingLayer[],
  options?: {
    sampleCtx?: DrawingSampleContext;
    selectedLayerId?: string | null;
    drawSampleWhenEmpty?: boolean;
  }
): void {
  const sx = destW / Math.max(1, logicalW);
  const sy = destH / Math.max(1, logicalH);
  const avgScale = (sx + sy) / 2;
  const useSample = Boolean(options?.drawSampleWhenEmpty);
  const sampleCtx: Required<DrawingSampleContext> = {
    label: options?.sampleCtx?.label !== undefined ? options.sampleCtx.label : (useSample ? 'Red' : ''),
    value: options?.sampleCtx?.value !== undefined ? options.sampleCtx.value : (useSample ? 0.934 : 0),
    score: options?.sampleCtx?.score !== undefined ? options.sampleCtx.score : (useSample ? 0.934 : 0),
    fps: options?.sampleCtx?.fps !== undefined ? options.sampleCtx.fps : (useSample ? 24.5 : 0),
    count: options?.sampleCtx?.count ?? (options?.sampleCtx?.boxes?.length ?? (useSample ? 1 : 0)),
    boxes:
      options?.sampleCtx?.boxes ??
      (options?.drawSampleWhenEmpty
        ? [{
            x: Math.round(logicalW * 0.22),
            y: Math.round(logicalH * 0.22),
            w: Math.round(logicalW * 0.42),
            h: Math.round(logicalH * 0.54),
            label: options?.sampleCtx?.label !== undefined ? options.sampleCtx.label : 'Red',
            score: typeof options?.sampleCtx?.score === 'number' ? options.sampleCtx.score : 0.93,
          }]
        : []),
    keypoints:
      options?.sampleCtx?.keypoints ??
      (options?.drawSampleWhenEmpty
        ? [
            { x: Math.round(logicalW * 0.36), y: Math.round(logicalH * 0.36) },
            { x: Math.round(logicalW * 0.54), y: Math.round(logicalH * 0.36) },
            { x: Math.round(logicalW * 0.45), y: Math.round(logicalH * 0.56) },
          ]
        : []),
  };

  const firstBox = sampleCtx.boxes[0];
  const baseScoreNum = Number(sampleCtx.score ?? sampleCtx.value) || 0;
  const baseLayerCtx: ColorRuleEvalContext = {
    label: String(sampleCtx.label ?? ''),
    score: baseScoreNum > 1 ? baseScoreNum / 100 : baseScoreNum,
    pct: baseScoreNum > 1 ? baseScoreNum : baseScoreNum * 100,
    value: Number(sampleCtx.value) || 0,
    w: firstBox ? firstBox.w : 0,
    h: firstBox ? firstBox.h : 0,
    area: firstBox ? firstBox.w * firstBox.h : 0,
    x: firstBox ? firstBox.x : 0,
    y: firstBox ? firstBox.y : 0,
    cx: firstBox ? firstBox.x + firstBox.w / 2 : 0,
    cy: firstBox ? firstBox.y + firstBox.h / 2 : 0,
    count: sampleCtx.count ?? sampleCtx.boxes.length,
    fps: sampleCtx.fps ?? 0,
  };

  for (const layer of layers) {
    if (!layer.visible) continue;
    const isSelected = options?.selectedLayerId === layer.id;

    if (layer.type === 'rect') {
      const rx = layer.x * sx;
      const ry = layer.y * sy;
      const rw = layer.w * sx;
      const rh = layer.h * sy;
      const strokeHex = resolveColorWithRulesPreview(layer.colorRules, 'rect', 'primary', resolveDrawingHex(layer.color, '#00FFFF'), baseLayerCtx);
      const fillHex = resolveColorWithRulesPreview(layer.colorRules, 'rect', 'primary', resolveDrawingHex(layer.fillColor, '#00FFFF'), baseLayerCtx);
      if (layer.fill) {
        ctx.fillStyle = fillHex;
        ctx.fillRect(rx, ry, rw, rh);
      }
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = Math.max(1, layer.thickness * avgScale);
      ctx.strokeRect(rx, ry, rw, rh);
      if (isSelected) {
        ctx.save();
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx - 2, ry - 2, rw + 4, rh + 4);
        ctx.restore();
      }
    } else if (layer.type === 'circle') {
      const cx = layer.cx * sx;
      const cy = layer.cy * sy;
      const r = Math.max(1, layer.r * avgScale);
      const strokeHex = resolveColorWithRulesPreview(layer.colorRules, 'circle', 'primary', resolveDrawingHex(layer.color, '#FACC15'), baseLayerCtx);
      const fillHex = resolveColorWithRulesPreview(layer.colorRules, 'circle', 'primary', resolveDrawingHex(layer.fillColor, '#FACC15'), baseLayerCtx);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      if (layer.fill) {
        ctx.fillStyle = fillHex;
        ctx.fill();
      }
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = Math.max(1, layer.thickness * avgScale);
      ctx.stroke();
      if (isSelected) {
        ctx.save();
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - r - 2, cy - r - 2, r * 2 + 4, r * 2 + 4);
        ctx.restore();
      }
    } else if (layer.type === 'line') {
      const strokeHex = resolveColorWithRulesPreview(layer.colorRules, 'line', 'primary', resolveDrawingHex(layer.color, '#FFFFFF'), baseLayerCtx);
      ctx.beginPath();
      ctx.moveTo(layer.x1 * sx, layer.y1 * sy);
      ctx.lineTo(layer.x2 * sx, layer.y2 * sy);
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = Math.max(1, layer.thickness * avgScale);
      ctx.lineCap = 'round';
      ctx.stroke();
      if (isSelected) {
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(layer.x1 * sx - 2.5, layer.y1 * sy - 2.5, 5, 5);
        ctx.fillRect(layer.x2 * sx - 2.5, layer.y2 * sy - 2.5, 5, 5);
      }
    } else if (layer.type === 'freehand' && layer.points.length >= 2) {
      const strokeHex = resolveColorWithRulesPreview(layer.colorRules, 'freehand', 'primary', resolveDrawingHex(layer.color, '#FACC15'), baseLayerCtx);
      const fillHex = resolveColorWithRulesPreview(layer.colorRules, 'freehand', 'primary', resolveDrawingHex(layer.fillColor, '#FACC15'), baseLayerCtx);
      ctx.beginPath();
      ctx.moveTo(layer.points[0][0] * sx, layer.points[0][1] * sy);
      for (let i = 1; i < layer.points.length; i++) {
        ctx.lineTo(layer.points[i][0] * sx, layer.points[i][1] * sy);
      }
      if (layer.closed) ctx.closePath();
      if (layer.closed && layer.fill) {
        ctx.fillStyle = fillHex;
        ctx.fill();
      }
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = Math.max(1, layer.thickness * avgScale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    } else if (layer.type === 'detections') {
      const baseCol = resolveDrawingHex(layer.color, '#00FF88');
      ctx.lineWidth = Math.max(1, layer.thickness * avgScale);
      for (const b of sampleCtx.boxes) {
        const bScore = b.score !== undefined ? Number(b.score) : baseLayerCtx.score;
        const boxCtx: ColorRuleEvalContext = {
          ...baseLayerCtx,
          label: b.label !== undefined ? String(b.label) : baseLayerCtx.label,
          score: bScore > 1 ? bScore / 100 : bScore,
          pct: bScore > 1 ? bScore : bScore * 100,
          w: b.w,
          h: b.h,
          area: b.w * b.h,
          x: b.x,
          y: b.y,
          cx: b.x + b.w / 2,
          cy: b.y + b.h / 2,
        };
        const boxCol = resolveColorWithRulesPreview(layer.colorRules, 'detections', 'box', baseCol, boxCtx);
        const textCol = resolveColorWithRulesPreview(layer.colorRules, 'detections', 'text', baseCol, boxCtx);
        const bx = b.x * sx;
        const by = b.y * sy;
        const bw = b.w * sx;
        const bh = b.h * sy;
        ctx.strokeStyle = boxCol;
        if (layer.drawMode === 'box') {
          ctx.strokeRect(bx, by, bw, bh);
        } else if (layer.drawMode === 'corners') {
          const cl = Math.max(4, Math.min(bw, bh) / 4);
          ctx.beginPath();
          ctx.moveTo(bx, by + cl); ctx.lineTo(bx, by); ctx.lineTo(bx + cl, by);
          ctx.moveTo(bx + bw - cl, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cl);
          ctx.moveTo(bx, by + bh - cl); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + cl, by + bh);
          ctx.moveTo(bx + bw - cl, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - cl);
          ctx.stroke();
        } else {
          const cx = bx + bw / 2;
          const cy = by + bh / 2;
          const r = Math.max(3, 5 * avgScale);
          ctx.beginPath();
          ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
          ctx.stroke();
        }
        if (layer.showLabel) {
          const overrideTag = resolveLabelOverridePreview(layer.colorRules, 'detections', boxCtx, sampleCtx);
          const tag =
            overrideTag !== null
              ? overrideTag
              : b.label
              ? b.score !== undefined
                ? `${b.label} ${Math.round(boxCtx.pct)}%`
                : b.label
              : '';
          if (tag) {
            const pxSize = Math.max(7, Math.round(9 * layer.fontSize * avgScale));
            ctx.font = `600 ${pxSize}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = textCol;
            ctx.fillText(tag, bx, Math.max(pxSize, by - 2));
          }
        }
      }
    } else if (layer.type === 'keypoints') {
      const kCol = resolveColorWithRulesPreview(layer.colorRules, 'keypoints', 'primary', resolveDrawingHex(layer.color, '#38BDF8'), baseLayerCtx);
      const lCol = resolveColorWithRulesPreview(layer.colorRules, 'keypoints', 'primary', resolveDrawingHex(layer.lineColor, kCol), baseLayerCtx);
      const pts = sampleCtx.keypoints;
      const isValid = (idx: number) =>
        idx >= 0 && idx < pts.length && (pts[idx].score ?? 1) >= layer.minScore;
      if (layer.drawSkeleton && pts.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = lCol;
        ctx.lineWidth = Math.max(1, avgScale);
        if (layer.skeletonPreset !== 'sequential' && pts.length >= 5) {
          const edges = POSE_SKELETON_EDGES[layer.skeletonPreset] ?? POSE_SKELETON_EDGES.coco_17;
          for (const [a, b] of edges) {
            if (isValid(a) && isValid(b)) {
              ctx.moveTo(pts[a].x * sx, pts[a].y * sy);
              ctx.lineTo(pts[b].x * sx, pts[b].y * sy);
            }
          }
        } else {
          for (let i = 0; i < pts.length - 1; i++) {
            if (isValid(i) && isValid(i + 1)) {
              ctx.moveTo(pts[i].x * sx, pts[i].y * sy);
              ctx.lineTo(pts[i + 1].x * sx, pts[i + 1].y * sy);
            }
          }
        }
        ctx.stroke();
      }
      ctx.fillStyle = kCol;
      for (let i = 0; i < pts.length; i++) {
        if (!isValid(i)) continue;
        const kp = pts[i];
        ctx.beginPath();
        ctx.arc(kp.x * sx, kp.y * sy, Math.max(1.5, layer.radius * avgScale), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (layer.type === 'mask') {
      if (useSample) {
        const mCol = resolveColorWithRulesPreview(layer.colorRules, 'mask', 'primary', resolveDrawingHex(layer.color, '#22D3EE'), baseLayerCtx);
        const mx = Math.round(logicalW * 0.28) * sx;
        const my = Math.round(logicalH * 0.26) * sy;
        const mw = Math.round(logicalW * 0.34) * sx;
        const mh = Math.round(logicalH * 0.44) * sy;
        ctx.save();
        ctx.globalAlpha = Math.max(0.08, Math.min(0.85, layer.opacity));
        ctx.fillStyle = mCol;
        ctx.fillRect(mx, my, mw, mh);
        ctx.restore();
        if (layer.drawOutline) {
          ctx.strokeStyle = mCol;
          ctx.lineWidth = Math.max(1, avgScale);
          ctx.strokeRect(mx, my, mw, mh);
        }
      }
    } else if (layer.type === 'text') {
      const overrideText = resolveLabelOverridePreview(layer.colorRules, 'text', baseLayerCtx, sampleCtx);
      const rendered = overrideText !== null ? overrideText : evaluateTemplatePreview(layer.text, sampleCtx);
      const pxSize = Math.max(6, Math.round(9 * layer.fontSize * avgScale));
      const pad = layer.padding * avgScale;
      const lineH = Math.round(pxSize * 1.25);
      const textCol = resolveColorWithRulesPreview(layer.colorRules, 'text', 'text', resolveDrawingHex(layer.color, '#FFFFFF'), baseLayerCtx);
      const bgCol = resolveColorWithRulesPreview(layer.colorRules, 'text', 'bg', resolveDrawingHex(layer.bgColor, '#000000'), baseLayerCtx);
      ctx.font = `${layer.fontWeight === 'bold' ? '700' : '400'} ${pxSize}px ${resolveCanvasFontFamily(layer.fontStyle)}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lines = rendered.split(/\\n|\r?\n/).slice(0, 6);
      const tx = layer.x * sx;
      lines.forEach((ln, idx) => {
        const ty = layer.y * sy + idx * lineH;
        const tw = Math.ceil(ctx.measureText(ln).width);
        if (!layer.bgTransparent) {
          ctx.fillStyle = bgCol;
          ctx.fillRect(tx - pad, ty - pad * 0.5, tw + pad * 2, lineH + pad * 0.2);
        }
        ctx.fillStyle = textCol;
        ctx.fillText(ln, tx, ty);
        if (isSelected) {
          ctx.save();
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 1;
          ctx.strokeRect(tx - pad - 1, ty - pad * 0.5 - 1, tw + pad * 2 + 2, lineH + pad * 0.2 + 2);
          ctx.restore();
        }
      });
    }
  }
}
