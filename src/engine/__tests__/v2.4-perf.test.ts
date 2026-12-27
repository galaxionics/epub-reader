import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PdfRenderScheduler } from '../pdfRenderScheduler';
import { applyThemeToDocument } from '../darkModeAdapter';
import { useReaderStore } from '../../stores/useReaderStore';
import type { ReaderSettings } from '../../types/reader';

describe('v2.4 PdfRenderScheduler (Concurrency Cap, Priority & Pruning)', () => {
  it('enforces maxConcurrent <= 2, prioritizes pages nearest currentPage, and prunes off-screen pages', async () => {
    const startedOrder: number[] = [];
    let activeNow = 0;
    let maxObservedConcurrency = 0;
    const resolvers = new Map<number, () => void>();

    const scheduler = new PdfRenderScheduler(2);
    scheduler.setCurrentPage(50);
    scheduler.setRunner(
      (pageNum) =>
        new Promise<void>((resolve) => {
          startedOrder.push(pageNum);
          activeNow += 1;
          maxObservedConcurrency = Math.max(maxObservedConcurrency, activeNow);
          resolvers.set(pageNum, () => {
            activeNow -= 1;
            resolve();
          });
        }),
    );

    // Enqueue 5 pages in arbitrary order; only first 2 start immediately, rest wait
    scheduler.enqueue(40);
    scheduler.enqueue(65);
    scheduler.enqueue(51);
    scheduler.enqueue(50);
    scheduler.enqueue(90);

    expect(maxObservedConcurrency).toBe(2);
    expect(scheduler.activeCount).toBe(2);
    expect(scheduler.queuedCount).toBe(3);

    // Prune page 90 (scrolled off-screen before rendering started)
    scheduler.pruneNotIn(new Set([50, 51, 40, 65]));
    expect(scheduler.queuedCount).toBe(2);

    // Finish page 40 -> scheduler MUST pick page 50 next (distance 0 from currentPage=50)
    resolvers.get(40)?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(startedOrder[2]).toBe(50);

    // Finish page 65 -> scheduler picks page 51 next
    resolvers.get(65)?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(startedOrder[3]).toBe(51);
    expect(startedOrder).not.toContain(90);
    expect(maxObservedConcurrency).toBeLessThanOrEqual(2);

    resolvers.get(50)?.();
    resolvers.get(51)?.();
    scheduler.destroy();
  });
});

describe('v2.4 useReaderStore Scroll Semantic Deduplication', () => {
  it('skips redundant state updates when integer progress and section metadata have not changed', () => {
    const store = useReaderStore.getState();
    store.closeBookSession();

    const baseNav = {
      sectionIndex: 3,
      totalSections: 20,
      hasPrevSection: true,
      hasNextSection: true,
      nearSectionEnd: false,
    };

    store.setLocation(
      { cfi: 'pdf:4@0.1000', fraction: 0.201, sectionIndex: 3, tocLabel: 'Ch 4', tocHref: 'ch4' },
      baseNav,
    );
    const refAfterFirst = useReaderStore.getState().location;

    // Sub-percent scroll jitter within same page -> must NOT allocate a new state update
    store.setLocation(
      { cfi: 'pdf:4@0.1400', fraction: 0.204, sectionIndex: 3, tocLabel: 'Ch 4', tocHref: 'ch4' },
      { ...baseNav },
    );
    expect(useReaderStore.getState().location).toBe(refAfterFirst);

    // Crossing integer percentage (20% -> 21%) -> MUST update cleanly
    store.setLocation(
      { cfi: 'pdf:4@0.3500', fraction: 0.212, sectionIndex: 3, tocLabel: 'Ch 4', tocHref: 'ch4' },
      { ...baseNav },
    );
    expect(useReaderStore.getState().location).not.toBe(refAfterFirst);
    expect(Math.round((useReaderStore.getState().location?.fraction ?? 0) * 100)).toBe(21);
  });
});

describe('v2.4 EPUB Dark Mode Read-Batch / Write-Batch (Zero Layout Thrashing)', () => {
  it('completes all getComputedStyle reads before issuing any style.setProperty writes', () => {
    const events: Array<'read' | 'write'> = [];

    const makeMockEl = (tag: string, bg: string, color: string, hasText: boolean) => {
      const styleMap = new Map<string, string>();
      const el = {
        tagName: tag,
        parentElement: null as unknown,
        childNodes: hasText ? [{ nodeType: 3, nodeValue: 'Sample text' }] : [],
        attributes: new Map<string, string>(),
        setAttribute(k: string, v: string) {
          this.attributes.set(k, v);
        },
        removeAttribute(k: string) {
          this.attributes.delete(k);
        },
        getAttribute(k: string) {
          return this.attributes.get(k) ?? null;
        },
        style: {
          getPropertyValue: (p: string) => styleMap.get(p) ?? '',
          getPropertyPriority: () => '',
          setProperty: (p: string, v: string) => {
            if (tag !== 'HTML') {
              events.push('write');
            }
            styleMap.set(p, v);
          },
          removeProperty: (p: string) => {
            styleMap.delete(p);
          },
        },
        _bg: bg,
        _color: color,
      };
      return el;
    };

    const html = makeMockEl('HTML', 'transparent', 'rgb(0, 0, 0)', false);
    const body = makeMockEl('BODY', 'rgb(255, 255, 255)', 'rgb(20, 20, 20)', true);
    const box = makeMockEl('DIV', 'rgb(245, 245, 245)', 'rgb(25, 25, 25)', true);
    const p1 = makeMockEl('P', 'transparent', 'rgb(30, 30, 30)', true);
    const p2 = makeMockEl('P', 'transparent', 'rgb(30, 30, 30)', true);
    box.parentElement = body;
    p1.parentElement = box;
    p2.parentElement = box;

    (body as unknown as { querySelectorAll: () => unknown[] }).querySelectorAll = () => [box, p1, p2];

    const fakeDoc = {
      documentElement: html,
      body,
      defaultView: {
        getComputedStyle(el: { _bg: string; _color: string }) {
          events.push('read');
          return {
            backgroundColor: el._bg,
            color: el._color,
            borderTopWidth: '0px',
            borderRightWidth: '0px',
            borderBottomWidth: '0px',
            borderLeftWidth: '0px',
            borderTopColor: 'transparent',
            borderRightColor: 'transparent',
            borderBottomColor: 'transparent',
            borderLeftColor: 'transparent',
          };
        },
      },
      querySelectorAll: () => [body, box],
    } as unknown as Document;

    const darkSettings: ReaderSettings = {
      scope: 'global',
      theme: 'dark',
      customBgColor: '#FAF8F5',
      fontScale: 100,
      maxWidthPx: 720,
      widthMode: 'fit-width',
      epubWidthMode: 'fixed',
      pdfWidthMode: 'fit-width',
      lineHeight: 1.65,
      paragraphSpacingEm: 0.45,
      pdfTrimMargins: false,
      pdfDarkStyle: 'soft',
      epubFlowMode: 'scrolled',
      epubColumnMode: 'auto',
      tocDocked: false,
      aiDocked: false,
      libraryViewMode: 'grid',
      dailyGoalMinutes: 30,
      updatedAt: 0,
    };

    applyThemeToDocument(fakeDoc, darkSettings);

    const firstWriteIdx = events.indexOf('write');
    const lastReadIdx = events.lastIndexOf('read');
    expect(firstWriteIdx).toBeGreaterThan(0);
    expect(lastReadIdx).toBeLessThan(firstWriteIdx);
  });
});

describe('v2.4 Performance CSS & React Contracts', () => {
  it('applies CSS containment and visible-only shimmer on PDF slots and deferred search in Bookshelf', () => {
    const pdfCss = readFileSync(resolve(__dirname, '../pdfReader.css'), 'utf8');
    expect(pdfCss).toContain('contain: layout style paint;');
    expect(pdfCss).toContain(".pdf-page-slot[data-visible='true']:not([data-rendered='true'])::before");

    const bookshelfSrc = readFileSync(resolve(__dirname, '../../pages/BookshelfPage.tsx'), 'utf8');
    expect(bookshelfSrc).toContain('useDeferredValue');
    expect(bookshelfSrc).toContain('IntersectionObserver');
  });
});
