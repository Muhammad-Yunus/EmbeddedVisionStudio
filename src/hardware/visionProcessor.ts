import { DetectedBlob, HistogramData } from '../types/studio';

/**
 * Computes real 256-bin R, G, B channel histograms from live video canvas pixels.
 * No synthetic or random data is ever injected.
 */
export function computeRgbHistogram(imageData: ImageData): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const data = imageData.data;

  // Sample every pixel (or stride 2 for large frames > 640px for 60fps responsiveness)
  const stride = imageData.width * imageData.height > 160000 ? 8 : 4;
  for (let i = 0; i < data.length; i += stride) {
    r[data[i]]++;
    g[data[i + 1]]++;
    b[data[i + 2]]++;
  }

  let maxCount = 1;
  for (let i = 0; i < 256; i++) {
    if (r[i] > maxCount) maxCount = r[i];
    if (g[i] > maxCount) maxCount = g[i];
    if (b[i] > maxCount) maxCount = b[i];
  }

  return { r, g, b, maxCount };
}

/**
 * Real-time spatial color blob segmentation operating strictly on actual ImageData pixels.
 * Uses coarse connected-cell clustering (4x4 cell grid) to detect saturated Red, Green, and Blue objects.
 */
export function detectColorBlobs(imageData: ImageData, thresholdPercent: number): DetectedBlob[] {
  const { width, height, data } = imageData;
  if (width < 8 || height < 8) return [];

  const cellSize = Math.max(4, Math.floor(Math.min(width, height) / 40));
  const cols = Math.floor(width / cellSize);
  const rows = Math.floor(height / cellSize);

  // Sensitivity controlled by user's Threshold / Gain slider (0..100)
  const minDelta = 28 + Math.round((100 - thresholdPercent) * 0.65);
  const minChannel = 65;

  // 0 = none, 1 = red, 2 = green, 3 = blue
  const grid = new Uint8Array(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    const py = gy * cellSize + (cellSize >> 1);
    for (let gx = 0; gx < cols; gx++) {
      const px = gx * cellSize + (cellSize >> 1);
      const idx = (py * width + px) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      if (r > minChannel && r - g > minDelta && r - b > minDelta) {
        grid[gy * cols + gx] = 1;
      } else if (g > minChannel && g - r > minDelta * 0.85 && g - b > minDelta * 0.85) {
        grid[gy * cols + gx] = 2;
      } else if (b > minChannel && b - r > minDelta && b - g > minDelta * 0.85) {
        grid[gy * cols + gx] = 3;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const blobs: DetectedBlob[] = [];
  const colorMeta: Record<number, { name: string; hex: string }> = {
    1: { name: 'red', hex: '#EF4444' },
    2: { name: 'green', hex: '#22C55E' },
    3: { name: 'blue', hex: '#3B82F6' },
  };

  const stackX = new Int32Array(cols * rows);
  const stackY = new Int32Array(cols * rows);

  for (let sy = 0; sy < rows; sy++) {
    for (let sx = 0; sx < cols; sx++) {
      const startIdx = sy * cols + sx;
      const cls = grid[startIdx];
      if (cls === 0 || visited[startIdx]) continue;

      let sp = 0;
      stackX[sp] = sx;
      stackY[sp] = sy;
      sp++;
      visited[startIdx] = 1;

      let minX = sx;
      let maxX = sx;
      let minY = sy;
      let maxY = sy;
      let cellCount = 0;

      while (sp > 0) {
        sp--;
        const cx = stackX[sp];
        const cy = stackY[sp];
        cellCount++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-connected neighbors
        const neighbors = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
            const nIdx = ny * cols + nx;
            if (!visited[nIdx] && grid[nIdx] === cls) {
              visited[nIdx] = 1;
              stackX[sp] = nx;
              stackY[sp] = ny;
              sp++;
            }
          }
        }
      }

      if (cellCount >= 4) {
        const bx = minX * cellSize;
        const by = minY * cellSize;
        const bw = (maxX - minX + 1) * cellSize;
        const bh = (maxY - minY + 1) * cellSize;
        blobs.push({
          x: bx,
          y: by,
          w: bw,
          h: bh,
          cx: Math.round(bx + bw / 2),
          cy: Math.round(by + bh / 2),
          area: cellCount * cellSize * cellSize,
          colorName: colorMeta[cls].name,
          hex: colorMeta[cls].hex,
        });
      }
    }
  }

  return blobs.sort((a, b) => b.area - a.area).slice(0, 8);
}

/**
 * Draws real OpenMV-style overlays (detected blobs, optical crosshair, grid, FPS HUD)
 * onto a live video 2D rendering context.
 */
export function drawLiveOverlays(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: {
    showColorTracking: boolean;
    showGrid: boolean;
    showFpsOverlay: boolean;
    blobs: DetectedBlob[];
    fps: number;
    frameCount: number;
  }
): void {
  const { showColorTracking, showGrid, showFpsOverlay, blobs, fps, frameCount } = options;

  if (showGrid) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    const stepX = width / 4;
    const stepY = height / 4;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(Math.round(stepX * i) + 0.5, 0);
      ctx.lineTo(Math.round(stepX * i) + 0.5, height);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, Math.round(stepY * i) + 0.5);
      ctx.lineTo(width, Math.round(stepY * i) + 0.5);
      ctx.stroke();
    }
    // Center reticle
    const cx = width / 2;
    const cy = height / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 10);
    ctx.stroke();
    ctx.restore();
  }

  if (showColorTracking && blobs.length > 0) {
    ctx.save();
    blobs.forEach((blob, idx) => {
      ctx.strokeStyle = blob.hex;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(blob.x, blob.y, blob.w, blob.h);

      // Center cross
      ctx.beginPath();
      ctx.moveTo(blob.cx - 5, blob.cy);
      ctx.lineTo(blob.cx + 5, blob.cy);
      ctx.moveTo(blob.cx, blob.cy - 5);
      ctx.lineTo(blob.cx, blob.cy + 5);
      ctx.stroke();

      if (idx === 0) {
        const label = `blob_${idx}: x=${blob.x}, y=${blob.y}, w=${blob.w}, h=${blob.h}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const metrics = ctx.measureText(label);
        const padX = 4;
        const boxY = Math.max(2, blob.y - 16);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.fillRect(blob.x, boxY, metrics.width + padX * 2, 14);
        ctx.fillStyle = '#4ADE80';
        ctx.fillText(label, blob.x + padX, boxY + 10.5);
      }
    });
    ctx.restore();
  }

  if (showFpsOverlay) {
    const resTag =
      width === 160 && height === 120
        ? 'QQVGA'
        : width === 320 && height === 240
          ? 'QVGA'
          : width === 640 && height === 480
            ? 'VGA'
            : `${width}x${height}`;
    const hudText = `FPS: ${fps.toFixed(1)} | Frame: ${frameCount} | ${resTag}`;
    ctx.save();
    ctx.font = '500 11px "JetBrains Mono", monospace';
    const w = ctx.measureText(hudText).width + 14;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(8, height - 26, w, 19, 4);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(hudText, 15, height - 13);
    ctx.restore();
  }
}
