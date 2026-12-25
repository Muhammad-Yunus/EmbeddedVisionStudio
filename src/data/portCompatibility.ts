import { FlowNode, NodePort } from '../types/studio';
import { NODE_LIBRARY_CATALOG, NodeTemplate } from './nodeCatalog';

export type PortDataType = NodePort['dataType'];

export interface PortTypeMeta {
  id: PortDataType;
  shortLabel: string;
  label: string;
  color: string;
  bg: string;
  border: string;
  description: string;
  acceptsHint: string;
}

export const PORT_TYPE_META: Record<PortDataType, PortTypeMeta> = {
  image: {
    id: 'image',
    shortLabel: 'IMG',
    label: 'Image / Video Stream',
    color: '#2563EB',
    bg: '#EFF6FF',
    border: '#93C5FD',
    description: 'OpenMV RGB565 / GRAY8 frame buffer',
    acceptsHint: 'image (camera, video, filter, annotated frame)',
  },
  detections: {
    id: 'detections',
    shortLabel: 'DET',
    label: 'Detections / BBoxes',
    color: '#D97706',
    bg: '#FFFBEB',
    border: '#FCD34D',
    description: 'List of detected boxes, blobs, tracks, or landmarks',
    acceptsHint: 'detections (AI detector, blob, tracker, tag, rect)',
  },
  boolean: {
    id: 'boolean',
    shortLabel: 'BOOL',
    label: 'Boolean / Trigger',
    color: '#059669',
    bg: '#ECFDF5',
    border: '#6EE7B7',
    description: 'True/False signal, alarm, button, or timer tick',
    acceptsHint: 'boolean (logic, comparator, button, latch, timer)',
  },
  number: {
    id: 'number',
    shortLabel: 'NUM',
    label: 'Number / Scalar',
    color: '#7C3AED',
    bg: '#F5F3FF',
    border: '#C4B5FD',
    description: 'Numeric value (count, angle, error, score, distance)',
    acceptsHint: 'number (PID, count, confidence, ADC, speed)',
  },
  string: {
    id: 'string',
    shortLabel: 'STR',
    label: 'Text / Payload',
    color: '#0D9488',
    bg: '#F0FDFA',
    border: '#5EEAD4',
    description: 'Text string (QR payload, label, identity, CSV)',
    acceptsHint: 'string (QR/barcode, class name, face ID, VCP text)',
  },
  any: {
    id: 'any',
    shortLabel: 'ANY',
    label: 'Overlay / Telemetry',
    color: '#64748B',
    bg: '#F8FAFC',
    border: '#CBD5E1',
    description: 'Accepts text, detections, number, or boolean (serialized/printed)',
    acceptsHint: 'detections, boolean, number, string, or any (not raw image)',
  },
};

export const PORT_TYPE_ORDER: PortDataType[] = [
  'image',
  'detections',
  'boolean',
  'number',
  'string',
  'any',
];

/**
 * Strict wire compatibility rule:
 * - Same dataType always matches (e.g. image->image, detections->detections, boolean->boolean).
 * - `any` input ports accept non-image data (`detections`, `boolean`, `number`, `string`, `any`)
 *   so overlays/loggers/serial sinks can print or serialize values cleanly, while rejecting raw
 *   OpenMV `image` frames (which belong strictly on `image` ports).
 * - `any` output ports can only connect to `any` input ports.
 */
export function isPortTypeCompatible(sourceType: PortDataType, targetType: PortDataType): boolean {
  if (sourceType === targetType) return true;
  if (targetType === 'any' && sourceType !== 'image') return true;
  return false;
}

export function getPortTooltip(
  direction: 'in' | 'out',
  port: NodePort,
  nodeTitle?: string
): string {
  const meta = PORT_TYPE_META[port.dataType] ?? PORT_TYPE_META.any;
  if (direction === 'in') {
    return `Input: ${port.label} [${meta.shortLabel} · ${meta.label}]\nExpects: ${meta.acceptsHint}`;
  }
  const srcPrefix = nodeTitle ? `${nodeTitle} · ` : '';
  return `Output: ${srcPrefix}${port.label} [${meta.shortLabel} · ${meta.label}]\n${meta.description}\nDrag to a compatible port or drop on canvas for suggestions`;
}

export function findBestCompatibleInputPort(
  sourceType: PortDataType,
  targetTemplate: Pick<NodeTemplate, 'inputs'>
): NodePort | null {
  // Prefer exact dataType match first, then fall back to `any` (non-image only).
  const exact = targetTemplate.inputs.find((p) => p.dataType === sourceType);
  if (exact) return exact;
  if (sourceType !== 'image') {
    const anyPort = targetTemplate.inputs.find((p) => p.dataType === 'any');
    if (anyPort) return anyPort;
  }
  return null;
}

/**
 * Curated OpenMV pipeline next-step recommendations by source port dataType.
 */
const DEFAULT_RECOMMENDATIONS_BY_TYPE: Record<PortDataType, string[]> = {
  image: [
    'object_detection',
    'classification',
    'semantic_segmentation',
    'pose_estimation',
    'blob_detector',
    'image_preprocessor',
    'custom_drawing',
    'lcd_display',
    'face_detection',
    'code_scanner',
    'apriltag_detector',
    'binary_threshold',
    'sd_card_storage',
    'mjpeg_recorder',
  ],
  detections: [
    'custom_drawing',
    'object_tracker',
    'counting_line',
    'polygon_zone',
    'decision_logic',
    'usb_vcp_debug',
    'uart_serial',
  ],
  boolean: [
    'onboard_led',
    'pwm_buzzer',
    'gpio_pin',
    'signal_latch',
    'sd_card_storage',
    'mjpeg_recorder',
    'decision_logic',
    'usb_vcp_debug',
  ],
  number: [
    'threshold_comparator',
    'pid_controller',
    'servo_controller',
    'dac_output',
    'custom_drawing',
    'usb_vcp_debug',
    'uart_serial',
  ],
  string: [
    'custom_drawing',
    'uart_serial',
    'usb_vcp_debug',
    'sd_card_mount',
    'can_bus',
  ],
  any: [
    'custom_drawing',
    'usb_vcp_debug',
    'uart_serial',
    'sd_card_mount',
    'can_bus',
  ],
};

/**
 * Fine-grained node-type + port-id affinity overrides for natural OpenMV vision pipelines.
 */
const SPECIFIC_AFFINITY: Record<string, string[]> = {
  'camera_input:frame': [
    'image_preprocessor',
    'object_detection',
    'classification',
    'semantic_segmentation',
    'pose_estimation',
    'blob_detector',
    'face_detection',
    'code_scanner',
    'apriltag_detector',
    'custom_drawing',
    'lcd_display',
    'sd_card_storage',
  ],
  'image_preprocessor:image': [
    'object_detection',
    'classification',
    'semantic_segmentation',
    'pose_estimation',
    'face_detection',
    'blob_detector',
    'binary_threshold',
    'canny_edges',
    'line_regression',
    'custom_drawing',
    'lcd_display',
  ],
  'binary_threshold:image': [
    'morphology_filter',
    'blob_detector',
    'line_regression',
    'find_lines',
    'find_rects',
    'lcd_display',
  ],
  'object_detection:detections': [
    'custom_drawing',
    'object_tracker',
    'polygon_zone',
    'decision_logic',
    'usb_vcp_debug',
    'uart_serial',
  ],
  'object_detection:class_out': [
    'custom_drawing',
    'uart_serial',
    'usb_vcp_debug',
    'sd_card_mount',
  ],
  'object_detection:confidence': [
    'custom_drawing',
    'threshold_comparator',
    'decision_logic',
    'uart_serial',
    'usb_vcp_debug',
  ],
  'semantic_segmentation:mask': [
    'custom_drawing',
    'lcd_display',
    'sd_card_storage',
  ],
  'semantic_segmentation:regions': [
    'custom_drawing',
    'object_tracker',
    'polygon_zone',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'semantic_segmentation:class_out': [
    'custom_drawing',
    'uart_serial',
    'usb_vcp_debug',
    'sd_card_mount',
  ],
  'semantic_segmentation:confidence': [
    'custom_drawing',
    'threshold_comparator',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'pose_estimation:keypoints': [
    'custom_drawing',
    'decision_logic',
    'usb_vcp_debug',
    'uart_serial',
  ],
  'apriltag_detector:tags': [
    'custom_drawing',
    'object_tracker',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'code_scanner:codes': [
    'custom_drawing',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'code_scanner:payload': [
    'custom_drawing',
    'uart_serial',
    'usb_vcp_debug',
    'sd_card_mount',
  ],
  'object_tracker:tracks': [
    'custom_drawing',
    'counting_line',
    'polygon_zone',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'face_detection:faces': [
    'face_recognition',
    'custom_drawing',
    'decision_logic',
    'usb_vcp_debug',
  ],
  'face_recognition:identity': [
    'custom_drawing',
    'uart_serial',
    'usb_vcp_debug',
    'sd_card_mount',
  ],
  'line_regression:error_px': [
    'pid_controller',
    'threshold_comparator',
    'custom_drawing',
    'usb_vcp_debug',
  ],
  'pid_controller:output': [
    'servo_controller',
    'dac_output',
    'uart_serial',
    'usb_vcp_debug',
    'custom_drawing',
  ],
  'custom_drawing:image': [
    'lcd_display',
    'sd_card_storage',
    'mjpeg_recorder',
    'usb_vcp_debug',
  ],
  'counting_line:crossed': [
    'pwm_buzzer',
    'onboard_led',
    'signal_latch',
    'sd_card_storage',
  ],
  'polygon_zone:intrusion': [
    'pwm_buzzer',
    'onboard_led',
    'signal_latch',
    'sd_card_storage',
    'mjpeg_recorder',
  ],
  'decision_logic:alarm_out': [
    'pwm_buzzer',
    'onboard_led',
    'gpio_pin',
    'signal_latch',
  ],
  'decision_logic:display_out': [
    'custom_drawing',
    'usb_vcp_debug',
    'uart_serial',
  ],
  'threshold_comparator:triggered': [
    'onboard_led',
    'pwm_buzzer',
    'gpio_pin',
    'signal_latch',
    'sd_card_storage',
  ],
  'push_button:pressed': [
    'decision_logic',
    'sd_card_storage',
    'mjpeg_recorder',
    'onboard_led',
    'signal_latch',
  ],
  'timer_trigger:tick': [
    'sd_card_storage',
    'onboard_led',
    'gpio_pin',
    'signal_latch',
    'custom_drawing',
  ],
};

export interface SuggestedNextNode {
  template: NodeTemplate;
  targetPort: NodePort;
  matchKind: 'exact' | 'any';
  recommended: boolean;
  reason: string;
}

function buildSuggestionReason(
  sourceNodeType: string,
  sourcePort: NodePort,
  template: NodeTemplate,
  targetPort: NodePort
): string {
  if (template.type === 'custom_drawing' && sourcePort.dataType === 'detections') {
    return sourceNodeType === 'pose_estimation'
      ? 'Draw skeleton keypoints on frame'
      : 'Draw bbox overlay & labels on frame';
  }
  if (template.type === 'custom_drawing' && sourcePort.dataType === 'image') {
    return sourceNodeType === 'semantic_segmentation' && sourcePort.id === 'mask'
      ? 'Composite tinted mask overlay on frame'
      : 'Add custom shapes, text & overlays';
  }
  if (template.type === 'lcd_display' && sourcePort.dataType === 'image') {
    return 'Display frame on 0.96" ST7735 LCD';
  }
  if (template.type === 'decision_logic') {
    return sourcePort.dataType === 'detections'
      ? 'Trigger actions from detection rules'
      : 'Combine signal into condition logic';
  }
  if (template.type === 'object_tracker' && sourcePort.dataType === 'detections') {
    return 'Assign persistent IDs across frames';
  }
  if (template.type === 'counting_line' && sourcePort.dataType === 'detections') {
    return 'Count objects crossing a virtual line';
  }
  if (template.type === 'polygon_zone' && sourcePort.dataType === 'detections') {
    return 'Detect intrusion inside ROI polygon';
  }
  if (template.type === 'pid_controller' && sourcePort.dataType === 'number') {
    return 'Compute closed-loop PID control';
  }
  if (template.type === 'servo_controller' && sourcePort.dataType === 'number') {
    return 'Drive 50 Hz PWM servo angle';
  }
  if (sourceNodeType === 'camera_input' && template.category === 'AI & DEEP LEARNING') {
    return 'Run on-device AI inference on frame';
  }
  if (targetPort.dataType === 'any') {
    return `Logs/displays ${sourcePort.dataType} as ${targetPort.label}`;
  }
  return `${targetPort.label} [${PORT_TYPE_META[targetPort.dataType].shortLabel}]`;
}

/**
 * Returns type-compatible next-node suggestions sorted by pipeline affinity and exact type match.
 */
export function getSuggestedNextNodes(
  sourceNode: FlowNode,
  sourcePort: NodePort,
  searchQuery = ''
): SuggestedNextNode[] {
  const q = searchQuery.trim().toLowerCase();
  const specificKey = `${sourceNode.type}:${sourcePort.id}`;
  const specificList = SPECIFIC_AFFINITY[specificKey];
  const fallbackList = DEFAULT_RECOMMENDATIONS_BY_TYPE[sourcePort.dataType] ?? [];
  const preferredOrder = specificList
    ? [...specificList, ...fallbackList.filter((t) => !specificList.includes(t))]
    : fallbackList;

  const rankMap = new Map<string, number>();
  preferredOrder.forEach((type, idx) => rankMap.set(type, idx));

  const results: SuggestedNextNode[] = [];

  for (const template of NODE_LIBRARY_CATALOG) {
    if (template.hiddenInLibrary) continue;
    // Don't suggest looping straight back to the same source node type for pure sources
    if (template.type === sourceNode.type && template.category === 'SOURCES') continue;
    const targetPort = findBestCompatibleInputPort(sourcePort.dataType, template);
    if (!targetPort) continue;

    if (q) {
      const hay = `${template.title} ${template.label} ${template.subtitle} ${template.category} ${template.type} ${targetPort.label}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const matchKind: 'exact' | 'any' =
      sourcePort.dataType === targetPort.dataType ? 'exact' : 'any';
    const isRecommended = rankMap.has(template.type) && rankMap.get(template.type)! < 8;

    results.push({
      template,
      targetPort,
      matchKind,
      recommended: isRecommended,
      reason: buildSuggestionReason(sourceNode.type, sourcePort, template, targetPort),
    });
  }

  results.sort((a, b) => {
    const aRank = rankMap.get(a.template.type) ?? 999;
    const bRank = rankMap.get(b.template.type) ?? 999;
    if (aRank !== bRank) return aRank - bRank;
    if (a.matchKind !== b.matchKind) return a.matchKind === 'exact' ? -1 : 1;
    return a.template.title.localeCompare(b.template.title);
  });

  return results;
}
