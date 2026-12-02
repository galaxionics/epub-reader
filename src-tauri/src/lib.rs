mod commands;
mod db;
mod epub_meta;
mod error;
mod pdf_meta;
mod scanner;

use tauri::Manager;

use crate::commands::AppState;
use crate::db::Database;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
            let app_cache_dir = app
                .path()
                .app_cache_dir()
                .map_err(|e| format!("Failed to resolve app_cache_dir: {e}"))?;

            let db_path = app_data_dir.join("library.db");
            let covers_dir = app_cache_dir.join("covers");
            std::fs::create_dir_all(&covers_dir)?;

            let database = match Database::open(&db_path) {
                Ok(db) => db,
                Err(e) => {
                    let msg = format!("Failed to initialize SQLite database: {e}");
                    let _ = std::fs::write(app_data_dir.join("startup_error.log"), &msg);
                    return Err(msg.into());
                }
            };

            app.manage(AppState::new(database, covers_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_books,
            commands::add_watched_folder,
            commands::remove_watched_folder,
            commands::list_watched_folders,
            commands::scan_library,
            commands::add_book_files,
            commands::remove_book,
            commands::relocate_book,
            commands::read_epub_bytes,
            commands::read_book_bytes,
            commands::save_reading_progress,
            commands::get_settings,
            commands::update_settings,
            commands::reset_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
