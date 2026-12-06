use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const DEFAULT_SCOPE: &str = "global";
pub const DEFAULT_THEME: &str = "default";
pub const DEFAULT_CUSTOM_BG_COLOR: &str = "#FAF8F5";
pub const DEFAULT_FONT_SCALE: i64 = 100;
pub const DEFAULT_MAX_WIDTH_PX: i64 = 720;
pub const DEFAULT_WIDTH_MODE: &str = "fit-width";
pub const DEFAULT_EPUB_WIDTH_MODE: &str = "fixed";
pub const DEFAULT_PDF_WIDTH_MODE: &str = "auto";
pub const DEFAULT_LINE_HEIGHT: f64 = 1.65;
pub const DEFAULT_PARAGRAPH_SPACING_EM: f64 = 0.45;
pub const DEFAULT_PDF_TRIM_MARGINS: bool = false;
pub const DEFAULT_PDF_DARK_STYLE: &str = "soft";
pub const DEFAULT_AI_BASE_URL: &str = "https://api.deepseek.com";
pub const DEFAULT_AI_MODEL: &str = "deepseek-flash";
pub const DEFAULT_AI_TARGET_LANG: &str = "zh-CN";

pub const MIN_FONT_SCALE: i64 = 50;
pub const MAX_FONT_SCALE: i64 = 200;
pub const MIN_MAX_WIDTH_PX: i64 = 560;
pub const MAX_MAX_WIDTH_PX: i64 = 1400;
pub const MIN_LINE_HEIGHT: f64 = 1.35;
pub const MAX_LINE_HEIGHT: f64 = 2.10;
pub const MIN_PARAGRAPH_SPACING_EM: f64 = 0.0;
pub const MAX_PARAGRAPH_SPACING_EM: f64 = 1.20;

const VALID_THEMES: &[&str] = &["default", "sepia", "soft-gray", "dark", "custom"];
const VALID_WIDTH_MODES: &[&str] = &["auto", "fixed", "fit-width"];
const VALID_PDF_DARK_STYLES: &[&str] = &["soft", "ink"];

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookRecord {
    pub id: String,
    pub format: String,
    pub file_path: String,
    pub title: String,
    pub author: String,
    pub cover_path: Option<String>,
    pub status: String,
    pub last_cfi: Option<String>,
    pub progress: f64,
    pub added_at: i64,
    pub last_opened_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct StoredBook {
    pub record: BookRecord,
    pub source_path: Option<String>,
    pub file_size: i64,
    pub file_mtime: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WatchedFolder {
    pub id: String,
    pub path: String,
    pub added_at: i64,
    pub last_scanned_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub added: usize,
    pub updated: usize,
    pub marked_missing: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderSettings {
    pub scope: String,
    pub theme: String,
    pub custom_bg_color: String,
    pub font_scale: i64,
    pub max_width_px: i64,
    pub width_mode: String,
    pub epub_width_mode: String,
    pub pdf_width_mode: String,
    pub line_height: f64,
    pub paragraph_spacing_em: f64,
    pub pdf_trim_margins: bool,
    pub pdf_dark_style: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub scope: Option<String>,
    pub theme: Option<String>,
    pub custom_bg_color: Option<String>,
    pub font_scale: Option<i64>,
    pub max_width_px: Option<i64>,
    pub width_mode: Option<String>,
    pub epub_width_mode: Option<String>,
    pub pdf_width_mode: Option<String>,
    pub line_height: Option<f64>,
    pub paragraph_spacing_em: Option<f64>,
    pub pdf_trim_margins: Option<bool>,
    pub pdf_dark_style: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub target_lang: String,
    pub thinking_mode: bool,
    pub auto_translate: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigPatch {
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub target_lang: Option<String>,
    pub thinking_mode: Option<bool>,
    pub auto_translate: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsageStats {
    pub request_count: i64,
    pub cache_hit_count: i64,
    pub prompt_tokens: i64,
    pub prompt_cache_hit_tokens: i64,
    pub completion_tokens: i64,
    pub estimated_cost_cny: f64,
    pub cached_entries: i64,
    pub updated_at: i64,
}

pub struct NewBookInput {
    pub id: String,
    pub format: String,
    pub file_path: String,
    pub source_path: Option<String>,
    pub file_size: i64,
    pub file_mtime: i64,
    pub title: String,
    pub author: String,
    pub cover_path: Option<String>,
    pub added_at: i64,
}

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> AppResult<()> {
        self.conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA cache_size = -16000;
            PRAGMA temp_store = MEMORY;
            PRAGMA mmap_size = 67108864;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS watched_folders (
                id              TEXT PRIMARY KEY,
                path            TEXT NOT NULL UNIQUE,
                added_at        INTEGER NOT NULL,
                last_scanned_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS books (
                id              TEXT PRIMARY KEY,
                format          TEXT NOT NULL DEFAULT 'epub',
                file_path       TEXT NOT NULL UNIQUE,
                source_path     TEXT,
                file_size       INTEGER NOT NULL DEFAULT 0,
                file_mtime      INTEGER NOT NULL DEFAULT 0,
                title           TEXT NOT NULL,
                author          TEXT NOT NULL DEFAULT '',
                cover_path      TEXT,
                status          TEXT NOT NULL DEFAULT 'ok',
                last_cfi        TEXT,
                progress        REAL NOT NULL DEFAULT 0.0,
                added_at        INTEGER NOT NULL,
                last_opened_at  INTEGER
            );

            CREATE INDEX IF NOT EXISTS idx_books_last_opened
                ON books (last_opened_at DESC, added_at DESC);

            CREATE TABLE IF NOT EXISTS settings (
                scope                TEXT PRIMARY KEY,
                theme                TEXT NOT NULL DEFAULT 'default',
                custom_bg_color      TEXT NOT NULL DEFAULT '#FAF8F5',
                font_scale           INTEGER NOT NULL DEFAULT 100,
                max_width_px         INTEGER NOT NULL DEFAULT 720,
                width_mode           TEXT NOT NULL DEFAULT 'fit-width',
                epub_width_mode      TEXT NOT NULL DEFAULT 'fixed',
                pdf_width_mode       TEXT NOT NULL DEFAULT 'auto',
                line_height          REAL NOT NULL DEFAULT 1.65,
                paragraph_spacing_em REAL NOT NULL DEFAULT 0.45,
                pdf_trim_margins     INTEGER NOT NULL DEFAULT 0,
                pdf_dark_style       TEXT NOT NULL DEFAULT 'soft',
                updated_at           INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_config (
                id              TEXT PRIMARY KEY,
                base_url        TEXT NOT NULL DEFAULT 'https://api.deepseek.com',
                api_key         TEXT NOT NULL DEFAULT '',
                model           TEXT NOT NULL DEFAULT 'deepseek-flash',
                target_lang     TEXT NOT NULL DEFAULT 'zh-CN',
                thinking_mode   INTEGER NOT NULL DEFAULT 0,
                auto_translate  INTEGER NOT NULL DEFAULT 0,
                updated_at      INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_cache (
                cache_key       TEXT PRIMARY KEY,
                book_id         TEXT NOT NULL DEFAULT '',
                mode            TEXT NOT NULL DEFAULT 'translate',
                selected_text   TEXT NOT NULL DEFAULT '',
                response_text   TEXT NOT NULL,
                created_at      INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_ai_cache_book
                ON ai_cache (book_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS ai_usage_stats (
                id                      TEXT PRIMARY KEY,
                request_count           INTEGER NOT NULL DEFAULT 0,
                cache_hit_count         INTEGER NOT NULL DEFAULT 0,
                prompt_tokens           INTEGER NOT NULL DEFAULT 0,
                prompt_cache_hit_tokens INTEGER NOT NULL DEFAULT 0,
                completion_tokens       INTEGER NOT NULL DEFAULT 0,
                estimated_cost_cny      REAL NOT NULL DEFAULT 0.0,
                updated_at              INTEGER NOT NULL
            );
            ",
        )?;

        // Phase 2: Backward-compatible column migrations BEFORE any DML touches new columns
        let book_cols = self.table_columns("books")?;
        if !book_cols.iter().any(|c| c == "format") {
            self.conn.execute(
                "ALTER TABLE books ADD COLUMN format TEXT NOT NULL DEFAULT 'epub'",
                [],
            )?;
        }
        if !book_cols.iter().any(|c| c == "source_path") {
            self.conn
                .execute("ALTER TABLE books ADD COLUMN source_path TEXT", [])?;
        }
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_books_source_path ON books (source_path)",
            [],
        )?;

        let settings_cols = self.table_columns("settings")?;
        let settings_migrations: &[(&str, &str)] = &[
            (
                "width_mode",
                "ALTER TABLE settings ADD COLUMN width_mode TEXT NOT NULL DEFAULT 'fit-width'",
            ),
            (
                "epub_width_mode",
                "ALTER TABLE settings ADD COLUMN epub_width_mode TEXT NOT NULL DEFAULT 'fixed'",
            ),
            (
                "pdf_width_mode",
                "ALTER TABLE settings ADD COLUMN pdf_width_mode TEXT NOT NULL DEFAULT 'auto'",
            ),
            (
                "line_height",
                "ALTER TABLE settings ADD COLUMN line_height REAL NOT NULL DEFAULT 1.65",
            ),
            (
                "paragraph_spacing_em",
                "ALTER TABLE settings ADD COLUMN paragraph_spacing_em REAL NOT NULL DEFAULT 0.45",
            ),
            (
                "pdf_trim_margins",
                "ALTER TABLE settings ADD COLUMN pdf_trim_margins INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "pdf_dark_style",
                "ALTER TABLE settings ADD COLUMN pdf_dark_style TEXT NOT NULL DEFAULT 'soft'",
            ),
        ];
        for (col_name, ddl) in settings_migrations {
            if !settings_cols.iter().any(|c| c == col_name) {
                self.conn.execute(ddl, [])?;
            }
        }

        // Phase 3: Ensure default global settings row exists AFTER all migrations complete
        self.conn.execute(
            "INSERT OR IGNORE INTO settings (
                scope, theme, custom_bg_color, font_scale, max_width_px,
                width_mode, epub_width_mode, pdf_width_mode, line_height,
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                DEFAULT_SCOPE,
                DEFAULT_THEME,
                DEFAULT_CUSTOM_BG_COLOR,
                DEFAULT_FONT_SCALE,
                DEFAULT_MAX_WIDTH_PX,
                DEFAULT_WIDTH_MODE,
                DEFAULT_EPUB_WIDTH_MODE,
                DEFAULT_PDF_WIDTH_MODE,
                DEFAULT_LINE_HEIGHT,
                DEFAULT_PARAGRAPH_SPACING_EM,
                if DEFAULT_PDF_TRIM_MARGINS { 1_i64 } else { 0_i64 },
                DEFAULT_PDF_DARK_STYLE,
                now_millis()
            ],
        )?;

        // One-time migration (schema v2): upgrade legacy global `pdf_width_mode = 'fit-width'`
        // to comfortable `'auto'` so newly opened PDFs don't over-zoom on wide monitors.
        let user_version: i64 = self
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap_or(0);
        if user_version < 2 {
            self.conn.execute(
                "UPDATE settings SET pdf_width_mode = 'auto' WHERE scope = 'global' AND pdf_width_mode = 'fit-width'",
                [],
            )?;
            self.conn.execute_batch("PRAGMA user_version = 2;")?;
        }

        self.conn.execute(
            "INSERT OR IGNORE INTO ai_config (
                id, base_url, api_key, model, target_lang, thinking_mode, auto_translate, updated_at
             )
             VALUES ('default', ?1, '', ?2, ?3, 0, 0, ?4)",
            params![
                DEFAULT_AI_BASE_URL,
                DEFAULT_AI_MODEL,
                DEFAULT_AI_TARGET_LANG,
                now_millis()
            ],
        )?;

        self.conn.execute(
            "INSERT OR IGNORE INTO ai_usage_stats (
                id, request_count, cache_hit_count, prompt_tokens,
                prompt_cache_hit_tokens, completion_tokens, estimated_cost_cny, updated_at
             )
             VALUES ('total', 0, 0, 0, 0, 0, 0.0, ?1)",
            params![now_millis()],
        )?;

        Ok(())
    }

    fn table_columns(&self, table: &str) -> AppResult<Vec<String>> {
        let mut stmt = self.conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let cols = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(cols)
    }

    // -------------------------------------------------------------------------
    // Watched Folders CRUD
    // -------------------------------------------------------------------------

    pub fn list_watched_folders(&self) -> AppResult<Vec<WatchedFolder>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, path, added_at, last_scanned_at
             FROM watched_folders
             ORDER BY added_at ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(WatchedFolder {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    added_at: row.get(2)?,
                    last_scanned_at: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn find_watched_folder_by_path(&self, path: &str) -> AppResult<Option<WatchedFolder>> {
        let sql = if cfg!(windows) {
            "SELECT id, path, added_at, last_scanned_at FROM watched_folders WHERE LOWER(path) = LOWER(?1)"
        } else {
            "SELECT id, path, added_at, last_scanned_at FROM watched_folders WHERE path = ?1"
        };
        let row = self
            .conn
            .query_row(sql, params![path], |row| {
                Ok(WatchedFolder {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    added_at: row.get(2)?,
                    last_scanned_at: row.get(3)?,
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn insert_watched_folder(&self, id: &str, path: &str, added_at: i64) -> AppResult<WatchedFolder> {
        self.conn.execute(
            "INSERT INTO watched_folders (id, path, added_at, last_scanned_at)
             VALUES (?1, ?2, ?3, NULL)",
            params![id, path, added_at],
        )?;
        Ok(WatchedFolder {
            id: id.to_string(),
            path: path.to_string(),
            added_at,
            last_scanned_at: None,
        })
    }

    pub fn update_folder_last_scanned(&self, id: &str, scanned_at: i64) -> AppResult<()> {
        self.conn.execute(
            "UPDATE watched_folders SET last_scanned_at = ?1 WHERE id = ?2",
            params![scanned_at, id],
        )?;
        Ok(())
    }

    pub fn remove_watched_folder(&self, id: &str) -> AppResult<()> {
        let affected = self
            .conn
            .execute("DELETE FROM watched_folders WHERE id = ?1", params![id])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Watched folder {id} not found")));
        }
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Books CRUD
    // -------------------------------------------------------------------------

    fn row_to_stored_book(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredBook> {
        Ok(StoredBook {
            record: BookRecord {
                id: row.get(0)?,
                format: row.get(1)?,
                file_path: row.get(2)?,
                title: row.get(6)?,
                author: row.get(7)?,
                cover_path: row.get(8)?,
                status: row.get(9)?,
                last_cfi: row.get(10)?,
                progress: row.get(11)?,
                added_at: row.get(12)?,
                last_opened_at: row.get(13)?,
            },
            source_path: row.get(3)?,
            file_size: row.get(4)?,
            file_mtime: row.get(5)?,
        })
    }

    pub fn list_books(&self) -> AppResult<Vec<BookRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at
             FROM books
             ORDER BY COALESCE(last_opened_at, 0) DESC, added_at DESC",
        )?;
        let rows = stmt
            .query_map([], Self::row_to_stored_book)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows.into_iter().map(|s| s.record).collect())
    }

    pub fn list_stored_books(&self) -> AppResult<Vec<StoredBook>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at
             FROM books",
        )?;
        let rows = stmt
            .query_map([], Self::row_to_stored_book)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_book(&self, book_id: &str) -> AppResult<Option<StoredBook>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                        status, last_cfi, progress, added_at, last_opened_at
                 FROM books
                 WHERE id = ?1",
                params![book_id],
                Self::row_to_stored_book,
            )
            .optional()?;
        Ok(row)
    }

    pub fn find_book_by_path(&self, path: &str) -> AppResult<Option<StoredBook>> {
        let sql = if cfg!(windows) {
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at
             FROM books
             WHERE LOWER(file_path) = LOWER(?1) OR LOWER(COALESCE(source_path, '')) = LOWER(?1)"
        } else {
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at
             FROM books
             WHERE file_path = ?1 OR source_path = ?1"
        };
        let row = self
            .conn
            .query_row(sql, params![path], Self::row_to_stored_book)
            .optional()?;
        Ok(row)
    }

    pub fn insert_book(&self, input: &NewBookInput) -> AppResult<BookRecord> {
        self.conn.execute(
            "INSERT INTO books (
                id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                status, last_cfi, progress, added_at, last_opened_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'ok', NULL, 0.0, ?10, NULL)",
            params![
                input.id,
                input.format,
                input.file_path,
                input.source_path,
                input.file_size,
                input.file_mtime,
                input.title,
                input.author,
                input.cover_path,
                input.added_at,
            ],
        )?;
        Ok(BookRecord {
            id: input.id.clone(),
            format: input.format.clone(),
            file_path: input.file_path.clone(),
            title: input.title.clone(),
            author: input.author.clone(),
            cover_path: input.cover_path.clone(),
            status: "ok".to_string(),
            last_cfi: None,
            progress: 0.0,
            added_at: input.added_at,
            last_opened_at: None,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_book_metadata(
        &self,
        book_id: &str,
        format: &str,
        file_path: &str,
        source_path: Option<&str>,
        file_size: i64,
        file_mtime: i64,
        title: &str,
        author: &str,
        cover_path: Option<&str>,
        status: &str,
    ) -> AppResult<BookRecord> {
        let affected = self.conn.execute(
            "UPDATE books
             SET format = ?1,
                 file_path = ?2,
                 source_path = COALESCE(?3, source_path),
                 file_size = ?4,
                 file_mtime = ?5,
                 title = ?6,
                 author = ?7,
                 cover_path = ?8,
                 status = ?9
             WHERE id = ?10",
            params![
                format,
                file_path,
                source_path,
                file_size,
                file_mtime,
                title,
                author,
                cover_path,
                status,
                book_id
            ],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        self.get_book(book_id)?
            .map(|b| b.record)
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))
    }

    pub fn update_book_storage_path(
        &self,
        book_id: &str,
        managed_file_path: &str,
        source_path: Option<&str>,
    ) -> AppResult<()> {
        let affected = self.conn.execute(
            "UPDATE books
             SET file_path = ?1,
                 source_path = COALESCE(?2, source_path),
                 status = 'ok'
             WHERE id = ?3",
            params![managed_file_path, source_path, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn set_book_status(&self, book_id: &str, status: &str) -> AppResult<()> {
        let affected = self.conn.execute(
            "UPDATE books SET status = ?1 WHERE id = ?2",
            params![status, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn set_book_cover_path(&self, book_id: &str, cover_path: &str) -> AppResult<()> {
        let affected = self.conn.execute(
            "UPDATE books SET cover_path = ?1 WHERE id = ?2",
            params![cover_path, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn touch_book_opened(&self, book_id: &str, opened_at: i64) -> AppResult<()> {
        let affected = self.conn.execute(
            "UPDATE books SET last_opened_at = ?1, status = 'ok' WHERE id = ?2",
            params![opened_at, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn save_reading_progress(
        &self,
        book_id: &str,
        cfi: &str,
        progress: f64,
        opened_at: i64,
    ) -> AppResult<()> {
        let clamped_progress = if progress.is_finite() {
            progress.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let affected = self.conn.execute(
            "UPDATE books
             SET last_cfi = ?1, progress = ?2, last_opened_at = ?3
             WHERE id = ?4",
            params![cfi, clamped_progress, opened_at, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn delete_book(&self, book_id: &str) -> AppResult<(Option<String>, String)> {
        let existing = self.get_book(book_id)?;
        let Some(book) = existing else {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        };
        self.conn
            .execute("DELETE FROM books WHERE id = ?1", params![book_id])?;
        Ok((book.record.cover_path, book.record.file_path))
    }

    pub fn count_books(&self) -> AppResult<usize> {
        let count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM books", [], |row| row.get(0))?;
        Ok(count.max(0) as usize)
    }

    // -------------------------------------------------------------------------
    // Settings CRUD
    // -------------------------------------------------------------------------

    pub fn get_settings(&self, scope: Option<&str>) -> AppResult<ReaderSettings> {
        let scope_key = normalize_scope(scope);
        let row = self
            .conn
            .query_row(
                "SELECT scope, theme, custom_bg_color, font_scale, max_width_px,
                        width_mode, epub_width_mode, pdf_width_mode, line_height,
                        paragraph_spacing_em, pdf_trim_margins, pdf_dark_style, updated_at
                 FROM settings
                 WHERE scope = ?1",
                params![scope_key],
                |row| {
                    let trim_int: i64 = row.get(10)?;
                    Ok(ReaderSettings {
                        scope: row.get(0)?,
                        theme: row.get(1)?,
                        custom_bg_color: row.get(2)?,
                        font_scale: row.get(3)?,
                        max_width_px: row.get(4)?,
                        width_mode: row.get(5)?,
                        epub_width_mode: row.get(6)?,
                        pdf_width_mode: row.get(7)?,
                        line_height: row.get(8)?,
                        paragraph_spacing_em: row.get(9)?,
                        pdf_trim_margins: trim_int != 0,
                        pdf_dark_style: row.get(11)?,
                        updated_at: row.get(12)?,
                    })
                },
            )
            .optional()?;

        if let Some(settings) = row {
            return Ok(settings);
        }

        // Fall back to 'global' if a non-existent scope was requested (v2 forward-compatible)
        if scope_key != DEFAULT_SCOPE {
            return self.get_settings(Some(DEFAULT_SCOPE));
        }

        // Recreate default global row if somehow deleted
        self.reset_settings(Some(DEFAULT_SCOPE))
    }

    pub fn update_settings(&self, patch: &SettingsPatch) -> AppResult<ReaderSettings> {
        let scope_key = normalize_scope(patch.scope.as_deref());
        let current = self.get_settings(Some(&scope_key))?;

        let theme = match patch.theme.as_deref() {
            Some(t) => validate_theme(t)?.to_string(),
            None => current.theme,
        };

        let custom_bg_color = match patch.custom_bg_color.as_deref() {
            Some(c) => normalize_hex_color(c)?,
            None => current.custom_bg_color,
        };

        let font_scale = patch
            .font_scale
            .unwrap_or(current.font_scale)
            .clamp(MIN_FONT_SCALE, MAX_FONT_SCALE);

        let max_width_px = patch
            .max_width_px
            .unwrap_or(current.max_width_px)
            .clamp(MIN_MAX_WIDTH_PX, MAX_MAX_WIDTH_PX);

        let width_mode = match patch.width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None => current.width_mode,
        };

        let epub_width_mode = match patch.epub_width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None => current.epub_width_mode,
        };

        let pdf_width_mode = match patch.pdf_width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None => current.pdf_width_mode,
        };

        let line_height = match patch.line_height {
            Some(v) => clamp_finite_f64(v, MIN_LINE_HEIGHT, MAX_LINE_HEIGHT, "line_height")?,
            None => current.line_height,
        };

        let paragraph_spacing_em = match patch.paragraph_spacing_em {
            Some(v) => clamp_finite_f64(
                v,
                MIN_PARAGRAPH_SPACING_EM,
                MAX_PARAGRAPH_SPACING_EM,
                "paragraph_spacing_em",
            )?,
            None => current.paragraph_spacing_em,
        };

        let pdf_trim_margins = patch.pdf_trim_margins.unwrap_or(current.pdf_trim_margins);

        let pdf_dark_style = match patch.pdf_dark_style.as_deref() {
            Some(s) => validate_pdf_dark_style(s)?.to_string(),
            None => current.pdf_dark_style,
        };

        let updated_at = now_millis();

        self.conn.execute(
            "INSERT INTO settings (
                scope, theme, custom_bg_color, font_scale, max_width_px,
                width_mode, epub_width_mode, pdf_width_mode, line_height,
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(scope) DO UPDATE SET
                 theme = excluded.theme,
                 custom_bg_color = excluded.custom_bg_color,
                 font_scale = excluded.font_scale,
                 max_width_px = excluded.max_width_px,
                 width_mode = excluded.width_mode,
                 epub_width_mode = excluded.epub_width_mode,
                 pdf_width_mode = excluded.pdf_width_mode,
                 line_height = excluded.line_height,
                 paragraph_spacing_em = excluded.paragraph_spacing_em,
                 pdf_trim_margins = excluded.pdf_trim_margins,
                 pdf_dark_style = excluded.pdf_dark_style,
                 updated_at = excluded.updated_at",
            params![
                scope_key,
                theme,
                custom_bg_color,
                font_scale,
                max_width_px,
                width_mode,
                epub_width_mode,
                pdf_width_mode,
                line_height,
                paragraph_spacing_em,
                if pdf_trim_margins { 1_i64 } else { 0_i64 },
                pdf_dark_style,
                updated_at
            ],
        )?;

        Ok(ReaderSettings {
            scope: scope_key,
            theme,
            custom_bg_color,
            font_scale,
            max_width_px,
            width_mode,
            epub_width_mode,
            pdf_width_mode,
            line_height,
            paragraph_spacing_em,
            pdf_trim_margins,
            pdf_dark_style,
            updated_at,
        })
    }

    pub fn reset_settings(&self, scope: Option<&str>) -> AppResult<ReaderSettings> {
        let scope_key = normalize_scope(scope);
        let updated_at = now_millis();
        self.conn.execute(
            "INSERT INTO settings (
                scope, theme, custom_bg_color, font_scale, max_width_px,
                width_mode, epub_width_mode, pdf_width_mode, line_height,
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(scope) DO UPDATE SET
                 theme = excluded.theme,
                 custom_bg_color = excluded.custom_bg_color,
                 font_scale = excluded.font_scale,
                 max_width_px = excluded.max_width_px,
                 width_mode = excluded.width_mode,
                 epub_width_mode = excluded.epub_width_mode,
                 pdf_width_mode = excluded.pdf_width_mode,
                 line_height = excluded.line_height,
                 paragraph_spacing_em = excluded.paragraph_spacing_em,
                 pdf_trim_margins = excluded.pdf_trim_margins,
                 pdf_dark_style = excluded.pdf_dark_style,
                 updated_at = excluded.updated_at",
            params![
                scope_key,
                DEFAULT_THEME,
                DEFAULT_CUSTOM_BG_COLOR,
                DEFAULT_FONT_SCALE,
                DEFAULT_MAX_WIDTH_PX,
                DEFAULT_WIDTH_MODE,
                DEFAULT_EPUB_WIDTH_MODE,
                DEFAULT_PDF_WIDTH_MODE,
                DEFAULT_LINE_HEIGHT,
                DEFAULT_PARAGRAPH_SPACING_EM,
                if DEFAULT_PDF_TRIM_MARGINS { 1_i64 } else { 0_i64 },
                DEFAULT_PDF_DARK_STYLE,
                updated_at
            ],
        )?;
        Ok(ReaderSettings {
            scope: scope_key,
            theme: DEFAULT_THEME.to_string(),
            custom_bg_color: DEFAULT_CUSTOM_BG_COLOR.to_string(),
            font_scale: DEFAULT_FONT_SCALE,
            max_width_px: DEFAULT_MAX_WIDTH_PX,
            width_mode: DEFAULT_WIDTH_MODE.to_string(),
            epub_width_mode: DEFAULT_EPUB_WIDTH_MODE.to_string(),
            pdf_width_mode: DEFAULT_PDF_WIDTH_MODE.to_string(),
            line_height: DEFAULT_LINE_HEIGHT,
            paragraph_spacing_em: DEFAULT_PARAGRAPH_SPACING_EM,
            pdf_trim_margins: DEFAULT_PDF_TRIM_MARGINS,
            pdf_dark_style: DEFAULT_PDF_DARK_STYLE.to_string(),
            updated_at,
        })
    }

    // -------------------------------------------------------------------------
    // AI Translation & Ask-Book Config, Local Cache, and Usage Tracking
    // -------------------------------------------------------------------------

    pub fn get_ai_config(&self) -> AppResult<AiConfig> {
        let row = self
            .conn
            .query_row(
                "SELECT base_url, api_key, model, target_lang, thinking_mode, auto_translate, updated_at
                 FROM ai_config
                 WHERE id = 'default'",
                [],
                |row| {
                    Ok(AiConfig {
                        base_url: row.get(0)?,
                        api_key: row.get(1)?,
                        model: row.get(2)?,
                        target_lang: row.get(3)?,
                        thinking_mode: row.get::<_, i64>(4)? != 0,
                        auto_translate: row.get::<_, i64>(5)? != 0,
                        updated_at: row.get(6)?,
                    })
                },
            )
            .optional()?;

        Ok(row.unwrap_or_else(|| AiConfig {
            base_url: DEFAULT_AI_BASE_URL.to_string(),
            api_key: String::new(),
            model: DEFAULT_AI_MODEL.to_string(),
            target_lang: DEFAULT_AI_TARGET_LANG.to_string(),
            thinking_mode: false,
            auto_translate: false,
            updated_at: now_millis(),
        }))
    }

    pub fn update_ai_config(&self, patch: &AiConfigPatch) -> AppResult<AiConfig> {
        let current = self.get_ai_config()?;
        let base_url = match patch.base_url.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => s.trim_end_matches('/').to_string(),
            Some(_) => DEFAULT_AI_BASE_URL.to_string(),
            None => current.base_url,
        };
        if !base_url.starts_with("https://") && !base_url.starts_with("http://") {
            return Err(AppError::InvalidInput(
                "Base URL must start with https:// or http://".to_string(),
            ));
        }
        let api_key = match patch.api_key.as_deref() {
            Some(s) => s.trim().to_string(),
            None => current.api_key,
        };
        let model = match patch.model.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => s.to_string(),
            Some(_) => DEFAULT_AI_MODEL.to_string(),
            None => current.model,
        };
        let target_lang = match patch.target_lang.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => s.to_string(),
            Some(_) => DEFAULT_AI_TARGET_LANG.to_string(),
            None => current.target_lang,
        };
        let thinking_mode = patch.thinking_mode.unwrap_or(current.thinking_mode);
        let auto_translate = patch.auto_translate.unwrap_or(current.auto_translate);
        let updated_at = now_millis();

        self.conn.execute(
            "INSERT INTO ai_config (
                id, base_url, api_key, model, target_lang, thinking_mode, auto_translate, updated_at
             )
             VALUES ('default', ?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                base_url = excluded.base_url,
                api_key = excluded.api_key,
                model = excluded.model,
                target_lang = excluded.target_lang,
                thinking_mode = excluded.thinking_mode,
                auto_translate = excluded.auto_translate,
                updated_at = excluded.updated_at",
            params![
                base_url,
                api_key,
                model,
                target_lang,
                if thinking_mode { 1_i64 } else { 0_i64 },
                if auto_translate { 1_i64 } else { 0_i64 },
                updated_at
            ],
        )?;

        Ok(AiConfig {
            base_url,
            api_key,
            model,
            target_lang,
            thinking_mode,
            auto_translate,
            updated_at,
        })
    }

    pub fn get_ai_cache(&self, cache_key: &str) -> AppResult<Option<String>> {
        let row = self
            .conn
            .query_row(
                "SELECT response_text FROM ai_cache WHERE cache_key = ?1",
                params![cache_key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(row)
    }

    pub fn put_ai_cache(
        &self,
        cache_key: &str,
        book_id: &str,
        mode: &str,
        selected_text: &str,
        response_text: &str,
    ) -> AppResult<()> {
        if cache_key.trim().is_empty() || response_text.trim().is_empty() {
            return Ok(());
        }
        self.conn.execute(
            "INSERT INTO ai_cache (cache_key, book_id, mode, selected_text, response_text, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(cache_key) DO UPDATE SET
                response_text = excluded.response_text,
                created_at = excluded.created_at",
            params![
                cache_key,
                book_id,
                mode,
                selected_text,
                response_text,
                now_millis()
            ],
        )?;
        Ok(())
    }

    pub fn clear_ai_cache(&self) -> AppResult<usize> {
        let deleted = self.conn.execute("DELETE FROM ai_cache", [])?;
        Ok(deleted)
    }

    pub fn get_ai_usage(&self) -> AppResult<AiUsageStats> {
        let cached_entries: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM ai_cache", [], |row| row.get(0))
            .unwrap_or(0);
        let row = self
            .conn
            .query_row(
                "SELECT request_count, cache_hit_count, prompt_tokens,
                        prompt_cache_hit_tokens, completion_tokens, estimated_cost_cny, updated_at
                 FROM ai_usage_stats
                 WHERE id = 'total'",
                [],
                |row| {
                    Ok(AiUsageStats {
                        request_count: row.get(0)?,
                        cache_hit_count: row.get(1)?,
                        prompt_tokens: row.get(2)?,
                        prompt_cache_hit_tokens: row.get(3)?,
                        completion_tokens: row.get(4)?,
                        estimated_cost_cny: row.get(5)?,
                        cached_entries,
                        updated_at: row.get(6)?,
                    })
                },
            )
            .optional()?;

        Ok(row.unwrap_or_else(|| AiUsageStats {
            request_count: 0,
            cache_hit_count: 0,
            prompt_tokens: 0,
            prompt_cache_hit_tokens: 0,
            completion_tokens: 0,
            estimated_cost_cny: 0.0,
            cached_entries,
            updated_at: now_millis(),
        }))
    }

    pub fn record_ai_usage(
        &self,
        local_cache_hit: bool,
        prompt_tokens: i64,
        prompt_cache_hit_tokens: i64,
        completion_tokens: i64,
        estimated_cost_cny: f64,
    ) -> AppResult<AiUsageStats> {
        let now = now_millis();
        let req_inc: i64 = if local_cache_hit { 0 } else { 1 };
        let cache_inc: i64 = if local_cache_hit { 1 } else { 0 };
        let safe_cost = if estimated_cost_cny.is_finite() && estimated_cost_cny > 0.0 {
            estimated_cost_cny
        } else {
            0.0
        };
        self.conn.execute(
            "INSERT INTO ai_usage_stats (
                id, request_count, cache_hit_count, prompt_tokens,
                prompt_cache_hit_tokens, completion_tokens, estimated_cost_cny, updated_at
             )
             VALUES ('total', ?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                request_count = ai_usage_stats.request_count + excluded.request_count,
                cache_hit_count = ai_usage_stats.cache_hit_count + excluded.cache_hit_count,
                prompt_tokens = ai_usage_stats.prompt_tokens + excluded.prompt_tokens,
                prompt_cache_hit_tokens = ai_usage_stats.prompt_cache_hit_tokens + excluded.prompt_cache_hit_tokens,
                completion_tokens = ai_usage_stats.completion_tokens + excluded.completion_tokens,
                estimated_cost_cny = ai_usage_stats.estimated_cost_cny + excluded.estimated_cost_cny,
                updated_at = excluded.updated_at",
            params![
                req_inc,
                cache_inc,
                prompt_tokens.max(0),
                prompt_cache_hit_tokens.max(0),
                completion_tokens.max(0),
                safe_cost,
                now
            ],
        )?;
        self.get_ai_usage()
    }

    pub fn reset_ai_usage(&self) -> AppResult<AiUsageStats> {
        let now = now_millis();
        self.conn.execute(
            "UPDATE ai_usage_stats
             SET request_count = 0,
                 cache_hit_count = 0,
                 prompt_tokens = 0,
                 prompt_cache_hit_tokens = 0,
                 completion_tokens = 0,
                 estimated_cost_cny = 0.0,
                 updated_at = ?1
             WHERE id = 'total'",
            params![now],
        )?;
        self.get_ai_usage()
    }
}

fn normalize_scope(scope: Option<&str>) -> String {
    match scope.map(str::trim) {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => DEFAULT_SCOPE.to_string(),
    }
}

fn validate_theme(theme: &str) -> AppResult<&str> {
    if VALID_THEMES.contains(&theme) {
        Ok(theme)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported theme '{theme}'. Expected one of: {}",
            VALID_THEMES.join(", ")
        )))
    }
}

fn validate_width_mode(mode: &str) -> AppResult<&str> {
    if VALID_WIDTH_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported width_mode '{mode}'. Expected one of: {}",
            VALID_WIDTH_MODES.join(", ")
        )))
    }
}

fn validate_pdf_dark_style(style: &str) -> AppResult<&str> {
    if VALID_PDF_DARK_STYLES.contains(&style) {
        Ok(style)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported pdf_dark_style '{style}'. Expected one of: {}",
            VALID_PDF_DARK_STYLES.join(", ")
        )))
    }
}

fn clamp_finite_f64(value: f64, min: f64, max: f64, field: &str) -> AppResult<f64> {
    if !value.is_finite() {
        return Err(AppError::InvalidInput(format!(
            "Invalid non-finite value for '{field}'"
        )));
    }
    let clamped = value.clamp(min, max);
    Ok((clamped * 100.0).round() / 100.0)
}

fn normalize_hex_color(color: &str) -> AppResult<String> {
    let trimmed = color.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        Ok(trimmed.to_ascii_uppercase())
    } else {
        Err(AppError::InvalidInput(format!(
            "Invalid hex color '{color}'. Expected #RRGGBB"
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_default_clamp_and_reset() {
        let db = Database::open_in_memory().unwrap();
        let initial = db.get_settings(None).unwrap();
        assert_eq!(initial.scope, "global");
        assert_eq!(initial.theme, "default");
        assert_eq!(initial.custom_bg_color, "#FAF8F5");
        assert_eq!(initial.font_scale, 100);
        assert_eq!(initial.max_width_px, 720);
        assert_eq!(initial.width_mode, "fit-width");
        assert_eq!(initial.epub_width_mode, "fixed");
        assert_eq!(initial.pdf_width_mode, "auto");
        assert!((initial.line_height - 1.65).abs() < 1e-6);
        assert!((initial.paragraph_spacing_em - 0.45).abs() < 1e-6);

        let updated = db
            .update_settings(&SettingsPatch {
                scope: None,
                theme: Some("dark".into()),
                custom_bg_color: Some("#1a2b3c".into()),
                font_scale: Some(999),
                max_width_px: Some(200),
                width_mode: Some("fixed".into()),
                epub_width_mode: Some("fit-width".into()),
                pdf_width_mode: Some("fixed".into()),
                line_height: Some(3.5),
                paragraph_spacing_em: Some(2.5),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.theme, "dark");
        assert_eq!(updated.custom_bg_color, "#1A2B3C");
        assert_eq!(updated.font_scale, MAX_FONT_SCALE);
        assert_eq!(updated.max_width_px, MIN_MAX_WIDTH_PX);
        assert_eq!(updated.width_mode, "fixed");
        assert_eq!(updated.epub_width_mode, "fit-width");
        assert_eq!(updated.pdf_width_mode, "fixed");
        assert!((updated.line_height - MAX_LINE_HEIGHT).abs() < 1e-6);
        assert!((updated.paragraph_spacing_em - MAX_PARAGRAPH_SPACING_EM).abs() < 1e-6);

        let clamped_low = db
            .update_settings(&SettingsPatch {
                font_scale: Some(10),
                max_width_px: Some(5000),
                line_height: Some(0.5),
                paragraph_spacing_em: Some(-1.0),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(clamped_low.font_scale, MIN_FONT_SCALE);
        assert_eq!(clamped_low.max_width_px, MAX_MAX_WIDTH_PX);
        assert!((clamped_low.line_height - MIN_LINE_HEIGHT).abs() < 1e-6);
        assert!((clamped_low.paragraph_spacing_em - MIN_PARAGRAPH_SPACING_EM).abs() < 1e-6);

        // Invalid theme, width modes, non-finite floats, and color must be rejected
        assert!(db
            .update_settings(&SettingsPatch {
                theme: Some("neon-rainbow".into()),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                width_mode: Some("stretch-invalid".into()),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                epub_width_mode: Some("wide".into()),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                pdf_width_mode: Some("narrow".into()),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                line_height: Some(f64::NAN),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                paragraph_spacing_em: Some(f64::INFINITY),
                ..Default::default()
            })
            .is_err());
        assert!(db
            .update_settings(&SettingsPatch {
                custom_bg_color: Some("white".into()),
                ..Default::default()
            })
            .is_err());

        let reset = db.reset_settings(None).unwrap();
        assert_eq!(reset.theme, "default");
        assert_eq!(reset.custom_bg_color, "#FAF8F5");
        assert_eq!(reset.font_scale, 100);
        assert_eq!(reset.max_width_px, 720);
        assert_eq!(reset.width_mode, "fit-width");
        assert_eq!(reset.epub_width_mode, "fixed");
        assert_eq!(reset.pdf_width_mode, "auto");
        assert!((reset.line_height - 1.65).abs() < 1e-6);
        assert!((reset.paragraph_spacing_em - 0.45).abs() < 1e-6);
    }

    #[test]
    fn books_ordering_and_progress_clamping() {
        let db = Database::open_in_memory().unwrap();
        db.insert_book(&NewBookInput {
            id: "b1".into(),
            format: "epub".into(),
            file_path: "C:\\Books\\One.epub".into(),
            source_path: None,
            file_size: 100,
            file_mtime: 1000,
            title: "Book One".into(),
            author: "Author A".into(),
            cover_path: None,
            added_at: 100,
        })
        .unwrap();
        db.insert_book(&NewBookInput {
            id: "b2".into(),
            format: "pdf".into(),
            file_path: "C:\\Books\\Two.pdf".into(),
            source_path: None,
            file_size: 200,
            file_mtime: 2000,
            title: "Book Two".into(),
            author: "Author B".into(),
            cover_path: None,
            added_at: 200,
        })
        .unwrap();

        // Unread books ordered by added_at DESC
        let list = db.list_books().unwrap();
        assert_eq!(list[0].id, "b2");
        assert_eq!(list[1].id, "b1");

        // Opening b1 moves it to top and clamps progress
        db.save_reading_progress("b1", "epubcfi(/6/4!/4/2)", 1.5, 500)
            .unwrap();
        let list = db.list_books().unwrap();
        assert_eq!(list[0].id, "b1");
        assert_eq!(list[0].last_cfi.as_deref(), Some("epubcfi(/6/4!/4/2)"));
        assert!((list[0].progress - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn migrates_legacy_v1_database_without_format_or_width_mode() {
        let dir = std::env::temp_dir().join(format!("epub_legacy_db_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        // Case 1: v1.0 schema missing `books.format` and all v1.1/v1.2 settings columns
        let v10_path = dir.join("library_v10.db");
        {
            let conn = Connection::open(&v10_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE books (
                    id TEXT PRIMARY KEY,
                    file_path TEXT NOT NULL UNIQUE,
                    file_size INTEGER NOT NULL DEFAULT 0,
                    file_mtime INTEGER NOT NULL DEFAULT 0,
                    title TEXT NOT NULL,
                    author TEXT NOT NULL DEFAULT '',
                    cover_path TEXT,
                    status TEXT NOT NULL DEFAULT 'ok',
                    last_cfi TEXT,
                    progress REAL NOT NULL DEFAULT 0.0,
                    added_at INTEGER NOT NULL,
                    last_opened_at INTEGER
                );
                INSERT INTO books (id, file_path, title, author, added_at)
                VALUES ('legacy-1', 'C:\\Books\\Legacy.epub', 'Legacy Book', 'Author', 100);

                CREATE TABLE settings (
                    scope TEXT PRIMARY KEY,
                    theme TEXT NOT NULL DEFAULT 'default',
                    custom_bg_color TEXT NOT NULL DEFAULT '#FAF8F5',
                    font_scale INTEGER NOT NULL DEFAULT 100,
                    max_width_px INTEGER NOT NULL DEFAULT 760,
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO settings (scope, theme, custom_bg_color, font_scale, max_width_px, updated_at)
                VALUES ('global', 'sepia', '#FAF8F5', 120, 820, 1000);
                ",
            )
            .unwrap();
        }

        let db_v10 = Database::open(&v10_path).unwrap();
        let settings_v10 = db_v10.get_settings(None).unwrap();
        assert_eq!(settings_v10.theme, "sepia");
        assert_eq!(settings_v10.font_scale, 120);
        assert_eq!(settings_v10.max_width_px, 820);
        assert_eq!(settings_v10.width_mode, "fit-width");
        assert_eq!(settings_v10.epub_width_mode, "fixed");
        assert_eq!(settings_v10.pdf_width_mode, "auto");
        assert!((settings_v10.line_height - 1.65).abs() < 1e-6);
        assert!((settings_v10.paragraph_spacing_em - 0.45).abs() < 1e-6);

        let books_v10 = db_v10.list_books().unwrap();
        assert_eq!(books_v10.len(), 1);
        assert_eq!(books_v10[0].format, "epub");
        assert_eq!(books_v10[0].title, "Legacy Book");
        drop(db_v10);

        // Case 2: v1.1 schema with `books.format` and `settings.width_mode`, missing v1.2 columns
        let v11_path = dir.join("library_v11.db");
        {
            let conn = Connection::open(&v11_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE books (
                    id TEXT PRIMARY KEY,
                    format TEXT NOT NULL DEFAULT 'epub',
                    file_path TEXT NOT NULL UNIQUE,
                    file_size INTEGER NOT NULL DEFAULT 0,
                    file_mtime INTEGER NOT NULL DEFAULT 0,
                    title TEXT NOT NULL,
                    author TEXT NOT NULL DEFAULT '',
                    cover_path TEXT,
                    status TEXT NOT NULL DEFAULT 'ok',
                    last_cfi TEXT,
                    progress REAL NOT NULL DEFAULT 0.0,
                    added_at INTEGER NOT NULL,
                    last_opened_at INTEGER
                );
                INSERT INTO books (id, format, file_path, title, author, added_at)
                VALUES ('v11-epub', 'epub', 'C:\\Books\\Atomic.epub', 'Atomic Habits', 'James Clear', 100);
                INSERT INTO books (id, format, file_path, title, author, added_at)
                VALUES ('v11-pdf', 'pdf', 'C:\\Books\\nndl-v2.pdf', 'NNDL', 'Author', 200);

                CREATE TABLE settings (
                    scope TEXT PRIMARY KEY,
                    theme TEXT NOT NULL DEFAULT 'default',
                    custom_bg_color TEXT NOT NULL DEFAULT '#FAF8F5',
                    font_scale INTEGER NOT NULL DEFAULT 100,
                    max_width_px INTEGER NOT NULL DEFAULT 760,
                    width_mode TEXT NOT NULL DEFAULT 'fit-width',
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO settings (scope, theme, custom_bg_color, font_scale, max_width_px, width_mode, updated_at)
                VALUES ('global', 'dark', '#112233', 110, 760, 'fit-width', 2000);
                ",
            )
            .unwrap();
        }

        let db_v11 = Database::open(&v11_path).unwrap();
        let settings_v11 = db_v11.get_settings(None).unwrap();
        assert_eq!(settings_v11.theme, "dark");
        assert_eq!(settings_v11.custom_bg_color, "#112233");
        assert_eq!(settings_v11.font_scale, 110);
        assert_eq!(settings_v11.max_width_px, 760);
        assert_eq!(settings_v11.epub_width_mode, "fixed");
        assert_eq!(settings_v11.pdf_width_mode, "auto");
        assert!((settings_v11.line_height - 1.65).abs() < 1e-6);
        assert!((settings_v11.paragraph_spacing_em - 0.45).abs() < 1e-6);
        assert!(!settings_v11.pdf_trim_margins);
        assert_eq!(settings_v11.pdf_dark_style, "soft");

        let books_v11 = db_v11.list_books().unwrap();
        assert_eq!(books_v11.len(), 2);
        assert_eq!(books_v11[0].format, "pdf");
        assert_eq!(books_v11[1].format, "epub");

        drop(db_v11);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn per_book_pdf_settings_persist_independently_from_global() {
        let db = Database::open_in_memory().unwrap();
        let global_default = db.get_settings(Some("global")).unwrap();
        assert!(!global_default.pdf_trim_margins);
        assert_eq!(global_default.pdf_dark_style, "soft");

        // Requesting an uncustomized book scope falls back to global
        let fallback = db.get_settings(Some("book:pdf-1")).unwrap();
        assert_eq!(fallback.font_scale, 100);

        // Saving book-specific PDF view overrides does not alter global
        let updated = db
            .update_settings(&SettingsPatch {
                scope: Some("book:pdf-1".into()),
                font_scale: Some(135),
                pdf_trim_margins: Some(true),
                pdf_dark_style: Some("ink".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.scope, "book:pdf-1");
        assert_eq!(updated.font_scale, 135);
        assert!(updated.pdf_trim_margins);
        assert_eq!(updated.pdf_dark_style, "ink");

        let global_after = db.get_settings(Some("global")).unwrap();
        assert_eq!(global_after.font_scale, 100);
        assert!(!global_after.pdf_trim_margins);
        assert_eq!(global_after.pdf_dark_style, "soft");

        // Reject invalid pdf_dark_style
        let err = db.update_settings(&SettingsPatch {
            scope: Some("book:pdf-1".into()),
            pdf_dark_style: Some("neon".into()),
            ..Default::default()
        });
        assert!(err.is_err());
    }
}
