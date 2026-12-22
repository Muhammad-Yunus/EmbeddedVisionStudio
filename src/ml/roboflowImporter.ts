import JSZip from 'jszip';
import { BoundingBox, ClassLabel, DatasetSample, MlTaskType } from './types';

export type RoboflowFormat = 'coco' | 'yolo' | 'classification' | 'unknown';
export type DatasetSplit = 'train' | 'valid' | 'test' | 'root';
export type ImportPhase =
  | 'idle'
  | 'reading'
  | 'validating'
  | 'chunking'
  | 'done'
  | 'error'
  | 'cancelled';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  file?: string;
  line?: number;
  message: string;
}

export interface ParsedEntry {
  split: DatasetSplit;
  imagePath: string;
  imageFileName: string;
  width?: number;
  height?: number;
  className?: string;
  rawBoxes: Array<{
    classIndex: number;
    className: string;
    /** For COCO: pixel [x, y, w, h]. For YOLO: normalized [cx, cy, w, h] */
    coords: [number, number, number, number];
    coordMode: 'coco_xywh_px' | 'yolo_cxcywh_norm';
  }>;
}

export interface DatasetValidationReport {
  sourceLabel: string;
  detectedFormat: RoboflowFormat;
  detectedTask: Extract<MlTaskType, 'classification' | 'object_detection'> | null;
  isValid: boolean;
  classNames: string[];
  classCounts: Record<string, number>;
  splits: Record<DatasetSplit, number>;
  totalImages: number;
  annotatedImages: number;
  unlabeledImages: number;
  totalBoxes: number;
  skippedEntries: number;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  entries: ParsedEntry[];
  /** Internal map from normalized path to virtual file accessor */
  fileCount: number;
}

export interface VirtualFileEntry {
  path: string;
  size: number;
  getBlob: () => Promise<Blob>;
  getText: () => Promise<string>;
}

export interface VirtualDatasetBundle {
  sourceLabel: string;
  files: Map<string, VirtualFileEntry>;
  cleanup?: () => void;
}

export interface ChunkedImportProgress {
  phase: ImportPhase;
  percent: number;
  processed: number;
  total: number;
  currentChunk: number;
  totalChunks: number;
  bytesProcessed: number;
  totalBytes: number;
  currentFile: string;
  message: string;
}

export interface RoboflowImportOptions {
  chunkSize?: number;
  maxImageDim?: number;
  jpegQuality?: number;
  allowedSplits?: DatasetSplit[];
  maxSamples?: number | null;
  palette: string[];
  signal?: AbortSignal;
  onProgress?: (progress: ChunkedImportProgress) => void;
}

export interface RoboflowImportResult {
  classes: ClassLabel[];
  samples: DatasetSample[];
  importedCount: number;
  skippedCount: number;
  warnings: ValidationIssue[];
  detectedTask: Extract<MlTaskType, 'classification' | 'object_detection'>;
  detectedFormat: RoboflowFormat;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp)$/i;
const JUNK_PATH_RE = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|README(\.[^/]*)?)$/i;
const MAX_ISSUES_PER_SEVERITY = 40;
const MAX_ZIP_FILES = 15000;

function normalizePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/');
}

function stripCommonRootPrefix(paths: string[]): string {
  if (paths.length === 0) return '';
  const splitPaths = paths.map((p) => p.split('/'));
  const first = splitPaths[0];
  let prefixLen = 0;
  for (let i = 0; i < first.length - 1; i++) {
    const seg = first[i];
    if (splitPaths.every((sp) => sp.length > i + 1 && sp[i] === seg)) {
      prefixLen = i + 1;
    } else {
      break;
    }
  }
  return prefixLen > 0 ? first.slice(0, prefixLen).join('/') + '/' : '';
}

function detectSplit(path: string): DatasetSplit {
  const lower = path.toLowerCase();
  if (/^train\//.test(lower) || /\/train\//.test(lower)) return 'train';
  if (/^(valid|val|validation)\//.test(lower) || /\/(valid|val|validation)\//.test(lower)) return 'valid';
  if (/^test\//.test(lower) || /\/test\//.test(lower)) return 'test';
  return 'root';
}

function baseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function stemName(path: string): string {
  const bn = baseName(path);
  const dot = bn.lastIndexOf('.');
  return dot > 0 ? bn.slice(0, dot) : bn;
}

function dirName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function pushIssue(
  list: ValidationIssue[],
  issue: ValidationIssue
): void {
  if (list.length < MAX_ISSUES_PER_SEVERITY) {
    list.push(issue);
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function inferImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

/**
 * Parses Roboflow's `data.yaml` `names:` section cleanly without requiring a heavy YAML package.
 * Supports:
 *   - inline array: `names: ['cat', 'dog']` or `names: ["cat", "dog"]`
 *   - YAML block list: `names:\n  - cat\n  - dog`
 *   - YAML index map: `names:\n  0: cat\n  1: dog`
 */
export function parseYoloDataYamlNames(yamlText: string): { names: string[]; nc: number | null } {
  const lines = yamlText.replace(/\r\n?/g, '\n').split('\n');
  let nc: number | null = null;
  let names: string[] = [];
  let inNamesBlock = false;
  const indexedNames: Array<{ idx: number; name: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // nc: 3
    const ncMatch = /^nc\s*:\s*(\d+)\s*(#.*)?$/.exec(trimmed);
    if (ncMatch) {
      nc = Number(ncMatch[1]);
      inNamesBlock = false;
      continue;
    }

    // names: [...]
    const inlineArr = /^names\s*:\s*\[(.*)\]\s*(#.*)?$/.exec(trimmed);
    if (inlineArr) {
      inNamesBlock = false;
      const inner = inlineArr[1].trim();
      if (inner.length > 0) {
        const parsed: string[] = [];
        const tokenRe = /'([^']*)'|"([^"]*)"|([^,]+)/g;
        let m: RegExpExecArray | null;
        while ((m = tokenRe.exec(inner)) !== null) {
          let val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
          if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
            val = val.slice(1, -1).trim();
          }
          if (val) parsed.push(val);
        }
        names = parsed;
      }
      continue;
    }

    // names:
    if (/^names\s*:\s*(#.*)?$/.test(trimmed)) {
      inNamesBlock = true;
      continue;
    }

    if (inNamesBlock) {
      // Stop if we hit a top-level key
      if (/^[a-zA-Z0-9_-]+\s*:/.test(raw) && !/^\s/.test(raw)) {
        inNamesBlock = false;
        continue;
      }
      // Block list item: - label
      const listItem = /^-\s*(?:'([^']*)'|"([^"]*)"|(.+))$/.exec(trimmed);
      if (listItem) {
        const val = (listItem[1] ?? listItem[2] ?? listItem[3] ?? '').replace(/\s+#.*$/, '').trim();
        if (val) names.push(val);
        continue;
      }
      // Index map item: 0: label
      const mapItem = /^(\d+)\s*:\s*(?:'([^']*)'|"([^"]*)"|(.+))$/.exec(trimmed);
      if (mapItem) {
        const idx = Number(mapItem[1]);
        const val = (mapItem[2] ?? mapItem[3] ?? mapItem[4] ?? '').replace(/\s+#.*$/, '').trim();
        if (val) indexedNames.push({ idx, name: val });
      }
    }
  }

  if (names.length === 0 && indexedNames.length > 0) {
    indexedNames.sort((a, b) => a.idx - b.idx);
    names = indexedNames.map((x) => x.name);
  }

  return { names, nc };
}

/**
 * Loads a Roboflow `.zip` archive into a normalized virtual file bundle.
 */
export async function loadZipToVirtualBundle(
  zipFile: File,
  onProgress?: (progress: ChunkedImportProgress) => void,
  signal?: AbortSignal
): Promise<VirtualDatasetBundle> {
  onProgress?.({
    phase: 'reading',
    percent: 5,
    processed: 0,
    total: 1,
    currentChunk: 0,
    totalChunks: 1,
    bytesProcessed: 0,
    totalBytes: zipFile.size,
    currentFile: zipFile.name,
    message: `Reading ZIP archive "${zipFile.name}"...`,
  });

  const buf = await zipFile.arrayBuffer();
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');

  const zip = await JSZip.loadAsync(buf);
  const rawNames = Object.keys(zip.files).filter((k) => {
    const obj = zip.files[k];
    if (obj.dir) return false;
    const norm = normalizePath(k);
    return !JUNK_PATH_RE.test(norm);
  });

  if (rawNames.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP archive has ${rawNames.length} files (limit: ${MAX_ZIP_FILES}). Split or export a smaller version.`);
  }

  const normalizedNames = rawNames.map(normalizePath);
  const stripPrefix = stripCommonRootPrefix(normalizedNames);
  const files = new Map<string, VirtualFileEntry>();

  for (let i = 0; i < rawNames.length; i++) {
    const origKey = rawNames[i];
    const norm = normalizedNames[i];
    const rel = stripPrefix && norm.startsWith(stripPrefix) ? norm.slice(stripPrefix.length) : norm;
    const entry = zip.files[origKey];
    const uncompressedSize = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;

    files.set(rel, {
      path: rel,
      size: uncompressedSize,
      getBlob: async () => {
        const ab = await entry.async('arraybuffer');
        return new Blob([ab], { type: inferImageMime(rel) });
      },
      getText: async () => entry.async('string'),
    });
  }

  return {
    sourceLabel: zipFile.name,
    files,
  };
}

/**
 * Loads a directory selected via `<input type="file" webkitdirectory multiple />` into a normalized virtual bundle.
 */
export function loadFolderFilesToVirtualBundle(
  fileList: FileList | File[],
  label?: string
): VirtualDatasetBundle {
  const arr = Array.from(fileList).filter((f) => {
    const p = normalizePath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
    return !JUNK_PATH_RE.test(p);
  });
  const paths = arr.map((f) =>
    normalizePath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
  );
  const stripPrefix = stripCommonRootPrefix(paths);
  const files = new Map<string, VirtualFileEntry>();

  for (let i = 0; i < arr.length; i++) {
    const f = arr[i];
    const norm = paths[i];
    const rel = stripPrefix && norm.startsWith(stripPrefix) ? norm.slice(stripPrefix.length) : norm;
    files.set(rel, {
      path: rel,
      size: f.size,
      getBlob: async () => f,
      getText: async () => f.text(),
    });
  }

  return {
    sourceLabel: label || (stripPrefix ? stripPrefix.replace(/\/$/, '') : `${arr.length} files`),
    files,
  };
}

/**
 * Strictly validates a Roboflow dataset structure (COCO JSON, YOLOv5/v8, or Classification folder).
 */
export async function validateRoboflowBundle(
  bundle: VirtualDatasetBundle,
  onProgress?: (progress: ChunkedImportProgress) => void
): Promise<DatasetValidationReport> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const allPaths = Array.from(bundle.files.keys());

  onProgress?.({
    phase: 'validating',
    percent: 15,
    processed: 0,
    total: allPaths.length,
    currentChunk: 0,
    totalChunks: 1,
    bytesProcessed: 0,
    totalBytes: 0,
    currentFile: bundle.sourceLabel,
    message: `Validating ${allPaths.length} files in "${bundle.sourceLabel}"...`,
  });

  const emptyReport = (format: RoboflowFormat): DatasetValidationReport => ({
    sourceLabel: bundle.sourceLabel,
    detectedFormat: format,
    detectedTask: null,
    isValid: false,
    classNames: [],
    classCounts: {},
    splits: { train: 0, valid: 0, test: 0, root: 0 },
    totalImages: 0,
    annotatedImages: 0,
    unlabeledImages: 0,
    totalBoxes: 0,
    skippedEntries: 0,
    errors,
    warnings,
    entries: [],
    fileCount: allPaths.length,
  });

  if (allPaths.length === 0) {
    pushIssue(errors, {
      severity: 'error',
      code: 'EMPTY_DATASET',
      message: 'No readable files found in the selected ZIP or folder.',
    });
    return emptyReport('unknown');
  }

  const imagePaths = allPaths.filter((p) => IMAGE_EXT_RE.test(p));
  const cocoJsonPaths = allPaths.filter((p) => /(^|\/)_annotations\.coco\.json$/i.test(p) || /\.coco\.json$/i.test(p));
  const dataYamlPath = allPaths.find((p) => /(^|\/)data\.ya?ml$/i.test(p));
  const labelTxtPaths = allPaths.filter((p) => /(^|\/)labels\/.*\.txt$/i.test(p) && !/classes\.txt$/i.test(p));
  const classesTxtPath = allPaths.find((p) => /(^|\/)classes\.txt$/i.test(p));
  const vocXmlPaths = allPaths.filter((p) => /\.xml$/i.test(p));

  if (imagePaths.length === 0) {
    pushIssue(errors, {
      severity: 'error',
      code: 'NO_IMAGES',
      message: 'No supported image files (.jpg, .jpeg, .png, .webp, .bmp) found.',
    });
    return emptyReport('unknown');
  }

  // Reject unsupported Pascal VOC-only exports with clear guidance
  if (cocoJsonPaths.length === 0 && !dataYamlPath && labelTxtPaths.length === 0 && vocXmlPaths.length > 0) {
    pushIssue(errors, {
      severity: 'error',
      code: 'UNSUPPORTED_VOC',
      message: `Detected ${vocXmlPaths.length} Pascal VOC .xml files. Please export from Roboflow as YOLOv8 (.txt + data.yaml) or COCO JSON (_annotations.coco.json).`,
    });
    return emptyReport('unknown');
  }

  // -------------------------------------------------------------------------
  // FORMAT 1: COCO JSON
  // -------------------------------------------------------------------------
  if (cocoJsonPaths.length > 0) {
    const entries: ParsedEntry[] = [];
    const classNames: string[] = [];
    const classNameSet = new Set<string>();
    const classCounts: Record<string, number> = {};
    const splits: Record<DatasetSplit, number> = { train: 0, valid: 0, test: 0, root: 0 };
    let totalBoxes = 0;
    let annotatedImages = 0;
    let skippedEntries = 0;
    const seenImagePaths = new Set<string>();

    for (const jsonPath of cocoJsonPaths) {
      const jsonDir = dirName(jsonPath);
      const split = detectSplit(jsonPath);
      let parsed: unknown;
      try {
        const text = await bundle.files.get(jsonPath)!.getText();
        parsed = JSON.parse(text);
      } catch (err) {
        pushIssue(errors, {
          severity: 'error',
          code: 'INVALID_COCO_JSON',
          file: jsonPath,
          message: `Malformed JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray((parsed as { images?: unknown }).images) ||
        !Array.isArray((parsed as { categories?: unknown }).categories) ||
        !Array.isArray((parsed as { annotations?: unknown }).annotations)
      ) {
        pushIssue(errors, {
          severity: 'error',
          code: 'INVALID_COCO_SCHEMA',
          file: jsonPath,
          message: 'COCO JSON must contain "images", "categories", and "annotations" arrays.',
        });
        continue;
      }

      const coco = parsed as {
        categories: Array<{ id?: unknown; name?: unknown; supercategory?: unknown }>;
        images: Array<{ id?: unknown; file_name?: unknown; width?: unknown; height?: unknown }>;
        annotations: Array<{ id?: unknown; image_id?: unknown; category_id?: unknown; bbox?: unknown }>;
      };

      // Map categories strictly
      const catIdToName = new Map<number, string>();
      for (const c of coco.categories) {
        if (typeof c.id !== 'number' || typeof c.name !== 'string' || !c.name.trim()) {
          pushIssue(warnings, {
            severity: 'warning',
            code: 'INVALID_CATEGORY',
            file: jsonPath,
            message: `Skipped malformed category entry: ${JSON.stringify(c)}`,
          });
          continue;
        }
        const name = c.name.trim();
        catIdToName.set(c.id, name);
        // Roboflow adds an empty "none" supercategory placeholder sometimes with 0 annotations
        if (!classNameSet.has(name)) {
          classNameSet.add(name);
          classNames.push(name);
          classCounts[name] = 0;
        }
      }

      // Group annotations by image_id
      const annsByImg = new Map<number, typeof coco.annotations>();
      for (const ann of coco.annotations) {
        if (typeof ann.image_id !== 'number') {
          skippedEntries++;
          continue;
        }
        if (!annsByImg.has(ann.image_id)) annsByImg.set(ann.image_id, []);
        annsByImg.get(ann.image_id)!.push(ann);
      }

      for (const imgRec of coco.images) {
        if (typeof imgRec.id !== 'number' || typeof imgRec.file_name !== 'string') {
          skippedEntries++;
          pushIssue(warnings, {
            severity: 'warning',
            code: 'INVALID_IMAGE_RECORD',
            file: jsonPath,
            message: `Skipped invalid image record in COCO JSON (id=${String(imgRec.id)}).`,
          });
          continue;
        }

        const candidatePath = normalizePath(jsonDir ? `${jsonDir}/${imgRec.file_name}` : imgRec.file_name);
        const resolvedPath = bundle.files.has(candidatePath)
          ? candidatePath
          : imagePaths.find((p) => p.endsWith(`/${baseName(imgRec.file_name as string)}`) || p === imgRec.file_name);

        if (!resolvedPath || !bundle.files.has(resolvedPath)) {
          skippedEntries++;
          pushIssue(warnings, {
            severity: 'warning',
            code: 'MISSING_IMAGE_FILE',
            file: jsonPath,
            message: `Referenced image "${imgRec.file_name}" not found in archive.`,
          });
          continue;
        }

        if (seenImagePaths.has(resolvedPath)) {
          pushIssue(warnings, {
            severity: 'warning',
            code: 'DUPLICATE_IMAGE',
            file: resolvedPath,
            message: 'Skipped duplicate image reference.',
          });
          continue;
        }
        seenImagePaths.add(resolvedPath);

        const rawBoxes: ParsedEntry['rawBoxes'] = [];
        const anns = annsByImg.get(imgRec.id) ?? [];
        for (const ann of anns) {
          if (typeof ann.category_id !== 'number' || !catIdToName.has(ann.category_id)) {
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'UNKNOWN_CATEGORY_ID',
              file: jsonPath,
              message: `Skipped annotation with unknown category_id=${String(ann.category_id)}.`,
            });
            continue;
          }
          if (!Array.isArray(ann.bbox) || ann.bbox.length !== 4) {
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'INVALID_BBOX',
              file: jsonPath,
              message: `Skipped annotation without valid [x,y,w,h] bbox on "${imgRec.file_name}".`,
            });
            continue;
          }
          const [bx, by, bw, bh] = ann.bbox.map(Number);
          if (![bx, by, bw, bh].every(Number.isFinite) || bw <= 0 || bh <= 0) {
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'BAD_BBOX_VALUES',
              file: jsonPath,
              message: `Skipped non-positive or NaN bbox [${ann.bbox.join(',')}] on "${imgRec.file_name}".`,
            });
            continue;
          }
          const cname = catIdToName.get(ann.category_id)!;
          rawBoxes.push({
            classIndex: classNames.indexOf(cname),
            className: cname,
            coords: [bx, by, bw, bh],
            coordMode: 'coco_xywh_px',
          });
          classCounts[cname] = (classCounts[cname] ?? 0) + 1;
          totalBoxes++;
        }

        if (rawBoxes.length > 0) annotatedImages++;
        splits[split]++;
        entries.push({
          split,
          imagePath: resolvedPath,
          imageFileName: baseName(resolvedPath),
          width: typeof imgRec.width === 'number' && imgRec.width > 0 ? imgRec.width : undefined,
          height: typeof imgRec.height === 'number' && imgRec.height > 0 ? imgRec.height : undefined,
          rawBoxes,
        });
      }
    }

    // Filter out unused zero-count placeholder categories (e.g. Roboflow supercategory "objects")
    const activeClasses = classNames.filter((c) => (classCounts[c] ?? 0) > 0);
    const finalClasses = activeClasses.length > 0 ? activeClasses : classNames;

    if (entries.length === 0) {
      pushIssue(errors, {
        severity: 'error',
        code: 'NO_VALID_SAMPLES',
        message: 'No valid images matched the COCO JSON annotation records.',
      });
    }
    if (finalClasses.length === 0) {
      pushIssue(errors, {
        severity: 'error',
        code: 'NO_CLASSES',
        message: 'COCO JSON defines zero valid categories.',
      });
    }
    if (totalBoxes === 0 && entries.length > 0) {
      pushIssue(warnings, {
        severity: 'warning',
        code: 'NO_BOXES',
        message: 'Images loaded cleanly, but zero bounding boxes were found (all unlabeled).',
      });
    }
    if (entries.length > 0 && entries.length - annotatedImages > 0) {
      pushIssue(warnings, {
        severity: 'warning',
        code: 'UNLABELED_IMAGES',
        message: `${entries.length - annotatedImages} image(s) have no bounding boxes (kept as background frames).`,
      });
    }

    return {
      sourceLabel: bundle.sourceLabel,
      detectedFormat: 'coco',
      detectedTask: 'object_detection',
      isValid: errors.length === 0,
      classNames: finalClasses,
      classCounts,
      splits,
      totalImages: entries.length,
      annotatedImages,
      unlabeledImages: entries.length - annotatedImages,
      totalBoxes,
      skippedEntries,
      errors,
      warnings,
      entries,
      fileCount: allPaths.length,
    };
  }

  // -------------------------------------------------------------------------
  // FORMAT 2: YOLOv5 / YOLOv8 (data.yaml + labels/*.txt)
  // -------------------------------------------------------------------------
  if (dataYamlPath || labelTxtPaths.length > 0) {
    let classNames: string[] = [];
    let declaredNc: number | null = null;

    if (dataYamlPath) {
      const yamlText = await bundle.files.get(dataYamlPath)!.getText();
      const parsed = parseYoloDataYamlNames(yamlText);
      classNames = parsed.names;
      declaredNc = parsed.nc;
      if (declaredNc !== null && classNames.length > 0 && declaredNc !== classNames.length) {
        pushIssue(errors, {
          severity: 'error',
          code: 'YAML_NC_MISMATCH',
          file: dataYamlPath,
          message: `data.yaml declares nc=${declaredNc}, but "names" contains ${classNames.length} classes.`,
        });
      }
      if (classNames.length === 0) {
        pushIssue(errors, {
          severity: 'error',
          code: 'YAML_NO_NAMES',
          file: dataYamlPath,
          message: 'data.yaml is missing a valid "names" list.',
        });
      }
    } else if (classesTxtPath) {
      const txt = await bundle.files.get(classesTxtPath)!.getText();
      classNames = txt
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      pushIssue(warnings, {
        severity: 'warning',
        code: 'NO_DATA_YAML',
        message: 'data.yaml not found; fell back to classes.txt for class names.',
      });
    } else {
      pushIssue(errors, {
        severity: 'error',
        code: 'MISSING_DATA_YAML',
        message: 'YOLO label files detected, but neither data.yaml nor classes.txt was found to map class IDs to names.',
      });
    }

    // Build lookup map for label files by split + stem
    const labelMap = new Map<string, string>();
    const labelByStem = new Map<string, string>();
    for (const lp of labelTxtPaths) {
      const sp = detectSplit(lp);
      const st = stemName(lp);
      labelMap.set(`${sp}:${st}`, lp);
      if (!labelByStem.has(st)) labelByStem.set(st, lp);
    }

    const entries: ParsedEntry[] = [];
    const classCounts: Record<string, number> = {};
    classNames.forEach((n) => (classCounts[n] = 0));
    const splits: Record<DatasetSplit, number> = { train: 0, valid: 0, test: 0, root: 0 };
    let totalBoxes = 0;
    let annotatedImages = 0;
    let skippedEntries = 0;
    let invalidLineCount = 0;

    for (const imgPath of imagePaths) {
      const split = detectSplit(imgPath);
      const st = stemName(imgPath);
      const lblPath = labelMap.get(`${split}:${st}`) ?? labelByStem.get(st);
      const rawBoxes: ParsedEntry['rawBoxes'] = [];

      if (lblPath && bundle.files.has(lblPath)) {
        const text = await bundle.files.get(lblPath)!.getText();
        const lines = text.replace(/\r\n?/g, '\n').split('\n');
        for (let ln = 0; ln < lines.length; ln++) {
          const t = lines[ln].trim();
          if (!t) continue;
          const cols = t.split(/\s+/);
          if (cols.length < 5) {
            invalidLineCount++;
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'YOLO_BAD_COLUMNS',
              file: lblPath,
              line: ln + 1,
              message: `Expected 5 values (class cx cy w h), got ${cols.length}.`,
            });
            continue;
          }
          if (cols.length > 5) {
            // Polygon segmentation export (YOLOv8-seg) is not supported as bbox unless converted
            pushIssue(warnings, {
              severity: 'warning',
              code: 'YOLO_POLYGON_ROW',
              file: lblPath,
              line: ln + 1,
              message: `Row has ${cols.length} values (looks like polygon/segmentation format); converting bounding box envelope is skipped.`,
            });
            skippedEntries++;
            continue;
          }

          const clsIdx = Number(cols[0]);
          const cx = Number(cols[1]);
          const cy = Number(cols[2]);
          const bw = Number(cols[3]);
          const bh = Number(cols[4]);

          if (!Number.isInteger(clsIdx) || clsIdx < 0 || clsIdx >= classNames.length) {
            invalidLineCount++;
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'YOLO_CLASS_OOB',
              file: lblPath,
              line: ln + 1,
              message: `Class index ${cols[0]} out of range (0..${Math.max(0, classNames.length - 1)}).`,
            });
            continue;
          }

          if (![cx, cy, bw, bh].every(Number.isFinite) || bw <= 0 || bh <= 0 || cx < 0 || cx > 1 || cy < 0 || cy > 1 || bw > 1.05 || bh > 1.05) {
            invalidLineCount++;
            skippedEntries++;
            pushIssue(warnings, {
              severity: 'warning',
              code: 'YOLO_COORD_OOB',
              file: lblPath,
              line: ln + 1,
              message: `Normalized YOLO coordinates out of [0..1]: (${cx}, ${cy}, ${bw}, ${bh}).`,
            });
            continue;
          }

          const cname = classNames[clsIdx];
          rawBoxes.push({
            classIndex: clsIdx,
            className: cname,
            coords: [cx, cy, Math.min(1, bw), Math.min(1, bh)],
            coordMode: 'yolo_cxcywh_norm',
          });
          classCounts[cname] = (classCounts[cname] ?? 0) + 1;
          totalBoxes++;
        }
      }

      if (rawBoxes.length > 0) annotatedImages++;
      splits[split]++;
      entries.push({
        split,
        imagePath: imgPath,
        imageFileName: baseName(imgPath),
        rawBoxes,
      });
    }

    if (entries.length === 0) {
      pushIssue(errors, {
        severity: 'error',
        code: 'NO_VALID_SAMPLES',
        message: 'No valid images found in YOLO dataset.',
      });
    }
    if (labelTxtPaths.length === 0) {
      pushIssue(errors, {
        severity: 'error',
        code: 'NO_LABELS_FOLDER',
        message: 'data.yaml found, but no label .txt files exist inside labels/.',
      });
    }
    if (totalBoxes === 0 && labelTxtPaths.length > 0) {
      pushIssue(errors, {
        severity: 'error',
        code: 'NO_VALID_BOXES',
        message: `Parsed ${labelTxtPaths.length} label files but found 0 valid bounding boxes (${invalidLineCount} invalid rows).`,
      });
    }
    if (entries.length > 0 && entries.length - annotatedImages > 0 && totalBoxes > 0) {
      pushIssue(warnings, {
        severity: 'warning',
        code: 'UNLABELED_IMAGES',
        message: `${entries.length - annotatedImages} image(s) have no matching label file or are empty background frames.`,
      });
    }

    return {
      sourceLabel: bundle.sourceLabel,
      detectedFormat: 'yolo',
      detectedTask: 'object_detection',
      isValid: errors.length === 0,
      classNames,
      classCounts,
      splits,
      totalImages: entries.length,
      annotatedImages,
      unlabeledImages: entries.length - annotatedImages,
      totalBoxes,
      skippedEntries,
      errors,
      warnings,
      entries,
      fileCount: allPaths.length,
    };
  }

  // -------------------------------------------------------------------------
  // FORMAT 3: CLASSIFICATION FOLDER (train/<class>/*.jpg or <class>/*.jpg)
  // -------------------------------------------------------------------------
  const entries: ParsedEntry[] = [];
  const classNames: string[] = [];
  const classNameSet = new Set<string>();
  const classCounts: Record<string, number> = {};
  const splits: Record<DatasetSplit, number> = { train: 0, valid: 0, test: 0, root: 0 };
  let skippedEntries = 0;

  for (const imgPath of imagePaths) {
    const parts = imgPath.split('/').filter(Boolean);
    if (parts.length < 2) {
      skippedEntries++;
      pushIssue(warnings, {
        severity: 'warning',
        code: 'ROOT_IMAGE_IGNORED',
        file: imgPath,
        message: 'Image in root folder ignored (classification requires <class_name>/<image> subfolders).',
      });
      continue;
    }

    // Determine split and class folder name
    let split: DatasetSplit = 'root';
    let classFolder = '';
    const firstLower = parts[0].toLowerCase();
    if (['train', 'valid', 'val', 'validation', 'test'].includes(firstLower)) {
      if (parts.length < 3) {
        skippedEntries++;
        pushIssue(warnings, {
          severity: 'warning',
          code: 'MISSING_CLASS_SUBFOLDER',
          file: imgPath,
          message: `Image inside "${parts[0]}/" is missing a class subfolder.`,
        });
        continue;
      }
      split = detectSplit(imgPath);
      classFolder = parts[1].trim();
    } else {
      classFolder = parts[parts.length - 2].trim();
    }

    if (!classFolder) {
      skippedEntries++;
      continue;
    }

    if (!classNameSet.has(classFolder)) {
      classNameSet.add(classFolder);
      classNames.push(classFolder);
      classCounts[classFolder] = 0;
    }
    classCounts[classFolder]++;
    splits[split]++;
    entries.push({
      split,
      imagePath: imgPath,
      imageFileName: baseName(imgPath),
      className: classFolder,
      rawBoxes: [],
    });
  }

  if (classNames.length < 2) {
    pushIssue(errors, {
      severity: 'error',
      code: 'TOO_FEW_CLASSES',
      message: `Classification requires at least 2 class subfolders, found ${classNames.length}. For object detection, include data.yaml + labels/ (YOLO) or _annotations.coco.json (COCO).`,
    });
  }
  if (entries.length === 0) {
    pushIssue(errors, {
      severity: 'error',
      code: 'NO_VALID_SAMPLES',
      message: 'No valid images found inside class subfolders.',
    });
  }

  return {
    sourceLabel: bundle.sourceLabel,
    detectedFormat: classNames.length > 0 ? 'classification' : 'unknown',
    detectedTask: classNames.length >= 2 ? 'classification' : null,
    isValid: errors.length === 0,
    classNames,
    classCounts,
    splits,
    totalImages: entries.length,
    annotatedImages: entries.length,
    unlabeledImages: 0,
    totalBoxes: 0,
    skippedEntries,
    errors,
    warnings,
    entries,
    fileCount: allPaths.length,
  };
}

/**
 * Decodes an image Blob, downscales if exceeding `maxDim`, and returns a clean JPEG Data URL + original dimensions.
 */
async function decodeAndResizeBlob(
  blob: Blob,
  maxDim: number,
  jpegQuality: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unreadable or corrupted image binary'));
      el.src = objUrl;
    });
    const origW = img.naturalWidth;
    const origH = img.naturalHeight;
    if (origW <= 0 || origH <= 0) {
      throw new Error('Image has zero dimensions');
    }

    const scale = Math.min(1, maxDim / Math.max(origW, origH));
    const drawW = Math.max(1, Math.round(origW * scale));
    const drawH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0, drawW, drawH);

    return {
      dataUrl: canvas.toDataURL('image/jpeg', jpegQuality),
      width: origW,
      height: origH,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * Runs a responsive, cancellable **chunked import** from a validated Roboflow bundle report.
 */
export async function importValidatedRoboflowDataset(
  bundle: VirtualDatasetBundle,
  report: DatasetValidationReport,
  options: RoboflowImportOptions
): Promise<RoboflowImportResult> {
  if (!report.isValid || !report.detectedTask) {
    throw new Error('Cannot import dataset with unresolved validation errors.');
  }

  const chunkSize = Math.max(1, Math.min(50, options.chunkSize ?? 12));
  const maxDim = Math.max(96, Math.min(1024, options.maxImageDim ?? 480));
  const jpegQuality = Math.max(0.5, Math.min(0.95, options.jpegQuality ?? 0.85));
  const allowed = options.allowedSplits && options.allowedSplits.length > 0 ? new Set(options.allowedSplits) : null;

  let targetEntries = allowed ? report.entries.filter((e) => allowed.has(e.split)) : [...report.entries];
  const warnings: ValidationIssue[] = [...report.warnings];

  if (options.maxSamples && targetEntries.length > options.maxSamples) {
    pushIssue(warnings, {
      severity: 'warning',
      code: 'CAPPED_SAMPLES',
      message: `Imported first ${options.maxSamples} of ${targetEntries.length} matching images to keep browser training memory safe.`,
    });
    targetEntries = targetEntries.slice(0, options.maxSamples);
  }

  if (targetEntries.length === 0) {
    throw new Error('No images match the selected split filter.');
  }

  const classes: ClassLabel[] = report.classNames.map((name, idx) => ({
    id: `cls_rf_${idx}_${Date.now().toString(36)}`,
    name,
    color: options.palette[idx % options.palette.length],
  }));
  const classNameToId = new Map<string, string>();
  classes.forEach((c) => classNameToId.set(c.name, c.id));

  const totalBytes = targetEntries.reduce(
    (sum, e) => sum + (bundle.files.get(e.imagePath)?.size ?? 0),
    0
  );
  const totalChunks = Math.ceil(targetEntries.length / chunkSize);
  const samples: DatasetSample[] = [];
  let bytesProcessed = 0;
  let skippedCount = 0;

  for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
    if (options.signal?.aborted) {
      throw new DOMException('Import cancelled', 'AbortError');
    }

    const start = cIdx * chunkSize;
    const chunk = targetEntries.slice(start, start + chunkSize);

    for (let i = 0; i < chunk.length; i++) {
      if (options.signal?.aborted) {
        throw new DOMException('Import cancelled', 'AbortError');
      }

      const entry = chunk[i];
      const vf = bundle.files.get(entry.imagePath);
      if (!vf) {
        skippedCount++;
        continue;
      }

      const globalIdx = start + i;
      try {
        const blob = await vf.getBlob();
        const decoded = await decodeAndResizeBlob(blob, maxDim, jpegQuality);
        const refW = entry.width ?? decoded.width;
        const refH = entry.height ?? decoded.height;

        const boxes: BoundingBox[] | undefined =
          report.detectedTask === 'object_detection'
            ? entry.rawBoxes
                .map((rb, bi) => {
                  const classId = classNameToId.get(rb.className);
                  if (!classId) return null;
                  let nx = 0;
                  let ny = 0;
                  let nw = 0;
                  let nh = 0;
                  if (rb.coordMode === 'coco_xywh_px') {
                    nx = rb.coords[0] / Math.max(1, refW);
                    ny = rb.coords[1] / Math.max(1, refH);
                    nw = rb.coords[2] / Math.max(1, refW);
                    nh = rb.coords[3] / Math.max(1, refH);
                  } else {
                    const [cx, cy, w, h] = rb.coords;
                    nx = cx - w / 2;
                    ny = cy - h / 2;
                    nw = w;
                    nh = h;
                  }
                  const x1 = clamp01(nx);
                  const y1 = clamp01(ny);
                  const x2 = clamp01(nx + nw);
                  const y2 = clamp01(ny + nh);
                  const cw = x2 - x1;
                  const ch = y2 - y1;
                  if (cw <= 0.005 || ch <= 0.005) return null;
                  return {
                    id: `box_rf_${globalIdx}_${bi}`,
                    classId,
                    x: x1,
                    y: y1,
                    w: cw,
                    h: ch,
                  };
                })
                .filter((b): b is BoundingBox => b !== null)
            : undefined;

        samples.push({
          id: `smp_rf_${Date.now().toString(36)}_${globalIdx}`,
          dataUrl: decoded.dataUrl,
          width: decoded.width,
          height: decoded.height,
          source: 'upload',
          classId:
            report.detectedTask === 'classification' && entry.className
              ? classNameToId.get(entry.className)
              : undefined,
          boxes,
        });
      } catch (err) {
        skippedCount++;
        pushIssue(warnings, {
          severity: 'warning',
          code: 'IMAGE_DECODE_FAILED',
          file: entry.imagePath,
          message: `Skipped unreadable image: ${err instanceof Error ? err.message : String(err)}`,
        });
      }

      bytesProcessed += vf.size;
      const processed = globalIdx + 1;
      options.onProgress?.({
        phase: 'chunking',
        percent: Math.round((processed / targetEntries.length) * 100),
        processed,
        total: targetEntries.length,
        currentChunk: cIdx + 1,
        totalChunks,
        bytesProcessed,
        totalBytes,
        currentFile: entry.imageFileName,
        message: `Chunk ${cIdx + 1}/${totalChunks} — decoding ${entry.imageFileName}`,
      });
    }

    // Yield to browser main thread between chunks so progress bar & Cancel stay fluid
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  }

  options.onProgress?.({
    phase: 'done',
    percent: 100,
    processed: targetEntries.length,
    total: targetEntries.length,
    currentChunk: totalChunks,
    totalChunks,
    bytesProcessed: totalBytes,
    totalBytes,
    currentFile: '',
    message: `Imported ${samples.length} sample(s) across ${classes.length} class(es).`,
  });

  return {
    classes,
    samples,
    importedCount: samples.length,
    skippedCount,
    warnings,
    detectedTask: report.detectedTask,
    detectedFormat: report.detectedFormat,
  };
}
