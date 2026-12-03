import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import styles from './WindowControls.module.css';

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function startWindowDragIfEligible(event: React.MouseEvent<HTMLElement>): void {
  if (!isTauriDesktop() || event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, input, select, textarea, a, [role="button"], [data-no-drag]')) {
    return;
  }
  if (event.detail === 2) {
    void getCurrentWindow()
      .toggleMaximize()
      .catch(() => {});
    return;
  }
  void getCurrentWindow()
    .startDragging()
    .catch(() => {});
}

interface WindowControlsProps {
  showDivider?: boolean;
}

/**
 * Integrated Windows 11 desktop window controls for the borderless optical chrome.
 * Automatically hidden in non-Tauri browser previews and unit tests.
 */
export function WindowControls({ showDivider = true }: WindowControlsProps) {
  const isTauri = isTauriDesktop();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    const win = getCurrentWindow();

    const syncMaximized = () => {
      void win
        .isMaximized()
        .then((val) => {
          if (active) setMaximized(val);
        })
        .catch(() => {});
    };

    syncMaximized();

    void win
      .onResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (!active) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [isTauri]);

  if (!isTauri) return null;

  const handleMinimize = () => {
    void getCurrentWindow()
      .minimize()
      .catch(() => {});
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow()
      .toggleMaximize()
      .catch(() => {});
  };

  const handleClose = () => {
    void getCurrentWindow()
      .close()
      .catch(() => {});
  };

  return (
    <div className={styles.controls} data-no-drag="true">
      {showDivider && <span className={styles.divider} aria-hidden="true" />}
      <button
        type="button"
        className={styles.btn}
        onClick={handleMinimize}
        title="Minimize"
        aria-label="Minimize window"
      >
        <Minus size={14} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={styles.btn}
        onClick={handleToggleMaximize}
        title={maximized ? 'Restore' : 'Maximize'}
        aria-label={maximized ? 'Restore window' : 'Maximize window'}
      >
        {maximized ? (
          <Copy size={12} strokeWidth={1.75} style={{ transform: 'scaleX(-1)' }} />
        ) : (
          <Square size={12} strokeWidth={1.75} />
        )}
      </button>
      <button
        type="button"
        className={`${styles.btn} ${styles.closeBtn}`}
        onClick={handleClose}
        title="Close"
        aria-label="Close window"
      >
        <X size={14} strokeWidth={1.85} />
      </button>
    </div>
  );
}
