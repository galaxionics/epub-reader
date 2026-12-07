import type { CSSProperties } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import { ArrowLeft, BookOpen, FolderSearch } from 'lucide-react';
import { ipc, isIpcError } from '../types/ipc';
import type { BookFormat, BookRecord } from '../types/library';
import type { WidthMode } from '../types/reader';
import { SPRING_SMOOTH, TWEEN_EXIT, TWEEN_FADE } from '../styles/motion';
import {
  ReaderEngine,
  type EpubFootnotePreview,
  type ReaderEngineOptions,
} from '../engine/ReaderEngine';
import {
  PdfReaderEngine,
  type PdfReaderEngineOptions,
  type PdfTextSelection,
} from '../engine/PdfReaderEngine';
import {
  PDF_INITIAL_CHUNK_BYTES,
  PDF_STREAMING_THRESHOLD_BYTES,
} from '../engine/pdfRangeTransport';
import type { ForwardedImageClick, ForwardedKeyEvent } from '../engine/eventBridge';
import { useReaderStore } from '../stores/useReaderStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useAiStore } from '../stores/useAiStore';
import type { AiActionMode } from '../engine/aiPrompts';
import {
  formatAnnotationsToMarkdown,
  type AnnotationRecord,
  type HighlightColor,
} from '../engine/annotations';
import { writeTextToClipboard } from '../engine/pdfTextCopy';
import { TopBar } from '../components/reader/TopBar';
import { TocDrawer } from '../components/reader/TocDrawer';
import { AppearancePopover } from '../components/reader/AppearancePopover';
import { ChapterFooterNav } from '../components/reader/ChapterFooterNav';
import { ImageLightbox } from '../components/reader/ImageLightbox';
import { PdfSelectionToolbar } from '../components/reader/PdfSelectionToolbar';
import { PdfPageJumpPopover } from '../components/reader/PdfPageJumpPopover';
import { PdfSearchBar, type SearchBarMatchItem } from '../components/reader/PdfSearchBar';
import { FootnotePopover } from '../components/reader/FootnotePopover';
import { ShortcutsModal } from '../components/reader/ShortcutsModal';
import { AiTranslatePopover } from '../components/reader/AiTranslatePopover';
import { HighlightNotePopover } from '../components/reader/HighlightNotePopover';
import { SPRING_SNAPPY } from '../styles/motion';
import styles from './ReaderPage.module.css';

interface UnifiedHistoryState {
  canGoBack: boolean;
  canGoForward: boolean;
  backLabel: string | null;
}

interface UnifiedSearchState {
  query: string;
  searching: boolean;
  indexProgress: number;
  matches: SearchBarMatchItem[];
  activeIndex: number;
}

function getFileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || 'book.epub';
}

interface ReaderPageProps {
  book: BookRecord;
  onExit: () => void;
}

export function ReaderPage({ book, onExit }: ReaderPageProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const bookFormat: BookFormat =
    book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';

  const settings = useSettingsStore((s) => s.settings);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setCustomBgColor = useSettingsStore((s) => s.setCustomBgColor);
  const setFontScale = useSettingsStore((s) => s.setFontScale);
  const stepFontScale = useSettingsStore((s) => s.stepFontScale);
  const setLineHeight = useSettingsStore((s) => s.setLineHeight);
  const setParagraphSpacingEm = useSettingsStore((s) => s.setParagraphSpacingEm);
  const setMaxWidthPx = useSettingsStore((s) => s.setMaxWidthPx);
  const setWidthModeForFormat = useSettingsStore((s) => s.setWidthModeForFormat);
  const toggleWidthModeForFormat = useSettingsStore((s) => s.toggleWidthModeForFormat);
  const setPdfTrimMargins = useSettingsStore((s) => s.setPdfTrimMargins);
  const setPdfDarkStyle = useSettingsStore((s) => s.setPdfDarkStyle);
  const resetToPublisherDefault = useSettingsStore((s) => s.resetToPublisherDefault);

  const loading = useReaderStore((s) => s.loading);
  const readerError = useReaderStore((s) => s.error);
  const toc = useReaderStore((s) => s.toc);
  const location = useReaderStore((s) => s.location);
  const nav = useReaderStore((s) => s.nav);
  const tocOpen = useReaderStore((s) => s.tocOpen);
  const appearanceOpen = useReaderStore((s) => s.appearanceOpen);
  const topBarVisible = useReaderStore((s) => s.topBarVisible);

  const [isFileMissingError, setIsFileMissingError] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<ForwardedImageClick | null>(null);
  const [bottomHover, setBottomHover] = useState(false);
  const [pdfSelection, setPdfSelection] = useState<PdfTextSelection | null>(null);
  const [pdfCopiedMode, setPdfCopiedMode] = useState<'standard' | 'unwrap' | null>(null);
  const [scrollActive, setScrollActive] = useState(false);
  const [navHistory, setNavHistory] = useState<UnifiedHistoryState>({
    canGoBack: false,
    canGoForward: false,
    backLabel: null,
  });
  const [pdfPageLabels, setPdfPageLabels] = useState<string[] | null>(null);
  const [pageJumpOpen, setPageJumpOpen] = useState(false);
  const [zoomHudScale, setZoomHudScale] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchState, setSearchState] = useState<UnifiedSearchState>({
    query: '',
    searching: false,
    indexProgress: 0,
    matches: [],
    activeIndex: -1,
  });
  const [hoverExternalUrl, setHoverExternalUrl] = useState<string | null>(null);
  const [jumpBackLabel, setJumpBackLabel] = useState<string | null>(null);
  const [footnotePreview, setFootnotePreview] = useState<EpubFootnotePreview | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [editingAnnotation, setEditingAnnotation] = useState<{
    id: string;
    rect: DOMRect | null;
  } | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const progressHairlineFillRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReaderEngine | PdfReaderEngine | null>(null);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpBackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringTopBarRef = useRef(false);
  const lightboxImageRef = useRef<ForwardedImageClick | null>(null);
  const pageJumpOpenRef = useRef(false);
  const searchOpenRef = useRef(false);
  const footnotePreviewRef = useRef<EpubFootnotePreview | null>(null);
  const shortcutsOpenRef = useRef(false);
  const editingAnnotationRef = useRef<{ id: string; rect: DOMRect | null } | null>(null);
  const annotationsRef = useRef<AnnotationRecord[]>([]);
  const bottomHoverRef = useRef(false);
  const bookCoverPathRef = useRef<string | null>(book.coverPath);
  const bookLastCfiRef = useRef<string | null>(book.lastCfi);

  // Latest-callback refs so book-opening effect never tears down on UI/settings updates
  const handleShortcutRef = useRef<(e: ForwardedKeyEvent) => void>(() => {});
  const handlePointerYRef = useRef<(clientY: number) => void>(() => {});
  const clearHideTimerRef = useRef<() => void>(() => {});
  const showPdfCopyFeedbackRef = useRef<(mode: 'standard' | 'unwrap') => void>(() => {});
  const pulseScrollHairlineRef = useRef<() => void>(() => {});
  const flashZoomHudRef = useRef<(nextScale: number) => void>(() => {});
  const flashJumpBackPillRef = useRef<(label: string) => void>(() => {});
  const handleToggleBookmarkRef = useRef<() => Promise<void>>(async () => {});
  const textSelectionRef = useRef<PdfTextSelection | null>(null);
  const triggerAiForSelectionRef = useRef<(sel: PdfTextSelection, mode: AiActionMode) => void>(
    () => {},
  );
  const lastAutoTranslatedKeyRef = useRef<string>('');

  lightboxImageRef.current = lightboxImage;
  pageJumpOpenRef.current = pageJumpOpen;
  searchOpenRef.current = searchOpen;
  footnotePreviewRef.current = footnotePreview;
  shortcutsOpenRef.current = shortcutsOpen;
  editingAnnotationRef.current = editingAnnotation;
  annotationsRef.current = annotations;
  bookCoverPathRef.current = book.coverPath;
  bookLastCfiRef.current = book.lastCfi;
  textSelectionRef.current = pdfSelection;

  const flashStatusToast = useCallback((msg: string) => {
    setStatusToast(msg);
    if (statusToastTimerRef.current) {
      clearTimeout(statusToastTimerRef.current);
    }
    statusToastTimerRef.current = setTimeout(() => {
      statusToastTimerRef.current = null;
      setStatusToast(null);
    }, 2000);
  }, []);

  const activeBookmark = useMemo(() => {
    if (bookFormat === 'pdf') {
      const currentPage = nav.sectionIndex + 1;
      return annotations.find((a) => a.kind === 'bookmark' && a.pageNumber === currentPage) ?? null;
    }
    const cfi = location?.cfi ?? '';
    if (!cfi) return null;
    return annotations.find((a) => a.kind === 'bookmark' && a.anchor === cfi) ?? null;
  }, [annotations, bookFormat, nav.sectionIndex, location?.cfi]);

  const editingAnnotationRecord = useMemo(
    () =>
      editingAnnotation
        ? annotations.find((a) => a.id === editingAnnotation.id) ?? null
        : null,
    [annotations, editingAnnotation],
  );

  // Sync persisted annotations into the active engine whenever they change
  useEffect(() => {
    engineRef.current?.setAnnotations(annotations);
  }, [annotations]);

  // Load book's saved bookmarks & highlights
  useEffect(() => {
    if (!isTauri) {
      setAnnotations([]);
      return;
    }
    let cancelled = false;
    void ipc
      .listAnnotations(book.id)
      .then((list) => {
        if (!cancelled) {
          setAnnotations(list);
          engineRef.current?.setAnnotations(list);
        }
      })
      .catch((err) => {
        console.warn('[ReaderPage] Failed to load annotations:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [book.id, isTauri]);

  const handleToggleBookmark = useCallback(async () => {
    if (!isTauri) return;
    if (activeBookmark) {
      try {
        await ipc.deleteAnnotation(activeBookmark.id);
        setAnnotations((cur) => cur.filter((a) => a.id !== activeBookmark.id));
        flashStatusToast('Bookmark removed');
      } catch (err) {
        console.warn('[ReaderPage] Failed to remove bookmark:', err);
      }
      return;
    }

    const target = engineRef.current?.getCurrentBookmarkTarget();
    if (!target) return;
    try {
      const created = await ipc.createAnnotation({
        bookId: book.id,
        kind: 'bookmark',
        anchor: target.anchor,
        pageNumber: target.pageNumber,
        chapterLabel: target.chapterLabel,
        quote: target.quote,
        color: 'amber',
      });
      setAnnotations((cur) =>
        cur.some((a) => a.id === created.id) ? cur : [created, ...cur],
      );
      flashStatusToast('Bookmarked');
    } catch (err) {
      console.warn('[ReaderPage] Failed to add bookmark:', err);
    }
  }, [activeBookmark, book.id, flashStatusToast, isTauri]);
  handleToggleBookmarkRef.current = handleToggleBookmark;

  const handleCreateHighlight = useCallback(
    async (color: HighlightColor, openNoteAfter: boolean) => {
      if (!isTauri) return;
      const draft = engineRef.current?.getSelectionHighlightInput();
      if (!draft) return;
      const selRect = pdfSelection?.rect ?? null;
      try {
        const created = await ipc.createAnnotation({
          bookId: book.id,
          kind: 'highlight',
          anchor: draft.anchor,
          pageNumber: draft.pageNumber,
          chapterLabel: draft.chapterLabel,
          quote: draft.quote,
          color,
          rectsJson: draft.rectsJson ?? null,
        });
        setAnnotations((cur) => [created, ...cur]);
        engineRef.current?.clearSelection();
        setPdfSelection(null);
        if (openNoteAfter) {
          setEditingAnnotation({ id: created.id, rect: selRect });
        }
      } catch (err) {
        console.warn('[ReaderPage] Failed to create highlight:', err);
      }
    },
    [book.id, isTauri, pdfSelection],
  );

  const handleUpdateAnnotation = useCallback(
    async (id: string, patch: { note?: string; color?: HighlightColor }) => {
      if (!isTauri) return;
      try {
        const updated = await ipc.updateAnnotation(id, patch);
        setAnnotations((cur) => cur.map((a) => (a.id === updated.id ? updated : a)));
      } catch (err) {
        console.warn('[ReaderPage] Failed to update annotation:', err);
      }
    },
    [isTauri],
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      if (!isTauri) return;
      try {
        await ipc.deleteAnnotation(id);
        setAnnotations((cur) => cur.filter((a) => a.id !== id));
      } catch (err) {
        console.warn('[ReaderPage] Failed to delete annotation:', err);
      }
    },
    [isTauri],
  );

  const handleCopyAnnotationsMd = useCallback(async () => {
    const md = formatAnnotationsToMarkdown(book, annotations);
    const ok = await writeTextToClipboard(md);
    if (ok) flashStatusToast('Notes copied as Markdown');
    return ok;
  }, [annotations, book, flashStatusToast]);

  const handleExportAnnotationsMd = useCallback(async () => {
    const safeTitle = (book.title || 'book-notes')
      .replace(/[<>:"/\\|?*]+/g, ' ')
      .trim()
      .slice(0, 64);
    const targetPath = await saveDialog({
      title: 'Export Bookmarks & Notes',
      defaultPath: `${safeTitle || 'notes'}-notes.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!targetPath) return;
    const md = formatAnnotationsToMarkdown(book, annotations);
    await ipc.exportMarkdownFile(targetPath, md);
    flashStatusToast('Notes exported to Markdown');
  }, [annotations, book, flashStatusToast]);

  const triggerAiForSelection = useCallback(
    (sel: PdfTextSelection, mode: AiActionMode) => {
      const loc = useReaderStore.getState().location;
      void useAiStore.getState().startSelectionAction(
        {
          bookId: book.id,
          bookTitle: book.title,
          chapterTitle: loc?.tocLabel ?? null,
          selectedText: sel.text,
          context: sel.context || sel.text,
        },
        mode,
      );
    },
    [book.id, book.title],
  );
  triggerAiForSelectionRef.current = triggerAiForSelection;

  const flashJumpBackPill = useCallback((label: string) => {
    setJumpBackLabel(label);
    if (jumpBackTimerRef.current) {
      clearTimeout(jumpBackTimerRef.current);
    }
    jumpBackTimerRef.current = setTimeout(() => {
      jumpBackTimerRef.current = null;
      setJumpBackLabel(null);
    }, 4500);
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    if (searchDebounceTimerRef.current) {
      clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
    engineRef.current?.clearSearch();
  }, []);

  const handleSearchQueryChange = useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery);
    if (searchDebounceTimerRef.current) {
      clearTimeout(searchDebounceTimerRef.current);
    }
    searchDebounceTimerRef.current = setTimeout(() => {
      searchDebounceTimerRef.current = null;
      void engineRef.current?.search(nextQuery);
    }, 180);
  }, []);

  const flashZoomHud = useCallback((nextScale: number) => {
    setZoomHudScale(nextScale);
    if (zoomHudTimerRef.current) {
      clearTimeout(zoomHudTimerRef.current);
    }
    zoomHudTimerRef.current = setTimeout(() => {
      zoomHudTimerRef.current = null;
      setZoomHudScale(null);
    }, 900);
  }, []);

  const pulseScrollHairline = useCallback(() => {
    setScrollActive(true);
    if (scrollPulseTimerRef.current) {
      clearTimeout(scrollPulseTimerRef.current);
    }
    scrollPulseTimerRef.current = setTimeout(() => {
      scrollPulseTimerRef.current = null;
      setScrollActive(false);
    }, 1500);
  }, []);

  const showPdfCopyFeedback = useCallback((mode: 'standard' | 'unwrap') => {
    if (copyFeedbackTimerRef.current) {
      clearTimeout(copyFeedbackTimerRef.current);
    }
    setPdfCopiedMode(mode);
    copyFeedbackTimerRef.current = setTimeout(() => {
      copyFeedbackTimerRef.current = null;
      setPdfCopiedMode(null);
    }, 1300);
  }, []);

  const handlePdfCopy = useCallback((mode: 'standard' | 'unwrap') => {
    const engine = engineRef.current;
    if (engine instanceof PdfReaderEngine) {
      void engine.copySelection(mode);
    } else if (engine instanceof ReaderEngine) {
      void engine.copySelection().then((ok) => {
        if (ok) showPdfCopyFeedbackRef.current('standard');
      });
    }
  }, []);

  const handleRenderPdfThumbnail = useCallback(
    async (
      pageNumber: number,
      canvas: HTMLCanvasElement,
      targetWidthPx: number,
      signal: AbortSignal,
    ) => {
      const engine = engineRef.current;
      if (engine instanceof PdfReaderEngine) {
        return engine.renderThumbnailToCanvas(pageNumber, canvas, targetWidthPx, signal);
      }
      return false;
    },
    [],
  );

  const clearHideTimer = useCallback(() => {
    if (hideBarTimerRef.current) {
      clearTimeout(hideBarTimerRef.current);
      hideBarTimerRef.current = null;
    }
  }, []);

  const scheduleHideTopBar = useCallback(() => {
    clearHideTimer();
    hideBarTimerRef.current = setTimeout(() => {
      hideBarTimerRef.current = null;
      const state = useReaderStore.getState();
      if (!hoveringTopBarRef.current && !state.tocOpen && !state.appearanceOpen) {
        state.setTopBarVisible(false);
      }
    }, 650);
  }, [clearHideTimer]);

  const handleExit = useCallback(async () => {
    clearHideTimer();
    await useSettingsStore.getState().flushPendingSettings();
    if (engineRef.current) {
      await engineRef.current.closeBook();
    }
    onExit();
  }, [clearHideTimer, onExit]);

  const handlePointerY = useCallback(
    (clientY: number) => {
      const store = useReaderStore.getState();
      if (clientY <= 52) {
        clearHideTimer();
        if (!store.topBarVisible) {
          store.setTopBarVisible(true);
        }
      } else if (
        store.topBarVisible &&
        !hoveringTopBarRef.current &&
        !store.tocOpen &&
        !store.appearanceOpen &&
        !hideBarTimerRef.current
      ) {
        scheduleHideTopBar();
      }

      const isNearBottom =
        typeof window !== 'undefined' && clientY >= window.innerHeight - 54;
      if (isNearBottom !== bottomHoverRef.current) {
        bottomHoverRef.current = isNearBottom;
        setBottomHover(isNearBottom);
      }
    },
    [clearHideTimer, scheduleHideTopBar],
  );

  // Unified PRD §4 keyboard shortcut handler (host window + chapter iframe bridge)
  const handleShortcut = useCallback(
    (e: ForwardedKeyEvent) => {
      const store = useReaderStore.getState();
      const engine = engineRef.current;

      if (e.key === 'Escape') {
        e.preventDefault();
        const aiState = useAiStore.getState();
        if (aiState.settingsOpen) {
          aiState.setSettingsOpen(false);
        } else if (shortcutsOpenRef.current) {
          setShortcutsOpen(false);
        } else if (aiState.panelOpen) {
          aiState.closePanel();
        } else if (editingAnnotationRef.current) {
          setEditingAnnotation(null);
        } else if (footnotePreviewRef.current) {
          setFootnotePreview(null);
        } else if (searchOpenRef.current) {
          handleCloseSearch();
        } else if (pageJumpOpenRef.current) {
          setPageJumpOpen(false);
        } else if (lightboxImageRef.current) {
          setLightboxImage(null);
        } else if (store.appearanceOpen) {
          store.setAppearanceOpen(false);
        } else if (store.tocOpen) {
          store.setTocOpen(false);
        } else if (engine?.clearSelection()) {
          setPdfSelection(null);
        } else {
          void handleExit();
        }
        return;
      }

      if (lightboxImageRef.current) return;

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '/' || e.key === '?') {
          e.preventDefault();
          setShortcutsOpen((prev) => !prev);
          return;
        }
        if (
          e.shiftKey &&
          (e.key === 'c' || e.key === 'C') &&
          engine instanceof PdfReaderEngine &&
          engine.hasActiveSelection()
        ) {
          e.preventDefault();
          void engine.copySelection('unwrap');
          return;
        }
        if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          setPageJumpOpen(false);
          setShortcutsOpen(false);
          setSearchOpen(true);
          return;
        }
        if (e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          void handleToggleBookmarkRef.current();
          return;
        }
        if ((e.key === 'g' || e.key === 'G') && bookFormat === 'pdf') {
          e.preventDefault();
          setSearchOpen(false);
          setShortcutsOpen(false);
          setPageJumpOpen((prev) => !prev);
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .stepFontScale(10)
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .stepFontScale(-10)
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .resetFontScale()
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        return;
      }

      if (e.altKey) {
        if ((e.key === 't' || e.key === 'T') && textSelectionRef.current) {
          e.preventDefault();
          triggerAiForSelectionRef.current(textSelectionRef.current, 'translate');
          return;
        }
        if ((e.key === 'a' || e.key === 'A') && textSelectionRef.current) {
          e.preventDefault();
          triggerAiForSelectionRef.current(textSelectionRef.current, 'explain');
          return;
        }
        if (engine) {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setJumpBackLabel(null);
            void engine.goBack();
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            void engine.goForward();
            return;
          }
        }
        return;
      }

      if (e.key === '?' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (shortcutsOpenRef.current) return;

      if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        store.toggleToc();
        return;
      }

      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        store.toggleAppearance();
        return;
      }

      if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        void useSettingsStore.getState().toggleWidthModeForFormat(bookFormat);
        return;
      }

      if (!engine) return;

      // Do not hijack scroll/navigation keys while TOC drawer, Appearance, Footnote, or Page Jump is open
      if (
        store.tocOpen ||
        store.appearanceOpen ||
        pageJumpOpenRef.current ||
        footnotePreviewRef.current
      ) {
        return;
      }

      if (e.key === 'ArrowDown' && !e.shiftKey) {
        e.preventDefault();
        void engine.scrollLineDown(undefined, !e.repeat);
        return;
      }

      if (e.key === 'ArrowUp' && !e.shiftKey) {
        e.preventDefault();
        void engine.scrollLineUp(undefined, !e.repeat);
        return;
      }

      if (e.key === ']' || (e.key === 'ArrowRight' && !e.hasTextSelection && !e.shiftKey)) {
        e.preventDefault();
        void engine.nextSection();
        return;
      }

      if (e.key === '[' || (e.key === 'ArrowLeft' && !e.hasTextSelection && !e.shiftKey)) {
        e.preventDefault();
        void engine.prevSection();
        return;
      }

      if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        void engine.scrollPageDown();
        return;
      }

      if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        void engine.scrollPageUp();
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        void engine.scrollToSectionTop();
        return;
      }

      if (e.key === 'End') {
        e.preventDefault();
        void engine.scrollToSectionBottom();
      }
    },
    [bookFormat, handleExit, flashZoomHud, handleCloseSearch],
  );

  handleShortcutRef.current = handleShortcut;
  handlePointerYRef.current = handlePointerY;
  clearHideTimerRef.current = clearHideTimer;
  showPdfCopyFeedbackRef.current = showPdfCopyFeedback;
  pulseScrollHairlineRef.current = pulseScrollHairline;
  flashZoomHudRef.current = flashZoomHud;
  flashJumpBackPillRef.current = flashJumpBackPill;

  // Live in-place application of theme/font-scale/width without reloading the book
  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  // Host window keyboard + top-edge pointer listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        if (e.key !== 'Escape') return;
      }
      const sel = window.getSelection();
      handleShortcut({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        repeat: e.repeat,
        hasTextSelection: Boolean(sel && !sel.isCollapsed && sel.toString().length > 0),
        preventDefault: () => e.preventDefault(),
      });
    };

    const onMouseMove = (e: MouseEvent) => handlePointerY(e.clientY);

    // Windows mouse Back/Forward side buttons (buttons 3 & 4) navigate EPUB & PDF jump history
    const onMouseUp = (e: MouseEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (e.button === 3) {
        e.preventDefault();
        setJumpBackLabel(null);
        void engine.goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        void engine.goForward();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      clearHideTimer();
    };
  }, [clearHideTimer, handlePointerY, handleShortcut]);

  // Mount ReaderEngine and open the active book via zero-copy binary IPC
  useEffect(() => {
    if (!viewportRef.current) return;

    let cancelled = false;
    setIsFileMissingError(false);

    const engineOptions: ReaderEngineOptions = {
      initialSettings: useSettingsStore.getState().settings,
      onTocLoaded: (items) => {
        if (!cancelled) {
          useReaderStore.getState().setBookReady(items, useReaderStore.getState().nav.totalSections);
        }
      },
      onRelocate: (loc, sectionNav) => {
        if (!cancelled) {
          // Update 2px GPU progress hairline directly via DOM ref (60fps, zero React re-renders)
          if (progressHairlineFillRef.current) {
            const clamped = Math.max(0, Math.min(1, loc.fraction));
            progressHairlineFillRef.current.style.transform = `scaleX(${clamped.toFixed(4)})`;
          }
          useReaderStore.getState().setLocation(loc, sectionNav);
        }
      },
      onScrollStateChange: ({ scrolledDown, nearSectionEnd }) => {
        if (cancelled) return;
        pulseScrollHairlineRef.current();
        const store = useReaderStore.getState();
        store.setNearSectionEnd(nearSectionEnd);
        if (scrolledDown && !store.tocOpen && !store.appearanceOpen && !hoveringTopBarRef.current) {
          clearHideTimerRef.current();
          if (store.topBarVisible) {
            store.setTopBarVisible(false);
          }
        }
      },
      onKeyDown: (ev) => handleShortcutRef.current(ev),
      onMouseMove: (pos) => handlePointerYRef.current(pos.clientY),
      onImageClick: (img) => {
        if (!cancelled) {
          setLightboxImage(img);
        }
      },
      onTextSelectionChange: (sel) => {
        if (cancelled) return;
        setPdfSelection(sel);
        if (!sel) {
          lastAutoTranslatedKeyRef.current = '';
          return;
        }
        if (sel.text.length <= 1200 && useAiStore.getState().config.autoTranslate) {
          const autoKey = `${sel.text}::${sel.context.slice(0, 80)}`;
          if (lastAutoTranslatedKeyRef.current !== autoKey) {
            lastAutoTranslatedKeyRef.current = autoKey;
            triggerAiForSelectionRef.current(sel, 'translate');
          }
        }
      },
      onSaveProgress: async (bookId, cfi, progress) => {
        if (isTauri) {
          await ipc.saveReadingProgress(bookId, cfi, progress);
        }
      },
      onHistoryChange: (state) => {
        if (!cancelled) {
          setNavHistory({
            canGoBack: state.canGoBack,
            canGoForward: state.canGoForward,
            backLabel: state.backLabel,
          });
        }
      },
      onInternalJump: (fromLabel) => {
        if (!cancelled) {
          flashJumpBackPillRef.current(fromLabel);
        }
      },
      onFootnotePreview: (footnote) => {
        if (!cancelled) {
          setFootnotePreview(footnote);
        }
      },
      onSearchStateChange: (state) => {
        if (!cancelled) {
          setSearchState({
            query: state.query,
            searching: state.searching,
            indexProgress: state.indexProgress,
            matches: state.matches,
            activeIndex: state.activeIndex,
          });
        }
      },
      onAnnotationClick: (id, rect) => {
        if (!cancelled) {
          setEditingAnnotation({ id, rect });
        }
      },
    };

    const isPdf =
      book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf');
    const pdfOptions: PdfReaderEngineOptions = {
      ...engineOptions,
      onTextSelectionChange: (sel) => {
        if (cancelled) return;
        setPdfSelection(sel);
        if (!sel) {
          lastAutoTranslatedKeyRef.current = '';
          return;
        }
        if (sel.text.length <= 1200 && useAiStore.getState().config.autoTranslate) {
          const autoKey = `${sel.text}::${sel.context.slice(0, 80)}`;
          if (lastAutoTranslatedKeyRef.current !== autoKey) {
            lastAutoTranslatedKeyRef.current = autoKey;
            triggerAiForSelectionRef.current(sel, 'translate');
          }
        }
      },
      onTextCopied: (mode) => {
        if (!cancelled) {
          showPdfCopyFeedbackRef.current(mode);
        }
      },
      onHistoryChange: (state) => {
        if (!cancelled) {
          setNavHistory({
            canGoBack: state.canGoBack,
            canGoForward: state.canGoForward,
            backLabel: state.backPage ? `Page ${state.backPage}` : null,
          });
        }
      },
      onPageLabelsLoaded: (labels) => {
        if (!cancelled) {
          setPdfPageLabels(labels);
        }
      },
      onRequestZoomDelta: (delta) => {
        if (!cancelled) {
          void useSettingsStore
            .getState()
            .stepFontScale(delta)
            .then((next) => {
              if (!cancelled) flashZoomHudRef.current(next.fontScale);
            });
        }
      },
      onLinkHoverUrl: (url) => {
        if (!cancelled) {
          setHoverExternalUrl(url);
        }
      },
      onInternalJump: (fromPage, toPage) => {
        if (!cancelled && fromPage !== toPage) {
          flashJumpBackPillRef.current(`Page ${fromPage}`);
        }
      },
      onSearchStateChange: (state) => {
        if (!cancelled) {
          setSearchState({
            query: state.query,
            searching: state.searching,
            indexProgress: state.indexProgress,
            matches: state.matches,
            activeIndex: state.activeIndex,
          });
        }
      },
    };
    const engine: ReaderEngine | PdfReaderEngine = isPdf
      ? new PdfReaderEngine(viewportRef.current, pdfOptions)
      : new ReaderEngine(viewportRef.current, engineOptions);
    engineRef.current = engine;

    void (async () => {
      try {
        if (isPdf) {
          const bookSettings = await useSettingsStore.getState().loadBookPdfSettings(book.id);
          if (cancelled) return;
          engine.applySettings(bookSettings);
        } else {
          useSettingsStore.getState().restoreGlobalSettings();
        }

        let result;
        if (isPdf && engine instanceof PdfReaderEngine && isTauri) {
          const fileSize = await ipc.getBookFileSize(book.id);
          if (cancelled) return;
          if (fileSize > PDF_STREAMING_THRESHOLD_BYTES) {
            const initialLen = Math.min(PDF_INITIAL_CHUNK_BYTES, fileSize);
            const initialBuf = await ipc.readBookRange(book.id, 0, initialLen);
            if (cancelled) return;
            result = await engine.openBookFromRange(
              {
                fileSize,
                readRange: async (offset, length) => {
                  const buf = await ipc.readBookRange(book.id, offset, length);
                  return new Uint8Array(buf);
                },
              },
              getFileName(book.filePath),
              bookLastCfiRef.current,
              book.id,
              new Uint8Array(initialBuf),
            );
          } else {
            const bytes = await ipc.readBookBytes(book.id);
            if (cancelled) return;
            result = await engine.openBook(
              bytes,
              getFileName(book.filePath),
              bookLastCfiRef.current,
              book.id,
            );
          }
        } else {
          const bytes = await ipc.readBookBytes(book.id);
          if (cancelled) return;
          result = await engine.openBook(
            bytes,
            getFileName(book.filePath),
            bookLastCfiRef.current,
            book.id,
          );
        }

        if (!cancelled) {
          useReaderStore.getState().setBookReady(result.toc, result.totalSections);
          if (annotationsRef.current.length > 0) {
            engine.setAnnotations(annotationsRef.current);
          }
          // Cache real PDF first-page cover thumbnail in background if missing
          if (
            isPdf &&
            engine instanceof PdfReaderEngine &&
            isTauri &&
            !bookCoverPathRef.current
          ) {
            void engine
              .exportFirstPageCover(360)
              .then(async (thumbBytes) => {
                if (cancelled || !thumbBytes || thumbBytes.byteLength === 0) return;
                const savedPath = await ipc.saveBookCover(book.id, thumbBytes, 'jpg');
                if (!cancelled && savedPath) {
                  bookCoverPathRef.current = savedPath;
                  useLibraryStore.getState().setBookCoverPath(book.id, savedPath);
                }
              })
              .catch((err) => {
                console.warn('[ReaderPage] Failed to cache PDF cover thumbnail:', err);
              });
          }
        }
      } catch (err) {
        if (!cancelled) {
          if (isIpcError(err) && err.code === 'FILE_NOT_FOUND') {
            setIsFileMissingError(true);
            useReaderStore
              .getState()
              .setBookError('Original book file could not be found at its indexed location.');
          } else {
            const msg = isIpcError(err)
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : String(err);
            useReaderStore.getState().setBookError(msg);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      engineRef.current = null;
      setPdfSelection(null);
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
      if (scrollPulseTimerRef.current) {
        clearTimeout(scrollPulseTimerRef.current);
        scrollPulseTimerRef.current = null;
      }
      if (zoomHudTimerRef.current) {
        clearTimeout(zoomHudTimerRef.current);
        zoomHudTimerRef.current = null;
      }
      if (jumpBackTimerRef.current) {
        clearTimeout(jumpBackTimerRef.current);
        jumpBackTimerRef.current = null;
      }
      if (searchDebounceTimerRef.current) {
        clearTimeout(searchDebounceTimerRef.current);
        searchDebounceTimerRef.current = null;
      }
      if (statusToastTimerRef.current) {
        clearTimeout(statusToastTimerRef.current);
        statusToastTimerRef.current = null;
      }
      setPdfCopiedMode(null);
      setStatusToast(null);
      setEditingAnnotation(null);
      setScrollActive(false);
      setZoomHudScale(null);
      setPageJumpOpen(false);
      setSearchOpen(false);
      setSearchQuery('');
      setHoverExternalUrl(null);
      setJumpBackLabel(null);
      setFootnotePreview(null);
      setShortcutsOpen(false);
      setPdfPageLabels(null);
      setNavHistory({ canGoBack: false, canGoForward: false, backLabel: null });
      lastAutoTranslatedKeyRef.current = '';
      useAiStore.getState().closePanel();
      void useSettingsStore.getState().flushPendingSettings();
      useSettingsStore.getState().restoreGlobalSettings();
      void engine.destroy();
    };
  }, [book.id, book.format, book.filePath, isTauri]);

  const handleRelocateFromError = async () => {
    const selected = await openDialog({
      multiple: false,
      title: `Relocate "${book.title}"`,
      filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
    });
    if (typeof selected === 'string' && selected.trim()) {
      const updated = await useLibraryStore.getState().relocateBook(book.id, selected);
      if (updated) {
        useReaderStore.getState().startOpeningBook(updated);
      }
    }
  };

  const showTopBar =
    !lightboxImage && (topBarVisible || tocOpen || appearanceOpen || Boolean(readerError));
  const showFooterNav =
    !loading &&
    !readerError &&
    !tocOpen &&
    !appearanceOpen &&
    !lightboxImage &&
    (nav.nearSectionEnd || topBarVisible || bottomHover);
  const showProgressBadge =
    !loading &&
    !readerError &&
    !tocOpen &&
    !appearanceOpen &&
    !lightboxImage &&
    !showFooterNav;
  const progressFraction = Math.max(0, Math.min(1, location?.fraction ?? book.progress ?? 0));
  const progressPercent = Math.round(progressFraction * 100);
  const showProgressHairline =
    !loading && !readerError && !showTopBar && !lightboxImage && progressFraction > 0.002;
  const activeWidthMode: WidthMode =
    bookFormat === 'pdf' ? settings.pdfWidthMode : settings.epubWidthMode;
  const topFadeStyle = {
    '--viewport-fade-bg':
      bookFormat === 'pdf' && settings.theme === 'default' ? '#F2F3F5' : 'var(--reader-bg)',
  } as CSSProperties;
  const progressBadgeText = location?.tocLabel
    ? `${location.tocLabel} · ${progressPercent}%`
    : nav.totalSections > 1
      ? `${bookFormat === 'pdf' ? 'Page' : 'Chapter'} ${nav.sectionIndex + 1} / ${nav.totalSections} · ${progressPercent}%`
      : `${progressPercent}%`;

  return (
    <div className={styles.root}>
      <div ref={viewportRef} className={styles.viewport} />
      <div className={styles.topFadeMask} style={topFadeStyle} aria-hidden="true" />
      <div
        className={`${styles.progressHairlineTrack} ${
          showProgressHairline
            ? scrollActive
              ? styles.progressHairlineActive
              : styles.progressHairlineIdle
            : ''
        }`}
        aria-hidden="true"
      >
        <div
          ref={progressHairlineFillRef}
          className={styles.progressHairlineFill}
          style={{ transform: `scaleX(${progressFraction.toFixed(4)})` }}
        />
      </div>

      <TopBar
        visible={showTopBar}
        bookTitle={book.title}
        chapterTitle={location?.tocLabel ?? null}
        progressPercent={progressPercent}
        pageBadgeText={
          bookFormat === 'pdf' && nav.totalSections > 0
            ? `${nav.sectionIndex + 1} / ${nav.totalSections}`
            : null
        }
        tocOpen={tocOpen}
        appearanceOpen={appearanceOpen}
        searchOpen={searchOpen}
        shortcutsOpen={shortcutsOpen}
        isBookmarked={Boolean(activeBookmark)}
        annotationsCount={annotations.length}
        widthMode={activeWidthMode}
        canGoBack={navHistory.canGoBack}
        canGoForward={navHistory.canGoForward}
        onBack={() => void handleExit()}
        onHistoryBack={() => {
          setJumpBackLabel(null);
          void engineRef.current?.goBack();
        }}
        onHistoryForward={() => {
          void engineRef.current?.goForward();
        }}
        onToggleToc={() => useReaderStore.getState().toggleToc()}
        onToggleBookmark={() => void handleToggleBookmark()}
        onToggleSearch={() => {
          if (searchOpen) {
            handleCloseSearch();
          } else {
            setPageJumpOpen(false);
            setShortcutsOpen(false);
            setSearchOpen(true);
          }
        }}
        onToggleShortcuts={() => setShortcutsOpen((prev) => !prev)}
        onOpenAiSettings={() => useAiStore.getState().setSettingsOpen(true)}
        onOpenPageJump={
          bookFormat === 'pdf' && nav.totalSections > 1
            ? () => {
                setSearchOpen(false);
                setShortcutsOpen(false);
                setPageJumpOpen((prev) => !prev);
              }
            : undefined
        }
        onToggleAppearance={() => useReaderStore.getState().toggleAppearance()}
        onToggleWidthMode={() => void toggleWidthModeForFormat(bookFormat)}
        onMouseEnter={() => {
          hoveringTopBarRef.current = true;
          clearHideTimer();
        }}
        onMouseLeave={() => {
          hoveringTopBarRef.current = false;
          scheduleHideTopBar();
        }}
      />

      <TocDrawer
        open={tocOpen}
        bookFormat={bookFormat}
        items={toc}
        activeHref={location?.tocHref ?? null}
        totalPages={bookFormat === 'pdf' ? nav.totalSections : 0}
        currentPage={nav.sectionIndex + 1}
        pageLabels={pdfPageLabels}
        annotations={annotations}
        onRenderThumbnail={bookFormat === 'pdf' ? handleRenderPdfThumbnail : undefined}
        onSelect={(href) => {
          void engineRef.current?.goTo(href, { recordHistory: true });
          useReaderStore.getState().setTocOpen(false);
        }}
        onSelectPage={(pageNum) => {
          if (engineRef.current instanceof PdfReaderEngine) {
            void engineRef.current.jumpToPage(pageNum, 0, true);
          }
          useReaderStore.getState().setTocOpen(false);
        }}
        onSelectAnnotation={(ann) => {
          void engineRef.current?.goTo(ann.anchor, { recordHistory: true, triggerBackPill: true });
          useReaderStore.getState().setTocOpen(false);
        }}
        onEditAnnotation={(ann, rect) => {
          useReaderStore.getState().setTocOpen(false);
          setEditingAnnotation({ id: ann.id, rect });
        }}
        onDeleteAnnotation={(id) => void handleDeleteAnnotation(id)}
        onCopyAnnotationsMd={handleCopyAnnotationsMd}
        onExportAnnotationsMd={handleExportAnnotationsMd}
        onClose={() => useReaderStore.getState().setTocOpen(false)}
      />

      {appearanceOpen && (
        <div
          className={styles.popoverBackdrop}
          onClick={() => useReaderStore.getState().setAppearanceOpen(false)}
          aria-hidden="true"
        />
      )}

      <AppearancePopover
        open={appearanceOpen}
        bookFormat={bookFormat}
        settings={settings}
        onSelectTheme={(theme) => void setTheme(theme)}
        onSelectCustomBg={(hex) => void setCustomBgColor(hex)}
        onSetFontScale={(scale) => void setFontScale(scale)}
        onStepFontScale={(delta) => void stepFontScale(delta)}
        onSetLineHeight={(lh) => void setLineHeight(lh)}
        onSetParagraphSpacing={(gap) => void setParagraphSpacingEm(gap)}
        onSetMaxWidth={(px) => void setMaxWidthPx(px)}
        onSetWidthMode={(mode) => void setWidthModeForFormat(bookFormat, mode)}
        onSetPdfTrimMargins={(enabled) => void setPdfTrimMargins(enabled)}
        onSetPdfDarkStyle={(style) => void setPdfDarkStyle(style)}
        onReset={() => void resetToPublisherDefault()}
      />

      <ChapterFooterNav
        visible={showFooterNav}
        sectionIndex={nav.sectionIndex}
        totalSections={nav.totalSections}
        hasPrev={nav.hasPrevSection}
        hasNext={nav.hasNextSection}
        onPrev={() => void engineRef.current?.prevSection()}
        onNext={() => void engineRef.current?.nextSection()}
        onCounterClick={
          bookFormat === 'pdf' && nav.totalSections > 1
            ? () => setPageJumpOpen(true)
            : undefined
        }
      />

      {bookFormat === 'pdf' && (
        <PdfPageJumpPopover
          open={pageJumpOpen}
          currentPage={nav.sectionIndex + 1}
          totalPages={nav.totalSections}
          pageLabels={pdfPageLabels}
          onJump={(pageNum) => {
            if (engineRef.current instanceof PdfReaderEngine) {
              void engineRef.current.jumpToPage(pageNum, 0, true);
            }
          }}
          onClose={() => setPageJumpOpen(false)}
        />
      )}

      <PdfSearchBar
        open={searchOpen}
        query={searchQuery}
        searching={searchState.searching}
        indexProgress={searchState.indexProgress}
        matches={searchState.matches}
        activeIndex={searchState.activeIndex}
        placeholder={bookFormat === 'pdf' ? 'Find in PDF...' : 'Find in book...'}
        onQueryChange={handleSearchQueryChange}
        onNext={() => void engineRef.current?.nextSearchMatch()}
        onPrev={() => void engineRef.current?.prevSearchMatch()}
        onSelectMatch={(idx) => {
          if (engineRef.current instanceof PdfReaderEngine) {
            void engineRef.current.goToSearchMatch(idx, true);
          } else {
            void engineRef.current?.goToSearchMatch(idx);
          }
        }}
        onClose={handleCloseSearch}
      />

      <FootnotePopover
        footnote={footnotePreview}
        onJumpToNote={(href) => {
          setFootnotePreview(null);
          void engineRef.current?.goTo(href, { recordHistory: true, triggerBackPill: true });
        }}
        onClose={() => setFootnotePreview(null)}
      />

      <ShortcutsModal
        open={shortcutsOpen}
        bookFormat={bookFormat}
        onClose={() => setShortcutsOpen(false)}
      />

      <AnimatePresence>
        {zoomHudScale !== null && (
          <m.div
            key="pdf-zoom-hud"
            className={styles.zoomHud}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, x: '-50%', y: 8, scale: 0.92 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, x: '-50%', y: 4, scale: 0.94, transition: TWEEN_EXIT }}
          >
            {zoomHudScale}%
          </m.div>
        )}

        {zoomHudScale === null && statusToast && (
          <m.div
            key="reader-status-toast"
            className={styles.zoomHud}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, x: '-50%', y: 8, scale: 0.92 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, x: '-50%', y: 4, scale: 0.94, transition: TWEEN_EXIT }}
          >
            {statusToast}
          </m.div>
        )}

        {zoomHudScale === null &&
          footnotePreview === null &&
          jumpBackLabel !== null &&
          navHistory.canGoBack && (
            <m.button
              key="reader-jump-back-pill"
              type="button"
              className={styles.jumpBackPill}
              initial={{ opacity: 0, x: '-50%', y: 10, scale: 0.94 }}
              animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
              exit={{ opacity: 0, x: '-50%', y: 6, scale: 0.95, transition: TWEEN_EXIT }}
              onClick={() => {
                setJumpBackLabel(null);
                void engineRef.current?.goBack();
              }}
            >
              <ArrowLeft size={13} />
              <span>Back to {jumpBackLabel}</span>
              <span className={styles.jumpBackHint}>Alt+←</span>
            </m.button>
          )}

        {hoverExternalUrl && (
          <m.div
            key="pdf-url-preview"
            className={styles.urlPreviewPill}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0, transition: TWEEN_FADE }}
            exit={{ opacity: 0, y: 2, transition: TWEEN_EXIT }}
          >
            {hoverExternalUrl}
          </m.div>
        )}
      </AnimatePresence>

      <div
        className={`${styles.progressMicroBadge} ${
          showProgressBadge ? styles.progressMicroBadgeVisible : ''
        }`}
        aria-hidden={!showProgressBadge}
      >
        {progressBadgeText}
      </div>

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />

      {!loading && !readerError && !tocOpen && !appearanceOpen && !lightboxImage && (
        <PdfSelectionToolbar
          selection={pdfSelection}
          copiedMode={pdfCopiedMode}
          showJoinLines={bookFormat === 'pdf'}
          onCopy={handlePdfCopy}
          onHighlight={(color) => void handleCreateHighlight(color, false)}
          onHighlightNote={() => void handleCreateHighlight('amber', true)}
          onTranslate={() => {
            if (pdfSelection) {
              triggerAiForSelection(pdfSelection, 'translate');
            }
          }}
          onAskAi={() => {
            if (pdfSelection) {
              triggerAiForSelection(pdfSelection, 'explain');
            }
          }}
        />
      )}

      <HighlightNotePopover
        annotation={editingAnnotationRecord}
        anchorRect={editingAnnotation?.rect ?? null}
        onUpdate={handleUpdateAnnotation}
        onDelete={handleDeleteAnnotation}
        onClose={() => setEditingAnnotation(null)}
      />

      <AiTranslatePopover />

      <AnimatePresence>
        {loading && (
          <m.div
            key="reader-loading"
            className={styles.centerOverlay}
            role="status"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
          >
            <div className={styles.loadingCard}>
              <div className={styles.loadingBookEmblem} aria-hidden="true">
                <BookOpen size={20} strokeWidth={1.6} />
              </div>
              <p className={styles.loadingTitle}>{book.title}</p>
              <p className={styles.loadingSub}>Preparing pages...</p>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {readerError && (
          <m.div
            key="reader-error"
            className={styles.centerOverlay}
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
          >
            <m.div
              className={styles.errorCard}
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, scale: 0.96, transition: TWEEN_EXIT }}
            >
              <h2 className={styles.errorTitle}>
                {isFileMissingError ? 'File Moved or Missing' : 'Unable to Open Book'}
              </h2>
              <p className={styles.errorMessage}>{readerError}</p>
              <div className={styles.errorActions}>
                {isFileMissingError && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    onClick={() => void handleRelocateFromError()}
                  >
                    <FolderSearch size={15} /> Relocate File
                  </button>
                )}
                <button type="button" className={styles.btn} onClick={() => void handleExit()}>
                  <ArrowLeft size={15} /> Back to Library
                </button>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
