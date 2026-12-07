import { memo, useEffect, useMemo, useRef, useState } from 'react';
import styles from './PdfThumbnailGrid.module.css';

export type ThumbnailRenderFn = (
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetWidthPx: number,
  signal: AbortSignal,
) => Promise<boolean>;

interface PdfThumbnailGridProps {
  totalPages: number;
  currentPage: number;
  pageLabels: string[] | null;
  onRenderThumbnail: ThumbnailRenderFn;
  onSelectPage: (pageNumber: number) => void;
}

const MAX_CONCURRENT_THUMBS = 2;
const MAX_CACHED_THUMB_CANVASES = 48;

interface PdfThumbnailItemProps {
  pageNumber: number;
  active: boolean;
  label: string;
  registerCanvas: (pageNumber: number, canvas: HTMLCanvasElement | null) => void;
  registerReadySetter: (pageNumber: number, setter: ((ready: boolean) => void) | null) => void;
  onSelectPage: (pageNumber: number) => void;
}

const PdfThumbnailItem = memo(function PdfThumbnailItem({
  pageNumber,
  active,
  label,
  registerCanvas,
  registerReadySetter,
  onSelectPage,
}: PdfThumbnailItemProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    registerReadySetter(pageNumber, setReady);
    return () => registerReadySetter(pageNumber, null);
  }, [pageNumber, registerReadySetter]);

  return (
    <button
      type="button"
      className={`${styles.thumbBtn} ${active ? styles.thumbActive : ''}`}
      data-thumb-page={pageNumber}
      data-thumb-active={active ? 'true' : undefined}
      onClick={() => onSelectPage(pageNumber)}
      title={`Jump to Page ${label}`}
    >
      <div className={styles.paperFrame}>
        <canvas
          ref={(el) => registerCanvas(pageNumber, el)}
          className={`${styles.canvas} ${ready ? styles.canvasReady : ''}`}
        />
      </div>
      <span className={styles.pageBadge}>{label}</span>
    </button>
  );
});

export function PdfThumbnailGrid({
  totalPages,
  currentPage,
  pageLabels,
  onRenderThumbnail,
  onSelectPage,
}: PdfThumbnailGridProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const canvasMapRef = useRef(new Map<number, HTMLCanvasElement>());
  const readySetterMapRef = useRef(new Map<number, (ready: boolean) => void>());
  const visibleSetRef = useRef(new Set<number>());
  const renderedSetRef = useRef(new Set<number>());
  const renderedOrderRef = useRef<number[]>([]);
  const queuedSetRef = useRef(new Set<number>());
  const queueRef = useRef<number[]>([]);
  const activeCountRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const registerCanvas = useRef((pageNumber: number, canvas: HTMLCanvasElement | null) => {
    if (canvas) {
      canvasMapRef.current.set(pageNumber, canvas);
    } else {
      canvasMapRef.current.delete(pageNumber);
    }
  }).current;

  const registerReadySetter = useRef(
    (pageNumber: number, setter: ((ready: boolean) => void) | null) => {
      if (setter) {
        readySetterMapRef.current.set(pageNumber, setter);
      } else {
        readySetterMapRef.current.delete(pageNumber);
      }
    },
  ).current;

  // Scroll active page thumbnail into view when mounted or currentPage changes
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLElement>('[data-thumb-active="true"]');
      el?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
    return () => cancelAnimationFrame(raf);
  }, [currentPage]);

  // Lazy IntersectionObserver + bounded concurrency + bounded canvas memory eviction
  useEffect(() => {
    const rootEl = gridRef.current;
    if (!rootEl || totalPages <= 0) return;

    const ac = new AbortController();
    abortRef.current = ac;
    visibleSetRef.current.clear();
    renderedSetRef.current.clear();
    renderedOrderRef.current = [];
    queuedSetRef.current.clear();
    queueRef.current = [];
    activeCountRef.current = 0;

    const evictOldestOffscreenIfNeeded = () => {
      while (renderedOrderRef.current.length > MAX_CACHED_THUMB_CANVASES) {
        const victimIdx = renderedOrderRef.current.findIndex(
          (p) => !visibleSetRef.current.has(p),
        );
        if (victimIdx === -1) break;
        const [victimPage] = renderedOrderRef.current.splice(victimIdx, 1);
        renderedSetRef.current.delete(victimPage);
        const canvas = canvasMapRef.current.get(victimPage);
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        readySetterMapRef.current.get(victimPage)?.(false);
      }
    };

    const pump = () => {
      if (ac.signal.aborted) return;
      while (activeCountRef.current < MAX_CONCURRENT_THUMBS && queueRef.current.length > 0) {
        const pageNum = queueRef.current.shift()!;
        queuedSetRef.current.delete(pageNum);
        if (renderedSetRef.current.has(pageNum) || !visibleSetRef.current.has(pageNum)) continue;
        const canvas = canvasMapRef.current.get(pageNum);
        if (!canvas) continue;

        activeCountRef.current += 1;
        void onRenderThumbnail(pageNum, canvas, 128, ac.signal)
          .then((ok) => {
            if (ok && !ac.signal.aborted) {
              renderedSetRef.current.add(pageNum);
              renderedOrderRef.current.push(pageNum);
              readySetterMapRef.current.get(pageNum)?.(true);
              evictOldestOffscreenIfNeeded();
            }
          })
          .catch(() => {})
          .finally(() => {
            activeCountRef.current = Math.max(0, activeCountRef.current - 1);
            pump();
          });
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageNum = Number((entry.target as HTMLElement).dataset.thumbPage);
          if (!pageNum) continue;
          if (entry.isIntersecting) {
            visibleSetRef.current.add(pageNum);
            if (!renderedSetRef.current.has(pageNum) && !queuedSetRef.current.has(pageNum)) {
              queuedSetRef.current.add(pageNum);
              queueRef.current.push(pageNum);
            }
          } else {
            visibleSetRef.current.delete(pageNum);
          }
        }
        pump();
      },
      {
        root: rootEl.parentElement,
        rootMargin: '220px 0px',
        threshold: 0.01,
      },
    );

    const nodes = rootEl.querySelectorAll<HTMLElement>('[data-thumb-page]');
    nodes.forEach((node) => observer.observe(node));

    return () => {
      ac.abort();
      observer.disconnect();
      queueRef.current = [];
      queuedSetRef.current.clear();
      visibleSetRef.current.clear();
    };
  }, [totalPages, onRenderThumbnail]);

  const pages = useMemo(
    () => Array.from({ length: totalPages }, (_, idx) => idx + 1),
    [totalPages],
  );

  return (
    <div ref={gridRef} className={styles.grid} aria-label="Page Thumbnails">
      {pages.map((pageNum) => {
        const label =
          pageLabels && pageLabels[pageNum - 1] && pageLabels[pageNum - 1] !== String(pageNum)
            ? `${pageLabels[pageNum - 1]} (${pageNum})`
            : String(pageNum);

        return (
          <PdfThumbnailItem
            key={pageNum}
            pageNumber={pageNum}
            active={pageNum === currentPage}
            label={label}
            registerCanvas={registerCanvas}
            registerReadySetter={registerReadySetter}
            onSelectPage={onSelectPage}
          />
        );
      })}
    </div>
  );
}
