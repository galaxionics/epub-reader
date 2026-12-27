import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import type { TextLayer } from 'pdfjs-dist/types/src/display/text_layer';
import type {
  ChapterTick,
  PdfViewMode,
  ReaderSettings,
  ReadingLocation,
  TocItem,
  WidthMode,
} from '../types/reader';

export function parsePdfPageRotations(raw: string | null | undefined): Record<number, number> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const pageNum = Number(k);
      const deg = Number(v);
      if (Number.isInteger(pageNum) && pageNum >= 1 && Number.isFinite(deg)) {
        const norm = (((Math.round(deg) % 360) + 360) % 360);
        const snapped = (Math.round(norm / 90) * 90) % 360;
        if (snapped !== 0) out[pageNum] = snapped;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializePdfPageRotations(map: Record<number, number>): string {
  const cleaned: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    const p = Number(k);
    const norm = (((Math.round(v) % 360) + 360) % 360);
    const snapped = (Math.round(norm / 90) * 90) % 360;
    if (Number.isInteger(p) && p >= 1 && snapped !== 0) {
      cleaned[String(p)] = snapped;
    }
  }
  return JSON.stringify(cleaned);
}

export function computeEffectivePageRotation(
  nativeRotate: number,
  bookRotationDeg: number,
  pageRotationDeg: number,
): number {
  const sum = (nativeRotate || 0) + (bookRotationDeg || 0) + (pageRotationDeg || 0);
  return (((Math.round(sum) % 360) + 360) % 360);
}

/**
 * Pure page-pairing helper for PDF spread layouts.
 * - Single modes return [[1], [2], [3], ...]
 * - Spread mode with `coverAlone=true` returns [[1], [2, 3], [4, 5], ...]
 * - Spread mode with `coverAlone=false` returns [[1, 2], [3, 4], ...]
 */
export function buildPdfSpreadGroups(
  totalPages: number,
  isSpread: boolean,
  coverAlone: boolean,
): number[][] {
  const n = Math.max(0, Math.floor(totalPages));
  if (n === 0) return [];
  const groups: number[][] = [];
  if (!isSpread) {
    for (let p = 1; p <= n; p++) groups.push([p]);
    return groups;
  }
  let cursor = 1;
  if (coverAlone) {
    groups.push([1]);
    cursor = 2;
  }
  while (cursor <= n) {
    if (cursor + 1 <= n) {
      groups.push([cursor, cursor + 1]);
      cursor += 2;
    } else {
      groups.push([cursor]);
      cursor += 1;
    }
  }
  return groups;
}

export interface PdfCapturedRegion {
  pngBytes: Uint8Array;
  dataUrl: string;
  extractedText: string;
  contextText: string;
  rectsJson: string;
  anchor: string;
  pageNumber: number;
  chapterLabel: string;
}
import type {
  BookmarkAnchorDraft,
  ChapterSummarySource,
  OpenBookResult,
  ReaderEngineOptions,
  SectionNavigationState,
  SelectionHighlightDraft,
} from './ReaderEngine';
import {
  computeSelectionStageRects,
  parseAnnotationRects,
  type AnnotationRecord,
} from './annotations';
import { ProgressTracker } from './progressTracker';
import { resolveThemePalette } from './darkModeAdapter';
import {
  getSelectionBoundingRect,
  isSelectionInsideContainer,
  normalizePdfText,
  unwrapPdfLineBreaks,
  writeTextToClipboard,
} from './pdfTextCopy';
import {
  isSamePdfHistoryEntry,
  NavigationHistory,
  type PdfHistoryEntry,
} from './navigationHistory';
import {
  computeCroppedPageGeometry,
  detectPdfDocumentMarginCrop,
  hasEffectiveMarginCrop,
  NO_MARGIN_CROP,
  type PdfMarginCrop,
} from './pdfMarginTrim';
import { openSafeExternalUrl, renderPdfLinkAnnotations } from './pdfLinkLayer';
import {
  buildPdfPageSearchIndex,
  computeMatchHighlightRects,
  searchPdfPageIndex,
  type PdfPageSearchIndex,
  type PdfSearchMatch,
} from './pdfSearch';
import {
  capturePdfCoverThumbnail,
  computeSafeCanvasDpr,
  createPdfRangeTransport,
  PDF_RANGE_CHUNK_SIZE,
  type PdfRangeReader,
} from './pdfRangeTransport';
import { PdfRenderScheduler } from './pdfRenderScheduler';
import { extractContextWindow } from './aiPrompts';
import './pdfReader.css';

export interface PdfTextSelection {
  text: string;
  context: string;
  hasLineBreaks: boolean;
  rect: DOMRect;
}

export interface PdfHistoryState {
  canGoBack: boolean;
  canGoForward: boolean;
  backPage: number | null;
}

export interface PdfSearchState {
  query: string;
  searching: boolean;
  indexProgress: number;
  matches: PdfSearchMatch[];
  activeIndex: number;
}

export interface PdfReaderEngineOptions
  extends Omit<
    ReaderEngineOptions,
    'onHistoryChange' | 'onInternalJump' | 'onSearchStateChange' | 'onTextSelectionChange'
  > {
  onTextSelectionChange?: (selection: PdfTextSelection | null) => void;
  onTextCopied?: (mode: 'standard' | 'unwrap') => void;
  onHistoryChange?: (state: PdfHistoryState) => void;
  onPageLabelsLoaded?: (labels: string[] | null) => void;
  onRequestZoomDelta?: (delta: number) => void;
  onLinkHoverUrl?: (url: string | null) => void;
  onInternalJump?: (fromPage: number, toPage: number) => void;
  onSearchStateChange?: (state: PdfSearchState) => void;
  onChapterTicksLoaded?: (ticks: ChapterTick[]) => void;
}

const DEFAULT_MAX_WIDTH_PX = 720;
export const AUTO_PDF_MAX_WIDTH_PX = 900;
const PDF_SEARCH_CONCURRENCY = 4;
const AUTO_PDF_HORIZONTAL_GUTTER_PX = 48; // 24px left + 24px right padding

export function pickInitialPdfSearchMatchIndex(
  matches: readonly { pageNumber: number }[],
  currentPage: number,
  isComplete: boolean,
): number {
  if (matches.length === 0) return -1;
  const firstAhead = matches.findIndex((m) => m.pageNumber >= currentPage);
  if (firstAhead !== -1) return firstAhead;
  return isComplete ? 0 : -1;
}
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
 * - `auto` (default): adapts to narrow viewports (`viewportWidth - 48px`) while capping the
 *   100% baseline at a comfortable `900px` on wide/maximized monitors; `fontScale` (50..200%)
 *   scales proportionally from that baseline.
 * - `fit-width`: fills full viewport width (`viewportWidth - 24px`) * `fontScale / 100`.
 * - `fixed`: `maxWidthPx * (fontScale / 100)`.
 */
export function computePdfPageWidth(input: PdfWidthCalcInput): number {
  const scale = Math.max(50, Math.min(200, input.fontScale)) / 100;
  let baseWidth: number;
  if (input.widthMode === 'fit-width' && input.viewportWidth > MIN_PDF_PAGE_WIDTH_PX) {
    baseWidth = Math.max(
      MIN_PDF_PAGE_WIDTH_PX,
      Math.floor(input.viewportWidth - FIT_WIDTH_HORIZONTAL_GUTTER_PX),
    );
  } else if (input.widthMode === 'auto') {
    const available =
      input.viewportWidth > MIN_PDF_PAGE_WIDTH_PX
        ? Math.max(
            MIN_PDF_PAGE_WIDTH_PX,
            Math.floor(input.viewportWidth - AUTO_PDF_HORIZONTAL_GUTTER_PX),
          )
        : AUTO_PDF_MAX_WIDTH_PX;
    baseWidth = Math.min(AUTO_PDF_MAX_WIDTH_PX, available);
  } else {
    baseWidth = input.maxWidthPx;
  }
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
  stageEl: HTMLDivElement;
  canvas: HTMLCanvasElement;
  highlightLayerEl: HTMLDivElement;
  searchLayerEl: HTMLDivElement;
  textLayerEl: HTMLDivElement;
  linkLayerEl: HTMLDivElement;
  textDivs: HTMLElement[];
  aspectRatio: number; // height / width
  baseWidth: number; // viewport width at scale 1
  renderedWidth: number;
  renderedDpr: number;
  renderedCropKey: string;
  renderedRotation: number;
  nativeRotate: number | null;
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
  private spreadRows: HTMLDivElement[] = [];
  private spreadGroups: number[][] = [];
  private pageToRowIndex = new Map<number, number>();
  private lastLayoutKey = '';
  private lastRotationKey = '';
  private visiblePages = new Set<number>();
  private renderedPages = new Set<number>();
  private readonly renderScheduler = new PdfRenderScheduler(2);
  private fastScrollTimer: ReturnType<typeof setTimeout> | null = null;
  private lastScrollTs = 0;
  private isFastScrolling = false;
  private activeTextLayers = new Map<HTMLDivElement, HTMLDivElement>();
  private selectionAc: AbortController | null = null;
  private isPointerSelecting = false;
  private prevSelectionRange: Range | null = null;
  private isModernSelectionEngine: boolean | null = null;
  private selectionNotifyTimer: ReturnType<typeof setTimeout> | null = null;
  private selectionRaf: number | null = null;

  private outlineDestMap = new Map<string, string | unknown[] | null>();
  private outlinePageIndex: ResolvedOutlineEntry[] = [];
  private pageLabels: string[] | null = null;
  private readonly history = new NavigationHistory<PdfHistoryEntry>(isSamePdfHistoryEntry, 50);
  private lastWheelZoomAt = 0;
  private lastWheelPageTurnAt = 0;
  private detectedMarginCrop: PdfMarginCrop | null = null;
  private marginDetectionInFlight = false;
  private lastAppliedTrimMargins = false;

  private searchIndexCache = new Map<number, PdfPageSearchIndex>();
  private annotations: AnnotationRecord[] = [];
  private searchAc: AbortController | null = null;
  private activeSearchQuery = '';
  private searchMatches: PdfSearchMatch[] = [];
  private activeSearchIndex = -1;
  private isSearching = false;
  private searchIndexProgress = 0;

  private activeBookId: string | null = null;
  private progressSavePaused = false;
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
    this.renderScheduler.setRunner((pageNum, force) => this.renderPageSlot(pageNum, force));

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
    return this.finishOpeningDocument(loadingTask, initialCfi);
  }

  /**
   * Opens a large local PDF via random-access `PDFDataRangeTransport` so pdf.js fetches only
   * the cross-reference table and active pages on demand (massive memory & startup speedup).
   */
  async openBookFromRange(
    reader: PdfRangeReader,
    _filename: string,
    initialCfi?: string | null,
    bookId?: string,
    initialChunk: Uint8Array | null = null,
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

    const rangeTransport = createPdfRangeTransport(pdfjs, reader, initialChunk);
    const loadingTask = pdfjs.getDocument({
      range: rangeTransport,
      rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      useSystemFonts: true,
    });
    return this.finishOpeningDocument(loadingTask, initialCfi);
  }

  async exportFirstPageCover(maxWidth = 360): Promise<Uint8Array | null> {
    if (this.destroyed || !this.pdfDoc) return null;
    return capturePdfCoverThumbnail(this.pdfDoc, maxWidth);
  }

  private async finishOpeningDocument(
    loadingTask: PDFDocumentLoadingTask,
    initialCfi?: string | null,
  ): Promise<OpenBookResult> {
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

      const stageEl = document.createElement('div');
      stageEl.className = 'pdf-page-stage';

      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page-canvas';

      const highlightLayerEl = document.createElement('div');
      highlightLayerEl.className = 'pdf-highlight-layer';

      const searchLayerEl = document.createElement('div');
      searchLayerEl.className = 'pdf-search-layer';

      const textLayerEl = document.createElement('div');
      textLayerEl.className = 'pdf-text-layer';

      const linkLayerEl = document.createElement('div');
      linkLayerEl.className = 'pdf-link-layer';

      stageEl.appendChild(canvas);
      stageEl.appendChild(highlightLayerEl);
      stageEl.appendChild(searchLayerEl);
      stageEl.appendChild(textLayerEl);
      stageEl.appendChild(linkLayerEl);
      slotEl.appendChild(stageEl);
      columnEl.appendChild(slotEl);

      this.slots.push({
        pageNumber,
        el: slotEl,
        stageEl,
        canvas,
        highlightLayerEl,
        searchLayerEl,
        textLayerEl,
        linkLayerEl,
        textDivs: [],
        aspectRatio: defaultAspect,
        baseWidth: 0,
        renderedWidth: 0,
        renderedDpr: 0,
        renderedCropKey: '',
        renderedRotation: -1,
        nativeRotate: null,
        renderTask: null,
        textLayer: null,
        renderToken: 0,
      });
    }

    this.applySpreadLayout(columnEl);
    this.attachSelectionHandlers(scrollEl);
    scrollEl.addEventListener('wheel', this.handleWheel, { passive: false });

    // Observe page slots entering/leaving the viewport neighborhood
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const num = Number(el.dataset.pageNumber);
          if (!num) continue;
          if (entry.isIntersecting) {
            this.visiblePages.add(num);
            el.dataset.visible = 'true';
            if (!this.isFastScrolling) {
              this.renderScheduler.enqueue(num);
            }
          } else {
            this.visiblePages.delete(num);
            delete el.dataset.visible;
          }
        }
        this.renderScheduler.setCurrentPage(this.currentPage);
        this.renderScheduler.pruneNotIn(this.visiblePages);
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

    // Dynamically adapt page widths when window is resized or maximized in `auto` / `fit-width` modes
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed || !this.pdfDoc) return;
        const mode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'auto';
        if (mode !== 'fit-width' && mode !== 'auto') return;
        this.relayoutPagesForCurrentWidth();
      });
      this.resizeObserver.observe(scrollEl);
    }

    // Extract Chinese/English PDF outline bookmarks into standard TocItem[]
    const toc = await this.buildOutlineToc(pdfDoc);
    this.options.onTocLoaded?.(toc);

    // Load PDF printed page labels (e.g. `iv`, `1`) asynchronously without blocking open
    this.pageLabels = null;
    this.history.clear();
    this.emitHistoryState();
    void pdfDoc
      .getPageLabels()
      .then((labels) => {
        if (!this.destroyed && this.pdfDoc === pdfDoc) {
          this.pageLabels = labels && labels.length === pdfDoc.numPages ? labels : null;
          this.options.onPageLabelsLoaded?.(this.pageLabels);
        }
      })
      .catch(() => {
        // Non-fatal: fall back to physical 1-based page numbers
      });

    // Restore saved page + scroll offset before enabling progress persistence
    const saved = parsePdfAnchor(initialCfi);
    if (saved) {
      const clampedPage = Math.max(1, Math.min(pdfDoc.numPages, saved.page));
      this.scrollToPageImmediate(clampedPage, saved.yRatio);
    } else {
      this.scrollToPageImmediate(1, 0);
    }

    // Kick off immediate render of initial page & neighbor via priority scheduler
    this.renderScheduler.setCurrentPage(this.currentPage);
    this.renderScheduler.enqueue(this.currentPage);
    if (this.currentPage + 1 <= pdfDoc.numPages) {
      this.renderScheduler.enqueue(this.currentPage + 1);
    }

    this.emitCurrentLocation(false);
    this.progressTracker.setEnabled(true);

    // Resolve outline page indices in background for active chapter tracking
    void this.resolveOutlinePageMap(pdfDoc, toc);

    // If this PDF has per-book Auto Margin Trim enabled, detect print margins asynchronously
    this.detectedMarginCrop = null;
    this.marginDetectionInFlight = false;
    this.lastAppliedTrimMargins = Boolean(this.currentSettings?.pdfTrimMargins);
    if (this.lastAppliedTrimMargins) {
      void this.ensureMarginCropDetected();
    }

    return { toc, totalSections: pdfDoc.numPages };
  }

  setProgressSavePaused(paused: boolean): void {
    this.progressSavePaused = paused;
  }

  pushHistoryAnchor(anchor: string): void {
    const parsed = parsePdfAnchor(anchor);
    if (!parsed) return;
    this.history.push({ page: parsed.page, yRatio: parsed.yRatio });
    this.emitHistoryState();
  }

  async goToFraction(
    fraction: number,
    options: { recordHistory?: boolean; triggerBackPill?: boolean } = {},
  ): Promise<void> {
    await this.goTo({ fraction }, options);
  }

  notifyContainerResize(): void {
    if (this.currentSettings) {
      this.applySettings(this.currentSettings);
    }
  }

  async goTo(
    target: string | number | { fraction: number },
    options: { recordHistory?: boolean; triggerBackPill?: boolean } = {},
  ): Promise<void> {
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
        const resolved = await this.resolveDestToTarget(this.pdfDoc, dest);
        if (resolved) {
          pageNumber = resolved.pageNumber;
          yRatio = resolved.yRatio;
        }
      }
    }

    if (pageNumber !== null) {
      await this.jumpToPage(pageNumber, yRatio, options.recordHistory ?? true, true);
    }
  }

  async jumpToPage(
    pageNumber: number,
    yRatio = 0,
    recordHistory = true,
    showPulse = false,
  ): Promise<void> {
    if (!this.pdfDoc || this.slots.length === 0) return;
    const clampedPage = Math.max(1, Math.min(this.pdfDoc.numPages, Math.floor(pageNumber)));
    const clampedY = Number.isFinite(yRatio) ? Math.max(0, Math.min(1, yRatio)) : 0;
    const origin = this.getCurrentHistoryEntry();

    if (recordHistory) {
      if (origin.page !== clampedPage || Math.abs(origin.yRatio - clampedY) >= 0.12) {
        this.history.push(origin);
        this.emitHistoryState();
        if (origin.page !== clampedPage) {
          this.options.onInternalJump?.(origin.page, clampedPage);
        }
      }
    }

    this.scrollToPageImmediate(clampedPage, clampedY);
    if (showPulse) {
      this.triggerFocusPulse(clampedPage, clampedY);
    }
    this.emitCurrentLocation(true);
    await this.progressTracker.flush();
  }

  async search(rawQuery: string): Promise<void> {
    if (this.destroyed || !this.pdfDoc) return;

    this.searchAc?.abort();
    const ac = new AbortController();
    this.searchAc = ac;

    const trimmed = rawQuery.trim();
    this.activeSearchQuery = rawQuery;
    if (!trimmed) {
      this.searchMatches = [];
      this.activeSearchIndex = -1;
      this.isSearching = false;
      this.searchIndexProgress = 0;
      this.clearAllSearchHighlights();
      this.emitSearchState();
      return;
    }

    const pdfDoc = this.pdfDoc;
    const totalPages = pdfDoc.numPages;
    const anchorPage = this.currentPage;
    this.isSearching = true;
    this.searchMatches = [];
    this.activeSearchIndex = -1;
    this.searchIndexProgress = this.searchIndexCache.size / Math.max(1, totalPages);
    this.emitSearchState();

    const collected: PdfSearchMatch[] = [];
    const BATCH_SIZE = 8;

    const indexSinglePage = async (pageNum: number): Promise<PdfPageSearchIndex> => {
      const cached = this.searchIndexCache.get(pageNum);
      if (cached) return cached;
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (this.destroyed || ac.signal.aborted || this.pdfDoc !== pdfDoc) {
          return buildPdfPageSearchIndex(pageNum, []);
        }
        const tc = await page.getTextContent({
          includeMarkedContent: false,
          disableNormalization: true,
        });
        if (this.destroyed || ac.signal.aborted || this.pdfDoc !== pdfDoc) {
          return buildPdfPageSearchIndex(pageNum, []);
        }
        const itemStrings: string[] = [];
        for (const item of tc.items) {
          if ('str' in item && typeof item.str === 'string') {
            itemStrings.push(item.str);
          }
        }
        const built = buildPdfPageSearchIndex(pageNum, itemStrings);
        this.searchIndexCache.set(pageNum, built);
        return built;
      } catch {
        const empty = buildPdfPageSearchIndex(pageNum, []);
        this.searchIndexCache.set(pageNum, empty);
        return empty;
      }
    };

    for (let batchStart = 1; batchStart <= totalPages; batchStart += BATCH_SIZE) {
      if (this.destroyed || ac.signal.aborted || this.pdfDoc !== pdfDoc) return;
      const batchEnd = Math.min(totalPages, batchStart + BATCH_SIZE - 1);
      const batchPages: number[] = [];
      for (let p = batchStart; p <= batchEnd; p++) {
        batchPages.push(p);
      }

      const batchIndexes: PdfPageSearchIndex[] = new Array(batchPages.length);
      for (let offset = 0; offset < batchPages.length; offset += PDF_SEARCH_CONCURRENCY) {
        if (this.destroyed || ac.signal.aborted || this.pdfDoc !== pdfDoc) return;
        const slice = batchPages.slice(offset, offset + PDF_SEARCH_CONCURRENCY);
        const results = await Promise.all(slice.map((p) => indexSinglePage(p)));
        for (let i = 0; i < results.length; i++) {
          batchIndexes[offset + i] = results[i];
        }
      }

      if (this.destroyed || ac.signal.aborted || this.pdfDoc !== pdfDoc) return;

      for (const pageIdx of batchIndexes) {
        const pageHits = searchPdfPageIndex(pageIdx, trimmed);
        for (const hit of pageHits) {
          const matchIndex = collected.length;
          collected.push({
            ...hit,
            id: `m-${pageIdx.pageNumber}-${matchIndex}`,
            matchIndex,
          });
        }
      }

      this.searchMatches = [...collected];
      this.searchIndexProgress = batchEnd / totalPages;
      if (this.activeSearchIndex === -1 && this.searchMatches.length > 0) {
        this.activeSearchIndex = pickInitialPdfSearchMatchIndex(
          this.searchMatches,
          anchorPage,
          batchEnd === totalPages,
        );
      }
      this.emitSearchState();
      if (batchEnd < totalPages) {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }

    if (this.destroyed || ac.signal.aborted) return;
    if (this.activeSearchIndex === -1 && this.searchMatches.length > 0) {
      this.activeSearchIndex = pickInitialPdfSearchMatchIndex(this.searchMatches, anchorPage, true);
    }
    this.isSearching = false;
    this.searchIndexProgress = 1;
    this.refreshAllRenderedSearchHighlights();
    this.emitSearchState();

    if (this.activeSearchIndex >= 0 && this.activeSearchIndex < this.searchMatches.length) {
      await this.goToSearchMatch(this.activeSearchIndex, false);
    }
  }

  async goToSearchMatch(index: number, recordHistory = true): Promise<void> {
    if (!this.pdfDoc || this.searchMatches.length === 0) return;
    const total = this.searchMatches.length;
    const normalizedIdx = ((index % total) + total) % total;
    this.activeSearchIndex = normalizedIdx;
    const match = this.searchMatches[normalizedIdx];
    this.emitSearchState();

    if (recordHistory) {
      const origin = this.getCurrentHistoryEntry();
      if (origin.page !== match.pageNumber) {
        this.history.push(origin);
        this.emitHistoryState();
        this.options.onInternalJump?.(origin.page, match.pageNumber);
      }
    }

    const slot = this.slots[match.pageNumber - 1];
    if (!slot) return;

    if (slot.renderedWidth === 0 || slot.textDivs.length === 0) {
      this.scrollToPageImmediate(match.pageNumber, 0);
      await this.renderPageSlot(match.pageNumber, false, true);
      if (this.destroyed) return;
    }

    this.refreshAllRenderedSearchHighlights();

    // Center the active highlight box smoothly in the viewport
    const activeRectEl = slot.searchLayerEl.querySelector<HTMLElement>('.pdf-search-rect-active');
    if (activeRectEl && this.scrollEl) {
      const containerRect = this.scrollEl.getBoundingClientRect();
      const targetRect = activeRectEl.getBoundingClientRect();
      const deltaY =
        targetRect.top - containerRect.top - Math.round(containerRect.height * 0.42);
      this.scrollEl.scrollTop = Math.max(0, this.scrollEl.scrollTop + deltaY);
      this.lastScrollTop = this.scrollEl.scrollTop;
      this.updateCurrentPageFromScroll();
      this.emitCurrentLocation(true);
    } else {
      this.scrollToPageImmediate(match.pageNumber, 0);
      this.emitCurrentLocation(true);
    }
  }

  async nextSearchMatch(): Promise<void> {
    if (this.searchMatches.length === 0) return;
    await this.goToSearchMatch(this.activeSearchIndex + 1, false);
  }

  async prevSearchMatch(): Promise<void> {
    if (this.searchMatches.length === 0) return;
    await this.goToSearchMatch(this.activeSearchIndex - 1, false);
  }

  clearSearch(): void {
    this.searchAc?.abort();
    this.searchAc = null;
    this.activeSearchQuery = '';
    this.searchMatches = [];
    this.activeSearchIndex = -1;
    this.isSearching = false;
    this.searchIndexProgress = 0;
    this.clearAllSearchHighlights();
    this.emitSearchState();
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

  private clearAllSearchHighlights(): void {
    for (const slot of this.slots) {
      slot.searchLayerEl.replaceChildren();
    }
  }

  private refreshAllRenderedSearchHighlights(): void {
    for (const slot of this.slots) {
      if (slot.renderedWidth > 0) {
        this.renderSearchHighlightsForSlot(slot);
      }
    }
  }

  private renderSearchHighlightsForSlot(slot: PageSlot): void {
    slot.searchLayerEl.replaceChildren();
    if (!this.activeSearchQuery.trim() || this.searchMatches.length === 0 || slot.textDivs.length === 0) {
      return;
    }

    const pageMatches = this.searchMatches.filter((m) => m.pageNumber === slot.pageNumber);
    if (pageMatches.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const match of pageMatches) {
      const isActive = match.matchIndex === this.activeSearchIndex;
      const rects = computeMatchHighlightRects(slot.stageEl, slot.textDivs, match);
      for (const r of rects) {
        const box = document.createElement('div');
        box.className = isActive
          ? 'pdf-search-rect pdf-search-rect-active'
          : 'pdf-search-rect';
        box.style.left = `${r.leftPct.toFixed(3)}%`;
        box.style.top = `${r.topPct.toFixed(3)}%`;
        box.style.width = `${r.widthPct.toFixed(3)}%`;
        box.style.height = `${r.heightPct.toFixed(3)}%`;
        fragment.appendChild(box);
      }
    }
    slot.searchLayerEl.appendChild(fragment);
  }

  setAnnotations(list: AnnotationRecord[]): void {
    this.annotations = list;
    this.refreshAllRenderedHighlights();
  }

  private refreshAllRenderedHighlights(): void {
    for (const slot of this.slots) {
      if (slot.renderedWidth > 0) {
        this.renderHighlightsForSlot(slot);
      }
    }
  }

  private renderHighlightsForSlot(slot: PageSlot): void {
    slot.highlightLayerEl.replaceChildren();
    const pageHighlights = this.annotations.filter(
      (a) => (a.kind === 'highlight' || a.kind === 'snapshot') && a.pageNumber === slot.pageNumber,
    );
    if (pageHighlights.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const ann of pageHighlights) {
      const rects = parseAnnotationRects(ann.rectsJson);
      for (const r of rects) {
        const box = document.createElement('div');
        box.className = 'pdf-highlight-rect';
        box.dataset.annotationId = ann.id;
        box.dataset.color = ann.color;
        if (ann.kind === 'snapshot') {
          box.dataset.kind = 'snapshot';
        }
        box.style.left = `${r.leftPct.toFixed(3)}%`;
        box.style.top = `${r.topPct.toFixed(3)}%`;
        box.style.width = `${r.widthPct.toFixed(3)}%`;
        box.style.height = `${r.heightPct.toFixed(3)}%`;
        fragment.appendChild(box);
      }
    }
    slot.highlightLayerEl.appendChild(fragment);
  }

  private isSpreadMode(): boolean {
    const mode: PdfViewMode = this.currentSettings?.pdfViewMode ?? 'scroll-single';
    return mode === 'scroll-spread' || mode === 'paginated-spread';
  }

  private isPaginatedMode(): boolean {
    const mode: PdfViewMode = this.currentSettings?.pdfViewMode ?? 'scroll-single';
    return mode === 'paginated-single' || mode === 'paginated-spread';
  }

  private getEffectiveRotation(pageNumber: number, nativeRotate: number): number {
    const bookRot = this.currentSettings?.pdfRotationDeg ?? 0;
    const perPage = parsePdfPageRotations(this.currentSettings?.pdfPageRotations);
    return computeEffectivePageRotation(nativeRotate, bookRot, perPage[pageNumber] ?? 0);
  }

  private applySpreadLayout(columnEl?: HTMLElement): void {
    const col = columnEl ?? this.scrollEl?.querySelector<HTMLElement>('.pdf-pages-column');
    if (!col || this.slots.length === 0) return;

    const viewMode: PdfViewMode = this.currentSettings?.pdfViewMode ?? 'scroll-single';
    const isSpread = this.isSpreadMode();
    const coverAlone = this.currentSettings?.pdfCoverAlone ?? true;
    const layoutKey = `${viewMode}:${coverAlone ? 1 : 0}:${this.slots.length}`;
    if (this.scrollEl) {
      this.scrollEl.setAttribute('data-pdf-view-mode', viewMode);
    }
    if (this.lastLayoutKey === layoutKey && this.spreadRows.length > 0) {
      this.syncActiveSpreadRow();
      return;
    }
    this.lastLayoutKey = layoutKey;

    const groups = buildPdfSpreadGroups(this.slots.length, isSpread, coverAlone);
    this.spreadGroups = groups;
    this.pageToRowIndex.clear();
    const newRows: HTMLDivElement[] = [];

    const frag = document.createDocumentFragment();
    groups.forEach((group, rowIdx) => {
      const row = document.createElement('div');
      row.className = 'pdf-spread-row';
      row.dataset.rowIndex = String(rowIdx);
      for (const pageNum of group) {
        const slot = this.slots[pageNum - 1];
        if (slot) {
          row.appendChild(slot.el);
          this.pageToRowIndex.set(pageNum, rowIdx);
        }
      }
      newRows.push(row);
      frag.appendChild(row);
    });
    col.replaceChildren(frag);
    this.spreadRows = newRows;
    this.syncActiveSpreadRow();
  }

  private syncActiveSpreadRow(): void {
    if (this.spreadRows.length === 0) return;
    const activeRow = this.pageToRowIndex.get(this.currentPage) ?? 0;
    for (let i = 0; i < this.spreadRows.length; i++) {
      if (i === activeRow) {
        this.spreadRows[i].dataset.active = 'true';
      } else {
        delete this.spreadRows[i].dataset.active;
      }
    }
    if (this.isPaginatedMode()) {
      const group = this.spreadGroups[activeRow] ?? [this.currentPage];
      for (const p of group) {
        this.visiblePages.add(p);
        this.renderScheduler.enqueue(p);
      }
    }
  }

  async capturePageRegion(
    pageNumber: number,
    normRect: { leftPct: number; topPct: number; widthPct: number; heightPct: number },
  ): Promise<PdfCapturedRegion | null> {
    if (this.destroyed || !this.pdfDoc) return null;
    const clampedPage = Math.max(1, Math.min(this.pdfDoc.numPages, pageNumber));
    const page = await this.pdfDoc.getPage(clampedPage);
    if (this.destroyed) return null;

    const effRot = this.getEffectiveRotation(clampedPage, page.rotate || 0);
    const baseVp = page.getViewport({ scale: 1, rotation: effRot });
    const renderScale = Math.min(2.5, Math.max(1.5, 1600 / Math.max(1, baseVp.width)));
    const vp = page.getViewport({ scale: renderScale, rotation: effRot });

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.floor(vp.width));
    fullCanvas.height = Math.max(1, Math.floor(vp.height));
    const fullCtx = fullCanvas.getContext('2d', { alpha: false });
    if (!fullCtx) return null;

    await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport: vp }).promise;

    const sx = Math.max(0, Math.floor((normRect.leftPct / 100) * fullCanvas.width));
    const sy = Math.max(0, Math.floor((normRect.topPct / 100) * fullCanvas.height));
    const sw = Math.max(1, Math.min(fullCanvas.width - sx, Math.ceil((normRect.widthPct / 100) * fullCanvas.width)));
    const sh = Math.max(1, Math.min(fullCanvas.height - sy, Math.ceil((normRect.heightPct / 100) * fullCanvas.height)));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cropCtx = cropCanvas.getContext('2d', { alpha: false });
    if (!cropCtx) return null;
    cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    fullCanvas.width = 0;
    fullCanvas.height = 0;

    const dataUrl = cropCanvas.toDataURL('image/png');
    const blob = await new Promise<Blob | null>((resolve) =>
      cropCanvas.toBlob((b) => resolve(b), 'image/png'),
    );
    cropCanvas.width = 0;
    cropCanvas.height = 0;
    if (!blob) return null;
    const pngBytes = new Uint8Array(await blob.arrayBuffer());

    // Extract text strictly intersecting the snapshot region + full page context fallback
    let extractedText = '';
    let contextText = '';
    try {
      const slot = this.slots[clampedPage - 1];
      if (slot && slot.textDivs.length > 0) {
        const stageRect = slot.stageEl.getBoundingClientRect();
        const regionL = stageRect.left + (normRect.leftPct / 100) * stageRect.width;
        const regionT = stageRect.top + (normRect.topPct / 100) * stageRect.height;
        const regionR = regionL + (normRect.widthPct / 100) * stageRect.width;
        const regionB = regionT + (normRect.heightPct / 100) * stageRect.height;
        const hits: string[] = [];
        for (const div of slot.textDivs) {
          const r = div.getBoundingClientRect();
          if (r.right >= regionL && r.left <= regionR && r.bottom >= regionT && r.top <= regionB) {
            const t = (div.textContent ?? '').trim();
            if (t) hits.push(t);
          }
        }
        extractedText = normalizePdfText(hits.join(' ')).trim();
        contextText = normalizePdfText(slot.textLayerEl.textContent ?? '').slice(0, 1400);
      }
      if (!contextText) {
        const tc = await page.getTextContent({ includeMarkedContent: false });
        const joined = tc.items
          .map((it) => ('str' in it && typeof it.str === 'string' ? it.str : ''))
          .join(' ');
        contextText = normalizePdfText(joined).slice(0, 1400);
      }
    } catch {
      // Pure raster/scanned PDF region — gracefully proceed with image-only snapshot
    }

    const yRatio = Math.max(0, Math.min(1, normRect.topPct / 100));
    const anchor = encodePdfAnchor(clampedPage, yRatio);
    const chapterLabel =
      this.findActiveOutlineEntry(clampedPage)?.label ?? `Page ${clampedPage}`;
    return {
      pngBytes,
      dataUrl,
      extractedText,
      contextText,
      rectsJson: JSON.stringify([normRect]),
      anchor,
      pageNumber: clampedPage,
      chapterLabel,
    };
  }

  getSelectionHighlightInput(): SelectionHighlightDraft | null {
    if (this.destroyed || !this.scrollEl || !this.pdfDoc) return null;
    const selection = document.getSelection();
    if (!isSelectionInsideContainer(selection, this.scrollEl) || !selection || selection.rangeCount === 0) {
      return null;
    }
    const quote = normalizePdfText(selection.toString()).trim();
    if (!quote) return null;

    const range = selection.getRangeAt(0);
    const startNode = range.startContainer;
    const startEl = startNode instanceof Element ? startNode : startNode.parentElement;
    const slotEl = startEl?.closest<HTMLElement>('.pdf-page-slot') ?? null;
    const pageNum = Number(slotEl?.dataset.pageNumber) || this.currentPage;
    const slot = this.slots[pageNum - 1];
    if (!slot) return null;

    const rects = computeSelectionStageRects(range, slot.stageEl);
    if (rects.length === 0) return null;

    const yRatio = Math.max(0, Math.min(1, rects[0].topPct / 100));
    const anchor = encodePdfAnchor(slot.pageNumber, yRatio);
    const chapterLabel =
      this.findActiveOutlineEntry(slot.pageNumber)?.label ?? `Page ${slot.pageNumber}`;

    return {
      anchor,
      pageNumber: slot.pageNumber,
      chapterLabel,
      quote,
      rectsJson: JSON.stringify(rects),
    };
  }

  getCurrentBookmarkTarget(): BookmarkAnchorDraft | null {
    if (!this.pdfDoc) return null;
    const yRatio = this.computeCurrentPageYRatio(this.currentPage);
    const anchor = encodePdfAnchor(this.currentPage, yRatio);
    const chapterLabel =
      this.findActiveOutlineEntry(this.currentPage)?.label ?? `Page ${this.currentPage}`;
    return {
      anchor,
      pageNumber: this.currentPage,
      chapterLabel,
      quote: '',
    };
  }

  private triggerFocusPulse(pageNumber: number, yRatio: number): void {
    const slot = this.slots[pageNumber - 1];
    if (!slot) return;
    const pulse = document.createElement('div');
    pulse.className = 'pdf-focus-pulse';
    const clampedPct = Math.max(1, Math.min(94, yRatio * 100));
    pulse.style.top = `${clampedPct.toFixed(2)}%`;
    slot.stageEl.appendChild(pulse);
    setTimeout(() => {
      pulse.remove();
    }, 780);
  }

  async goBack(): Promise<boolean> {
    if (!this.pdfDoc || !this.history.canGoBack) return false;
    const target = this.history.goBack(this.getCurrentHistoryEntry());
    this.emitHistoryState();
    if (!target) return false;
    this.scrollToPageImmediate(target.page, target.yRatio);
    this.emitCurrentLocation(true);
    await this.progressTracker.flush();
    return true;
  }

  async goForward(): Promise<boolean> {
    if (!this.pdfDoc || !this.history.canGoForward) return false;
    const target = this.history.goForward(this.getCurrentHistoryEntry());
    this.emitHistoryState();
    if (!target) return false;
    this.scrollToPageImmediate(target.page, target.yRatio);
    this.emitCurrentLocation(true);
    await this.progressTracker.flush();
    return true;
  }

  getHistoryState(): PdfHistoryState {
    return {
      canGoBack: this.history.canGoBack,
      canGoForward: this.history.canGoForward,
      backPage: this.history.peekBack()?.page ?? null,
    };
  }

  getPageLabels(): string[] | null {
    return this.pageLabels;
  }

  getCurrentPageNumber(): number {
    return this.currentPage;
  }

  getTotalPages(): number {
    return this.pdfDoc?.numPages ?? 0;
  }

  async extractCurrentChapterSummaryPayload(): Promise<ChapterSummarySource | null> {
    if (this.destroyed || !this.pdfDoc) return null;
    const pdfDoc = this.pdfDoc;
    const totalPages = pdfDoc.numPages;
    const curPage = Math.max(1, Math.min(totalPages, this.currentPage));

    const activeOutline = this.findActiveOutlineEntry(curPage);
    let pagesToExtract: number[] = [];
    let chapterTitle: string;
    let scopeLabel: string;
    let scopeKey: string;
    let anchorPage = curPage;

    if (activeOutline) {
      const nextOutline = this.outlinePageIndex.find(
        (e) => e.pageNumber > activeOutline.pageNumber,
      );
      const sectionStart = Math.max(1, Math.min(totalPages, activeOutline.pageNumber));
      const sectionEnd = nextOutline
        ? Math.max(sectionStart, Math.min(totalPages, nextOutline.pageNumber - 1))
        : totalPages;
      const MAX_SUMMARY_PAGES = 12;
      if (sectionEnd - sectionStart + 1 <= MAX_SUMMARY_PAGES) {
        for (let p = sectionStart; p <= sectionEnd; p++) pagesToExtract.push(p);
      } else {
        const picked = new Set<number>();
        // Always include section opening pages + pages around current reading position
        for (let p = sectionStart; p <= Math.min(sectionEnd, sectionStart + 2); p++) {
          picked.add(p);
        }
        const windowStart = Math.max(sectionStart, curPage - 2);
        for (
          let p = windowStart;
          p <= sectionEnd && picked.size < MAX_SUMMARY_PAGES;
          p++
        ) {
          picked.add(p);
        }
        pagesToExtract = Array.from(picked).sort((a, b) => a - b);
      }
      anchorPage = sectionStart;
      chapterTitle = activeOutline.label;
      scopeLabel =
        sectionStart === sectionEnd
          ? `${activeOutline.label} (p. ${sectionStart})`
          : `${activeOutline.label} (pp. ${sectionStart}–${sectionEnd})`;
      scopeKey = `pdf-sec:${sectionStart}-${sectionEnd}:${pagesToExtract[0]}-${pagesToExtract[pagesToExtract.length - 1]}`;
    } else {
      pagesToExtract = [curPage];
      chapterTitle = `Page ${curPage}`;
      scopeLabel = `Page ${curPage}`;
      scopeKey = `pdf-page:${curPage}`;
    }

    const readPageText = async (pageNum: number): Promise<string> => {
      const cached = this.searchIndexCache.get(pageNum);
      if (cached) return cached.normalized.trim();
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (this.destroyed || this.pdfDoc !== pdfDoc) return '';
        const tc = await page.getTextContent({
          includeMarkedContent: false,
          disableNormalization: true,
        });
        const itemStrings: string[] = [];
        for (const item of tc.items) {
          if ('str' in item && typeof item.str === 'string') {
            itemStrings.push(item.str);
          }
        }
        const built = buildPdfPageSearchIndex(pageNum, itemStrings);
        this.searchIndexCache.set(pageNum, built);
        return built.normalized.trim();
      } catch {
        return '';
      }
    };

    const chunks: string[] = [];
    for (const p of pagesToExtract) {
      if (this.destroyed || this.pdfDoc !== pdfDoc) return null;
      const t = await readPageText(p);
      if (t) {
        chunks.push(`[Page ${p}]\n${t}`);
      }
    }

    // If outline-less PDF had very sparse text on current page (e.g. title slide), append next page
    if (!activeOutline && chunks.join('\n').length < 450 && curPage < totalPages) {
      const nextText = await readPageText(curPage + 1);
      if (nextText) {
        chunks.push(`[Page ${curPage + 1}]\n${nextText}`);
        scopeLabel = `Pages ${curPage}–${curPage + 1}`;
        scopeKey = `pdf-page:${curPage}-${curPage + 1}`;
      }
    }

    const combined = chunks.join('\n\n').trim();
    if (!combined) return null;

    return {
      chapterTitle,
      scopeLabel,
      scopeKey,
      text: combined,
      anchor: encodePdfAnchor(
        anchorPage,
        anchorPage === curPage ? this.computeCurrentPageYRatio(curPage) : 0,
      ),
      pageNumber: anchorPage,
    };
  }

  private getCurrentHistoryEntry(): PdfHistoryEntry {
    return {
      page: this.currentPage,
      yRatio: this.computeCurrentPageYRatio(this.currentPage),
    };
  }

  private emitHistoryState(): void {
    this.options.onHistoryChange?.(this.getHistoryState());
  }

  private readonly handleWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const now = performance.now();
      if (now - this.lastWheelZoomAt < 65) return;
      this.lastWheelZoomAt = now;
      const delta = event.deltaY < 0 ? 10 : -10;
      this.options.onRequestZoomDelta?.(delta);
      return;
    }

    if (!this.isPaginatedMode() || !this.scrollEl || Math.abs(event.deltaY) < 16) {
      return;
    }
    const atBottom =
      this.scrollEl.scrollTop + this.scrollEl.clientHeight >= this.scrollEl.scrollHeight - 4;
    const atTop = this.scrollEl.scrollTop <= 4;
    if ((event.deltaY > 0 && atBottom) || (event.deltaY < 0 && atTop)) {
      event.preventDefault();
      const now = performance.now();
      if (now - this.lastWheelPageTurnAt < 190) return;
      this.lastWheelPageTurnAt = now;
      if (event.deltaY > 0) {
        void this.nextSection();
      } else {
        void this.prevSection();
      }
    }
  };

  async nextSection(): Promise<void> {
    if (!this.pdfDoc) return;
    if (this.isPaginatedMode()) {
      const curRow = this.pageToRowIndex.get(this.currentPage) ?? 0;
      if (curRow + 1 < this.spreadGroups.length) {
        await this.progressTracker.flush();
        const nextPage = this.spreadGroups[curRow + 1][0];
        this.currentPage = nextPage;
        this.syncActiveSpreadRow();
        if (this.scrollEl) this.scrollEl.scrollTop = 0;
        this.emitCurrentLocation(true);
      }
      return;
    }
    if (this.currentPage < this.pdfDoc.numPages) {
      await this.progressTracker.flush();
      this.scrollToPageImmediate(this.currentPage + 1, 0);
      this.emitCurrentLocation(true);
    }
  }

  async prevSection(): Promise<void> {
    if (!this.pdfDoc) return;
    if (this.isPaginatedMode()) {
      const curRow = this.pageToRowIndex.get(this.currentPage) ?? 0;
      if (curRow > 0) {
        await this.progressTracker.flush();
        const prevPage = this.spreadGroups[curRow - 1][0];
        this.currentPage = prevPage;
        this.syncActiveSpreadRow();
        if (this.scrollEl) this.scrollEl.scrollTop = 0;
        this.emitCurrentLocation(true);
      }
      return;
    }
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
    if (
      this.isPaginatedMode() &&
      this.scrollEl.scrollTop + this.scrollEl.clientHeight >= this.scrollEl.scrollHeight - 4
    ) {
      await this.nextSection();
      return;
    }
    const step = distance ?? Math.max(120, Math.round(this.scrollEl.clientHeight * 0.86));
    this.scrollEl.scrollBy({ top: step, behavior: 'smooth' });
  }

  async scrollPageUp(distance?: number): Promise<void> {
    if (!this.scrollEl) return;
    if (this.isPaginatedMode() && this.scrollEl.scrollTop <= 4) {
      await this.prevSection();
      return;
    }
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

  async renderThumbnailToCanvas(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    targetWidthPx: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (this.destroyed || !this.pdfDoc || signal?.aborted) return false;
    if (pageNumber < 1 || pageNumber > this.pdfDoc.numPages) return false;

    let renderTask: RenderTask | null = null;
    const onAbort = () => {
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const page = await this.pdfDoc.getPage(pageNumber);
      if (this.destroyed || !this.pdfDoc || signal?.aborted) return false;
      const effRot = this.getEffectiveRotation(pageNumber, page.rotate || 0);
      const baseVp = page.getViewport({ scale: 1, rotation: effRot });
      if (baseVp.width <= 0 || baseVp.height <= 0) return false;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const scale = (targetWidthPx * dpr) / baseVp.width;
      const viewport = page.getViewport({ scale, rotation: effRot });

      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return false;

      renderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      });
      await renderTask.promise;
      return !this.destroyed && !signal?.aborted;
    } catch {
      return false;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  applySettings(settings: ReaderSettings): void {
    this.currentSettings = settings;
    this.applyThemeVisuals();
    this.applySpreadLayout();

    const wantTrim = Boolean(settings.pdfTrimMargins);
    const trimChanged = wantTrim !== this.lastAppliedTrimMargins;
    this.lastAppliedTrimMargins = wantTrim;

    const rotationKey = `${settings.pdfRotationDeg ?? 0}:${settings.pdfPageRotations ?? '{}'}`;
    const rotationChanged = rotationKey !== this.lastRotationKey;
    this.lastRotationKey = rotationKey;

    if (wantTrim && !this.detectedMarginCrop) {
      void this.ensureMarginCropDetected();
    }

    this.relayoutPagesForCurrentWidth(trimChanged || rotationChanged);
  }

  private getActiveMarginCrop(): PdfMarginCrop {
    if (!this.currentSettings?.pdfTrimMargins || !this.detectedMarginCrop) {
      return NO_MARGIN_CROP;
    }
    return this.detectedMarginCrop;
  }

  private async ensureMarginCropDetected(): Promise<void> {
    if (this.destroyed || !this.pdfDoc || this.marginDetectionInFlight || this.detectedMarginCrop) {
      return;
    }
    const targetDoc = this.pdfDoc;
    this.marginDetectionInFlight = true;
    try {
      const crop = await detectPdfDocumentMarginCrop(
        targetDoc,
        () => this.destroyed || this.pdfDoc !== targetDoc,
      );
      if (this.destroyed || this.pdfDoc !== targetDoc) return;
      this.detectedMarginCrop = crop;
      if (this.currentSettings?.pdfTrimMargins && hasEffectiveMarginCrop(crop)) {
        this.relayoutPagesForCurrentWidth(true);
      }
    } finally {
      this.marginDetectionInFlight = false;
    }
  }

  private relayoutPagesForCurrentWidth(force = false): void {
    if (this.slots.length === 0) return;
    const nextWidth = this.computePageCssWidth();
    if (!force && Math.abs(nextWidth - this.lastAppliedWidth) < 2) {
      return;
    }
    this.lastAppliedWidth = nextWidth;
    this.options.onTextSelectionChange?.(null);

    const anchorPage = this.currentPage;
    const anchorY = this.computeCurrentPageYRatio(anchorPage);
    const crop = this.getActiveMarginCrop();

    for (const slot of this.slots) {
      const baseW = slot.baseWidth > 0 ? slot.baseWidth : 595;
      const baseH = baseW * slot.aspectRatio;
      const geom = computeCroppedPageGeometry(baseW, baseH, nextWidth, crop);

      slot.el.style.width = `${geom.slotWidth}px`;
      slot.el.style.height = `${geom.slotHeight}px`;
      slot.stageEl.style.width = `${geom.fullWidth}px`;
      slot.stageEl.style.height = `${geom.fullHeight}px`;
      slot.stageEl.style.transform =
        geom.offsetX > 0 || geom.offsetY > 0
          ? `translate3d(-${geom.offsetX}px, -${geom.offsetY}px, 0)`
          : '';
      if (slot.baseWidth > 0) {
        slot.el.style.setProperty('--scale-factor', String(geom.cssScale));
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
        this.renderScheduler.setCurrentPage(this.currentPage);
        this.renderScheduler.enqueue(pageNum, true);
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
    if (this.fastScrollTimer !== null) {
      clearTimeout(this.fastScrollTimer);
      this.fastScrollTimer = null;
    }
    this.isFastScrolling = false;
    this.renderScheduler.clear();

    if (this.scrollEl) {
      this.scrollEl.removeEventListener('scroll', this.handleScroll);
      this.scrollEl.removeEventListener('wheel', this.handleWheel);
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
    this.renderedPages.clear();
    this.activeTextLayers.clear();
    this.outlineDestMap.clear();
    this.outlinePageIndex = [];
    this.annotations = [];
    this.searchAc?.abort();
    this.searchAc = null;
    this.searchIndexCache.clear();
    this.activeSearchQuery = '';
    this.searchMatches = [];
    this.activeSearchIndex = -1;
    this.isSearching = false;
    this.searchIndexProgress = 0;
    this.emitSearchState();
    this.options.onLinkHoverUrl?.(null);

    this.pageLabels = null;
    this.detectedMarginCrop = null;
    this.marginDetectionInFlight = false;
    this.lastAppliedTrimMargins = false;
    this.history.clear();
    this.emitHistoryState();
    this.options.onPageLabelsLoaded?.(null);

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
    this.renderScheduler.destroy();
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    await this.closeBook();
  }

  private computePageCssWidth(): number {
    const widthMode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'auto';
    const maxWidthPx = this.currentSettings?.maxWidthPx ?? DEFAULT_MAX_WIDTH_PX;
    const fontScale = this.currentSettings?.fontScale ?? 100;
    const viewportWidth = this.scrollEl?.clientWidth || this.container.clientWidth || 0;
    const effectiveVpWidth = this.isSpreadMode()
      ? Math.max(320, Math.floor((viewportWidth - 34) / 2))
      : viewportWidth;
    return computePdfPageWidth({
      widthMode,
      maxWidthPx,
      fontScale,
      viewportWidth: effectiveVpWidth,
    });
  }

  private applyThemeVisuals(): void {
    if (!this.scrollEl) return;
    const widthMode: WidthMode = this.currentSettings?.pdfWidthMode ?? 'auto';
    this.scrollEl.setAttribute('data-pdf-width-mode', widthMode);
    const palette = resolveThemePalette(this.currentSettings);

    if (palette.isDefault) {
      this.scrollEl.style.background = '#F2F3F5';
      this.scrollEl.removeAttribute('data-pdf-tint');
      this.scrollEl.removeAttribute('data-pdf-dark-style');
      this.scrollEl.style.removeProperty('--pdf-paper-tint');
      this.scrollEl.style.removeProperty('--pdf-paper-tint-opacity');
      return;
    }

    this.scrollEl.style.background = palette.readerBg;
    if (palette.isDark) {
      this.scrollEl.setAttribute('data-pdf-tint', 'dark');
      const darkStyle = this.currentSettings?.pdfDarkStyle === 'ink' ? 'ink' : 'soft';
      this.scrollEl.setAttribute('data-pdf-dark-style', darkStyle);
      this.scrollEl.style.removeProperty('--pdf-paper-tint');
    } else {
      this.scrollEl.setAttribute('data-pdf-tint', 'paper');
      this.scrollEl.removeAttribute('data-pdf-dark-style');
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

      const now = performance.now();
      const currentTop = this.scrollEl.scrollTop;
      const scrollDelta = Math.abs(currentTop - this.lastScrollTop);
      const scrolledDown = currentTop > this.lastScrollTop + 18;
      this.lastScrollTop = currentTop;

      // Detect rapid scrollbar scrubbing and defer intermediate renders for 75ms until settling
      const dt = now - this.lastScrollTs;
      this.lastScrollTs = now;
      if (dt < 120 && scrollDelta > 160) {
        this.isFastScrolling = true;
        if (this.fastScrollTimer !== null) {
          clearTimeout(this.fastScrollTimer);
        }
        this.fastScrollTimer = setTimeout(() => {
          this.fastScrollTimer = null;
          this.isFastScrolling = false;
          if (this.destroyed || !this.pdfDoc) return;
          this.renderScheduler.setCurrentPage(this.currentPage);
          this.renderScheduler.pruneNotIn(this.visiblePages);
          for (const pageNum of this.visiblePages) {
            this.renderScheduler.enqueue(pageNum);
          }
        }, 75);
      }

      this.updateCurrentPageFromScroll();
      this.renderScheduler.setCurrentPage(this.currentPage);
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
    if (!this.scrollEl || this.slots.length === 0 || this.isPaginatedMode()) return;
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
    if (this.isPaginatedMode()) {
      const maxScroll = this.scrollEl.scrollHeight - this.scrollEl.clientHeight;
      return maxScroll > 2 ? Math.max(0, Math.min(1, this.scrollEl.scrollTop / maxScroll)) : 0;
    }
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
    this.syncActiveSpreadRow();
    this.scrollEl.scrollTop = this.isPaginatedMode() ? 0 : targetTop;
    this.lastScrollTop = this.scrollEl.scrollTop;
  }

  private emitCurrentLocation(recordProgress: boolean): void {
    if (!this.pdfDoc) return;
    const total = this.pdfDoc.numPages;
    const isPag = this.isPaginatedMode();
    const curRow = this.pageToRowIndex.get(this.currentPage) ?? 0;
    const isLastRow =
      isPag && this.spreadGroups.length > 0 && curRow >= this.spreadGroups.length - 1;
    const yRatio = this.computeCurrentPageYRatio(this.currentPage);
    const cfi = encodePdfAnchor(this.currentPage, yRatio);
    const fitsViewport =
      this.scrollEl !== null && this.scrollEl.scrollHeight <= this.scrollEl.clientHeight + 4;
    const atVeryBottom =
      this.scrollEl !== null &&
      this.scrollEl.scrollHeight > this.scrollEl.clientHeight &&
      this.scrollEl.scrollHeight - (this.scrollEl.scrollTop + this.scrollEl.clientHeight) <= 4;
    const fraction =
      (isLastRow && (atVeryBottom || fitsViewport)) || (!isPag && atVeryBottom)
        ? 1
        : total <= 1
          ? yRatio
          : Math.max(0, Math.min(1, (this.currentPage - 1 + yRatio) / total));

    const activeOutline = this.findActiveOutlineEntry(this.currentPage);
    const nextOutline = this.outlinePageIndex.find((e) => e.pageNumber > this.currentPage);
    const pagesLeftInChapter = nextOutline
      ? Math.max(0, nextOutline.pageNumber - this.currentPage)
      : Math.max(0, total - this.currentPage);
    const pagesLeftInBook = Math.max(0, total - this.currentPage);
    // Conservative technical/academic PDF estimate (~1.2 min/page)
    const sectionTimeLeftMin = Math.max(0, Number((pagesLeftInChapter * 1.2).toFixed(1)));
    const bookTimeLeftMin = Math.max(0, Number((pagesLeftInBook * 1.2).toFixed(1)));

    const location: ReadingLocation = {
      cfi,
      fraction,
      sectionIndex: this.currentPage - 1,
      tocLabel: activeOutline?.label ?? `Page ${this.currentPage}`,
      tocHref: activeOutline?.href ?? null,
      sectionTimeLeftMin,
      bookTimeLeftMin,
    };

    const nav: SectionNavigationState = {
      sectionIndex: this.currentPage - 1,
      totalSections: total,
      hasPrevSection: isPag ? curRow > 0 : this.currentPage > 1,
      hasNextSection: isPag ? curRow + 1 < this.spreadGroups.length : this.currentPage < total,
      nearSectionEnd: isPag ? atVeryBottom || fitsViewport : this.computeNearBottom(),
    };

    this.options.onRelocate?.(location, nav);

    if (recordProgress && this.activeBookId && !this.progressSavePaused) {
      this.progressTracker.record({
        bookId: this.activeBookId,
        cfi,
        progress: fraction,
        sectionIndex: this.currentPage - 1,
      });
    }
  }

  private async renderPageSlot(
    pageNumber: number,
    force = false,
    awaitInteractiveLayers = false,
  ): Promise<void> {
    if (this.destroyed || !this.pdfDoc || !this.pdfjs) return;
    const slot = this.slots[pageNumber - 1];
    if (!slot) return;

    const targetWidth = this.computePageCssWidth();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const activeCrop = this.getActiveMarginCrop();
    const cropKey = `${activeCrop.left},${activeCrop.right},${activeCrop.top},${activeCrop.bottom}`;

    if (
      !force &&
      slot.nativeRotate !== null &&
      slot.renderedWidth === targetWidth &&
      slot.renderedDpr === dpr &&
      slot.renderedCropKey === cropKey &&
      slot.renderedRotation === this.getEffectiveRotation(pageNumber, slot.nativeRotate)
    ) {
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

      const nativeRot = page.rotate || 0;
      slot.nativeRotate = nativeRot;
      const effectiveRotation = this.getEffectiveRotation(pageNumber, nativeRot);
      if (
        !force &&
        slot.renderedWidth === targetWidth &&
        slot.renderedDpr === dpr &&
        slot.renderedCropKey === cropKey &&
        slot.renderedRotation === effectiveRotation
      ) {
        return;
      }

      const baseVp = page.getViewport({ scale: 1, rotation: effectiveRotation });
      if (baseVp.width > 0 && baseVp.height > 0) {
        slot.aspectRatio = baseVp.height / baseVp.width;
        slot.baseWidth = baseVp.width;
      }

      const crop = this.getActiveMarginCrop();
      const geom = computeCroppedPageGeometry(baseVp.width, baseVp.height, targetWidth, crop);
      const viewport = page.getViewport({ scale: geom.cssScale, rotation: effectiveRotation });

      slot.el.style.width = `${geom.slotWidth}px`;
      slot.el.style.height = `${geom.slotHeight}px`;
      slot.stageEl.style.width = `${geom.fullWidth}px`;
      slot.stageEl.style.height = `${geom.fullHeight}px`;
      slot.stageEl.style.transform =
        geom.offsetX > 0 || geom.offsetY > 0
          ? `translate3d(-${geom.offsetX}px, -${geom.offsetY}px, 0)`
          : '';

      // Synchronize pdf.js v6 CSS custom properties so TextLayer spans align pixel-for-pixel
      slot.el.style.setProperty('--scale-factor', String(viewport.scale));
      slot.el.style.setProperty('--user-unit', String(viewport.userUnit || 1));
      slot.el.style.setProperty('--scale-round-x', '1px');
      slot.el.style.setProperty('--scale-round-y', '1px');

      const canvas = slot.canvas;
      const effectiveDpr = computeSafeCanvasDpr(viewport.width, viewport.height, dpr);
      const targetPixelW = Math.max(1, Math.floor(viewport.width * effectiveDpr));
      const targetPixelH = Math.max(1, Math.floor(viewport.height * effectiveDpr));
      const hasExistingBitmap =
        slot.renderedWidth > 0 && canvas.width > 0 && canvas.height > 0;

      // Double-buffer re-renders on an offscreen canvas so zooming/resizing never flashes blank
      let drawCanvas: HTMLCanvasElement = canvas;
      if (hasExistingBitmap) {
        drawCanvas = document.createElement('canvas');
        drawCanvas.width = targetPixelW;
        drawCanvas.height = targetPixelH;
      } else {
        canvas.width = targetPixelW;
        canvas.height = targetPixelH;
      }

      const ctx = drawCanvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      const renderTask = page.render({
        canvas: drawCanvas,
        canvasContext: ctx,
        viewport,
        transform: effectiveDpr !== 1 ? [effectiveDpr, 0, 0, effectiveDpr, 0, 0] : undefined,
      });
      slot.renderTask = renderTask;

      await renderTask.promise;
      if (this.destroyed || slot.renderToken !== token) return;

      if (hasExistingBitmap && drawCanvas !== canvas) {
        canvas.width = targetPixelW;
        canvas.height = targetPixelH;
        const visibleCtx = canvas.getContext('2d', { alpha: false });
        visibleCtx?.drawImage(drawCanvas, 0, 0);
        drawCanvas.width = 0;
        drawCanvas.height = 0;
      }

      slot.el.dataset.rendered = 'true';
      slot.renderedWidth = targetWidth;
      slot.renderedDpr = dpr;
      slot.renderedCropKey = cropKey;
      slot.renderedRotation = effectiveRotation;
      slot.renderTask = null;
      this.renderedPages.add(pageNumber);
      this.renderHighlightsForSlot(slot);

      // Two-stage decoupling: Canvas is already crisp & visible; hydrate TextLayer + LinkLayer
      // asynchronously so the render scheduler immediately frees a slot for adjacent visible pages.
      const hydrateLayers = async () => {
        if (this.destroyed || !this.pdfjs || slot.renderToken !== token) return;
        if (!awaitInteractiveLayers && !this.visiblePages.has(pageNumber) && pageNumber !== this.currentPage) {
          return;
        }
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
          slot.textDivs = textLayer.textDivs;
          this.renderSearchHighlightsForSlot(slot);
        } catch (textErr) {
          if (
            textErr instanceof Error &&
            (textErr.name === 'AbortException' || textErr.message.includes('cancelled'))
          ) {
            return;
          }
        }

        void renderPdfLinkAnnotations(
          page,
          viewport,
          slot.linkLayerEl,
          {
            onInternalDest: (dest) => {
              if (!this.pdfDoc) return;
              void this.resolveDestToTarget(this.pdfDoc, dest).then((resolved) => {
                if (resolved && !this.destroyed) {
                  void this.jumpToPage(resolved.pageNumber, resolved.yRatio, true, true);
                }
              });
            },
            onExternalUrl: (url) => {
              void openSafeExternalUrl(url);
            },
            onHoverUrl: (url) => {
              if (!this.destroyed) {
                this.options.onLinkHoverUrl?.(url);
              }
            },
          },
          () => this.destroyed || slot.renderToken !== token,
        ).catch(() => {});
      };

      if (awaitInteractiveLayers) {
        await hydrateLayers();
      } else {
        setTimeout(() => {
          void hydrateLayers();
        }, 0);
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
    if (this.renderedPages.size === 0) return;
    const selection = document.getSelection();
    for (const pageNumber of Array.from(this.renderedPages)) {
      const slot = this.slots[pageNumber - 1];
      if (!slot) {
        this.renderedPages.delete(pageNumber);
        continue;
      }
      if (
        slot.renderedWidth > 0 &&
        !this.visiblePages.has(pageNumber) &&
        Math.abs(pageNumber - this.currentPage) > EVICT_DISTANCE_PAGES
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
        delete slot.el.dataset.rendered;
        slot.textLayerEl.replaceChildren();
        slot.highlightLayerEl.replaceChildren();
        slot.searchLayerEl.replaceChildren();
        slot.linkLayerEl.replaceChildren();
        slot.textDivs = [];
        slot.renderedWidth = 0;
        slot.renderedDpr = 0;
        slot.renderedCropKey = '';
        slot.renderedRotation = -1;
        this.renderedPages.delete(pageNumber);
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

    // Non-invasive hit-test for clicking persisted PDF highlights without blocking text selection
    scrollEl.addEventListener(
      'click',
      (event: MouseEvent) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
          return;
        }
        const sel = document.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

        const targetEl = event.target as HTMLElement | null;
        if (targetEl?.closest('a')) return;
        const slotEl = targetEl?.closest<HTMLElement>('.pdf-page-slot') ?? null;
        if (!slotEl) return;
        const pageNumber = Number(slotEl.dataset.pageNumber);
        const slot = this.slots[pageNumber - 1];
        if (!slot) return;

        const boxes = slot.highlightLayerEl.querySelectorAll<HTMLElement>('.pdf-highlight-rect');
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i];
          const r = box.getBoundingClientRect();
          if (
            event.clientX >= r.left &&
            event.clientX <= r.right &&
            event.clientY >= r.top &&
            event.clientY <= r.bottom
          ) {
            const id = box.dataset.annotationId;
            if (id) {
              this.options.onAnnotationClick?.(id, r);
              return;
            }
          }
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

    // Extract clean surrounding context window from the containing PDF text layer
    let context = cleaned;
    try {
      const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      const anchorNode = range?.commonAncestorContainer ?? selection.anchorNode;
      const anchorEl =
        anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement ?? null;
      const textLayerEl = anchorEl?.closest<HTMLDivElement>('.pdf-text-layer') ?? null;
      if (textLayerEl) {
        const pageText = normalizePdfText(textLayerEl.textContent ?? '');
        if (pageText) {
          context = extractContextWindow(pageText, cleaned, 280, 280);
        }
      }
    } catch {
      // Fall back to selected text
    }

    this.options.onTextSelectionChange?.({
      text: cleaned,
      context,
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

  private async resolveDestToTarget(
    pdfDoc: PDFDocumentProxy,
    dest: string | unknown[] | null | undefined,
  ): Promise<{ pageNumber: number; yRatio: number } | null> {
    if (!dest) return null;
    try {
      let explicit: unknown[] | null = null;
      if (typeof dest === 'string') {
        explicit = (await pdfDoc.getDestination(dest)) as unknown[] | null;
      } else if (Array.isArray(dest)) {
        explicit = dest;
      }
      if (!explicit || explicit.length === 0) return null;

      let pageNumber: number | null = null;
      const ref = explicit[0];
      if (typeof ref === 'number') {
        pageNumber = Math.max(1, Math.min(pdfDoc.numPages, ref + 1));
      } else if (ref && typeof ref === 'object') {
        const pageIndex = await pdfDoc.getPageIndex(
          ref as Parameters<PDFDocumentProxy['getPageIndex']>[0],
        );
        pageNumber = Math.max(1, Math.min(pdfDoc.numPages, pageIndex + 1));
      }
      if (pageNumber === null) return null;

      let yRatio = 0;
      const fitType = explicit[1] as { name?: string } | string | undefined;
      const fitName = typeof fitType === 'string' ? fitType : fitType?.name;
      let pdfTopY: number | null = null;
      if (fitName === 'XYZ' && typeof explicit[3] === 'number' && Number.isFinite(explicit[3])) {
        pdfTopY = explicit[3];
      } else if (
        (fitName === 'FitH' || fitName === 'FitBH') &&
        typeof explicit[2] === 'number' &&
        Number.isFinite(explicit[2])
      ) {
        pdfTopY = explicit[2];
      }

      if (pdfTopY !== null) {
        try {
          const targetPage = await pdfDoc.getPage(pageNumber);
          const vp = targetPage.getViewport({ scale: 1 });
          if (vp.height > 0) {
            const [, vpY] = vp.convertToViewportPoint(0, pdfTopY);
            yRatio = Math.max(0, Math.min(0.95, vpY / vp.height));
          }
        } catch {
          yRatio = 0;
        }
      }

      return { pageNumber, yRatio };
    } catch {
      return null;
    }
  }

  private async resolveDestToPageNumber(
    pdfDoc: PDFDocumentProxy,
    dest: string | unknown[] | null | undefined,
  ): Promise<number | null> {
    const resolved = await this.resolveDestToTarget(pdfDoc, dest);
    return resolved ? resolved.pageNumber : null;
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
      const total = Math.max(1, pdfDoc.numPages);
      const ticks: ChapterTick[] = resolved.map((entry) => ({
        fraction: Math.max(0, Math.min(1, (entry.pageNumber - 1) / total)),
        label: entry.label,
        href: entry.href,
        pageNumber: entry.pageNumber,
      }));
      this.options.onChapterTicksLoaded?.(ticks);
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
