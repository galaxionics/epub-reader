use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::{now_millis, Database};
use crate::error::{AppError, AppResult};

pub const BACKUP_MANIFEST_FILE: &str = "backup-manifest.json";
pub const BACKUP_DB_ENTRY: &str = "library.db";
pub const BACKUP_FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format_version: u32,
    pub app_version: String,
    pub tier: String, // "lightweight" | "full"
    pub created_at: i64,
    pub includes_api_keys: bool,
    pub books_count: usize,
    pub annotations_count: usize,
    pub vocab_count: usize,
    pub tags_count: usize,
    pub shelves_count: usize,
    pub has_library_files: bool,
    pub covers_count: usize,
    pub snippets_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSummary {
    pub mode: String, // "merge" | "replace"
    pub books_restored: usize,
    pub annotations_restored: usize,
    pub vocab_restored: usize,
    pub tags_restored: usize,
    pub shelves_restored: usize,
    pub files_copied: usize,
    pub backup_db_path: Option<String>,
}

fn copy_dir_entries_to_zip(
    zip: &mut ZipWriter<File>,
    dir: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> AppResult<usize> {
    if !dir.is_dir() {
        return Ok(0);
    }
    let mut count = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&cur) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            if !p.is_file() {
                continue;
            }
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default();
            if name.ends_with(".tmp") {
                continue;
            }
            let rel = match p.strip_prefix(dir) {
                Ok(r) => r.to_string_lossy().replace('\\', "/"),
                Err(_) => continue,
            };
            let entry_name = format!("{prefix}/{rel}");
            zip.start_file(&entry_name, options)
                .map_err(|e| AppError::IoError(format!("ZIP write error ({entry_name}): {e}")))?;
            let mut f = File::open(&p)?;
            std::io::copy(&mut f, zip)?;
            count += 1;
        }
    }
    Ok(count)
}

fn safe_relative_subpath(raw: &str, prefix: &str) -> Option<PathBuf> {
    let stripped = raw.strip_prefix(prefix)?.trim_start_matches('/');
    if stripped.is_empty() || stripped.contains("..") || stripped.contains(':') {
        return None;
    }
    let mut clean = PathBuf::new();
    for part in stripped.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        clean.push(part);
    }
    if clean.as_os_str().is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn sanitize_backup_db(snapshot_path: &Path, include_api_keys: bool) -> AppResult<(usize, usize, usize, usize, usize)> {
    let conn = Connection::open(snapshot_path)?;
    if !include_api_keys {
        let _ = conn.execute(
            "UPDATE ai_config SET api_key = '', vision_api_key = '' WHERE id = 'default'",
            [],
        );
    }
    let books: i64 = conn
        .query_row("SELECT COUNT(*) FROM books", [], |r| r.get(0))
        .unwrap_or(0);
    let annotations: i64 = conn
        .query_row("SELECT COUNT(*) FROM annotations", [], |r| r.get(0))
        .unwrap_or(0);
    let vocab: i64 = conn
        .query_row("SELECT COUNT(*) FROM ai_cache", [], |r| r.get(0))
        .unwrap_or(0);
    let tags: i64 = conn
        .query_row("SELECT COUNT(*) FROM tags", [], |r| r.get(0))
        .unwrap_or(0);
    let shelves: i64 = conn
        .query_row("SELECT COUNT(*) FROM shelves", [], |r| r.get(0))
        .unwrap_or(0);
    Ok((
        books.max(0) as usize,
        annotations.max(0) as usize,
        vocab.max(0) as usize,
        tags.max(0) as usize,
        shelves.max(0) as usize,
    ))
}

#[allow(clippy::too_many_arguments)]
pub fn create_library_backup(
    db: &Database,
    covers_dir: &Path,
    snippets_dir: &Path,
    library_dir: &Path,
    target_zip_path: &Path,
    tier: &str,
    include_api_keys: bool,
    app_version: &str,
) -> AppResult<BackupManifest> {
    let is_full = match tier {
        "full" => true,
        "lightweight" => false,
        other => {
            return Err(AppError::InvalidInput(format!(
                "Unsupported backup tier '{other}'. Expected 'lightweight' or 'full'."
            )));
        }
    };

    if let Some(parent) = target_zip_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let ts = now_millis();
    let temp_dir = std::env::temp_dir().join(format!("epub-reader-backup-{ts}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir)?;
    let snapshot_db_path = temp_dir.join("library.db");
    let temp_zip_path = target_zip_path.with_extension(format!("zip.{ts}.tmp"));

    let result = (|| -> AppResult<BackupManifest> {
        // 1. Consistent SQLite snapshot via VACUUM INTO
        db.vacuum_into(&snapshot_db_path)?;
        let (books_count, annotations_count, vocab_count, tags_count, shelves_count) =
            sanitize_backup_db(&snapshot_db_path, include_api_keys)?;

        // 2. Stream snapshot DB, covers, snippets, and optional managed library books into ZIP
        let zip_file = File::create(&temp_zip_path)?;
        let mut zip = ZipWriter::new(zip_file);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        zip.start_file(BACKUP_DB_ENTRY, deflated)
            .map_err(|e| AppError::IoError(format!("Failed writing DB into backup ZIP: {e}")))?;
        {
            let mut db_f = File::open(&snapshot_db_path)?;
            std::io::copy(&mut db_f, &mut zip)?;
        }

        let covers_count = copy_dir_entries_to_zip(&mut zip, covers_dir, "covers", stored)?;
        let snippets_count = copy_dir_entries_to_zip(&mut zip, snippets_dir, "snippets", stored)?;
        let has_library_files = if is_full {
            let lib_count = copy_dir_entries_to_zip(&mut zip, library_dir, "library", stored)?;
            lib_count > 0 || books_count == 0
        } else {
            false
        };

        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            app_version: app_version.to_string(),
            tier: if is_full { "full" } else { "lightweight" }.to_string(),
            created_at: ts,
            includes_api_keys: include_api_keys,
            books_count,
            annotations_count,
            vocab_count,
            tags_count,
            shelves_count,
            has_library_files,
            covers_count,
            snippets_count,
        };

        let manifest_json = serde_json::to_vec_pretty(&manifest)
            .map_err(|e| AppError::IoError(format!("Failed serializing backup manifest: {e}")))?;
        zip.start_file(BACKUP_MANIFEST_FILE, deflated)
            .map_err(|e| AppError::IoError(format!("Failed writing manifest to ZIP: {e}")))?;
        zip.write_all(&manifest_json)?;
        zip.finish()
            .map_err(|e| AppError::IoError(format!("Failed finalizing backup ZIP: {e}")))?;

        if target_zip_path.exists() {
            let _ = std::fs::remove_file(target_zip_path);
        }
        std::fs::rename(&temp_zip_path, target_zip_path)?;
        Ok(manifest)
    })();

    let _ = std::fs::remove_dir_all(&temp_dir);
    if result.is_err() {
        let _ = std::fs::remove_file(&temp_zip_path);
    }
    result
}

pub fn inspect_library_backup(zip_path: &Path) -> AppResult<BackupManifest> {
    if !zip_path.is_file() {
        return Err(AppError::FileNotFound(zip_path.display().to_string()));
    }
    let file = File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| AppError::InvalidInput(format!("Invalid backup ZIP archive: {e}")))?;

    if archive.by_name(BACKUP_DB_ENTRY).is_err() {
        return Err(AppError::InvalidInput(
            "Backup archive is missing library.db".to_string(),
        ));
    }

    let mut manifest_entry = archive
        .by_name(BACKUP_MANIFEST_FILE)
        .map_err(|_| AppError::InvalidInput("Backup archive is missing backup-manifest.json".to_string()))?;
    let mut buf = Vec::new();
    manifest_entry.read_to_end(&mut buf)?;
    let manifest: BackupManifest = serde_json::from_slice(&buf)
        .map_err(|e| AppError::InvalidInput(format!("Invalid backup manifest JSON: {e}")))?;
    Ok(manifest)
}

fn extract_zip_prefix(
    archive: &mut ZipArchive<File>,
    prefix: &str,
    dest_dir: &Path,
    overwrite: bool,
) -> AppResult<usize> {
    std::fs::create_dir_all(dest_dir)?;
    let mut copied = 0usize;
    let total = archive.len();
    for i in 0..total {
        let mut entry = match archive.by_index(i) {
            Ok(e) => e,
            Err(_) => continue,
        };
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        let Some(rel) = safe_relative_subpath(&name, prefix) else {
            continue;
        };
        let target = dest_dir.join(rel);
        if !overwrite && target.exists() {
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&target)?;
        std::io::copy(&mut entry, &mut out)?;
        copied += 1;
    }
    Ok(copied)
}

fn remap_asset_filename(raw_path: Option<&str>, target_dir: &Path) -> Option<String> {
    let p = raw_path?.trim();
    if p.is_empty() {
        return None;
    }
    let fname = Path::new(p).file_name()?.to_str()?;
    let candidate = target_dir.join(fname);
    if candidate.is_file() {
        Some(candidate.to_string_lossy().into_owned())
    } else {
        Some(p.to_string())
    }
}

fn table_exists(conn: &Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1",
        params![table],
        |_| Ok(true),
    )
    .unwrap_or(false)
}

fn table_cols(conn: &Connection, table: &str) -> HashSet<String> {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return HashSet::new();
    };
    stmt.query_map([], |r| r.get::<_, String>(1))
        .ok()
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

fn merge_from_snapshot(
    live_db: &mut Database,
    snapshot_db_path: &Path,
    covers_dir: &Path,
    snippets_dir: &Path,
    library_dir: &Path,
) -> AppResult<(usize, usize, usize, usize, usize)> {
    let src = Connection::open(snapshot_db_path)?;
    let dst = live_db.connection_mut();
    let tx = dst.unchecked_transaction()?;

    // 1. Shelves
    let mut shelves_restored = 0usize;
    if table_exists(&src, "shelves") {
        let mut stmt = src.prepare(
            "SELECT id, name, color, sort_order, created_at, updated_at FROM shelves",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (id, name, color, sort_order, created_at, updated_at) in rows {
            shelves_restored += tx.execute(
                "INSERT OR IGNORE INTO shelves (id, name, color, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, name, color, sort_order, created_at, updated_at],
            )?;
        }
    }

    // 2. Tags
    let mut tags_restored = 0usize;
    if table_exists(&src, "tags") {
        let mut stmt = src.prepare("SELECT id, name, color, created_at, updated_at FROM tags")?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (id, name, color, created_at, updated_at) in rows {
            tags_restored += tx.execute(
                "INSERT OR IGNORE INTO tags (id, name, color, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, color, created_at, updated_at],
            )?;
        }
    }

    // 3. Books (smart merge: keep furthest progress or newer reading position)
    let mut books_restored = 0usize;
    if table_exists(&src, "books") {
        let mut stmt = src.prepare(
            "SELECT id, format, file_path, source_path, file_size, file_mtime,
                    title, author, cover_path, status, last_cfi, progress,
                    added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
             FROM books",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, f64>(11)?,
                    r.get::<_, i64>(12)?,
                    r.get::<_, Option<i64>>(13)?,
                    r.get::<_, Option<String>>(14)?,
                    r.get::<_, i64>(15)?,
                    r.get::<_, String>(16)?,
                    r.get::<_, i64>(17)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (
            id,
            format,
            file_path,
            source_path,
            file_size,
            file_mtime,
            title,
            author,
            cover_path,
            status,
            last_cfi,
            progress,
            added_at,
            last_opened_at,
            shelf_id,
            metadata_edited,
            reading_status,
            total_reading_seconds,
        ) in rows
        {
            let remapped_file = remap_asset_filename(Some(&file_path), library_dir)
                .unwrap_or(file_path.clone());
            let remapped_cover = remap_asset_filename(cover_path.as_deref(), covers_dir);
            let final_status = if Path::new(&remapped_file).is_file() {
                "ok"
            } else {
                status.as_str()
            };
            let inserted = tx.execute(
                "INSERT OR IGNORE INTO books (
                    id, format, file_path, source_path, file_size, file_mtime,
                    title, author, cover_path, status, last_cfi, progress,
                    added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
                params![
                    id,
                    format,
                    remapped_file,
                    source_path,
                    file_size,
                    file_mtime,
                    title,
                    author,
                    remapped_cover,
                    final_status,
                    last_cfi,
                    progress,
                    added_at,
                    last_opened_at,
                    shelf_id,
                    metadata_edited,
                    reading_status,
                    total_reading_seconds
                ],
            )?;
            if inserted > 0 {
                books_restored += 1;
            } else {
                // Keep furthest reading progress & max total reading seconds
                tx.execute(
                    "UPDATE books
                     SET last_cfi = CASE WHEN ?2 > progress THEN ?1 ELSE last_cfi END,
                         progress = MAX(progress, ?2),
                         last_opened_at = MAX(COALESCE(last_opened_at, 0), COALESCE(?3, 0)),
                         total_reading_seconds = MAX(total_reading_seconds, ?4),
                         cover_path = COALESCE(cover_path, ?5)
                     WHERE id = ?6",
                    params![
                        last_cfi,
                        progress,
                        last_opened_at,
                        total_reading_seconds,
                        remapped_cover,
                        id
                    ],
                )?;
            }
        }
    }

    // 4. Book tags
    if table_exists(&src, "book_tags") {
        let mut stmt = src.prepare("SELECT book_id, tag_id, created_at FROM book_tags")?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (book_id, tag_id, created_at) in rows {
            let _ = tx.execute(
                "INSERT OR IGNORE INTO book_tags (book_id, tag_id, created_at) VALUES (?1, ?2, ?3)",
                params![book_id, tag_id, created_at],
            );
        }
    }

    // 5. Annotations (including screenshot image_path remapping)
    let mut annotations_restored = 0usize;
    if table_exists(&src, "annotations") {
        let a_cols = table_cols(&src, "annotations");
        let img_expr = if a_cols.contains("image_path") {
            "image_path"
        } else {
            "NULL"
        };
        let mut stmt = src.prepare(&format!(
            "SELECT id, book_id, kind, anchor, page_number, chapter_label, quote, note,
                    color, rects_json, {img_expr}, created_at, updated_at
             FROM annotations"
        ))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, Option<String>>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, i64>(11)?,
                    r.get::<_, i64>(12)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (
            id,
            book_id,
            kind,
            anchor,
            page_number,
            chapter_label,
            quote,
            note,
            color,
            rects_json,
            image_path,
            created_at,
            updated_at,
        ) in rows
        {
            let remapped_img = remap_asset_filename(image_path.as_deref(), snippets_dir);
            annotations_restored += tx.execute(
                "INSERT OR IGNORE INTO annotations (
                    id, book_id, kind, anchor, page_number, chapter_label, quote, note,
                    color, rects_json, image_path, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    id,
                    book_id,
                    kind,
                    anchor,
                    page_number,
                    chapter_label,
                    quote,
                    note,
                    color,
                    rects_json,
                    remapped_img,
                    created_at,
                    updated_at
                ],
            )?;
        }
    }

    // 6. Reading daily logs
    if table_exists(&src, "reading_daily_logs") {
        let mut stmt = src.prepare(
            "SELECT book_id, local_date, seconds_read, sessions_count, updated_at FROM reading_daily_logs",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (book_id, local_date, seconds_read, sessions_count, updated_at) in rows {
            let _ = tx.execute(
                "INSERT INTO reading_daily_logs (book_id, local_date, seconds_read, sessions_count, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(book_id, local_date) DO UPDATE SET
                     seconds_read = MAX(reading_daily_logs.seconds_read, excluded.seconds_read),
                     sessions_count = MAX(reading_daily_logs.sessions_count, excluded.sessions_count),
                     updated_at = MAX(reading_daily_logs.updated_at, excluded.updated_at)",
                params![book_id, local_date, seconds_read, sessions_count, updated_at],
            );
        }
    }

    // 7. AI cache / Vocabulary (including SRS state)
    let mut vocab_restored = 0usize;
    if table_exists(&src, "ai_cache") {
        let c_cols = table_cols(&src, "ai_cache");
        let rep_expr = if c_cols.contains("srs_repetitions") { "srs_repetitions" } else { "0" };
        let int_expr = if c_cols.contains("srs_interval_days") { "srs_interval_days" } else { "0.0" };
        let ef_expr = if c_cols.contains("srs_ease_factor") { "srs_ease_factor" } else { "2.5" };
        let due_expr = if c_cols.contains("srs_due_at") { "srs_due_at" } else { "0" };
        let lr_expr = if c_cols.contains("srs_last_reviewed_at") { "srs_last_reviewed_at" } else { "0" };
        let mut stmt = src.prepare(&format!(
            "SELECT cache_key, book_id, mode, selected_text, response_text, created_at,
                    selection_kind, context_text, anchor, page_number, chapter_label,
                    lookup_count, starred, last_accessed_at,
                    {rep_expr}, {int_expr}, {ef_expr}, {due_expr}, {lr_expr}
             FROM ai_cache"
        ))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, Option<i64>>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, i64>(11)?,
                    r.get::<_, i64>(12)?,
                    r.get::<_, i64>(13)?,
                    r.get::<_, i64>(14)?,
                    r.get::<_, f64>(15)?,
                    r.get::<_, f64>(16)?,
                    r.get::<_, i64>(17)?,
                    r.get::<_, i64>(18)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for (
            cache_key,
            book_id,
            mode,
            selected_text,
            response_text,
            created_at,
            selection_kind,
            context_text,
            anchor,
            page_number,
            chapter_label,
            lookup_count,
            starred,
            last_accessed_at,
            srs_repetitions,
            srs_interval_days,
            srs_ease_factor,
            srs_due_at,
            srs_last_reviewed_at,
        ) in rows
        {
            vocab_restored += tx.execute(
                "INSERT OR IGNORE INTO ai_cache (
                    cache_key, book_id, mode, selected_text, response_text, created_at,
                    selection_kind, context_text, anchor, page_number, chapter_label,
                    lookup_count, starred, last_accessed_at,
                    srs_repetitions, srs_interval_days, srs_ease_factor, srs_due_at, srs_last_reviewed_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
                params![
                    cache_key,
                    book_id,
                    mode,
                    selected_text,
                    response_text,
                    created_at,
                    selection_kind,
                    context_text,
                    anchor,
                    page_number,
                    chapter_label,
                    lookup_count,
                    starred,
                    last_accessed_at,
                    srs_repetitions,
                    srs_interval_days,
                    srs_ease_factor,
                    srs_due_at,
                    srs_last_reviewed_at
                ],
            )?;
        }
    }

    tx.commit()?;
    Ok((
        books_restored,
        annotations_restored,
        vocab_restored,
        tags_restored,
        shelves_restored,
    ))
}

#[allow(clippy::too_many_arguments)]
pub fn restore_library_backup(
    live_db: &mut Database,
    db_path: &Path,
    covers_dir: &Path,
    snippets_dir: &Path,
    library_dir: &Path,
    zip_path: &Path,
    mode: &str,
) -> AppResult<RestoreSummary> {
    if mode != "merge" && mode != "replace" {
        return Err(AppError::InvalidInput(format!(
            "Unsupported restore mode '{mode}'. Expected 'merge' or 'replace'."
        )));
    }
    let manifest = inspect_library_backup(zip_path)?;
    let ts = now_millis();
    let temp_dir = std::env::temp_dir().join(format!("epub-reader-restore-{ts}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir)?;

    let res = (|| -> AppResult<RestoreSummary> {
        let zip_file = File::open(zip_path)?;
        let mut archive = ZipArchive::new(zip_file)
            .map_err(|e| AppError::InvalidInput(format!("Invalid backup ZIP: {e}")))?;

        // Extract library.db to temp dir
        let snapshot_db_path = temp_dir.join("library.db");
        {
            let mut db_entry = archive
                .by_name(BACKUP_DB_ENTRY)
                .map_err(|_| AppError::InvalidInput("Missing library.db inside backup".to_string()))?;
            let mut out = File::create(&snapshot_db_path)?;
            std::io::copy(&mut db_entry, &mut out)?;
        }

        let overwrite_assets = mode == "replace";
        let mut files_copied = 0usize;
        files_copied += extract_zip_prefix(&mut archive, "covers", covers_dir, overwrite_assets)?;
        files_copied += extract_zip_prefix(&mut archive, "snippets", snippets_dir, overwrite_assets)?;
        if manifest.has_library_files {
            files_copied += extract_zip_prefix(&mut archive, "library", library_dir, overwrite_assets)?;
        }

        if mode == "merge" {
            let (books_restored, annotations_restored, vocab_restored, tags_restored, shelves_restored) =
                merge_from_snapshot(live_db, &snapshot_db_path, covers_dir, snippets_dir, library_dir)?;
            Ok(RestoreSummary {
                mode: "merge".to_string(),
                books_restored,
                annotations_restored,
                vocab_restored,
                tags_restored,
                shelves_restored,
                files_copied,
                backup_db_path: None,
            })
        } else {
            // Preserve local API keys if the incoming backup was sanitized
            let prev_api_keys = live_db.get_ai_config().ok();

            // Safety `.bak` snapshot of current DB before replacing
            let bak_path = db_path.with_file_name(format!("library.db.pre-restore-{ts}.bak"));
            let _ = live_db.vacuum_into(&bak_path);

            // Drop the live SQLite connection BEFORE overwriting db_path on Windows
            // (SQLite holds a memory-mapped section when PRAGMA mmap_size > 0 -> OS error 1224).
            let placeholder = Database::open_in_memory()?;
            let old_conn = std::mem::replace(live_db, placeholder);
            drop(old_conn);

            // Clean stale WAL/SHM files from previous DB instance if present
            let _ = std::fs::remove_file(db_path.with_file_name("library.db-wal"));
            let _ = std::fs::remove_file(db_path.with_file_name("library.db-shm"));
            if let Err(copy_err) = std::fs::copy(&snapshot_db_path, db_path) {
                if let Ok(restored_old) = Database::open(db_path) {
                    *live_db = restored_old;
                }
                return Err(copy_err.into());
            }

            let reopened = match Database::open(db_path) {
                Ok(db) => db,
                Err(open_err) => {
                    if bak_path.is_file() {
                        let _ = std::fs::copy(&bak_path, db_path);
                        if let Ok(rolled_back) = Database::open(db_path) {
                            *live_db = rolled_back;
                        }
                    }
                    return Err(open_err);
                }
            };
            // Remap book / cover / snippet absolute paths to this machine's app directories
            reopened.remap_managed_paths(covers_dir, snippets_dir, library_dir)?;
            // Keep existing API keys when restoring a sanitized backup
            if !manifest.includes_api_keys {
                if let Some(prev) = prev_api_keys {
                    let cur = reopened.get_ai_config().ok();
                    let next_key = cur
                        .as_ref()
                        .filter(|c| !c.api_key.is_empty())
                        .map(|c| c.api_key.clone())
                        .unwrap_or(prev.api_key);
                    let next_vkey = cur
                        .as_ref()
                        .filter(|c| !c.vision_api_key.is_empty())
                        .map(|c| c.vision_api_key.clone())
                        .unwrap_or(prev.vision_api_key);
                    if !next_key.is_empty() || !next_vkey.is_empty() {
                        let _ = reopened.update_ai_config(&crate::db::AiConfigPatch {
                            api_key: Some(next_key),
                            vision_api_key: Some(next_vkey),
                            ..Default::default()
                        });
                    }
                }
            }

            *live_db = reopened;
            Ok(RestoreSummary {
                mode: "replace".to_string(),
                books_restored: manifest.books_count,
                annotations_restored: manifest.annotations_count,
                vocab_restored: manifest.vocab_count,
                tags_restored: manifest.tags_count,
                shelves_restored: manifest.shelves_count,
                files_copied,
                backup_db_path: Some(bak_path.to_string_lossy().into_owned()),
            })
        }
    })();

    let _ = std::fs::remove_dir_all(&temp_dir);
    res
}
