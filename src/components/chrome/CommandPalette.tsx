import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  BarChart3,
  BookOpen,
  Columns2,
  Command,
  Download,
  FileText,
  Highlighter,
  Keyboard,
  Languages,
  List,
  Palette,
  PanelLeft,
  RefreshCw,
  ScrollText,
  Search,
  Sparkles,
  StickyNote,
} from 'lucide-react';
import { ipc } from '../../types/ipc';
import type {
  BookRecord,
  GlobalAiLookupItem,
  GlobalAnnotationItem,
  ShelfRecord,
} from '../../types/library';
import type { LibraryWorkspaceTab, ThemePreset, TocItem } from '../../types/reader';
import { getHighlightColorSpec } from '../../engine/annotations';
import { SPRING_SNAPPY, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import styles from './CommandPalette.module.css';

export interface PaletteEntry {
  id: string;
  group: 'chapters' | 'books' | 'notes' | 'vocab' | 'actions';
  title: string;
  subtitle?: string;
  badge?: string;
  colorDot?: string;
  keywords?: string;
  icon:
    | 'chapter'
    | 'book'
    | 'note'
    | 'vocab'
    | 'theme'
    | 'action'
    | 'search'
    | 'ai'
    | 'stats'
    | 'layout';
  onSelect: () => void;
}

export function flattenTocForPalette(
  items: readonly TocItem[],
  depth = 0,
): Array<{ label: string; href: string; depth: number }> {
  const out: Array<{ label: string; href: string; depth: number }> = [];
  for (const item of items) {
    if (item.href) {
      out.push({ label: item.label, href: item.href, depth });
    }
    if (item.subitems?.length) {
      out.push(...flattenTocForPalette(item.subitems, depth + 1));
    }
  }
  return out;
}

export function matchesPaletteQuery(entry: Pick<PaletteEntry, 'title' | 'subtitle' | 'keywords'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = `${entry.title} ${entry.subtitle ?? ''} ${entry.keywords ?? ''}`.toLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}

const THEME_OPTIONS: Array<{ id: ThemePreset; label: string; swatch: string }> = [
  { id: 'default', label: 'Theme: Default Paper', swatch: '#FFFFFF' },
  { id: 'sepia', label: 'Theme: Warm Sepia', swatch: '#F4ECD8' },
  { id: 'solarized-light', label: 'Theme: Solarized Light', swatch: '#FDF6E3' },
  { id: 'soft-gray', label: 'Theme: Soft Gray', swatch: '#E8EAED' },
  { id: 'forest', label: 'Theme: Forest Mist', swatch: '#ECF3EE' },
  { id: 'dark', label: 'Theme: Graphite Dark', swatch: '#1C1E24' },
  { id: 'nord', label: 'Theme: Nord Night', swatch: '#242933' },
  { id: 'solarized-dark', label: 'Theme: Solarized Dark', swatch: '#002B36' },
  { id: 'oled', label: 'Theme: OLED Pure Ink', swatch: '#090A0D' },
];

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  books: BookRecord[];
  shelves: ShelfRecord[];
  currentBook: BookRecord | null;
  currentToc: TocItem[];
  currentTheme: ThemePreset;
  currentEpubFlow: 'scrolled' | 'paginated';
  tocDocked: boolean;
  onOpenBook: (book: BookRecord) => void;
  onOpenBookAtAnnotation: (book: BookRecord, annotation: GlobalAnnotationItem) => void;
  onOpenBookAtLookup?: (book: BookRecord, lookup: GlobalAiLookupItem) => void;
  onSummarizeSection?: () => void;
  onJumpToHref?: (href: string) => void;
  onJumpToPage?: (page: number) => void;
  onSelectTheme: (theme: ThemePreset) => void;
  onToggleEpubFlow?: () => void;
  onToggleTocDocked?: () => void;
  onNavigateLibraryTab: (tab: LibraryWorkspaceTab) => void;
  onRefreshLibrary: () => void;
  onOpenAiSettings: () => void;
  onToggleReaderSearch?: () => void;
  onToggleBookmark?: () => void;
  onToggleShortcuts?: () => void;
  onExportCurrentNotes?: () => void;
}

export function CommandPalette({
  open,
  onClose,
  books,
  shelves,
  currentBook,
  currentToc,
  currentTheme,
  currentEpubFlow,
  tocDocked,
  onOpenBook,
  onOpenBookAtAnnotation,
  onOpenBookAtLookup,
  onSummarizeSection,
  onJumpToHref,
  onJumpToPage,
  onSelectTheme,
  onToggleEpubFlow,
  onToggleTocDocked,
  onNavigateLibraryTab,
  onRefreshLibrary,
  onOpenAiSettings,
  onToggleReaderSearch,
  onToggleBookmark,
  onToggleShortcuts,
  onExportCurrentNotes,
}: CommandPaletteProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [noteMatches, setNoteMatches] = useState<GlobalAnnotationItem[]>([]);
  const [vocabMatches, setVocabMatches] = useState<GlobalAiLookupItem[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      setNoteMatches([]);
      setVocabMatches([]);
      return;
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Debounced cross-book SQLite annotation & vocabulary search when user types 2+ chars
  useEffect(() => {
    if (!open || !isTauri) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setNoteMatches([]);
      setVocabMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void ipc
        .listAllAnnotations({ query: trimmed, limit: 8 })
        .then((rows) => {
          if (!cancelled) setNoteMatches(rows);
        })
        .catch(() => {});
      void ipc
        .listAiLookups({ query: trimmed, limit: 8 })
        .then((rows) => {
          if (!cancelled) setVocabMatches(rows);
        })
        .catch(() => {});
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, isTauri]);

  const shelfNameById = useMemo(
    () => new Map(shelves.map((s) => [s.id, s.name])),
    [shelves],
  );
  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim();
    const out: PaletteEntry[] = [];

    // 1. Current book chapters / direct page jump
    if (currentBook && onJumpToHref) {
      const numericPage = /^\d+$/.test(q) ? Number.parseInt(q, 10) : null;
      if (numericPage && numericPage >= 1 && onJumpToPage) {
        out.push({
          id: `jump-page-${numericPage}`,
          group: 'chapters',
          title: `Go to ${currentBook.format === 'pdf' ? 'Page' : 'Section'} ${numericPage}`,
          subtitle: currentBook.title,
          badge: 'Jump',
          icon: 'chapter',
          onSelect: () => {
            onJumpToPage(numericPage);
            onClose();
          },
        });
      }

      const flatToc = flattenTocForPalette(currentToc);
      const matchedChapters = flatToc
        .filter((ch) =>
          matchesPaletteQuery({ title: ch.label, subtitle: currentBook.title }, q),
        )
        .slice(0, q ? 12 : 6);
      for (let i = 0; i < matchedChapters.length; i++) {
        const ch = matchedChapters[i];
        out.push({
          id: `toc-${i}-${ch.href}`,
          group: 'chapters',
          title: ch.label,
          subtitle: currentBook.title,
          badge: 'Chapter',
          icon: 'chapter',
          onSelect: () => {
            onJumpToHref(ch.href);
            onClose();
          },
        });
      }
    }

    // 2. Library books
    const matchedBooks = books
      .filter((b) => {
        const shelfName = b.shelfId ? shelfNameById.get(b.shelfId) ?? '' : '';
        const tagNames = (b.tags ?? []).map((t) => `#${t.name} ${t.name}`).join(' ');
        return matchesPaletteQuery(
          {
            title: b.title,
            subtitle: b.author,
            keywords: `${b.format} ${shelfName} ${tagNames}`,
          },
          q,
        );
      })
      .slice(0, q ? 10 : 6);
    for (const book of matchedBooks) {
      const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
      out.push({
        id: `book-${book.id}`,
        group: 'books',
        title: book.title,
        subtitle: book.author || 'Unknown Author',
        badge: `${book.format.toUpperCase()} · ${pct}%`,
        icon: 'book',
        onSelect: () => {
          onOpenBook(book);
          onClose();
        },
      });
    }

    // 3. Cross-book annotations
    for (const note of noteMatches) {
      const targetBook = bookById.get(note.bookId);
      if (!targetBook) continue;
      const spec = getHighlightColorSpec(note.color);
      const primary = note.note || note.quote || note.chapterLabel || 'Bookmark';
      out.push({
        id: `note-${note.id}`,
        group: 'notes',
        title: primary.length > 84 ? `${primary.slice(0, 84)}…` : primary,
        subtitle: `${note.bookTitle}${note.chapterLabel ? ` · ${note.chapterLabel}` : ''}`,
        badge: note.kind === 'bookmark' ? 'Bookmark' : 'Highlight',
        colorDot: spec.swatch,
        icon: 'note',
        onSelect: () => {
          onOpenBookAtAnnotation(targetBook, note);
          onClose();
        },
      });
    }

    // 3b. Cross-book vocabulary & AI lookups
    for (const vocab of vocabMatches) {
      const targetBook = bookById.get(vocab.bookId);
      if (!targetBook) continue;
      const firstMeaningLine =
        vocab.responseText
          .replace(/\r\n?/g, '\n')
          .split('\n')
          .map((l) => l.replace(/\*\*/g, '').trim())
          .find(Boolean) ?? '';
      const titleText = `${vocab.starred ? '★ ' : ''}${vocab.selectedText}`;
      out.push({
        id: `vocab-${vocab.cacheKey}`,
        group: 'vocab',
        title: titleText.length > 72 ? `${titleText.slice(0, 72)}…` : titleText,
        subtitle: `${firstMeaningLine ? `${firstMeaningLine.slice(0, 56)} · ` : ''}${vocab.bookTitle}`,
        badge: vocab.lookupCount >= 2 ? `Vocab · ${vocab.lookupCount}×` : 'Vocab',
        icon: 'vocab',
        onSelect: () => {
          if (onOpenBookAtLookup) {
            onOpenBookAtLookup(targetBook, vocab);
          } else {
            onOpenBook(targetBook);
          }
          onClose();
        },
      });
    }

    // 4. Quick actions & themes
    const actionCandidates: PaletteEntry[] = [];
    if (currentBook) {
      if (onSummarizeSection) {
        actionCandidates.push({
          id: 'act-ai-summary',
          group: 'actions',
          title: 'Summarize Current Chapter / Page with AI',
          subtitle: '0-token cached section guide & interactive follow-ups',
          badge: 'Alt+S',
          keywords: 'ai summary guide chapter abstract 导读 摘要 总结 本章',
          icon: 'ai',
          onSelect: () => {
            onSummarizeSection();
            onClose();
          },
        });
      }
      if (currentBook.format === 'epub' && onToggleEpubFlow) {
        actionCandidates.push({
          id: 'act-toggle-flow',
          group: 'actions',
          title:
            currentEpubFlow === 'paginated'
              ? 'Switch EPUB to Continuous Scroll'
              : 'Switch EPUB to Paginated Book Mode',
          subtitle: 'Remembered independently for this EPUB',
          keywords: 'paginated scroll columns layout flow 翻页 滚动 双栏',
          icon: 'layout',
          onSelect: () => {
            onToggleEpubFlow();
            onClose();
          },
        });
      }
      if (onToggleTocDocked) {
        actionCandidates.push({
          id: 'act-dock-toc',
          group: 'actions',
          title: tocDocked ? 'Undock Contents Sidebar' : 'Dock Contents Sidebar Beside Text',
          subtitle: 'Toggle split-pane layout',
          keywords: 'dock pin sidebar split 分栏 目录 固定',
          icon: 'layout',
          onSelect: () => {
            onToggleTocDocked();
            onClose();
          },
        });
      }
      if (onToggleReaderSearch) {
        actionCandidates.push({
          id: 'act-reader-search',
          group: 'actions',
          title: 'Find in Current Book',
          badge: 'Ctrl+F',
          keywords: 'search find text 搜索 查找',
          icon: 'search',
          onSelect: () => {
            onToggleReaderSearch();
            onClose();
          },
        });
      }
      if (onToggleBookmark) {
        actionCandidates.push({
          id: 'act-bookmark',
          group: 'actions',
          title: 'Toggle Bookmark Here',
          badge: 'Ctrl+D',
          keywords: 'bookmark save 书签',
          icon: 'action',
          onSelect: () => {
            onToggleBookmark();
            onClose();
          },
        });
      }
      if (onExportCurrentNotes) {
        actionCandidates.push({
          id: 'act-export-notes',
          group: 'actions',
          title: 'Export Current Book Notes as Markdown',
          keywords: 'export markdown notes 导出 笔记',
          icon: 'action',
          onSelect: () => {
            onExportCurrentNotes();
            onClose();
          },
        });
      }
      if (onToggleShortcuts) {
        actionCandidates.push({
          id: 'act-shortcuts',
          group: 'actions',
          title: 'Show Keyboard Shortcuts',
          badge: '?',
          keywords: 'help keys hotkeys 快捷键',
          icon: 'action',
          onSelect: () => {
            onToggleShortcuts();
            onClose();
          },
        });
      }
    }

    actionCandidates.push(
      {
        id: 'act-nav-books',
        group: 'actions',
        title: 'Go to Library Bookshelf',
        keywords: 'library bookshelf home 书架 首页',
        icon: 'book',
        onSelect: () => {
          onNavigateLibraryTab('books');
          onClose();
        },
      },
      {
        id: 'act-nav-notes',
        group: 'actions',
        title: 'Open Global Notes & Highlights Hub',
        keywords: 'notes highlights bookmarks export 笔记 高亮',
        icon: 'note',
        onSelect: () => {
          onNavigateLibraryTab('notes');
          onClose();
        },
      },
      {
        id: 'act-nav-vocab',
        group: 'actions',
        title: 'Open Vocabulary & AI Lookups Hub',
        keywords: 'vocab words dictionary lookups anki csv 生词本 查词 单词',
        icon: 'vocab',
        onSelect: () => {
          onNavigateLibraryTab('vocab');
          onClose();
        },
      },
      {
        id: 'act-nav-stats',
        group: 'actions',
        title: 'Open Reading Activity & Stats',
        keywords: 'stats heatmap streak reading time 统计 热力图 时长',
        icon: 'stats',
        onSelect: () => {
          onNavigateLibraryTab('stats');
          onClose();
        },
      },
      {
        id: 'act-ai-settings',
        group: 'actions',
        title: 'AI Translation Settings & Balance',
        keywords: 'ai deepseek translate ollama 翻译 设置',
        icon: 'ai',
        onSelect: () => {
          onOpenAiSettings();
          onClose();
        },
      },
      {
        id: 'act-refresh-lib',
        group: 'actions',
        title: 'Scan & Refresh Library Folders',
        keywords: 'scan sync refresh 刷新 扫描',
        icon: 'action',
        onSelect: () => {
          onRefreshLibrary();
          onClose();
        },
      },
    );

    for (const t of THEME_OPTIONS) {
      actionCandidates.push({
        id: `theme-${t.id}`,
        group: 'actions',
        title: t.label,
        badge: currentTheme === t.id ? 'Active' : undefined,
        colorDot: t.swatch,
        keywords: `theme color dark light mode 主题 夜间 护眼 ${t.id}`,
        icon: 'theme',
        onSelect: () => {
          onSelectTheme(t.id);
          onClose();
        },
      });
    }

    const matchedActions = actionCandidates
      .filter((a) => matchesPaletteQuery(a, q))
      .slice(0, q ? 12 : 7);
    out.push(...matchedActions);

    return out;
  }, [
    query,
    currentBook,
    currentToc,
    books,
    shelfNameById,
    bookById,
    noteMatches,
    vocabMatches,
    currentTheme,
    currentEpubFlow,
    tocDocked,
    onJumpToHref,
    onJumpToPage,
    onOpenBook,
    onOpenBookAtAnnotation,
    onOpenBookAtLookup,
    onSummarizeSection,
    onSelectTheme,
    onToggleEpubFlow,
    onToggleTocDocked,
    onNavigateLibraryTab,
    onRefreshLibrary,
    onOpenAiSettings,
    onToggleReaderSearch,
    onToggleBookmark,
    onToggleShortcuts,
    onExportCurrentNotes,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex((cur) => (entries.length === 0 ? 0 : Math.min(cur, entries.length - 1)));
  }, [entries.length]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  // Capture-phase keyboard guard while Command Palette is open:
  // keeps Escape / ArrowUp / ArrowDown / Enter working even when focus moves off the input,
  // and blocks underlying reader/bookshelf shortcuts from firing behind the modal.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    if (!open) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const list = entriesRef.current;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (list.length > 0) {
          setActiveIndex((cur) => (cur + 1) % list.length);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (list.length > 0) {
          setActiveIndex((cur) => (cur - 1 + list.length) % list.length);
        }
        return;
      }
      if (e.key === 'Enter' && e.target !== inputRef.current) {
        const activeEntry = list[activeIndexRef.current];
        if (activeEntry) {
          e.preventDefault();
          e.stopPropagation();
          activeEntry.onSelect();
        }
        return;
      }
      if (e.target !== inputRef.current) {
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
  }, [open, onClose]);

  const renderIcon = (entry: PaletteEntry) => {
    if (entry.colorDot) {
      return (
        <span
          className={styles.colorDot}
          style={{ backgroundColor: entry.colorDot }}
          aria-hidden="true"
        />
      );
    }
    switch (entry.icon) {
      case 'chapter':
        return <List size={14} />;
      case 'book':
        return <BookOpen size={14} />;
      case 'note':
        return <Highlighter size={14} />;
      case 'vocab':
        return <Languages size={14} />;
      case 'theme':
        return <Palette size={14} />;
      case 'search':
        return <Search size={14} />;
      case 'ai':
        return <Sparkles size={14} />;
      case 'stats':
        return <BarChart3 size={14} />;
      case 'layout':
        return entry.id === 'act-dock-toc' ? (
          <PanelLeft size={14} />
        ) : currentEpubFlow === 'paginated' ? (
          <ScrollText size={14} />
        ) : (
          <Columns2 size={14} />
        );
      default:
        return entry.id === 'act-refresh-lib' ? (
          <RefreshCw size={14} />
        ) : entry.id === 'act-shortcuts' ? (
          <Keyboard size={14} />
        ) : entry.id === 'act-export-notes' ? (
          <Download size={14} />
        ) : entry.id === 'act-nav-notes' ? (
          <StickyNote size={14} />
        ) : (
          <FileText size={14} />
        );
    }
  };

  const groupLabels: Record<PaletteEntry['group'], string> = {
    chapters: 'In Current Book',
    books: 'Library Books',
    notes: 'Highlights & Notes',
    vocab: 'Vocabulary & AI Lookups',
    actions: 'Commands & Themes',
  };

  let lastGroup: PaletteEntry['group'] | null = null;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key="cmd-palette-backdrop"
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: TWEEN_FADE }}
          exit={{ opacity: 0, transition: TWEEN_EXIT }}
          onClick={onClose}
        >
          <m.div
            key="cmd-palette-dialog"
            className={styles.dialog}
            role="dialog"
            aria-label="Command Palette"
            initial={{ opacity: 0, y: -14, scale: 0.965 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, y: -10, scale: 0.97, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.inputRow}>
              <Command size={15} className={styles.searchIcon} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                className={styles.input}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && entries[activeIndex]) {
                    e.preventDefault();
                    entries[activeIndex].onSelect();
                  }
                }}
                placeholder={
                  currentBook
                    ? 'Jump to chapter, page, book, note, or theme...'
                    : 'Search books, notes, themes, or commands...'
                }
                aria-label="Search commands, books, chapters, and notes"
              />
              <kbd className={styles.escBadge}>ESC</kbd>
            </div>

            <div ref={listRef} className={styles.list} role="listbox">
              {entries.length === 0 ? (
                <div className={styles.empty}>No matching books, notes, or commands.</div>
              ) : (
                entries.map((entry, idx) => {
                  const showHeader = entry.group !== lastGroup;
                  lastGroup = entry.group;
                  const active = idx === activeIndex;
                  return (
                    <div key={entry.id}>
                      {showHeader && (
                        <div className={styles.groupHeader}>{groupLabels[entry.group]}</div>
                      )}
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        data-palette-idx={idx}
                        className={`${styles.item} ${active ? styles.itemActive : ''}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={entry.onSelect}
                      >
                        <span className={styles.itemIcon}>{renderIcon(entry)}</span>
                        <span className={styles.itemText}>
                          <span className={styles.itemTitle}>{entry.title}</span>
                          {entry.subtitle && (
                            <span className={styles.itemSub}>{entry.subtitle}</span>
                          )}
                        </span>
                        {entry.badge && <span className={styles.itemBadge}>{entry.badge}</span>}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className={styles.footer}>
              <span>↑↓ Navigate</span>
              <span>↵ Select</span>
              <span>Ctrl+K Toggle</span>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
