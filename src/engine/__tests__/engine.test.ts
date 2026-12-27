import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ProgressTracker } from '../progressTracker';
import { normalizeToc, ReaderEngine } from '../ReaderEngine';
import {
  extractClickedBlockFigure,
  isEditableTarget,
  translateIframePointerToHost,
} from '../eventBridge';
import { clampLightboxZoom } from '../../components/reader/ImageLightbox';

describe('ProgressTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ignores updates while disabled during initial CFI restoration', async () => {
    const saveFn = vi.fn().mockResolvedValue(undefined);
    const tracker = new ProgressTracker(saveFn, 500);

    tracker.record({
      bookId: 'b1',
      cfi: 'epubcfi(/6/2!/4/2)',
      progress: 0.0,
      sectionIndex: 0,
    });
    vi.advanceTimersByTime(1000);
    await tracker.flush();

    expect(saveFn).not.toHaveBeenCalled();
  });

  it('debounces intra-section scroll updates by 500ms and saves latest CFI', async () => {
    const saveFn = vi.fn().mockResolvedValue(undefined);
    const tracker = new ProgressTracker(saveFn, 500);
    tracker.setEnabled(true);

    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/4!/4/2)', progress: 0.1, sectionIndex: 1 });
    vi.advanceTimersByTime(300);
    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/4!/4/6)', progress: 0.14, sectionIndex: 1 });
    vi.advanceTimersByTime(300);
    expect(saveFn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);
    await Promise.resolve();
    expect(saveFn).toHaveBeenCalledTimes(1);
    expect(saveFn).toHaveBeenCalledWith('b1', 'epubcfi(/6/4!/4/6)', 0.14);
  });

  it('flushes immediately when crossing into a new section', async () => {
    const saveFn = vi.fn().mockResolvedValue(undefined);
    const tracker = new ProgressTracker(saveFn, 500);
    tracker.setEnabled(true);

    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/4!/4/2)', progress: 0.2, sectionIndex: 1 });
    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/6!/4/2)', progress: 0.35, sectionIndex: 2 });
    await Promise.resolve();

    expect(saveFn).toHaveBeenCalledTimes(1);
    expect(saveFn).toHaveBeenCalledWith('b1', 'epubcfi(/6/6!/4/2)', 0.35);
  });

  it('clamps out-of-range progress and deduplicates identical flushes', async () => {
    const saveFn = vi.fn().mockResolvedValue(undefined);
    const tracker = new ProgressTracker(saveFn, 500);
    tracker.setEnabled(true);

    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/8!/4/2)', progress: 1.4, sectionIndex: 3 });
    await tracker.flush();
    tracker.record({ bookId: 'b1', cfi: 'epubcfi(/6/8!/4/2)', progress: 1.0, sectionIndex: 3 });
    await tracker.flush();

    expect(saveFn).toHaveBeenCalledTimes(1);
    expect(saveFn).toHaveBeenCalledWith('b1', 'epubcfi(/6/8!/4/2)', 1);
  });
});

describe('normalizeToc', () => {
  it('normalizes nested TOC items and trims whitespace', () => {
    const toc = normalizeToc([
      {
        label: '  Chapter 1:\n  The Surprising Power  ',
        href: 'Text/ch01.xhtml',
        subitems: [
          { label: '  Section 1.1 ', href: 'Text/ch01.xhtml#s1' },
          { label: '', href: 'Text/ch01.xhtml#s2', subitems: null },
        ],
      },
    ]);

    expect(toc).toHaveLength(1);
    expect(toc[0].id).toBe('toc-0');
    expect(toc[0].label).toBe('Chapter 1: The Surprising Power');
    expect(toc[0].href).toBe('Text/ch01.xhtml');
    expect(toc[0].subitems).toHaveLength(2);
    expect(toc[0].subitems[0]).toEqual({
      id: 'toc-0-0',
      label: 'Section 1.1',
      href: 'Text/ch01.xhtml#s1',
      subitems: [],
    });
    expect(toc[0].subitems[1].label).toBe('Section 2');
  });

  it('handles numeric TOC IDs assigned by foliate-js TOCProgress without throwing', () => {
    const toc = normalizeToc([
      {
        id: 0,
        label: 'Introduction',
        href: 'Text/intro.xhtml',
        subitems: [{ id: 1, label: 'Subheading', href: 'Text/intro.xhtml#sub' }],
      },
      {
        id: 2,
        label: 'Chapter 1',
        href: 'Text/ch1.xhtml',
      },
    ]);

    expect(toc).toHaveLength(2);
    expect(toc[0].id).toBe('toc-0');
    expect(toc[0].subitems[0].id).toBe('toc-0-1');
    expect(toc[1].id).toBe('toc-2');
  });
});

describe('eventBridge helpers', () => {
  it('detects editable targets accurately', () => {
    expect(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'textarea' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'P' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('translates iframe pointer coordinates accurately under closed shadow DOM fallback', () => {
    const fakeDoc = { defaultView: { frameElement: null } } as unknown as Document;
    const pos = translateIframePointerToHost(fakeDoc, 320, 1972, {
      getHostOrigin: () => ({ top: 0, left: 0 }),
      getScrollOffset: () => 2000,
      getTopMargin: () => 48,
    });
    expect(pos).toEqual({ clientX: 320, clientY: 20 });
  });

  it('uses frameElement bounding rect when available', () => {
    const fakeDoc = {
      defaultView: {
        frameElement: {
          getBoundingClientRect: () => ({ left: 10, top: -1952 }),
        },
      },
    } as unknown as Document;
    const pos = translateIframePointerToHost(fakeDoc, 320, 1972, {
      getHostOrigin: () => ({ top: 0, left: 0 }),
      getScrollOffset: () => 0,
      getTopMargin: () => 0,
    });
    expect(pos).toEqual({ clientX: 330, clientY: 20 });
  });

  it('extracts standalone block figure clicks safely across realms and ignores inline icons or links', () => {
    const fakeFigure = {
      nodeType: 1,
      tagName: 'FIGURE',
      parentElement: null,
      querySelector: (sel: string) =>
        sel === 'figcaption' ? { textContent: '  1% Better Every Day  ' } : null,
    };
    const fakeBlockImg = {
      nodeType: 1,
      tagName: 'IMG',
      currentSrc: 'blob:http://localhost/chart-1.png',
      naturalWidth: 1200,
      naturalHeight: 900,
      parentElement: fakeFigure,
      getAttribute: (attr: string) => {
        if (attr === 'data-reader-figure') return 'block';
        if (attr === 'alt') return 'Habit curve';
        return null;
      },
    };
    expect(extractClickedBlockFigure(fakeBlockImg as unknown as EventTarget)).toEqual({
      src: 'blob:http://localhost/chart-1.png',
      alt: 'Habit curve',
      caption: '1% Better Every Day',
      naturalWidth: 1200,
      naturalHeight: 900,
    });

    // Inline icon (data-reader-figure="inline") must not open lightbox
    const fakeInlineImg = {
      nodeType: 1,
      tagName: 'IMG',
      currentSrc: 'blob:http://localhost/star.png',
      parentElement: null,
      getAttribute: (attr: string) => (attr === 'data-reader-figure' ? 'inline' : null),
    };
    expect(extractClickedBlockFigure(fakeInlineImg as unknown as EventTarget)).toBeNull();

    // Block image inside an active <a href="..."> must preserve hyperlink navigation
    const fakeAnchor = {
      nodeType: 1,
      tagName: 'A',
      parentElement: null,
      getAttribute: (attr: string) => (attr === 'href' ? 'chapter2.xhtml' : null),
    };
    const fakeLinkedImg = {
      nodeType: 1,
      tagName: 'IMG',
      currentSrc: 'blob:http://localhost/cover.png',
      parentElement: fakeAnchor,
      getAttribute: (attr: string) => (attr === 'data-reader-figure' ? 'block' : null),
    };
    expect(extractClickedBlockFigure(fakeLinkedImg as unknown as EventTarget)).toBeNull();
  });

  it('clamps ImageLightbox zoom safely within 100%..300%', () => {
    expect(clampLightboxZoom(50)).toBe(100);
    expect(clampLightboxZoom(175.4)).toBe(175);
    expect(clampLightboxZoom(450)).toBe(300);
    expect(clampLightboxZoom(Number.NaN)).toBe(100);
  });
});

describe('ReaderEngine vertical line scrolling & renderer width ordering', () => {
  it('scrolls within current chapter bounds on ArrowDown/ArrowUp without jumping chapters', async () => {
    const fakeContainer = { clientWidth: 1200, clientHeight: 800 } as unknown as HTMLElement;
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    (globalThis as unknown as Record<string, unknown>).window = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as unknown as Record<string, unknown>).document = {
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    try {
      const engine = new ReaderEngine(fakeContainer);
      const next = vi.fn().mockResolvedValue(undefined);
      const prev = vi.fn().mockResolvedValue(undefined);
      const attrOrder: string[] = [];
      const fakeRenderer = {
        start: 120,
        end: 920,
        viewSize: 2000,
        size: 800,
        setAttribute: vi.fn((name: string) => attrOrder.push(name)),
        setStyles: vi.fn(),
        getContents: () => [],
      };
      (engine as unknown as { view: unknown }).view = {
        next,
        prev,
        close: vi.fn(),
        remove: vi.fn(),
        renderer: fakeRenderer,
      };

      // Mid-chapter: both down & up scroll by default 84px
      await engine.scrollLineDown();
      await engine.scrollLineUp();
      expect(next).toHaveBeenCalledWith(84);
      expect(prev).toHaveBeenCalledWith(84);

      // At very top (start=0): ArrowUp must NOT trigger prev() chapter jump
      next.mockClear();
      prev.mockClear();
      fakeRenderer.start = 0;
      await engine.scrollLineUp();
      expect(prev).not.toHaveBeenCalled();

      // At very bottom (viewSize - end <= 2): ArrowDown must NOT trigger next() chapter jump
      fakeRenderer.end = 1999;
      await engine.scrollLineDown();
      expect(next).not.toHaveBeenCalled();

      // applySettings sets `gap` BEFORE `max-inline-size` so foliate-paginator renders with updated gap
      engine.applySettings({
        scope: 'global',
        theme: 'default',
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
      });
      expect(attrOrder).toContain('gap');
      expect(attrOrder).toContain('max-inline-size');
      expect(attrOrder.indexOf('gap')).toBeLessThan(attrOrder.indexOf('max-inline-size'));

      await engine.destroy();
    } finally {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
    }
  });
});
