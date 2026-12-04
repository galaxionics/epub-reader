import type { PDFDocumentProxy } from 'pdfjs-dist';

/**
 * PDFs larger than 4 MiB switch automatically to random-access range streaming
 * via `PDFDataRangeTransport`, avoiding full-file copies across IPC and Web Worker.
 */
export const PDF_STREAMING_THRESHOLD_BYTES = 4 * 1024 * 1024;
export const PDF_RANGE_CHUNK_SIZE = 256 * 1024;
export const PDF_INITIAL_CHUNK_BYTES = 64 * 1024;

export interface PdfRangeReader {
  fileSize: number;
  readRange: (offset: number, length: number) => Promise<Uint8Array>;
}

/**
 * Creates a `pdfjs-dist` `PDFDataRangeTransport` backed by Rust random-access file reads.
 * Safely ignores late responses after `abort()` and prevents hanging promises on I/O errors.
 */
export function createPdfRangeTransport(
  pdfjs: typeof import('pdfjs-dist'),
  reader: PdfRangeReader,
  initialData: Uint8Array | null = null,
) {
  class TauriPdfRangeTransport extends pdfjs.PDFDataRangeTransport {
    private aborted = false;

    constructor() {
      super(reader.fileSize, initialData);
    }

    override requestDataRange(begin: number, end: number): void {
      if (this.aborted) return;
      const safeBegin = Math.max(0, Math.floor(begin));
      const safeEnd = Math.min(reader.fileSize, Math.max(safeBegin, Math.floor(end)));
      const length = safeEnd - safeBegin;
      if (length <= 0) {
        this.onDataRange(safeBegin, new Uint8Array(0));
        return;
      }

      void reader
        .readRange(safeBegin, length)
        .then((chunk) => {
          if (this.aborted) return;
          this.onDataRange(safeBegin, chunk);
        })
        .catch((err) => {
          if (this.aborted) return;
          console.warn(`[PdfRangeTransport] Range read failed (${safeBegin}..${safeEnd}):`, err);
          // Notify pdf.js with an empty chunk rather than leaving the worker deadlocked
          this.onDataRange(safeBegin, new Uint8Array(0));
        });
    }

    override abort(): void {
      this.aborted = true;
      super.abort();
    }
  }

  return new TauriPdfRangeTransport();
}

/**
 * Computes a safe canvas devicePixelRatio that keeps a single PDF page within a bounded
 * pixel budget (~12M pixels ≈ 48 MiB RGBA) even at 200% zoom on 4K HiDPI displays.
 */
export const MAX_PDF_CANVAS_PIXELS = 12_000_000;

export function computeSafeCanvasDpr(
  cssWidth: number,
  cssHeight: number,
  desiredDpr: number,
  maxPixels = MAX_PDF_CANVAS_PIXELS,
): number {
  const clampedDpr = Math.max(1, Math.min(desiredDpr, 2.5));
  if (cssWidth <= 0 || cssHeight <= 0) return clampedDpr;
  const totalPixels = cssWidth * cssHeight * clampedDpr * clampedDpr;
  if (totalPixels <= maxPixels) return clampedDpr;
  return Math.max(1, Math.sqrt(maxPixels / (cssWidth * cssHeight)));
}

/**
 * Renders page 1 of an already-opened PDF into a compact JPEG thumbnail suitable for
 * `$APPCACHE/covers/<bookId>.jpg`. Never modifies the source PDF.
 */
export async function capturePdfCoverThumbnail(
  pdfDoc: PDFDocumentProxy,
  maxWidth = 360,
  maxHeight = 560,
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined' || pdfDoc.numPages < 1) return null;
  try {
    const page = await pdfDoc.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    if (baseVp.width <= 0 || baseVp.height <= 0) return null;

    const scale = Math.min(maxWidth / baseVp.width, maxHeight / baseVp.height, 2);
    const vp = page.getViewport({ scale: Math.max(0.15, scale) });
    const width = Math.max(1, Math.round(vp.width));
    const height = Math.max(1, Math.round(vp.height));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    // Crisp opaque white page backdrop so transparent PDFs don't turn black in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const task = page.render({ canvasContext: ctx, canvas, viewport: vp });
    await task.promise;

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84);
    });
    canvas.width = 0;
    canvas.height = 0;

    if (!blob || blob.size === 0) return null;
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  } catch (err) {
    console.warn('[PdfCover] Failed to render first-page thumbnail:', err);
    return null;
  }
}
