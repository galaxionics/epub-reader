import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Crop,
  Download,
  FolderDown,
  Highlighter,
  Layers,
  List,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ipc } from '../../types/ipc';
import type {
  BookRecord,
  GlobalAnnotationItem,
  MarkdownBundleEntry,
  ShelfRecord,
} from '../../types/library';
import {
  collectSnapshotAssets,
  formatAnnotationsToMarkdown,
  getHighlightColorSpec,
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from '../../engine/annotations';
import type { ForwardedImageClick } from '../../engine/eventBridge';
import { writeTextToClipboard } from '../../engine/pdfTextCopy';
import { ImageLightbox } from '../reader/ImageLightbox';
import styles from './GlobalNotesView.module.css';

type NotesKindFilter = 'all' | 'highlight' | 'snapshot' | 'bookmark';
type NotesGroupMode = 'by-book' | 'timeline';
const NOTES_RENDER_BATCH = 80;

interface GlobalNotesViewProps {
  books: BookRecord[];
  shelves: ShelfRecord[];
  onOpenAnnotation: (book: BookRecord, annotation: GlobalAnnotationItem) => void;
  onNotify: (message: string) => void;
}

export function buildCombinedNotesMarkdown(items: readonly GlobalAnnotationItem[]): string {
  const byBook = new Map<string, GlobalAnnotationItem[]>();
  for (const item of items) {
    const arr = byBook.get(item.bookId);
    if (arr) arr.push(item);
    else byBook.set(item.bookId, [item]);
  }
  const sections: string[] = [
    `# Library Notes & Highlights`,
    '',
    `> Exported ${items.length} ${items.length === 1 ? 'note' : 'notes'} across ${byBook.size} ${byBook.size === 1 ? 'book' : 'books'}.`,
    '',
  ];
  for (const [, bookItems] of byBook) {
    const first = bookItems[0];
    const md = formatAnnotationsToMarkdown(
      {
        title: first.bookTitle,
        author: first.bookAuthor,
        format: first.bookFormat,
      },
      bookItems,
    );
    sections.push('---', '', md.trim(), '');
  }
  return sections.join('\n').trim() + '\n';
}

export function sanitizeExportFilenameBase(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/g, '')
    .slice(0, 64)
    .trim();
  return cleaned || 'book';
}

export function buildPerBookMarkdownBundle(
  items: readonly GlobalAnnotationItem[],
): MarkdownBundleEntry[] {
  const byBook = new Map<string, GlobalAnnotationItem[]>();
  for (const item of items) {
    const arr = byBook.get(item.bookId);
    if (arr) arr.push(item);
    else byBook.set(item.bookId, [item]);
  }
  const titleCounts = new Map<string, number>();
  for (const [, bookItems] of byBook) {
    const key = sanitizeExportFilenameBase(bookItems[0].bookTitle).toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  const usedNames = new Set<string>();
  const entries: MarkdownBundleEntry[] = [];
  for (const [, bookItems] of byBook) {
    const first = bookItems[0];
    const base = sanitizeExportFilenameBase(first.bookTitle);
    const hasCollision = (titleCounts.get(base.toLowerCase()) ?? 0) > 1;
    let candidate = hasCollision
      ? `${base} (${first.bookFormat.toUpperCase()})-notes.md`
      : `${base}-notes.md`;
    if (usedNames.has(candidate.toLowerCase())) {
      const shortId = first.bookId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'copy';
      candidate = `${base} (${first.bookFormat.toUpperCase()}-${shortId})-notes.md`;
    }
    usedNames.add(candidate.toLowerCase());
    const content = formatAnnotationsToMarkdown(
      {
        title: first.bookTitle,
        author: first.bookAuthor,
        format: first.bookFormat,
      },
      bookItems,
    );
    entries.push({
      fileName: candidate,
      content,
    });
  }
  return entries;
}

export function GlobalNotesView({
  books,
  shelves,
  onOpenAnnotation,
  onNotify,
}: GlobalNotesViewProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const [items, setItems] = useState<GlobalAnnotationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [kindFilter, setKindFilter] = useState<NotesKindFilter>('all');
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [shelfFilter, setShelfFilter] = useState<string>('all');
  const [groupMode, setGroupMode] = useState<NotesGroupMode>('by-book');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<ForwardedImageClick | null>(null);
  const [renderLimit, setRenderLimit] = useState(NOTES_RENDER_BATCH);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const loadNotes = useCallback(async () => {
    if (!isTauri) return;
    setLoading(true);
    try {
      const list = await ipc.listAllAnnotations({
        query: deferredQuery.trim() || undefined,
        bookId: bookFilter !== 'all' ? bookFilter : undefined,
        shelfId: shelfFilter !== 'all' ? shelfFilter : undefined,
        kind: kindFilter !== 'all' ? kindFilter : undefined,
        color: colorFilter !== 'all' ? colorFilter : undefined,
        limit: 1000,
      });
      setItems(list);
    } catch (err) {
      console.warn('[GlobalNotesView] Failed to load notes:', err);
    } finally {
      setLoading(false);
    }
  }, [isTauri, deferredQuery, bookFilter, shelfFilter, kindFilter, colorFilter]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    setRenderLimit(NOTES_RENDER_BATCH);
  }, [deferredQuery, bookFilter, shelfFilter, kindFilter, colorFilter, groupMode]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || renderLimit >= items.length || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRenderLimit((cur) => Math.min(items.length, cur + NOTES_RENDER_BATCH));
        }
      },
      { rootMargin: '280px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [renderLimit, items.length]);

  const visibleItems = useMemo(
    () => (items.length > renderLimit ? items.slice(0, renderLimit) : items),
    [items, renderLimit],
  );

  const groupedByBook = useMemo(() => {
    const groups: Array<{ bookId: string; title: string; author: string; format: string; notes: GlobalAnnotationItem[] }> = [];
    const map = new Map<string, (typeof groups)[number]>();
    for (const item of visibleItems) {
      let group = map.get(item.bookId);
      if (!group) {
        group = {
          bookId: item.bookId,
          title: item.bookTitle,
          author: item.bookAuthor,
          format: item.bookFormat,
          notes: [],
        };
        map.set(item.bookId, group);
        groups.push(group);
      }
      group.notes.push(item);
    }
    return groups;
  }, [visibleItems]);

  const handleSaveEdit = async (id: string) => {
    if (!isTauri) return;
    try {
      const updated = await ipc.updateAnnotation(id, { note: noteDraft });
      setItems((cur) =>
        cur.map((item) =>
          item.id === id ? { ...item, note: updated.note, updatedAt: updated.updatedAt } : item,
        ),
      );
      setEditingId(null);
    } catch (err) {
      onNotify(`Failed to update note: ${String(err)}`);
    }
  };

  const handleChangeColor = async (id: string, color: HighlightColor) => {
    if (!isTauri) return;
    try {
      const updated = await ipc.updateAnnotation(id, { color });
      setItems((cur) =>
        cur.map((item) =>
          item.id === id ? { ...item, color: updated.color, updatedAt: updated.updatedAt } : item,
        ),
      );
    } catch (err) {
      onNotify(`Failed to update color: ${String(err)}`);
    }
  };

  const handleDelete = async (id: string) => {
    if (!isTauri) return;
    try {
      await ipc.deleteAnnotation(id);
      setItems((cur) => cur.filter((item) => item.id !== id));
      onNotify('Annotation deleted');
    } catch (err) {
      onNotify(`Failed to delete annotation: ${String(err)}`);
    }
  };

  const handleCopyItem = async (item: GlobalAnnotationItem) => {
    const parts: string[] = [];
    if (item.quote) parts.push(`> ${item.quote}`);
    if (item.note) parts.push(item.note);
    parts.push(`— *${item.bookTitle}*${item.chapterLabel ? ` (${item.chapterLabel})` : ''}`);
    const ok = await writeTextToClipboard(parts.join('\n\n'));
    if (ok) {
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1400);
    }
  };

  const handleExportSingleFile = async () => {
    if (items.length === 0) return;
    const targetPath = await saveDialog({
      title: 'Export All Filtered Notes (Single Markdown)',
      defaultPath: 'library-notes.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!targetPath) return;
    try {
      const md = buildCombinedNotesMarkdown(items);
      const assets = collectSnapshotAssets(items);
      if (assets.length > 0) {
        await ipc.exportMarkdownWithAssets(targetPath, md, assets);
        onNotify(`Exported ${items.length} notes with ${assets.length} snapshot image(s)`);
      } else {
        await ipc.exportMarkdownFile(targetPath, md);
        onNotify(`Exported ${items.length} notes to Markdown`);
      }
    } catch (err) {
      onNotify(`Export failed: ${String(err)}`);
    }
  };

  const handleExportPerBookBundle = async () => {
    if (items.length === 0) return;
    const selectedDir = await openDialog({
      directory: true,
      multiple: false,
      title: 'Choose Folder for Per-Book Markdown Export',
    });
    if (typeof selectedDir !== 'string' || !selectedDir.trim()) return;
    try {
      const bundle = buildPerBookMarkdownBundle(items);
      const assets = collectSnapshotAssets(items);
      const count = await ipc.exportMarkdownBundle(selectedDir, bundle, assets);
      onNotify(
        assets.length > 0
          ? `Exported ${count} book Markdown ${count === 1 ? 'file' : 'files'} + ${assets.length} snapshot(s)`
          : `Exported ${count} book Markdown ${count === 1 ? 'file' : 'files'}`,
      );
    } catch (err) {
      onNotify(`Folder export failed: ${String(err)}`);
    }
  };

  const renderCard = (item: GlobalAnnotationItem, showBookHeader: boolean) => {
    const spec = getHighlightColorSpec(item.color);
    const targetBook = bookById.get(item.bookId);
    const isEditing = editingId === item.id;
    const locBadge = item.chapterLabel
      ? item.chapterLabel
      : item.pageNumber !== null
        ? item.bookFormat === 'pdf'
          ? `Page ${item.pageNumber}`
          : `Section ${item.pageNumber + 1}`
        : '';

    return (
      <article
        key={item.id}
        className={styles.card}
        style={{ '--note-accent': spec.swatch } as React.CSSProperties}
      >
        <div className={styles.cardTop}>
          <div className={styles.cardMeta}>
            <span className={styles.kindTag}>
              {item.kind === 'bookmark' ? (
                <Bookmark size={11} />
              ) : item.kind === 'snapshot' ? (
                <Crop size={11} />
              ) : (
                <Highlighter size={11} />
              )}
              <span>
                {item.kind === 'bookmark'
                  ? 'Bookmark'
                  : item.kind === 'snapshot'
                    ? 'Snapshot'
                    : 'Highlight'}
              </span>
            </span>
            {locBadge && <span className={styles.locText}>{locBadge}</span>}
          </div>

          <div className={styles.cardActions}>
            {(item.kind === 'highlight' || item.kind === 'snapshot') && (
              <div className={styles.colorRow}>
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`${styles.colorMini} ${item.color === c.id ? styles.colorMiniActive : ''}`}
                    style={{ backgroundColor: c.swatch }}
                    onClick={() => void handleChangeColor(item.id, c.id)}
                    title={`Color: ${c.label}`}
                    aria-label={`Set highlight color ${c.label}`}
                  />
                ))}
              </div>
            )}
            <button
              type="button"
              className={styles.iconAction}
              onClick={() => {
                setEditingId(item.id);
                setNoteDraft(item.note);
              }}
              title="Edit note"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className={styles.iconAction}
              onClick={() => void handleCopyItem(item)}
              title="Copy quote & note"
            >
              {copiedId === item.id ? <Check size={12} /> : <Copy size={12} />}
            </button>
            <button
              type="button"
              className={`${styles.iconAction} ${styles.iconDanger}`}
              onClick={() => void handleDelete(item.id)}
              title="Delete annotation"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {item.kind === 'snapshot' && item.imagePath && isTauri && (
          <button
            type="button"
            className={styles.snapshotThumbBtn}
            title="Click to inspect full-size PDF snapshot"
            onClick={() => {
              const src = convertFileSrc(item.imagePath!);
              const caption =
                item.note || item.chapterLabel || `${item.bookTitle} · Snapshot`;
              setLightboxImage({
                src,
                alt: caption,
                caption,
                naturalWidth: 0,
                naturalHeight: 0,
              });
            }}
          >
            <img
              src={convertFileSrc(item.imagePath)}
              alt={item.chapterLabel || 'PDF snapshot'}
              loading="lazy"
              decoding="async"
              className={styles.snapshotThumbImg}
            />
          </button>
        )}

        <button
          type="button"
          className={styles.jumpBody}
          disabled={!targetBook || targetBook.status === 'missing'}
          onClick={() => targetBook && onOpenAnnotation(targetBook, item)}
          title="Jump straight to this passage (preserves your saved reading spot)"
        >
          {item.quote && <blockquote className={styles.quote}>{item.quote}</blockquote>}
          {!isEditing && item.note && <p className={styles.noteText}>{item.note}</p>}
          {!item.quote && !item.note && item.kind !== 'snapshot' && (
            <p className={styles.emptyQuote}>Saved bookmark at {locBadge || 'this position'}</p>
          )}
        </button>

        {isEditing && (
          <div className={styles.editBox}>
            <textarea
              className={styles.editArea}
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Write your thoughts..."
              autoFocus
            />
            <div className={styles.editActions}>
              <button
                type="button"
                className={styles.smallGhostBtn}
                onClick={() => setEditingId(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.smallPrimaryBtn}
                onClick={() => void handleSaveEdit(item.id)}
              >
                Save Note
              </button>
            </div>
          </div>
        )}

        {showBookHeader && (
          <div className={styles.bookFooter}>
            <BookOpen size={12} />
            <span className={styles.bookFooterTitle}>{item.bookTitle}</span>
            {item.bookAuthor && <span className={styles.bookFooterAuthor}>· {item.bookAuthor}</span>}
          </div>
        )}
      </article>
    );
  };

  return (
    <section className={styles.wrap} aria-label="Global Notes & Highlights Hub">
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <Search size={13} className={styles.searchIcon} />
          <input
            type="text"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search quotes, notes, chapters, or books..."
          />
          {query && (
            <button
              type="button"
              className={styles.clearBtn}
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className={styles.filters}>
          <div className={styles.pillGroup} role="tablist" aria-label="Annotation kind">
            {(['all', 'highlight', 'snapshot', 'bookmark'] as NotesKindFilter[]).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kindFilter === k}
                className={`${styles.pillBtn} ${kindFilter === k ? styles.pillBtnActive : ''}`}
                onClick={() => setKindFilter(k)}
              >
                {k === 'all'
                  ? 'All'
                  : k === 'highlight'
                    ? 'Highlights'
                    : k === 'snapshot'
                      ? 'Snapshots'
                      : 'Bookmarks'}
              </button>
            ))}
          </div>

          <div className={styles.colorFilterGroup} aria-label="Filter by color">
            <button
              type="button"
              className={`${styles.colorResetBtn} ${colorFilter === 'all' ? styles.colorResetActive : ''}`}
              onClick={() => setColorFilter('all')}
              title="All colors"
            >
              Any
            </button>
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`${styles.colorFilterDot} ${
                  colorFilter === c.id ? styles.colorFilterDotActive : ''
                }`}
                style={{ backgroundColor: c.swatch }}
                onClick={() => setColorFilter((cur) => (cur === c.id ? 'all' : c.id))}
                title={`Filter ${c.label}`}
                aria-label={`Filter ${c.label}`}
              />
            ))}
          </div>

          <select
            className={styles.select}
            value={shelfFilter}
            onChange={(e) => setShelfFilter(e.target.value)}
            aria-label="Filter by folder"
          >
            <option value="all">All Folders</option>
            <option value="__uncategorized__">Uncategorized</option>
            {shelves.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            className={styles.select}
            value={bookFilter}
            onChange={(e) => setBookFilter(e.target.value)}
            aria-label="Filter by book"
          >
            <option value="all">All Books</option>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.exportRow}>
          <div className={styles.pillGroup} role="group" aria-label="Grouping mode">
            <button
              type="button"
              className={`${styles.pillBtn} ${groupMode === 'by-book' ? styles.pillBtnActive : ''}`}
              onClick={() => setGroupMode('by-book')}
              title="Group by book"
            >
              <Layers size={12} /> By Book
            </button>
            <button
              type="button"
              className={`${styles.pillBtn} ${groupMode === 'timeline' ? styles.pillBtnActive : ''}`}
              onClick={() => setGroupMode('timeline')}
              title="Chronological timeline"
            >
              <List size={12} /> Timeline
            </button>
          </div>

          <button
            type="button"
            className={styles.exportBtn}
            disabled={items.length === 0}
            onClick={() => void handleExportSingleFile()}
            title="Export all filtered notes into one Markdown file"
          >
            <Download size={13} /> Export .md
          </button>

          <button
            type="button"
            className={styles.exportBtn}
            disabled={items.length === 0}
            onClick={() => void handleExportPerBookBundle()}
            title="Export separate Markdown files per book into a folder (Obsidian-friendly)"
          >
            <FolderDown size={13} /> Per-Book Folder
          </button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className={styles.empty}>Loading highlights & bookmarks...</div>
      ) : items.length === 0 ? (
        <div className={styles.empty}>
          <Highlighter size={28} strokeWidth={1.4} className={styles.emptyIcon} />
          <p className={styles.emptyTitle}>No highlights or bookmarks found</p>
          <p className={styles.emptySub}>
            Select text in any EPUB or PDF to highlight in 4 colors, or press Ctrl+D to bookmark a
            page.
          </p>
        </div>
      ) : groupMode === 'by-book' ? (
        <div className={styles.groupList}>
          {groupedByBook.map((group) => (
            <section key={group.bookId} className={styles.bookGroup}>
              <header className={styles.bookGroupHeader}>
                <div className={styles.bookGroupTitleRow}>
                  <h3 className={styles.bookGroupTitle}>{group.title}</h3>
                  <span className={styles.formatBadge}>{group.format.toUpperCase()}</span>
                </div>
                <span className={styles.bookGroupCount}>
                  {group.notes.length} {group.notes.length === 1 ? 'note' : 'notes'}
                </span>
              </header>
              <div className={styles.cardsGrid}>
                {group.notes.map((item) => renderCard(item, false))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className={styles.cardsGrid}>
          {visibleItems.map((item) => renderCard(item, true))}
        </div>
      )}

      {items.length > renderLimit && (
        <div ref={loadMoreRef} className={styles.loadMoreRow}>
          <button
            type="button"
            className={styles.exportBtn}
            onClick={() =>
              setRenderLimit((cur) => Math.min(items.length, cur + NOTES_RENDER_BATCH))
            }
          >
            Showing {visibleItems.length} of {items.length} · Load more
          </button>
        </div>
      )}

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </section>
  );
}
