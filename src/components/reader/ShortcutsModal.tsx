import { AnimatePresence, m } from 'motion/react';
import { Keyboard, X } from 'lucide-react';
import type { BookFormat } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './ShortcutsModal.module.css';

interface ShortcutsModalProps {
  open: boolean;
  bookFormat: BookFormat;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

export function ShortcutsModal({ open, bookFormat, onClose }: ShortcutsModalProps) {
  const isPdf = bookFormat === 'pdf';

  const groups: ShortcutGroup[] = [
    {
      title: 'Reading & Navigation',
      rows: [
        { keys: ['Space', 'PgDn'], label: 'Scroll down a screen' },
        { keys: ['Shift+Space', 'PgUp'], label: 'Scroll up a screen' },
        { keys: ['↑', '↓'], label: 'Line-by-line smooth scroll' },
        {
          keys: ['←', '→'],
          label: isPdf ? 'Previous / next page' : 'Previous / next page (Paginated) or chapter',
        },
        { keys: ['[', ']'], label: 'Previous / next chapter' },
        { keys: ['Alt+←', 'Alt+→'], label: 'Jump history back / forward (or mouse side buttons)' },
        ...(isPdf
          ? [{ keys: ['Ctrl+G'], label: 'Quick jump to printed or physical page' }]
          : [{ keys: ['Home', 'End'], label: 'Top / bottom of current chapter' }]),
      ],
    },
    {
      title: 'Search, Panels & Zoom',
      rows: [
        { keys: ['Ctrl+K'], label: 'Open global Command Palette (books, chapters, notes, vocab, themes)' },
        { keys: ['Ctrl+F'], label: 'Find in book (Enter / Shift+Enter to step)' },
        { keys: ['Ctrl+D'], label: 'Add or remove bookmark at current position' },
        { keys: ['Alt+T'], label: 'AI context translation (click anywhere outside card to close)' },
        { keys: ['Alt+A'], label: 'Ask AI to explain selected text with context' },
        { keys: ['Alt+S'], label: isPdf ? 'AI section / page guide summary' : 'AI chapter guide summary' },
        { keys: ['Alt+V'], label: 'Toggle side-by-side Split Reference View' },
        { keys: ['F11'], label: 'Toggle native fullscreen immersion mode' },
        { keys: ['T'], label: isPdf ? 'Toggle Contents, Pages, Notes & Vocab' : 'Toggle Contents, Notes & Vocab' },
        { keys: ['S'], label: 'Toggle Appearance & Layout panel' },
        { keys: ['Ctrl++', 'Ctrl+-', 'Ctrl+0'], label: 'Zoom in / zoom out / reset scale' },
        ...(isPdf
          ? [
              { keys: ['Alt+X'], label: 'Area Snapshot to clipboard, note or AI' },
              { keys: ['R', 'Shift+R'], label: 'Rotate current PDF page ±90°' },
              { keys: ['Ctrl+Wheel'], label: 'Smooth anchor zoom with HUD' },
              { keys: ['Ctrl+Shift+C'], label: 'Copy selection & join wrapped lines' },
            ]
          : []),
        { keys: ['?', 'Ctrl+/'], label: 'Show or hide this shortcuts guide' },
        { keys: ['Esc'], label: 'Dismiss active panel or return to Library' },
      ],
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.16 } }}
          exit={{ opacity: 0, transition: { duration: 0.14 } }}
          onClick={onClose}
        >
          <m.div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard Shortcuts"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, y: 8, scale: 0.97, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.header}>
              <div className={styles.titleRow}>
                <Keyboard size={16} aria-hidden="true" />
                <h2 className={styles.title}>Keyboard Shortcuts</h2>
                <span className={styles.formatPill}>{isPdf ? 'PDF' : 'EPUB'}</span>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                title="Close (Esc)"
                aria-label="Close shortcuts guide"
              >
                <X size={16} />
              </button>
            </div>

            <div className={styles.grid}>
              {groups.map((group) => (
                <section key={group.title} className={styles.group}>
                  <h3 className={styles.groupTitle}>{group.title}</h3>
                  <div className={styles.rows}>
                    {group.rows.map((row) => (
                      <div key={row.label} className={styles.row}>
                        <span className={styles.rowLabel}>{row.label}</span>
                        <span className={styles.keys}>
                          {row.keys.map((k) => (
                            <kbd key={k} className={styles.kbd}>
                              {k}
                            </kbd>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
