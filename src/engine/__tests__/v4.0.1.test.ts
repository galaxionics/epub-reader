import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applyFontScale,
  hasCapturedFontBaseline,
} from '../styleInjector';
import { useAiStore } from '../../stores/useAiStore';

describe('v4.0.1 UI overlap fix, multimodal snapshot regenerate & full-stack performance', () => {
  it('relocates modelBadge out of AiTranslatePopover headerActions to prevent Summary overlap', () => {
    const popoverTsx = readFileSync(
      resolve(__dirname, '../../components/reader/AiTranslatePopover.tsx'),
      'utf8',
    );
    const popoverCss = readFileSync(
      resolve(__dirname, '../../components/reader/AiTranslatePopover.module.css'),
      'utf8',
    );

    const headerActionsStart = popoverTsx.indexOf('className={styles.headerActions}');
    const excerptBoxStart = popoverTsx.indexOf('className={styles.excerptBox}');
    expect(headerActionsStart).toBeGreaterThan(0);
    expect(excerptBoxStart).toBeGreaterThan(headerActionsStart);

    const headerActionsSlice = popoverTsx.slice(headerActionsStart, excerptBoxStart);
    const excerptBoxSlice = popoverTsx.slice(excerptBoxStart, excerptBoxStart + 900);
    expect(headerActionsSlice).not.toContain('styles.modelBadge');
    expect(excerptBoxSlice).toContain('styles.modelBadge');

    expect(popoverCss).toMatch(/\.headerLeft\s*\{[\s\S]*?overflow:\s*hidden;/);
    expect(popoverCss).toMatch(/\.headerActions\s*\{[\s\S]*?flex-shrink:\s*0;/);
    expect(popoverCss).toMatch(/\.panelSplitDocked\s+\.modeTab\s*\{/);
  });

  it('preserves imageDataUrl and snapshotMeta across startSnapshotExplain & regenerateCurrent', async () => {
    const store = useAiStore.getState();
    store.closePanel();
    await store.updateAiConfig({ visionModel: 'gpt-4o-mini' });

    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await store.startSnapshotExplain({
      bookId: 'book-pdf-42',
      bookTitle: 'Systems Architecture',
      chapterTitle: 'Page 14',
      pageNumber: 14,
      anchor: 'pdf:p=14&y=0.2500',
      extractedText: 'Figure 3.2 Raft Consensus State Machine',
      contextText: 'Leader election transitions from Follower to Candidate.',
      imageDataUrl: pngDataUrl,
      rectsJson: '[{"leftPct":10,"topPct":25,"widthPct":80,"heightPct":40}]',
    });

    const afterInitial = useAiStore.getState();
    expect(afterInitial.mode).toBe('explain');
    expect(afterInitial.selection?.imageDataUrl).toBe(pngDataUrl);
    expect(afterInitial.selection?.snapshotMeta?.pageNumber).toBe(14);
    const seqBeforeRegen = afterInitial.selectionSeq;

    // Regenerate must keep floating position (selectionSeq unchanged) AND retain multimodal imageDataUrl!
    await useAiStore.getState().regenerateCurrent();
    const afterRegen = useAiStore.getState();
    expect(afterRegen.selectionSeq).toBe(seqBeforeRegen);
    expect(afterRegen.selection?.imageDataUrl).toBe(pngDataUrl);
    expect(afterRegen.selection?.snapshotMeta?.anchor).toBe('pdf:p=14&y=0.2500');
    const userMsg = afterRegen.chatMessages.find((m) => m.role === 'user');
    expect(userMsg?.imageDataUrl).toBe(pngDataUrl);

    store.closePanel();
  });

  it('skips synchronous 2x font-baseline DOM probe at default 100% scale, then scales & restores losslessly', () => {
    let computedStyleReads = 0;

    const makeEl = (tag: string, computedPx: number, fixedSize = false) => {
      const inlineMap = new Map<string, { val: string; prio: string }>();
      return {
        tagName: tag,
        parentElement: null as unknown,
        fixedSize,
        computedPx,
        style: {
          fontSize: '',
          getPropertyValue: (k: string) => inlineMap.get(k)?.val ?? '',
          getPropertyPriority: (k: string) => inlineMap.get(k)?.prio ?? '',
          setProperty(k: string, val: string, prio = '') {
            inlineMap.set(k, { val, prio });
            if (k === 'font-size') this.fontSize = val;
          },
          removeProperty(k: string) {
            inlineMap.delete(k);
            if (k === 'font-size') this.fontSize = '';
          },
        },
      };
    };

    const htmlEl = makeEl('HTML', 16, false);
    const bodyEl = makeEl('BODY', 16, false);
    const preEl = makeEl('PRE', 13, true); // UA fixed-size monospace element
    preEl.parentElement = bodyEl;
    bodyEl.parentElement = htmlEl;

    const mockDoc = {
      documentElement: htmlEl,
      body: {
        ...bodyEl,
        querySelectorAll: () => [],
      },
      styleSheets: [],
      defaultView: {
        getComputedStyle(target: typeof htmlEl) {
          computedStyleReads += 1;
          const htmlInline = parseFloat(htmlEl.style.getPropertyValue('font-size'));
          const scaleFactor = Number.isFinite(htmlInline) && htmlInline > 0 ? htmlInline / 16 : 1;
          if (target === htmlEl) {
            return { fontSize: `${Number.isFinite(htmlInline) ? htmlInline : 16}px` };
          }
          const ownInline = parseFloat(target.style.getPropertyValue('font-size'));
          if (Number.isFinite(ownInline) && ownInline > 0) {
            return { fontSize: `${ownInline}px` };
          }
          return {
            fontSize: `${target.fixedSize ? target.computedPx : target.computedPx * scaleFactor}px`,
          };
        },
      },
      querySelectorAll: () => [bodyEl, preEl],
    } as unknown as Document;

    // 1. Default 100% chapter load -> zero getComputedStyle reads, zero baseline probe!
    applyFontScale(mockDoc, 100);
    expect(hasCapturedFontBaseline(mockDoc)).toBe(false);
    expect(computedStyleReads).toBe(0);

    // 2. User zooms to 150% -> lazily captures baseline once and scales both root & UA fixed <pre>
    applyFontScale(mockDoc, 150);
    expect(hasCapturedFontBaseline(mockDoc)).toBe(true);
    expect(htmlEl.style.getPropertyValue('font-size')).toBe('24px');
    expect(preEl.style.getPropertyValue('font-size')).toBe('19.5px');

    // 3. Subsequent slider drag to 60% -> reuses cached baseline with zero new getComputedStyle reads!
    const readsAfterCapture = computedStyleReads;
    applyFontScale(mockDoc, 60);
    expect(computedStyleReads).toBe(readsAfterCapture);
    expect(htmlEl.style.getPropertyValue('font-size')).toBe('9.6px');
    expect(preEl.style.getPropertyValue('font-size')).toBe('7.8px');

    // 4. Returning to 100% -> restores clean publisher inline styles
    applyFontScale(mockDoc, 100);
    expect(htmlEl.style.getPropertyValue('font-size')).toBe('');
    expect(preEl.style.getPropertyValue('font-size')).toBe('');
  });

  it('verifies v4.0.1 performance & layout contracts across engines, stores, and stylesheets', () => {
    const readerEngineSrc = readFileSync(resolve(__dirname, '../ReaderEngine.ts'), 'utf8');
    expect(readerEngineSrc).toContain('appliedDocThemeKey = new WeakMap');

    const pdfEngineSrc = readFileSync(resolve(__dirname, '../PdfReaderEngine.ts'), 'utf8');
    expect(pdfEngineSrc).toContain('if (!this.scrollEl || this.slots.length === 0 || this.isPaginatedMode()) return;');
    expect(pdfEngineSrc).toContain('slot.nativeRotate !== null');

    const appSrc = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
    expect(appSrc).toContain('useSettingsStore((s) => s.settings.theme)');
    expect(appSrc).not.toContain('useSettingsStore((s) => s.settings);');

    const notesCss = readFileSync(
      resolve(__dirname, '../../components/bookshelf/GlobalNotesView.module.css'),
      'utf8',
    );
    const vocabCss = readFileSync(
      resolve(__dirname, '../../components/bookshelf/GlobalVocabView.module.css'),
      'utf8',
    );
    const shelfCss = readFileSync(
      resolve(__dirname, '../../pages/BookshelfPage.module.css'),
      'utf8',
    );
    expect(notesCss).toContain('content-visibility: auto;');
    expect(vocabCss).toContain('content-visibility: auto;');
    expect(shelfCss).toContain('content-visibility: auto;');
  });

  it('keeps package.json, Cargo.toml, and tauri.conf.json synced to 4.0.1', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../../package.json'), 'utf8'));
    const tauriConf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    );
    const cargoToml = readFileSync(resolve(__dirname, '../../../src-tauri/Cargo.toml'), 'utf8');
    expect(pkg.version).toBe('4.0.1');
    expect(tauriConf.version).toBe('4.0.1');
    expect(cargoToml).toContain('version = "4.0.1"');
  });
});
