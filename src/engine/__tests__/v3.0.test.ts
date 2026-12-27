import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlignedBlockRangeReader } from '../epubRangeLoader';
import {
  contrastRatio,
  parseCssColor,
  resolveThemePalette,
} from '../darkModeAdapter';
import {
  DEFAULT_READER_SETTINGS,
  mergeGlobalAndBookSettings,
} from '../../stores/useSettingsStore';
import {
  formatLocalDateKey,
  formatReadingDuration,
  shouldCountReadingTick,
} from '../useReadingTimer';
import {
  formatTimeLeftLabel,
  resolveChapterLabelAtFraction,
} from '../../components/reader/ReadingScrubber';
import {
  flattenTocForPalette,
  matchesPaletteQuery,
} from '../../components/chrome/CommandPalette';
import { filterAndSortBooks } from '../../components/bookshelf/bookshelfUtils';
import {
  buildCombinedNotesMarkdown,
  buildPerBookMarkdownBundle,
} from '../../components/bookshelf/GlobalNotesView';
import type { BookRecord, GlobalAnnotationItem } from '../../types/library';
import type { ThemePreset } from '../../types/reader';

describe('v3.0.0 streaming EPUB range loader', () => {
  it('stitches cross-block reads, caches blocks with LRU eviction, and coalesces concurrent fetches', async () => {
    const payload = new Uint8Array(40_000);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 31 + 7) & 0xff;
    }

    let readCalls = 0;
    const reader = new AlignedBlockRangeReader(
      {
        fileSize: payload.length,
        readRange: async (offset, length) => {
          readCalls += 1;
          await new Promise((r) => setTimeout(r, 5));
          return payload.slice(offset, offset + length);
        },
      },
      4096,
      4,
    );

    // Concurrent reads into the same block should coalesce into a single IPC call
    const [a, b] = await Promise.all([
      reader.readUint8Array(100, 300),
      reader.readUint8Array(250, 200),
    ]);
    expect(readCalls).toBe(1);
    expect(Array.from(a)).toEqual(Array.from(payload.slice(100, 400)));
    expect(Array.from(b)).toEqual(Array.from(payload.slice(250, 450)));
    // Must own a zero-offset ArrayBuffer so zip.js `new DataView(bytes.buffer)` reads the exact slice
    expect(a.byteOffset).toBe(0);
    expect(a.buffer.byteLength).toBe(a.byteLength);
    expect(b.byteOffset).toBe(0);
    expect(b.buffer.byteLength).toBe(b.byteLength);

    // Cross-block read spanning blocks 0, 1, 2
    const cross = await reader.readUint8Array(4000, 5000);
    expect(Array.from(cross)).toEqual(Array.from(payload.slice(4000, 9000)));
    expect(cross.byteOffset).toBe(0);
    expect(cross.buffer.byteLength).toBe(cross.byteLength);
    expect(reader.stats.cacheHits).toBeGreaterThanOrEqual(1);

    // Evict older blocks once exceeding maxBlocks = 4
    for (let block = 3; block <= 8; block++) {
      await reader.readUint8Array(block * 4096, 64);
    }
    expect(reader.stats.cachedBlocks).toBeLessThanOrEqual(4);
  });

  it('parses a real ZIP archive via foliate-js zip.js when Central Directory sits mid-block', async () => {
    const zipMod = await import('../../vendor/foliate-js/vendor/zip.js');
    zipMod.configure({ useWebWorkers: false });

    // Build a valid minimal Stored (uncompressed) ZIP archive with > 512 bytes of data
    // so the Central Directory starts at a non-zero offset inside block 0 (blockSize = 4096)
    const nameBytes = new TextEncoder().encode('mimetype');
    const contentBytes = new TextEncoder().encode('application/epub+zip'.padEnd(600, ' '));
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
    let crc = 0xffffffff;
    for (const byte of contentBytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;

    const lfhLen = 30 + nameBytes.length;
    const cdOffset = lfhLen + contentBytes.length;
    const cdLen = 46 + nameBytes.length;
    const zipBuf = new Uint8Array(cdOffset + cdLen + 22);
    const dv = new DataView(zipBuf.buffer);

    // Local File Header
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, contentBytes.length, true);
    dv.setUint32(22, contentBytes.length, true);
    dv.setUint16(26, nameBytes.length, true);
    zipBuf.set(nameBytes, 30);
    zipBuf.set(contentBytes, lfhLen);

    // Central Directory Header (mid-block at offset > 600)
    dv.setUint32(cdOffset, 0x02014b50, true);
    dv.setUint16(cdOffset + 4, 20, true);
    dv.setUint16(cdOffset + 6, 20, true);
    dv.setUint32(cdOffset + 16, crc, true);
    dv.setUint32(cdOffset + 20, contentBytes.length, true);
    dv.setUint32(cdOffset + 24, contentBytes.length, true);
    dv.setUint16(cdOffset + 28, nameBytes.length, true);
    zipBuf.set(nameBytes, cdOffset + 46);

    // End of Central Directory Record
    const eocdr = cdOffset + cdLen;
    dv.setUint32(eocdr, 0x06054b50, true);
    dv.setUint16(eocdr + 8, 1, true);
    dv.setUint16(eocdr + 10, 1, true);
    dv.setUint32(eocdr + 12, cdLen, true);
    dv.setUint32(eocdr + 16, cdOffset, true);

    const reader = new AlignedBlockRangeReader(
      {
        fileSize: zipBuf.length,
        readRange: async (offset, length) => zipBuf.slice(offset, offset + length),
      },
      4096,
      4,
    );
    const zipReader = new zipMod.ZipReader(reader);
    const entries = await zipReader.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].filename).toBe('mimetype');
    const extracted = await entries[0].getData(new zipMod.TextWriter());
    expect(extracted.startsWith('application/epub+zip')).toBe(true);
    await zipReader.close();
  });
});

describe('v3.0.0 curated 9 themes WCAG contrast & per-book settings merge', () => {
  it('maintains WCAG AA >= 4.5 contrast across all 9 curated themes', () => {
    const presets: ThemePreset[] = [
      'default',
      'sepia',
      'solarized-light',
      'soft-gray',
      'forest',
      'dark',
      'nord',
      'solarized-dark',
      'oled',
    ];
    for (const theme of presets) {
      const palette = resolveThemePalette({ ...DEFAULT_READER_SETTINGS, theme });
      const bg = parseCssColor(palette.readerBg);
      const fg = parseCssColor(palette.readerFg === 'inherit' ? '#1F2328' : palette.readerFg);
      expect(bg).not.toBeNull();
      expect(fg).not.toBeNull();
      expect(contrastRatio(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('merges EPUB and PDF per-book layout independently from global theme & workspace docking', () => {
    const global = {
      ...DEFAULT_READER_SETTINGS,
      theme: 'nord' as const,
      tocDocked: true,
      aiDocked: true,
      dailyGoalMinutes: 45,
    };
    const epubBookRow = {
      ...DEFAULT_READER_SETTINGS,
      scope: 'book:novel-1',
      epubFlowMode: 'paginated' as const,
      epubColumnMode: 'double' as const,
      fontScale: 115,
      lineHeight: 1.8,
    };
    const mergedEpub = mergeGlobalAndBookSettings(global, epubBookRow, 'book:novel-1', 'epub');
    expect(mergedEpub.theme).toBe('nord');
    expect(mergedEpub.tocDocked).toBe(true);
    expect(mergedEpub.epubFlowMode).toBe('paginated');
    expect(mergedEpub.epubColumnMode).toBe('double');
    expect(mergedEpub.fontScale).toBe(115);

    const pdfBookRow = {
      ...DEFAULT_READER_SETTINGS,
      scope: 'book:paper-1',
      pdfWidthMode: 'fit-width' as const,
      pdfTrimMargins: true,
      fontScale: 130,
    };
    const mergedPdf = mergeGlobalAndBookSettings(global, pdfBookRow, 'book:paper-1', 'pdf');
    expect(mergedPdf.theme).toBe('nord');
    expect(mergedPdf.pdfTrimMargins).toBe(true);
    expect(mergedPdf.pdfWidthMode).toBe('fit-width');
    expect(mergedPdf.fontScale).toBe(130);
  });
});

describe('v3.0.0 idle-aware reading timer, scrubber, palette & library filters', () => {
  it('counts active focused ticks within 120s and pauses when idle or unfocused', () => {
    expect(
      shouldCountReadingTick({
        nowMs: 100_000,
        lastActivityMs: 40_000,
        isVisible: true,
        isFocused: true,
      }),
    ).toBe(true);
    expect(
      shouldCountReadingTick({
        nowMs: 200_000,
        lastActivityMs: 40_000,
        isVisible: true,
        isFocused: true,
      }),
    ).toBe(false);
    expect(
      shouldCountReadingTick({
        nowMs: 100_000,
        lastActivityMs: 99_000,
        isVisible: true,
        isFocused: false,
      }),
    ).toBe(false);
    expect(formatReadingDuration(0)).toBe('0m');
    expect(formatReadingDuration(45)).toBe('<1m');
    expect(formatReadingDuration(3720)).toBe('1h 2m');
    expect(formatLocalDateKey(new Date(2026, 11, 19))).toBe('2026-12-19');
  });

  it('resolves chapter tick labels and time-left formatting accurately', () => {
    const ticks = [
      { fraction: 0, label: 'Preface' },
      { fraction: 0.25, label: 'Chapter 1: Storage' },
      { fraction: 0.72, label: 'Chapter 2: Consensus' },
    ];
    expect(resolveChapterLabelAtFraction(ticks, 0.4, null)).toBe('Chapter 1: Storage');
    expect(resolveChapterLabelAtFraction(ticks, 0.8, null)).toBe('Chapter 2: Consensus');
    expect(formatTimeLeftLabel(0.3)).toBe('<1 min left');
    expect(formatTimeLeftLabel(14.2)).toBe('~14 min left');
    expect(formatTimeLeftLabel(75)).toBe('~1h 15m left');
  });

  it('flattens nested TOC for Command Palette and filters multi-token queries', () => {
    const flat = flattenTocForPalette([
      {
        id: '1',
        label: 'Part I',
        href: 'p1.xhtml',
        subitems: [{ id: '1-1', label: 'Transactions', href: 'ch7.xhtml', subitems: [] }],
      },
    ]);
    expect(flat).toHaveLength(2);
    expect(flat[1].depth).toBe(1);
    expect(
      matchesPaletteQuery({ title: 'Theme: Nord Night', keywords: 'dark blue' }, 'nord dark'),
    ).toBe(true);
    expect(
      matchesPaletteQuery({ title: 'Theme: Nord Night', keywords: 'dark blue' }, 'sepia'),
    ).toBe(false);
  });

  it('filters bookshelf by status and sorts by progress or readingTime', () => {
    const mk = (id: string, status: BookRecord['readingStatus'], progress: number, secs: number): BookRecord => ({
      id,
      format: 'epub',
      filePath: `C:\\${id}.epub`,
      title: id,
      author: 'Author',
      coverPath: null,
      status: 'ok',
      lastCfi: null,
      progress,
      addedAt: 100,
      lastOpenedAt: 100,
      shelfId: null,
      metadataEdited: false,
      readingStatus: status,
      totalReadingSeconds: secs,
    });
    const list = [
      mk('a', 'reading', 0.3, 1200),
      mk('b', 'finished', 1.0, 4800),
      mk('c', 'unread', 0.0, 0),
    ];
    expect(filterAndSortBooks(list, '', 'all', 'readingTime', 'all', 'all').map((b) => b.id)).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(filterAndSortBooks(list, '', 'all', 'progress', 'all', 'reading').map((b) => b.id)).toEqual([
      'a',
    ]);
  });

  it('builds combined and per-book Markdown export bundles cleanly', () => {
    const sample: GlobalAnnotationItem[] = [
      {
        id: 'n1',
        bookId: 'b1',
        kind: 'highlight',
        anchor: 'cfi1',
        pageNumber: 1,
        chapterLabel: 'Ch 1',
        quote: 'Replication keeps copies in sync.',
        note: 'Key idea',
        color: 'sky',
        rectsJson: null,
        createdAt: 100,
        updatedAt: 100,
        bookTitle: 'DDIA',
        bookAuthor: 'Martin Kleppmann',
        bookFormat: 'epub',
        bookCoverPath: null,
        bookShelfId: null,
      },
      {
        id: 'n2',
        bookId: 'b2',
        kind: 'bookmark',
        anchor: 'pdf:12:0.1',
        pageNumber: 12,
        chapterLabel: 'Page 12',
        quote: '',
        note: 'Revisit proof',
        color: 'amber',
        rectsJson: null,
        createdAt: 200,
        updatedAt: 200,
        bookTitle: 'TAOCP',
        bookAuthor: 'Knuth',
        bookFormat: 'pdf',
        bookCoverPath: null,
        bookShelfId: null,
      },
    ];
    const combined = buildCombinedNotesMarkdown(sample);
    expect(combined).toContain('# Library Notes & Highlights');
    expect(combined).toContain('DDIA');
    expect(combined).toContain('TAOCP');

    const bundle = buildPerBookMarkdownBundle(sample);
    expect(bundle).toHaveLength(2);
    expect(bundle.map((e) => e.fileName)).toEqual(['DDIA-notes.md', 'TAOCP-notes.md']);
  });
});

describe('v3.0.0 bottom scrubber centering & non-hijacking footer nav', () => {
  it('centers ReadingScrubber with Motion x:-50% and keeps ChapterFooterNav stable on bottom hover', () => {
    const scrubberSrc = readFileSync(
      resolve(__dirname, '../../components/reader/ReadingScrubber.tsx'),
      'utf8',
    );
    expect(scrubberSrc).toContain("initial={{ opacity: 0, x: '-50%', y: 18, scale: 0.97 }}");
    expect(scrubberSrc).toContain("animate={{ opacity: 1, x: '-50%', y: 0, scale: 1");
    expect(scrubberSrc).toContain("initial={{ opacity: 0, x: '-50%', y: 4, scale: 0.94 }}");
    expect(scrubberSrc).toContain('ChevronLeft');
    expect(scrubberSrc).toContain('ChevronRight');

    const readerSrc = readFileSync(resolve(__dirname, '../../pages/ReaderPage.tsx'), 'utf8');
    expect(readerSrc).toContain('!footerNavEligible && bottomHover');
    expect(readerSrc).toContain('const showFooterNav = footerNavEligible && !showScrubber;');
  });

  it('handles foliate-js external-link { href_ } via native opener and forwards EPUB hover URLs', () => {
    const engineSrc = readFileSync(resolve(__dirname, '../ReaderEngine.ts'), 'utf8');
    expect(engineSrc).toContain('custom.detail?.href_');
    expect(engineSrc).toContain('openSafeExternalUrl');
    expect(engineSrc).toContain('onLinkHoverUrl: this.options.onLinkHoverUrl');

    const pdfEngineSrc = readFileSync(resolve(__dirname, '../PdfReaderEngine.ts'), 'utf8');
    expect(pdfEngineSrc).toContain('openSafeExternalUrl(url)');
    expect(pdfEngineSrc).not.toContain("window.open(url, '_blank'");

    const bridgeSrc = readFileSync(resolve(__dirname, '../eventBridge.ts'), 'utf8');
    expect(bridgeSrc).toContain('onLinkHoverUrl?: (url: string | null) => void;');
    expect(bridgeSrc).toContain("doc.addEventListener('mouseover', handleMouseOver");
  });
});
