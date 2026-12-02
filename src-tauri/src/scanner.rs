use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use uuid::Uuid;
use walkdir::WalkDir;

use crate::db::{now_millis, BookRecord, Database, NewBookInput, ScanSummary, WatchedFolder};
use crate::epub_meta::{extract_metadata_and_cover, validate_epub_file};
use crate::error::{AppError, AppResult};
use crate::pdf_meta::{extract_pdf_metadata, validate_pdf_file};

/// Strip Windows `\\?\` verbatim prefixes after `canonicalize`.
pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc}"));
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

/// Normalize a path that exists on disk using `fs::canonicalize` + verbatim prefix cleanup.
pub fn normalize_existing_path(path: &Path) -> AppResult<String> {
    if !path.exists() {
        return Err(AppError::FileNotFound(path.display().to_string()));
    }
    let canonical = std::fs::canonicalize(path)?;
    let cleaned = strip_verbatim_prefix(&canonical);
    Ok(normalize_lexical_path(&cleaned.to_string_lossy()))
}

/// Pure lexical path normalization (useful for paths that may not exist on disk or unit tests).
pub fn normalize_lexical_path(raw: &str) -> String {
    let trimmed = raw.trim();
    let cleaned = strip_verbatim_prefix(Path::new(trimmed));
    let mut out = PathBuf::new();
    for comp in cleaned.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    let s = out.to_string_lossy().into_owned();
    if cfg!(windows) {
        // Trim trailing backslash unless it's a drive root like "C:\"
        if s.len() > 3 && s.ends_with('\\') {
            return s.trim_end_matches('\\').to_string();
        }
    } else if s.len() > 1 && s.ends_with('/') {
        return s.trim_end_matches('/').to_string();
    }
    s
}

pub fn detect_book_format(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("epub") {
        Some("epub")
    } else if ext.eq_ignore_ascii_case("pdf") {
        Some("pdf")
    } else {
        None
    }
}

pub fn is_supported_book_path(path: &Path) -> bool {
    detect_book_format(path).is_some()
}

fn file_stat(path: &Path) -> AppResult<(i64, i64)> {
    let meta = std::fs::metadata(path)?;
    let size = meta.len() as i64;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    Ok((size, mtime))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UpsertOutcome {
    Added,
    Updated,
    Unchanged,
}

fn extract_book_meta(
    format: &str,
    path: &Path,
    book_id: &str,
    covers_dir: &Path,
) -> AppResult<(String, String, Option<String>)> {
    match format {
        "epub" => {
            let meta = extract_metadata_and_cover(path, book_id, covers_dir)?;
            Ok((meta.title, meta.author, meta.cover_path))
        }
        "pdf" => {
            let meta = extract_pdf_metadata(path)?;
            Ok((meta.title, meta.author, None))
        }
        other => Err(AppError::InvalidInput(format!(
            "Unsupported book format: {other}"
        ))),
    }
}

fn upsert_book_file(
    db: &Database,
    path: &Path,
    covers_dir: &Path,
) -> AppResult<(BookRecord, UpsertOutcome)> {
    if !path.is_file() {
        return Err(AppError::FileNotFound(path.display().to_string()));
    }
    let Some(format) = detect_book_format(path) else {
        return Err(AppError::InvalidInput(format!(
            "Unsupported file extension (expected .epub or .pdf): {}",
            path.display()
        )));
    };

    let normalized_path = normalize_existing_path(path)?;
    let norm_path_ref = Path::new(&normalized_path);
    let (file_size, file_mtime) = file_stat(norm_path_ref)?;

    if let Some(existing) = db.find_book_by_path(&normalized_path)? {
        let cover_missing = existing
            .record
            .cover_path
            .as_deref()
            .map(|p| !Path::new(p).is_file())
            .unwrap_or(false);
        let file_changed = existing.file_size != file_size || existing.file_mtime != file_mtime;
        let status_was_missing = existing.record.status != "ok";
        let format_changed = existing.record.format != format;

        if !file_changed && !status_was_missing && !cover_missing && !format_changed {
            return Ok((existing.record, UpsertOutcome::Unchanged));
        }

        if file_changed || cover_missing || format_changed {
            let (title, author, cover_path) =
                extract_book_meta(format, norm_path_ref, &existing.record.id, covers_dir)?;
            let updated = db.update_book_metadata(
                &existing.record.id,
                format,
                &normalized_path,
                file_size,
                file_mtime,
                &title,
                &author,
                cover_path.as_deref(),
                "ok",
            )?;
            return Ok((updated, UpsertOutcome::Updated));
        }

        // File reappeared with identical size & mtime; simply restore status = 'ok'
        db.set_book_status(&existing.record.id, "ok")?;
        let restored = db
            .get_book(&existing.record.id)?
            .map(|b| b.record)
            .unwrap_or(existing.record);
        return Ok((restored, UpsertOutcome::Updated));
    }

    let book_id = Uuid::new_v4().to_string();
    let (title, author, cover_path) = extract_book_meta(format, norm_path_ref, &book_id, covers_dir)?;
    let record = db.insert_book(&NewBookInput {
        id: book_id,
        format: format.to_string(),
        file_path: normalized_path,
        file_size,
        file_mtime,
        title,
        author,
        cover_path,
        added_at: now_millis(),
    })?;
    Ok((record, UpsertOutcome::Added))
}

/// Recursively scan a single directory for `.epub` and `.pdf` files and upsert them into SQLite.
/// Corrupt or unreadable individual files are skipped so they don't abort a library scan.
pub fn scan_directory(
    db: &Database,
    folder_path: &Path,
    covers_dir: &Path,
) -> AppResult<(usize, usize)> {
    if !folder_path.is_dir() {
        return Ok((0, 0));
    }

    let mut added = 0usize;
    let mut updated = 0usize;

    for entry in WalkDir::new(folder_path).follow_links(true).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_book_path(path) {
            continue;
        }
        match upsert_book_file(db, path, covers_dir) {
            Ok((_, UpsertOutcome::Added)) => added += 1,
            Ok((_, UpsertOutcome::Updated)) => updated += 1,
            Ok((_, UpsertOutcome::Unchanged)) => {}
            Err(err) => {
                eprintln!(
                    "[epub-reader] Skipping invalid/unreadable book during scan ({}): {}",
                    path.display(),
                    err
                );
            }
        }
    }

    Ok((added, updated))
}

/// Add a watched folder (validating it exists as a directory), deduplicate by normalized path,
/// and immediately scan it.
pub fn add_watched_folder_and_scan(
    db: &Database,
    raw_path: &str,
    covers_dir: &Path,
) -> AppResult<WatchedFolder> {
    let dir_path = Path::new(raw_path.trim());
    if !dir_path.exists() {
        return Err(AppError::FileNotFound(raw_path.to_string()));
    }
    if !dir_path.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Path is not a directory: {raw_path}"
        )));
    }

    let normalized = normalize_existing_path(dir_path)?;
    let mut folder = match db.find_watched_folder_by_path(&normalized)? {
        Some(existing) => existing,
        None => db.insert_watched_folder(&Uuid::new_v4().to_string(), &normalized, now_millis())?,
    };

    scan_directory(db, Path::new(&folder.path), covers_dir)?;
    let scanned_at = now_millis();
    db.update_folder_last_scanned(&folder.id, scanned_at)?;
    folder.last_scanned_at = Some(scanned_at);
    Ok(folder)
}

/// Full library refresh: scan all watched folders and verify disk presence of all indexed books.
/// Missing books are marked `status = 'missing'` while preserving `last_cfi` and `progress`.
pub fn scan_library(db: &Database, covers_dir: &Path) -> AppResult<ScanSummary> {
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut marked_missing = 0usize;

    let folders = db.list_watched_folders()?;
    for folder in &folders {
        let folder_path = Path::new(&folder.path);
        if folder_path.is_dir() {
            let (dir_added, dir_updated) = scan_directory(db, folder_path, covers_dir)?;
            added += dir_added;
            updated += dir_updated;
            db.update_folder_last_scanned(&folder.id, now_millis())?;
        }
    }

    let books = db.list_stored_books()?;
    for book in books {
        let path = Path::new(&book.record.file_path);
        if !path.is_file() {
            if book.record.status != "missing" {
                db.set_book_status(&book.record.id, "missing")?;
                marked_missing += 1;
            }
        } else if book.record.status != "ok" {
            // Re-appeared book outside watched folders (e.g. single-file import)
            match upsert_book_file(db, path, covers_dir) {
                Ok((_, UpsertOutcome::Updated)) => updated += 1,
                _ => {
                    db.set_book_status(&book.record.id, "ok")?;
                    updated += 1;
                }
            }
        }
    }

    let total = db.count_books()?;
    Ok(ScanSummary {
        added,
        updated,
        marked_missing,
        total,
    })
}

/// Import one or more individual `.epub` or `.pdf` files (file picker or drag-and-drop).
/// Zero-copy: indexes original paths without copying the files.
pub fn add_book_files(
    db: &Database,
    paths: &[String],
    covers_dir: &Path,
) -> AppResult<Vec<BookRecord>> {
    let mut results = Vec::new();
    let mut seen_ids = HashSet::new();

    for raw in paths {
        let path = Path::new(raw.trim());
        let (record, _) = upsert_book_file(db, path, covers_dir)?;
        if seen_ids.insert(record.id.clone()) {
            results.push(record);
        }
    }

    Ok(results)
}

/// Rebind a `missing` (or moved) book to a new `.epub` or `.pdf` file path while preserving
/// `last_cfi`, `progress`, `added_at`, and `last_opened_at`.
pub fn relocate_book(
    db: &Database,
    book_id: &str,
    new_path: &str,
    covers_dir: &Path,
) -> AppResult<BookRecord> {
    let existing = db
        .get_book(book_id)?
        .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;

    let target = Path::new(new_path.trim());
    if !target.is_file() {
        return Err(AppError::FileNotFound(new_path.to_string()));
    }
    let Some(format) = detect_book_format(target) else {
        return Err(AppError::InvalidInput(format!(
            "Selected file is not an .epub or .pdf: {new_path}"
        )));
    };
    if format == "epub" {
        validate_epub_file(target)?;
    } else {
        validate_pdf_file(target)?;
    }

    let normalized_new = normalize_existing_path(target)?;

    if let Some(owner) = db.find_book_by_path(&normalized_new)? {
        if owner.record.id != existing.record.id {
            return Err(AppError::InvalidInput(format!(
                "The selected file is already in your library under '{}'",
                owner.record.title
            )));
        }
    }

    let norm_ref = Path::new(&normalized_new);
    let (file_size, file_mtime) = file_stat(norm_ref)?;
    let (title, author, cover_path) =
        extract_book_meta(format, norm_ref, &existing.record.id, covers_dir)?;

    db.update_book_metadata(
        &existing.record.id,
        format,
        &normalized_new,
        file_size,
        file_mtime,
        &title,
        &author,
        cover_path.as_deref(),
        "ok",
    )
}

/// Remove a book index record from SQLite and clean up its cached cover thumbnail.
/// NEVER deletes or modifies the original `.epub` file on disk.
pub fn remove_book_and_cover(
    db: &Database,
    book_id: &str,
    covers_dir: &Path,
) -> AppResult<()> {
    let cover_path = db.delete_book(book_id)?;
    if let Some(cp) = cover_path {
        let cover = Path::new(&cp);
        if cover.is_file() {
            // Safety guard: only delete files that live inside covers_dir
            if let (Ok(canon_cover), Ok(canon_dir)) =
                (std::fs::canonicalize(cover), std::fs::canonicalize(covers_dir))
            {
                if canon_cover.starts_with(&canon_dir) {
                    let _ = std::fs::remove_file(&canon_cover);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::epub_meta::test_helpers::{build_epub, CONTAINER_OEBPS};

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("epub_scanner_test_{label}_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_sample_epub(path: &Path, title: &str, author: &str) {
        let opf = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>{title}</dc:title>
    <dc:creator>{author}</dc:creator>
  </metadata>
  <manifest>
    <item id="c" href="cover.png" media-type="image/png" properties="cover-image"/>
  </manifest>
</package>"#
        );
        build_epub(
            path,
            &[
                ("META-INF/container.xml", CONTAINER_OEBPS),
                ("OEBPS/content.opf", opf.as_bytes()),
                ("OEBPS/cover.png", b"\x89PNG\r\n\x1a\nCOVER"),
            ],
        );
    }

    #[test]
    fn lexical_path_normalization_cleans_segments() {
        let p = normalize_lexical_path(r"\\?\C:\Books\sub\..\Demo.epub");
        if cfg!(windows) {
            assert_eq!(p, r"C:\Books\Demo.epub");
        }
    }

    #[test]
    fn recursive_scan_deduplicates_case_insensitively_and_never_copies_epub() {
        let root = temp_dir("scan");
        let library_dir = root.join("library");
        let nested_dir = library_dir.join("tech").join("rust");
        let covers_dir = root.join("covers");
        let book_path = nested_dir.join("RustBook.epub");
        write_sample_epub(&book_path, "The Rust Book", "Steve Klabnik");

        let db = Database::open_in_memory().unwrap();
        let folder =
            add_watched_folder_and_scan(&db, &library_dir.to_string_lossy(), &covers_dir).unwrap();
        assert!(folder.last_scanned_at.is_some());

        let books = db.list_books().unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "The Rust Book");
        assert!(books[0].cover_path.is_some());

        // Zero-copy check: covers_dir should only contain the cover PNG, never a book file
        for entry in std::fs::read_dir(&covers_dir).unwrap().flatten() {
            assert!(!is_supported_book_path(&entry.path()));
        }

        // Re-importing the exact same file with different casing on Windows must not duplicate
        let alt_casing = book_path.to_string_lossy().to_ascii_lowercase();
        let imported = add_book_files(&db, &[alt_casing], &covers_dir).unwrap();
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].id, books[0].id);
        assert_eq!(db.count_books().unwrap(), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn missing_detection_preserves_progress_and_relocate_restores_book() {
        let root = temp_dir("missing_relocate");
        let library_dir = root.join("library");
        let covers_dir = root.join("covers");
        let original = library_dir.join("DeepWork.epub");
        let moved = root.join("moved_folder").join("DeepWork_Renamed.epub");
        write_sample_epub(&original, "Deep Work", "Cal Newport");

        let db = Database::open_in_memory().unwrap();
        add_watched_folder_and_scan(&db, &library_dir.to_string_lossy(), &covers_dir).unwrap();
        let book = db.list_books().unwrap().remove(0);

        // Save reading progress before moving the file
        db.save_reading_progress(&book.id, "epubcfi(/6/8!/4/2/1:0)", 0.35, 123456)
            .unwrap();

        // Move the file out of watched folder
        std::fs::create_dir_all(moved.parent().unwrap()).unwrap();
        std::fs::rename(&original, &moved).unwrap();

        // Refresh library -> marked missing, progress & CFI preserved
        let summary = scan_library(&db, &covers_dir).unwrap();
        assert_eq!(summary.marked_missing, 1);
        assert_eq!(summary.total, 1);

        let missing_book = db.get_book(&book.id).unwrap().unwrap().record;
        assert_eq!(missing_book.status, "missing");
        assert_eq!(
            missing_book.last_cfi.as_deref(),
            Some("epubcfi(/6/8!/4/2/1:0)")
        );
        assert!((missing_book.progress - 0.35).abs() < f64::EPSILON);

        // Relocate book -> restored to 'ok', progress & CFI still preserved
        let relocated =
            relocate_book(&db, &book.id, &moved.to_string_lossy(), &covers_dir).unwrap();
        assert_eq!(relocated.status, "ok");
        assert_eq!(
            relocated.last_cfi.as_deref(),
            Some("epubcfi(/6/8!/4/2/1:0)")
        );
        assert!((relocated.progress - 0.35).abs() < f64::EPSILON);
        assert!(relocated.file_path.ends_with("DeepWork_Renamed.epub"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn remove_book_deletes_cache_but_never_original_epub() {
        let root = temp_dir("remove");
        let covers_dir = root.join("covers");
        let epub = root.join("KeepMe.epub");
        write_sample_epub(&epub, "Keep Me", "Author");

        let db = Database::open_in_memory().unwrap();
        let added = add_book_files(&db, &[epub.to_string_lossy().into_owned()], &covers_dir).unwrap();
        let book = &added[0];
        let cover_path = PathBuf::from(book.cover_path.as_ref().unwrap());
        assert!(cover_path.is_file());

        remove_book_and_cover(&db, &book.id, &covers_dir).unwrap();

        assert_eq!(db.count_books().unwrap(), 0);
        assert!(!cover_path.exists(), "cached cover should be cleaned up");
        assert!(epub.is_file(), "original .epub file must NEVER be deleted");

        let _ = std::fs::remove_dir_all(&root);
    }
}
