import type {
  FoliateLoadDetail,
  FoliateRawTocItem,
  FoliateRelocateDetail,
  FoliateSection,
  View as FoliateViewElement,
} from '../vendor/foliate-js/view.js';
import type { ReaderSettings, ReadingLocation, TocItem } from '../types/reader';
import {
  attachIframeEventBridge,
  translateIframePointerToHost,
  type ForwardedImageClick,
  type ForwardedKeyEvent,
  type ForwardedPointerPosition,
  type ForwardedTextSelection,
} from './eventBridge';
import {
  getHighlightColorSpec,
  type AnnotationRecord,
  type HighlightColor,
} from './annotations';
import { writeTextToClipboard } from './pdfTextCopy';
import { ProgressTracker, type SaveProgressFn } from './progressTracker';
import { applyFontScale, injectBaseStyles, updateViewportImageBound } from './styleInjector';
import { applyTechBookGuards } from './techBookGuards';
import { applyThemeToDocument } from './darkModeAdapter';
import { NavigationHistory } from './navigationHistory';
import { sanitizeExternalPdfUrl } from './pdfLinkLayer';
import {
  attachCodeBlockCopyButtons,
  extractAndSanitizeFootnote,
  isFootnoteLinkElement,
  isSameEpubHistoryEntry,
  type EpubFootnotePreview,
  type EpubHistoryEntry,
} from './epubFeatures';

export type { EpubFootnotePreview } from './epubFeatures';

export interface EpubHistoryState {
  canGoBack: boolean;
  canGoForward: boolean;
  backLabel: string | null;
}

export interface EpubSearchMatch {
  id: string;
  cfi: string;
  locationLabel: string;
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

export interface EpubSearchState {
  query: string;
  searching: boolean;
  indexProgress: number;
  matches: EpubSearchMatch[];
  activeIndex: number;
}

const SCROLLED_MARGIN_PX = 24;
const DEFAULT_MAX_WIDTH_PX = 720;
const LINE_SCROLL_STEP_PX = 84;

export interface SectionNavigationState {
  sectionIndex: number;
  totalSections: number;
  hasPrevSection: boolean;
  hasNextSection: boolean;
  nearSectionEnd: boolean;
}

export interface OpenBookResult {
  toc: TocItem[];
  totalSections: number;
}

export interface LoadedSectionDocument {
  doc: Document;
  index: number;
}

export interface ReaderEngineOptions {
  onRelocate?: (location: ReadingLocation, nav: SectionNavigationState) => void;
  onTocLoaded?: (toc: TocItem[]) => void;
  onDocumentLoad?: (doc: Document, index: number, settings: ReaderSettings | null) => void;
  onApplySettings?: (settings: ReaderSettings, docs: LoadedSectionDocument[]) => void;
  onKeyDown?: (event: ForwardedKeyEvent) => void;
  onMouseMove?: (pos: ForwardedPointerPosition) => void;
  onImageClick?: (image: ForwardedImageClick) => void;
  onTextSelectionChange?: (selection: ForwardedTextSelection | null) => void;
  onScrollStateChange?: (state: { scrolledDown: boolean; nearSectionEnd: boolean }) => void;
  onSaveProgress?: SaveProgressFn;
  onHistoryChange?: (state: EpubHistoryState) => void;
  onInternalJump?: (fromLabel: string) => void;
  onFootnotePreview?: (footnote: EpubFootnotePreview) => void;
  onSearchStateChange?: (state: EpubSearchState) => void;
  onCodeCopied?: () => void;
  onAnnotationClick?: (annotationId: string, rect: DOMRect) => void;
  progressDebounceMs?: number;
  initialSettings?: ReaderSettings | null;
}

export interface SelectionHighlightDraft {
  anchor: string;
  pageNumber: number;
  chapterLabel: string;
  quote: string;
  rectsJson?: string | null;
}

export interface BookmarkAnchorDraft {
  anchor: string;
  pageNumber: number;
  chapterLabel: string;
  quote: string;
}

/**
 * Recursively normalize foliate-js `book.toc` into deterministic `TocItem[]`.
 */
export function normalizeToc(
  rawItems: FoliateRawTocItem[] | null | undefined,
  prefix = 'toc',
): TocItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return [];
  return rawItems.map((item, idx) => {
    // foliate-js TOCProgress mutates toc items to assign numeric IDs (0, 1, 2, ...)
    const rawId =
      item?.id !== undefined && item?.id !== null ? String(item.id).trim() : '';
    const id = rawId ? `${prefix}-${rawId}` : `${prefix}-${idx}`;
    const label =
      typeof item?.label === 'string'
        ? item.label.replace(/\s+/g, ' ').trim() || `Section ${idx + 1}`
        : `Section ${idx + 1}`;
    const href = typeof item?.href === 'string' ? item.href.trim() : '';
    const subitems = normalizeToc(item?.subitems, id);
    return { id, label, href, subitems };
  });
}

function hasAdjacentLinearSection(
  sections: FoliateSection[] | undefined,
  currentIndex: number,
  direction: -1 | 1,
): boolean {
  if (!sections || sections.length === 0) return false;
  for (let i = currentIndex + direction; i >= 0 && i < sections.length; i += direction) {
    if (sections[i]?.linear !== 'no') return true;
  }
  return false;
}

let foliateLoadedPromise: Promise<unknown> | null = null;
let cachedOverlayer: typeof import('../vendor/foliate-js/overlayer.js').Overlayer | null = null;
function ensureFoliateRegistered(): Promise<unknown> {
  if (!foliateLoadedPromise) {
    foliateLoadedPromise = Promise.all([
      import('../vendor/foliate-js/view.js'),
      import('../vendor/foliate-js/overlayer.js').then((mod) => {
        cachedOverlayer = mod.Overlayer;
      }),
    ]);
  }
  return foliateLoadedPromise;
}

/**
 * Thin, lifecycle-safe adapter around `<foliate-view>`.
 * - Enforces v1 continuous scrolled reading (`flow="scrolled"`).
 * - Runs the Phase 3 non-destructive fidelity pipeline (base CSS, proportional scaling,
 *   tech-book `<pre>`/`<table>` guards, and reversible gentle-fidelity themes).
 * - Bridges iframe `keydown` / `mousemove` events back to the host window.
 * - Manages debounced CFI progress persistence with reliable flush hooks.
 */
export class ReaderEngine {
  private readonly container: HTMLElement;
  private readonly options: ReaderEngineOptions;
  private readonly progressTracker: ProgressTracker;

  private view: FoliateViewElement | null = null;
  private activeBookId: string | null = null;
  private currentSettings: ReaderSettings | null;
  private detachIframeBridge: (() => void) | null = null;
  private boundLoadListener: ((e: Event) => void) | null = null;
  private boundRelocateListener: ((e: Event) => void) | null = null;
  private boundScrollListener: (() => void) | null = null;
  private boundLinkListener: ((e: Event) => void) | null = null;
  private boundExternalLinkListener: ((e: Event) => void) | null = null;
  private boundCreateOverlayListener: ((e: Event) => void) | null = null;
  private boundDrawAnnotationListener: ((e: Event) => void) | null = null;
  private boundShowAnnotationListener: ((e: Event) => void) | null = null;
  private readonly history = new NavigationHistory<EpubHistoryEntry>(isSameEpubHistoryEntry, 50);
  private currentCfi = '';
  private currentSectionIndex = 0;
  private currentSectionLabel = 'previous position';
  private annotations: AnnotationRecord[] = [];
  private drawnHighlightAnchors = new Map<string, HighlightColor>();
  private searchToken = 0;
  private activeSearchQuery = '';
  private searchMatches: EpubSearchMatch[] = [];
  private activeSearchIndex = -1;
  private isSearching = false;
  private searchIndexProgress = 0;
  private searchJumpRecorded = false;
  private lastScrollStart = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingImgRaf: number | null = null;
  private destroyed = false;

  private readonly handleBeforeUnload = () => {
    void this.progressTracker.flush();
  };

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      void this.progressTracker.flush();
    }
  };

  private readonly handleWindowResize = () => {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if ((this.currentSettings?.epubWidthMode ?? 'fixed') === 'fit-width') {
        this.applyRendererWidth(this.currentSettings);
      }
      const viewportHeight = this.container.clientHeight || window.innerHeight || 0;
      const docs = this.getLoadedDocuments();
      for (const { doc } of docs) {
        updateViewportImageBound(doc, viewportHeight);
        applyTechBookGuards(doc);
      }
      if (docs.length > 0 && this.view?.renderer) {
        this.view.renderer.setStyles('');
      }
    }, 150);
  };

  constructor(container: HTMLElement, options: ReaderEngineOptions = {}) {
    this.container = container;
    this.options = options;
    this.currentSettings = options.initialSettings ?? null;
    this.progressTracker = new ProgressTracker(
      options.onSaveProgress ?? (async () => {}),
      options.progressDebounceMs ?? 500,
    );

    window.addEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('pagehide', this.handleBeforeUnload);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('resize', this.handleWindowResize, { passive: true });
  }

  async openBook(
    bytes: ArrayBuffer | Uint8Array,
    filename: string,
    initialCfi?: string | null,
    bookId?: string,
  ): Promise<OpenBookResult> {
    if (this.destroyed) {
      throw new Error('ReaderEngine has been destroyed');
    }

    await ensureFoliateRegistered();
    await this.closeBook();

    if (this.destroyed) {
      throw new Error('ReaderEngine was destroyed while opening book');
    }

    this.activeBookId = bookId ?? null;
    this.progressTracker.reset();

    const view = document.createElement('foliate-view') as FoliateViewElement;
    view.style.display = 'block';
    view.style.width = '100%';
    view.style.height = '100%';
    this.container.replaceChildren(view);
    this.view = view;

    this.boundLoadListener = (evt: Event) => {
      const detail = (evt as CustomEvent<FoliateLoadDetail>).detail;
      if (!detail?.doc) return;
      this.handleSectionLoad(detail.doc, detail.index);
    };

    this.boundRelocateListener = (evt: Event) => {
      const detail = (evt as CustomEvent<FoliateRelocateDetail>).detail;
      if (!detail) return;
      this.handleRelocate(detail);
    };

    this.boundLinkListener = (evt: Event) => {
      const custom = evt as CustomEvent<{ a?: Element; href?: string }>;
      const a = custom.detail?.a;
      const href = custom.detail?.href;
      if (!href || !this.view?.book) return;

      // Always take control so we can intercept footnotes and record jump history
      evt.preventDefault();

      if (a && isFootnoteLinkElement(a)) {
        void this.tryPreviewFootnote(href);
        return;
      }

      void this.goTo(href, { recordHistory: true, triggerBackPill: true });
    };

    this.boundExternalLinkListener = (evt: Event) => {
      const custom = evt as CustomEvent<{ a?: Element; href?: string }>;
      evt.preventDefault();
      const safe = sanitizeExternalPdfUrl(custom.detail?.href);
      if (safe) {
        try {
          window.open(safe, '_blank', 'noopener,noreferrer');
        } catch {
          // Ignore blocked popups
        }
      }
    };

    this.boundCreateOverlayListener = (evt: Event) => {
      const custom = evt as CustomEvent<{ index?: number }>;
      const index = custom.detail?.index;
      if (typeof index !== 'number' || !this.view) return;
      for (const ann of this.annotations) {
        if (ann.kind !== 'highlight') continue;
        if (ann.pageNumber === null || ann.pageNumber === index) {
          void this.view.addAnnotation({
            value: ann.anchor,
            color: ann.color,
            id: ann.id,
          });
        }
      }
    };

    this.boundDrawAnnotationListener = (evt: Event) => {
      const custom = evt as CustomEvent<{
        draw?: (func: unknown, opts?: Record<string, unknown>) => void;
        annotation?: { value?: string; color?: string; id?: string };
      }>;
      if (!custom.detail?.draw || !cachedOverlayer) return;
      const spec = getHighlightColorSpec(custom.detail.annotation?.color);
      custom.detail.draw(cachedOverlayer.highlight, { color: spec.epubColor });
    };

    this.boundShowAnnotationListener = (evt: Event) => {
      const custom = evt as CustomEvent<{ value?: string; index?: number; range?: Range }>;
      const anchor = custom.detail?.value;
      if (!anchor) return;
      const match = this.annotations.find(
        (a) => a.kind === 'highlight' && a.anchor === anchor,
      );
      if (!match) return;
      const rect = this.resolveAnnotationHostRect(custom.detail?.index, custom.detail?.range);
      this.options.onAnnotationClick?.(match.id, rect);
    };

    view.addEventListener('load', this.boundLoadListener);
    view.addEventListener('relocate', this.boundRelocateListener);
    view.addEventListener('link', this.boundLinkListener);
    view.addEventListener('external-link', this.boundExternalLinkListener);
    view.addEventListener('create-overlay', this.boundCreateOverlayListener);
    view.addEventListener('draw-annotation', this.boundDrawAnnotationListener);
    view.addEventListener('show-annotation', this.boundShowAnnotationListener);

    const blobPart: BlobPart =
      bytes instanceof Uint8Array
        ? new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)
        : bytes;
    const safeFilename = filename.trim() || 'book.epub';
    const file = new File([blobPart], safeFilename, { type: 'application/epub+zip' });

    await view.open(file);

    // v1 non-negotiable default: continuous vertical scrolled chapters
    view.renderer.setAttribute('flow', 'scrolled');
    view.renderer.setAttribute('margin', `${SCROLLED_MARGIN_PX}px`);
    this.applyRendererWidth(this.currentSettings);

    this.lastScrollStart = 0;
    let lastScrollEmit = 0;
    this.boundScrollListener = () => {
      const now = performance.now();
      if (now - lastScrollEmit < 80) return;
      lastScrollEmit = now;

      const renderer = this.view?.renderer;
      if (!renderer) return;
      const start = Number(renderer.start) || 0;
      const scrolledDown = start > this.lastScrollStart + 18;
      this.lastScrollStart = start;
      const nearSectionEnd = this.computeNearSectionEnd();
      this.options.onScrollStateChange?.({ scrolledDown, nearSectionEnd });
    };
    view.renderer.addEventListener('scroll', this.boundScrollListener);

    const toc = normalizeToc(view.book?.toc);
    const totalSections = view.book?.sections?.length ?? 0;
    this.options.onTocLoaded?.(toc);

    // Restore CFI position while progress saving is paused so initial jump doesn't clobber CFI
    const cleanedCfi = initialCfi?.trim() || undefined;
    try {
      if (cleanedCfi) {
        await view.init({ lastLocation: cleanedCfi, showTextStart: false });
      } else {
        await view.init({ showTextStart: true });
      }
    } catch (err) {
      console.warn('[ReaderEngine] Failed to restore initial CFI, falling back to book start:', err);
      await view.init({ showTextStart: true });
    }

    this.history.clear();
    this.emitHistoryState();
    this.progressTracker.setEnabled(true);
    return { toc, totalSections };
  }

  async goTo(
    target: string | number | { fraction: number },
    options: { recordHistory?: boolean; triggerBackPill?: boolean } = {},
  ): Promise<void> {
    if (!this.view) return;
    const fromCfi = this.currentCfi;
    const fromLabel = this.currentSectionLabel || 'previous position';
    if (options.recordHistory && fromCfi) {
      this.history.push({ cfi: fromCfi, label: fromLabel });
      this.emitHistoryState();
    }
    await this.view.goTo(target);
    await this.progressTracker.flush();
    if (options.triggerBackPill && fromCfi) {
      this.options.onInternalJump?.(fromLabel);
    }
  }

  getHistoryState(): EpubHistoryState {
    const back = this.history.peekBack();
    return {
      canGoBack: this.history.canGoBack,
      canGoForward: this.history.canGoForward,
      backLabel: back?.label ?? null,
    };
  }

  async goBack(): Promise<boolean> {
    if (!this.view || !this.history.canGoBack) return false;
    const entry = this.history.goBack({
      cfi: this.currentCfi,
      label: this.currentSectionLabel || 'previous position',
    });
    this.emitHistoryState();
    if (!entry) return false;
    await this.view.goTo(entry.cfi);
    await this.progressTracker.flush();
    return true;
  }

  async goForward(): Promise<boolean> {
    if (!this.view || !this.history.canGoForward) return false;
    const entry = this.history.goForward({
      cfi: this.currentCfi,
      label: this.currentSectionLabel || 'previous position',
    });
    this.emitHistoryState();
    if (!entry) return false;
    await this.view.goTo(entry.cfi);
    await this.progressTracker.flush();
    return true;
  }

  async search(rawQuery: string): Promise<void> {
    if (!this.view) return;
    const query = rawQuery.trim();
    const token = ++this.searchToken;

    if (!query) {
      this.clearSearch();
      return;
    }

    this.activeSearchQuery = query;
    this.searchMatches = [];
    this.activeSearchIndex = -1;
    this.isSearching = true;
    this.searchIndexProgress = 0.04;
    this.searchJumpRecorded = false;
    this.emitSearchState();

    try {
      const { Overlayer } = await import('../vendor/foliate-js/overlayer.js');
      if (this.destroyed || this.searchToken !== token || !this.view) return;

      let matchCounter = 0;
      let jumpedToFirst = false;

      for await (const item of this.view.search({
        query,
        draw: Overlayer.highlight,
        drawOptions: { color: '#f59e0b' },
      })) {
        if (this.destroyed || this.searchToken !== token) return;

        if (item === 'done') {
          this.searchIndexProgress = 1;
          break;
        }
        if ('progress' in item && typeof item.progress === 'number') {
          this.searchIndexProgress = Math.max(0.05, Math.min(1, item.progress));
          this.emitSearchState();
          continue;
        }
        if ('subitems' in item && Array.isArray(item.subitems)) {
          const chapterLabel =
            (item.label ?? '').replace(/\s+/g, ' ').trim() || 'Section';
          for (const sub of item.subitems) {
            if (!sub?.cfi) continue;
            this.searchMatches.push({
              id: `epub-hit-${matchCounter++}`,
              cfi: sub.cfi,
              locationLabel: chapterLabel,
              snippetBefore: sub.excerpt?.pre ?? '',
              snippetMatch: sub.excerpt?.match ?? query,
              snippetAfter: sub.excerpt?.post ?? '',
            });
            if (this.searchMatches.length >= 600) break;
          }
          if (!jumpedToFirst && this.searchMatches.length > 0) {
            jumpedToFirst = true;
            this.activeSearchIndex = 0;
            this.emitSearchState();
            await this.jumpToSearchMatch(0);
          } else {
            this.emitSearchState();
          }
          if (this.searchMatches.length >= 600) break;
        }
      }

      if (this.destroyed || this.searchToken !== token) return;
      this.isSearching = false;
      this.searchIndexProgress = 1;
      if (this.searchMatches.length > 0 && this.activeSearchIndex < 0) {
        this.activeSearchIndex = 0;
        await this.jumpToSearchMatch(0);
      }
      this.emitSearchState();
    } catch (err) {
      if (this.destroyed || this.searchToken !== token) return;
      console.warn('[ReaderEngine] EPUB search failed:', err);
      this.isSearching = false;
      this.emitSearchState();
    }
  }

  async nextSearchMatch(): Promise<void> {
    if (this.searchMatches.length === 0) return;
    const next = (this.activeSearchIndex + 1) % this.searchMatches.length;
    await this.goToSearchMatch(next);
  }

  async prevSearchMatch(): Promise<void> {
    if (this.searchMatches.length === 0) return;
    const prev =
      (this.activeSearchIndex - 1 + this.searchMatches.length) % this.searchMatches.length;
    await this.goToSearchMatch(prev);
  }

  async goToSearchMatch(index: number): Promise<void> {
    if (index < 0 || index >= this.searchMatches.length) return;
    this.activeSearchIndex = index;
    this.emitSearchState();
    await this.jumpToSearchMatch(index);
  }

  clearSearch(): void {
    this.searchToken++;
    this.activeSearchQuery = '';
    this.searchMatches = [];
    this.activeSearchIndex = -1;
    this.isSearching = false;
    this.searchIndexProgress = 0;
    this.searchJumpRecorded = false;
    try {
      this.view?.clearSearch?.();
    } catch {
      // Ignore
    }
    this.emitSearchState();
  }

  private async jumpToSearchMatch(index: number): Promise<void> {
    const match = this.searchMatches[index];
    if (!match || !this.view) return;
    const shouldRecord = !this.searchJumpRecorded;
    this.searchJumpRecorded = true;
    await this.goTo(match.cfi, { recordHistory: shouldRecord });
  }

  private emitHistoryState(): void {
    this.options.onHistoryChange?.(this.getHistoryState());
  }

  private emitSearchState(): void {
    this.options.onSearchStateChange?.({
      query: this.activeSearchQuery,
      searching: this.isSearching,
      indexProgress: this.searchIndexProgress,
      matches: this.searchMatches,
      activeIndex: this.activeSearchIndex,
    });
  }

  private async tryPreviewFootnote(href: string): Promise<void> {
    const book = this.view?.book;
    if (!book?.resolveHref) {
      await this.goTo(href, { recordHistory: true, triggerBackPill: true });
      return;
    }
    try {
      const resolved = book.resolveHref(href);
      const section = resolved ? book.sections[resolved.index] : null;
      if (!resolved || !section?.createDocument || !resolved.anchor) {
        await this.goTo(href, { recordHistory: true, triggerBackPill: true });
        return;
      }
      const targetDoc = await section.createDocument();
      if (this.destroyed) return;
      const anchorEl = resolved.anchor(targetDoc);
      const preview = extractAndSanitizeFootnote(targetDoc, anchorEl, href);
      if (preview) {
        this.options.onFootnotePreview?.(preview);
        return;
      }
    } catch (err) {
      console.warn('[ReaderEngine] Footnote extraction fell back to jump:', err);
    }
    if (!this.destroyed) {
      await this.goTo(href, { recordHistory: true, triggerBackPill: true });
    }
  }

  async nextSection(): Promise<void> {
    if (!this.view?.renderer) return;
    await this.progressTracker.flush();
    await this.view.renderer.nextSection();
  }

  async prevSection(): Promise<void> {
    if (!this.view?.renderer) return;
    await this.progressTracker.flush();
    await this.view.renderer.prevSection();
  }

  async scrollLineDown(distance = LINE_SCROLL_STEP_PX, _smooth = true): Promise<void> {
    const renderer = this.view?.renderer;
    if (!this.view || !renderer) return;
    const viewSize = Number(renderer.viewSize) || 0;
    const end = Number(renderer.end) || 0;
    // Stay strictly within current chapter so holding ArrowDown never teleports across chapters
    if (viewSize - end <= 2) return;
    await this.view.next(Math.max(16, Math.round(distance)));
  }

  async scrollLineUp(distance = LINE_SCROLL_STEP_PX, _smooth = true): Promise<void> {
    const renderer = this.view?.renderer;
    if (!this.view || !renderer) return;
    const start = Number(renderer.start) || 0;
    // Stay strictly within current chapter so holding ArrowUp never teleports across chapters
    if (start <= 0) return;
    await this.view.prev(Math.max(16, Math.round(distance)));
  }

  async scrollPageDown(distance?: number): Promise<void> {
    if (!this.view) return;
    const viewportHeight = Number(this.view.renderer?.size) || window.innerHeight || 600;
    const step = distance ?? Math.max(120, Math.round(viewportHeight * 0.86));
    await this.view.next(step);
  }

  async scrollPageUp(distance?: number): Promise<void> {
    if (!this.view) return;
    const viewportHeight = Number(this.view.renderer?.size) || window.innerHeight || 600;
    const step = distance ?? Math.max(120, Math.round(viewportHeight * 0.86));
    await this.view.prev(step);
  }

  async scrollToSectionTop(): Promise<void> {
    if (!this.view?.renderer) return;
    await this.view.renderer.scrollToAnchor(0);
  }

  async scrollToSectionBottom(): Promise<void> {
    if (!this.view?.renderer) return;
    await this.view.renderer.scrollToAnchor(1);
  }

  applySettings(settings: ReaderSettings): void {
    this.currentSettings = settings;
    this.applyRendererWidth(settings);

    const docs = this.getLoadedDocuments();
    for (const { doc } of docs) {
      this.applyFidelityPipeline(doc, settings);
    }

    // Trigger foliate-paginator background sync & height re-measure after style changes
    if (this.view?.renderer) {
      this.view.renderer.setStyles('');
    }

    this.options.onApplySettings?.(settings, docs);
  }

  getLoadedDocuments(): LoadedSectionDocument[] {
    if (!this.view?.renderer?.getContents) return [];
    return this.view.renderer
      .getContents()
      .filter((item): item is { doc: Document; index: number } => Boolean(item?.doc))
      .map(({ doc, index }) => ({ doc, index }));
  }

  hasActiveSelection(): boolean {
    for (const { doc } of this.getLoadedDocuments()) {
      const sel = doc.defaultView?.getSelection?.();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  clearSelection(): boolean {
    let cleared = false;
    for (const { doc } of this.getLoadedDocuments()) {
      const sel = doc.defaultView?.getSelection?.();
      if (sel && !sel.isCollapsed && sel.toString().length > 0) {
        sel.removeAllRanges();
        cleared = true;
      }
    }
    if (cleared) {
      this.options.onTextSelectionChange?.(null);
    }
    return cleared;
  }

  async copySelection(): Promise<boolean> {
    for (const { doc } of this.getLoadedDocuments()) {
      const sel = doc.defaultView?.getSelection?.();
      if (sel && !sel.isCollapsed) {
        const text = sel.toString().trim();
        if (text) {
          return writeTextToClipboard(text);
        }
      }
    }
    return false;
  }

  setAnnotations(list: AnnotationRecord[]): void {
    this.annotations = list;
    if (!this.view) return;

    const nextHighlights = new Map<string, AnnotationRecord>();
    for (const ann of list) {
      if (ann.kind === 'highlight') {
        nextHighlights.set(ann.anchor, ann);
      }
    }

    for (const oldAnchor of Array.from(this.drawnHighlightAnchors.keys())) {
      if (!nextHighlights.has(oldAnchor)) {
        this.drawnHighlightAnchors.delete(oldAnchor);
        void this.view.deleteAnnotation({ value: oldAnchor }).catch(() => {});
      }
    }

    for (const ann of nextHighlights.values()) {
      const prevColor = this.drawnHighlightAnchors.get(ann.anchor);
      if (prevColor !== ann.color) {
        this.drawnHighlightAnchors.set(ann.anchor, ann.color);
        void this.view
          .addAnnotation({ value: ann.anchor, color: ann.color, id: ann.id })
          .catch(() => {});
      }
    }
  }

  getSelectionHighlightInput(): SelectionHighlightDraft | null {
    if (!this.view) return null;
    for (const { doc, index } of this.getLoadedDocuments()) {
      const sel = doc.defaultView?.getSelection?.();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) continue;
      const quote = sel.toString().replace(/\r\n?/g, '\n').trim();
      if (!quote) continue;
      try {
        const range = sel.getRangeAt(0);
        const anchor = this.view.getCFI(index, range);
        if (!anchor) continue;
        return {
          anchor,
          pageNumber: index,
          chapterLabel: this.currentSectionLabel || `Section ${index + 1}`,
          quote,
          rectsJson: null,
        };
      } catch {
        continue;
      }
    }
    return null;
  }

  getCurrentBookmarkTarget(): BookmarkAnchorDraft | null {
    if (!this.currentCfi) return null;
    return {
      anchor: this.currentCfi,
      pageNumber: this.currentSectionIndex,
      chapterLabel: this.currentSectionLabel || `Section ${this.currentSectionIndex + 1}`,
      quote: '',
    };
  }

  private resolveAnnotationHostRect(index?: number, range?: Range): DOMRect {
    if (typeof index === 'number' && range) {
      const loaded = this.getLoadedDocuments().find((d) => d.index === index);
      if (loaded) {
        try {
          const localRect = range.getBoundingClientRect();
          if (localRect && (localRect.width > 0 || localRect.height > 0)) {
            const coordCtx = {
              getHostOrigin: () => {
                const r = this.view?.getBoundingClientRect();
                return { top: r?.top ?? 0, left: r?.left ?? 0 };
              },
              getScrollOffset: () => Number(this.view?.renderer?.start) || 0,
              getTopMargin: () => SCROLLED_MARGIN_PX,
            };
            const tl = translateIframePointerToHost(loaded.doc, localRect.left, localRect.top, coordCtx);
            const br = translateIframePointerToHost(loaded.doc, localRect.right, localRect.bottom, coordCtx);
            return new DOMRect(
              tl.clientX,
              tl.clientY,
              Math.max(1, br.clientX - tl.clientX),
              Math.max(1, br.clientY - tl.clientY),
            );
          }
        } catch {
          // Fall back to viewport center
        }
      }
    }
    const w = typeof window !== 'undefined' ? window.innerWidth : 800;
    const h = typeof window !== 'undefined' ? window.innerHeight : 600;
    return new DOMRect(Math.round(w / 2) - 40, Math.round(h / 3), 80, 24);
  }

  async flushProgress(): Promise<void> {
    await this.progressTracker.flush();
  }

  async closeBook(): Promise<void> {
    await this.progressTracker.flush();
    this.progressTracker.reset();

    if (this.detachIframeBridge) {
      this.detachIframeBridge();
      this.detachIframeBridge = null;
    }

    if (this.view) {
      if (this.boundLoadListener) {
        this.view.removeEventListener('load', this.boundLoadListener);
        this.boundLoadListener = null;
      }
      if (this.boundRelocateListener) {
        this.view.removeEventListener('relocate', this.boundRelocateListener);
        this.boundRelocateListener = null;
      }
      if (this.boundLinkListener) {
        this.view.removeEventListener('link', this.boundLinkListener);
        this.boundLinkListener = null;
      }
      if (this.boundExternalLinkListener) {
        this.view.removeEventListener('external-link', this.boundExternalLinkListener);
        this.boundExternalLinkListener = null;
      }
      if (this.boundCreateOverlayListener) {
        this.view.removeEventListener('create-overlay', this.boundCreateOverlayListener);
        this.boundCreateOverlayListener = null;
      }
      if (this.boundDrawAnnotationListener) {
        this.view.removeEventListener('draw-annotation', this.boundDrawAnnotationListener);
        this.boundDrawAnnotationListener = null;
      }
      if (this.boundShowAnnotationListener) {
        this.view.removeEventListener('show-annotation', this.boundShowAnnotationListener);
        this.boundShowAnnotationListener = null;
      }
      if (this.boundScrollListener && this.view.renderer) {
        this.view.renderer.removeEventListener('scroll', this.boundScrollListener);
        this.boundScrollListener = null;
      }
      if (this.pendingImgRaf !== null) {
        cancelAnimationFrame(this.pendingImgRaf);
        this.pendingImgRaf = null;
      }
      this.annotations = [];
      this.drawnHighlightAnchors.clear();
      this.searchToken++;
      this.searchMatches = [];
      this.activeSearchIndex = -1;
      this.isSearching = false;
      this.history.clear();
      this.currentCfi = '';
      this.currentSectionIndex = 0;
      const book = this.view.book;
      try {
        this.view.close();
      } catch (err) {
        console.warn('[ReaderEngine] Error closing foliate-view:', err);
      }
      // Explicitly revoke all ObjectURLs created by foliate-js EPUB loader
      try {
        book?.destroy?.();
      } catch (err) {
        console.warn('[ReaderEngine] Error destroying EPUB loader:', err);
      }
      this.view.remove();
      this.view = null;
    }

    this.activeBookId = null;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.resizeTimer) {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('resize', this.handleWindowResize);
    await this.closeBook();
  }

  private computeNearSectionEnd(): boolean {
    const renderer = this.view?.renderer;
    if (!renderer) return false;
    const viewSize = Number(renderer.viewSize) || 0;
    const end = Number(renderer.end) || 0;
    const size = Number(renderer.size) || 0;
    if (viewSize <= 0) return false;
    // Short chapters that fit in ~1 viewport or scrolled within 160px of bottom
    if (viewSize <= size + 48) return true;
    return viewSize - end <= 160;
  }

  private applyRendererWidth(settings: ReaderSettings | null): void {
    if (!this.view?.renderer) return;
    const isFitWidth = (settings?.epubWidthMode ?? 'fixed') === 'fit-width';
    if (isFitWidth) {
      const viewportWidth = this.container.clientWidth || window.innerWidth || 1200;
      const targetInline = Math.max(560, Math.floor(viewportWidth - 16));
      // Set `gap` BEFORE `max-inline-size` because foliate-paginator triggers `render()` on `max-inline-size`
      this.view.renderer.setAttribute('gap', '1%');
      this.view.renderer.setAttribute('max-inline-size', `${targetInline}px`);
    } else {
      const maxWidthPx = settings?.maxWidthPx ?? DEFAULT_MAX_WIDTH_PX;
      this.view.renderer.setAttribute('gap', '4%');
      this.view.renderer.setAttribute('max-inline-size', `${maxWidthPx}px`);
    }
  }

  private applyFidelityPipeline(doc: Document, settings: ReaderSettings | null): void {
    const viewportHeight = this.container.clientHeight || window.innerHeight || 0;
    injectBaseStyles(doc, settings, viewportHeight);
    applyFontScale(doc, settings?.fontScale ?? 100);
    applyTechBookGuards(doc);
    applyThemeToDocument(doc, settings);
  }

  private handleSectionLoad(doc: Document, index: number): void {
    this.lastScrollStart = 0;

    if (this.detachIframeBridge) {
      this.detachIframeBridge();
      this.detachIframeBridge = null;
    }

    this.detachIframeBridge = attachIframeEventBridge(
      doc,
      {
        getHostOrigin: () => {
          const rect = this.view?.getBoundingClientRect();
          return { top: rect?.top ?? 0, left: rect?.left ?? 0 };
        },
        getScrollOffset: () => Number(this.view?.renderer?.start) || 0,
        getTopMargin: () => SCROLLED_MARGIN_PX,
      },
      {
        onKeyDown: this.options.onKeyDown,
        onMouseMove: this.options.onMouseMove,
        onImageClick: this.options.onImageClick,
        onTextSelectionChange: this.options.onTextSelectionChange,
      },
    );

    this.applyFidelityPipeline(doc, this.currentSettings);
    attachCodeBlockCopyButtons(doc, () => {
      if (!this.destroyed) {
        this.options.onCodeCopied?.();
      }
    });

    // Sync outer paginator background div with theme canvas color
    if (this.view?.renderer) {
      this.view.renderer.setStyles('');
    }

    // Coalesce multiple image load events into a single layout/guard refresh per frame
    if (doc.body) {
      const imgs = doc.body.querySelectorAll('img');
      const scheduleImgRelayout = () => {
        if (this.destroyed || this.pendingImgRaf !== null) return;
        this.pendingImgRaf = requestAnimationFrame(() => {
          this.pendingImgRaf = null;
          if (this.destroyed) return;
          for (const loaded of this.getLoadedDocuments()) {
            applyTechBookGuards(loaded.doc);
          }
          this.view?.renderer?.setStyles('');
        });
      };
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i] as HTMLImageElement;
        if (!img.complete) {
          img.addEventListener('load', scheduleImgRelayout, { once: true });
        }
      }
    }

    // Re-check wide tables after embedded fonts finish loading
    doc.fonts?.ready?.then(() => {
      if (!this.destroyed) {
        applyTechBookGuards(doc);
      }
    });

    this.options.onDocumentLoad?.(doc, index, this.currentSettings);
  }

  private handleRelocate(detail: FoliateRelocateDetail): void {
    const sections = this.view?.book?.sections;
    const totalSections = detail.section?.total ?? sections?.length ?? 0;
    const sectionIndex = detail.section?.current ?? 0;
    const fraction =
      typeof detail.fraction === 'number' && Number.isFinite(detail.fraction)
        ? Math.max(0, Math.min(1, detail.fraction))
        : 0;
    const cfi = detail.cfi ?? '';

    const tocLabel =
      typeof detail.tocItem?.label === 'string'
        ? detail.tocItem.label.replace(/\s+/g, ' ').trim() || null
        : null;
    if (cfi) {
      this.currentCfi = cfi;
    }
    this.currentSectionIndex = sectionIndex;
    this.currentSectionLabel = tocLabel || `Section ${sectionIndex + 1}`;

    const location: ReadingLocation = {
      cfi,
      fraction,
      sectionIndex,
      tocLabel,
      tocHref:
        typeof detail.tocItem?.href === 'string' ? detail.tocItem.href.trim() || null : null,
    };

    const nav: SectionNavigationState = {
      sectionIndex,
      totalSections,
      hasPrevSection: hasAdjacentLinearSection(sections, sectionIndex, -1),
      hasNextSection: hasAdjacentLinearSection(sections, sectionIndex, 1),
      nearSectionEnd: this.computeNearSectionEnd(),
    };

    this.options.onRelocate?.(location, nav);

    if (this.activeBookId && cfi) {
      this.progressTracker.record({
        bookId: this.activeBookId,
        cfi,
        progress: fraction,
        sectionIndex,
      });
    }
  }
}
