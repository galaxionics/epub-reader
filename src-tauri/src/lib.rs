mod ai;
mod backup;
mod commands;
mod cover_thumb;
mod db;
mod epub_meta;
mod error;
mod file_assoc;
mod file_cache;
mod pdf_meta;
mod scanner;
mod window_state;

use std::sync::{Arc, Mutex};

use tauri::{Emitter, Manager, WindowEvent};

use crate::commands::AppState;
use crate::db::Database;
use crate::window_state::{
    capture_window_state, load_window_state, restore_window_state, save_window_state,
    window_state_path, WindowState,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        let paths = file_assoc::extract_book_paths_from_args(&argv, Some(&cwd));
        if !paths.is_empty() {
            if let Some(state) = app.try_state::<AppState>() {
                state.push_pending_open_paths(paths);
            }
            let _ = app.emit("external-files-opened", ());
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    builder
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
            let snippets_dir = app_data_dir.join("snippets");
            let library_dir = app_data_dir.join("library");
            std::fs::create_dir_all(&covers_dir)?;
            std::fs::create_dir_all(&snippets_dir)?;
            std::fs::create_dir_all(&library_dir)?;

            let database = match Database::open(&db_path) {
                Ok(db) => db,
                Err(e) => {
                    let msg = format!("Failed to initialize SQLite database: {e}");
                    let _ = std::fs::write(app_data_dir.join("startup_error.log"), &msg);
                    return Err(msg.into());
                }
            };

            let app_state = AppState::new(
                database,
                db_path.clone(),
                covers_dir.clone(),
                snippets_dir.clone(),
                library_dir.clone(),
            );
            let initial_paths = file_assoc::extract_book_paths_from_args(std::env::args(), None);
            if !initial_paths.is_empty() {
                app_state.push_pending_open_paths(initial_paths);
            }
            let migrate_db = Arc::clone(&app_state.db);
            let covers_opt_db = Arc::clone(&app_state.db);
            app.manage(app_state);

            // In release builds on Windows, keep existing shell context menu synced if exe moved
            #[cfg(all(windows, not(debug_assertions)))]
            tauri::async_runtime::spawn_blocking(|| {
                if let Ok(status) = file_assoc::get_shell_integration_status() {
                    if status.registered && !status.points_to_current_exe {
                        let _ = file_assoc::set_shell_integration(true);
                    }
                }
            });

            // Quietly copy any previously-indexed legacy books into managed library storage in background
            tauri::async_runtime::spawn_blocking(move || {
                if let Err(err) = scanner::migrate_unmanaged_books_concurrent(&migrate_db, &library_dir) {
                    eprintln!("[epub-reader] Background library migration warning: {err}");
                }
            });

            // Quietly downscale oversized legacy cover cache files (>250 KiB) in background
            tauri::async_runtime::spawn_blocking(move || {
                let _ = cover_thumb::optimize_legacy_covers(&covers_dir, &covers_opt_db);
            });

            // Restore & persist main window geometry/maximized state cleanly
            let state_file = window_state_path(&app_data_dir);
            let last_normal: Arc<Mutex<Option<WindowState>>> =
                Arc::new(Mutex::new(load_window_state(&state_file)));
            if let Some(window) = app.get_webview_window("main") {
                restore_window_state(&window, &state_file);
                let win_clone = window.clone();
                let state_file_clone = state_file.clone();
                let last_normal_clone = Arc::clone(&last_normal);
                window.on_window_event(move |event| match event {
                    WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                        if !win_clone.is_maximized().unwrap_or(false)
                            && !win_clone.is_minimized().unwrap_or(false)
                        {
                            if let Some(captured) = capture_window_state(&win_clone, None) {
                                if let Ok(mut guard) = last_normal_clone.lock() {
                                    *guard = Some(captured);
                                }
                            }
                        }
                    }
                    WindowEvent::CloseRequested { .. } => {
                        let prev = last_normal_clone.lock().ok().and_then(|g| g.clone());
                        if let Some(final_state) = capture_window_state(&win_clone, prev.as_ref()) {
                            let _ = save_window_state(&state_file_clone, &final_state);
                        }
                    }
                    _ => {}
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_books,
            commands::add_watched_folder,
            commands::remove_watched_folder,
            commands::list_watched_folders,
            commands::scan_library,
            commands::add_book_files,
            commands::import_dropped_paths,
            commands::remove_book,
            commands::batch_remove_books,
            commands::batch_update_reading_status,
            commands::relocate_book,
            commands::update_book_info,
            commands::set_book_cover_from_file,
            commands::clear_book_cover,
            commands::list_shelves,
            commands::create_shelf,
            commands::rename_shelf,
            commands::delete_shelf,
            commands::move_books_to_shelf,
            commands::list_tags,
            commands::create_tag,
            commands::update_tag,
            commands::delete_tag,
            commands::set_book_tags,
            commands::batch_add_tag_to_books,
            commands::list_annotations,
            commands::list_all_annotations,
            commands::create_annotation,
            commands::save_pdf_snapshot_annotation,
            commands::update_annotation,
            commands::delete_annotation,
            commands::export_markdown_file,
            commands::export_markdown_with_assets,
            commands::export_text_file,
            commands::export_markdown_bundle,
            commands::record_reading_time,
            commands::get_reading_stats,
            commands::read_epub_bytes,
            commands::read_book_bytes,
            commands::get_book_file_size,
            commands::read_book_range,
            commands::save_book_cover,
            commands::save_reading_progress,
            commands::get_settings,
            commands::update_settings,
            commands::reset_settings,
            commands::get_ai_config,
            commands::update_ai_config,
            commands::get_ai_usage,
            commands::reset_ai_usage,
            commands::clear_ai_cache,
            commands::list_ai_lookups,
            commands::set_ai_lookup_starred,
            commands::delete_ai_lookup,
            commands::review_vocab_card,
            commands::ai_check_balance,
            commands::ai_stream_chat,
            commands::ai_cancel_stream,
            commands::create_library_backup,
            commands::inspect_library_backup,
            commands::restore_library_backup,
            commands::take_pending_open_files,
            commands::open_external_files,
            commands::get_shell_integration_status,
            commands::set_shell_integration,
            commands::open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
