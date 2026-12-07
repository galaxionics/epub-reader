#[cfg(test)]
use std::fs::File;
#[cfg(test)]
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::ipc::Response;
use tauri::{AppHandle, State};

const MAX_RANGE_READ_BYTES: u64 = 8 * 1024 * 1024;
const MAX_COVER_CACHE_BYTES: usize = 2 * 1024 * 1024;
const MAX_CUSTOM_COVER_BYTES: usize = 5 * 1024 * 1024;

use crate::ai::{
    build_shared_http_client, check_ai_balance_and_connection, run_ai_stream, AiBalanceResult,
    AiStreamRegistry, AiStreamRequest,
};
use crate::db::{
    now_millis, AiConfig, AiConfigPatch, AiUsageStats, AnnotationPatch, AnnotationRecord,
    BookInfoPatch, BookRecord, Database, NewAnnotationInput, ReaderSettings, ScanSummary,
    SettingsPatch, ShelfRecord, WatchedFolder,
};
use crate::error::{AppError, AppResult};
use crate::file_assoc::{
    get_shell_integration_status as query_shell_integration_status,
    set_shell_integration as update_shell_integration, ShellIntegrationStatus,
};
use crate::file_cache::{read_file_range_at, BookFileHandleCache};
use crate::scanner::{self, ImportDroppedSummary};

pub struct AppState {
    pub db: Arc<Mutex<Database>>,
    pub covers_dir: PathBuf,
    pub library_dir: PathBuf,
    pub file_cache: Arc<BookFileHandleCache>,
    pub http_client: reqwest::Client,
    pub ai_streams: Arc<AiStreamRegistry>,
    pub pending_open_paths: Mutex<Vec<String>>,
}

impl AppState {
    pub fn new(db: Database, covers_dir: PathBuf, library_dir: PathBuf) -> Self {
        Self {
            db: Arc::new(Mutex::new(db)),
            covers_dir,
            library_dir,
            file_cache: Arc::new(BookFileHandleCache::default()),
            http_client: build_shared_http_client(),
            ai_streams: Arc::new(AiStreamRegistry::default()),
            pending_open_paths: Mutex::new(Vec::new()),
        }
    }

    pub fn push_pending_open_paths(&self, paths: Vec<String>) {
        if paths.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.pending_open_paths.lock() {
            for p in paths {
                if !guard.iter().any(|existing| {
                    if cfg!(windows) {
                        existing.eq_ignore_ascii_case(&p)
                    } else {
                        existing == &p
                    }
                }) {
                    guard.push(p);
                }
            }
        }
    }

    pub fn take_pending_open_paths(&self) -> Vec<String> {
        match self.pending_open_paths.lock() {
            Ok(mut guard) => std::mem::take(&mut *guard),
            Err(_) => Vec::new(),
        }
    }
}

fn lock_db(db: &Mutex<Database>) -> AppResult<std::sync::MutexGuard<'_, Database>> {
    db.lock()
        .map_err(|_| AppError::DbError("Database mutex poisoned".to_string()))
}

/// Core logic for `read_epub_bytes`: verifies DB record and file presence,
/// reads raw bytes without holding the DB lock during file I/O, marks the book
/// `'missing'` if the file vanished, and updates `last_opened_at` on success.
pub fn read_epub_bytes_core(db: &Mutex<Database>, book_id: &str) -> AppResult<Vec<u8>> {
    let file_path = {
        let guard = lock_db(db)?;
        let stored = guard
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
        stored.record.file_path
    };

    let path = Path::new(&file_path);
    if !path.is_file() {
        let guard = lock_db(db)?;
        let _ = guard.set_book_status(book_id, "missing");
        return Err(AppError::FileNotFound(file_path));
    }

    let bytes = std::fs::read(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            if let Ok(guard) = lock_db(db) {
                let _ = guard.set_book_status(book_id, "missing");
            }
            AppError::FileNotFound(file_path.clone())
        } else {
            AppError::IoError(format!("Failed to read {file_path}: {e}"))
        }
    })?;

    {
        let guard = lock_db(db)?;
        guard.touch_book_opened(book_id, now_millis())?;
    }

    Ok(bytes)
}

/// Validates a book file exists on disk, touches `last_opened_at`, and returns its byte length
/// without reading file contents into memory (used for streaming large PDFs via RangeTransport).
pub fn get_book_file_size_core(db: &Mutex<Database>, book_id: &str) -> AppResult<u64> {
    let file_path = {
        let guard = lock_db(db)?;
        let stored = guard
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
        stored.record.file_path
    };

    let path = Path::new(&file_path);
    if !path.is_file() {
        let guard = lock_db(db)?;
        let _ = guard.set_book_status(book_id, "missing");
        return Err(AppError::FileNotFound(file_path));
    }

    let len = std::fs::metadata(path)
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                if let Ok(guard) = lock_db(db) {
                    let _ = guard.set_book_status(book_id, "missing");
                }
                AppError::FileNotFound(file_path.clone())
            } else {
                AppError::IoError(format!("Failed to stat {file_path}: {e}"))
            }
        })?
        .len();

    {
        let guard = lock_db(db)?;
        guard.touch_book_opened(book_id, now_millis())?;
    }

    Ok(len)
}

/// Zero-copy random-access byte range read from an indexed local book file.
#[cfg(test)]
pub fn read_book_range_core(
    db: &Mutex<Database>,
    book_id: &str,
    offset: u64,
    length: u64,
) -> AppResult<Vec<u8>> {
    let file_path = {
        let guard = lock_db(db)?;
        let stored = guard
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
        stored.record.file_path
    };

    let path = Path::new(&file_path);
    if !path.is_file() {
        let guard = lock_db(db)?;
        let _ = guard.set_book_status(book_id, "missing");
        return Err(AppError::FileNotFound(file_path));
    }

    let clamped_len = length.min(MAX_RANGE_READ_BYTES);
    if clamped_len == 0 {
        return Ok(Vec::new());
    }

    let mut file = File::open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            if let Ok(guard) = lock_db(db) {
                let _ = guard.set_book_status(book_id, "missing");
            }
            AppError::FileNotFound(file_path.clone())
        } else {
            AppError::IoError(format!("Failed to open {file_path}: {e}"))
        }
    })?;

    let file_len = file.metadata()?.len();
    if offset >= file_len {
        return Ok(Vec::new());
    }

    let to_read = clamped_len.min(file_len - offset) as usize;
    file.seek(SeekFrom::Start(offset))?;
    let mut buf = vec![0u8; to_read];
    let mut total_read = 0usize;
    while total_read < to_read {
        let n = file.read(&mut buf[total_read..])?;
        if n == 0 {
            break;
        }
        total_read += n;
    }
    buf.truncate(total_read);
    Ok(buf)
}

/// Fast-path cached positional range read: zero SQLite lock and zero `File::open` on cache hit,
/// using stateless OS positional reads (`seek_read` / `read_at`) for lock-free concurrent chunks.
pub fn read_book_range_cached(
    db: &Mutex<Database>,
    file_cache: &BookFileHandleCache,
    book_id: &str,
    offset: u64,
    length: u64,
) -> AppResult<Vec<u8>> {
    let clamped_len = length.min(MAX_RANGE_READ_BYTES);
    if clamped_len == 0 {
        return Ok(Vec::new());
    }

    let handle = match file_cache.get(book_id) {
        Some(cached) => cached,
        None => {
            let file_path = {
                let guard = lock_db(db)?;
                let stored = guard
                    .get_book(book_id)?
                    .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
                stored.record.file_path
            };
            let path = Path::new(&file_path);
            if !path.is_file() {
                let guard = lock_db(db)?;
                let _ = guard.set_book_status(book_id, "missing");
                return Err(AppError::FileNotFound(file_path));
            }
            file_cache.open_and_cache(book_id, &file_path).map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    if let Ok(guard) = lock_db(db) {
                        let _ = guard.set_book_status(book_id, "missing");
                    }
                    AppError::FileNotFound(file_path.clone())
                } else {
                    AppError::IoError(format!("Failed to open {file_path}: {e}"))
                }
            })?
        }
    };

    if offset >= handle.file_len {
        return Ok(Vec::new());
    }
    let to_read = clamped_len.min(handle.file_len - offset) as usize;
    read_file_range_at(&handle.file, offset, to_read).map_err(|e| {
        file_cache.invalidate(book_id);
        AppError::IoError(format!("Failed reading range from {}: {e}", handle.file_path))
    })
}

/// Persists a rendered thumbnail cover (e.g. PDF page 1) into `$APPCACHE/covers/` and updates
/// `books.cover_path` without ever modifying the original book file.
pub fn save_book_cover_core(
    db: &Mutex<Database>,
    covers_dir: &Path,
    book_id: &str,
    bytes: &[u8],
    ext: Option<&str>,
) -> AppResult<String> {
    if bytes.is_empty() || bytes.len() > MAX_COVER_CACHE_BYTES {
        return Err(AppError::InvalidInput(format!(
            "Cover thumbnail size out of range ({} bytes)",
            bytes.len()
        )));
    }

    let safe_ext = match ext.unwrap_or("jpg").to_ascii_lowercase().as_str() {
        "webp" => "webp",
        "png" => "png",
        "jpg" | "jpeg" => "jpg",
        other => {
            return Err(AppError::InvalidInput(format!(
                "Unsupported cover format: {other}"
            )))
        }
    };

    // Sanitize book_id so it cannot traverse outside covers_dir
    if book_id.is_empty()
        || !book_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::InvalidInput(format!("Invalid book id: {book_id}")));
    }

    {
        let guard = lock_db(db)?;
        if guard.get_book(book_id)?.is_none() {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
    }

    std::fs::create_dir_all(covers_dir)?;
    let cover_path = covers_dir.join(format!("{book_id}.{safe_ext}"));
    let tmp_path = covers_dir.join(format!("{book_id}.{safe_ext}.tmp"));
    std::fs::write(&tmp_path, bytes)?;
    std::fs::rename(&tmp_path, &cover_path)?;

    let cover_str = cover_path.to_string_lossy().into_owned();
    {
        let guard = lock_db(db)?;
        guard.set_book_cover_path(book_id, &cover_str)?;
    }

    Ok(cover_str)
}

fn validate_book_id_for_filename(book_id: &str) -> AppResult<()> {
    if book_id.is_empty()
        || !book_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::InvalidInput(format!("Invalid book id: {book_id}")));
    }
    Ok(())
}

pub fn set_book_cover_from_file_core(
    db: &Mutex<Database>,
    covers_dir: &Path,
    book_id: &str,
    image_path: &str,
) -> AppResult<BookRecord> {
    validate_book_id_for_filename(book_id)?;
    let src = Path::new(image_path.trim());
    if !src.is_file() {
        return Err(AppError::FileNotFound(image_path.to_string()));
    }
    let ext_raw = src
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let safe_ext = match ext_raw.as_str() {
        "jpg" | "jpeg" => "jpg",
        "png" => "png",
        "webp" => "webp",
        _ => {
            return Err(AppError::InvalidInput(
                "Cover image must be JPG, PNG, or WebP".to_string(),
            ))
        }
    };

    let meta_len = std::fs::metadata(src)?.len() as usize;
    if meta_len == 0 || meta_len > MAX_CUSTOM_COVER_BYTES {
        return Err(AppError::InvalidInput(format!(
            "Cover image must be under {} MB",
            MAX_CUSTOM_COVER_BYTES / (1024 * 1024)
        )));
    }
    let bytes = std::fs::read(src)?;

    let old_cover = {
        let guard = lock_db(db)?;
        let stored = guard
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
        stored.record.cover_path
    };

    std::fs::create_dir_all(covers_dir)?;
    let versioned_name = format!("{book_id}-{}.{safe_ext}", now_millis());
    let cover_path = covers_dir.join(&versioned_name);
    let tmp_path = covers_dir.join(format!("{versioned_name}.tmp"));
    std::fs::write(&tmp_path, &bytes)?;
    std::fs::rename(&tmp_path, &cover_path)?;

    let cover_str = cover_path.to_string_lossy().into_owned();
    let updated = {
        let guard = lock_db(db)?;
        guard.set_book_custom_cover(book_id, Some(&cover_str))?
    };

    if let Some(old) = old_cover {
        let old_path = Path::new(&old);
        if old_path != cover_path && old_path.is_file() && scanner::is_path_within(old_path, covers_dir) {
            let _ = std::fs::remove_file(old_path);
        }
    }

    Ok(updated)
}

pub fn clear_book_cover_core(
    db: &Mutex<Database>,
    covers_dir: &Path,
    book_id: &str,
) -> AppResult<BookRecord> {
    let old_cover = {
        let guard = lock_db(db)?;
        let stored = guard
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
        stored.record.cover_path
    };

    let updated = {
        let guard = lock_db(db)?;
        guard.set_book_custom_cover(book_id, None)?
    };

    if let Some(old) = old_cover {
        let old_path = Path::new(&old);
        if old_path.is_file() && scanner::is_path_within(old_path, covers_dir) {
            let _ = std::fs::remove_file(old_path);
        }
    }

    Ok(updated)
}

pub fn export_markdown_file_core(target_path: &str, content: &str) -> AppResult<()> {
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Export path cannot be empty".to_string()));
    }
    let target = Path::new(trimmed);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let tmp_name = format!(
        ".{}.{}.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("notes.md"),
        now_millis()
    );
    let tmp = target.with_file_name(tmp_name);
    if let Err(err) = std::fs::write(&tmp, content.as_bytes()) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err.into());
    }
    if let Err(err) = std::fs::rename(&tmp, target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

#[tauri::command]
pub fn list_books(state: State<'_, AppState>) -> AppResult<Vec<BookRecord>> {
    let guard = lock_db(&state.db)?;
    guard.list_books()
}

#[tauri::command]
pub async fn add_watched_folder(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<WatchedFolder> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::add_watched_folder_and_scan_concurrent(
            &db,
            &path,
            &covers_dir,
            &library_dir,
            Some(&file_cache),
        )
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn remove_watched_folder(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let guard = lock_db(&state.db)?;
    guard.remove_watched_folder(&id)
}

#[tauri::command]
pub fn list_watched_folders(state: State<'_, AppState>) -> AppResult<Vec<WatchedFolder>> {
    let guard = lock_db(&state.db)?;
    guard.list_watched_folders()
}

#[tauri::command]
pub async fn scan_library(state: State<'_, AppState>) -> AppResult<ScanSummary> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::scan_library_concurrent(&db, &covers_dir, &library_dir, Some(&file_cache))
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn add_book_files(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<Vec<BookRecord>> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::add_book_files_concurrent(
            &db,
            &paths,
            &covers_dir,
            &library_dir,
            Some(&file_cache),
        )
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn import_dropped_paths(
    state: State<'_, AppState>,
    paths: Vec<String>,
    shelf_id: Option<String>,
) -> AppResult<ImportDroppedSummary> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::import_dropped_paths_concurrent(
            &db,
            &paths,
            &covers_dir,
            &library_dir,
            Some(&file_cache),
            shelf_id.as_deref(),
        )
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn update_book_info(
    state: State<'_, AppState>,
    book_id: String,
    patch: BookInfoPatch,
) -> AppResult<BookRecord> {
    let guard = lock_db(&state.db)?;
    guard.update_book_info(&book_id, &patch)
}

#[tauri::command]
pub async fn set_book_cover_from_file(
    state: State<'_, AppState>,
    book_id: String,
    image_path: String,
) -> AppResult<BookRecord> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        set_book_cover_from_file_core(&db, &covers_dir, &book_id, &image_path)
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn clear_book_cover(state: State<'_, AppState>, book_id: String) -> AppResult<BookRecord> {
    clear_book_cover_core(&state.db, &state.covers_dir, &book_id)
}

#[tauri::command]
pub fn list_shelves(state: State<'_, AppState>) -> AppResult<Vec<ShelfRecord>> {
    let guard = lock_db(&state.db)?;
    guard.list_shelves()
}

#[tauri::command]
pub fn create_shelf(
    state: State<'_, AppState>,
    name: String,
    color: Option<String>,
) -> AppResult<ShelfRecord> {
    let guard = lock_db(&state.db)?;
    guard.create_shelf(&name, color.as_deref())
}

#[tauri::command]
pub fn rename_shelf(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: Option<String>,
) -> AppResult<ShelfRecord> {
    let guard = lock_db(&state.db)?;
    guard.rename_shelf(&id, &name, color.as_deref())
}

#[tauri::command]
pub fn delete_shelf(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let guard = lock_db(&state.db)?;
    guard.delete_shelf(&id)
}

#[tauri::command]
pub fn move_books_to_shelf(
    state: State<'_, AppState>,
    book_ids: Vec<String>,
    shelf_id: Option<String>,
) -> AppResult<usize> {
    let guard = lock_db(&state.db)?;
    guard.move_books_to_shelf(&book_ids, shelf_id.as_deref())
}

#[tauri::command]
pub fn list_annotations(
    state: State<'_, AppState>,
    book_id: String,
) -> AppResult<Vec<AnnotationRecord>> {
    let guard = lock_db(&state.db)?;
    guard.list_annotations(&book_id)
}

#[tauri::command]
pub fn create_annotation(
    state: State<'_, AppState>,
    input: NewAnnotationInput,
) -> AppResult<AnnotationRecord> {
    let guard = lock_db(&state.db)?;
    guard.create_annotation(&input)
}

#[tauri::command]
pub fn update_annotation(
    state: State<'_, AppState>,
    id: String,
    patch: AnnotationPatch,
) -> AppResult<AnnotationRecord> {
    let guard = lock_db(&state.db)?;
    guard.update_annotation(&id, &patch)
}

#[tauri::command]
pub fn delete_annotation(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let guard = lock_db(&state.db)?;
    guard.delete_annotation(&id)
}

#[tauri::command]
pub async fn export_markdown_file(target_path: String, content: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || export_markdown_file_core(&target_path, &content))
        .await
        .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn remove_book(state: State<'_, AppState>, book_id: String) -> AppResult<()> {
    // Release any cached OS file handle BEFORE deleting the managed library file on Windows
    state.file_cache.invalidate(&book_id);
    let guard = lock_db(&state.db)?;
    scanner::remove_book_and_cover(&guard, &book_id, &state.covers_dir, &state.library_dir)
}

#[tauri::command]
pub async fn relocate_book(
    state: State<'_, AppState>,
    book_id: String,
    new_path: String,
) -> AppResult<BookRecord> {
    state.file_cache.invalidate(&book_id);
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = lock_db(&db)?;
        scanner::relocate_book(&guard, &book_id, &new_path, &covers_dir, &library_dir)
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn read_epub_bytes(state: State<'_, AppState>, book_id: String) -> AppResult<Response> {
    read_book_bytes(state, book_id).await
}

#[tauri::command]
pub async fn read_book_bytes(state: State<'_, AppState>, book_id: String) -> AppResult<Response> {
    let db = Arc::clone(&state.db);
    let bytes = tauri::async_runtime::spawn_blocking(move || read_epub_bytes_core(&db, &book_id))
        .await
        .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn get_book_file_size(state: State<'_, AppState>, book_id: String) -> AppResult<u64> {
    let db = Arc::clone(&state.db);
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        let size = get_book_file_size_core(&db, &book_id)?;
        // Pre-warm file handle cache so the very first PDF range read skips DB lookup + File::open
        if let Ok(guard) = lock_db(&db) {
            if let Ok(Some(stored)) = guard.get_book(&book_id) {
                let _ = file_cache.open_and_cache(&book_id, &stored.record.file_path);
            }
        }
        Ok(size)
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn read_book_range(
    state: State<'_, AppState>,
    book_id: String,
    offset: u64,
    length: u64,
) -> AppResult<Response> {
    let db = Arc::clone(&state.db);
    let file_cache = Arc::clone(&state.file_cache);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        read_book_range_cached(&db, &file_cache, &book_id, offset, length)
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn save_book_cover(
    state: State<'_, AppState>,
    book_id: String,
    bytes: Vec<u8>,
    ext: Option<String>,
) -> AppResult<String> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_book_cover_core(&db, &covers_dir, &book_id, &bytes, ext.as_deref())
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn save_reading_progress(
    state: State<'_, AppState>,
    book_id: String,
    cfi: String,
    progress: f64,
) -> AppResult<()> {
    let guard = lock_db(&state.db)?;
    guard.save_reading_progress(&book_id, &cfi, progress, now_millis())
}

#[tauri::command]
pub fn get_settings(
    state: State<'_, AppState>,
    scope: Option<String>,
) -> AppResult<ReaderSettings> {
    let guard = lock_db(&state.db)?;
    guard.get_settings(scope.as_deref())
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> AppResult<ReaderSettings> {
    let guard = lock_db(&state.db)?;
    guard.update_settings(&patch)
}

#[tauri::command]
pub fn reset_settings(
    state: State<'_, AppState>,
    scope: Option<String>,
) -> AppResult<ReaderSettings> {
    let guard = lock_db(&state.db)?;
    guard.reset_settings(scope.as_deref())
}

// -----------------------------------------------------------------------------
// AI Translation & Ask-Book Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn get_ai_config(state: State<'_, AppState>) -> AppResult<AiConfig> {
    let guard = lock_db(&state.db)?;
    guard.get_ai_config()
}

#[tauri::command]
pub fn update_ai_config(state: State<'_, AppState>, patch: AiConfigPatch) -> AppResult<AiConfig> {
    let guard = lock_db(&state.db)?;
    guard.update_ai_config(&patch)
}

#[tauri::command]
pub fn get_ai_usage(state: State<'_, AppState>) -> AppResult<AiUsageStats> {
    let guard = lock_db(&state.db)?;
    guard.get_ai_usage()
}

#[tauri::command]
pub fn reset_ai_usage(state: State<'_, AppState>) -> AppResult<AiUsageStats> {
    let guard = lock_db(&state.db)?;
    guard.reset_ai_usage()
}

#[tauri::command]
pub fn clear_ai_cache(state: State<'_, AppState>) -> AppResult<usize> {
    let guard = lock_db(&state.db)?;
    guard.clear_ai_cache()
}

#[tauri::command]
pub async fn ai_check_balance(state: State<'_, AppState>) -> AppResult<AiBalanceResult> {
    let config = {
        let guard = lock_db(&state.db)?;
        guard.get_ai_config()?
    };
    check_ai_balance_and_connection(&state.http_client, &config).await
}

#[tauri::command]
pub async fn ai_stream_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    request: AiStreamRequest,
) -> AppResult<()> {
    let db = Arc::clone(&state.db);
    let registry = Arc::clone(&state.ai_streams);
    let client = state.http_client.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(err) = run_ai_stream(app, db, registry, client, request).await {
            eprintln!("[epub-reader] AI stream task failed: {err}");
        }
    });
    Ok(())
}

#[tauri::command]
pub fn ai_cancel_stream(state: State<'_, AppState>, request_id: String) -> AppResult<bool> {
    Ok(state.ai_streams.cancel(&request_id))
}

// -----------------------------------------------------------------------------
// External File Open & Windows Shell Context Menu Integration
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn take_pending_open_files(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    Ok(state.take_pending_open_paths())
}

#[tauri::command]
pub async fn open_external_files(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<Vec<BookRecord>> {
    let valid_paths: Vec<String> = paths
        .into_iter()
        .filter(|raw| {
            let p = Path::new(raw.trim());
            p.is_file() && scanner::is_supported_book_path(p)
        })
        .collect();
    if valid_paths.is_empty() {
        return Ok(Vec::new());
    }
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    let library_dir = state.library_dir.clone();
    let file_cache = Arc::clone(&state.file_cache);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::add_book_files_concurrent(
            &db,
            &valid_paths,
            &covers_dir,
            &library_dir,
            Some(&file_cache),
        )
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn get_shell_integration_status() -> AppResult<ShellIntegrationStatus> {
    tauri::async_runtime::spawn_blocking(query_shell_integration_status)
        .await
        .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn set_shell_integration(enabled: bool) -> AppResult<ShellIntegrationStatus> {
    tauri::async_runtime::spawn_blocking(move || update_shell_integration(enabled))
        .await
        .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::epub_meta::test_helpers::{build_epub, CONTAINER_OEBPS};
    use uuid::Uuid;

    #[test]
    fn read_epub_bytes_returns_exact_bytes_and_marks_missing_if_deleted() {
        let root = std::env::temp_dir().join(format!("epub_cmd_test_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let library = root.join("library");
        let epub = root.join("Sample.epub");

        let opf = br#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Systems Performance</dc:title>
    <dc:creator>Brendan Gregg</dc:creator>
  </metadata>
  <manifest/>
</package>"#;

        build_epub(
            &epub,
            &[
                ("META-INF/container.xml", CONTAINER_OEBPS),
                ("OEBPS/content.opf", opf),
            ],
        );

        let expected_bytes = std::fs::read(&epub).unwrap();
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));

        let book = {
            let guard = db.lock().unwrap();
            scanner::add_book_files(
                &guard,
                &[epub.to_string_lossy().into_owned()],
                &covers,
                &library,
            )
            .unwrap()
            .remove(0)
        };
        assert!(book.last_opened_at.is_none());

        // Deleting the ORIGINAL file must NOT affect reading the managed copy!
        std::fs::remove_file(&epub).unwrap();
        let actual_bytes = read_epub_bytes_core(&db, &book.id).unwrap();
        assert_eq!(actual_bytes, expected_bytes);
        let refreshed = db.lock().unwrap().get_book(&book.id).unwrap().unwrap().record;
        assert!(refreshed.last_opened_at.is_some());
        assert_eq!(refreshed.status, "ok");

        // Deleting the managed library copy -> FILE_NOT_FOUND & status updated to 'missing'
        std::fs::remove_file(&book.file_path).unwrap();
        let err = read_epub_bytes_core(&db, &book.id).unwrap_err();
        assert_eq!(err.code(), "FILE_NOT_FOUND");
        let missing = db.lock().unwrap().get_book(&book.id).unwrap().unwrap().record;
        assert_eq!(missing.status, "missing");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn ipc_contract_json_serialization_and_end_to_end_flow() {
        let root = std::env::temp_dir().join(format!("epub_e2e_test_{}", Uuid::new_v4()));
        let folder_dir = root.join("books");
        let covers = root.join("covers");
        let library = root.join("library");
        let epub = folder_dir.join("nested").join("Contract.epub");

        let opf = br#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Contract Book</dc:title>
    <dc:creator>Test Author</dc:creator>
  </metadata>
  <manifest>
    <item id="c" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>
  </manifest>
</package>"#;

        build_epub(
            &epub,
            &[
                ("META-INF/container.xml", CONTAINER_OEBPS),
                ("OEBPS/content.opf", opf),
                ("OEBPS/cover.jpg", b"\xFF\xD8\xFF\xE0IMG"),
            ],
        );

        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));

        // 1. add_watched_folder + immediate scan
        let folder = {
            let guard = db.lock().unwrap();
            scanner::add_watched_folder_and_scan(
                &guard,
                &folder_dir.to_string_lossy(),
                &covers,
                &library,
            )
            .unwrap()
        };
        let folder_json = serde_json::to_value(&folder).unwrap();
        assert!(folder_json.get("addedAt").is_some());
        assert!(folder_json.get("lastScannedAt").is_some());

        // 2. scan_library
        let summary = {
            let guard = db.lock().unwrap();
            scanner::scan_library(&guard, &covers, &library).unwrap()
        };
        let summary_json = serde_json::to_value(&summary).unwrap();
        assert_eq!(summary_json["total"], 1);
        assert_eq!(summary_json["markedMissing"], 0);

        // 3. list_books + read_epub_bytes_core
        let book = db.lock().unwrap().list_books().unwrap().remove(0);
        let book_json = serde_json::to_value(&book).unwrap();
        assert!(book_json.get("filePath").is_some());
        assert!(book_json.get("coverPath").is_some());
        assert!(book_json.get("lastCfi").is_some());
        assert!(book_json.get("addedAt").is_some());

        let bytes = read_epub_bytes_core(&db, &book.id).unwrap();
        assert_eq!(bytes, std::fs::read(&epub).unwrap());

        // 4. get_settings + update_settings + reset_settings
        let settings = db.lock().unwrap().get_settings(None).unwrap();
        let settings_json = serde_json::to_value(&settings).unwrap();
        assert_eq!(settings_json["scope"], "global");
        assert_eq!(settings_json["customBgColor"], "#FAF8F5");
        assert_eq!(settings_json["fontScale"], 100);
        assert_eq!(settings_json["maxWidthPx"], 720);
        assert_eq!(settings_json["epubWidthMode"], "fixed");
        assert_eq!(settings_json["pdfWidthMode"], "auto");
        assert_eq!(settings_json["lineHeight"], 1.65);
        assert_eq!(settings_json["paragraphSpacingEm"], 0.45);

        // 5. remove_watched_folder must keep books & progress intact
        db.lock()
            .unwrap()
            .save_reading_progress(&book.id, "epubcfi(/6/2!/4/2)", 0.42, 999)
            .unwrap();
        db.lock().unwrap().remove_watched_folder(&folder.id).unwrap();
        assert_eq!(db.lock().unwrap().list_watched_folders().unwrap().len(), 0);
        let kept = db.lock().unwrap().get_book(&book.id).unwrap().unwrap().record;
        assert_eq!(kept.last_cfi.as_deref(), Some("epubcfi(/6/2!/4/2)"));

        // 6. AppError JSON contract { code, message }
        let err_json = serde_json::to_value(AppError::FileNotFound("missing.epub".into())).unwrap();
        assert_eq!(err_json["code"], "FILE_NOT_FOUND");
        assert!(err_json["message"].as_str().unwrap().contains("missing.epub"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn range_read_and_cover_cache_work_without_touching_original_file() {
        let root = std::env::temp_dir().join(format!("epub_range_cover_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let library = root.join("library");
        std::fs::create_dir_all(&root).unwrap();
        let pdf_path = root.join("BigPaper.pdf");
        let payload = b"%PDF-1.7\n0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ\n%%EOF\n";
        std::fs::write(&pdf_path, payload).unwrap();

        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let book = {
            let guard = db.lock().unwrap();
            scanner::add_book_files(
                &guard,
                &[pdf_path.to_string_lossy().into_owned()],
                &covers,
                &library,
            )
            .unwrap()
            .remove(0)
        };
        assert_eq!(book.format, "pdf");
        assert!(book.cover_path.is_none());

        // 1. File size + random-access byte slices
        let size = get_book_file_size_core(&db, &book.id).unwrap();
        assert_eq!(size, payload.len() as u64);

        let head = read_book_range_core(&db, &book.id, 0, 8).unwrap();
        assert_eq!(&head, b"%PDF-1.7");

        let mid = read_book_range_core(&db, &book.id, 9, 10).unwrap();
        assert_eq!(&mid, b"0123456789");

        // Request past EOF clamps cleanly
        let tail = read_book_range_core(&db, &book.id, size - 6, 1024).unwrap();
        assert_eq!(&tail, b"%%EOF\n");
        let empty = read_book_range_core(&db, &book.id, size + 50, 64).unwrap();
        assert!(empty.is_empty());

        // 2. Cover thumbnail caching updates DB without modifying original PDF
        let fake_jpg = b"\xFF\xD8\xFF\xE0FAKE_PDF_THUMB";
        let saved_path =
            save_book_cover_core(&db, &covers, &book.id, fake_jpg, Some("jpg")).unwrap();
        assert!(Path::new(&saved_path).is_file());
        assert_eq!(std::fs::read(&saved_path).unwrap(), fake_jpg);

        let updated = db.lock().unwrap().get_book(&book.id).unwrap().unwrap().record;
        assert_eq!(updated.cover_path.as_deref(), Some(saved_path.as_str()));
        assert_eq!(std::fs::read(&pdf_path).unwrap(), payload);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    #[ignore = "Manual smoke test requiring EPUB_SAMPLE_PATH"]
    fn real_sample_epub_smoke() {
        let sample_path = std::env::var("EPUB_SAMPLE_PATH")
            .expect("Set EPUB_SAMPLE_PATH to run real sample smoke test");
        let root = std::env::temp_dir().join(format!("epub_real_smoke_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let library = root.join("library");
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));

        let imported = {
            let guard = db.lock().unwrap();
            scanner::add_book_files(&guard, &[sample_path.clone()], &covers, &library).unwrap()
        };
        assert_eq!(imported.len(), 1);
        let book = &imported[0];
        let bytes = read_epub_bytes_core(&db, &book.id).unwrap();
        let disk_len = std::fs::metadata(&sample_path).unwrap().len() as usize;
        assert_eq!(bytes.len(), disk_len);

        println!(
            "REAL_SAMPLE_OK title={:?} author={:?} cover={:?} bytes={}",
            book.title, book.author, book.cover_path, bytes.len()
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn custom_cover_versioned_cache_and_markdown_export() {
        let root = std::env::temp_dir().join(format!("epub_cover_md_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let library = root.join("library");
        std::fs::create_dir_all(&root).unwrap();

        let pdf_path = root.join("Notes.pdf");
        std::fs::write(&pdf_path, b"%PDF-1.7\n%%EOF\n").unwrap();
        let img1 = root.join("cover1.png");
        let img2 = root.join("cover2.jpg");
        std::fs::write(&img1, b"\x89PNG\r\n\x1a\nIMG1").unwrap();
        std::fs::write(&img2, b"\xFF\xD8\xFF\xE0IMG2").unwrap();

        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let book = scanner::add_book_files_concurrent(
            &db,
            &[pdf_path.to_string_lossy().into_owned()],
            &covers,
            &library,
            None,
        )
        .unwrap()
        .remove(0);

        let b1 = set_book_cover_from_file_core(&db, &covers, &book.id, &img1.to_string_lossy()).unwrap();
        let c1 = PathBuf::from(b1.cover_path.clone().unwrap());
        assert!(c1.is_file());
        assert!(b1.metadata_edited);

        std::thread::sleep(std::time::Duration::from_millis(5));
        let b2 = set_book_cover_from_file_core(&db, &covers, &book.id, &img2.to_string_lossy()).unwrap();
        let c2 = PathBuf::from(b2.cover_path.clone().unwrap());
        assert!(c2.is_file());
        assert_ne!(c1, c2);
        assert!(!c1.exists(), "previous custom cover should be cleaned up");

        let cleared = clear_book_cover_core(&db, &covers, &book.id).unwrap();
        assert!(cleared.cover_path.is_none());
        assert!(!c2.exists());

        let md_path = root.join("exports").join("notes.md");
        export_markdown_file_core(&md_path.to_string_lossy(), "# Notes\n\n> Quote").unwrap();
        assert_eq!(std::fs::read_to_string(&md_path).unwrap(), "# Notes\n\n> Quote");

        let _ = std::fs::remove_dir_all(&root);
    }
}
