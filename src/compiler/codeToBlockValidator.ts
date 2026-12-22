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
      const mDet = /thresholds=\[\(math\.ceil\((\d+(?:\.\d+)?)\s*\*\s*255\),\s*255\)\]/.exec(e);
      if (mDet && node.type === 'object_detection' && /thresholds=\[\(math\.ceil\(/.test(c)) {
        return [{ key: 'threshold', value: Number(mDet[1]) }];
      }
      const mCls = /^if\s+_top\[1\]\s*>=\s*(\d+(?:\.\d+)?):$/.exec(e);
      if (mCls && node.type === 'classification' && /^if\s+_top\[1\]\s*>=/.test(c)) {
        return [{ key: 'minScore', value: Number(mCls[1]) }];
      }
      const mSmul = /scale_mul=(\d+(?:\.\d+)?)/.exec(e);
      if (mSmul && node.type === 'classification' && /scale_mul=/.test(c)) {
        return [{ key: 'scaleMul', value: Number(mSmul[1]) }];
      }
      const mSegIdx = /^if\s+len\(_seg_list\)\s*>\s*(\d+):$/.exec(e);
      if (mSegIdx && node.type === 'semantic_segmentation' && /^if\s+len\(_seg_list\)\s*>/.test(c)) {
        return [{ key: 'classIndex', value: Number(mSegIdx[1]) }];
      }
      const mSegTh = /find_blobs\(\[\((\d+),\s*255\)\]/.exec(e);
      if (mSegTh && node.type === 'semantic_segmentation' && /find_blobs\(\[\(/.test(c)) {
        return [{ key: 'threshold', value: Number(mSegTh[1]) }];
      }
      const mLblFile = /^labels_\w+\s*=\s*\[l\.rstrip\([^)]+\)\s+for\s+l\s+in\s+open\("([^"]+)"\)/.exec(e);
      if (mLblFile && (node.type === 'tflite_inference' || node.type === 'classification' || node.type === 'object_detection') && /^labels_\w+\s*=/.test(c)) {
        return [{ key: 'labels', value: mLblFile[1] }];
      }
      const mPoseScore = /_ks\s*>=\s*(\d+(?:\.\d+)?)/.exec(e);
      if (mPoseScore && node.type === 'pose_estimation' && /_ks\s*>=/.test(c)) {
        return [{ key: 'minScore', value: Number(mPoseScore[1]) }];
      }
      return null;
    }

    case 'video_reader': {
      const mPath = /^reader_\w+\s*=\s*image\.ImageReader\("([^"]+)"\)$/.exec(e);
      if (mPath && /^reader_\w+\s*=\s*image\.ImageReader\(/.test(c)) {
        return [{ key: 'path', value: mPath[1] }];
      }
      const mLoop = /next_frame\(copy_to_fb=True,\s*loop=(True|False)\)/.exec(e);
      if (mLoop && /next_frame\(/.test(c)) {
        return [{ key: 'loop', value: mLoop[1] === 'True' }];
      }
      return null;
    }

    case 'image_file_loader': {
      const mImg = /^static_img_\w+\s*=\s*image\.Image\("([^"]+)",\s*copy_to_fb=(True|False)\)$/.exec(e);
      if (mImg && /^static_img_\w+\s*=\s*image\.Image\(/.test(c)) {
        return [
          { key: 'path', value: mImg[1] },
          { key: 'copyToFb', value: mImg[2] === 'True' },
        ];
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
      const mFeat = /find_features\(cascade_\w+,\s*threshold=(\d+(?:\.\d+)?),\s*scale_factor=(\d+(?:\.\d+)?)\)/.exec(e);
      if (mFeat && /find_features\(cascade_/.test(c)) {
        return [
          { key: 'threshold', value: Number(mFeat[1]) },
          { key: 'scaleFactor', value: Number(mFeat[2]) },
        ];
      }
      const mFomoFace = /thresholds=\[\(math\.ceil\((\d+(?:\.\d+)?)\s*\*\s*255\),\s*255\)\]/.exec(e);
      if (mFomoFace && /thresholds=\[\(math\.ceil\(/.test(c)) {
        return [{ key: 'threshold', value: Number(mFomoFace[1]) }];
      }
      return null;
    }

    case 'face_recognition': {
      const mSamples = /^for\s+_i\s+in\s+range\(1,\s*(\d+)\):$/.exec(e);
      if (mSamples && /^for\s+_i\s+in\s+range\(1,/.test(c)) {
        return [{ key: 'samplesPerSubject', value: Math.max(1, Number(mSamples[1]) - 1) }];
      }
      const mMaxDist = /^_best_name,\s*_best_dist\s*=\s*"unknown",\s*(\d+)$/.exec(e);
      if (mMaxDist && /^_best_name,\s*_best_dist\s*=/.test(c)) {
        return [{ key: 'maxDistance', value: Number(mMaxDist[1]) }];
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
      const mAng = /^_ang_\w+\s*=\s*max\((-?\d+(?:\.\d+)?),\s*min\((-?\d+(?:\.\d+)?),\s*float\(/.exec(e);
      if (mAng && /^_ang_\w+\s*=\s*max\(/.test(c)) {
        return [
          { key: 'minDeg', value: Number(mAng[1]) },
          { key: 'maxDeg', value: Number(mAng[2]) },
        ];
      }
      const mDuty = /^_duty_\w+\s*=\s*5\.0\s*\+\s*\(\(_ang_\w+\s*-\s*\((-?\d+(?:\.\d+)?)\)\)\s*\/\s*\((\d+(?:\.\d+)?)\)\)\s*\*\s*5\.0$/.exec(e);
      if (mDuty && /^_duty_\w+\s*=\s*5\.0\s*\+/.test(c)) {
        const minDeg = Number(mDuty[1]);
        const span = Number(mDuty[2]);
        return [
          { key: 'minDeg', value: minDeg },
          { key: 'maxDeg', value: Number((minDeg + span).toFixed(4)) },
        ];
      }
      return null;
    }

    case 'onboard_led': {
      const mPin = /^led_\w+\s*=\s*_open_pin\("(P[A-K]\d{1,2})",\s*pyb\.Pin\.OUT_PP\)$/.exec(e);
      if (mPin && /^led_\w+\s*=\s*_open_pin\(/.test(c)) {
        return [{ key: 'pin', value: mPin[1].toUpperCase() }];
      }
      const mInit = /^led_\w+\.value\((0|1)\)$/.exec(e);
      if (mInit && /^led_\w+\.value\((0|1)\)$/.test(c)) {
        return [{ key: 'activeHigh', value: mInit[1] === '0' }];
      }
      const mAct = /^led_\w+\.value\((1|0)\s+if\s+bool\(/.exec(e);
      if (mAct && /^led_\w+\.value\(/.test(c)) {
        return [{ key: 'activeHigh', value: mAct[1] === '1' }];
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
      const mDeb = /ticks_diff\(_now_\w+,\s*btn_t_\w+\)\s*>=\s*(\d+)/.exec(e);
      if (mDeb && /ticks_diff\(_now_\w+,\s*btn_t_/.test(c)) {
        return [{ key: 'debounceMs', value: Number(mDeb[1]) }];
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
      const mRect = /\.draw_rectangle\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),/.exec(e);
      if (mRect && /\.draw_rectangle\(\d+,\s*\d+,\s*\d+,\s*\d+,/.test(c)) {
        return [
          { key: 'shapeX', value: Number(mRect[1]) },
          { key: 'shapeY', value: Number(mRect[2]) },
          { key: 'shapeW', value: Number(mRect[3]) },
          { key: 'shapeH', value: Number(mRect[4]) },
        ];
      }
      const mCirc = /\.draw_circle\((\d+),\s*(\d+),\s*(\d+),/.exec(e);
      if (mCirc && /\.draw_circle\(\d+,\s*\d+,\s*\d+,/.test(c)) {
        return [
          { key: 'shapeX', value: Number(mCirc[1]) },
          { key: 'shapeY', value: Number(mCirc[2]) },
          { key: 'shapeW', value: Number(mCirc[3]) },
        ];
      }
      const mLine = /\.draw_line\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),/.exec(e);
      if (mLine && /\.draw_line\(\d+,\s*\d+,\s*\d+,\s*\d+,/.test(c)) {
        return [
          { key: 'shapeX', value: Number(mLine[1]) },
          { key: 'shapeY', value: Number(mLine[2]) },
          { key: 'shapeW', value: Number(mLine[3]) },
          { key: 'shapeH', value: Number(mLine[4]) },
        ];
      }
      const mCross = /\.draw_cross\((\d+),\s*(\d+),.*size=(\d+)/.exec(e);
      if (mCross && /\.draw_cross\(\d+,\s*\d+,.*size=\d+/.test(c)) {
        return [
          { key: 'shapeX', value: Number(mCross[1]) },
          { key: 'shapeY', value: Number(mCross[2]) },
          { key: 'shapeW', value: Number(mCross[3]) },
        ];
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

    case 'object_tracker': {
      const mTr = /^tracker_\w+\s*=\s*_CentroidTracker\(max_dist=(\d+(?:\.\d+)?),\s*max_disappeared=(\d+)\)$/.exec(e);
      if (mTr && /^tracker_\w+\s*=\s*_CentroidTracker\(/.test(c)) {
        return [
          { key: 'maxDistPx', value: Number(mTr[1]) },
          { key: 'maxDisappeared', value: Number(mTr[2]) },
        ];
      }
      return null;
    }

    case 'counting_line': {
      const mLine = /^line_\w+\s*=\s*\((\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)$/.exec(e);
      if (mLine && /^line_\w+\s*=\s*\(/.test(c)) {
        return [
          { key: 'x1', value: Number(mLine[1]) },
          { key: 'y1', value: Number(mLine[2]) },
          { key: 'x2', value: Number(mLine[3]) },
          { key: 'y2', value: Number(mLine[4]) },
        ];
      }
      return null;
    }

    case 'polygon_zone': {
      const mThr = /^v_\w+\s*=\s*\(v_\w+\s*>=\s*(\d+)\)$/.exec(e);
      if (mThr && /^v_\w+\s*=\s*\(v_\w+\s*>=/.test(c)) {
        return [{ key: 'alertThreshold', value: Number(mThr[1]) }];
      }
      return null;
    }

    case 'blob_detector': {
      const mTh = /^thresholds_\w+\s*=\s*\[\((-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\)\]$/.exec(e);
      if (mTh && /^thresholds_\w+\s*=/.test(c)) {
        return [{ key: 'labThreshold', value: mTh.slice(1, 7).join(',') }];
      }
      const mFind = /find_blobs\(thresholds_\w+,\s*pixels_threshold=(\d+),\s*area_threshold=(\d+),\s*merge=(True|False)\)/.exec(e);
      if (mFind && /find_blobs\(thresholds_/.test(c)) {
        return [
          { key: 'pixelsThreshold', value: Number(mFind[1]) },
          { key: 'areaThreshold', value: Number(mFind[2]) },
          { key: 'merge', value: mFind[3] === 'True' },
        ];
      }
      return null;
    }

    case 'optical_flow': {
      const mResp = /^if\s+_disp\.response\(\)\s*>=\s*(\d+(?:\.\d+)?):$/.exec(e);
      if (mResp && /^if\s+_disp\.response\(\)\s*>=/.test(c)) {
        return [{ key: 'minResponse', value: Number(mResp[1]) }];
      }
      return null;
    }

    case 'keypoint_tracker': {
      const mKp = /find_keypoints\(max_keypoints=(\d+),\s*threshold=(\d+),\s*corner_detector=image\.(CORNER_AGAST|CORNER_FAST)\)/.exec(e);
      if (mKp && /find_keypoints\(/.test(c)) {
        return [
          { key: 'maxKeypoints', value: Number(mKp[1]) },
          { key: 'threshold', value: Number(mKp[2]) },
          { key: 'cornerDetector', value: mKp[3] },
        ];
      }
      const mMatch = /match_descriptor\(ref_kpts_\w+,\s*_kpts,\s*threshold=(\d+)\)/.exec(e);
      if (mMatch && /match_descriptor\(/.test(c)) {
        return [{ key: 'matchThreshold', value: Number(mMatch[1]) }];
      }
      return null;
    }

    case 'template_matching': {
      const mTpl = /^tpl_\w+\s*=\s*image\.Image\("([^"]+)"\)$/.exec(e);
      if (mTpl && /^tpl_\w+\s*=\s*image\.Image\(/.test(c)) {
        return [{ key: 'templatePath', value: mTpl[1] }];
      }
      const mFind = /find_template\(tpl_\w+,\s*(\d+(?:\.\d+)?),\s*step=(\d+),\s*search=image\.(SEARCH_EX|SEARCH_DS)\)/.exec(e);
      if (mFind && /find_template\(/.test(c)) {
        return [
          { key: 'threshold', value: Number(mFind[1]) },
          { key: 'step', value: Number(mFind[2]) },
          { key: 'searchMode', value: mFind[3] },
        ];
      }
      return null;
    }

    case 'motion_diff': {
      const mMean = /^v_\w+\s*=\s*\(_st\.l_mean\(\)\s*>=\s*(\d+(?:\.\d+)?)\)$/.exec(e);
      if (mMean && /_st\.l_mean\(\)/.test(c)) {
        return [{ key: 'triggerThreshold', value: Number(mMean[1]) }];
      }
      const mArea = /find_blobs\(_mth_\w+,\s*area_threshold=(\d+)/.exec(e);
      if (mArea && /find_blobs\(_mth_/.test(c)) {
        return [{ key: 'minArea', value: Number(mArea[1]) }];
      }
      return null;
    }

    case 'binary_threshold': {
      const mBin = /\.binary\(_bth_\w+,\s*invert=(True|False),\s*zero=(True|False)\)/.exec(e);
      if (mBin && /\.binary\(_bth_/.test(c)) {
        return [
          { key: 'invert', value: mBin[1] === 'True' },
          { key: 'zero', value: mBin[2] === 'True' },
        ];
      }
      return null;
    }

    case 'canny_edges': {
      const mCan = /find_edges\(image\.EDGE_CANNY,\s*threshold=\((\d+),\s*(\d+)\)\)/.exec(e);
      if (mCan && /find_edges\(image\.EDGE_CANNY/.test(c)) {
        return [
          { key: 'lowThreshold', value: Number(mCan[1]) },
          { key: 'highThreshold', value: Number(mCan[2]) },
        ];
      }
      return null;
    }

    case 'spatial_filter': {
      const mGau = /\.gaussian\((1|2|3),\s*unsharp=(True|False)\)/.exec(e);
      if (mGau && /\.gaussian\(/.test(c)) {
        return [
          { key: 'kernelSize', value: Number(mGau[1]) },
          { key: 'unsharp', value: mGau[2] === 'True' },
        ];
      }
      const mK = /\.(median|laplacian)\((1|2|3)\)/.exec(e);
      if (mK && /\.(median|laplacian)\(/.test(c)) {
        return [{ key: 'kernelSize', value: Number(mK[2]) }];
      }
      const mBil = /\.bilateral\((1|2|3),/.exec(e);
      if (mBil && /\.bilateral\(/.test(c)) {
        return [{ key: 'kernelSize', value: Number(mBil[1]) }];
      }
      return null;
    }

    case 'color_gamma_corr': {
      const mGam = /gamma_corr\(gamma=(\d+(?:\.\d+)?),\s*contrast=(\d+(?:\.\d+)?),\s*brightness=(-?\d+(?:\.\d+)?)\)/.exec(e);
      if (mGam && /gamma_corr\(/.test(c)) {
        return [
          { key: 'gamma', value: Number(mGam[1]) },
          { key: 'contrast', value: Number(mGam[2]) },
          { key: 'brightness', value: Number(mGam[3]) },
        ];
      }
      return null;
    }

    case 'rotation_warp': {
      const mRot = /rotation_corr\(x_rotation=(-?\d+(?:\.\d+)?),\s*y_rotation=(-?\d+(?:\.\d+)?),\s*z_rotation=(-?\d+(?:\.\d+)?),\s*zoom=(\d+(?:\.\d+)?)\)/.exec(e);
      if (mRot && /rotation_corr\(/.test(c)) {
        return [
          { key: 'xRotDeg', value: Number(mRot[1]) },
          { key: 'yRotDeg', value: Number(mRot[2]) },
          { key: 'zRotDeg', value: Number(mRot[3]) },
          { key: 'zoom', value: Number(mRot[4]) },
        ];
      }
      return null;
    }

    case 'crop_resize': {
      const mRoi = /^_rx_\w+,\s*_ry_\w+,\s*_rw_\w+,\s*_rh_\w+\s*=\s*\((\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)$/.exec(e);
      if (mRoi && /^_rx_\w+,\s*_ry_\w+/.test(c)) {
        return [{ key: 'roi', value: mRoi.slice(1, 5).join(',') }];
      }
      const mScale = /\.scale\(x_size=(\d+),\s*y_size=(\d+),/.exec(e);
      if (mScale && /\.scale\(x_size=/.test(c)) {
        return [
          { key: 'width', value: Number(mScale[1]) },
          { key: 'height', value: Number(mScale[2]) },
        ];
      }
      return null;
    }

    case 'find_lines': {
      const mLin = /find_lines\(threshold=(\d+)\)/.exec(e);
      if (mLin && /find_lines\(/.test(c)) {
        return [{ key: 'threshold', value: Number(mLin[1]) }];
      }
      const mSeg = /find_line_segments\(merge_distance=(\d+),\s*max_theta_diff=(\d+)\)/.exec(e);
      if (mSeg && /find_line_segments\(/.test(c)) {
        return [
          { key: 'mergeDistance', value: Number(mSeg[1]) },
          { key: 'maxThetaDiff', value: Number(mSeg[2]) },
        ];
      }
      return null;
    }

    case 'find_circles': {
      const mCir = /find_circles\(threshold=(\d+),\s*r_min=(\d+),\s*r_max=(\d+),\s*r_step=(\d+)\)/.exec(e);
      if (mCir && /find_circles\(/.test(c)) {
        return [
          { key: 'threshold', value: Number(mCir[1]) },
          { key: 'rMin', value: Number(mCir[2]) },
          { key: 'rMax', value: Number(mCir[3]) },
          { key: 'rStep', value: Number(mCir[4]) },
        ];
      }
      return null;
    }

    case 'find_rects': {
      const mRec = /find_rects\(threshold=(\d+)\)/.exec(e);
      if (mRec && /find_rects\(/.test(c)) {
        return [{ key: 'threshold', value: Number(mRec[1]) }];
      }
      return null;
    }

    case 'line_regression': {
      const mReg = /get_regression\(_rth_\w+,\s*robust=(True|False)\)/.exec(e);
      if (mReg && /get_regression\(/.test(c)) {
        return [{ key: 'robust', value: mReg[1] === 'True' }];
      }
      return null;
    }

    case 'apriltag_detector': {
      const mTag = /find_apriltags\(families=image\.(TAG36H11|TAG25H9|TAG25H7|TAG16H5|TAG36H10|ARTOOLKIT),\s*fx=(\d+(?:\.\d+)?),\s*fy=(\d+(?:\.\d+)?),/.exec(e);
      if (mTag && /find_apriltags\(/.test(c)) {
        return [
          { key: 'family', value: mTag[1] },
          { key: 'fx', value: Number(mTag[2]) },
          { key: 'fy', value: Number(mTag[3]) },
        ];
      }
      return null;
    }

    case 'code_scanner': {
      const mScan = /\.(find_qrcodes|find_barcodes|find_datamatrices)\(\)/.exec(e);
      if (mScan && /\.(find_qrcodes|find_barcodes|find_datamatrices)\(\)/.test(c)) {
        const mapped = mScan[1] === 'find_barcodes' ? 'BARCODE' : mScan[1] === 'find_datamatrices' ? 'DATAMATRIX' : 'QRCODE';
        return [{ key: 'codeType', value: mapped }];
      }
      return null;
    }

    case 'osd_annotator': {
      const mDraw = /\.draw_string\((\d+),\s*(\d+),\s*"([^"]*)"/.exec(e);
      if (mDraw && /\.draw_string\(\d+,\s*\d+,\s*"/.test(c)) {
        return [
          { key: 'x', value: Number(mDraw[1]) },
          { key: 'y', value: Number(mDraw[2]) },
          { key: 'prefix', value: mDraw[3] },
        ];
      }
      return null;
    }

    case 'mjpeg_recorder': {
      const mFile = /^mjpeg_\w+\s*=\s*mjpeg\.Mjpeg\("([^"]+)"\)$/.exec(e);
      if (mFile && /^mjpeg_\w+\s*=\s*mjpeg\.Mjpeg\(/.test(c)) {
        return [{ key: 'filepath', value: mFile[1] }];
      }
      const mQual = /\.add_frame\([^,]+,\s*quality=(\d+)\)/.exec(e);
      if (mQual && /\.add_frame\(/.test(c)) {
        return [{ key: 'quality', value: Number(mQual[1]) }];
      }
      const mMax = /mjpeg_frames_\w+\s*<\s*(\d+):$/.exec(e);
      if (mMax && /mjpeg_frames_\w+\s*</.test(c)) {
        return [{ key: 'maxFrames', value: Number(mMax[1]) }];
      }
      return null;
    }

    case 'usb_vcp_debug': {
      const mFmt = /^print\((ujson\.dumps\(.*\)|"VCP:",\s*.*)\)$/.exec(e);
      if (mFmt && /^print\(/.test(c)) {
        return [{ key: 'format', value: mFmt[1].startsWith('ujson.dumps') ? 'JSON' : 'TEXT' }];
      }
      return null;
    }

    case 'can_bus': {
      const mCan = /^can_\w+\s*=\s*pyb\.CAN\((\d+),\s*pyb\.CAN\.NORMAL,\s*baudrate=(\d+)\)$/.exec(e);
      if (mCan && /^can_\w+\s*=\s*pyb\.CAN\(/.test(c)) {
        return [
          { key: 'bus', value: Number(mCan[1]) },
          { key: 'baudRate', value: Number(mCan[2]) },
        ];
      }
      const mId = /^can_id_\w+\s*=\s*int\("(0x[0-9a-fA-F]+)",\s*0\)$/.exec(e);
      if (mId && /^can_id_\w+\s*=\s*int\(/.test(c)) {
        return [{ key: 'canId', value: mId[1] }];
      }
      return null;
    }

    case 'decision_logic': {
      const mAlert = /^v_\w+\s*=\s*_cond_\w+\s+and\s+(True|False)$/.exec(e);
      if (mAlert && /_cond_\w+\s+and\s+/.test(c)) {
        return [{ key: 'alertOnMatch', value: mAlert[1] === 'True' }];
      }
      const mArea = /d\.get\("area",\s*(\d+)\)\s*>=\s*(\d+)/.exec(e);
      if (mArea && /d\.get\("area",/.test(c)) {
        return [{ key: 'minArea', value: Number(mArea[2]) }];
      }
      return null;
    }

    case 'pid_controller': {
      const mSp = /^_e_\w+\s*=\s*\((-?\d+(?:\.\d+)?)\)\s*-\s*float\(/.exec(e);
      if (mSp && /^_e_\w+\s*=/.test(c)) {
        return [{ key: 'setpoint', value: Number(mSp[1]) }];
      }
      const mOut = /max\(-(\d+(?:\.\d+)?),\s*min\((\d+(?:\.\d+)?),\s*\((-?\d+(?:\.\d+)?)\)\s*\*\s*_e_\w+\s*\+\s*\((-?\d+(?:\.\d+)?)\)\s*\*\s*pid_i_\w+\s*\+\s*\((-?\d+(?:\.\d+)?)\)\s*\*\s*_d_\w+\)\)/.exec(e);
      if (mOut && /pid_i_\w+/.test(c)) {
        return [
          { key: 'outLimit', value: Number(mOut[2]) },
          { key: 'kp', value: Number(mOut[3]) },
          { key: 'ki', value: Number(mOut[4]) },
          { key: 'kd', value: Number(mOut[5]) },
        ];
      }
      return null;
    }

    case 'threshold_comparator': {
      const mCmp = /^cmp_state_\w+\s*=\s*\(_val_\w+\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:\.\d+)?)\)$/.exec(e);
      if (mCmp && /^cmp_state_\w+\s*=\s*\(_val_/.test(c)) {
        return [
          { key: 'operator', value: mCmp[1] },
          { key: 'threshold', value: Number(mCmp[2]) },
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
