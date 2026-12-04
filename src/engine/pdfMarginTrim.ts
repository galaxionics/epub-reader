import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';

export interface PdfMarginCrop {
  left: number; // 0..0.22 fraction trimmed from left
  right: number; // 0..0.22 fraction trimmed from right
  top: number; // 0..0.22 fraction trimmed from top
  bottom: number; // 0..0.22 fraction trimmed from bottom
}

export const NO_MARGIN_CROP: PdfMarginCrop = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
};

const MAX_EDGE_CROP = 0.22;
const MIN_VISIBLE_FRACTION = 0.58;
const SAFETY_PADDING = 0.032;
const MIN_EFFECTIVE_CROP = 0.025;
const NON_WHITE_CHANNEL_THRESHOLD = 245;

export interface CroppedPageGeometry {
  cssScale: number;
  fullWidth: number;
  fullHeight: number;
  slotWidth: number;
  slotHeight: number;
  offsetX: number;
  offsetY: number;
}

export function hasEffectiveMarginCrop(crop: PdfMarginCrop | null | undefined): boolean {
  if (!crop) return false;
  return crop.left > 0 || crop.right > 0 || crop.top > 0 || crop.bottom > 0;
}

/**
 * Selects up to 5 representative interior pages (covering odd & even spreads,
 * skipping cover page 1 when possible) to sample print margins safely.
 */
export function selectSamplePagesForMarginTrim(numPages: number): number[] {
  if (numPages <= 0) return [];
  if (numPages === 1) return [1];
  if (numPages === 2) return [1, 2];

  const candidates = new Set<number>();
  candidates.add(2);
  candidates.add(Math.min(numPages, 3));
  const mid = Math.max(2, Math.floor(numPages * 0.45));
  candidates.add(mid);
  if (mid + 1 <= numPages) candidates.add(mid + 1);
  if (numPages >= 8) {
    candidates.add(Math.min(numPages, Math.floor(numPages * 0.72)));
  }
  return Array.from(candidates).sort((a, b) => a - b).slice(0, 5);
}

/**
 * Pure RGBA bounding-box scanner that detects blank margins around printed content.
 * Returns null if the sampled image is completely blank.
 */
export function detectContentBoundsFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): PdfMarginCrop | null {
  if (width <= 2 || height <= 2 || data.length < width * height * 4) {
    return null;
  }

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a <= 16) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (
        r < NON_WHITE_CHANNEL_THRESHOLD ||
        g < NON_WHITE_CHANNEL_THRESHOLD ||
        b < NON_WHITE_CHANNEL_THRESHOLD
      ) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const rawLeft = minX / width - SAFETY_PADDING;
  const rawRight = (width - 1 - maxX) / width - SAFETY_PADDING;
  const rawTop = minY / height - SAFETY_PADDING;
  const rawBottom = (height - 1 - maxY) / height - SAFETY_PADDING;

  return {
    left: Math.max(0, Math.min(MAX_EDGE_CROP, rawLeft)),
    right: Math.max(0, Math.min(MAX_EDGE_CROP, rawRight)),
    top: Math.max(0, Math.min(MAX_EDGE_CROP, rawTop)),
    bottom: Math.max(0, Math.min(MAX_EDGE_CROP, rawBottom)),
  };
}

/**
 * Takes the conservative intersection of margins across sampled pages (union of content)
 * and clamps so visible width and height never shrink below 58%.
 */
export function unionAndClampMarginCrops(crops: PdfMarginCrop[]): PdfMarginCrop {
  if (crops.length === 0) return { ...NO_MARGIN_CROP };

  let left = Math.min(...crops.map((c) => c.left));
  let right = Math.min(...crops.map((c) => c.right));
  let top = Math.min(...crops.map((c) => c.top));
  let bottom = Math.min(...crops.map((c) => c.bottom));

  left = left >= MIN_EFFECTIVE_CROP ? Math.min(MAX_EDGE_CROP, left) : 0;
  right = right >= MIN_EFFECTIVE_CROP ? Math.min(MAX_EDGE_CROP, right) : 0;
  top = top >= MIN_EFFECTIVE_CROP ? Math.min(MAX_EDGE_CROP, top) : 0;
  bottom = bottom >= MIN_EFFECTIVE_CROP ? Math.min(MAX_EDGE_CROP, bottom) : 0;

  if (1 - left - right < MIN_VISIBLE_FRACTION) {
    const excess = MIN_VISIBLE_FRACTION - (1 - left - right);
    left = Math.max(0, left - excess / 2);
    right = Math.max(0, right - excess / 2);
  }
  if (1 - top - bottom < MIN_VISIBLE_FRACTION) {
    const excess = MIN_VISIBLE_FRACTION - (1 - top - bottom);
    top = Math.max(0, top - excess / 2);
    bottom = Math.max(0, bottom - excess / 2);
  }

  return {
    left: Number(left.toFixed(4)),
    right: Number(right.toFixed(4)),
    top: Number(top.toFixed(4)),
    bottom: Number(bottom.toFixed(4)),
  };
}

/**
 * Computes pixel-aligned stage & slot dimensions so Canvas, TextLayer, LinkLayer,
 * and SearchLayer share the exact same viewport coordinates with zero selection drift.
 */
export function computeCroppedPageGeometry(
  baseWidth: number,
  baseHeight: number,
  targetWidth: number,
  crop: PdfMarginCrop,
): CroppedPageGeometry {
  const safeBaseW = Math.max(1, baseWidth);
  const safeBaseH = Math.max(1, baseHeight);
  const visibleW = Math.max(MIN_VISIBLE_FRACTION, 1 - crop.left - crop.right);
  const visibleH = Math.max(MIN_VISIBLE_FRACTION, 1 - crop.top - crop.bottom);

  const cssScale = targetWidth / (safeBaseW * visibleW);
  const fullWidth = Math.max(1, Math.floor(safeBaseW * cssScale));
  const fullHeight = Math.max(1, Math.floor(safeBaseH * cssScale));
  const offsetX = Math.round(fullWidth * crop.left);
  const offsetY = Math.round(fullHeight * crop.top);
  const slotWidth = Math.max(1, Math.min(fullWidth, Math.round(fullWidth * visibleW)));
  const slotHeight = Math.max(1, Math.min(fullHeight, Math.round(fullHeight * visibleH)));

  return {
    cssScale,
    fullWidth,
    fullHeight,
    slotWidth,
    slotHeight,
    offsetX,
    offsetY,
  };
}

/**
 * Samples representative pages on a lightweight offscreen canvas to detect
 * document-wide print margins without blocking main rendering.
 */
export async function detectPdfDocumentMarginCrop(
  pdfDoc: PDFDocumentProxy,
  isCancelled?: () => boolean,
): Promise<PdfMarginCrop> {
  const samplePages = selectSamplePagesForMarginTrim(pdfDoc.numPages);
  const measured: PdfMarginCrop[] = [];

  const offscreen = document.createElement('canvas');
  const ctx = offscreen.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) return { ...NO_MARGIN_CROP };

  try {
    for (const pageNum of samplePages) {
      if (isCancelled?.()) return { ...NO_MARGIN_CROP };
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (isCancelled?.()) return { ...NO_MARGIN_CROP };
        const baseVp = page.getViewport({ scale: 1 });
        if (baseVp.width <= 0 || baseVp.height <= 0) continue;

        const sampleScale = 240 / baseVp.width;
        const vp = page.getViewport({ scale: sampleScale });
        offscreen.width = Math.max(4, Math.floor(vp.width));
        offscreen.height = Math.max(4, Math.floor(vp.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, offscreen.width, offscreen.height);

        const task = page.render({
          canvas: offscreen,
          canvasContext: ctx,
          viewport: vp,
        });
        await task.promise;
        if (isCancelled?.()) return { ...NO_MARGIN_CROP };

        const imageData = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
        const bounds = detectContentBoundsFromRgba(
          imageData.data,
          offscreen.width,
          offscreen.height,
        );
        if (bounds) {
          measured.push(bounds);
        }
      } catch {
        // Ignore single sample page failure
      }
    }
  } finally {
    offscreen.width = 0;
    offscreen.height = 0;
  }

  return unionAndClampMarginCrops(measured);
}
