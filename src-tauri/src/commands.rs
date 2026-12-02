use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::ipc::Response;
use tauri::State;

use crate::db::{
    now_millis, BookRecord, Database, ReaderSettings, ScanSummary, SettingsPatch, WatchedFolder,
};
use crate::error::{AppError, AppResult};
use crate::scanner;

pub struct AppState {
    pub db: Arc<Mutex<Database>>,
    pub covers_dir: PathBuf,
}

impl AppState {
    pub fn new(db: Database, covers_dir: PathBuf) -> Self {
        Self {
            db: Arc::new(Mutex::new(db)),
            covers_dir,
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
    tauri::async_runtime::spawn_blocking(move || {
        let guard = lock_db(&db)?;
        scanner::add_watched_folder_and_scan(&guard, &path, &covers_dir)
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
    tauri::async_runtime::spawn_blocking(move || {
        let guard = lock_db(&db)?;
        scanner::scan_library(&guard, &covers_dir)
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
    tauri::async_runtime::spawn_blocking(move || {
        let guard = lock_db(&db)?;
        scanner::add_book_files(&guard, &paths, &covers_dir)
    })
    .await
    .map_err(|e| AppError::IoError(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub fn remove_book(state: State<'_, AppState>, book_id: String) -> AppResult<()> {
    let guard = lock_db(&state.db)?;
    scanner::remove_book_and_cover(&guard, &book_id, &state.covers_dir)
}

#[tauri::command]
pub async fn relocate_book(
    state: State<'_, AppState>,
    book_id: String,
    new_path: String,
) -> AppResult<BookRecord> {
    let db = Arc::clone(&state.db);
    let covers_dir = state.covers_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = lock_db(&db)?;
        scanner::relocate_book(&guard, &book_id, &new_path, &covers_dir)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::epub_meta::test_helpers::{build_epub, CONTAINER_OEBPS};
    use uuid::Uuid;

    #[test]
    fn read_epub_bytes_returns_exact_bytes_and_marks_missing_if_deleted() {
        let root = std::env::temp_dir().join(format!("epub_cmd_test_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let epub = root.join("Sample.epub");

        let opf = br#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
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
            scanner::add_book_files(&guard, &[epub.to_string_lossy().into_owned()], &covers)
                .unwrap()
                .remove(0)
        };
        assert!(book.last_opened_at.is_none());

        // Reading returns exact byte stream and updates last_opened_at
        let actual_bytes = read_epub_bytes_core(&db, &book.id).unwrap();
        assert_eq!(actual_bytes, expected_bytes);
        let refreshed = db.lock().unwrap().get_book(&book.id).unwrap().unwrap().record;
        assert!(refreshed.last_opened_at.is_some());

        // Deleting the file on disk -> FILE_NOT_FOUND & status updated to 'missing'
        std::fs::remove_file(&epub).unwrap();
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
            scanner::add_watched_folder_and_scan(&guard, &folder_dir.to_string_lossy(), &covers)
                .unwrap()
        };
        let folder_json = serde_json::to_value(&folder).unwrap();
        assert!(folder_json.get("addedAt").is_some());
        assert!(folder_json.get("lastScannedAt").is_some());

        // 2. scan_library
        let summary = {
            let guard = db.lock().unwrap();
            scanner::scan_library(&guard, &covers).unwrap()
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
        assert_eq!(settings_json["pdfWidthMode"], "fit-width");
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
    #[ignore = "Manual smoke test requiring EPUB_SAMPLE_PATH"]
    fn real_sample_epub_smoke() {
        let sample_path = std::env::var("EPUB_SAMPLE_PATH")
            .expect("Set EPUB_SAMPLE_PATH to run real sample smoke test");
        let root = std::env::temp_dir().join(format!("epub_real_smoke_{}", Uuid::new_v4()));
        let covers = root.join("covers");
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));

        let imported = {
            let guard = db.lock().unwrap();
            scanner::add_book_files(&guard, &[sample_path.clone()], &covers).unwrap()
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
}
