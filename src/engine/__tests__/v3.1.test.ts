import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clampDraggedFloatingPosition,
  computeAiFloatingPosition,
  FLOATING_GAP_ABOVE_WITH_TOOLBAR_PX,
  FLOATING_GAP_BELOW_SELECTION_PX,
  FLOATING_TOP_SAFE_PX,
} from '../../components/reader/aiFloatingPosition';
import {
  buildAiChapterCacheKey,
  buildChapterSummaryMessages,
  sampleChapterTextForSummary,
} from '../aiPrompts';
import {
  escapeCsvField,
  formatVocabToCsv,
  formatVocabToMarkdown,
} from '../vocabExport';
import { attachIframeEventBridge } from '../eventBridge';
import { useAiStore } from '../../stores/useAiStore';
import type { GlobalAiLookupItem } from '../../types/library';

describe('v3.1.0 floating AI card positioning & drag bounds', () => {
  it('places card cleanly below upper-screen selection without overlapping selected line', () => {
    const pos = computeAiFloatingPosition({
      anchorRect: {
        left: 120,
        top: 140,
        right: 260,
        bottom: 164,
        width: 140,
        height: 24,
      },
      viewportWidth: 1280,
      viewportHeight: 860,
      cardWidth: 420,
      cardHeight: 320,
    });

    expect(pos.placement).toBe('below');
    expect(pos.top).toBe(164 + FLOATING_GAP_BELOW_SELECTION_PX);
    expect(pos.left).toBeGreaterThanOrEqual(16);
    expect(pos.left + 420).toBeLessThanOrEqual(1280 - 16);
  });

  it('flips card above selection near bottom edge while clearing PdfSelectionToolbar', () => {
    const pos = computeAiFloatingPosition({
      anchorRect: {
        left: 500,
        top: 680,
        right: 680,
        bottom: 706,
        width: 180,
        height: 26,
      },
      viewportWidth: 1280,
      viewportHeight: 800,
      cardWidth: 420,
      cardHeight: 300,
    });

    expect(pos.placement).toBe('above');
    expect(pos.top).toBe(680 - 300 - FLOATING_GAP_ABOVE_WITH_TOOLBAR_PX);
    expect(pos.top).toBeGreaterThanOrEqual(FLOATING_TOP_SAFE_PX);
  });

  it('clamps horizontal edges and falls back cleanly to safe corner for chapter summaries', () => {
    const leftEdgePos = computeAiFloatingPosition({
      anchorRect: {
        left: 8,
        top: 120,
        right: 48,
        bottom: 142,
        width: 40,
        height: 22,
      },
      viewportWidth: 1000,
      viewportHeight: 760,
      cardWidth: 420,
      cardHeight: 300,
    });
    expect(leftEdgePos.left).toBe(16);

    const summaryPos = computeAiFloatingPosition({
      anchorRect: null,
      viewportWidth: 1200,
      viewportHeight: 800,
      cardWidth: 420,
      cardHeight: 320,
    });
    expect(summaryPos.placement).toBe('corner');
    expect(summaryPos.left).toBe(1200 - 420 - 20);
    expect(summaryPos.top).toBe(64);
  });

  it('clamps user-dragged coordinates safely inside viewport boundaries', () => {
    const clampedNeg = clampDraggedFloatingPosition(-240, 4, 420, 320, 1200, 800);
    expect(clampedNeg.left).toBe(10);
    expect(clampedNeg.top).toBe(44);

    const clampedOverflow = clampDraggedFloatingPosition(2000, 1600, 420, 320, 1200, 800);
    expect(clampedOverflow.left).toBe(1200 - 420 - 10);
    expect(clampedOverflow.top).toBeLessThanOrEqual(800 - 96 - 10);
  });
});

describe('v3.1.0 chapter summary deterministic token sampler & cache keys', () => {
  it('retains short chapters verbatim and samples oversized chapters within budget', () => {
    const shortText = '## 1. Introduction\n\nConsensus ensures all replicas agree on a value.';
    expect(sampleChapterTextForSummary(shortText, 14000)).toBe(shortText);

    const paragraphs: string[] = [];
    for (let i = 1; i <= 180; i++) {
      paragraphs.push(
        `Section ${i}: Distributed transactions coordinate state transitions across shards using two-phase commit and deterministic write-ahead logging.`,
      );
    }
    const longChapter = paragraphs.join('\n\n');
    expect(longChapter.length).toBeGreaterThan(22000);

    const sampled = sampleChapterTextForSummary(longChapter, 6000);
    expect(sampled.length).toBeLessThanOrEqual(6000);
    expect(sampled).toContain('Section 1:');
    expect(sampled).toContain('Section 180:');
    expect(sampled).toContain('[…]');
    // Deterministic output for identical input guarantees 0-token cache hits
    expect(sampleChapterTextForSummary(longChapter, 6000)).toBe(sampled);
  });

  it('builds stable summary prompts and cache keys sensitive to book, section, and language', () => {
    const built = buildChapterSummaryMessages({
      bookTitle: 'Designing Data-Intensive Applications',
      scopeLabel: 'Chapter 9: Consistency and Consensus (pp. 321–332)',
      rawText: 'Linearizability makes a system appear as if there were only one copy of data.',
      targetLang: 'zh-CN',
    });
    expect(built.messages).toHaveLength(2);
    expect(built.messages[0].role).toBe('system');
    expect(built.messages[1].content).toContain('Chapter 9: Consistency and Consensus');

    const k1 = buildAiChapterCacheKey({
      bookId: 'ddia',
      model: 'deepseek-flash',
      targetLang: 'zh-CN',
      scopeKey: 'pdf-sec:321-332',
      sampledText: built.sampledText,
    });
    const k2 = buildAiChapterCacheKey({
      bookId: 'ddia',
      model: 'deepseek-flash',
      targetLang: 'zh-CN',
      scopeKey: 'pdf-sec:321-332',
      sampledText: built.sampledText,
    });
    const kOtherChapter = buildAiChapterCacheKey({
      bookId: 'ddia',
      model: 'deepseek-flash',
      targetLang: 'zh-CN',
      scopeKey: 'pdf-sec:333-350',
      sampledText: built.sampledText,
    });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(kOtherChapter);
    expect(k1.startsWith('v1:summary:')).toBe(true);
  });
});

describe('v3.1.0 Vocabulary Markdown & Anki CSV export', () => {
  const sampleItems: GlobalAiLookupItem[] = [
    {
      cacheKey: 'v1:translate:1',
      bookId: 'b1',
      mode: 'translate',
      selectionKind: 'word',
      selectedText: 'idempotence',
      responseText: '**语境释义**：幂等性 /aɪˈdɛmpətəns/\n**本句理解**：网络重试不会产生重复副作用。',
      contextText: 'Idempotence allows clients to retry RPCs, even after "timeout" errors.',
      anchor: 'epubcfi(/6/14!/4/2)',
      pageNumber: 7,
      chapterLabel: 'Chapter 8: Distributed Trouble',
      lookupCount: 4,
      starred: true,
      createdAt: Date.UTC(2026, 11, 20),
      lastAccessedAt: Date.UTC(2026, 11, 26),
      bookTitle: 'DDIA',
      bookAuthor: 'Martin Kleppmann',
      bookFormat: 'epub',
      bookCoverPath: null,
      bookShelfId: null,
    },
  ];

  it('escapes RFC 4180 CSV fields and prepends UTF-8 BOM for Anki and Excel', () => {
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('has, comma')).toBe('"has, comma"');
    expect(escapeCsvField('quote "inside"')).toBe('"quote ""inside"""');

    const csv = formatVocabToCsv(sampleItems, true);
    expect(csv.startsWith('\uFEFFTerm / Excerpt,Contextual Meaning,')).toBe(true);
    expect(csv).toContain('idempotence');
    expect(csv).toContain('""timeout""');
    expect(csv).toContain(',4,★,');
  });

  it('formats grouped Markdown vocabulary study notebook with frequency and context', () => {
    const md = formatVocabToMarkdown(sampleItems);
    expect(md).toContain('# Vocabulary & AI Reading Notebook');
    expect(md).toContain('## DDIA — *Martin Kleppmann*');
    expect(md).toContain('### ★ idempotence');
    expect(md).toContain('4× lookups');
    expect(md).toContain('> Idempotence allows clients to retry RPCs');
  });
});

describe('v3.1.0 cross-iframe pointer pass-through, store & version sync contracts', () => {
  it('forwards iframe mousedown coordinates via onPointerDown without blocking native events', () => {
    const listeners = new Map<string, EventListener>();
    const fakeDoc = {
      defaultView: null,
      addEventListener: (type: string, fn: EventListener) => {
        listeners.set(type, fn);
      },
      removeEventListener: (type: string) => {
        listeners.delete(type);
      },
    } as unknown as Document;

    const captured: Array<{ clientX: number; clientY: number }> = [];
    const detach = attachIframeEventBridge(
      fakeDoc,
      {
        getHostOrigin: () => ({ left: 80, top: 40 }),
        getScrollOffset: () => 10,
        getTopMargin: () => 24,
      },
      {
        onPointerDown: (pos) => captured.push(pos),
      },
    );

    let defaultPrevented = false;
    const mousedown = listeners.get('mousedown');
    expect(mousedown).toBeTypeOf('function');
    mousedown!({
      clientX: 100,
      clientY: 200,
      preventDefault: () => {
        defaultPrevented = true;
      },
    } as unknown as Event);

    expect(defaultPrevented).toBe(false);
    expect(captured).toEqual([{ clientX: 180, clientY: 254 }]);
    detach();
  });

  it('tracks saved annotation IDs and increments lookupRevision in useAiStore', () => {
    const beforeRev = useAiStore.getState().lookupRevision;
    useAiStore.setState({
      turns: [{ id: 'turn-save-1', role: 'assistant', content: '幂等性', savedAnnotationId: null }],
    });
    useAiStore.getState().markTurnSavedToNote('turn-save-1', 'ann-sky-1');
    expect(useAiStore.getState().turns[0].savedAnnotationId).toBe('ann-sky-1');

    useAiStore.getState().bumpLookupRevision();
    expect(useAiStore.getState().lookupRevision).toBe(beforeRev + 1);
  });

  it('keeps v3.1.0 versions synced and wires click-away guards & dual-end Vocab views', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../../package.json'), 'utf8'));
    const tauriConf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    );
    const cargoToml = readFileSync(resolve(__dirname, '../../../src-tauri/Cargo.toml'), 'utf8');

    expect(pkg.version).toBe(tauriConf.version);
    expect(cargoToml).toContain(`version = "${pkg.version}"`);

    const readerSrc = readFileSync(resolve(__dirname, '../../pages/ReaderPage.tsx'), 'utf8');
    expect(readerSrc).toContain('[data-ai-popover="true"]');
    expect(readerSrc).toContain('[data-ai-trigger="true"]');
    expect(readerSrc).toContain('[data-ai-settings-modal="true"]');
    expect(readerSrc).toContain('!aiState.pinnedDrawer');
    expect(readerSrc).toContain('onPointerDown:');
    expect(readerSrc).toContain('onSaveTurnToNote={handleSaveAiTurnToNote}');

    const bookshelfSrc = readFileSync(resolve(__dirname, '../../pages/BookshelfPage.tsx'), 'utf8');
    expect(bookshelfSrc).toContain('<GlobalVocabView');

    const tocDrawerSrc = readFileSync(
      resolve(__dirname, '../../components/reader/TocDrawer.tsx'),
      'utf8',
    );
    expect(tocDrawerSrc).toContain("id: 'vocab'");
  });
});
