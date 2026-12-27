import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildOptInProsePrefsCss,
  computeScaledPx,
} from '../styleInjector';
import { pickInitialEpubSearchMatchIndex } from '../ReaderEngine';
import {
  buildPdfSpreadGroups,
  computeEffectivePageRotation,
  parsePdfPageRotations,
  serializePdfPageRotations,
} from '../PdfReaderEngine';
import {
  collectSnapshotAssets,
  formatAnnotationsToMarkdown,
  type AnnotationRecord,
} from '../annotations';
import {
  buildPerBookMarkdownBundle,
  sanitizeExportFilenameBase,
} from '../../components/bookshelf/GlobalNotesView';
import { clampSplitRatio } from '../../components/reader/SplitReaderPane';
import { filterAndSortBooks } from '../../components/bookshelf/bookshelfUtils';
import { isLikelyVisionModelClient } from '../aiPrompts';
import { DEFAULT_READER_SETTINGS } from '../../stores/useSettingsStore';
import type { BookRecord, GlobalAnnotationItem } from '../../types/library';

describe('v4.0.0 bug fixes & core regressions', () => {
  it('B1: declares dialog:allow-save, fullscreen capabilities, and snippet asset scope', () => {
    const caps = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/capabilities/default.json'), 'utf8'),
    );
    expect(caps.permissions).toContain('dialog:allow-save');
    expect(caps.permissions).toContain('core:window:allow-set-fullscreen');
    expect(caps.permissions).toContain('core:window:allow-is-fullscreen');

    const conf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    );
    expect(conf.app.security.assetProtocol.scope).toContain('$APPDATA/snippets/**');
  });

  it('B2: allows proportional EPUB font scaling smoothly across 50%..200%', () => {
    expect(computeScaledPx(16, 50)).toBe(8);
    expect(computeScaledPx(16, 60)).toBe(9.6);
    expect(computeScaledPx(16, 75)).toBe(12);
    expect(computeScaledPx(16, 100)).toBe(16);
    expect(computeScaledPx(16, 200)).toBe(32);
    expect(computeScaledPx(16, 10)).toBe(8);
  });

  it('B3: prioritizes EPUB search matches at or after the active chapter', () => {
    const matches = [
      { sectionIndex: 0 },
      { sectionIndex: 2 },
      { sectionIndex: 6 },
      { sectionIndex: 9 },
    ];
    expect(pickInitialEpubSearchMatchIndex(matches, 5, false)).toBe(2);
    expect(pickInitialEpubSearchMatchIndex(matches, 12, false)).toBe(-1);
    expect(pickInitialEpubSearchMatchIndex(matches, 12, true)).toBe(0);
    expect(pickInitialEpubSearchMatchIndex([], 3, true)).toBe(-1);
  });

  it('B7: deduplicates per-book Markdown filenames when same-title EPUB & PDF exist', () => {
    expect(sanitizeExportFilenameBase('A: B / C? * "Test"...')).toBe('A B C Test');
    const items: GlobalAnnotationItem[] = [
      {
        id: '1',
        bookId: 'book-epub-1',
        kind: 'highlight',
        anchor: 'epubcfi(/6/2)',
        pageNumber: 0,
        chapterLabel: 'Ch 1',
        quote: 'Quote A',
        note: '',
        color: 'amber',
        rectsJson: null,
        createdAt: 1,
        updatedAt: 1,
        bookTitle: 'DDIA',
        bookAuthor: 'Martin',
        bookFormat: 'epub',
        bookCoverPath: null,
        bookShelfId: null,
      },
      {
        id: '2',
        bookId: 'book-pdf-1',
        kind: 'highlight',
        anchor: 'pdf:p=2&y=0.1',
        pageNumber: 2,
        chapterLabel: 'Page 2',
        quote: 'Quote B',
        note: '',
        color: 'sky',
        rectsJson: null,
        createdAt: 2,
        updatedAt: 2,
        bookTitle: 'DDIA',
        bookAuthor: 'Martin',
        bookFormat: 'pdf',
        bookCoverPath: null,
        bookShelfId: null,
      },
    ];
    const bundle = buildPerBookMarkdownBundle(items);
    expect(bundle).toHaveLength(2);
    expect(bundle[0].fileName).not.toBe(bundle[1].fileName);
    expect(bundle[0].fileName).toContain('(EPUB)');
    expect(bundle[1].fileName).toContain('(PDF)');
  });
});

describe('v4.0.0 gentle typography, PDF spreads/rotation, snapshots & split view', () => {
  it('injects zero CSS when prose typography prefs are Publisher Original', () => {
    expect(buildOptInProsePrefsCss(DEFAULT_READER_SETTINGS)).toBe('');
  });

  it('targets only prose blocks and exempts monospace code from weight boost / font override', () => {
    const css = buildOptInProsePrefsCss({
      ...DEFAULT_READER_SETTINGS,
      proseFontFamily: 'serif',
      fontWeightBoost: 100,
      proseAlign: 'justify',
    });
    expect(css).toContain('font-family:');
    expect(css).toContain('text-align: justify');
    expect(css).toContain('hyphens: auto');
    expect(css).toContain('pre, code, kbd, samp');
    expect(css).toContain('-webkit-text-stroke: 0');
  });

  it('pairs PDF pages correctly for single, spread with cover alone, and spread without cover', () => {
    expect(buildPdfSpreadGroups(5, false, true)).toEqual([[1], [2], [3], [4], [5]]);
    expect(buildPdfSpreadGroups(5, true, true)).toEqual([[1], [2, 3], [4, 5]]);
    expect(buildPdfSpreadGroups(4, true, true)).toEqual([[1], [2, 3], [4]]);
    expect(buildPdfSpreadGroups(5, true, false)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('computes composite PDF page rotations and normalizes persisted per-page maps', () => {
    expect(computeEffectivePageRotation(0, 90, 90)).toBe(180);
    expect(computeEffectivePageRotation(90, 270, 90)).toBe(90);
    expect(computeEffectivePageRotation(0, -90, 0)).toBe(270);

    const parsed = parsePdfPageRotations('{"3": 90, "7": 450, "8": 360, "bad": 90}');
    expect(parsed).toEqual({ 3: 90, 7: 90 });
    expect(serializePdfPageRotations({ 3: 90, 4: 0, 5: -90 })).toBe('{"3":90,"5":270}');
  });

  it('exports PDF snapshot annotations with relative ./assets/ markdown links & asset refs', () => {
    const anns: AnnotationRecord[] = [
      {
        id: 'snap-1',
        bookId: 'b1',
        kind: 'snapshot',
        anchor: 'pdf:p=12&y=0.2',
        pageNumber: 12,
        chapterLabel: 'Architecture',
        quote: 'Consensus flow',
        note: 'Key diagram',
        color: 'sky',
        rectsJson: null,
        imagePath: 'C:\\AppData\\snippets\\snap-b1-abc.png',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      },
    ];
    const md = formatAnnotationsToMarkdown(
      { title: 'Distributed Systems', author: 'A. Author', format: 'pdf' },
      anns,
      1700000000000,
    );
    expect(md).toContain('![Snapshot (Architecture (Page 12))](./assets/snap-b1-abc.png)');
    expect(collectSnapshotAssets(anns)).toEqual([
      { sourcePath: 'C:\\AppData\\snippets\\snap-b1-abc.png', targetName: 'snap-b1-abc.png' },
    ]);
  });

  it('clamps split-pane ratio, detects multimodal models, and cross-filters books by tags', () => {
    expect(clampSplitRatio(0.1)).toBe(0.3);
    expect(clampSplitRatio(0.95)).toBe(0.7);
    expect(clampSplitRatio(0.55)).toBe(0.55);

    expect(isLikelyVisionModelClient('deepseek-flash')).toBe(false);
    expect(isLikelyVisionModelClient('gpt-4o-mini')).toBe(true);
    expect(isLikelyVisionModelClient('gemini-2.5-flash')).toBe(true);

    const sampleBooks: BookRecord[] = [
      {
        id: 'b1',
        format: 'epub',
        filePath: 'a.epub',
        title: 'DDIA',
        author: 'Martin',
        coverPath: null,
        status: 'ok',
        lastCfi: null,
        progress: 0.2,
        addedAt: 1,
        lastOpenedAt: 10,
        shelfId: null,
        metadataEdited: false,
        readingStatus: 'reading',
        totalReadingSeconds: 100,
        tags: [
          { id: 't1', name: 'distributed', color: '#3b82f6', createdAt: 1, updatedAt: 1 },
          { id: 't2', name: 'classic', color: '#10b981', createdAt: 1, updatedAt: 1 },
        ],
      },
      {
        id: 'b2',
        format: 'pdf',
        filePath: 'b.pdf',
        title: 'Rust Book',
        author: 'Klabnik',
        coverPath: null,
        status: 'ok',
        lastCfi: null,
        progress: 0,
        addedAt: 2,
        lastOpenedAt: 20,
        shelfId: null,
        metadataEdited: false,
        readingStatus: 'unread',
        totalReadingSeconds: 0,
        tags: [{ id: 't2', name: 'classic', color: '#10b981', createdAt: 1, updatedAt: 1 }],
      },
    ];
    expect(filterAndSortBooks(sampleBooks, '', 'all', 'recent', 'all', 'all', ['t1']).map((b) => b.id)).toEqual(['b1']);
    expect(filterAndSortBooks(sampleBooks, '', 'all', 'recent', 'all', 'all', ['t2']).length).toBe(2);
    expect(filterAndSortBooks(sampleBooks, 'distributed', 'all', 'recent', 'all', 'all').map((b) => b.id)).toEqual(['b1']);
  });

  it('keeps package.json, Cargo.toml, and tauri.conf.json versions strictly synced', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../../package.json'), 'utf8'));
    const tauriConf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    );
    const cargoToml = readFileSync(resolve(__dirname, '../../../src-tauri/Cargo.toml'), 'utf8');
    expect(pkg.version).toMatch(/^4\.\d+\.\d+$/);
    expect(tauriConf.version).toBe(pkg.version);
    expect(cargoToml).toContain(`version = "${pkg.version}"`);
  });
});
