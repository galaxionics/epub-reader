import { useEffect, useState } from 'react';
import { Copy, Crop, Highlighter, Sparkles, X } from 'lucide-react';
import styles from './PdfSnapshotOverlay.module.css';

export interface SnapshotRegionSelection {
  pageNumber: number;
  normRect: {
    leftPct: number;
    topPct: number;
    widthPct: number;
    heightPct: number;
  };
  screenRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

interface PdfSnapshotOverlayProps {
  active: boolean;
  onCancel: () => void;
  onCopyImage: (region: SnapshotRegionSelection) => Promise<void>;
  onSaveToNote: (region: SnapshotRegionSelection) => Promise<void>;
  onAskAi: (region: SnapshotRegionSelection) => Promise<void>;
}

function findPdfPageAt(clientX: number, clientY: number): { pageNumber: number; stageRect: DOMRect } | null {
  const els = document.elementsFromPoint(clientX, clientY);
  for (const el of els) {
    const slot = (el as HTMLElement).closest?.('.pdf-page-slot') as HTMLElement | null;
    if (slot?.dataset.pageNumber) {
      const stage = (slot.querySelector('.pdf-page-stage') as HTMLElement | null) ?? slot;
      return {
        pageNumber: Number(slot.dataset.pageNumber),
        stageRect: stage.getBoundingClientRect(),
      };
    }
  }
  return null;
}

export function PdfSnapshotOverlay({
  active,
  onCancel,
  onCopyImage,
  onSaveToNote,
  onAskAi,
}: PdfSnapshotOverlayProps) {
  const [dragStart, setDragStart] = useState<{
    x: number;
    y: number;
    pageNumber: number;
    stageRect: DOMRect;
  } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [captured, setCaptured] = useState<SnapshotRegionSelection | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active) {
      setDragStart(null);
      setDragCurrent(null);
      setCaptured(null);
      setBusy(false);
    }
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, onCancel]);

  if (!active) return null;

  const liveRect =
    dragStart && dragCurrent
      ? {
          left: Math.min(dragStart.x, dragCurrent.x),
          top: Math.min(dragStart.y, dragCurrent.y),
          width: Math.abs(dragCurrent.x - dragStart.x),
          height: Math.abs(dragCurrent.y - dragStart.y),
        }
      : captured?.screenRect ?? null;

  const barLeft = liveRect
    ? Math.max(12, Math.min(window.innerWidth - 330, liveRect.left))
    : 12;
  const barTop = liveRect
    ? liveRect.top + liveRect.height + 10 <= window.innerHeight - 52
      ? liveRect.top + liveRect.height + 10
      : Math.max(60, liveRect.top - 48)
    : 60;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-label="PDF Area Snapshot"
      onPointerDown={(e) => {
        if (e.button !== 0 || busy) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-snapshot-actions="true"]')) return;
        const hit = findPdfPageAt(e.clientX, e.clientY);
        if (!hit) return;
        setCaptured(null);
        setDragStart({
          x: e.clientX,
          y: e.clientY,
          pageNumber: hit.pageNumber,
          stageRect: hit.stageRect,
        });
        setDragCurrent({ x: e.clientX, y: e.clientY });
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }}
      onPointerMove={(e) => {
        if (!dragStart) return;
        setDragCurrent({ x: e.clientX, y: e.clientY });
      }}
      onPointerUp={(e) => {
        if (!dragStart) return;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        const left = Math.min(dragStart.x, e.clientX);
        const top = Math.min(dragStart.y, e.clientY);
        const width = Math.abs(e.clientX - dragStart.x);
        const height = Math.abs(e.clientY - dragStart.y);
        const sr = dragStart.stageRect;
        const pageNumber = dragStart.pageNumber;
        setDragStart(null);
        setDragCurrent(null);

        if (width < 18 || height < 18 || sr.width <= 0 || sr.height <= 0) {
          return;
        }
        const clampedL = Math.max(sr.left, left);
        const clampedT = Math.max(sr.top, top);
        const clampedR = Math.min(sr.right, left + width);
        const clampedB = Math.min(sr.bottom, top + height);
        if (clampedR <= clampedL || clampedB <= clampedT) return;

        setCaptured({
          pageNumber,
          normRect: {
            leftPct: Math.max(0, Math.min(100, ((clampedL - sr.left) / sr.width) * 100)),
            topPct: Math.max(0, Math.min(100, ((clampedT - sr.top) / sr.height) * 100)),
            widthPct: Math.max(0.5, Math.min(100, ((clampedR - clampedL) / sr.width) * 100)),
            heightPct: Math.max(0.5, Math.min(100, ((clampedB - clampedT) / sr.height) * 100)),
          },
          screenRect: {
            left: clampedL,
            top: clampedT,
            width: clampedR - clampedL,
            height: clampedB - clampedT,
          },
        });
      }}
    >
      <div className={styles.hintBanner}>
        <Crop size={13} />
        <span>Drag across a PDF diagram, formula, or table · Esc to cancel</span>
      </div>

      {liveRect && liveRect.width > 4 && liveRect.height > 4 && (
        <div
          className={styles.selectionBox}
          style={{
            left: liveRect.left,
            top: liveRect.top,
            width: liveRect.width,
            height: liveRect.height,
          }}
        />
      )}

      {captured && (
        <div
          className={styles.actionsBar}
          data-snapshot-actions="true"
          style={{ left: barLeft, top: barTop }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={styles.actionBtn}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onCopyImage(captured).finally(() => {
                setBusy(false);
                onCancel();
              });
            }}
          >
            <Copy size={13} />
            <span>Copy Image</span>
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onSaveToNote(captured).finally(() => {
                setBusy(false);
                onCancel();
              });
            }}
          >
            <Highlighter size={13} />
            <span>Save to Note</span>
          </button>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onAskAi(captured).finally(() => {
                setBusy(false);
                onCancel();
              });
            }}
          >
            <Sparkles size={13} />
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel snapshot"
          >
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
