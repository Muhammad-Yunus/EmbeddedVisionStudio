import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Trash2,
  Plug,
  MousePointerClick,
} from 'lucide-react';
import {
  FlowEdge,
  FlowNode,
  GraphProblem,
  NodeThemeColor,
  Stm32PinConfig,
} from '../types/studio';
import {
  getNumericParamConstraint,
  getParamSelectSpec,
  getPinOptionsForNode,
  SelectOption,
} from '../data/blockParamSchemas';

interface BlockPropertiesPanelProps {
  node: FlowNode | null;
  edges: FlowEdge[];
  pins: Stm32PinConfig[];
  pinLiveValues: Record<string, string>;
  problems: GraphProblem[];
  onUpdateNodeParam: (nodeId: string, key: string, value: string | number | boolean) => void;
  onToggleSinglePreview: (nodeId: string) => void;
  onInspectNodeCode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onSelectNode: (nodeId: string | null) => void;
}

const THEME_BADGE_STYLES: Record<
  NodeThemeColor,
  { bg: string; border: string; text: string }
> = {
  peach: { bg: '#FDE7DC', border: '#F0B89E', text: '#552919' },
  sky: { bg: '#E0EEFC', border: '#9EC3EC', text: '#1D3E63' },
  periwinkle: { bg: '#E1ECFA', border: '#A3C2ED', text: '#213B66' },
  lavender: { bg: '#ECE4FC', border: '#C2ACED', text: '#3E2769' },
  mint: { bg: '#DAF2E5', border: '#99D4B5', text: '#14492E' },
  butter: { bg: '#FCF2CE', border: '#E5CD7B', text: '#614A0E' },
  cyan: { bg: '#DFF0FA', border: '#9ACAE8', text: '#16455E' },
};

function formatParamLabel(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildSelectOptionsWithCurrent(
  baseOptions: SelectOption[],
  currentVal: string | number
): SelectOption[] {
  const currentStr = String(currentVal);
  if (baseOptions.some((o) => String(o.value) === currentStr)) {
    return baseOptions;
  }
  return [
    { value: currentVal, label: `${currentStr} (Custom)` },
    ...baseOptions,
  ];
}

export const BlockPropertiesPanel: React.FC<BlockPropertiesPanelProps> = ({
  node,
  edges,
  pins,
  pinLiveValues,
  problems,
  onUpdateNodeParam,
  onToggleSinglePreview,
  onInspectNodeCode,
  onDeleteNode,
  onSelectNode,
}) => {
  // Tracks which allowCustom select fields the user explicitly switched to manual edit
  const [customModeKeys, setCustomModeKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCustomModeKeys({});
  }, [node?.id]);

  const pinLookup = useMemo(() => {
    const map = new Map<string, Stm32PinConfig>();
    pins.forEach((p) => map.set(p.portName, p));
    return map;
  }, [pins]);

  const nodeProblems = useMemo(() => {
    if (!node) return [];
    const pinParam =
      typeof node.params.pin === 'string' ? node.params.pin.toUpperCase() : null;
    return problems.filter(
      (p) => p.nodeId === node.id || (pinParam && p.pinId === pinParam)
    );
  }, [node, problems]);

  const effectiveBoundPins = useMemo(() => {
    if (!node) return [];
    if (node.type === 'dac_output') {
      return [Number(node.params.channel) === 1 ? 'PA4' : 'PA5'];
    }
    const set = new Set<string>(node.boundPins ?? []);
    if (typeof node.params.pin === 'string' && /^P[A-K]\d{1,2}$/i.test(node.params.pin)) {
      set.add(node.params.pin.toUpperCase());
    }
    return Array.from(set);
  }, [node]);

  if (!node) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center select-none">
        <div className="w-11 h-11 rounded-xl bg-white border border-[#E7E2D6] shadow-xs flex items-center justify-center mb-3">
          <MousePointerClick className="w-5 h-5 text-[#C99616]" />
        </div>
        <div className="text-[13px] font-semibold text-[#1F2328] mb-1">
          No Block Selected
        </div>
        <p className="text-[11.5px] text-[#5F6672] max-w-[240px] leading-relaxed">
          Double-click any block on the flow canvas to open and edit its hardware pins and MicroPython parameters here.
        </p>
      </div>
    );
  }

  const badge = THEME_BADGE_STYLES[node.theme] ?? THEME_BADGE_STYLES.sky;
  const paramEntries = Object.entries(node.params);

  const toggleCustomMode = (key: string) => {
    setCustomModeKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex-1 overflow-y-auto px-3.5 pt-3 pb-4 flex flex-col gap-3 select-none">
      {/* Block Identity Header Card */}
      <div className="bg-white border border-[#E7E2D6] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div
          style={{
            backgroundColor: badge.bg,
            borderBottomColor: badge.border,
            color: badge.text,
          }}
          className="px-3.5 py-2.5 border-b flex items-start justify-between gap-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold truncate">{node.title}</span>
            </div>
            <div className="text-[10.5px] opacity-80 truncate mt-0.5">{node.subtitle}</div>
          </div>
          <span
            style={{ borderColor: badge.border }}
            className="shrink-0 px-1.5 py-0.5 rounded bg-white/75 border font-mono text-[9.5px] font-semibold uppercase"
          >
            {node.category}
          </span>
        </div>

        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white">
          <div className="font-mono text-[10px] text-[#6B7280] truncate" title={`${node.id} (${node.type})`}>
            {node.type} · <span className="text-[#9CA3AF]">{node.id}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onInspectNodeCode(node.id)}
              title="Jump to 1:1 generated MicroPython lines"
              className="px-2 py-1 rounded-md bg-[#2B2B2E] hover:bg-[#1F2328] text-white text-[10.5px] font-medium inline-flex items-center gap-1 transition-colors"
            >
              <Code2 className="w-3 h-3" />
              <span>1:1 Code</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteNode(node.id);
                onSelectNode(null);
              }}
              title="Delete Block from Flow Graph"
              className="p-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Block Validation Problems (Errors / Warnings) */}
      {nodeProblems.length > 0 && (
        <div className="space-y-1.5">
          {nodeProblems.map((prob) => (
            <div
              key={prob.id}
              className={`rounded-lg border px-3 py-2 text-[11px] flex items-start gap-2 leading-snug ${
                prob.severity === 'error'
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{prob.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Editable Block Parameters Card */}
      <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#5F6672]" />
            <h3 className="text-[12.5px] font-semibold text-[#1F2328]">Parameters</h3>
          </div>
          <span className="font-mono text-[9.5px] text-[#6B7280]">
            {paramEntries.length} {paramEntries.length === 1 ? 'field' : 'fields'}
          </span>
        </div>

        {paramEntries.length === 0 ? (
          <div className="text-[11px] text-[#6B7280] py-1">
            This block has no configurable parameters.
          </div>
        ) : (
          <div className="space-y-2.5">
            {paramEntries.map(([key, val]) => {
              const selectSpec = getParamSelectSpec(node.type, key);
              const isPinParam = key === 'pin' && typeof val === 'string';
              const numericConstraint = getNumericParamConstraint(node.type, key);
              const isCustomEditing = Boolean(selectSpec?.allowCustom && customModeKeys[key]);

              return (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-[#374151]">
                      {formatParamLabel(key)}
                      {numericConstraint?.unit && !selectSpec && (
                        <span className="ml-1 font-mono text-[9.5px] text-[#6B7280]">
                          ({numericConstraint.unit})
                        </span>
                      )}
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {selectSpec?.allowCustom && (
                        <button
                          type="button"
                          onClick={() => toggleCustomMode(key)}
                          className="text-[9.5px] font-medium text-[#9A6B0A] hover:text-[#1F2328] underline underline-offset-2 transition-colors"
                          title={
                            isCustomEditing
                              ? 'Switch back to safe preset dropdown'
                              : 'Enter a custom value manually'
                          }
                        >
                          {isCustomEditing ? 'Use list' : 'Custom'}
                        </button>
                      )}
                      <span className="font-mono text-[9.5px] text-[#9CA3AF]">{key}</span>
                    </div>
                  </div>

                  {typeof val === 'boolean' ? (
                    <button
                      type="button"
                      onClick={() => onUpdateNodeParam(node.id, key, !val)}
                      className={`w-full px-2.5 py-1.5 rounded-lg border font-mono text-[11px] font-semibold flex items-center justify-between transition-colors ${
                        val
                          ? 'bg-[#ECFDF4] border-[#86EFAC] text-[#15803D]'
                          : 'bg-[#F8F7F4] border-[#DFDAD0] text-[#4B5563]'
                      }`}
                    >
                      <span>{val ? 'Enabled (True)' : 'Disabled (False)'}</span>
                      <span
                        className={`w-7 h-3.5 rounded-full relative transition-colors ${
                          val ? 'bg-[#16A34A]' : 'bg-[#CBD5E1]'
                        }`}
                      >
                        <span
                          className={`block w-2.5 h-2.5 rounded-full bg-white shadow-xs transition-transform mt-[2px] ${
                            val ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                  ) : isPinParam ? (
                    (() => {
                      const normalizedPin = val.trim().toUpperCase();
                      const pinOptions = getPinOptionsForNode(node.type, pins, normalizedPin);
                      return (
                        <select
                          value={normalizedPin}
                          onChange={(e) => onUpdateNodeParam(node.id, key, e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[11px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
                        >
                          {pinOptions.map((opt) => (
                            <option key={String(opt.value)} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      );
                    })()
                  ) : selectSpec && !isCustomEditing ? (
                    (() => {
                      const optionsWithCurrent = buildSelectOptionsWithCurrent(
                        selectSpec.options,
                        val
                      );
                      return (
                        <select
                          value={String(val)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (selectSpec.valueType === 'number') {
                              const parsed = Number(raw);
                              onUpdateNodeParam(
                                node.id,
                                key,
                                Number.isFinite(parsed) ? parsed : Number(selectSpec.options[0]?.value ?? 0)
                              );
                            } else {
                              onUpdateNodeParam(node.id, key, raw);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[11px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
                        >
                          {optionsWithCurrent.map((opt) => (
                            <option key={String(opt.value)} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      );
                    })()
                  ) : selectSpec && isCustomEditing && selectSpec.valueType === 'number' ? (
                    <input
                      type="number"
                      min={selectSpec.min}
                      max={selectSpec.max}
                      step={selectSpec.step ?? 'any'}
                      value={Number.isFinite(Number(val)) ? Number(val) : 0}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        const bounded =
                          selectSpec.min !== undefined && parsed < selectSpec.min
                            ? selectSpec.min
                            : selectSpec.max !== undefined && parsed > selectSpec.max
                              ? selectSpec.max
                              : parsed;
                        onUpdateNodeParam(node.id, key, bounded);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#C99616] bg-[#FFFDF7] font-mono text-[11px] text-[#1F2328] focus:outline-none"
                    />
                  ) : typeof val === 'number' ? (
                    <input
                      type="number"
                      min={numericConstraint?.min}
                      max={numericConstraint?.max}
                      step={numericConstraint?.step ?? 'any'}
                      value={Number.isFinite(val) ? val : 0}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        let next = parsed;
                        if (numericConstraint?.min !== undefined && next < numericConstraint.min) {
                          next = numericConstraint.min;
                        }
                        if (numericConstraint?.max !== undefined && next > numericConstraint.max) {
                          next = numericConstraint.max;
                        }
                        onUpdateNodeParam(node.id, key, next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4D8DF] bg-[#FAFBFD] font-mono text-[11px] text-[#1F2328] focus:outline-none focus:border-[#C99616]"
                    />
                  ) : (
                    <input
                      type="text"
                      placeholder={selectSpec?.placeholder}
                      value={String(val)}
                      onChange={(e) => onUpdateNodeParam(node.id, key, e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-lg border font-mono text-[11px] text-[#1F2328] focus:outline-none ${
                        isCustomEditing
                          ? 'border-[#C99616] bg-[#FFFDF7]'
                          : 'border-[#D4D8DF] bg-[#FAFBFD] focus:border-[#C99616]'
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Node Live Preview Switch (strictly for image-producing / display blocks) */}
      {node.hasPreview &&
        (node.type === 'lcd_display' || node.outputs.some((p) => p.dataType === 'image')) && (
        <div className="bg-white border border-[#E7E2D6] rounded-xl px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            {node.previewEnabled !== false ? (
              <Eye className="w-3.5 h-3.5 text-[#15803D]" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 text-[#6B7280]" />
            )}
            <span className="text-[12px] font-medium text-[#1F2328]">Inline Canvas Preview</span>
          </div>
          <button
            type="button"
            onClick={() => onToggleSinglePreview(node.id)}
            className={`px-2.5 py-1 rounded-md border text-[10.5px] font-semibold transition-colors ${
              node.previewEnabled !== false
                ? 'bg-[#ECFDF4] border-[#86EFAC] text-[#15803D]'
                : 'bg-[#F8F7F4] border-[#DFDAD0] text-[#4B5563]'
            }`}
          >
            {node.previewEnabled !== false ? 'Visible' : 'Hidden'}
          </button>
        </div>
      )}

      {/* Bound STM32H743 Hardware Pins Card */}
      {effectiveBoundPins.length > 0 && (
        <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#5F6672]" />
              <h3 className="text-[12.5px] font-semibold text-[#1F2328]">STM32H743 Pins</h3>
            </div>
            {node.peripheralResource && (
              <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#F4F1E8] text-[#374151]">
                {node.peripheralResource}
              </span>
            )}
          </div>
          <div className="space-y-1.5">
            {effectiveBoundPins.map((pinId) => {
              const cfg = pinLookup.get(pinId);
              const liveVal = pinLiveValues[pinId];
              return (
                <div
                  key={pinId}
                  className="px-2.5 py-1.5 rounded-lg bg-[#FBF9F1] border border-[#ECE7DC] flex items-center justify-between gap-2 text-[10.5px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-bold text-[#1F2328]">{pinId}</span>
                    <span className="font-mono text-[#5F6672] truncate">
                      {cfg ? cfg.activeFunction : 'Hardware Pin'}
                    </span>
                  </div>
                  {liveVal ? (
                    <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#ECFDF4] border border-[#9FE2BF] text-[#15803D] shrink-0">
                      {liveVal}
                    </span>
                  ) : cfg?.category === 'unassigned' ? (
                    <span className="font-mono text-[9.5px] text-[#B45309] shrink-0">Unassigned</span>
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* I/O Ports Connectivity Card */}
      <div className="bg-white border border-[#E7E2D6] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex items-center gap-1.5 mb-2.5">
          <Plug className="w-3.5 h-3.5 text-[#5F6672]" />
          <h3 className="text-[12.5px] font-semibold text-[#1F2328]">Ports &amp; Wiring</h3>
        </div>
        <div className="space-y-2 text-[10.5px]">
          {node.inputs.length > 0 && (
            <div>
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-[#6B7280] mb-1">
                Inputs
              </div>
              <div className="space-y-1">
                {node.inputs.map((port) => {
                  const connected = edges.some(
                    (e) => e.targetNodeId === node.id && e.targetPortId === port.id
                  );
                  return (
                    <div
                      key={port.id}
                      className="flex items-center justify-between px-2 py-1 rounded bg-[#FAF9F6] border border-[#ECE7DC]"
                    >
                      <span className="text-[#1F2328] font-medium">{port.label}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[9.5px] text-[#6B7280]">{port.dataType}</span>
                        <span
                          className={`w-2 h-2 rounded-full ${
                            connected ? 'bg-[#16A34A]' : 'bg-[#CBD5E1]'
                          }`}
                          title={connected ? 'Connected' : 'Unwired'}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {node.outputs.length > 0 && (
            <div>
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-[#6B7280] mb-1">
                Outputs
              </div>
              <div className="space-y-1">
                {node.outputs.map((port) => {
                  const count = edges.filter(
                    (e) => e.sourceNodeId === node.id && e.sourcePortId === port.id
                  ).length;
                  return (
                    <div
                      key={port.id}
                      className="flex items-center justify-between px-2 py-1 rounded bg-[#FAF9F6] border border-[#ECE7DC]"
                    >
                      <span className="text-[#1F2328] font-medium">{port.label}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[9.5px] text-[#6B7280]">{port.dataType}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded font-mono text-[9px] ${
                            count > 0
                              ? 'bg-[#ECFDF4] text-[#15803D]'
                              : 'bg-[#F3F4F6] text-[#9CA3AF]'
                          }`}
                        >
                          {count > 0 ? `${count} link${count > 1 ? 's' : ''}` : 'idle'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
