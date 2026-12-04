import { useEffect, useRef, useState } from 'react';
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

export function PdfThumbnailGrid({
  totalPages,
  currentPage,
  pageLabels,
  onRenderThumbnail,
  onSelectPage,
}: PdfThumbnailGridProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const canvasMapRef = useRef(new Map<number, HTMLCanvasElement>());
  const renderedSetRef = useRef(new Set<number>());
  const queuedSetRef = useRef(new Set<number>());
  const queueRef = useRef<number[]>([]);
  const activeCountRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [renderedVersion, setRenderedVersion] = useState(0);

  // Scroll active page thumbnail into view when mounted
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLElement>('[data-thumb-active="true"]');
      el?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
    return () => cancelAnimationFrame(raf);
  }, [currentPage]);

  // Lazy IntersectionObserver + bounded concurrency render queue
  useEffect(() => {
    const rootEl = gridRef.current;
    if (!rootEl || totalPages <= 0) return;

    const ac = new AbortController();
    abortRef.current = ac;
    renderedSetRef.current.clear();
    queuedSetRef.current.clear();
    queueRef.current = [];
    activeCountRef.current = 0;

    const pump = () => {
      if (ac.signal.aborted) return;
      while (activeCountRef.current < MAX_CONCURRENT_THUMBS && queueRef.current.length > 0) {
        const pageNum = queueRef.current.shift()!;
        queuedSetRef.current.delete(pageNum);
        if (renderedSetRef.current.has(pageNum)) continue;
        const canvas = canvasMapRef.current.get(pageNum);
        if (!canvas) continue;

        activeCountRef.current += 1;
        void onRenderThumbnail(pageNum, canvas, 128, ac.signal)
          .then((ok) => {
            if (ok && !ac.signal.aborted) {
              renderedSetRef.current.add(pageNum);
              setRenderedVersion((v) => v + 1);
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
          if (!entry.isIntersecting) continue;
          const pageNum = Number((entry.target as HTMLElement).dataset.thumbPage);
          if (!pageNum || renderedSetRef.current.has(pageNum) || queuedSetRef.current.has(pageNum)) {
            continue;
          }
          queuedSetRef.current.add(pageNum);
          queueRef.current.push(pageNum);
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
    };
  }, [totalPages, onRenderThumbnail]);

  // Reference renderedVersion to trigger crisp fade-in class update
  void renderedVersion;

  const pages = Array.from({ length: totalPages }, (_, idx) => idx + 1);

  return (
    <div ref={gridRef} className={styles.grid} aria-label="Page Thumbnails">
      {pages.map((pageNum) => {
        const active = pageNum === currentPage;
        const isReady = renderedSetRef.current.has(pageNum);
        const label =
          pageLabels && pageLabels[pageNum - 1] && pageLabels[pageNum - 1] !== String(pageNum)
            ? `${pageLabels[pageNum - 1]} (${pageNum})`
            : String(pageNum);

        return (
          <button
            key={pageNum}
            type="button"
            className={`${styles.thumbBtn} ${active ? styles.thumbActive : ''}`}
            data-thumb-page={pageNum}
            data-thumb-active={active ? 'true' : undefined}
            onClick={() => onSelectPage(pageNum)}
            title={`Jump to Page ${label}`}
          >
            <div className={styles.paperFrame}>
              <canvas
                ref={(el) => {
                  if (el) {
                    canvasMapRef.current.set(pageNum, el);
                  } else {
                    canvasMapRef.current.delete(pageNum);
                  }
                }}
                className={`${styles.canvas} ${isReady ? styles.canvasReady : ''}`}
              />
            </div>
            <span className={styles.pageBadge}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
