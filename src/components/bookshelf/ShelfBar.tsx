import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { FolderPlus, Pencil, Trash2 } from 'lucide-react';
import type { BookRecord, ShelfRecord } from '../../types/library';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import { SHELF_COLOR_PALETTE, type ShelfFilter } from './bookshelfUtils';
import styles from './ShelfBar.module.css';

interface ShelfBarProps {
  shelves: ShelfRecord[];
  books: BookRecord[];
  activeFilter: ShelfFilter;
  dragHoverShelfId: string | null;
  onSelectFilter: (filter: ShelfFilter) => void;
  onCreateShelf: (name: string, color?: string) => Promise<ShelfRecord | null>;
  onRenameShelf: (id: string, name: string, color?: string) => Promise<ShelfRecord | null>;
  onDeleteShelf: (id: string) => Promise<void>;
}

type EditorState =
  | { mode: 'closed' }
  | { mode: 'create'; name: string; color: string }
  | { mode: 'edit'; shelfId: string; name: string; color: string; confirmDelete: boolean };

export function ShelfBar({
  shelves,
  books,
  activeFilter,
  dragHoverShelfId,
  onSelectFilter,
  onCreateShelf,
  onRenameShelf,
  onDeleteShelf,
}: ShelfBarProps) {
  const [editor, setEditor] = useState<EditorState>({ mode: 'closed' });
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(() => {
    const byShelf = new Map<string, number>();
    let uncategorized = 0;
    for (const book of books) {
      if (book.shelfId) {
        byShelf.set(book.shelfId, (byShelf.get(book.shelfId) ?? 0) + 1);
      } else {
        uncategorized += 1;
      }
    }
    return {
      all: books.length,
      uncategorized,
      byShelf,
    };
  }, [books]);

  useEffect(() => {
    if (editor.mode === 'closed') return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setEditor({ mode: 'closed' });
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setEditor({ mode: 'closed' });
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [editor.mode]);

  const handleSave = async () => {
    if (editor.mode === 'closed' || busy) return;
    const trimmed = editor.name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      if (editor.mode === 'create') {
        const created = await onCreateShelf(trimmed, editor.color);
        if (created) {
          onSelectFilter(created.id);
          setEditor({ mode: 'closed' });
        }
      } else {
        const updated = await onRenameShelf(editor.shelfId, trimmed, editor.color);
        if (updated) {
          setEditor({ mode: 'closed' });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (shelfId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onDeleteShelf(shelfId);
      setEditor({ mode: 'closed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className={styles.barWrap}>
      <div className={styles.pillsScroll} role="tablist" aria-label="Book folders">
        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'all'}
          className={`${styles.pill} ${activeFilter === 'all' ? styles.pillActive : ''}`}
          onClick={() => onSelectFilter('all')}
        >
          <span>All</span>
          <span className={styles.pillCount}>{counts.all}</span>
        </button>

        {shelves.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === 'uncategorized'}
            data-shelf-drop-id="uncategorized"
            className={`${styles.pill} ${
              activeFilter === 'uncategorized' ? styles.pillActive : ''
            } ${dragHoverShelfId === 'uncategorized' ? styles.pillDropTarget : ''}`}
            onClick={() => onSelectFilter('uncategorized')}
            title="Books not assigned to any folder (drop here to unassign)"
          >
            <span>Uncategorized</span>
            <span className={styles.pillCount}>{counts.uncategorized}</span>
          </button>
        )}

        {shelves.map((shelf) => {
          const active = activeFilter === shelf.id;
          const dropActive = dragHoverShelfId === shelf.id;
          const count = counts.byShelf.get(shelf.id) ?? 0;
          return (
            <div
              key={shelf.id}
              className={`${styles.pillWrap} ${active ? styles.pillActiveWrap : ''}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                data-shelf-drop-id={shelf.id}
                className={`${styles.pill} ${active ? styles.pillActive : ''} ${
                  dropActive ? styles.pillDropTarget : ''
                }`}
                onClick={() => onSelectFilter(shelf.id)}
                title={`${shelf.name} (${count})`}
              >
                <span className={styles.colorDot} style={{ backgroundColor: shelf.color }} />
                <span className={styles.pillLabel}>{shelf.name}</span>
                <span className={styles.pillCount}>{count}</span>
                <span
                  role="button"
                  tabIndex={0}
                  className={styles.pillEditBtn}
                  aria-label={`Edit folder ${shelf.name}`}
                  title="Edit folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditor({
                      mode: 'edit',
                      shelfId: shelf.id,
                      name: shelf.name,
                      color: shelf.color,
                      confirmDelete: false,
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditor({
                        mode: 'edit',
                        shelfId: shelf.id,
                        name: shelf.name,
                        color: shelf.color,
                        confirmDelete: false,
                      });
                    }
                  }}
                >
                  <Pencil size={10} />
                </span>
              </button>
            </div>
          );
        })}

        <button
          type="button"
          className={styles.newBtn}
          onClick={() =>
            setEditor((cur) =>
              cur.mode === 'create'
                ? { mode: 'closed' }
                : {
                    mode: 'create',
                    name: '',
                    color: SHELF_COLOR_PALETTE[shelves.length % SHELF_COLOR_PALETTE.length],
                  },
            )
          }
          title="Create a new book folder"
        >
          <FolderPlus size={13} />
          <span>New Folder</span>
        </button>
      </div>

      <AnimatePresence>
        {editor.mode !== 'closed' && (
          <m.div
            className={styles.popover}
            role="dialog"
            aria-label={editor.mode === 'create' ? 'New Book Folder' : 'Edit Book Folder'}
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, y: -4, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <p className={styles.popoverTitle}>
              {editor.mode === 'create' ? 'Create Book Folder' : 'Edit Book Folder'}
            </p>
            <input
              ref={inputRef}
              type="text"
              className={styles.nameInput}
              value={editor.name}
              maxLength={48}
              placeholder="e.g. Systems, AI Papers, Fiction..."
              onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSave();
                }
              }}
            />

            <div className={styles.swatchRow} role="radiogroup" aria-label="Folder color">
              {SHELF_COLOR_PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  role="radio"
                  aria-checked={editor.color === hex}
                  className={`${styles.swatchBtn} ${
                    editor.color === hex ? styles.swatchSelected : ''
                  }`}
                  style={{ backgroundColor: hex }}
                  onClick={() => setEditor({ ...editor, color: hex })}
                  aria-label={`Color ${hex}`}
                />
              ))}
            </div>

            {editor.mode === 'edit' && editor.confirmDelete && (
              <p className={styles.deleteHint}>
                Books in this folder will move to Uncategorized and remain untouched.
              </p>
            )}

            <div className={styles.popoverActions}>
              {editor.mode === 'edit' &&
                (!editor.confirmDelete ? (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    disabled={busy}
                    onClick={() => setEditor({ ...editor, confirmDelete: true })}
                  >
                    <Trash2 size={12} />
                    <span>Delete</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    disabled={busy}
                    onClick={() => void handleDelete(editor.shelfId)}
                  >
                    Confirm Delete
                  </button>
                ))}

              <div className={styles.actionGroup}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => setEditor({ mode: 'closed' })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={busy || !editor.name.trim()}
                  onClick={() => void handleSave()}
                >
                  {editor.mode === 'create' ? 'Create' : 'Save'}
                </button>
              </div>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
