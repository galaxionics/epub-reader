import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import type { TextLayer } from 'pdfjs-dist/types/src/display/text_layer';
import type { ReaderSettings, ReadingLocation, TocItem, WidthMode } from '../types/reader';
import type { OpenBookResult, ReaderEngineOptions, SectionNavigationState } from './ReaderEngine';
import { ProgressTracker } from './progressTracker';
import { resolveThemePalette } from './darkModeAdapter';
import {
  getSelectionBoundingRect,
  isSelectionInsideContainer,
  normalizePdfText,
  unwrapPdfLineBreaks,
  writeTextToClipboard,
} from './pdfTextCopy';
import './pdfReader.css';

export interface PdfTextSelection {
  text: string;
  hasLineBreaks: boolean;
  rect: DOMRect;
}

export interface PdfReaderEngineOptions extends ReaderEngineOptions {
  onTextSelectionChange?: (selection: PdfTextSelection | null) => void;
  onTextCopied?: (mode: 'standard' | 'unwrap') => void;
}

const DEFAULT_MAX_WIDTH_PX = 720;
const FIT_WIDTH_HORIZONTAL_GUTTER_PX = 24; // 12px left + 12px right padding
const MIN_PDF_PAGE_WIDTH_PX = 320;
const PDF_ANCHOR_PREFIX = 'pdf:';
const EVICT_DISTANCE_PAGES = 10;

export interface PdfWidthCalcInput {
  widthMode: WidthMode;
  maxWidthPx: number;
  fontScale: number;
  viewportWidth: number;
}

/**
 * Pure page CSS width calculator for PDF rendering.
 * - `fit-width` (Scheme A): 100% fills viewport width cleanly (minus minimal 24px gutter);
 *   `fontScale` (75..200%) proportionally multiplies that full-width baseline.
 * - `fixed`: `maxWidthPx * (fontScale / 100)`.
 */
export function computePdfPageWidth(input: PdfWidthCalcInput): number {
  const scale = Math.max(75, Math.min(200, input.fontScale)) / 100;
  const baseWidth =
    input.widthMode === 'fit-width' && input.viewportWidth > MIN_PDF_PAGE_WIDTH_PX
      ? Math.max(MIN_PDF_PAGE_WIDTH_PX, Math.floor(input.viewportWidth - FIT_WIDTH_HORIZONTAL_GUTTER_PX))
      : input.maxWidthPx;
  return Math.max(MIN_PDF_PAGE_WIDTH_PX, Math.round(baseWidth * scale));
}

export interface PdfAnchor {
  page: number; // 1-based page number
  yRatio: number; // 0..1 vertical offset within page
}

export function encodePdfAnchor(page: number, yRatio: number): string {
  const safePage = Math.max(1, Math.floor(page));
  const safeY = Number.isFinite(yRatio) ? Math.max(0, Math.min(1, yRatio)) : 0;
  return `${PDF_ANCHOR_PREFIX}p=${safePage}&y=${safeY.toFixed(4)}`;
}

export function parsePdfAnchor(raw: string | null | undefined): PdfAnchor | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(PDF_ANCHOR_PREFIX)) return null;
  const params = new URLSearchParams(trimmed.slice(PDF_ANCHOR_PREFIX.length));
  const page = Number(params.get('p'));
  if (!Number.isInteger(page) || page < 1) return null;
  const y = Number(params.get('y') ?? '0');
  const yRatio = Number.isFinite(y) ? Math.max(0, Math.min(1, y)) : 0;
  return { page, yRatio };
}

interface RawOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineNode[];
}

interface ResolvedOutlineEntry {
  pageNumber: number; // 1-based
  label: string;
  href: string;
}

interface PageSlot {
  pageNumber: number;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement;
  textLayerEl: HTMLDivElement;
  aspectRatio: number; // height / width
  baseWidth: number; // viewport width at scale 1
  renderedWidth: number;
  renderedDpr: number;
  renderTask: RenderTask | null;
  textLayer: TextLayer | null;
  renderToken: number;
}

let pdfjsModulePromise: Promise<typeof import('pdfjs-dist')> | null = null;
async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      return mod;
    });
  }
  return pdfjsModulePromise;
}

/**
 * High-fidelity continuous-scroll PDF engine powered by pdfjs-dist with offline
 * CJK CMaps, standard fonts, WASM decoders, HiDPI canvas rendering, selectable
 * Chinese TextLayer, hierarchical outline TOC, and exact page+scroll resume.
 */
export class PdfReaderEngine {
  private readonly container: HTMLElement;
  private readonly options: PdfReaderEngineOptions;
  private readonly progressTracker: ProgressTracker;

  private pdfjs: typeof import('pdfjs-dist') | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private pdfDoc: PDFDocumentProxy | null = null;
  private scrollEl: HTMLDivElement | null = null;
  private observer: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastAppliedWidth = 0;

  private slots: PageSlot[] = [];
  private visiblePages = new Set<number>();
  private activeTextLayers = new Map<HTMLDivElement, HTMLDivElement>();
  private selectionAc: AbortController | null = null;
  private isPointerSelecting = false;
  private prevSelectionRange: Range | null = null;
  private isModernSelectionEngine: boolean | null = null;
  private selectionNotifyTimer: ReturnType<typeof setTimeout> | null = null;
  private selectionRaf: number | null = null;

  private outlineDestMap = new Map<string, string | unknown[] | null>();
  private outlinePageIndex: ResolvedOutlineEntry[] = [];

  private activeBookId: string | null = null;
  private currentSettings: ReaderSettings | null;
  private currentPage = 1;
  private lastScrollTop = 0;
  private scrollRaf: number | null = null;
  private rerenderTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  private readonly handleBeforeUnload = () => {
    void this.progressTracker.flush();
  };

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      void this.progressTracker.flush();
    }
  };

  constructor(container: HTMLElement, options: PdfReaderEngineOptions = {}) {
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
  }

  async openBook(
    bytes: ArrayBuffer | Uint8Array,
    _filename: string,
    initialCfi?: string | null,
    bookId?: string,
  ): Promise<OpenBookResult> {
    if (this.destroyed) {
      throw new Error('PdfReaderEngine has been destroyed');
    }

    await this.closeBook();
    if (this.destroyed) {
      throw new Error('PdfReaderEngine was destroyed while opening book');
    }

    const pdfjs = await loadPdfJs();
    this.pdfjs = pdfjs;
    this.activeBookId = bookId ?? null;
    this.progressTracker.reset();

    // Clone buffer because pdf.js transfers ownership to the Web Worker
    const dataCopy =
      bytes instanceof Uint8Array
        ? new Uint8Array(bytes)
        : new Uint8Array(bytes.slice(0));

    const loadingTask = pdfjs.getDocument({
      data: dataCopy,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      useSystemFonts: true,
    });
    this.loadingTask = loadingTask;

    const pdfDoc = await loadingTask.promise;
    if (this.destroyed) {
      await loadingTask.destroy();
      throw new Error('PdfReaderEngine was destroyed while loading PDF');
    }
    this.pdfDoc = pdfDoc;

    // Measure page 1 aspect ratio for accurate initial virtual slot heights
    let defaultAspect = 1.414; // A4 fallback
    try {
      const firstPage = await pdfDoc.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      if (vp.width > 0 && vp.height > 0) {
        defaultAspect = vp.height / vp.width;
      }
    } catch {
      // Keep default A4 aspect ratio
    }

    // Build scrollable page container
    const scrollEl = document.createElement('div');
    scrollEl.className = 'pdf-scroll-container';
    const columnEl = document.createElement('div');
    columnEl.className = 'pdf-pages-column';
    scrollEl.appendChild(columnEl);
    this.container.replaceChildren(scrollEl);
    this.scrollEl = scrollEl;

    this.applyThemeVisuals();

    const targetWidth = this.computePageCssWidth();
    this.lastAppliedWidth = targetWidth;
    this.slots = [];
    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber++) {
      const slotEl = document.createElement('div');
      slotEl.className = 'pdf-page-slot';
      slotEl.dataset.pageNumber = String(pageNumber);
      slotEl.style.width = `${targetWidth}px`;
      slotEl.style.height = `${Math.round(targetWidth * defaultAspect)}px`;

      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page-canvas';

      const textLayerEl = document.createElement('div');
      textLayerEl.className = 'pdf-text-layer';

      slotEl.appendChild(canvas);
      slotEl.appendChild(textLayerEl);
      columnEl.appendChild(slotEl);

      this.slots.push({
        pageNumber,
        el: slotEl,
        canvas,
        textLayerEl,
        aspectRatio: defaultAspect,
        baseWidth: 0,
        renderedWidth: 0,
        renderedDpr: 0,
        renderTask: null,
        textLayer: null,
        renderToken: 0,
      });
    }

    this.attachSelectionHandlers(scrollEl);

    // Observe page slots entering/leaving the viewport neighborhood
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const num = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!num) continue;
          if (entry.isIntersecting) {
            this.visiblePages.add(num);
            void this.renderPageSlot(num);
          } else {
            this.visiblePages.delete(num);
          }
        }
        this.evictDistantPages();
      },
      {
        root: scrollEl,
        rootMargin: '850px 0px',
        threshold: 0.01,
      },
    );

    for (const slot of this.slots) {
      this.observer.observe(slot.el);
    }

    scrollEl.addEventListener('scroll', this.handleScroll, { passive: true });

    // Dynamically adapt page widths when window is resized or maximized in `fit-width` mode
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed || !this.pdfDoc) return;
        const mode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'fit-width';
        if (mode !== 'fit-width') return;
        this.relayoutPagesForCurrentWidth();
      });
      this.resizeObserver.observe(scrollEl);
    }

    // Extract Chinese/English PDF outline bookmarks into standard TocItem[]
    const toc = await this.buildOutlineToc(pdfDoc);
    this.options.onTocLoaded?.(toc);

    // Restore saved page + scroll offset before enabling progress persistence
    const saved = parsePdfAnchor(initialCfi);
    if (saved) {
      const clampedPage = Math.max(1, Math.min(pdfDoc.numPages, saved.page));
      this.scrollToPageImmediate(clampedPage, saved.yRatio);
    } else {
      this.scrollToPageImmediate(1, 0);
    }

    // Kick off immediate render of initial page & neighbor
    void this.renderPageSlot(this.currentPage);
    if (this.currentPage + 1 <= pdfDoc.numPages) {
      void this.renderPageSlot(this.currentPage + 1);
    }

    this.emitCurrentLocation(false);
    this.progressTracker.setEnabled(true);

    // Resolve outline page indices in background for active chapter tracking
    void this.resolveOutlinePageMap(pdfDoc, toc);

    return { toc, totalSections: pdfDoc.numPages };
  }

  async goTo(target: string | number | { fraction: number }): Promise<void> {
    if (!this.pdfDoc || this.slots.length === 0) return;

    let pageNumber: number | null = null;
    let yRatio = 0;

    if (typeof target === 'number') {
      pageNumber = Math.max(1, Math.min(this.pdfDoc.numPages, Math.floor(target) + 1));
    } else if (typeof target === 'object' && typeof target.fraction === 'number') {
      const clamped = Math.max(0, Math.min(1, target.fraction));
      pageNumber = Math.max(
        1,
        Math.min(this.pdfDoc.numPages, Math.floor(clamped * this.pdfDoc.numPages) + 1),
      );
    } else if (typeof target === 'string') {
      const parsedAnchor = parsePdfAnchor(target);
      if (parsedAnchor) {
        pageNumber = Math.max(1, Math.min(this.pdfDoc.numPages, parsedAnchor.page));
        yRatio = parsedAnchor.yRatio;
      } else if (this.outlineDestMap.has(target)) {
        const dest = this.outlineDestMap.get(target);
        pageNumber = await this.resolveDestToPageNumber(this.pdfDoc, dest);
      }
    }

    if (pageNumber !== null) {
      this.scrollToPageImmediate(pageNumber, yRatio);
      this.emitCurrentLocation(true);
      await this.progressTracker.flush();
    }
  }

  async nextSection(): Promise<void> {
    if (!this.pdfDoc) return;
    if (this.currentPage < this.pdfDoc.numPages) {
      await this.progressTracker.flush();
      this.scrollToPageImmediate(this.currentPage + 1, 0);
      this.emitCurrentLocation(true);
    }
  }

  async prevSection(): Promise<void> {
    if (!this.pdfDoc) return;
    if (this.currentPage > 1) {
      await this.progressTracker.flush();
      this.scrollToPageImmediate(this.currentPage - 1, 0);
      this.emitCurrentLocation(true);
    }
  }

  async scrollLineDown(distance = 84, smooth = true): Promise<void> {
    if (!this.scrollEl) return;
    this.scrollEl.scrollBy({
      top: Math.max(16, Math.round(distance)),
      behavior: smooth ? 'smooth' : 'auto',
    });
  }

  async scrollLineUp(distance = 84, smooth = true): Promise<void> {
    if (!this.scrollEl) return;
    this.scrollEl.scrollBy({
      top: -Math.max(16, Math.round(distance)),
      behavior: smooth ? 'smooth' : 'auto',
    });
  }

  async scrollPageDown(distance?: number): Promise<void> {
    if (!this.scrollEl) return;
    const step = distance ?? Math.max(120, Math.round(this.scrollEl.clientHeight * 0.86));
    this.scrollEl.scrollBy({ top: step, behavior: 'smooth' });
  }

  async scrollPageUp(distance?: number): Promise<void> {
    if (!this.scrollEl) return;
    const step = distance ?? Math.max(120, Math.round(this.scrollEl.clientHeight * 0.86));
    this.scrollEl.scrollBy({ top: -step, behavior: 'smooth' });
  }

  async scrollToSectionTop(): Promise<void> {
    if (!this.scrollEl) return;
    this.scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async scrollToSectionBottom(): Promise<void> {
    if (!this.scrollEl) return;
    this.scrollEl.scrollTo({ top: this.scrollEl.scrollHeight, behavior: 'smooth' });
  }

  async copySelection(mode: 'standard' | 'unwrap' = 'standard'): Promise<boolean> {
    if (this.destroyed || !this.scrollEl) return false;
    const selection = document.getSelection();
    if (!isSelectionInsideContainer(selection, this.scrollEl) || !selection) {
      return false;
    }
    const raw = selection.toString();
    const formatted = mode === 'unwrap' ? unwrapPdfLineBreaks(raw) : normalizePdfText(raw);
    if (!formatted) return false;

    const ok = await writeTextToClipboard(formatted);
    if (ok && !this.destroyed) {
      this.options.onTextCopied?.(mode);
    }
    return ok;
  }

  hasActiveSelection(): boolean {
    if (this.destroyed || !this.scrollEl) return false;
    return isSelectionInsideContainer(document.getSelection(), this.scrollEl);
  }

  clearSelection(): boolean {
    if (this.destroyed || !this.scrollEl) return false;
    const selection = document.getSelection();
    if (!isSelectionInsideContainer(selection, this.scrollEl) || !selection) {
      return false;
    }
    selection.removeAllRanges();
    this.resetAllTextLayerSelections();
    this.options.onTextSelectionChange?.(null);
    return true;
  }

  applySettings(settings: ReaderSettings): void {
    this.currentSettings = settings;
    this.applyThemeVisuals();
    this.relayoutPagesForCurrentWidth();
  }

  private relayoutPagesForCurrentWidth(): void {
    if (this.slots.length === 0) return;
    const nextWidth = this.computePageCssWidth();
    if (Math.abs(nextWidth - this.lastAppliedWidth) < 2) {
      return;
    }
    this.lastAppliedWidth = nextWidth;
    this.options.onTextSelectionChange?.(null);

    const anchorPage = this.currentPage;
    const anchorY = this.computeCurrentPageYRatio(anchorPage);

    for (const slot of this.slots) {
      slot.el.style.width = `${nextWidth}px`;
      slot.el.style.height = `${Math.floor(nextWidth * slot.aspectRatio)}px`;
      if (slot.baseWidth > 0) {
        slot.el.style.setProperty('--scale-factor', String(nextWidth / slot.baseWidth));
      }
    }

    this.scrollToPageImmediate(anchorPage, anchorY);

    if (this.rerenderTimer) clearTimeout(this.rerenderTimer);
    this.rerenderTimer = setTimeout(() => {
      this.rerenderTimer = null;
      const toRender = new Set<number>(this.visiblePages);
      toRender.add(this.currentPage);
      if (this.currentPage > 1) toRender.add(this.currentPage - 1);
      if (this.pdfDoc && this.currentPage < this.pdfDoc.numPages) toRender.add(this.currentPage + 1);
      for (const pageNum of toRender) {
        void this.renderPageSlot(pageNum, true);
      }
    }, 140);
  }

  async flushProgress(): Promise<void> {
    await this.progressTracker.flush();
  }

  async closeBook(): Promise<void> {
    await this.progressTracker.flush();
    this.progressTracker.reset();

    this.detachSelectionHandlers();
    this.options.onTextSelectionChange?.(null);

    if (this.scrollRaf !== null) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    if (this.rerenderTimer) {
      clearTimeout(this.rerenderTimer);
      this.rerenderTimer = null;
    }

    if (this.scrollEl) {
      this.scrollEl.removeEventListener('scroll', this.handleScroll);
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.lastAppliedWidth = 0;

    for (const slot of this.slots) {
      try {
        slot.renderTask?.cancel();
      } catch {
        // Ignore cancellation errors
      }
      try {
        slot.textLayer?.cancel();
      } catch {
        // Ignore cancellation errors
      }
      slot.renderTask = null;
      slot.textLayer = null;
      slot.canvas.width = 0;
      slot.canvas.height = 0;
      slot.textLayerEl.replaceChildren();
    }
    this.slots = [];
    this.visiblePages.clear();
    this.activeTextLayers.clear();
    this.outlineDestMap.clear();
    this.outlinePageIndex = [];

    try {
      this.pdfjs?.TextLayer.cleanup();
    } catch {
      // Ignore cleanup errors
    }

    if (this.pdfDoc) {
      try {
        await this.pdfDoc.cleanup(false);
      } catch (err) {
        console.warn('[PdfReaderEngine] Error cleaning up PDFDocumentProxy:', err);
      }
      this.pdfDoc = null;
    }

    if (this.loadingTask) {
      try {
        await this.loadingTask.destroy();
      } catch (err) {
        console.warn('[PdfReaderEngine] Error destroying PDFDocumentLoadingTask:', err);
      }
      this.loadingTask = null;
    }

    this.container.replaceChildren();
    this.scrollEl = null;
    this.activeBookId = null;
    this.currentPage = 1;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    await this.closeBook();
  }

  private computePageCssWidth(): number {
    const widthMode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'fit-width';
    const maxWidthPx = this.currentSettings?.maxWidthPx ?? DEFAULT_MAX_WIDTH_PX;
    const fontScale = this.currentSettings?.fontScale ?? 100;
    const viewportWidth = this.scrollEl?.clientWidth || this.container.clientWidth || 0;
    return computePdfPageWidth({
      widthMode,
      maxWidthPx,
      fontScale,
      viewportWidth,
    });
  }

  private applyThemeVisuals(): void {
    if (!this.scrollEl) return;
    const widthMode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'fit-width';
    this.scrollEl.setAttribute('data-pdf-width-mode', widthMode);
    const palette = resolveThemePalette(this.currentSettings);

    if (palette.isDefault) {
      this.scrollEl.style.background = '#F2F3F5';
      this.scrollEl.removeAttribute('data-pdf-tint');
      this.scrollEl.style.removeProperty('--pdf-paper-tint');
      this.scrollEl.style.removeProperty('--pdf-paper-tint-opacity');
      return;
    }

    this.scrollEl.style.background = palette.readerBg;
    if (palette.isDark) {
      this.scrollEl.setAttribute('data-pdf-tint', 'dark');
      this.scrollEl.style.removeProperty('--pdf-paper-tint');
    } else {
      this.scrollEl.setAttribute('data-pdf-tint', 'paper');
      this.scrollEl.style.setProperty('--pdf-paper-tint', palette.readerBg);
      const opacity = palette.theme === 'sepia' ? '0.78' : '0.58';
      this.scrollEl.style.setProperty('--pdf-paper-tint-opacity', opacity);
    }
  }

  private readonly handleScroll = () => {
    if (this.scrollRaf !== null) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      if (!this.scrollEl || !this.pdfDoc) return;

      const currentTop = this.scrollEl.scrollTop;
      const scrolledDown = currentTop > this.lastScrollTop + 18;
      this.lastScrollTop = currentTop;

      this.updateCurrentPageFromScroll();
      const nearSectionEnd = this.computeNearBottom();
      this.options.onScrollStateChange?.({ scrolledDown, nearSectionEnd });
      this.emitCurrentLocation(true);
      if (!this.isPointerSelecting && this.hasActiveSelection()) {
        this.emitSelectionState();
      }
    });
  };

  private computeNearBottom(): boolean {
    if (!this.scrollEl) return false;
    const remaining =
      this.scrollEl.scrollHeight - (this.scrollEl.scrollTop + this.scrollEl.clientHeight);
    return remaining <= 200;
  }

  private updateCurrentPageFromScroll(): void {
    if (!this.scrollEl || this.slots.length === 0) return;
    const viewportMid = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.35;

    // Binary search for the page containing `viewportMid`
    let lo = 0;
    let hi = this.slots.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const top = this.slots[mid].el.offsetTop;
      if (top <= viewportMid) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    this.currentPage = best + 1;
  }

  private computeCurrentPageYRatio(pageNumber: number): number {
    if (!this.scrollEl) return 0;
    const slot = this.slots[pageNumber - 1];
    if (!slot || slot.el.offsetHeight <= 0) return 0;
    const offsetInPage = this.scrollEl.scrollTop - slot.el.offsetTop;
    return Math.max(0, Math.min(1, offsetInPage / slot.el.offsetHeight));
  }

  private scrollToPageImmediate(pageNumber: number, yRatio: number): void {
    if (!this.scrollEl) return;
    const clamped = Math.max(1, Math.min(this.slots.length, pageNumber));
    const slot = this.slots[clamped - 1];
    if (!slot) return;
    this.currentPage = clamped;
    const targetTop = Math.max(
      0,
      slot.el.offsetTop + Math.round(slot.el.offsetHeight * Math.max(0, Math.min(1, yRatio))) - 12,
    );
    this.scrollEl.scrollTop = targetTop;
    this.lastScrollTop = targetTop;
  }

  private emitCurrentLocation(recordProgress: boolean): void {
    if (!this.pdfDoc) return;
    const total = this.pdfDoc.numPages;
    const yRatio = this.computeCurrentPageYRatio(this.currentPage);
    const cfi = encodePdfAnchor(this.currentPage, yRatio);
    const atVeryBottom =
      this.scrollEl !== null &&
      this.scrollEl.scrollHeight > this.scrollEl.clientHeight &&
      this.scrollEl.scrollHeight - (this.scrollEl.scrollTop + this.scrollEl.clientHeight) <= 4;
    const fraction = atVeryBottom
      ? 1
      : total <= 1
        ? yRatio
        : Math.max(0, Math.min(1, (this.currentPage - 1 + yRatio) / total));

    const activeOutline = this.findActiveOutlineEntry(this.currentPage);

    const location: ReadingLocation = {
      cfi,
      fraction,
      sectionIndex: this.currentPage - 1,
      tocLabel: activeOutline?.label ?? `Page ${this.currentPage}`,
      tocHref: activeOutline?.href ?? null,
    };

    const nav: SectionNavigationState = {
      sectionIndex: this.currentPage - 1,
      totalSections: total,
      hasPrevSection: this.currentPage > 1,
      hasNextSection: this.currentPage < total,
      nearSectionEnd: this.computeNearBottom(),
    };

    this.options.onRelocate?.(location, nav);

    if (recordProgress && this.activeBookId) {
      this.progressTracker.record({
        bookId: this.activeBookId,
        cfi,
        progress: fraction,
        sectionIndex: this.currentPage - 1,
      });
    }
  }

  private async renderPageSlot(pageNumber: number, force = false): Promise<void> {
    if (this.destroyed || !this.pdfDoc || !this.pdfjs) return;
    const slot = this.slots[pageNumber - 1];
    if (!slot) return;

    const targetWidth = this.computePageCssWidth();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    if (!force && slot.renderedWidth === targetWidth && slot.renderedDpr === dpr) {
      return;
    }

    const token = ++slot.renderToken;

    // Cancel any in-flight text layer before starting a new render
    if (slot.textLayer) {
      try {
        slot.textLayer.cancel();
      } catch {
        // Ignore
      }
      slot.textLayer = null;
    }
    this.activeTextLayers.delete(slot.textLayerEl);

    // Wait for any previous in-flight canvas render task to fully release the canvas
    if (slot.renderTask) {
      const prevTask = slot.renderTask;
      slot.renderTask = null;
      try {
        prevTask.cancel();
      } catch {
        // Ignore
      }
      await prevTask.promise.catch(() => {});
      if (this.destroyed || slot.renderToken !== token) return;
    }

    try {
      const page: PDFPageProxy = await this.pdfDoc.getPage(pageNumber);
      if (this.destroyed || !this.pdfDoc || slot.renderToken !== token) return;

      const baseVp = page.getViewport({ scale: 1 });
      if (baseVp.width > 0 && baseVp.height > 0) {
        slot.aspectRatio = baseVp.height / baseVp.width;
        slot.baseWidth = baseVp.width;
      }

      const cssScale = targetWidth / baseVp.width;
      const viewport = page.getViewport({ scale: cssScale });
      const cssWidth = Math.max(1, Math.floor(viewport.width));
      const cssHeight = Math.max(1, Math.floor(viewport.height));

      slot.el.style.width = `${cssWidth}px`;
      slot.el.style.height = `${cssHeight}px`;
      // Synchronize pdf.js v6 CSS custom properties so TextLayer spans align pixel-for-pixel
      slot.el.style.setProperty('--scale-factor', String(viewport.scale));
      slot.el.style.setProperty('--user-unit', String(viewport.userUnit || 1));
      slot.el.style.setProperty('--scale-round-x', '1px');
      slot.el.style.setProperty('--scale-round-y', '1px');

      const canvas = slot.canvas;
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      const renderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      });
      slot.renderTask = renderTask;

      await renderTask.promise;
      if (this.destroyed || slot.renderToken !== token) return;

      slot.renderedWidth = targetWidth;
      slot.renderedDpr = dpr;
      slot.renderTask = null;

      // Render selectable CJK/Latin text layer using pdfjs v6 streaming API
      slot.textLayerEl.replaceChildren();
      slot.textLayerEl.classList.remove('selecting');
      slot.textLayerEl.removeAttribute('data-main-rotation');
      try {
        const textLayer = new this.pdfjs.TextLayer({
          textContentSource: page.streamTextContent({
            includeMarkedContent: true,
            disableNormalization: true,
          }),
          container: slot.textLayerEl,
          viewport,
        });
        slot.textLayer = textLayer;
        await textLayer.render();
        if (this.destroyed || slot.renderToken !== token) {
          textLayer.cancel();
          return;
        }
        const endOfContent = document.createElement('div');
        endOfContent.className = 'endOfContent';
        slot.textLayerEl.append(endOfContent);
        this.activeTextLayers.set(slot.textLayerEl, endOfContent);
      } catch (textErr) {
        if (
          textErr instanceof Error &&
          (textErr.name === 'AbortException' || textErr.message.includes('cancelled'))
        ) {
          return;
        }
        // Non-fatal: canvas remains crisp even if a page has no extractable text layer
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'RenderingCancelledException' || err.message.includes('Rendering cancelled'))
      ) {
        return;
      }
      if (!this.destroyed && slot.renderToken === token) {
        console.warn(`[PdfReaderEngine] Failed rendering page ${pageNumber}:`, err);
      }
    }
  }

  private evictDistantPages(): void {
    const selection = document.getSelection();
    for (const slot of this.slots) {
      if (
        slot.renderedWidth > 0 &&
        !this.visiblePages.has(slot.pageNumber) &&
        Math.abs(slot.pageNumber - this.currentPage) > EVICT_DISTANCE_PAGES
      ) {
        // Never evict a page while the user holds an active text selection on it
        if (isSelectionInsideContainer(selection, slot.textLayerEl)) {
          continue;
        }
        try {
          slot.renderTask?.cancel();
        } catch {
          // Ignore
        }
        try {
          slot.textLayer?.cancel();
        } catch {
          // Ignore
        }
        slot.renderTask = null;
        slot.textLayer = null;
        this.activeTextLayers.delete(slot.textLayerEl);
        slot.canvas.width = 0;
        slot.canvas.height = 0;
        slot.textLayerEl.replaceChildren();
        slot.renderedWidth = 0;
        slot.renderedDpr = 0;
      }
    }
  }

  private attachSelectionHandlers(scrollEl: HTMLDivElement): void {
    this.detachSelectionHandlers();
    const ac = new AbortController();
    this.selectionAc = ac;
    const { signal } = ac;

    scrollEl.addEventListener(
      'pointerdown',
      (event: PointerEvent) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement | null;
        const textLayerDiv = target?.closest<HTMLDivElement>('.pdf-text-layer') ?? null;
        if (textLayerDiv && this.activeTextLayers.has(textLayerDiv)) {
          textLayerDiv.classList.add('selecting');
        }
        this.isPointerSelecting = true;
        this.options.onTextSelectionChange?.(null);
      },
      { signal },
    );

    document.addEventListener(
      'pointerdown',
      (event: PointerEvent) => {
        if (event.button !== 0) return;
        this.isPointerSelecting = true;
      },
      { signal },
    );

    document.addEventListener(
      'pointerup',
      () => {
        const wasSelecting = this.isPointerSelecting;
        this.isPointerSelecting = false;
        this.resetAllTextLayerSelections();
        if (wasSelecting) {
          this.scheduleSelectionEmit(0);
        }
      },
      { signal },
    );

    window.addEventListener(
      'blur',
      () => {
        this.isPointerSelecting = false;
        this.resetAllTextLayerSelections();
      },
      { signal },
    );

    document.addEventListener(
      'keyup',
      () => {
        if (!this.isPointerSelecting) {
          this.resetAllTextLayerSelections();
          this.scheduleSelectionEmit(40);
        }
      },
      { signal },
    );

    document.addEventListener(
      'selectionchange',
      () => {
        this.handleSelectionChange();
      },
      { signal },
    );

    // Intercept native Ctrl+C / context-menu Copy across single or multiple PDF pages
    document.addEventListener(
      'copy',
      (event: ClipboardEvent) => {
        if (this.destroyed || !this.scrollEl) return;
        const selection = document.getSelection();
        if (!isSelectionInsideContainer(selection, this.scrollEl) || !selection) {
          return;
        }
        const cleaned = normalizePdfText(selection.toString());
        if (!cleaned) return;
        if (event.clipboardData) {
          event.clipboardData.setData('text/plain', cleaned);
          event.preventDefault();
          this.options.onTextCopied?.('standard');
        }
      },
      { signal },
    );
  }

  private detachSelectionHandlers(): void {
    if (this.selectionNotifyTimer !== null) {
      clearTimeout(this.selectionNotifyTimer);
      this.selectionNotifyTimer = null;
    }
    if (this.selectionRaf !== null) {
      cancelAnimationFrame(this.selectionRaf);
      this.selectionRaf = null;
    }
    this.selectionAc?.abort();
    this.selectionAc = null;
    this.isPointerSelecting = false;
    this.prevSelectionRange = null;
  }

  private resetTextLayerSelection(endDiv: HTMLDivElement, textLayerDiv: HTMLDivElement): void {
    if (endDiv.parentNode !== textLayerDiv || textLayerDiv.lastChild !== endDiv) {
      textLayerDiv.append(endDiv);
    }
    endDiv.style.width = '';
    endDiv.style.height = '';
    endDiv.style.userSelect = '';
    textLayerDiv.classList.remove('selecting');
  }

  private resetAllTextLayerSelections(): void {
    for (const [textLayerDiv, endDiv] of this.activeTextLayers) {
      this.resetTextLayerSelection(endDiv, textLayerDiv);
    }
  }

  private handleSelectionChange(): void {
    if (this.destroyed || !this.scrollEl) return;
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) {
      this.resetAllTextLayerSelections();
      this.prevSelectionRange = null;
      if (!this.isPointerSelecting) {
        this.options.onTextSelectionChange?.(null);
      }
      return;
    }

    const intersected = new Set<HTMLDivElement>();
    for (let i = 0; i < selection.rangeCount; i++) {
      try {
        const range = selection.getRangeAt(i);
        if (range.collapsed && !this.isPointerSelecting) continue;
        for (const textLayerDiv of this.activeTextLayers.keys()) {
          if (!intersected.has(textLayerDiv) && range.intersectsNode(textLayerDiv)) {
            intersected.add(textLayerDiv);
          }
        }
      } catch {
        // Ignore detached ranges
      }
    }

    for (const [textLayerDiv, endDiv] of this.activeTextLayers) {
      if (intersected.has(textLayerDiv)) {
        textLayerDiv.classList.add('selecting');
      } else {
        this.resetTextLayerSelection(endDiv, textLayerDiv);
      }
    }

    if (!this.isPointerSelecting) {
      this.scheduleSelectionEmit(90);
    }

    if (intersected.size === 0 || this.activeTextLayers.size === 0) {
      return;
    }

    // Reposition endOfContent on Chromium < 148 to prevent drag jumps across blank lines
    if (this.isModernSelectionEngine === null) {
      const firstEnd = this.activeTextLayers.values().next().value;
      const isFirefox = firstEnd
        ? getComputedStyle(firstEnd).getPropertyValue('-moz-user-select') === 'none'
        : false;
      if (isFirefox) {
        this.isModernSelectionEngine = true;
      } else {
        const match = /\bChrome\/(\d+)\b/.exec(navigator.userAgent);
        this.isModernSelectionEngine = Boolean(match && Number.parseInt(match[1], 10) >= 148);
      }
    }
    if (this.isModernSelectionEngine) {
      return;
    }

    try {
      const range = selection.getRangeAt(0);
      let modifyStart = false;
      if (this.prevSelectionRange) {
        try {
          modifyStart =
            range.compareBoundaryPoints(Range.END_TO_END, this.prevSelectionRange) === 0 ||
            range.compareBoundaryPoints(Range.START_TO_END, this.prevSelectionRange) === 0;
        } catch {
          this.prevSelectionRange = null;
        }
      }

      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor && anchor.nodeType === Node.TEXT_NODE) {
        anchor = anchor.parentNode;
      }
      if (anchor instanceof HTMLElement && anchor.classList.contains('highlight')) {
        anchor = anchor.parentNode;
      }
      if (anchor && !modifyStart && range.endOffset === 0) {
        let guard = 0;
        while (anchor && guard++ < 64) {
          while (anchor && !anchor.previousSibling) {
            anchor = anchor.parentNode;
          }
          anchor = anchor?.previousSibling ?? null;
          if (!anchor || anchor.childNodes.length > 0) break;
        }
      }

      const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      const parentTextLayer = anchorEl?.closest<HTMLDivElement>('.pdf-text-layer') ?? null;
      const endDiv = parentTextLayer ? this.activeTextLayers.get(parentTextLayer) : undefined;
      if (
        endDiv &&
        parentTextLayer &&
        anchor &&
        anchor !== endDiv &&
        anchor.parentNode &&
        parentTextLayer.contains(anchor)
      ) {
        endDiv.style.width = parentTextLayer.style.width;
        endDiv.style.height = parentTextLayer.style.height;
        endDiv.style.userSelect = 'text';
        anchor.parentNode.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
      }
      this.prevSelectionRange = range.cloneRange();
    } catch {
      // Defensive guard: never allow selection stabilization to throw during rapid DOM changes
    }
  }

  private scheduleSelectionEmit(delayMs: number): void {
    if (this.selectionNotifyTimer !== null) {
      clearTimeout(this.selectionNotifyTimer);
      this.selectionNotifyTimer = null;
    }
    if (this.selectionRaf !== null) {
      cancelAnimationFrame(this.selectionRaf);
      this.selectionRaf = null;
    }
    if (delayMs <= 0) {
      this.selectionRaf = requestAnimationFrame(() => {
        this.selectionRaf = null;
        this.emitSelectionState();
      });
    } else {
      this.selectionNotifyTimer = setTimeout(() => {
        this.selectionNotifyTimer = null;
        this.emitSelectionState();
      }, delayMs);
    }
  }

  private emitSelectionState(): void {
    if (this.destroyed || !this.scrollEl || this.isPointerSelecting) {
      return;
    }
    const selection = document.getSelection();
    if (!isSelectionInsideContainer(selection, this.scrollEl) || !selection) {
      this.options.onTextSelectionChange?.(null);
      return;
    }
    const cleaned = normalizePdfText(selection.toString());
    if (!cleaned.trim()) {
      this.options.onTextSelectionChange?.(null);
      return;
    }
    const rect = getSelectionBoundingRect(selection, this.scrollEl);
    if (!rect) {
      this.options.onTextSelectionChange?.(null);
      return;
    }
    this.options.onTextSelectionChange?.({
      text: cleaned,
      hasLineBreaks: cleaned.includes('\n'),
      rect,
    });
  }

  private async buildOutlineToc(pdfDoc: PDFDocumentProxy): Promise<TocItem[]> {
    this.outlineDestMap.clear();
    try {
      const outline = (await pdfDoc.getOutline()) as RawOutlineNode[] | null;
      if (!outline || outline.length === 0) return [];
      return this.convertOutlineNodes(outline, 'pdf-toc');
    } catch {
      return [];
    }
  }

  private convertOutlineNodes(nodes: RawOutlineNode[], prefix: string): TocItem[] {
    return nodes.map((node, idx) => {
      const id = `${prefix}-${idx}`;
      const label = (node.title ?? '').replace(/\s+/g, ' ').trim() || `Section ${idx + 1}`;
      const href = node.dest ? `pdf-outline:${id}` : '';
      if (href && node.dest) {
        this.outlineDestMap.set(href, node.dest);
      }
      const subitems = Array.isArray(node.items)
        ? this.convertOutlineNodes(node.items, id)
        : [];
      return { id, label, href, subitems };
    });
  }

  private async resolveDestToPageNumber(
    pdfDoc: PDFDocumentProxy,
    dest: string | unknown[] | null | undefined,
  ): Promise<number | null> {
    if (!dest) return null;
    try {
      let explicit: unknown[] | null = null;
      if (typeof dest === 'string') {
        explicit = (await pdfDoc.getDestination(dest)) as unknown[] | null;
      } else if (Array.isArray(dest)) {
        explicit = dest;
      }
      if (!explicit || explicit.length === 0) return null;
      const ref = explicit[0];
      if (typeof ref === 'number') {
        return Math.max(1, Math.min(pdfDoc.numPages, ref + 1));
      }
      if (ref && typeof ref === 'object') {
        const pageIndex = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
        return Math.max(1, Math.min(pdfDoc.numPages, pageIndex + 1));
      }
    } catch {
      return null;
    }
    return null;
  }

  private async resolveOutlinePageMap(pdfDoc: PDFDocumentProxy, toc: TocItem[]): Promise<void> {
    const flat: TocItem[] = [];
    const flatten = (items: TocItem[]) => {
      for (const item of items) {
        if (item.href) flat.push(item);
        if (item.subitems.length > 0) flatten(item.subitems);
      }
    };
    flatten(toc);

    const resolved: ResolvedOutlineEntry[] = [];
    for (const item of flat) {
      if (this.destroyed || this.pdfDoc !== pdfDoc) return;
      const dest = this.outlineDestMap.get(item.href);
      const pageNumber = await this.resolveDestToPageNumber(pdfDoc, dest);
      if (pageNumber !== null) {
        resolved.push({ pageNumber, label: item.label, href: item.href });
      }
    }

    if (!this.destroyed && this.pdfDoc === pdfDoc) {
      resolved.sort((a, b) => a.pageNumber - b.pageNumber);
      this.outlinePageIndex = resolved;
      this.emitCurrentLocation(false);
    }
  }

  private findActiveOutlineEntry(pageNumber: number): ResolvedOutlineEntry | null {
    let best: ResolvedOutlineEntry | null = null;
    for (const entry of this.outlinePageIndex) {
      if (entry.pageNumber <= pageNumber) {
        best = entry;
      } else {
        break;
      }
    }
    return best;
  }
}
