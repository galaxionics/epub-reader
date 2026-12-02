import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ProgressTracker } from '../progressTracker';
import { normalizeToc } from '../ReaderEngine';
import { isEditableTarget, translateIframePointerToHost } from '../eventBridge';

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
});
