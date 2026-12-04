import { useEffect } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import { FolderPlus, Trash2, X } from 'lucide-react';
import type { WatchedFolder } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import styles from './FolderManagerModal.module.css';

interface FolderManagerModalProps {
  open: boolean;
  folders: WatchedFolder[];
  scanning: boolean;
  onAddFolder: (path: string) => Promise<void>;
  onRemoveFolder: (id: string) => Promise<void>;
  onClose: () => void;
}

function formatTimestamp(ms: number | null): string {
  if (!ms) return 'Not scanned yet';
  try {
    return `Last scanned ${new Date(ms).toLocaleString()}`;
  } catch {
    return 'Scanned';
  }
}

export function FolderManagerModal({
  open,
  folders,
  scanning,
  onAddFolder,
  onRemoveFolder,
  onClose,
}: FolderManagerModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handlePickFolder = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: 'Select Book Library Folder',
    });
    if (typeof selected === 'string' && selected.trim()) {
      await onAddFolder(selected);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: TWEEN_FADE }}
          exit={{ opacity: 0, transition: TWEEN_EXIT }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="folder-modal-title"
        >
          <m.div
            className={styles.modal}
            initial={{ opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, scale: 0.96, y: 6, transition: TWEEN_EXIT }}
          >
            <header className={styles.header}>
              <h2 id="folder-modal-title" className={styles.title}>
                Watched Library Folders
              </h2>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </header>

            <div className={styles.body}>
              <p className={styles.description}>
                Folders listed here are scanned recursively for <code>.epub</code> and{' '}
                <code>.pdf</code> files. Books are copied into local library storage without modifying
                original files, so you can delete originals anytime.
              </p>

              {folders.length === 0 ? (
                <div className={styles.empty}>No library folders configured yet.</div>
              ) : (
                <ul className={styles.folderList}>
                  {folders.map((folder) => (
                    <li key={folder.id} className={styles.folderItem}>
                      <div className={styles.folderInfo}>
                        <span className={styles.folderPath} title={folder.path}>
                          {folder.path}
                        </span>
                        <span className={styles.folderMeta}>
                          {formatTimestamp(folder.lastScannedAt)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className={styles.removeBtn}
                        onClick={() => void onRemoveFolder(folder.id)}
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <footer className={styles.footer}>
              <p className={styles.footnote}>
                Removing a folder keeps already-imported books and reading progress.
              </p>
              <button
                type="button"
                className={styles.addBtn}
                disabled={scanning}
                onClick={() => void handlePickFolder()}
              >
                <FolderPlus size={15} /> {scanning ? 'Scanning...' : 'Add Folder'}
              </button>
            </footer>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
