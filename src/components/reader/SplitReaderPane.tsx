import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowLeftRight, BookOpen, ChevronLeft, ChevronRight, Link2, X } from 'lucide-react';
import { ipc } from '../../types/ipc';
import type { BookFormat, BookRecord } from '../../types/library';
import type { ReaderSettings } from '../../types/reader';
import { ReaderEngine } from '../../engine/ReaderEngine';
import type { ForwardedKeyEvent } from '../../engine/eventBridge';
import {
  PdfReaderEngine,
  type PdfTextSelection,
} from '../../engine/PdfReaderEngine';
import {
  PDF_INITIAL_CHUNK_BYTES,
  PDF_STREAMING_THRESHOLD_BYTES,
} from '../../engine/pdfRangeTransport';
import { EPUB_STREAMING_THRESHOLD_BYTES } from '../../engine/epubRangeLoader';
import type { AnnotationRecord, HighlightColor } from '../../engine/annotations';
import type { AiActionMode } from '../../engine/aiPrompts';
import { useAiStore } from '../../stores/useAiStore';
import {
  DEFAULT_READER_SETTINGS,
  mergeGlobalAndBookSettings,
  makeBookSettingsScope,
} from '../../stores/useSettingsStore';
import { PdfSelectionToolbar } from './PdfSelectionToolbar';
import styles from './SplitReaderPane.module.css';

export const MIN_SPLIT_RATIO = 0.3;
export const MAX_SPLIT_RATIO = 0.7;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Number(Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio)).toFixed(3));
}

function getFileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || 'book.epub';
}

export interface SplitReaderPaneHandle {
  prevSection: () => Promise<void>;
  nextSection: () => Promise<void>;
  prevPage: () => Promise<void>;
  nextPage: () => Promise<void>;
  scrollLineUp: (distance?: number, smooth?: boolean) => Promise<void>;
  scrollLineDown: (distance?: number, smooth?: boolean) => Promise<void>;
  scrollPageUp: (distance?: number) => Promise<void>;
  scrollPageDown: (distance?: number) => Promise<void>;
  scrollToSectionTop: () => Promise<void>;
  scrollToSectionBottom: () => Promise<void>;
  isEpubPaginated: () => boolean;
  clearSelection: () => boolean;
  hasActiveSelection: () => boolean;
}

interface SplitReaderPaneProps {
  book: BookRecord;
  isSameBook: boolean;
  initialAnchor?: string | null;
  active: boolean;
  globalSettings: ReaderSettings;
  sharedAnnotations: AnnotationRecord[];
  onSharedAnnotationsChange: (next: AnnotationRecord[]) => void;
  onFocus: () => void;
  onKeyDown?: (event: ForwardedKeyEvent) => void;
  onMouseMove?: (clientY: number) => void;
  onOpenPicker: () => void;
  onSyncFromPrimary?: () => void;
  onSwapPanes?: () => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const SplitReaderPane = forwardRef<SplitReaderPaneHandle, SplitReaderPaneProps>(
  function SplitReaderPane(
    {
      book,
      isSameBook,
      initialAnchor,
      active,
      globalSettings,
      sharedAnnotations,
      onSharedAnnotationsChange,
      onFocus,
      onKeyDown,
      onMouseMove,
      onOpenPicker,
      onSyncFromPrimary,
      onSwapPanes,
      onClose,
      onNotify,
    },
    ref,
  ) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const bookFormat: BookFormat =
    book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReaderEngine | PdfReaderEngine | null>(null);
  const sharedAnnRef = useRef(sharedAnnotations);
  sharedAnnRef.current = sharedAnnotations;
  const bookSettingsRowRef = useRef<ReaderSettings | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const onKeyDownRef = useRef(onKeyDown);
  onKeyDownRef.current = onKeyDown;
  const onMouseMoveRef = useRef(onMouseMove);
  onMouseMoveRef.current = onMouseMove;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chapterLabel, setChapterLabel] = useState<string>('');
  const [progressPct, setProgressPct] = useState(0);
  const [selection, setSelection] = useState<PdfTextSelection | null>(null);
  const [copiedMode, setCopiedMode] = useState<'standard' | 'unwrap' | null>(null);
  const [ownAnnotations, setOwnAnnotations] = useState<AnnotationRecord[]>([]);
  const ownAnnRef = useRef(ownAnnotations);
  ownAnnRef.current = ownAnnotations;

  const flashCopied = useCallback((mode: 'standard' | 'unwrap') => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    setCopiedMode(mode);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedMode(null);
    }, 1200);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      prevSection: async () => {
        await engineRef.current?.prevSection();
      },
      nextSection: async () => {
        await engineRef.current?.nextSection();
      },
      prevPage: async () => {
        const eng = engineRef.current;
        if (eng instanceof ReaderEngine) {
          await eng.prevPage();
        } else {
          await eng?.prevSection();
        }
      },
      nextPage: async () => {
        const eng = engineRef.current;
        if (eng instanceof ReaderEngine) {
          await eng.nextPage();
        } else {
          await eng?.nextSection();
        }
      },
      scrollLineUp: async (distance, smooth) => {
        await engineRef.current?.scrollLineUp(distance, smooth);
      },
      scrollLineDown: async (distance, smooth) => {
        await engineRef.current?.scrollLineDown(distance, smooth);
      },
      scrollPageUp: async (distance) => {
        await engineRef.current?.scrollPageUp(distance);
      },
      scrollPageDown: async (distance) => {
        await engineRef.current?.scrollPageDown(distance);
      },
      scrollToSectionTop: async () => {
        await engineRef.current?.scrollToSectionTop();
      },
      scrollToSectionBottom: async () => {
        await engineRef.current?.scrollToSectionBottom();
      },
      isEpubPaginated: () =>
        engineRef.current instanceof ReaderEngine && engineRef.current.isPaginated(),
      clearSelection: () => {
        const cleared = Boolean(engineRef.current?.clearSelection());
        if (cleared) setSelection(null);
        return cleared;
      },
      hasActiveSelection: () => Boolean(engineRef.current?.hasActiveSelection()),
    }),
    [],
  );

  const effectiveAnnotations = isSameBook ? sharedAnnotations : ownAnnotations;

  // Keep engine's highlights synced live (especially instant same-book dual-pane sync!)
  useEffect(() => {
    engineRef.current?.setAnnotations(effectiveAnnotations);
  }, [effectiveAnnotations]);

  // Keep theme/chrome settings synced onto the secondary engine without wiping per-book overrides
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const scope = makeBookSettingsScope(book.id);
    if (isSameBook) {
      eng.applySettings({
        ...globalSettings,
        scope,
      });
      return;
    }
    const merged = mergeGlobalAndBookSettings(
      globalSettings,
      bookSettingsRowRef.current ?? DEFAULT_READER_SETTINGS,
      scope,
      bookFormat,
    );
    eng.applySettings(merged);
  }, [globalSettings, book.id, bookFormat, isSameBook]);

  // Load independent annotations when viewing a different book
  useEffect(() => {
    if (isSameBook || !isTauri) {
      setOwnAnnotations([]);
      return;
    }
    let cancelled = false;
    void ipc
      .listAnnotations(book.id)
      .then((rows) => {
        if (!cancelled) setOwnAnnotations(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [book.id, isSameBook, isTauri]);

  // ResizeObserver keeps secondary pane columns & PDF widths centered while dragging split divider
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let prevW = el.clientWidth;
    const obs = new ResizeObserver((entries) => {
      const nextW = Math.round(entries[0]?.contentRect.width ?? 0);
      if (nextW > 0 && Math.abs(nextW - prevW) >= 8) {
        prevW = nextW;
        engineRef.current?.notifyContainerResize();
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Open secondary engine cleanly
  useEffect(() => {
    if (!viewportRef.current) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelection(null);

    const commonOpts = {
      initialSettings: globalSettings,
      onRelocate: (loc: { fraction: number; tocLabel: string | null }) => {
        if (cancelled) return;
        setChapterLabel(loc.tocLabel ?? '');
        setProgressPct(Math.round(Math.max(0, Math.min(1, loc.fraction)) * 100));
      },
      onTextSelectionChange: (sel: PdfTextSelection | null) => {
        if (!cancelled) setSelection(sel);
      },
      onKeyDown: (ev: ForwardedKeyEvent) => {
        if (cancelled) return;
        onFocusRef.current();
        onKeyDownRef.current?.(ev);
      },
      onMouseMove: (pos: { clientY: number }) => {
        if (!cancelled) {
          onMouseMoveRef.current?.(pos.clientY);
        }
      },
      onPointerDown: () => {
        if (!cancelled) onFocusRef.current();
      },
      onSaveProgress: async (bookId: string, cfi: string, progress: number) => {
        // Same-book reference pane MUST NEVER overwrite the primary book's reading progress
        if (isSameBook || !isTauri) return;
        await ipc.saveReadingProgress(bookId, cfi, progress);
      },
    };

    const isPdf = bookFormat === 'pdf';
    const engine: ReaderEngine | PdfReaderEngine = isPdf
      ? new PdfReaderEngine(viewportRef.current, {
          ...commonOpts,
          onTextCopied: (mode) => {
            if (!cancelled) {
              flashCopied(mode);
            }
          },
        })
      : new ReaderEngine(viewportRef.current, commonOpts);
    engineRef.current = engine;
    bookSettingsRowRef.current = null;

    if (isSameBook) {
      engine.setProgressSavePaused(true);
    }

    void (async () => {
      try {
        if (isTauri && !isSameBook) {
          const scope = makeBookSettingsScope(book.id);
          const raw = await ipc.getSettings(scope);
          const bookRow: ReaderSettings =
            raw.scope === scope
              ? { ...DEFAULT_READER_SETTINGS, ...raw }
              : {
                  ...DEFAULT_READER_SETTINGS,
                  pdfDarkStyle: globalSettings.pdfDarkStyle,
                };
          bookSettingsRowRef.current = bookRow;
          const merged = mergeGlobalAndBookSettings(
            globalSettings,
            bookRow,
            scope,
            bookFormat,
          );
          if (!cancelled) engine.applySettings(merged);
        } else if (isSameBook && !cancelled) {
          engine.applySettings({
            ...globalSettings,
            scope: makeBookSettingsScope(book.id),
          });
        }

        const anchor = initialAnchor || book.lastCfi || undefined;
        if (isPdf && engine instanceof PdfReaderEngine && isTauri) {
          const fileSize = await ipc.getBookFileSize(book.id);
          if (cancelled) return;
          if (fileSize > PDF_STREAMING_THRESHOLD_BYTES) {
            const initLen = Math.min(PDF_INITIAL_CHUNK_BYTES, fileSize);
            const initBuf = await ipc.readBookRange(book.id, 0, initLen);
            if (cancelled) return;
            await engine.openBookFromRange(
              {
                fileSize,
                readRange: async (off, len) => new Uint8Array(await ipc.readBookRange(book.id, off, len)),
              },
              getFileName(book.filePath),
              anchor,
              book.id,
              new Uint8Array(initBuf),
            );
          } else {
            const bytes = await ipc.readBookBytes(book.id);
            if (cancelled) return;
            await engine.openBook(bytes, getFileName(book.filePath), anchor, book.id);
          }
        } else if (!isPdf && engine instanceof ReaderEngine && isTauri) {
          const fileSize = await ipc.getBookFileSize(book.id);
          if (cancelled) return;
          if (fileSize > EPUB_STREAMING_THRESHOLD_BYTES) {
            try {
              await engine.openBookFromRange(
                {
                  fileSize,
                  readRange: async (off, len) => new Uint8Array(await ipc.readBookRange(book.id, off, len)),
                },
                anchor,
                book.id,
              );
            } catch {
              const bytes = await ipc.readBookBytes(book.id);
              if (cancelled) return;
              await engine.openBook(bytes, getFileName(book.filePath), anchor, book.id);
            }
          } else {
            const bytes = await ipc.readBookBytes(book.id);
            if (cancelled) return;
            await engine.openBook(bytes, getFileName(book.filePath), anchor, book.id);
          }
        } else {
          const bytes = await ipc.readBookBytes(book.id);
          if (cancelled) return;
          await engine.openBook(bytes, getFileName(book.filePath), anchor, book.id);
        }

        if (!cancelled) {
          setLoading(false);
          engine.setAnnotations(isSameBook ? sharedAnnRef.current : ownAnnRef.current);
        }
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      cancelled = true;
      engineRef.current = null;
      void engine.destroy();
    };
  }, [book.id, book.filePath, bookFormat, isSameBook, initialAnchor, isTauri]);

  const handleHighlight = useCallback(
    async (color: HighlightColor) => {
      if (!isTauri) return;
      const draft = engineRef.current?.getSelectionHighlightInput();
      if (!draft) return;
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
        if (isSameBook) {
          onSharedAnnotationsChange([created, ...sharedAnnRef.current]);
        } else {
          setOwnAnnotations((cur) => [created, ...cur]);
        }
        engineRef.current?.clearSelection();
        setSelection(null);
        onNotify?.('Highlight saved from Split Pane');
      } catch (err) {
        console.warn('[SplitReaderPane] Highlight error:', err);
      }
    },
    [book.id, isSameBook, isTauri, onNotify, onSharedAnnotationsChange],
  );

  const handleTriggerAi = useCallback(
    (mode: AiActionMode) => {
      if (!selection) return;
      const draft = engineRef.current?.getSelectionHighlightInput() ?? null;
      void useAiStore.getState().startSelectionAction(
        {
          bookId: book.id,
          bookTitle: book.title,
          chapterTitle: chapterLabel || draft?.chapterLabel || null,
          selectedText: selection.text,
          context: selection.context || selection.text,
          anchorRect: {
            left: selection.rect.left,
            top: selection.rect.top,
            right: selection.rect.right,
            bottom: selection.rect.bottom,
            width: selection.rect.width,
            height: selection.rect.height,
          },
          highlightDraft: draft
            ? {
                anchor: draft.anchor,
                pageNumber: draft.pageNumber,
                chapterLabel: draft.chapterLabel,
                quote: draft.quote,
                rectsJson: draft.rectsJson ?? null,
              }
            : null,
        },
        mode,
      );
    },
    [book.id, book.title, chapterLabel, selection],
  );

  return (
    <section
      className={styles.pane}
      onMouseDown={onFocus}
      aria-label={`Split reference pane: ${book.title}`}
    >
      <div className={`${styles.focusIndicator} ${active ? styles.focusIndicatorActive : ''}`} />
      <header className={styles.miniHeader}>
        <div className={styles.titleGroup}>
          <span className={styles.refBadge}>{isSameBook ? 'REF' : bookFormat.toUpperCase()}</span>
          <span className={styles.title} title={book.title}>
            {book.title}
          </span>
          {chapterLabel && (
            <span className={styles.chapter} title={chapterLabel}>
              · {chapterLabel}
            </span>
          )}
          <span className={styles.chapter}>{progressPct}%</span>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void engineRef.current?.prevSection()}
            title="Previous section/page"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => void engineRef.current?.nextSection()}
            title="Next section/page"
          >
            <ChevronRight size={13} />
          </button>
          {isSameBook && onSyncFromPrimary && (
            <button
              type="button"
              className={styles.btn}
              onClick={onSyncFromPrimary}
              title="Jump reference pane to primary reading spot"
            >
              <Link2 size={12} />
            </button>
          )}
          <button
            type="button"
            className={styles.btn}
            onClick={onOpenPicker}
            title="Switch reference book"
          >
            <BookOpen size={12} />
          </button>
          {!isSameBook && onSwapPanes && (
            <button
              type="button"
              className={styles.btn}
              onClick={onSwapPanes}
              title="Swap left & right books"
            >
              <ArrowLeftRight size={12} />
            </button>
          )}
          <button
            type="button"
            className={styles.btn}
            onClick={onClose}
            title="Close Split View (Alt+V)"
            aria-label="Close Split View"
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div className={styles.viewport}>
        <div ref={viewportRef} style={{ width: '100%', height: '100%' }} />
        {loading && <div className={styles.loading}>Opening reference pane…</div>}
        {error && (
          <div className={styles.errorBox}>
            <span>Unable to open reference book</span>
            <span style={{ opacity: 0.7 }}>{error}</span>
          </div>
        )}
      </div>

      {active && !loading && !error && (
        <PdfSelectionToolbar
          selection={selection}
          copiedMode={copiedMode}
          showJoinLines={bookFormat === 'pdf'}
          onCopy={(mode) => {
            const eng = engineRef.current;
            if (eng instanceof PdfReaderEngine) {
              void eng.copySelection(mode);
            } else if (eng instanceof ReaderEngine) {
              void eng.copySelection().then((ok) => {
                if (ok) {
                  flashCopied('standard');
                }
              });
            }
          }}
          onHighlight={(color) => void handleHighlight(color)}
          onTranslate={() => handleTriggerAi('translate')}
          onAskAi={() => handleTriggerAi('explain')}
        />
      )}
    </section>
  );
  },
);
