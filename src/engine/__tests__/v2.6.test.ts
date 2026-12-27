import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookRecord } from '../../types/library';
import {
  filterAndSortBooks,
  pickContinueReadingBook,
} from '../../components/bookshelf/bookshelfUtils';
import {
  formatAnnotationsToMarkdown,
  normalizeClientRectsToStagePct,
  parseAnnotationRects,
  type AnnotationRecord,
} from '../annotations';
import { pickInitialPdfSearchMatchIndex } from '../PdfReaderEngine';
import { ipc } from '../../types/ipc';
import { DEFAULT_READER_SETTINGS, useSettingsStore } from '../../stores/useSettingsStore';

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 'b1',
    format: 'epub',
    filePath: 'C:/books/sample.epub',
    title: 'Sample Book',
    author: 'Author Name',
    coverPath: null,
    status: 'ok',
    lastCfi: null,
    progress: 0,
    addedAt: 1000,
    lastOpenedAt: null,
    shelfId: null,
    metadataEdited: false,
    readingStatus: 'unread',
    totalReadingSeconds: 0,
    ...overrides,
  };
}

describe('v2.6 Bookshelf Folder Filtering & Continue Reading', () => {
  const books: BookRecord[] = [
    makeBook({ id: 'b1', title: 'Systems Performance', shelfId: 'shelf-tech', lastOpenedAt: 500, progress: 0.4 }),
    makeBook({ id: 'b2', title: 'Dune', shelfId: 'shelf-fiction', lastOpenedAt: 900, progress: 0.2 }),
    makeBook({ id: 'b3', title: 'Unsorted Paper', shelfId: null, format: 'pdf', lastOpenedAt: 200, progress: 0.1 }),
  ];

  it('filters books by all, uncategorized, and specific folder ID', () => {
    expect(filterAndSortBooks(books, '', 'all', 'recent', 'all').map((b) => b.id)).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    expect(filterAndSortBooks(books, '', 'all', 'recent', 'uncategorized').map((b) => b.id)).toEqual([
      'b3',
    ]);
    expect(filterAndSortBooks(books, '', 'all', 'recent', 'shelf-tech').map((b) => b.id)).toEqual([
      'b1',
    ]);
  });

  it('scopes Continue Reading hero book to active folder filter', () => {
    expect(pickContinueReadingBook(books, 'all')?.id).toBe('b2');
    expect(pickContinueReadingBook(books, 'shelf-tech')?.id).toBe('b1');
    expect(pickContinueReadingBook(books, 'uncategorized')?.id).toBe('b3');
    expect(pickContinueReadingBook(books, 'nonexistent')).toBeNull();
  });
});

describe('v2.6 Bookmarks, Highlights & Markdown Export', () => {
  it('normalizes client rects into clamped stage percentages and merges same-line spans', () => {
    const stageRect = { left: 100, top: 200, right: 500, bottom: 800, width: 400, height: 600 };
    const rects = normalizeClientRectsToStagePct(
      [
        { left: 140, top: 260, right: 200, bottom: 278, width: 60, height: 18 },
        { left: 201, top: 261, right: 280, bottom: 278, width: 79, height: 17 },
        { left: 140, top: 300, right: 220, bottom: 318, width: 80, height: 18 },
        // Out-of-bounds rect should be excluded
        { left: 10, top: 10, right: 50, bottom: 30, width: 40, height: 20 },
      ],
      stageRect,
    );

    expect(rects).toHaveLength(2);
    expect(rects[0].leftPct).toBeCloseTo(10, 1);
    expect(rects[0].widthPct).toBeCloseTo(35, 1);
    expect(rects[1].topPct).toBeCloseTo(16.667, 1);

    const reparsed = parseAnnotationRects(JSON.stringify(rects));
    expect(reparsed).toEqual(rects);
    expect(parseAnnotationRects('not-json')).toEqual([]);
  });

  it('formats bookmarks and grouped highlights cleanly to Markdown', () => {
    const book = makeBook({ title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann' });
    const annotations: AnnotationRecord[] = [
      {
        id: 'a1',
        bookId: 'b1',
        kind: 'bookmark',
        anchor: 'epubcfi(/6/4!/4/2)',
        pageNumber: 1,
        chapterLabel: 'Chapter 1',
        quote: '',
        note: '',
        color: 'amber',
        rectsJson: null,
        createdAt: Date.UTC(2026, 0, 10),
        updatedAt: Date.UTC(2026, 0, 10),
      },
      {
        id: 'a2',
        bookId: 'b1',
        kind: 'highlight',
        anchor: 'epubcfi(/6/6!/4/10,/1:0,/1:24)',
        pageNumber: 2,
        chapterLabel: 'Chapter 2',
        quote: 'Reliability means continuing to work correctly.',
        note: 'Key definition',
        color: 'sage',
        rectsJson: null,
        createdAt: Date.UTC(2026, 0, 11),
        updatedAt: Date.UTC(2026, 0, 11),
      },
    ];

    const md = formatAnnotationsToMarkdown(book, annotations, Date.UTC(2026, 0, 12));
    expect(md).toContain('# Designing Data-Intensive Applications');
    expect(md).toContain('*by Martin Kleppmann*');
    expect(md).toContain('## Bookmarks');
    expect(md).toContain('**Chapter 1**');
    expect(md).toContain('## Highlights & Notes');
    expect(md).toContain('### Chapter 2');
    expect(md).toContain('> Reliability means continuing to work correctly.');
    expect(md).toContain('**Note:** Key definition');
    expect(md).toContain('*Sage · 2026-01-11*');
  });
});

describe('v2.6 PDF Search Match Jump Fix', () => {
  it('waits for matches >= currentPage during streaming instead of locking onto earlier pages', () => {
    const earlyBatchMatches = [{ pageNumber: 2 }, { pageNumber: 5 }];
    // Reading page 50 while search is still running -> must NOT lock onto page 2 yet!
    expect(pickInitialPdfSearchMatchIndex(earlyBatchMatches, 50, false)).toBe(-1);

    // Next batch includes page 55 -> locks onto page 55 (index 2)
    const midMatches = [...earlyBatchMatches, { pageNumber: 55 }, { pageNumber: 80 }];
    expect(pickInitialPdfSearchMatchIndex(midMatches, 50, false)).toBe(2);

    // If search finishes and all matches were before currentPage, fall back to index 0
    expect(pickInitialPdfSearchMatchIndex(earlyBatchMatches, 50, true)).toBe(0);
  });
});

describe('v2.6 Settings Debounce & Out-of-Order IPC Protection', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).window;
  });

  it('coalesces rapid continuous slider updates and drops stale out-of-order IPC responses', async () => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>).window = { __TAURI_INTERNALS__: {} };

    useSettingsStore.setState({
      settings: { ...DEFAULT_READER_SETTINGS },
      globalSettings: { ...DEFAULT_READER_SETTINGS },
      activeScope: 'global',
      loaded: true,
      error: null,
    });

    let resolveFirst!: (val: typeof DEFAULT_READER_SETTINGS) => void;
    const updateSpy = vi
      .spyOn(ipc, 'updateSettings')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...DEFAULT_READER_SETTINGS, fontScale: 140 });

    // Rapid slider drags: 110 -> 120 -> 130 within 160ms
    const p1 = useSettingsStore.getState().setFontScale(110);
    const p2 = useSettingsStore.getState().setFontScale(120);
    const p3 = useSettingsStore.getState().setFontScale(130);

    // Optimistic state updates immediately without firing IPC yet
    expect(useSettingsStore.getState().settings.fontScale).toBe(130);
    expect(updateSpy).not.toHaveBeenCalled();

    // Advance debounce timer -> coalesced into ONE IPC call with fontScale=130
    await vi.advanceTimersByTimeAsync(170);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ fontScale: 130 }));

    // Before first IPC resolves, user drags further to 140 and flushes
    const p4 = useSettingsStore.getState().setFontScale(140);
    await vi.advanceTimersByTimeAsync(170);
    expect(updateSpy).toHaveBeenCalledTimes(2);

    // Resolve the OLD in-flight IPC (130) AFTER 140 was issued -> must NOT snap UI back to 130!
    resolveFirst({ ...DEFAULT_READER_SETTINGS, fontScale: 130 });
    await Promise.all([p1, p2, p3, p4]);
    expect(useSettingsStore.getState().settings.fontScale).toBe(140);
  });

  it('starts new PDFs at clean 100% auto zoom instead of inheriting global EPUB fontScale', async () => {
    (globalThis as Record<string, unknown>).window = { __TAURI_INTERNALS__: {} };

    const epubGlobal = {
      ...DEFAULT_READER_SETTINGS,
      scope: 'global',
      theme: 'sepia' as const,
      fontScale: 150,
      maxWidthPx: 880,
      pdfWidthMode: 'fit-width' as const,
      pdfTrimMargins: true,
      pdfDarkStyle: 'ink' as const,
    };

    useSettingsStore.setState({
      settings: epubGlobal,
      globalSettings: epubGlobal,
      activeScope: 'global',
      loaded: true,
      error: null,
    });

    // Case 1: New PDF has no dedicated row -> backend falls back to returning scope='global'
    vi.spyOn(ipc, 'getSettings').mockResolvedValueOnce(epubGlobal);
    const freshPdf = await useSettingsStore.getState().loadBookPdfSettings('pdf-new');
    expect(freshPdf.scope).toBe('book:pdf-new');
    expect(freshPdf.theme).toBe('sepia');
    expect(freshPdf.fontScale).toBe(100);
    expect(freshPdf.pdfWidthMode).toBe('auto');
    expect(freshPdf.maxWidthPx).toBe(720);
    expect(freshPdf.pdfTrimMargins).toBe(false);
    expect(freshPdf.pdfDarkStyle).toBe('ink');

    // Case 2: Previously customized PDF has its own row (scope='book:pdf-saved') -> restore it
    vi.spyOn(ipc, 'getSettings').mockResolvedValueOnce({
      ...DEFAULT_READER_SETTINGS,
      scope: 'book:pdf-saved',
      fontScale: 125,
      pdfWidthMode: 'fixed',
      maxWidthPx: 960,
      pdfTrimMargins: true,
    });
    const savedPdf = await useSettingsStore.getState().loadBookPdfSettings('pdf-saved');
    expect(savedPdf.fontScale).toBe(125);
    expect(savedPdf.pdfWidthMode).toBe('fixed');
    expect(savedPdf.maxWidthPx).toBe(960);
    expect(savedPdf.pdfTrimMargins).toBe(true);
  });

  it('resets PDF zoom to 100% when switching PDF width mode while preserving EPUB fontScale', async () => {
    (globalThis as Record<string, unknown>).window = { __TAURI_INTERNALS__: {} };

    // PDF scope currently zoomed to 150% in fit-width mode
    const pdfState = {
      ...DEFAULT_READER_SETTINGS,
      scope: 'book:pdf-1',
      fontScale: 150,
      pdfWidthMode: 'fit-width' as const,
    };
    useSettingsStore.setState({
      settings: pdfState,
      globalSettings: { ...DEFAULT_READER_SETTINGS, fontScale: 150 },
      activeScope: 'book:pdf-1',
      loaded: true,
      error: null,
    });

    const updateSpy = vi
      .spyOn(ipc, 'updateSettings')
      .mockResolvedValueOnce({
        ...DEFAULT_READER_SETTINGS,
        scope: 'book:pdf-1',
        pdfWidthMode: 'auto',
        fontScale: 100,
      })
      .mockResolvedValueOnce({
        ...DEFAULT_READER_SETTINGS,
        scope: 'global',
        epubWidthMode: 'fit-width',
        fontScale: 150,
      });

    const afterPdfSwitch = await useSettingsStore.getState().setWidthModeForFormat('pdf', 'auto');
    expect(afterPdfSwitch.pdfWidthMode).toBe('auto');
    expect(afterPdfSwitch.fontScale).toBe(100);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'book:pdf-1',
        pdfWidthMode: 'auto',
        fontScale: 100,
      }),
    );

    // EPUB switching width mode must NOT reset fontScale
    useSettingsStore.getState().restoreGlobalSettings();
    const afterEpubSwitch = await useSettingsStore
      .getState()
      .setWidthModeForFormat('epub', 'fit-width');
    expect(afterEpubSwitch.epubWidthMode).toBe('fit-width');
    expect(afterEpubSwitch.fontScale).toBe(150);
  });
});
