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
  type ForwardedImageClick,
  type ForwardedKeyEvent,
  type ForwardedPointerPosition,
} from './eventBridge';
import { ProgressTracker, type SaveProgressFn } from './progressTracker';
import { applyFontScale, injectBaseStyles, updateViewportImageBound } from './styleInjector';
import { applyTechBookGuards } from './techBookGuards';
import { applyThemeToDocument } from './darkModeAdapter';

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
  onScrollStateChange?: (state: { scrolledDown: boolean; nearSectionEnd: boolean }) => void;
  onSaveProgress?: SaveProgressFn;
  progressDebounceMs?: number;
  initialSettings?: ReaderSettings | null;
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
function ensureFoliateRegistered(): Promise<unknown> {
  if (!foliateLoadedPromise) {
    foliateLoadedPromise = import('../vendor/foliate-js/view.js');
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
  private lastScrollStart = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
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

    view.addEventListener('load', this.boundLoadListener);
    view.addEventListener('relocate', this.boundRelocateListener);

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

    this.progressTracker.setEnabled(true);
    return { toc, totalSections };
  }

  async goTo(target: string | number | { fraction: number }): Promise<void> {
    if (!this.view) return;
    await this.view.goTo(target);
    await this.progressTracker.flush();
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
      if (this.boundScrollListener && this.view.renderer) {
        this.view.renderer.removeEventListener('scroll', this.boundScrollListener);
        this.boundScrollListener = null;
      }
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
      },
    );

    this.applyFidelityPipeline(doc, this.currentSettings);

    // Sync outer paginator background div with theme canvas color
    if (this.view?.renderer) {
      this.view.renderer.setStyles('');
    }

    // Re-classify images once unloaded images finish decoding natural dimensions
    if (doc.body) {
      const imgs = doc.body.querySelectorAll('img');
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i] as HTMLImageElement;
        if (!img.complete) {
          img.addEventListener(
            'load',
            () => {
              if (!this.destroyed) {
                applyTechBookGuards(doc);
                this.view?.renderer?.setStyles('');
              }
            },
            { once: true },
          );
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

    const location: ReadingLocation = {
      cfi,
      fraction,
      sectionIndex,
      tocLabel:
        typeof detail.tocItem?.label === 'string'
          ? detail.tocItem.label.replace(/\s+/g, ' ').trim() || null
          : null,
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
