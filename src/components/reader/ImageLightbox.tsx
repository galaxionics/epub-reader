import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { ForwardedImageClick } from '../../engine/eventBridge';
import { SPRING_SMOOTH, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import styles from './ImageLightbox.module.css';

export const MIN_LIGHTBOX_ZOOM = 100;
export const MAX_LIGHTBOX_ZOOM = 300;
const ZOOM_STEP = 25;

export function clampLightboxZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_LIGHTBOX_ZOOM;
  return Math.max(MIN_LIGHTBOX_ZOOM, Math.min(MAX_LIGHTBOX_ZOOM, Math.round(zoom)));
}

interface ImageLightboxProps {
  image: ForwardedImageClick | null;
  onClose: () => void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  const [zoom, setZoom] = useState(MIN_LIGHTBOX_ZOOM);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const didDragRef = useRef(false);

  useEffect(() => {
    setZoom(MIN_LIGHTBOX_ZOOM);
    setPan({ x: 0, y: 0 });
    setDragging(false);
    dragStartRef.current = null;
  }, [image?.src]);

  const applyZoom = useCallback((nextRaw: number) => {
    const next = clampLightboxZoom(nextRaw);
    setZoom(next);
    if (next <= MIN_LIGHTBOX_ZOOM) {
      setPan({ x: 0, y: 0 });
    }
  }, []);

  const handleReset = useCallback(() => {
    setZoom(MIN_LIGHTBOX_ZOOM);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        applyZoom(zoom + ZOOM_STEP);
      } else if (e.key === '-') {
        e.preventDefault();
        applyZoom(zoom - ZOOM_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        handleReset();
      } else if (zoom > MIN_LIGHTBOX_ZOOM) {
        const PAN_STEP = 48;
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setPan((p) => ({ x: p.x, y: p.y + PAN_STEP }));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setPan((p) => ({ x: p.x, y: p.y - PAN_STEP }));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setPan((p) => ({ x: p.x + PAN_STEP, y: p.y }));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setPan((p) => ({ x: p.x - PAN_STEP, y: p.y }));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [image, zoom, applyZoom, handleReset, onClose]);

  const captionText = image ? image.caption || image.alt || '' : '';
  const scale = zoom / 100;

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 20 : -20;
    applyZoom(zoom + delta);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (zoom <= MIN_LIGHTBOX_ZOOM || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    didDragRef.current = false;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      didDragRef.current = true;
    }
    setPan({ x: start.panX + dx, y: start.panY + dy });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLImageElement>) => {
    if (dragStartRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released
      }
      dragStartRef.current = null;
      setDragging(false);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (zoom > MIN_LIGHTBOX_ZOOM) {
      handleReset();
    } else {
      applyZoom(200);
    }
  };

  return (
    <AnimatePresence>
      {image && (
        <m.div
          className={styles.overlay}
          role="dialog"
          aria-modal="true"
          aria-label={captionText || 'Figure Lightbox'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: TWEEN_FADE }}
          exit={{ opacity: 0, transition: TWEEN_EXIT }}
          onWheel={handleWheel}
          onClick={() => {
            if (didDragRef.current) {
              didDragRef.current = false;
              return;
            }
            onClose();
          }}
        >
          <m.div
            className={styles.toolbar}
            onClick={(e) => e.stopPropagation()}
            role="toolbar"
            aria-label="Image Zoom Controls"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, y: -8, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <button
              type="button"
              className={styles.toolBtn}
              disabled={zoom <= MIN_LIGHTBOX_ZOOM}
              onClick={() => applyZoom(zoom - ZOOM_STEP)}
              title="Zoom Out (-)"
              aria-label="Zoom Out"
            >
              <ZoomOut size={15} />
            </button>
            <span className={styles.zoomReadout}>{zoom}%</span>
            <button
              type="button"
              className={styles.toolBtn}
              disabled={zoom >= MAX_LIGHTBOX_ZOOM}
              onClick={() => applyZoom(zoom + ZOOM_STEP)}
              title="Zoom In (+)"
              aria-label="Zoom In"
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              className={styles.toolBtn}
              disabled={zoom === MIN_LIGHTBOX_ZOOM && pan.x === 0 && pan.y === 0}
              onClick={handleReset}
              title="Reset View (0)"
              aria-label="Reset Zoom"
            >
              <RotateCcw size={14} />
            </button>
            <span className={styles.toolDivider} aria-hidden="true" />
            <button
              type="button"
              className={styles.toolBtn}
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close Lightbox"
            >
              <X size={16} />
            </button>
          </m.div>

          <m.div
            className={styles.stage}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <img
              src={image.src}
              alt={image.alt || 'Book illustration'}
              className={`${styles.image} ${zoom > MIN_LIGHTBOX_ZOOM ? styles.pannable : ''} ${
                dragging ? styles.dragging : ''
              }`}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
              }}
              draggable={false}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={handleDoubleClick}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </m.div>

          {captionText && (
            <m.div
              className={styles.captionBar}
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, y: 6, transition: TWEEN_EXIT }}
            >
              <p className={styles.captionText}>{captionText}</p>
            </m.div>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
}
