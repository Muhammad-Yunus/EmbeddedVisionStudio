import { NodeCodeRange } from './micropythonCompiler';
import { FlowNode, GraphProblem } from '../types/studio';

export interface MappedBlockParamEdit {
  nodeId: string;
  nodeTitle: string;
  key: string;
  previousValue: string | number | boolean;
  nextValue: string | number | boolean;
  lineNumber: number;
}

export interface UnmappedCodeIssue {
  lineNumber: number;
  snippet: string;
  reason: string;
}

export interface ManualCodeValidationResult {
  isModified: boolean;
  hasUnmappedErrors: boolean;
  mappableEdits: MappedBlockParamEdit[];
  unmappedIssues: UnmappedCodeIssue[];
  errorLineNumbers: number[];
  problems: GraphProblem[];
}

interface ParsedParamCandidate {
  key: string;
  value: string | number | boolean;
}

/**
 * Attempts to recognize a 1:1 parameter edit on a single modified line inside a known node's
 * `@init <nodeId>` or `@node <nodeId>` block. Returns null if the edit does not cleanly map
 * to an existing parameter of that block (meaning it is unsupported custom code).
 */
function tryParseMappedLineEdit(
  node: FlowNode,
  compiledLine: string,
  editedLine: string
): ParsedParamCandidate[] | null {
  const c = compiledLine.trim();
  const e = editedLine.trim();

  // Never allow blanking out or adding structural lines as a mapped edit
  if (!c || !e) return null;

  switch (node.type) {
    case 'camera_input': {
      const mPix = /^sensor\.set_pixformat\(sensor\.(RGB565|GRAYSCALE)\)$/.exec(e);
      if (mPix && /^sensor\.set_pixformat\(/.test(c)) {
        return [{ key: 'pixformat', value: mPix[1] }];
      }
      const mFs = /^sensor\.set_framesize\(sensor\.(QQVGA|HQQVGA|QVGA|VGA|HQVGA|QQCIF|QCIF|CIF|B64X64|B128X128|B160X160|B320X320|LCD)\)$/.exec(e);
      if (mFs && /^sensor\.set_framesize\(/.test(c)) {
        return [{ key: 'framesize', value: mFs[1] }];
      }
      const mGain = /^sensor\.set_auto_gain\((True|False)\)$/.exec(e);
      if (mGain && /^sensor\.set_auto_gain\(/.test(c)) {
        return [{ key: 'autoGain', value: mGain[1] === 'True' }];
      }
      const mWb = /^sensor\.set_auto_whitebal\((True|False)\)$/.exec(e);
      if (mWb && /^sensor\.set_auto_whitebal\(/.test(c)) {
        return [{ key: 'autoWhitebal', value: mWb[1] === 'True' }];
      }
      const mVflip = /^sensor\.set_vflip\((True|False)\)$/.exec(e);
      if (mVflip && /^sensor\.set_vflip\(/.test(c)) {
        return [{ key: 'vflip', value: mVflip[1] === 'True' }];
      }
      const mHmir = /^sensor\.set_hmirror\((True|False)\)$/.exec(e);
      if (mHmir && /^sensor\.set_hmirror\(/.test(c)) {
        return [{ key: 'hmirror', value: mHmir[1] === 'True' }];
      }
      return null;
    }

    case 'frame_grabber': {
      const mSkip = /^sensor\.skip_frames\(time=(\d+)\)$/.exec(e);
      if (mSkip && /^sensor\.skip_frames\(/.test(c)) {
        return [{ key: 'skipFramesMs', value: Number(mSkip[1]) }];
      }
      return null;
    }

    case 'tflite_inference':
    case 'object_detection':
    case 'classification':
    case 'pose_estimation':
    case 'semantic_segmentation': {
      const mLoad = /^net_\w+\s*=\s*tf\.load\("([^"]+)",\s*load_to_fb=True\)$/.exec(e);
      if (mLoad && /^net_\w+\s*=\s*tf\.load\(/.test(c)) {
        return [{ key: 'model', value: mLoad[1] }];
      }
      const mConf = /^if\s+_best\[1\]\s*>=\s*(\d+(?:\.\d+)?):$/.exec(e);
      if (mConf && node.type === 'tflite_inference' && /^if\s+_best\[1\]\s*>=/.test(c)) {
        return [{ key: 'minConfidence', value: Number(mConf[1]) }];
      }
      const mCls = /^if\s+_top\[1\]\s*>=\s*(\d+(?:\.\d+)?):$/.exec(e);
      if (mCls && node.type === 'classification' && /^if\s+_top\[1\]\s*>=/.test(c)) {
        return [{ key: 'minScore', value: Number(mCls[1]) }];
      }
      return null;
    }

    case 'person_detector': {
      const mBuilt = /^_bm_\w+\s*=\s*tf\.load_builtin_model\("(person_detection|fomo_face_detection)"\)$/.exec(e);
      if (mBuilt && /^_bm_\w+\s*=\s*tf\.load_builtin_model\(/.test(c)) {
        return [{ key: 'builtinModel', value: mBuilt[1] }];
      }
      const mConf = /^v_\w+\s*=\s*\(v_\w+\s*>=\s*(\d+(?:\.\d+)?)\)$/.exec(e);
      if (mConf && /^v_\w+\s*=\s*\(v_\w+\s*>=/.test(c)) {
        return [{ key: 'minConfidence', value: Number(mConf[1]) }];
      }
      return null;
    }

    case 'face_detection': {
      const mCas = /^cascade_\w+\s*=\s*image\.HaarCascade\("(frontalface|eye)",\s*stages=(\d+)\)$/.exec(e);
      if (mCas && /^cascade_\w+\s*=\s*image\.HaarCascade\(/.test(c)) {
        return [
          { key: 'engine', value: mCas[1] === 'eye' ? 'haar_eye' : 'haar_frontalface' },
          { key: 'stages', value: Number(mCas[2]) },
        ];
      }
      return null;
    }

    case 'uart_serial': {
      const mUart = /^uart_\w+\s*=\s*pyb\.UART\((\d+),\s*(\d+),\s*timeout_char=(\d+)\)$/.exec(e);
      if (mUart && /^uart_\w+\s*=\s*pyb\.UART\(/.test(c)) {
        return [
          { key: 'bus', value: Number(mUart[1]) },
          { key: 'baudRate', value: Number(mUart[2]) },
          { key: 'timeoutMs', value: Number(mUart[3]) },
        ];
      }
      return null;
    }

    case 'i2c_sensor': {
      const mI2c = /^i2c_\w+\s*=\s*machine\.I2C\((\d+),\s*freq=(\d+)\)$/.exec(e);
      if (mI2c && /^i2c_\w+\s*=\s*machine\.I2C\(/.test(c)) {
        return [
          { key: 'bus', value: Number(mI2c[1]) },
          { key: 'freqHz', value: Number(mI2c[2]) },
        ];
      }
      const mAddr = /^i2c_addr_\w+\s*=\s*int\("(0x[0-9a-fA-F]+)",\s*0\)$/.exec(e);
      if (mAddr && /^i2c_addr_\w+\s*=\s*int\(/.test(c)) {
        return [{ key: 'address', value: mAddr[1] }];
      }
      return null;
    }

    case 'spi_device': {
      const mSpi = /^spi_\w+\s*=\s*machine\.SPI\((\d+),\s*baudrate=(\d+)\)$/.exec(e);
      if (mSpi && /^spi_\w+\s*=\s*machine\.SPI\(/.test(c)) {
        return [
          { key: 'bus', value: Number(mSpi[1]) },
          { key: 'baudRate', value: Number(mSpi[2]) },
        ];
      }
      return null;
    }

    case 'pwm_buzzer': {
      const mTim = /^pwm_tim_\w+\s*=\s*pyb\.Timer\((\d+),\s*freq=(\d+)\)$/.exec(e);
      if (mTim && /^pwm_tim_\w+\s*=\s*pyb\.Timer\(/.test(c)) {
        return [
          { key: 'timer', value: Number(mTim[1]) },
          { key: 'freqHz', value: Number(mTim[2]) },
        ];
      }
      const mCh = /^pwm_ch_\w+\s*=\s*pwm_tim_\w+\.channel\((\d+),\s*pyb\.Timer\.PWM,\s*pin=_open_pin\("(P[A-K]\d{1,2})"\)\)$/.exec(e);
      if (mCh && /^pwm_ch_\w+\s*=\s*pwm_tim_\w+\.channel\(/.test(c)) {
        return [
          { key: 'channel', value: Number(mCh[1]) },
          { key: 'pin', value: mCh[2].toUpperCase() },
        ];
      }
      const mDuty = /^pwm_ch_\w+\.pulse_width_percent\((\d+(?:\.\d+)?)\s+if\s+bool\(.+\)\s+else\s+0\)$/.exec(e);
      if (mDuty && /^pwm_ch_\w+\.pulse_width_percent\(/.test(c)) {
        return [{ key: 'dutyPct', value: Number(mDuty[1]) }];
      }
      return null;
    }

    case 'servo_controller': {
      const mTim = /^servo_tim_\w+\s*=\s*pyb\.Timer\((\d+),\s*freq=50\)$/.exec(e);
      if (mTim && /^servo_tim_\w+\s*=\s*pyb\.Timer\(/.test(c)) {
        return [{ key: 'timer', value: Number(mTim[1]) }];
      }
      const mCh = /^servo_ch_\w+\s*=\s*servo_tim_\w+\.channel\((\d+),\s*pyb\.Timer\.PWM,\s*pin=_open_pin\("(P[A-K]\d{1,2})"\)\)$/.exec(e);
      if (mCh && /^servo_ch_\w+\s*=\s*servo_tim_\w+\.channel\(/.test(c)) {
        return [
          { key: 'channel', value: Number(mCh[1]) },
          { key: 'pin', value: mCh[2].toUpperCase() },
        ];
      }
      return null;
    }

    case 'onboard_led': {
      const mPin = /^led_\w+\s*=\s*_open_pin\("(P[A-K]\d{1,2})",\s*pyb\.Pin\.OUT_PP\)$/.exec(e);
      if (mPin && /^led_\w+\s*=\s*_open_pin\(/.test(c)) {
        return [{ key: 'pin', value: mPin[1].toUpperCase() }];
      }
      return null;
    }

    case 'push_button': {
      const mPin = /^btn_\w+\s*=\s*_open_pin\("(P[A-K]\d{1,2})",\s*pyb\.Pin\.IN,\s*pyb\.Pin\.(PULL_DOWN|PULL_UP|PULL_NONE)\)$/.exec(e);
      if (mPin && /^btn_\w+\s*=\s*_open_pin\(/.test(c)) {
        return [
          { key: 'pin', value: mPin[1].toUpperCase() },
          { key: 'pullMode', value: mPin[2] },
        ];
      }
      return null;
    }

    case 'gpio_pin': {
      const mPin = /^gpio_\w+\s*=\s*_open_pin\("(P[A-K]\d{1,2})",\s*pyb\.Pin\.(OUT_PP|OUT_OD|IN)\)$/.exec(e);
      if (mPin && /^gpio_\w+\s*=\s*_open_pin\(/.test(c)) {
        return [
          { key: 'pin', value: mPin[1].toUpperCase() },
          { key: 'mode', value: mPin[2] },
        ];
      }
      return null;
    }

    case 'adc_input': {
      const mPin = /^adc_\w+\s*=\s*pyb\.ADC\(_open_pin\("(P[A-K]\d{1,2})"\)\)$/.exec(e);
      if (mPin && /^adc_\w+\s*=\s*pyb\.ADC\(/.test(c)) {
        return [{ key: 'pin', value: mPin[1].toUpperCase() }];
      }
      return null;
    }

    case 'dac_output': {
      const mDac = /^dac_\w+\s*=\s*pyb\.DAC\((1|2),\s*bits=(8|12)\)$/.exec(e);
      if (mDac && /^dac_\w+\s*=\s*pyb\.DAC\(/.test(c)) {
        return [
          { key: 'channel', value: Number(mDac[1]) },
          { key: 'bits', value: Number(mDac[2]) },
        ];
      }
      return null;
    }

    case 'lcd_display': {
      const mBl = /^lcd_bl_\w+\.value\((0|1)\)$/.exec(e);
      if (mBl && /^lcd_bl_\w+\.value\(/.test(c)) {
        return [{ key: 'backlight', value: mBl[1] === '0' }];
      }
      const mBgr = /^_lcd_\w+\.init\(type=2,\s*bgr=(True|False)\)$/.exec(e);
      if (mBgr && /^_lcd_\w+\.init\(type=2,\s*bgr=/.test(c)) {
        return [{ key: 'bgr', value: mBgr[1] === 'True' }];
      }
      return null;
    }

    case 'sd_card_storage': {
      const mSave = /^v_\w+\.save\("([^"]+)",\s*quality=(\d+)\)$/.exec(e);
      if (mSave && /^v_\w+\.save\(/.test(c)) {
        return [
          { key: 'filepath', value: mSave[1] },
          { key: 'quality', value: Number(mSave[2]) },
        ];
      }
      return null;
    }

    case 'sd_card_mount': {
      const mCsv = /^sd_csv_\w+\s*=\s*"([^"]+)"$/.exec(e);
      if (mCsv && /^sd_csv_\w+\s*=/.test(c)) {
        return [{ key: 'logCsv', value: mCsv[1] }];
      }
      return null;
    }

    case 'timer_trigger': {
      const mInt = /^if\s+time\.ticks_diff\(_now_\w+,\s*last_tick_\w+\)\s*>=\s*(\d+):$/.exec(e);
      if (mInt && /^if\s+time\.ticks_diff\(/.test(c)) {
        return [{ key: 'intervalMs', value: Number(mInt[1]) }];
      }
      return null;
    }

    case 'signal_latch': {
      const mHold = /^latch_until_\w+\s*=\s*time\.ticks_add\(_now_\w+,\s*(\d+)\)$/.exec(e);
      if (mHold && /^latch_until_\w+\s*=\s*time\.ticks_add\(/.test(c)) {
        return [{ key: 'holdMs', value: Number(mHold[1]) }];
      }
      return null;
    }

    case 'image_preprocessor': {
      const mLens = /^v_\w+\.lens_corr\((\d+(?:\.\d+)?)\)$/.exec(e);
      if (mLens && /^v_\w+\.lens_corr\(/.test(c)) {
        return [{ key: 'strength', value: Number(mLens[1]) }];
      }
      return null;
    }

    case 'morphology_filter': {
      const mOp = /^v_\w+\.(open|close|erode|dilate)\((1|2|3),\s*threshold=(\d+)\)$/.exec(e);
      if (mOp && /^v_\w+\.(open|close|erode|dilate)\(/.test(c)) {
        return [
          { key: 'operation', value: mOp[1] },
          { key: 'kernelSize', value: Number(mOp[2]) },
          { key: 'threshold', value: Number(mOp[3]) },
        ];
      }
      return null;
    }

    default:
      return null;
  }
}

function findNodeOwningLine(
  lineNum: number,
  nodeLineRanges: Record<string, NodeCodeRange>,
  nodeById: Map<string, FlowNode>
): FlowNode | null {
  for (const [nodeId, range] of Object.entries(nodeLineRanges)) {
    const inLoop = lineNum >= range.start && lineNum <= range.end;
    const inInit =
      range.initStart !== undefined &&
      range.initEnd !== undefined &&
      lineNum >= range.initStart &&
      lineNum <= range.initEnd;
    if (inLoop || inInit) {
      return nodeById.get(nodeId) ?? null;
    }
  }
  return null;
}

/**
 * Validates manual edits in the MicroPython Code Editor against the 1:1 Flow Graph compilation.
 * - If every modified line maps cleanly to an existing block parameter, returns `mappableEdits`
 *   with `hasUnmappedErrors = false` so the user can apply them back to the block graph 1:1.
 * - If ANY line is added, deleted, or modified without a corresponding block representation,
 *   returns `hasUnmappedErrors = true` with exact line numbers and blocking GraphProblems
 *   explaining that custom code is not supported because no block implementation exists.
 */
export function validateManualCodeAgainstGraph(
  compiledCode: string,
  customCode: string | null,
  nodes: FlowNode[],
  nodeLineRanges: Record<string, NodeCodeRange>
): ManualCodeValidationResult {
  const normalizedCompiled = compiledCode.replace(/\r\n?/g, '\n');
  const normalizedCustom = customCode === null ? null : customCode.replace(/\r\n?/g, '\n');

  if (normalizedCustom === null || normalizedCustom === normalizedCompiled) {
    return {
      isModified: false,
      hasUnmappedErrors: false,
      mappableEdits: [],
      unmappedIssues: [],
      errorLineNumbers: [],
      problems: [],
    };
  }

  const compiledLines = normalizedCompiled.split('\n');
  const editedLines = normalizedCustom.split('\n');
  const nodeById = new Map<string, FlowNode>();
  nodes.forEach((n) => nodeById.set(n.id, n));

  const mappableEdits: MappedBlockParamEdit[] = [];
  const unmappedIssues: UnmappedCodeIssue[] = [];

  // If line count changed (lines inserted or deleted), identify exact differing region(s)
  if (compiledLines.length !== editedLines.length) {
    // Prefix match from start
    let prefix = 0;
    const minLen = Math.min(compiledLines.length, editedLines.length);
    while (prefix < minLen && compiledLines[prefix] === editedLines[prefix]) {
      prefix++;
    }
    // Suffix match from end
    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      compiledLines[compiledLines.length - 1 - suffix] ===
        editedLines[editedLines.length - 1 - suffix]
    ) {
      suffix++;
    }

    const editStart = prefix;
    const editEnd = Math.max(prefix, editedLines.length - 1 - suffix);
    const addedOrChangedCount = editedLines.length - suffix - prefix;

    if (addedOrChangedCount <= 0) {
      // Pure line deletion
      const anchorLine = Math.min(editedLines.length, Math.max(1, prefix + 1));
      const deletedSample = compiledLines[prefix]?.trim() || '(baris terhapus)';
      unmappedIssues.push({
        lineNumber: anchorLine,
        snippet: deletedSample.slice(0, 80),
        reason:
          'Custom code tidak disupport: penghapusan baris kode manual merusak struktur 1:1 block yang tersedia.',
      });
    } else {
      for (let idx = editStart; idx <= editEnd; idx++) {
        const snippet = (editedLines[idx] ?? '').trim() || '(baris kosong tambahan)';
        unmappedIssues.push({
          lineNumber: idx + 1,
          snippet: snippet.slice(0, 80),
          reason:
            'Custom code tidak disupport karena tidak ada implementasi block yang memetakan kode ini.',
        });
      }
    }
  } else {
    // Same line count: inspect each changed line individually for 1:1 block parameter mapping
    for (let i = 0; i < compiledLines.length; i++) {
      if (compiledLines[i] === editedLines[i]) continue;
      const lineNumber = i + 1;
      const ownerNode = findNodeOwningLine(lineNumber, nodeLineRanges, nodeById);
      const parsed = ownerNode
        ? tryParseMappedLineEdit(ownerNode, compiledLines[i], editedLines[i])
        : null;

      if (ownerNode && parsed && parsed.length > 0) {
        for (const cand of parsed) {
          const prevVal = ownerNode.params[cand.key];
          if (String(prevVal) !== String(cand.value)) {
            mappableEdits.push({
              nodeId: ownerNode.id,
              nodeTitle: ownerNode.title,
              key: cand.key,
              previousValue: prevVal,
              nextValue: cand.value,
              lineNumber,
            });
          }
        }
      } else {
        const snippet = editedLines[i].trim() || '(baris dikosongkan)';
        unmappedIssues.push({
          lineNumber,
          snippet: snippet.slice(0, 80),
          reason: ownerNode
            ? `Custom code pada block "${ownerNode.title}" tidak disupport karena tidak ada mapping parameter block untuk kode ini.`
            : 'Custom code tidak disupport karena tidak ada implementasi block yang sesuai di Flow Graph.',
        });
      }
    }
  }

  const errorLineNumbers = Array.from(new Set(unmappedIssues.map((u) => u.lineNumber))).sort(
    (a, b) => a - b
  );
  const hasUnmappedErrors = unmappedIssues.length > 0;

  const problems: GraphProblem[] = hasUnmappedErrors
    ? [
        {
          id: 'prob_unmapped_custom_code',
          severity: 'error',
          message: `Custom code tidak disupport (baris ${errorLineNumbers.slice(0, 5).join(', ')}${errorLineNumbers.length > 5 ? ', ...' : ''}): tidak ada implementasi block untuk perubahan manual tersebut. Gunakan block di Flow Canvas atau klik Resync 1:1.`,
        },
      ]
    : [];

  return {
    isModified: true,
    hasUnmappedErrors,
    mappableEdits,
    unmappedIssues,
    errorLineNumbers,
    problems,
  };
}
