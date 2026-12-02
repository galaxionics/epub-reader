import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { TocItem } from '../../types/reader';
import styles from './TocDrawer.module.css';

interface TocDrawerProps {
  open: boolean;
  items: TocItem[];
  activeHref: string | null;
  onSelect: (href: string) => void;
  onClose: () => void;
}

function stripFragment(href: string): string {
  return href.split('#')[0];
}

function isHrefActive(itemHref: string, activeHref: string | null): boolean {
  if (!itemHref || !activeHref) return false;
  if (itemHref === activeHref) return true;
  return !itemHref.includes('#') && stripFragment(itemHref) === stripFragment(activeHref);
}

function TocBranch({
  items,
  activeHref,
  depth,
  onSelect,
}: {
  items: TocItem[];
  activeHref: string | null;
  depth: number;
  onSelect: (href: string) => void;
}) {
  return (
    <ul className={styles.list}>
      {items.map((item) => {
        const active = isHrefActive(item.href, activeHref);
        return (
          <li key={item.id}>
            <button
              type="button"
              className={`${styles.itemBtn} ${active ? styles.itemActive : ''}`}
              data-toc-active={active ? 'true' : undefined}
              style={{ paddingLeft: `${12 + Math.min(depth, 4) * 16}px` }}
              disabled={!item.href}
              onClick={() => item.href && onSelect(item.href)}
            >
              {item.label}
            </button>
            {item.subitems.length > 0 && (
              <TocBranch
                items={item.subitems}
                activeHref={activeHref}
                depth={depth + 1}
                onSelect={onSelect}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TocDrawer({ open, items, activeHref, onSelect, onClose }: TocDrawerProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !bodyRef.current) return;
    const activeEl = bodyRef.current.querySelector<HTMLElement>('[data-toc-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, activeHref]);

  return (
    <>
      <div
        className={`${styles.backdrop} ${open ? styles.backdropOpen : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`${styles.drawer} ${open ? styles.drawerOpen : ''}`}
        role="dialog"
        aria-label="Table of Contents"
        aria-hidden={!open}
      >
        <div className={styles.header}>
          <h2 className={styles.heading}>Table of Contents</h2>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close Table of Contents"
          >
            <X size={16} />
          </button>
        </div>

        <div ref={bodyRef} className={styles.body}>
          {items.length > 0 ? (
            <TocBranch items={items} activeHref={activeHref} depth={0} onSelect={onSelect} />
          ) : (
            <p className={styles.empty}>This book has no table of contents entries.</p>
          )}
        </div>
      </aside>
    </>
  );
}
