import { useEffect, useState } from 'react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import { ArchiveRestore, Download, ShieldCheck, Upload, X } from 'lucide-react';
import { ipc } from '../../types/ipc';
import type { BackupManifest } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './BackupRestoreModal.module.css';

interface BackupRestoreModalProps {
  open: boolean;
  onRestored: () => Promise<void>;
  onClose: () => void;
}

export function BackupRestoreModal({ open, onRestored, onClose }: BackupRestoreModalProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const [tab, setTab] = useState<'backup' | 'restore'>('backup');
  const [tier, setTier] = useState<'lightweight' | 'full'>('lightweight');
  const [includeKeys, setIncludeKeys] = useState(false);
  const [zipPath, setZipPath] = useState<string | null>(null);
  const [manifest, setManifest] = useState<BackupManifest | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setStatusMsg(null);
      setZipPath(null);
      setManifest(null);
      setBusy(false);
    }
  }, [open]);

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

  const handleExportBackup = async () => {
    if (!isTauri || busy) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const defaultName =
      tier === 'full' ? `epub-reader-full-${stamp}.zip` : `epub-reader-data-${stamp}.zip`;
    const targetPath = await saveDialog({
      title: 'Export Library Backup (.zip)',
      defaultPath: defaultName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (!targetPath) return;
    setBusy(true);
    setStatusMsg('Creating backup archive...');
    try {
      const mInfo = await ipc.createLibraryBackup(targetPath, tier, includeKeys);
      setStatusMsg(
        `Backup saved (${mInfo.booksCount} books, ${mInfo.annotationsCount} notes, ${mInfo.vocabCount} vocab, ${mInfo.snippetsCount} snapshots${mInfo.includesApiKeys ? '' : ', API keys excluded'}).`,
      );
    } catch (err) {
      setStatusMsg(`Backup failed: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePickBackupZip = async () => {
    if (!isTauri || busy) return;
    const selected = await openDialog({
      multiple: false,
      title: 'Select EPUB Reader Backup (.zip)',
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (typeof selected !== 'string' || !selected.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const info = await ipc.inspectLibraryBackup(selected);
      setZipPath(selected);
      setManifest(info);
    } catch (err) {
      setZipPath(null);
      setManifest(null);
      setStatusMsg(`Invalid backup file: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!isTauri || !zipPath || busy) return;
    setBusy(true);
    setStatusMsg(restoreMode === 'replace' ? 'Saving .bak & restoring...' : 'Merging library data...');
    try {
      const res = await ipc.restoreLibraryBackup(zipPath, restoreMode);
      await onRestored();
      setStatusMsg(
        `Restore complete (${res.mode}): ${res.booksRestored} books, ${res.annotationsRestored} notes, ${res.vocabRestored} vocab${res.backupDbPath ? '. Safety .bak created.' : '.'}`,
      );
    } catch (err) {
      setStatusMsg(`Restore failed: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.14 } }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          onClick={onClose}
        >
          <m.div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="Library Backup and Restore"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, scale: 0.97, y: 6, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className={styles.header}>
              <div className={styles.titleRow}>
                <ArchiveRestore size={16} />
                <span>Backup & Restore</span>
              </div>
              <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
                <X size={16} />
              </button>
            </header>

            <div className={styles.tabs} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'backup'}
                className={`${styles.tabBtn} ${tab === 'backup' ? styles.tabBtnActive : ''}`}
                onClick={() => setTab('backup')}
              >
                Export Backup
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'restore'}
                className={`${styles.tabBtn} ${tab === 'restore' ? styles.tabBtnActive : ''}`}
                onClick={() => setTab('restore')}
              >
                Restore from ZIP
              </button>
            </div>

            <div className={styles.body}>
              {tab === 'backup' ? (
                <>
                  <div
                    className={`${styles.optionCard} ${tier === 'lightweight' ? styles.optionCardActive : ''}`}
                    onClick={() => setTier('lightweight')}
                    role="radio"
                    aria-checked={tier === 'lightweight'}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && setTier('lightweight')}
                  >
                    <span className={styles.optionTitle}>Lightweight Data Backup (Recommended)</span>
                    <span className={styles.optionDesc}>
                      SQLite library, reading progress, notes, PDF snapshots, tags, vocabulary SRS cards, heatmap & covers.
                    </span>
                  </div>
                  <div
                    className={`${styles.optionCard} ${tier === 'full' ? styles.optionCardActive : ''}`}
                    onClick={() => setTier('full')}
                    role="radio"
                    aria-checked={tier === 'full'}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && setTier('full')}
                  >
                    <span className={styles.optionTitle}>Full Portable Library Package</span>
                    <span className={styles.optionDesc}>
                      Includes everything above plus all managed EPUB & PDF book files for complete PC migration.
                    </span>
                  </div>
                  <label className={styles.checkRow}>
                    <input
                      type="checkbox"
                      checked={includeKeys}
                      onChange={(e) => setIncludeKeys(e.target.checked)}
                    />
                    <ShieldCheck size={14} />
                    <span>Include API keys in backup (unchecked = safe sanitized export)</span>
                  </label>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={busy || !isTauri}
                    onClick={() => void handleExportBackup()}
                  >
                    <Download size={14} />
                    <span>{busy ? 'Working...' : 'Export Backup (.zip)'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={busy || !isTauri}
                    onClick={() => void handlePickBackupZip()}
                  >
                    <Upload size={14} />
                    <span>{zipPath ? 'Choose Another ZIP...' : 'Select Backup Archive (.zip)'}</span>
                  </button>

                  {manifest && (
                    <>
                      <div className={styles.manifestBox}>
                        <strong>
                          {manifest.tier === 'full' ? 'Full Package' : 'Data Backup'} · v{manifest.appVersion}
                        </strong>
                        <div>
                          {manifest.booksCount} books · {manifest.annotationsCount} notes ·{' '}
                          {manifest.vocabCount} vocab · {manifest.tagsCount} tags ·{' '}
                          {manifest.snippetsCount} snapshots
                        </div>
                        <div style={{ opacity: 0.72 }}>
                          Created {new Date(manifest.createdAt).toLocaleString()} ·{' '}
                          {manifest.includesApiKeys ? 'Includes API keys' : 'Sanitized (no API keys)'}
                        </div>
                      </div>

                      <div
                        className={`${styles.optionCard} ${restoreMode === 'merge' ? styles.optionCardActive : ''}`}
                        onClick={() => setRestoreMode('merge')}
                        role="radio"
                        aria-checked={restoreMode === 'merge'}
                        tabIndex={0}
                      >
                        <span className={styles.optionTitle}>Smart Non-Destructive Merge (Recommended)</span>
                        <span className={styles.optionDesc}>
                          Merges missing books, notes, tags & SRS cards while keeping furthest reading progress and local API keys.
                        </span>
                      </div>
                      <div
                        className={`${styles.optionCard} ${restoreMode === 'replace' ? styles.optionCardActive : ''}`}
                        onClick={() => setRestoreMode('replace')}
                        role="radio"
                        aria-checked={restoreMode === 'replace'}
                        tabIndex={0}
                      >
                        <span className={styles.optionTitle}>Clean Replace (Auto .bak Snapshot)</span>
                        <span className={styles.optionDesc}>
                          Saves a local .bak copy of your current database before replacing with the archive.
                        </span>
                      </div>

                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={busy}
                        onClick={() => void handleRestore()}
                      >
                        <ArchiveRestore size={14} />
                        <span>{busy ? 'Restoring...' : 'Start Restore'}</span>
                      </button>
                    </>
                  )}
                </>
              )}

              {statusMsg && <div className={styles.status}>{statusMsg}</div>}
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
