export type PyTokenKind =
  | 'comment'
  | 'directive'
  | 'string'
  | 'keyword'
  | 'boolean'
  | 'number'
  | 'module'
  | 'builtin'
  | 'definition'
  | 'operator'
  | 'plain';

export interface PyToken {
  kind: PyTokenKind;
  text: string;
}

const PY_KEYWORDS = new Set([
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
]);

const PY_BOOLEANS = new Set(['True', 'False', 'None']);

const OPENMV_MODULES_AND_TYPES = new Set([
  'sensor',
  'image',
  'tf',
  'pyb',
  'machine',
  'display',
  'lcd',
  'mjpeg',
  'time',
  'math',
  'os',
  'ujson',
  'Pin',
  'Timer',
  'UART',
  'I2C',
  'SPI',
  'CAN',
  'ADC',
  'DAC',
  'LED',
  'HaarCascade',
  'SPIDisplay',
  'Image',
  'ImageReader',
  'Mjpeg',
  'Exception',
  'ValueError',
  'TypeError',
  'RuntimeError',
  'OSError',
]);

const PY_BUILTINS = new Set([
  'abs',
  'all',
  'any',
  'bin',
  'bool',
  'bytearray',
  'bytes',
  'chr',
  'dict',
  'dir',
  'enumerate',
  'float',
  'getattr',
  'hasattr',
  'hex',
  'int',
  'isinstance',
  'len',
  'list',
  'map',
  'max',
  'min',
  'open',
  'ord',
  'pow',
  'print',
  'range',
  'repr',
  'reversed',
  'round',
  'set',
  'sorted',
  'str',
  'sum',
  'tuple',
  'type',
  'zip',
]);

export const TOKEN_CLASS_MAP: Record<PyTokenKind, string> = {
  comment: 'text-[#7D8590] italic',
  directive: 'text-[#F5C726] font-semibold',
  string: 'text-[#A5D6FF]',
  keyword: 'text-[#FF7B72]',
  boolean: 'text-[#79C0FF] font-semibold',
  number: 'text-[#79C0FF]',
  module: 'text-[#FFA657]',
  builtin: 'text-[#D2A8FF]',
  definition: 'text-[#D2A8FF] font-semibold',
  operator: 'text-[#C9D1D9]',
  plain: 'text-[#E6EDF3]',
};

/**
 * Lightweight, zero-dependency MicroPython / OpenMV v4.4.1 line tokenizer.
 * Guarantees that concatenating all returned tokens reproduces `line` verbatim
 * so syntax-highlighted `<pre>` overlays stay 100% pixel-aligned with `<textarea>`.
 */
export function tokenizeMicroPythonLine(line: string): PyToken[] {
  const tokens: PyToken[] = [];
  const len = line.length;
  let i = 0;
  let expectDefName = false;

  const push = (kind: PyTokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  while (i < len) {
    const ch = line[i];

    // 1. Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      let j = i + 1;
      while (j < len && (line[j] === ' ' || line[j] === '\t' || line[j] === '\r')) j++;
      push('plain', line.slice(i, j));
      i = j;
      continue;
    }

    // 2. Comments (highlight @node / @init compiler tags distinctly)
    if (ch === '#') {
      const rest = line.slice(i);
      const tagMatch = /^#\s*(@(?:node|init)\s+\S+)/.exec(rest);
      if (tagMatch) {
        push('directive', tagMatch[0]);
        if (tagMatch[0].length < rest.length) {
          push('comment', rest.slice(tagMatch[0].length));
        }
      } else {
        push('comment', rest);
      }
      break;
    }

    // 3. String literals (including b"...", r"...", f"...", triple quotes)
    const isPrefixedStr =
      /[bBrRfFuU]/.test(ch) && i + 1 < len && (line[i + 1] === '"' || line[i + 1] === "'");
    if (ch === '"' || ch === "'" || isPrefixedStr) {
      const start = i;
      if (isPrefixedStr) i++;
      const quote = line[i];
      const isTriple = line[i + 1] === quote && line[i + 2] === quote;
      i += isTriple ? 3 : 1;
      while (i < len) {
        if (line[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (isTriple) {
          if (line[i] === quote && line[i + 1] === quote && line[i + 2] === quote) {
            i += 3;
            break;
          }
          i++;
        } else {
          if (line[i] === quote) {
            i++;
            break;
          }
          i++;
        }
      }
      push('string', line.slice(start, i));
      expectDefName = false;
      continue;
    }

    // 4. Numbers (hex 0x..., bin 0b..., float, scientific notation, int)
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' && i + 1 < len && line[i + 1] >= '0' && line[i + 1] <= '9')
    ) {
      const numMatch = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(
        line.slice(i)
      );
      if (numMatch) {
        push('number', numMatch[0]);
        i += numMatch[0].length;
        expectDefName = false;
        continue;
      }
    }

    // 5. Identifiers / keywords / OpenMV modules / method calls
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[a-zA-Z0-9_]/.test(line[j])) j++;
      const word = line.slice(i, j);

      if (expectDefName) {
        push('definition', word);
        expectDefName = false;
      } else if (PY_KEYWORDS.has(word)) {
        push('keyword', word);
        if (word === 'def' || word === 'class') {
          expectDefName = true;
        }
      } else if (PY_BOOLEANS.has(word)) {
        push('boolean', word);
      } else if (OPENMV_MODULES_AND_TYPES.has(word)) {
        push('module', word);
      } else if (PY_BUILTINS.has(word)) {
        push('builtin', word);
      } else {
        // Highlight method/function calls (e.g. sensor.snapshot(), img.draw_string())
        let k = j;
        while (k < len && line[k] === ' ') k++;
        if (line[k] === '(') {
          push('builtin', word);
        } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) {
          // OpenMV constants like RGB565, QQVGA, TAG36H11, OUT_PP, PULL_DOWN, EDGE_CANNY
          push('number', word);
        } else {
          push('plain', word);
        }
      }
      i = j;
      continue;
    }

    // 6. Operators & punctuation
    push('operator', ch);
    i++;
  }

  return tokens;
}
