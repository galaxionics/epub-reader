import type { CSSProperties } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AnimatePresence, m } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderInput,
  FolderSearch,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { BookRecord, ShelfRecord } from '../../types/library';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import { DefaultCover } from './DefaultCover';
import styles from './BookCard.module.css';

interface BookCardProps {
  book: BookRecord;
  shelves: ShelfRecord[];
  isDragging?: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  coverTransitionName?: string;
  enableLayoutAnim?: boolean;
  onOpen: (book: BookRecord) => void;
  onToggleSelect?: (book: BookRecord, shiftKey: boolean) => void;
  onEditInfo: (book: BookRecord) => void;
  onMoveToShelf: (book: BookRecord, shelfId: string | null) => void;
  onRelocate: (book: BookRecord) => void;
  onRemove: (book: BookRecord) => void;
  onDragStartCandidate?: (book: BookRecord, startX: number, startY: number) => void;
}

export const BookCard = memo(function BookCard({
  book,
  shelves,
  isDragging = false,
  selectionMode = false,
  selected = false,
  coverTransitionName,
  enableLayoutAnim = false,
  onOpen,
  onToggleSelect,
  onEditInfo,
  onMoveToShelf,
  onRelocate,
  onRemove,
  onDragStartCandidate,
}: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<'main' | 'move' | 'remove'>('main');
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [book.coverPath]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setMenuView('main');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setMenuView('main');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const isMissing = book.status === 'missing';
  const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
  const progressText =
    book.readingStatus === 'finished'
      ? 'Done'
      : book.lastCfi || pct > 0
        ? `${pct}%`
        : 'New';

  const coverSrc =
    book.coverPath && !imgFailed && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? convertFileSrc(book.coverPath)
      : null;

  const coverStyle = coverTransitionName
    ? ({ viewTransitionName: coverTransitionName } as CSSProperties)
    : undefined;

  return (
    <m.article
      layout={enableLayoutAnim ? 'position' : false}
      transition={SPRING_SNAPPY}
      className={`${styles.card} ${menuOpen ? styles.cardMenuOpen : ''} ${
        isDragging ? styles.cardDragging : ''
      } ${selected ? styles.cardSelected : ''}`}
    >
      <div className={styles.coverStage} ref={menuRef}>
        <button
          type="button"
          className={styles.coverButton}
          style={coverStyle}
          disabled={isMissing && !selectionMode}
          onPointerDown={(e) => {
            if (e.button === 0 && !isMissing && !selectionMode) {
              onDragStartCandidate?.(book, e.clientX, e.clientY);
            }
          }}
          onClick={(e) => {
            if (selectionMode || e.ctrlKey || e.metaKey) {
              e.preventDefault();
              onToggleSelect?.(book, e.shiftKey);
              return;
            }
            onOpen(book);
          }}
          title={
            selectionMode
              ? `Select "${book.title}"`
              : isMissing
                ? `Missing file: ${book.filePath}`
                : `Read "${book.title}"`
          }
        >
          {selectionMode && (
            <span
              className={`${styles.selectCheck} ${selected ? styles.selectCheckActive : ''}`}
              aria-hidden="true"
            >
              {selected && <Check size={12} strokeWidth={2.6} />}
            </span>
          )}
          <div className={`${styles.coverMedia} ${isMissing ? styles.missingDim : ''}`}>
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={book.title}
                className={`${styles.coverImage} ${imgLoaded ? styles.coverImageLoaded : ''}`}
                loading="lazy"
                decoding="async"
                draggable={false}
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgFailed(true)}
              />
            ) : (
              <DefaultCover title={book.title} author={book.author} format={book.format} />
            )}
          </div>

          {isMissing && (
            <span className={styles.missingBadge}>
              <AlertTriangle size={11} /> Missing
            </span>
          )}

          {pct > 0 && !isMissing && (
            <div className={styles.progressTrack} aria-hidden="true">
              <div className={styles.progressFill} style={{ width: `${pct}%` }} />
            </div>
          )}
        </button>

        <button
          type="button"
          className={`${styles.menuTrigger} ${menuOpen || isMissing ? styles.menuTriggerOpen : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((prev) => {
              const next = !prev;
              if (!next) setMenuView('main');
              return next;
            });
          }}
          title="Book options"
          aria-label={`Options for ${book.title}`}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
        >
          <MoreHorizontal size={15} />
        </button>

        <AnimatePresence>
          {menuOpen && (
            <m.div
              className={styles.popoverMenu}
              role="menu"
              initial={{ opacity: 0, scale: 0.94, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SNAPPY }}
              exit={{ opacity: 0, scale: 0.95, y: -3, transition: TWEEN_EXIT }}
              onClick={(e) => e.stopPropagation()}
            >
              {menuView === 'main' && (
                <>
                  {!isMissing && (
                    <button
                      type="button"
                      className={styles.menuItem}
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpen(book);
                      }}
                    >
                      <BookOpen size={13} /> Open Book
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setMenuView('main');
                      onEditInfo(book);
                    }}
                  >
                    <Pencil size={13} /> Edit Info
                  </button>
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    onClick={() => setMenuView('move')}
                  >
                    <FolderInput size={13} />
                    <span>Move to Folder</span>
                    <ChevronRight size={12} style={{ marginLeft: 'auto', opacity: 0.6 }} />
                  </button>
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRelocate(book);
                    }}
                  >
                    <FolderSearch size={13} /> Relocate File
                  </button>
                  <div className={styles.menuDivider} />
                  <button
                    type="button"
                    className={`${styles.menuItem} ${styles.menuItemDanger}`}
                    role="menuitem"
                    onClick={() => setMenuView('remove')}
                  >
                    <Trash2 size={13} /> Remove
                  </button>
                </>
              )}

              {menuView === 'move' && (
                <>
                  <button
                    type="button"
                    className={styles.menuBackBtn}
                    onClick={() => setMenuView('main')}
                  >
                    <ChevronLeft size={12} />
                    <span>Move to Folder</span>
                  </button>
                  <div className={styles.menuDivider} />
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setMenuView('main');
                      onMoveToShelf(book, null);
                    }}
                  >
                    <span>Uncategorized</span>
                    {!book.shelfId && <Check size={12} className={styles.menuCheck} />}
                  </button>
                  {shelves.map((shelf) => (
                    <button
                      key={shelf.id}
                      type="button"
                      className={styles.menuItem}
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setMenuView('main');
                        onMoveToShelf(book, shelf.id);
                      }}
                    >
                      <span
                        className={styles.folderDot}
                        style={{ backgroundColor: shelf.color }}
                      />
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {shelf.name}
                      </span>
                      {book.shelfId === shelf.id && (
                        <Check size={12} className={styles.menuCheck} />
                      )}
                    </button>
                  ))}
                </>
              )}

              {menuView === 'remove' && (
                <div className={styles.menuConfirmWrap}>
                  <p className={styles.menuConfirmText}>
                    Remove from library? Deletes the app copy only; original file is untouched.
                  </p>
                  <div className={styles.menuConfirmActions}>
                    <button
                      type="button"
                      className={styles.confirmBtn}
                      onClick={() => setMenuView('main')}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={`${styles.confirmBtn} ${styles.confirmBtnDanger}`}
                      onClick={() => {
                        setMenuOpen(false);
                        setMenuView('main');
                        onRemove(book);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <div className={styles.meta}>
        <h3 className={styles.title} title={book.title}>
          {book.title}
        </h3>
        <div className={styles.authorRow}>
          <span className={styles.author} title={book.author || 'Unknown Author'}>
            {book.author || 'Unknown Author'}
          </span>
          <span className={styles.progressLabel}>{progressText}</span>
        </div>
      </div>
    </m.article>
  );
});
