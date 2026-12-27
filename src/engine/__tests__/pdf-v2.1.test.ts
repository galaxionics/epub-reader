import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isSamePdfHistoryEntry,
  NavigationHistory,
  resolvePdfPageInput,
  type PdfHistoryEntry,
} from '../navigationHistory';
import {
  computeCroppedPageGeometry,
  detectContentBoundsFromRgba,
  NO_MARGIN_CROP,
  selectSamplePagesForMarginTrim,
  unionAndClampMarginCrops,
} from '../pdfMarginTrim';
import { normalizePdfLinkRect, sanitizeExternalPdfUrl } from '../pdfLinkLayer';
import { buildPdfPageSearchIndex, searchPdfPageIndex } from '../pdfSearch';

describe('v2.1 NavigationHistory & Quick Page Jump (M17 / M18)', () => {
  it('tracks back/forward jumps, deduplicates nearby entries, and clears forward on new jump', () => {
    const history = new NavigationHistory<PdfHistoryEntry>(isSamePdfHistoryEntry, 4);
    expect(history.canGoBack).toBe(false);
    expect(history.canGoForward).toBe(false);

    history.push({ page: 1, yRatio: 0.1 });
    history.push({ page: 1, yRatio: 0.12 }); // Deduplicated (< 0.08 delta on same page)
    expect(history.backCount).toBe(1);

    history.push({ page: 12, yRatio: 0.5 });
    expect(history.backCount).toBe(2);
    expect(history.peekBack()).toEqual({ page: 12, yRatio: 0.5 });

    const back1 = history.goBack({ page: 42, yRatio: 0.2 });
    expect(back1).toEqual({ page: 12, yRatio: 0.5 });
    expect(history.canGoForward).toBe(true);

    const fwd1 = history.goForward({ page: 12, yRatio: 0.5 });
    expect(fwd1).toEqual({ page: 42, yRatio: 0.2 });
    expect(history.canGoForward).toBe(false);

    // Jumping somewhere new clears forward history
    history.goBack({ page: 42, yRatio: 0.2 });
    expect(history.canGoForward).toBe(true);
    history.push({ page: 99, yRatio: 0 });
    expect(history.canGoForward).toBe(false);
  });

  it('resolves both printed PDF page labels and physical 1-based page numbers', () => {
    const labels = ['i', 'ii', 'iii', '1', '2', '3'];
    expect(resolvePdfPageInput('ii', 6, labels)).toBe(2);
    expect(resolvePdfPageInput('II', 6, labels)).toBe(2);
    expect(resolvePdfPageInput('1', 6, labels)).toBe(4);
    expect(resolvePdfPageInput('6', 6, labels)).toBe(6); // Falls back to physical page
    expect(resolvePdfPageInput('0', 6, labels)).toBeNull();
    expect(resolvePdfPageInput('7', 6, labels)).toBeNull();
    expect(resolvePdfPageInput('abc', 6, labels)).toBeNull();
  });
});

describe('v2.1 PDF Auto Margin Trim (M16)', () => {
  it('selects representative interior odd/even sample pages while skipping cover', () => {
    expect(selectSamplePagesForMarginTrim(1)).toEqual([1]);
    expect(selectSamplePagesForMarginTrim(2)).toEqual([1, 2]);
    const pages = selectSamplePagesForMarginTrim(100);
    expect(pages).not.toContain(1);
    expect(pages.length).toBeGreaterThanOrEqual(4);
    expect(pages.some((p) => p % 2 === 0)).toBe(true);
    expect(pages.some((p) => p % 2 === 1)).toBe(true);
  });

  it('detects blank borders on synthetic RGBA pages and ignores completely blank pages', () => {
    const width = 100;
    const height = 100;
    const blank = new Uint8ClampedArray(width * height * 4).fill(255);
    expect(detectContentBoundsFromRgba(blank, width, height)).toBeNull();

    // Paint dark ink content box inside x=[20..79], y=[15..84]
    const page = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 15; y < 85; y++) {
      for (let x = 20; x < 80; x++) {
        const idx = (y * width + x) * 4;
        page[idx] = 30;
        page[idx + 1] = 30;
        page[idx + 2] = 30;
        page[idx + 3] = 255;
      }
    }
    const bounds = detectContentBoundsFromRgba(page, width, height);
    expect(bounds).not.toBeNull();
    expect(bounds!.left).toBeCloseTo(0.168, 2);
    expect(bounds!.right).toBeCloseTo(0.168, 2);
    expect(bounds!.top).toBeCloseTo(0.118, 2);
    expect(bounds!.bottom).toBeCloseTo(0.118, 2);
  });

  it('conservatively unions asymmetric odd/even margins and computes zero-drift stage geometry', () => {
    const oddPage = { left: 0.18, right: 0.08, top: 0.1, bottom: 0.1 };
    const evenPage = { left: 0.08, right: 0.18, top: 0.1, bottom: 0.1 };
    const unified = unionAndClampMarginCrops([oddPage, evenPage]);
    expect(unified.left).toBeCloseTo(0.08, 3);
    expect(unified.right).toBeCloseTo(0.08, 3);

    const geom = computeCroppedPageGeometry(600, 800, 1200, unified);
    expect(geom.slotWidth).toBe(1200);
    expect(geom.fullWidth).toBeGreaterThan(1200);
    expect(geom.offsetX).toBeGreaterThan(0);

    const uncropped = computeCroppedPageGeometry(600, 800, 1200, NO_MARGIN_CROP);
    expect(uncropped.slotWidth).toBe(1200);
    expect(uncropped.fullWidth).toBe(1200);
    expect(uncropped.offsetX).toBe(0);
    expect(uncropped.offsetY).toBe(0);
  });
});

describe('v2.1 PDF Link Layer Safety & Coordinate Mapping (M18)', () => {
  it('allows only http, https, and mailto URLs and rejects unsafe schemes', () => {
    expect(sanitizeExternalPdfUrl('https://arxiv.org/abs/1706.03762')).toBe(
      'https://arxiv.org/abs/1706.03762',
    );
    expect(sanitizeExternalPdfUrl('mailto:author@example.com')).toBe('mailto:author@example.com');
    expect(sanitizeExternalPdfUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalPdfUrl('file:///C:/Windows/System32/cmd.exe')).toBeNull();
    expect(sanitizeExternalPdfUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('normalizes PDF link rects via PageViewport.convertToViewportPoint', () => {
    const fakeViewport = {
      width: 1000,
      height: 1500,
      convertToViewportPoint: (x: number, y: number) => [x * 2, 1500 - y * 2],
    };
    const box = normalizePdfLinkRect([100, 200, 250, 220], fakeViewport);
    expect(box).not.toBeNull();
    expect(box!.leftPct).toBeCloseTo(20, 2);
    expect(box!.widthPct).toBeCloseTo(30, 2);
    expect(box!.topPct).toBeCloseTo((1500 - 440) / 15, 2);
  });
});

describe('v2.1 Cross-Line PDF Full-Text Search (M19)', () => {
  it('matches Chinese phrases split across PDF line wraps with accurate item offsets', () => {
    const idx = buildPdfPageSearchIndex(3, [
      '与此同时，深度学习在模',
      '型结构、训练方法上不断突破',
    ]);
    const hits = searchPdfPageIndex(idx, '模型结构');
    expect(hits).toHaveLength(1);
    expect(hits[0].pageNumber).toBe(3);
    expect(hits[0].startItem).toBe(0);
    expect(hits[0].endItem).toBe(1);
    expect(hits[0].snippetMatch).toBe('模型结构');
  });

  it('matches wrapped English phrases case-insensitively and normalizes PDF ligatures', () => {
    const idx = buildPdfPageSearchIndex(12, [
      'Self-attention enables ef\ufb01cient',
      'parallel training across layers.',
    ]);
    const hits = searchPdfPageIndex(idx, 'efficient parallel');
    expect(hits).toHaveLength(1);
    expect(hits[0].startItem).toBe(0);
    expect(hits[0].endItem).toBe(1);
  });
});

describe('v2.1 PDF Visual Polish CSS Contract (M20)', () => {
  it('defines stage container, Midnight Ink dark style, shimmer skeleton, search & link layers, and focus pulse', () => {
    const css = readFileSync(resolve(__dirname, '../pdfReader.css'), 'utf8');
    expect(css).toContain('.pdf-page-stage');
    expect(css).toContain('pdfPaperShimmer');
    expect(css).toContain("[data-pdf-dark-style='ink']");
    expect(css).toContain('.pdf-search-rect-active');
    expect(css).toContain('.pdf-link-hotspot');
    expect(css).toContain('.pdf-focus-pulse');
  });
});

describe('v2.1 ReaderPage Book-Open Stability Regression', () => {
  it('memoizes ReaderPage onExit in App.tsx and keeps book-open effect free of callback deps', () => {
    const appSrc = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
    expect(appSrc).toContain('const handleExitReader = useCallback(');
    expect(appSrc).toContain('<LazyReaderPage');
    expect(appSrc).toContain('key={currentBook.id}');
    expect(appSrc).toContain('book={currentBook}');
    expect(appSrc).toContain('onExit={handleExitReader}');

    const readerSrc = readFileSync(resolve(__dirname, '../../pages/ReaderPage.tsx'), 'utf8');
    const effectDepMatch = readerSrc.match(
      /void engine\.destroy\(\);\s*\};\s*\},\s*\[([^\]]+)\]\);/,
    );
    expect(effectDepMatch).not.toBeNull();
    const deps = effectDepMatch![1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    expect(deps).toEqual(['book.id', 'book.format', 'book.filePath', 'isTauri']);
    expect(readerSrc).toContain('bookLastCfiRef.current');
  });
});
