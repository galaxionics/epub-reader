import { memo, useEffect, useRef, useState } from 'react';
import { Check, Hash, MoreHorizontal, Trash2, X } from 'lucide-react';
import type { TagRecord } from '../../types/library';
import styles from './TagFilterBar.module.css';

const TAG_SWATCHES = ['#3B82F6', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#64748B'];

interface TagFilterBarProps {
  tags: TagRecord[];
  activeTagIds: string[];
  tagCounts?: Map<string, number>;
  onToggleTag: (tagId: string) => void;
  onClear: () => void;
  onUpdateTag?: (id: string, name: string, color?: string) => Promise<TagRecord | null>;
  onDeleteTag?: (id: string) => Promise<void>;
}

export const TagFilterBar = memo(function TagFilterBar({
  tags,
  activeTagIds,
  tagCounts,
  onToggleTag,
  onClear,
  onUpdateTag,
  onDeleteTag,
}: TagFilterBarProps) {
  const [editingTag, setEditingTag] = useState<TagRecord | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState('#3B82F6');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const openEditor = (tag: TagRecord) => {
    if (!onUpdateTag && !onDeleteTag) return;
    setEditingTag(tag);
    setDraftName(tag.name);
    setDraftColor(tag.color || '#3B82F6');
    setConfirmDelete(false);
    setBusy(false);
  };

  useEffect(() => {
    if (!editingTag) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setEditingTag(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setEditingTag(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [editingTag]);

  if (tags.length === 0) return null;
  const activeSet = new Set(activeTagIds);
  const canManage = Boolean(onUpdateTag || onDeleteTag);

  const handleSave = async () => {
    if (!editingTag || !onUpdateTag || busy) return;
    const clean = draftName.trim().replace(/^#/, '');
    if (!clean) return;
    setBusy(true);
    try {
      const updated = await onUpdateTag(editingTag.id, clean, draftColor);
      if (updated) {
        setEditingTag(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingTag || !onDeleteTag || busy) return;
    setBusy(true);
    try {
      await onDeleteTag(editingTag.id);
      setEditingTag(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.bar} role="group" aria-label="Filter by tags">
      <span className={styles.label}>
        <Hash size={11} />
        Tags
      </span>
      {tags.map((tag) => {
        const active = activeSet.has(tag.id);
        const isEditing = editingTag?.id === tag.id;
        const count = tagCounts?.get(tag.id) ?? 0;
        return (
          <div key={tag.id} className={styles.chipWrap}>
            <button
              type="button"
              className={`${styles.chip} ${active ? styles.chipActive : ''} ${
                canManage ? styles.chipWithManage : ''
              }`}
              aria-pressed={active}
              title={
                canManage
                  ? `Filter by #${tag.name} (${count}) · Right-click to rename or delete`
                  : `Filter by #${tag.name}`
              }
              onClick={() => onToggleTag(tag.id)}
              onContextMenu={(e) => {
                if (!canManage) return;
                e.preventDefault();
                openEditor(tag);
              }}
            >
              <span className={styles.dot} style={{ backgroundColor: tag.color }} />
              <span>{tag.name}</span>
              {count > 0 && <span className={styles.count}>{count}</span>}
            </button>
            {canManage && (
              <button
                type="button"
                className={`${styles.manageBtn} ${isEditing ? styles.manageBtnActive : ''}`}
                title={`Edit or delete #${tag.name}`}
                aria-label={`Edit tag ${tag.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isEditing) setEditingTag(null);
                  else openEditor(tag);
                }}
              >
                <MoreHorizontal size={11} />
              </button>
            )}

            {isEditing && (
              <div
                ref={popoverRef}
                className={styles.popover}
                role="dialog"
                aria-label={`Edit tag ${tag.name}`}
                onClick={(e) => e.stopPropagation()}
              >
                {onUpdateTag && (
                  <>
                    <input
                      ref={inputRef}
                      type="text"
                      className={styles.input}
                      value={draftName}
                      placeholder="Tag name..."
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSave();
                        }
                      }}
                    />
                    <div className={styles.swatchRow} role="radiogroup" aria-label="Tag color">
                      {TAG_SWATCHES.map((swatch) => {
                        const selected = draftColor.toLowerCase() === swatch.toLowerCase();
                        return (
                          <button
                            key={swatch}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            className={`${styles.swatch} ${selected ? styles.swatchActive : ''}`}
                            style={{ backgroundColor: swatch }}
                            onClick={() => setDraftColor(swatch)}
                            aria-label={`Color ${swatch}`}
                          />
                        );
                      })}
                    </div>
                  </>
                )}

                <div className={styles.popoverActions}>
                  {onDeleteTag && (
                    !confirmDelete ? (
                      <button
                        type="button"
                        className={styles.deleteBtn}
                        disabled={busy}
                        onClick={() => setConfirmDelete(true)}
                        title="Delete tag from library"
                      >
                        <Trash2 size={12} />
                        <span>Delete</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`${styles.deleteBtn} ${styles.deleteConfirmBtn}`}
                        disabled={busy}
                        onClick={() => void handleDelete()}
                      >
                        <span>Confirm ({count})</span>
                      </button>
                    )
                  )}

                  {onUpdateTag && (
                    <button
                      type="button"
                      className={styles.saveBtn}
                      disabled={busy || !draftName.trim().replace(/^#/, '')}
                      onClick={() => void handleSave()}
                    >
                      <Check size={12} />
                      <span>Save</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {activeTagIds.length > 0 && (
        <button type="button" className={styles.clearBtn} onClick={onClear}>
          <X size={11} /> Clear
        </button>
      )}
    </div>
  );
});
