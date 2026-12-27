use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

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
pub const DEFAULT_EPUB_FLOW_MODE: &str = "scrolled";
pub const DEFAULT_EPUB_COLUMN_MODE: &str = "auto";
pub const DEFAULT_TOC_DOCKED: bool = false;
pub const DEFAULT_AI_DOCKED: bool = false;
pub const DEFAULT_LIBRARY_VIEW_MODE: &str = "grid";
pub const DEFAULT_DAILY_GOAL_MINUTES: i64 = 30;
pub const DEFAULT_PROSE_FONT_FAMILY: &str = "original";
pub const DEFAULT_FONT_WEIGHT_BOOST: i64 = 0;
pub const DEFAULT_PROSE_ALIGN: &str = "original";
pub const DEFAULT_RUNNING_CHROME_MODE: &str = "minimal";
pub const DEFAULT_PDF_VIEW_MODE: &str = "scroll-single";
pub const DEFAULT_PDF_COVER_ALONE: bool = true;
pub const DEFAULT_PDF_ROTATION_DEG: i64 = 0;
pub const DEFAULT_PDF_PAGE_ROTATIONS: &str = "{}";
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
pub const MIN_DAILY_GOAL_MINUTES: i64 = 5;
pub const MAX_DAILY_GOAL_MINUTES: i64 = 480;

const VALID_THEMES: &[&str] = &[
    "default",
    "sepia",
    "solarized-light",
    "soft-gray",
    "forest",
    "dark",
    "nord",
    "solarized-dark",
    "oled",
    "custom",
];
const VALID_WIDTH_MODES: &[&str] = &["auto", "fixed", "fit-width"];
const VALID_PDF_DARK_STYLES: &[&str] = &["soft", "ink"];
const VALID_EPUB_FLOW_MODES: &[&str] = &["scrolled", "paginated"];
const VALID_EPUB_COLUMN_MODES: &[&str] = &["auto", "single", "double"];
const VALID_LIBRARY_VIEW_MODES: &[&str] = &["grid", "list"];
const VALID_PROSE_FONT_FAMILIES: &[&str] = &["original", "serif", "sans", "humanist"];
const VALID_PROSE_ALIGNS: &[&str] = &["original", "justify", "left"];
const VALID_RUNNING_CHROME_MODES: &[&str] = &["off", "minimal", "book"];
const VALID_PDF_VIEW_MODES: &[&str] = &[
    "scroll-single",
    "scroll-spread",
    "paginated-single",
    "paginated-spread",
];
const VALID_READING_STATUSES: &[&str] = &["unread", "reading", "finished"];
const VALID_ANNOTATION_KINDS: &[&str] = &["bookmark", "highlight", "snapshot"];
const VALID_ANNOTATION_COLORS: &[&str] = &["amber", "sage", "sky", "rose"];
const DEFAULT_SHELF_COLOR: &str = "#64748B";
const DEFAULT_TAG_COLOR: &str = "#3B82F6";

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TagRecord {
    pub id: String,
    pub name: String,
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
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
    pub shelf_id: Option<String>,
    pub metadata_edited: bool,
    pub reading_status: String,
    pub total_reading_seconds: i64,
    #[serde(default)]
    pub tags: Vec<TagRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShelfRecord {
    pub id: String,
    pub name: String,
    pub color: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookInfoPatch {
    pub title: Option<String>,
    pub author: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub shelf_id: Option<Option<String>>,
    pub reading_status: Option<String>,
    pub reset_progress: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationRecord {
    pub id: String,
    pub book_id: String,
    pub kind: String,
    pub anchor: String,
    pub page_number: Option<i64>,
    pub chapter_label: String,
    pub quote: String,
    pub note: String,
    pub color: String,
    pub rects_json: Option<String>,
    pub image_path: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAnnotationInput {
    pub book_id: String,
    pub kind: String,
    pub anchor: String,
    pub page_number: Option<i64>,
    pub chapter_label: Option<String>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
    pub rects_json: Option<String>,
    pub image_path: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationPatch {
    pub note: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalAnnotationFilter {
    pub query: Option<String>,
    pub book_id: Option<String>,
    pub shelf_id: Option<String>,
    pub tag_id: Option<String>,
    pub kind: Option<String>,
    pub color: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalAnnotationItem {
    pub id: String,
    pub book_id: String,
    pub kind: String,
    pub anchor: String,
    pub page_number: Option<i64>,
    pub chapter_label: String,
    pub quote: String,
    pub note: String,
    pub color: String,
    pub rects_json: Option<String>,
    pub image_path: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub book_title: String,
    pub book_author: String,
    pub book_format: String,
    pub book_cover_path: Option<String>,
    pub book_shelf_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingDailyPoint {
    pub date: String,
    pub seconds_read: i64,
    pub sessions_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookReadingRankItem {
    pub book_id: String,
    pub title: String,
    pub author: String,
    pub format: String,
    pub cover_path: Option<String>,
    pub progress: f64,
    pub reading_status: String,
    pub total_reading_seconds: i64,
    pub last_opened_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingStatsSummary {
    pub total_seconds: i64,
    pub today_seconds: i64,
    pub current_streak_days: i64,
    pub longest_streak_days: i64,
    pub active_days_count: i64,
    pub finished_books_count: i64,
    pub total_books_count: i64,
    pub daily_goal_minutes: i64,
    pub daily_points: Vec<ReadingDailyPoint>,
    pub top_books: Vec<BookReadingRankItem>,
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
    pub epub_flow_mode: String,
    pub epub_column_mode: String,
    pub toc_docked: bool,
    pub ai_docked: bool,
    pub library_view_mode: String,
    pub daily_goal_minutes: i64,
    pub prose_font_family: String,
    pub font_weight_boost: i64,
    pub prose_align: String,
    pub running_chrome_mode: String,
    pub pdf_view_mode: String,
    pub pdf_cover_alone: bool,
    pub pdf_rotation_deg: i64,
    pub pdf_page_rotations: String,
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
    pub epub_flow_mode: Option<String>,
    pub epub_column_mode: Option<String>,
    pub toc_docked: Option<bool>,
    pub ai_docked: Option<bool>,
    pub library_view_mode: Option<String>,
    pub daily_goal_minutes: Option<i64>,
    pub prose_font_family: Option<String>,
    pub font_weight_boost: Option<i64>,
    pub prose_align: Option<String>,
    pub running_chrome_mode: Option<String>,
    pub pdf_view_mode: Option<String>,
    pub pdf_cover_alone: Option<bool>,
    pub pdf_rotation_deg: Option<i64>,
    pub pdf_page_rotations: Option<String>,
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
    pub vision_base_url: String,
    pub vision_api_key: String,
    pub vision_model: String,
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
    pub vision_base_url: Option<String>,
    pub vision_api_key: Option<String>,
    pub vision_model: Option<String>,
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
    pub starred_entries: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct AiCacheMetaInput<'a> {
    pub selection_kind: Option<&'a str>,
    pub context_text: Option<&'a str>,
    pub anchor: Option<&'a str>,
    pub page_number: Option<i64>,
    pub chapter_label: Option<&'a str>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiLookupFilter {
    pub query: Option<String>,
    pub book_id: Option<String>,
    pub shelf_id: Option<String>,
    pub tag_id: Option<String>,
    pub kind_group: Option<String>,
    pub starred_only: Option<bool>,
    pub due_only: Option<bool>,
    pub sort_by: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalAiLookupItem {
    pub cache_key: String,
    pub book_id: String,
    pub mode: String,
    pub selection_kind: String,
    pub selected_text: String,
    pub response_text: String,
    pub context_text: String,
    pub anchor: String,
    pub page_number: Option<i64>,
    pub chapter_label: String,
    pub lookup_count: i64,
    pub starred: bool,
    pub created_at: i64,
    pub last_accessed_at: i64,
    pub srs_repetitions: i64,
    pub srs_interval_days: f64,
    pub srs_ease_factor: f64,
    pub srs_due_at: i64,
    pub srs_last_reviewed_at: i64,
    pub book_title: String,
    pub book_author: String,
    pub book_format: String,
    pub book_cover_path: Option<String>,
    pub book_shelf_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VocabReviewResult {
    pub cache_key: String,
    pub srs_repetitions: i64,
    pub srs_interval_days: f64,
    pub srs_ease_factor: f64,
    pub srs_due_at: i64,
    pub srs_last_reviewed_at: i64,
}

pub fn classify_selection_kind_rust(mode: &str, raw_text: &str) -> &'static str {
    if mode.trim().eq_ignore_ascii_case("summary") {
        return "summary";
    }
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return "word";
    }
    let has_sentence_punct = trimmed.chars().any(|c| {
        matches!(
            c,
            '.' | '!' | '?' | '。' | '！' | '？' | ';' | '；' | '\n' | '\r'
        )
    });
    let words: Vec<&str> = trimmed.split_whitespace().collect();
    let collapsed = words.join(" ");
    let char_len = collapsed.chars().count();
    if !has_sentence_punct && words.len() <= 3 && char_len <= 42 {
        return "word";
    }
    if !has_sentence_punct && words.len() <= 8 && char_len <= 90 {
        return "phrase";
    }
    "sentence"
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

            CREATE TABLE IF NOT EXISTS shelves (
                id          TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                color       TEXT NOT NULL DEFAULT '#64748B',
                sort_order  INTEGER NOT NULL DEFAULT 0,
                created_at  INTEGER NOT NULL,
                updated_at  INTEGER NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_shelves_name_lower
                ON shelves (LOWER(name));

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
                last_opened_at  INTEGER,
                shelf_id              TEXT REFERENCES shelves(id) ON DELETE SET NULL,
                metadata_edited       INTEGER NOT NULL DEFAULT 0,
                reading_status        TEXT NOT NULL DEFAULT 'unread',
                total_reading_seconds INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_books_last_opened
                ON books (last_opened_at DESC, added_at DESC);

            CREATE TABLE IF NOT EXISTS tags (
                id         TEXT PRIMARY KEY,
                name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
                color      TEXT NOT NULL DEFAULT '#3B82F6',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS book_tags (
                book_id    TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                tag_id     TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (book_id, tag_id)
            );

            CREATE INDEX IF NOT EXISTS idx_book_tags_tag
                ON book_tags (tag_id);

            CREATE TABLE IF NOT EXISTS annotations (
                id            TEXT PRIMARY KEY,
                book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                kind          TEXT NOT NULL,
                anchor        TEXT NOT NULL,
                page_number   INTEGER,
                chapter_label TEXT NOT NULL DEFAULT '',
                quote         TEXT NOT NULL DEFAULT '',
                note          TEXT NOT NULL DEFAULT '',
                color         TEXT NOT NULL DEFAULT 'amber',
                rects_json    TEXT,
                image_path    TEXT,
                created_at    INTEGER NOT NULL,
                updated_at    INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_annotations_book_created
                ON annotations (book_id, created_at DESC);

            CREATE INDEX IF NOT EXISTS idx_annotations_book_kind
                ON annotations (book_id, kind, created_at DESC);

            CREATE INDEX IF NOT EXISTS idx_annotations_created
                ON annotations (created_at DESC);

            CREATE TABLE IF NOT EXISTS reading_daily_logs (
                book_id        TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                local_date     TEXT NOT NULL,
                seconds_read   INTEGER NOT NULL DEFAULT 0,
                sessions_count INTEGER NOT NULL DEFAULT 1,
                updated_at     INTEGER NOT NULL,
                PRIMARY KEY (book_id, local_date)
            );

            CREATE INDEX IF NOT EXISTS idx_reading_daily_date
                ON reading_daily_logs (local_date DESC);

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
                epub_flow_mode       TEXT NOT NULL DEFAULT 'scrolled',
                epub_column_mode     TEXT NOT NULL DEFAULT 'auto',
                toc_docked           INTEGER NOT NULL DEFAULT 0,
                ai_docked            INTEGER NOT NULL DEFAULT 0,
                library_view_mode    TEXT NOT NULL DEFAULT 'grid',
                daily_goal_minutes   INTEGER NOT NULL DEFAULT 30,
                prose_font_family    TEXT NOT NULL DEFAULT 'original',
                font_weight_boost    INTEGER NOT NULL DEFAULT 0,
                prose_align          TEXT NOT NULL DEFAULT 'original',
                running_chrome_mode  TEXT NOT NULL DEFAULT 'minimal',
                pdf_view_mode        TEXT NOT NULL DEFAULT 'scroll-single',
                pdf_cover_alone      INTEGER NOT NULL DEFAULT 1,
                pdf_rotation_deg     INTEGER NOT NULL DEFAULT 0,
                pdf_page_rotations   TEXT NOT NULL DEFAULT '{}',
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
                vision_base_url TEXT NOT NULL DEFAULT '',
                vision_api_key  TEXT NOT NULL DEFAULT '',
                vision_model    TEXT NOT NULL DEFAULT '',
                updated_at      INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_cache (
                cache_key            TEXT PRIMARY KEY,
                book_id              TEXT NOT NULL DEFAULT '',
                mode                 TEXT NOT NULL DEFAULT 'translate',
                selected_text        TEXT NOT NULL DEFAULT '',
                response_text        TEXT NOT NULL,
                created_at           INTEGER NOT NULL,
                selection_kind       TEXT NOT NULL DEFAULT 'sentence',
                context_text         TEXT NOT NULL DEFAULT '',
                anchor               TEXT NOT NULL DEFAULT '',
                page_number          INTEGER,
                chapter_label        TEXT NOT NULL DEFAULT '',
                lookup_count         INTEGER NOT NULL DEFAULT 1,
                starred              INTEGER NOT NULL DEFAULT 0,
                last_accessed_at     INTEGER NOT NULL DEFAULT 0,
                srs_repetitions      INTEGER NOT NULL DEFAULT 0,
                srs_interval_days    REAL NOT NULL DEFAULT 0.0,
                srs_ease_factor      REAL NOT NULL DEFAULT 2.5,
                srs_due_at           INTEGER NOT NULL DEFAULT 0,
                srs_last_reviewed_at INTEGER NOT NULL DEFAULT 0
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
        if !book_cols.iter().any(|c| c == "shelf_id") {
            self.conn.execute(
                "ALTER TABLE books ADD COLUMN shelf_id TEXT REFERENCES shelves(id) ON DELETE SET NULL",
                [],
            )?;
        }
        if !book_cols.iter().any(|c| c == "metadata_edited") {
            self.conn.execute(
                "ALTER TABLE books ADD COLUMN metadata_edited INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !book_cols.iter().any(|c| c == "reading_status") {
            self.conn.execute(
                "ALTER TABLE books ADD COLUMN reading_status TEXT NOT NULL DEFAULT 'unread'",
                [],
            )?;
        }
        if !book_cols.iter().any(|c| c == "total_reading_seconds") {
            self.conn.execute(
                "ALTER TABLE books ADD COLUMN total_reading_seconds INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        self.conn.execute_batch(
            "
            CREATE INDEX IF NOT EXISTS idx_books_source_path ON books (source_path);
            CREATE INDEX IF NOT EXISTS idx_books_shelf_id ON books (shelf_id);
            CREATE INDEX IF NOT EXISTS idx_books_file_path_lower ON books (LOWER(file_path));
            CREATE INDEX IF NOT EXISTS idx_books_source_path_lower ON books (LOWER(source_path));
            ",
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
            (
                "epub_flow_mode",
                "ALTER TABLE settings ADD COLUMN epub_flow_mode TEXT NOT NULL DEFAULT 'scrolled'",
            ),
            (
                "epub_column_mode",
                "ALTER TABLE settings ADD COLUMN epub_column_mode TEXT NOT NULL DEFAULT 'auto'",
            ),
            (
                "toc_docked",
                "ALTER TABLE settings ADD COLUMN toc_docked INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "ai_docked",
                "ALTER TABLE settings ADD COLUMN ai_docked INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "library_view_mode",
                "ALTER TABLE settings ADD COLUMN library_view_mode TEXT NOT NULL DEFAULT 'grid'",
            ),
            (
                "daily_goal_minutes",
                "ALTER TABLE settings ADD COLUMN daily_goal_minutes INTEGER NOT NULL DEFAULT 30",
            ),
            (
                "prose_font_family",
                "ALTER TABLE settings ADD COLUMN prose_font_family TEXT NOT NULL DEFAULT 'original'",
            ),
            (
                "font_weight_boost",
                "ALTER TABLE settings ADD COLUMN font_weight_boost INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "prose_align",
                "ALTER TABLE settings ADD COLUMN prose_align TEXT NOT NULL DEFAULT 'original'",
            ),
            (
                "running_chrome_mode",
                "ALTER TABLE settings ADD COLUMN running_chrome_mode TEXT NOT NULL DEFAULT 'minimal'",
            ),
            (
                "pdf_view_mode",
                "ALTER TABLE settings ADD COLUMN pdf_view_mode TEXT NOT NULL DEFAULT 'scroll-single'",
            ),
            (
                "pdf_cover_alone",
                "ALTER TABLE settings ADD COLUMN pdf_cover_alone INTEGER NOT NULL DEFAULT 1",
            ),
            (
                "pdf_rotation_deg",
                "ALTER TABLE settings ADD COLUMN pdf_rotation_deg INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "pdf_page_rotations",
                "ALTER TABLE settings ADD COLUMN pdf_page_rotations TEXT NOT NULL DEFAULT '{}'",
            ),
        ];
        for (col_name, ddl) in settings_migrations {
            if !settings_cols.iter().any(|c| c == col_name) {
                self.conn.execute(ddl, [])?;
            }
        }

        let ann_cols = self.table_columns("annotations")?;
        if !ann_cols.iter().any(|c| c == "image_path") {
            self.conn
                .execute("ALTER TABLE annotations ADD COLUMN image_path TEXT", [])?;
        }

        let ai_cfg_cols = self.table_columns("ai_config")?;
        for (col_name, ddl) in [
            (
                "vision_base_url",
                "ALTER TABLE ai_config ADD COLUMN vision_base_url TEXT NOT NULL DEFAULT ''",
            ),
            (
                "vision_api_key",
                "ALTER TABLE ai_config ADD COLUMN vision_api_key TEXT NOT NULL DEFAULT ''",
            ),
            (
                "vision_model",
                "ALTER TABLE ai_config ADD COLUMN vision_model TEXT NOT NULL DEFAULT ''",
            ),
        ] {
            if !ai_cfg_cols.iter().any(|c| c == col_name) {
                self.conn.execute(ddl, [])?;
            }
        }

        let ai_cache_cols = self.table_columns("ai_cache")?;
        let ai_cache_migrations: &[(&str, &str)] = &[
            (
                "selection_kind",
                "ALTER TABLE ai_cache ADD COLUMN selection_kind TEXT NOT NULL DEFAULT 'sentence'",
            ),
            (
                "context_text",
                "ALTER TABLE ai_cache ADD COLUMN context_text TEXT NOT NULL DEFAULT ''",
            ),
            (
                "anchor",
                "ALTER TABLE ai_cache ADD COLUMN anchor TEXT NOT NULL DEFAULT ''",
            ),
            (
                "page_number",
                "ALTER TABLE ai_cache ADD COLUMN page_number INTEGER",
            ),
            (
                "chapter_label",
                "ALTER TABLE ai_cache ADD COLUMN chapter_label TEXT NOT NULL DEFAULT ''",
            ),
            (
                "lookup_count",
                "ALTER TABLE ai_cache ADD COLUMN lookup_count INTEGER NOT NULL DEFAULT 1",
            ),
            (
                "starred",
                "ALTER TABLE ai_cache ADD COLUMN starred INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "last_accessed_at",
                "ALTER TABLE ai_cache ADD COLUMN last_accessed_at INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "srs_repetitions",
                "ALTER TABLE ai_cache ADD COLUMN srs_repetitions INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "srs_interval_days",
                "ALTER TABLE ai_cache ADD COLUMN srs_interval_days REAL NOT NULL DEFAULT 0.0",
            ),
            (
                "srs_ease_factor",
                "ALTER TABLE ai_cache ADD COLUMN srs_ease_factor REAL NOT NULL DEFAULT 2.5",
            ),
            (
                "srs_due_at",
                "ALTER TABLE ai_cache ADD COLUMN srs_due_at INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "srs_last_reviewed_at",
                "ALTER TABLE ai_cache ADD COLUMN srs_last_reviewed_at INTEGER NOT NULL DEFAULT 0",
            ),
        ];
        for (col_name, ddl) in ai_cache_migrations {
            if !ai_cache_cols.iter().any(|c| c == col_name) {
                self.conn.execute(ddl, [])?;
            }
        }
        self.conn.execute_batch(
            "
            CREATE INDEX IF NOT EXISTS idx_ai_cache_last_accessed
                ON ai_cache (last_accessed_at DESC);
            CREATE INDEX IF NOT EXISTS idx_ai_cache_starred
                ON ai_cache (starred, last_accessed_at DESC);
            CREATE INDEX IF NOT EXISTS idx_ai_cache_srs_due
                ON ai_cache (srs_due_at ASC);
            CREATE INDEX IF NOT EXISTS idx_ai_cache_mode_kind
                ON ai_cache (mode, selection_kind, last_accessed_at DESC);
            ",
        )?;

        // Phase 3: Ensure default global settings row exists AFTER all migrations complete
        self.conn.execute(
            "INSERT OR IGNORE INTO settings (
                scope, theme, custom_bg_color, font_scale, max_width_px,
                width_mode, epub_width_mode, pdf_width_mode, line_height,
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style,
                epub_flow_mode, epub_column_mode, toc_docked, ai_docked,
                library_view_mode, daily_goal_minutes,
                prose_font_family, font_weight_boost, prose_align, running_chrome_mode,
                pdf_view_mode, pdf_cover_alone, pdf_rotation_deg, pdf_page_rotations,
                updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27)",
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
                DEFAULT_EPUB_FLOW_MODE,
                DEFAULT_EPUB_COLUMN_MODE,
                if DEFAULT_TOC_DOCKED { 1_i64 } else { 0_i64 },
                if DEFAULT_AI_DOCKED { 1_i64 } else { 0_i64 },
                DEFAULT_LIBRARY_VIEW_MODE,
                DEFAULT_DAILY_GOAL_MINUTES,
                DEFAULT_PROSE_FONT_FAMILY,
                DEFAULT_FONT_WEIGHT_BOOST,
                DEFAULT_PROSE_ALIGN,
                DEFAULT_RUNNING_CHROME_MODE,
                DEFAULT_PDF_VIEW_MODE,
                if DEFAULT_PDF_COVER_ALONE { 1_i64 } else { 0_i64 },
                DEFAULT_PDF_ROTATION_DEG,
                DEFAULT_PDF_PAGE_ROTATIONS,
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

        if user_version < 3 {
            self.conn.execute(
                "UPDATE books
                 SET reading_status = CASE
                     WHEN progress >= 0.99 THEN 'finished'
                     WHEN progress > 0.0 OR last_cfi IS NOT NULL THEN 'reading'
                     ELSE 'unread'
                 END
                 WHERE reading_status = 'unread'",
                [],
            )?;
            self.conn.execute_batch("PRAGMA user_version = 3;")?;
        }

        if user_version < 4 {
            self.conn.execute_batch("PRAGMA user_version = 4;")?;
        }

        if user_version < 5 {
            self.conn.execute(
                "UPDATE ai_cache SET last_accessed_at = created_at WHERE last_accessed_at <= 0",
                [],
            )?;
            let legacy_rows: Vec<(String, String, String)> = {
                let mut stmt = self
                    .conn
                    .prepare("SELECT cache_key, mode, selected_text FROM ai_cache")?;
                let mapped = stmt
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    })?
                    .collect::<Result<Vec<_>, _>>()?;
                mapped
            };
            if !legacy_rows.is_empty() {
                let tx = self.conn.unchecked_transaction()?;
                {
                    let mut upd = tx.prepare(
                        "UPDATE ai_cache SET selection_kind = ?1 WHERE cache_key = ?2",
                    )?;
                    for (cache_key, mode, selected_text) in &legacy_rows {
                        let kind = classify_selection_kind_rust(mode, selected_text);
                        upd.execute(params![kind, cache_key])?;
                    }
                }
                tx.commit()?;
            }
            self.conn.execute_batch("PRAGMA user_version = 5;")?;
        }

        if user_version < 6 {
            self.conn.execute_batch("PRAGMA user_version = 6;")?;
        }

        self.conn.execute(
            "INSERT OR IGNORE INTO ai_config (
                id, base_url, api_key, model, target_lang, thinking_mode, auto_translate,
                vision_base_url, vision_api_key, vision_model, updated_at
             )
             VALUES ('default', ?1, '', ?2, ?3, 0, 0, '', '', '', ?4)",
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

    pub fn vacuum_into(&self, target_path: &Path) -> AppResult<()> {
        if target_path.exists() {
            let _ = std::fs::remove_file(target_path);
        }
        let escaped = target_path.to_string_lossy().replace('\'', "''");
        self.conn
            .execute_batch(&format!("VACUUM INTO '{escaped}';"))?;
        Ok(())
    }

    pub fn connection_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }

    pub fn remap_managed_paths(
        &self,
        covers_dir: &Path,
        snippets_dir: &Path,
        library_dir: &Path,
    ) -> AppResult<()> {
        let book_rows: Vec<(String, String, Option<String>)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id, file_path, cover_path FROM books")?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        let ann_rows: Vec<(String, String)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id, image_path FROM annotations WHERE image_path IS NOT NULL AND image_path != ''")?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let tx = self.conn.unchecked_transaction()?;
        {
            let mut upd_book = tx.prepare(
                "UPDATE books SET file_path = ?1, cover_path = ?2, status = ?3 WHERE id = ?4",
            )?;
            for (id, file_path, cover_path) in book_rows {
                let mut next_file = file_path.clone();
                if let Some(fname) = Path::new(&file_path).file_name().and_then(|n| n.to_str()) {
                    let candidate = library_dir.join(fname);
                    if candidate.is_file() {
                        next_file = candidate.to_string_lossy().into_owned();
                    }
                }
                let next_cover = cover_path.as_deref().and_then(|cp| {
                    Path::new(cp).file_name().and_then(|n| n.to_str()).and_then(|fname| {
                        let candidate = covers_dir.join(fname);
                        if candidate.is_file() {
                            Some(candidate.to_string_lossy().into_owned())
                        } else {
                            Some(cp.to_string())
                        }
                    })
                });
                let status = if Path::new(&next_file).is_file() {
                    "ok"
                } else {
                    "missing"
                };
                upd_book.execute(params![next_file, next_cover, status, id])?;
            }

            let mut upd_ann =
                tx.prepare("UPDATE annotations SET image_path = ?1 WHERE id = ?2")?;
            for (id, img_path) in ann_rows {
                if let Some(fname) = Path::new(&img_path).file_name().and_then(|n| n.to_str()) {
                    let candidate = snippets_dir.join(fname);
                    if candidate.is_file() {
                        upd_ann.execute(params![candidate.to_string_lossy().into_owned(), id])?;
                    }
                }
            }
        }
        tx.commit()?;
        Ok(())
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
        let meta_edited_int: i64 = row.get(15)?;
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
                shelf_id: row.get(14)?,
                metadata_edited: meta_edited_int != 0,
                reading_status: row.get(16)?,
                total_reading_seconds: row.get(17)?,
                tags: Vec::new(),
            },
            source_path: row.get(3)?,
            file_size: row.get(4)?,
            file_mtime: row.get(5)?,
        })
    }

    fn load_tags_map(&self) -> AppResult<std::collections::HashMap<String, Vec<TagRecord>>> {
        let mut stmt = self.conn.prepare(
            "SELECT bt.book_id, t.id, t.name, t.color, t.created_at, t.updated_at
             FROM book_tags bt
             INNER JOIN tags t ON t.id = bt.tag_id
             ORDER BY LOWER(t.name) ASC",
        )?;
        let mut map: std::collections::HashMap<String, Vec<TagRecord>> =
            std::collections::HashMap::new();
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                TagRecord {
                    id: row.get(1)?,
                    name: row.get(2)?,
                    color: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                },
            ))
        })?;
        for row in rows {
            let (book_id, tag) = row?;
            map.entry(book_id).or_default().push(tag);
        }
        Ok(map)
    }

    fn load_tags_for_book(&self, book_id: &str) -> AppResult<Vec<TagRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT t.id, t.name, t.color, t.created_at, t.updated_at
             FROM book_tags bt
             INNER JOIN tags t ON t.id = bt.tag_id
             WHERE bt.book_id = ?1
             ORDER BY LOWER(t.name) ASC",
        )?;
        let rows = stmt
            .query_map(params![book_id], |row| {
                Ok(TagRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn list_books(&self) -> AppResult<Vec<BookRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
             FROM books
             ORDER BY COALESCE(last_opened_at, 0) DESC, added_at DESC",
        )?;
        let rows = stmt
            .query_map([], Self::row_to_stored_book)?
            .collect::<Result<Vec<_>, _>>()?;
        let mut tags_map = self.load_tags_map()?;
        Ok(rows
            .into_iter()
            .map(|mut s| {
                if let Some(tags) = tags_map.remove(&s.record.id) {
                    s.record.tags = tags;
                }
                s.record
            })
            .collect())
    }

    pub fn list_stored_books(&self) -> AppResult<Vec<StoredBook>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
             FROM books",
        )?;
        let rows = stmt
            .query_map([], Self::row_to_stored_book)?
            .collect::<Result<Vec<_>, _>>()?;
        let mut tags_map = self.load_tags_map()?;
        Ok(rows
            .into_iter()
            .map(|mut s| {
                if let Some(tags) = tags_map.remove(&s.record.id) {
                    s.record.tags = tags;
                }
                s
            })
            .collect())
    }

    pub fn get_book(&self, book_id: &str) -> AppResult<Option<StoredBook>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                        status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                        reading_status, total_reading_seconds
                 FROM books
                 WHERE id = ?1",
                params![book_id],
                Self::row_to_stored_book,
            )
            .optional()?;
        if let Some(mut book) = row {
            book.record.tags = self.load_tags_for_book(&book.record.id)?;
            Ok(Some(book))
        } else {
            Ok(None)
        }
    }

    pub fn find_book_by_path(&self, path: &str) -> AppResult<Option<StoredBook>> {
        let sql = if cfg!(windows) {
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
             FROM books
             WHERE LOWER(file_path) = LOWER(?1) OR LOWER(source_path) = LOWER(?1)"
        } else {
            "SELECT id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                    status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                    reading_status, total_reading_seconds
             FROM books
             WHERE file_path = ?1 OR source_path = ?1"
        };
        let row = self
            .conn
            .query_row(sql, params![path], Self::row_to_stored_book)
            .optional()?;
        if let Some(mut book) = row {
            book.record.tags = self.load_tags_for_book(&book.record.id)?;
            Ok(Some(book))
        } else {
            Ok(None)
        }
    }

    pub fn insert_book(&self, input: &NewBookInput) -> AppResult<BookRecord> {
        self.conn.execute(
            "INSERT INTO books (
                id, format, file_path, source_path, file_size, file_mtime, title, author, cover_path,
                status, last_cfi, progress, added_at, last_opened_at, shelf_id, metadata_edited,
                reading_status, total_reading_seconds
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'ok', NULL, 0.0, ?10, NULL, NULL, 0, 'unread', 0)",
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
            shelf_id: None,
            metadata_edited: false,
            reading_status: "unread".to_string(),
            total_reading_seconds: 0,
            tags: Vec::new(),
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
                 title = CASE WHEN metadata_edited != 0 THEN title ELSE ?6 END,
                 author = CASE WHEN metadata_edited != 0 THEN author ELSE ?7 END,
                 cover_path = CASE WHEN metadata_edited != 0 THEN cover_path ELSE ?8 END,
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

    pub fn set_book_custom_cover(&self, book_id: &str, cover_path: Option<&str>) -> AppResult<BookRecord> {
        let affected = self.conn.execute(
            "UPDATE books SET cover_path = ?1, metadata_edited = 1 WHERE id = ?2",
            params![cover_path, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        self.get_book(book_id)?
            .map(|b| b.record)
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))
    }

    pub fn update_book_info(&self, book_id: &str, patch: &BookInfoPatch) -> AppResult<BookRecord> {
        let current = self
            .get_book(book_id)?
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?
            .record;

        let mut next_title = current.title.clone();
        let mut next_author = current.author.clone();
        let mut metadata_edited = current.metadata_edited;

        if let Some(raw_title) = patch.title.as_deref() {
            let trimmed = raw_title.trim();
            if trimmed.is_empty() {
                return Err(AppError::InvalidInput("Book title cannot be empty".to_string()));
            }
            next_title = trimmed.to_string();
            metadata_edited = true;
        }
        if let Some(raw_author) = patch.author.as_deref() {
            next_author = raw_author.trim().to_string();
            metadata_edited = true;
        }

        let next_shelf_id = match &patch.shelf_id {
            Some(Some(sid)) => {
                let trimmed = sid.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    self.ensure_shelf_exists(trimmed)?;
                    Some(trimmed.to_string())
                }
            }
            Some(None) => None,
            None => current.shelf_id.clone(),
        };

        let reset_progress = patch.reset_progress.unwrap_or(false);
        let (next_cfi, next_progress, next_reading_status) = if reset_progress {
            (None, 0.0_f64, "unread".to_string())
        } else {
            let status = match patch.reading_status.as_deref() {
                Some(s) => validate_reading_status(s)?.to_string(),
                None => current.reading_status.clone(),
            };
            let prog = if status == "finished" && current.progress < 1.0 {
                1.0
            } else if status == "unread" {
                0.0
            } else {
                current.progress
            };
            let cfi = if status == "unread" {
                None
            } else {
                current.last_cfi.clone()
            };
            (cfi, prog, status)
        };

        self.conn.execute(
            "UPDATE books
             SET title = ?1,
                 author = ?2,
                 shelf_id = ?3,
                 metadata_edited = ?4,
                 reading_status = ?5,
                 progress = ?6,
                 last_cfi = ?7
             WHERE id = ?8",
            params![
                next_title,
                next_author,
                next_shelf_id,
                if metadata_edited { 1_i64 } else { 0_i64 },
                next_reading_status,
                next_progress,
                next_cfi,
                book_id
            ],
        )?;

        self.get_book(book_id)?
            .map(|b| b.record)
            .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))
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
             SET last_cfi = ?1,
                 progress = ?2,
                 last_opened_at = ?3,
                 reading_status = CASE
                     WHEN ?2 >= 0.99 THEN 'finished'
                     WHEN reading_status = 'finished' THEN 'finished'
                     ELSE 'reading'
                 END
             WHERE id = ?4",
            params![cfi, clamped_progress, opened_at, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        Ok(())
    }

    pub fn delete_book(&self, book_id: &str) -> AppResult<(Option<String>, String, Vec<String>)> {
        let existing = self.get_book(book_id)?;
        let Some(book) = existing else {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        };
        let snippet_paths: Vec<String> = {
            let mut stmt = self.conn.prepare(
                "SELECT image_path FROM annotations WHERE book_id = ?1 AND image_path IS NOT NULL AND image_path != ''",
            )?;
            let rows = stmt
                .query_map(params![book_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM book_tags WHERE book_id = ?1", params![book_id])?;
        tx.execute("DELETE FROM annotations WHERE book_id = ?1", params![book_id])?;
        tx.execute(
            "DELETE FROM reading_daily_logs WHERE book_id = ?1",
            params![book_id],
        )?;
        tx.execute(
            "DELETE FROM settings WHERE scope = ?1",
            params![format!("book:{book_id}")],
        )?;
        tx.execute("DELETE FROM ai_cache WHERE book_id = ?1", params![book_id])?;
        tx.execute("DELETE FROM books WHERE id = ?1", params![book_id])?;
        tx.commit()?;
        Ok((book.record.cover_path, book.record.file_path, snippet_paths))
    }

    pub fn batch_update_reading_status(
        &self,
        book_ids: &[String],
        reading_status: &str,
    ) -> AppResult<usize> {
        let valid = validate_reading_status(reading_status)?;
        if book_ids.is_empty() {
            return Ok(0);
        }
        let tx = self.conn.unchecked_transaction()?;
        let mut updated = 0usize;
        {
            let mut stmt = tx.prepare(
                "UPDATE books
                 SET reading_status = ?1,
                     progress = CASE
                         WHEN ?1 = 'finished' AND progress < 1.0 THEN 1.0
                         WHEN ?1 = 'unread' THEN 0.0
                         ELSE progress
                     END,
                     last_cfi = CASE
                         WHEN ?1 = 'unread' THEN NULL
                         ELSE last_cfi
                     END
                 WHERE id = ?2",
            )?;
            for id in book_ids {
                updated += stmt.execute(params![valid, id])?;
            }
        }
        tx.commit()?;
        Ok(updated)
    }

    pub fn count_books(&self) -> AppResult<usize> {
        let count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM books", [], |row| row.get(0))?;
        Ok(count.max(0) as usize)
    }

    // -------------------------------------------------------------------------
    // Shelves (Bookshelf Folders) CRUD
    // -------------------------------------------------------------------------

    fn ensure_shelf_exists(&self, shelf_id: &str) -> AppResult<()> {
        let exists: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM shelves WHERE id = ?1",
                params![shelf_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::NotFound(format!("Folder {shelf_id} not found")));
        }
        Ok(())
    }

    pub fn list_shelves(&self) -> AppResult<Vec<ShelfRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, color, sort_order, created_at, updated_at
             FROM shelves
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ShelfRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    sort_order: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_shelf(&self, name: &str, color: Option<&str>) -> AppResult<ShelfRecord> {
        let clean_name = validate_shelf_name(name)?;
        let dup: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM shelves WHERE LOWER(name) = LOWER(?1)",
                params![clean_name],
                |row| row.get(0),
            )
            .optional()?;
        if dup.is_some() {
            return Err(AppError::InvalidInput(format!(
                "A folder named '{clean_name}' already exists"
            )));
        }

        let clean_color = match color {
            Some(c) => normalize_hex_color(c)?,
            None => DEFAULT_SHELF_COLOR.to_string(),
        };
        let next_order: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM shelves",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        let id = Uuid::new_v4().to_string();
        let now = now_millis();

        self.conn.execute(
            "INSERT INTO shelves (id, name, color, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, clean_name, clean_color, next_order, now, now],
        )?;

        Ok(ShelfRecord {
            id,
            name: clean_name,
            color: clean_color,
            sort_order: next_order,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn rename_shelf(
        &self,
        id: &str,
        name: &str,
        color: Option<&str>,
    ) -> AppResult<ShelfRecord> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, name, color, sort_order, created_at, updated_at FROM shelves WHERE id = ?1",
                params![id],
                |row| {
                    Ok(ShelfRecord {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        color: row.get(2)?,
                        sort_order: row.get(3)?,
                        created_at: row.get(4)?,
                        updated_at: row.get(5)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Folder {id} not found")))?;

        let clean_name = validate_shelf_name(name)?;
        let dup: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM shelves WHERE LOWER(name) = LOWER(?1) AND id != ?2",
                params![clean_name, id],
                |row| row.get(0),
            )
            .optional()?;
        if dup.is_some() {
            return Err(AppError::InvalidInput(format!(
                "A folder named '{clean_name}' already exists"
            )));
        }

        let clean_color = match color {
            Some(c) => normalize_hex_color(c)?,
            None => existing.color,
        };
        let now = now_millis();
        self.conn.execute(
            "UPDATE shelves SET name = ?1, color = ?2, updated_at = ?3 WHERE id = ?4",
            params![clean_name, clean_color, now, id],
        )?;

        Ok(ShelfRecord {
            id: existing.id,
            name: clean_name,
            color: clean_color,
            sort_order: existing.sort_order,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn delete_shelf(&self, id: &str) -> AppResult<()> {
        self.ensure_shelf_exists(id)?;
        let tx = self.conn.unchecked_transaction()?;
        tx.execute(
            "UPDATE books SET shelf_id = NULL WHERE shelf_id = ?1",
            params![id],
        )?;
        tx.execute("DELETE FROM shelves WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(())
    }

    pub fn move_books_to_shelf(
        &self,
        book_ids: &[String],
        shelf_id: Option<&str>,
    ) -> AppResult<usize> {
        let target_shelf = match shelf_id.map(str::trim) {
            Some(s) if !s.is_empty() => {
                self.ensure_shelf_exists(s)?;
                Some(s.to_string())
            }
            _ => None,
        };
        if book_ids.is_empty() {
            return Ok(0);
        }

        let tx = self.conn.unchecked_transaction()?;
        let mut updated = 0usize;
        {
            let mut stmt = tx.prepare("UPDATE books SET shelf_id = ?1 WHERE id = ?2")?;
            for book_id in book_ids {
                updated += stmt.execute(params![target_shelf, book_id])?;
            }
        }
        tx.commit()?;
        Ok(updated)
    }

    // -------------------------------------------------------------------------
    // Multi-Tags (Many-to-Many) CRUD
    // -------------------------------------------------------------------------

    pub fn list_tags(&self) -> AppResult<Vec<TagRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, color, created_at, updated_at
             FROM tags
             ORDER BY LOWER(name) ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(TagRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_tag(&self, name: &str, color: Option<&str>) -> AppResult<TagRecord> {
        let clean_name = validate_tag_name(name)?;
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, color, created_at, updated_at FROM tags WHERE LOWER(name) = LOWER(?1)",
                params![clean_name],
                |row| {
                    Ok(TagRecord {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        color: row.get(2)?,
                        created_at: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                },
            )
            .optional()?
        {
            return Ok(existing);
        }
        let clean_color = match color {
            Some(c) => normalize_hex_color(c)?,
            None => DEFAULT_TAG_COLOR.to_string(),
        };
        let id = Uuid::new_v4().to_string();
        let now = now_millis();
        self.conn.execute(
            "INSERT INTO tags (id, name, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, clean_name, clean_color, now, now],
        )?;
        Ok(TagRecord {
            id,
            name: clean_name,
            color: clean_color,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_tag(&self, id: &str, name: &str, color: Option<&str>) -> AppResult<TagRecord> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, name, color, created_at, updated_at FROM tags WHERE id = ?1",
                params![id],
                |row| {
                    Ok(TagRecord {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        color: row.get(2)?,
                        created_at: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Tag {id} not found")))?;
        let clean_name = validate_tag_name(name)?;
        let dup: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM tags WHERE LOWER(name) = LOWER(?1) AND id != ?2",
                params![clean_name, id],
                |r| r.get(0),
            )
            .optional()?;
        if dup.is_some() {
            return Err(AppError::InvalidInput(format!(
                "A tag named '{clean_name}' already exists"
            )));
        }
        let clean_color = match color {
            Some(c) => normalize_hex_color(c)?,
            None => existing.color,
        };
        let now = now_millis();
        self.conn.execute(
            "UPDATE tags SET name = ?1, color = ?2, updated_at = ?3 WHERE id = ?4",
            params![clean_name, clean_color, now, id],
        )?;
        Ok(TagRecord {
            id: existing.id,
            name: clean_name,
            color: clean_color,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn delete_tag(&self, id: &str) -> AppResult<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM book_tags WHERE tag_id = ?1", params![id])?;
        let affected = tx.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Tag {id} not found")));
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_book_tags(&self, book_id: &str, tag_ids: &[String]) -> AppResult<Vec<TagRecord>> {
        if self.get_book(book_id)?.is_none() {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }
        let now = now_millis();
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM book_tags WHERE book_id = ?1", params![book_id])?;
        {
            let mut stmt = tx.prepare(
                "INSERT OR IGNORE INTO book_tags (book_id, tag_id, created_at) VALUES (?1, ?2, ?3)",
            )?;
            for tag_id in tag_ids {
                let tid = tag_id.trim();
                if !tid.is_empty() {
                    stmt.execute(params![book_id, tid, now])?;
                }
            }
        }
        tx.commit()?;
        self.load_tags_for_book(book_id)
    }

    pub fn batch_add_tag_to_books(&self, book_ids: &[String], tag_id: &str) -> AppResult<usize> {
        if book_ids.is_empty() {
            return Ok(0);
        }
        let tid = tag_id.trim();
        let exists: Option<String> = self
            .conn
            .query_row("SELECT id FROM tags WHERE id = ?1", params![tid], |r| r.get(0))
            .optional()?;
        if exists.is_none() {
            return Err(AppError::NotFound(format!("Tag {tid} not found")));
        }
        let now = now_millis();
        let tx = self.conn.unchecked_transaction()?;
        let mut added = 0usize;
        {
            let mut stmt = tx.prepare(
                "INSERT OR IGNORE INTO book_tags (book_id, tag_id, created_at) VALUES (?1, ?2, ?3)",
            )?;
            for book_id in book_ids {
                added += stmt.execute(params![book_id, tid, now])?;
            }
        }
        tx.commit()?;
        Ok(added)
    }

    // -------------------------------------------------------------------------
    // Bookmarks & Highlights CRUD
    // -------------------------------------------------------------------------

    fn row_to_annotation(row: &rusqlite::Row<'_>) -> rusqlite::Result<AnnotationRecord> {
        Ok(AnnotationRecord {
            id: row.get(0)?,
            book_id: row.get(1)?,
            kind: row.get(2)?,
            anchor: row.get(3)?,
            page_number: row.get(4)?,
            chapter_label: row.get(5)?,
            quote: row.get(6)?,
            note: row.get(7)?,
            color: row.get(8)?,
            rects_json: row.get(9)?,
            image_path: row.get(10)?,
            created_at: row.get(11)?,
            updated_at: row.get(12)?,
        })
    }

    pub fn list_annotations(&self, book_id: &str) -> AppResult<Vec<AnnotationRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, book_id, kind, anchor, page_number, chapter_label, quote, note, color,
                    rects_json, image_path, created_at, updated_at
             FROM annotations
             WHERE book_id = ?1
             ORDER BY created_at DESC",
        )?;
        let rows = stmt
            .query_map(params![book_id], Self::row_to_annotation)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_annotation(&self, input: &NewAnnotationInput) -> AppResult<AnnotationRecord> {
        if self.get_book(&input.book_id)?.is_none() {
            return Err(AppError::NotFound(format!("Book {} not found", input.book_id)));
        }
        let kind = validate_annotation_kind(input.kind.trim())?;
        let anchor = input.anchor.trim();
        if anchor.is_empty() {
            return Err(AppError::InvalidInput("Annotation anchor cannot be empty".to_string()));
        }
        let color = match input.color.as_deref() {
            Some(c) => validate_annotation_color(c.trim())?,
            None => "amber",
        };
        let chapter_label = input
            .chapter_label
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_string();
        let quote = input.quote.as_deref().unwrap_or("").trim().to_string();
        let note = input.note.as_deref().unwrap_or("").trim().to_string();

        if kind == "bookmark" {
            let existing = self
                .conn
                .query_row(
                    "SELECT id, book_id, kind, anchor, page_number, chapter_label, quote, note, color,
                            rects_json, image_path, created_at, updated_at
                     FROM annotations
                     WHERE book_id = ?1 AND kind = 'bookmark' AND anchor = ?2",
                    params![input.book_id, anchor],
                    Self::row_to_annotation,
                )
                .optional()?;
            if let Some(found) = existing {
                return Ok(found);
            }
        }

        let id = Uuid::new_v4().to_string();
        let now = now_millis();
        self.conn.execute(
            "INSERT INTO annotations (
                id, book_id, kind, anchor, page_number, chapter_label, quote, note, color,
                rects_json, image_path, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                id,
                input.book_id,
                kind,
                anchor,
                input.page_number,
                chapter_label,
                quote,
                note,
                color,
                input.rects_json,
                input.image_path,
                now,
                now
            ],
        )?;

        Ok(AnnotationRecord {
            id,
            book_id: input.book_id.clone(),
            kind: kind.to_string(),
            anchor: anchor.to_string(),
            page_number: input.page_number,
            chapter_label,
            quote,
            note,
            color: color.to_string(),
            rects_json: input.rects_json.clone(),
            image_path: input.image_path.clone(),
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_annotation(
        &self,
        id: &str,
        patch: &AnnotationPatch,
    ) -> AppResult<AnnotationRecord> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, book_id, kind, anchor, page_number, chapter_label, quote, note, color,
                        rects_json, image_path, created_at, updated_at
                 FROM annotations
                 WHERE id = ?1",
                params![id],
                Self::row_to_annotation,
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Annotation {id} not found")))?;

        let next_note = match patch.note.as_deref() {
            Some(n) => n.trim().to_string(),
            None => existing.note,
        };
        let next_color = match patch.color.as_deref() {
            Some(c) => validate_annotation_color(c.trim())?.to_string(),
            None => existing.color,
        };
        let now = now_millis();

        self.conn.execute(
            "UPDATE annotations SET note = ?1, color = ?2, updated_at = ?3 WHERE id = ?4",
            params![next_note, next_color, now, id],
        )?;

        Ok(AnnotationRecord {
            id: existing.id,
            book_id: existing.book_id,
            kind: existing.kind,
            anchor: existing.anchor,
            page_number: existing.page_number,
            chapter_label: existing.chapter_label,
            quote: existing.quote,
            note: next_note,
            color: next_color,
            rects_json: existing.rects_json,
            image_path: existing.image_path,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn delete_annotation(&self, id: &str) -> AppResult<Option<String>> {
        let image_path: Option<String> = self
            .conn
            .query_row(
                "SELECT image_path FROM annotations WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        let affected = self
            .conn
            .execute("DELETE FROM annotations WHERE id = ?1", params![id])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Annotation {id} not found")));
        }
        Ok(image_path)
    }

    pub fn list_all_annotations(
        &self,
        filter: &GlobalAnnotationFilter,
    ) -> AppResult<Vec<GlobalAnnotationItem>> {
        let query_like = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(|q| format!("%{}%", q.to_lowercase()));
        let book_id = filter
            .book_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let shelf_id = filter
            .shelf_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let tag_id = filter
            .tag_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let kind = match filter.kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(k) => Some(validate_annotation_kind(k)?),
            None => None,
        };
        let color = match filter.color.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(c) => Some(validate_annotation_color(c)?),
            None => None,
        };
        let limit = filter.limit.unwrap_or(500).clamp(1, 2000);

        let mut stmt = self.conn.prepare(
            "SELECT a.id, a.book_id, a.kind, a.anchor, a.page_number, a.chapter_label,
                    a.quote, a.note, a.color, a.rects_json, a.image_path, a.created_at, a.updated_at,
                    b.title, b.author, b.format, b.cover_path, b.shelf_id
             FROM annotations a
             INNER JOIN books b ON b.id = a.book_id
             WHERE (?1 IS NULL OR a.book_id = ?1)
               AND (?2 IS NULL
                    OR (?2 = '__uncategorized__' AND b.shelf_id IS NULL)
                    OR b.shelf_id = ?2)
               AND (?3 IS NULL OR EXISTS (SELECT 1 FROM book_tags bt WHERE bt.book_id = b.id AND bt.tag_id = ?3))
               AND (?4 IS NULL OR a.kind = ?4)
               AND (?5 IS NULL OR a.color = ?5)
               AND (?6 IS NULL
                    OR LOWER(a.quote) LIKE ?6
                    OR LOWER(a.note) LIKE ?6
                    OR LOWER(a.chapter_label) LIKE ?6
                    OR LOWER(b.title) LIKE ?6
                    OR LOWER(b.author) LIKE ?6)
             ORDER BY a.created_at DESC
             LIMIT ?7",
        )?;

        let rows = stmt
            .query_map(
                params![book_id, shelf_id, tag_id, kind, color, query_like, limit],
                |row| {
                    Ok(GlobalAnnotationItem {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        kind: row.get(2)?,
                        anchor: row.get(3)?,
                        page_number: row.get(4)?,
                        chapter_label: row.get(5)?,
                        quote: row.get(6)?,
                        note: row.get(7)?,
                        color: row.get(8)?,
                        rects_json: row.get(9)?,
                        image_path: row.get(10)?,
                        created_at: row.get(11)?,
                        updated_at: row.get(12)?,
                        book_title: row.get(13)?,
                        book_author: row.get(14)?,
                        book_format: row.get(15)?,
                        book_cover_path: row.get(16)?,
                        book_shelf_id: row.get(17)?,
                    })
                },
            )?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    // -------------------------------------------------------------------------
    // Reading Activity & Statistics
    // -------------------------------------------------------------------------

    pub fn record_reading_time(
        &self,
        book_id: &str,
        local_date: &str,
        delta_seconds: i64,
        count_session: bool,
    ) -> AppResult<i64> {
        let valid_date = validate_local_date(local_date)?;
        if delta_seconds <= 0 {
            let current: i64 = self
                .conn
                .query_row(
                    "SELECT total_reading_seconds FROM books WHERE id = ?1",
                    params![book_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| AppError::NotFound(format!("Book {book_id} not found")))?;
            return Ok(current);
        }
        let clamped_delta = delta_seconds.clamp(1, 3600);
        let session_inc: i64 = if count_session { 1 } else { 0 };
        let now = now_millis();

        let tx = self.conn.unchecked_transaction()?;
        let affected = tx.execute(
            "UPDATE books
             SET total_reading_seconds = total_reading_seconds + ?1
             WHERE id = ?2",
            params![clamped_delta, book_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Book {book_id} not found")));
        }

        tx.execute(
            "INSERT INTO reading_daily_logs (book_id, local_date, seconds_read, sessions_count, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(book_id, local_date) DO UPDATE SET
                 seconds_read = reading_daily_logs.seconds_read + excluded.seconds_read,
                 sessions_count = reading_daily_logs.sessions_count + excluded.sessions_count,
                 updated_at = excluded.updated_at",
            params![book_id, valid_date, clamped_delta, session_inc.max(0), now],
        )?;

        let new_total: i64 = tx.query_row(
            "SELECT total_reading_seconds FROM books WHERE id = ?1",
            params![book_id],
            |r| r.get(0),
        )?;
        tx.commit()?;
        Ok(new_total)
    }

    pub fn get_reading_stats(&self, today_local_date: &str) -> AppResult<ReadingStatsSummary> {
        let today = validate_local_date(today_local_date)?;
        let global_settings = self.get_settings(Some(DEFAULT_SCOPE))?;

        let mut stmt = self.conn.prepare(
            "SELECT local_date, SUM(seconds_read) AS total_sec, SUM(sessions_count) AS total_sess
             FROM reading_daily_logs
             WHERE seconds_read > 0
             GROUP BY local_date
             ORDER BY local_date ASC",
        )?;
        let all_days: Vec<ReadingDailyPoint> = stmt
            .query_map([], |row| {
                Ok(ReadingDailyPoint {
                    date: row.get(0)?,
                    seconds_read: row.get(1)?,
                    sessions_count: row.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let total_seconds: i64 = all_days.iter().map(|d| d.seconds_read).sum();
        let today_seconds: i64 = all_days
            .iter()
            .find(|d| d.date == today)
            .map(|d| d.seconds_read)
            .unwrap_or(0);
        let active_days_count = all_days.len() as i64;

        let active_dates: std::collections::HashSet<&str> =
            all_days.iter().map(|d| d.date.as_str()).collect();
        let (current_streak_days, longest_streak_days) =
            compute_reading_streaks(&all_days, &active_dates, today);

        let total_books_count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM books", [], |r| r.get(0))?;
        let finished_books_count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM books WHERE reading_status = 'finished'",
            [],
            |r| r.get(0),
        )?;

        let mut top_stmt = self.conn.prepare(
            "SELECT id, title, author, format, cover_path, progress, reading_status,
                    total_reading_seconds, last_opened_at
             FROM books
             WHERE total_reading_seconds > 0
             ORDER BY total_reading_seconds DESC, COALESCE(last_opened_at, 0) DESC
             LIMIT 12",
        )?;
        let top_books: Vec<BookReadingRankItem> = top_stmt
            .query_map([], |row| {
                Ok(BookReadingRankItem {
                    book_id: row.get(0)?,
                    title: row.get(1)?,
                    author: row.get(2)?,
                    format: row.get(3)?,
                    cover_path: row.get(4)?,
                    progress: row.get(5)?,
                    reading_status: row.get(6)?,
                    total_reading_seconds: row.get(7)?,
                    last_opened_at: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        // Keep up to the last 370 days for 52-week heatmap rendering
        let cutoff = subtract_days_ymd(today, 370).unwrap_or_else(|| "0000-01-01".to_string());
        let daily_points: Vec<ReadingDailyPoint> = all_days
            .into_iter()
            .filter(|p| p.date >= cutoff)
            .collect();

        Ok(ReadingStatsSummary {
            total_seconds,
            today_seconds,
            current_streak_days,
            longest_streak_days,
            active_days_count,
            finished_books_count,
            total_books_count,
            daily_goal_minutes: global_settings.daily_goal_minutes,
            daily_points,
            top_books,
        })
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
                        paragraph_spacing_em, pdf_trim_margins, pdf_dark_style,
                        epub_flow_mode, epub_column_mode, toc_docked, ai_docked,
                        library_view_mode, daily_goal_minutes,
                        prose_font_family, font_weight_boost, prose_align, running_chrome_mode,
                        pdf_view_mode, pdf_cover_alone, pdf_rotation_deg, pdf_page_rotations,
                        updated_at
                 FROM settings
                 WHERE scope = ?1",
                params![scope_key],
                |row| {
                    let trim_int: i64 = row.get(10)?;
                    let toc_docked_int: i64 = row.get(14)?;
                    let ai_docked_int: i64 = row.get(15)?;
                    let cover_alone_int: i64 = row.get(23)?;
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
                        epub_flow_mode: row.get(12)?,
                        epub_column_mode: row.get(13)?,
                        toc_docked: toc_docked_int != 0,
                        ai_docked: ai_docked_int != 0,
                        library_view_mode: row.get(16)?,
                        daily_goal_minutes: row.get(17)?,
                        prose_font_family: row.get(18)?,
                        font_weight_boost: row.get(19)?,
                        prose_align: row.get(20)?,
                        running_chrome_mode: row.get(21)?,
                        pdf_view_mode: row.get(22)?,
                        pdf_cover_alone: cover_alone_int != 0,
                        pdf_rotation_deg: row.get(24)?,
                        pdf_page_rotations: row.get(25)?,
                        updated_at: row.get(26)?,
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
        let is_new_book_scope = scope_key.starts_with("book:") && current.scope != scope_key;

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
            .unwrap_or(if is_new_book_scope {
                DEFAULT_FONT_SCALE
            } else {
                current.font_scale
            })
            .clamp(MIN_FONT_SCALE, MAX_FONT_SCALE);

        let max_width_px = patch
            .max_width_px
            .unwrap_or(if is_new_book_scope {
                DEFAULT_MAX_WIDTH_PX
            } else {
                current.max_width_px
            })
            .clamp(MIN_MAX_WIDTH_PX, MAX_MAX_WIDTH_PX);

        let width_mode = match patch.width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None => current.width_mode,
        };

        let epub_width_mode = match patch.epub_width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None if is_new_book_scope => DEFAULT_EPUB_WIDTH_MODE.to_string(),
            None => current.epub_width_mode,
        };

        let pdf_width_mode = match patch.pdf_width_mode.as_deref() {
            Some(m) => validate_width_mode(m)?.to_string(),
            None if is_new_book_scope => DEFAULT_PDF_WIDTH_MODE.to_string(),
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

        let pdf_trim_margins = patch.pdf_trim_margins.unwrap_or(if is_new_book_scope {
            DEFAULT_PDF_TRIM_MARGINS
        } else {
            current.pdf_trim_margins
        });

        let pdf_dark_style = match patch.pdf_dark_style.as_deref() {
            Some(s) => validate_pdf_dark_style(s)?.to_string(),
            None => current.pdf_dark_style,
        };

        let epub_flow_mode = match patch.epub_flow_mode.as_deref() {
            Some(m) => validate_epub_flow_mode(m)?.to_string(),
            None if is_new_book_scope => DEFAULT_EPUB_FLOW_MODE.to_string(),
            None => current.epub_flow_mode,
        };

        let epub_column_mode = match patch.epub_column_mode.as_deref() {
            Some(m) => validate_epub_column_mode(m)?.to_string(),
            None if is_new_book_scope => DEFAULT_EPUB_COLUMN_MODE.to_string(),
            None => current.epub_column_mode,
        };

        let toc_docked = patch.toc_docked.unwrap_or(current.toc_docked);
        let ai_docked = patch.ai_docked.unwrap_or(current.ai_docked);

        let library_view_mode = match patch.library_view_mode.as_deref() {
            Some(m) => validate_library_view_mode(m)?.to_string(),
            None => current.library_view_mode,
        };

        let daily_goal_minutes = patch
            .daily_goal_minutes
            .unwrap_or(current.daily_goal_minutes)
            .clamp(MIN_DAILY_GOAL_MINUTES, MAX_DAILY_GOAL_MINUTES);

        let prose_font_family = match patch.prose_font_family.as_deref() {
            Some(f) => validate_prose_font_family(f)?.to_string(),
            None if is_new_book_scope => DEFAULT_PROSE_FONT_FAMILY.to_string(),
            None => current.prose_font_family,
        };

        let font_weight_boost = match patch.font_weight_boost {
            Some(w) => normalize_font_weight_boost(w),
            None if is_new_book_scope => DEFAULT_FONT_WEIGHT_BOOST,
            None => current.font_weight_boost,
        };

        let prose_align = match patch.prose_align.as_deref() {
            Some(a) => validate_prose_align(a)?.to_string(),
            None if is_new_book_scope => DEFAULT_PROSE_ALIGN.to_string(),
            None => current.prose_align,
        };

        let running_chrome_mode = match patch.running_chrome_mode.as_deref() {
            Some(m) => validate_running_chrome_mode(m)?.to_string(),
            None => current.running_chrome_mode,
        };

        let pdf_view_mode = match patch.pdf_view_mode.as_deref() {
            Some(m) => validate_pdf_view_mode(m)?.to_string(),
            None if is_new_book_scope => DEFAULT_PDF_VIEW_MODE.to_string(),
            None => current.pdf_view_mode,
        };

        let pdf_cover_alone = patch.pdf_cover_alone.unwrap_or(if is_new_book_scope {
            DEFAULT_PDF_COVER_ALONE
        } else {
            current.pdf_cover_alone
        });

        let pdf_rotation_deg = match patch.pdf_rotation_deg {
            Some(r) => normalize_rotation_deg(r),
            None if is_new_book_scope => DEFAULT_PDF_ROTATION_DEG,
            None => current.pdf_rotation_deg,
        };

        let pdf_page_rotations = match patch.pdf_page_rotations.as_deref() {
            Some(raw) => validate_page_rotations_json(raw),
            None if is_new_book_scope => DEFAULT_PDF_PAGE_ROTATIONS.to_string(),
            None => current.pdf_page_rotations,
        };

        let updated_at = now_millis();

        self.conn.execute(
            "INSERT INTO settings (
                scope, theme, custom_bg_color, font_scale, max_width_px,
                width_mode, epub_width_mode, pdf_width_mode, line_height,
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style,
                epub_flow_mode, epub_column_mode, toc_docked, ai_docked,
                library_view_mode, daily_goal_minutes,
                prose_font_family, font_weight_boost, prose_align, running_chrome_mode,
                pdf_view_mode, pdf_cover_alone, pdf_rotation_deg, pdf_page_rotations,
                updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27)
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
                 epub_flow_mode = excluded.epub_flow_mode,
                 epub_column_mode = excluded.epub_column_mode,
                 toc_docked = excluded.toc_docked,
                 ai_docked = excluded.ai_docked,
                 library_view_mode = excluded.library_view_mode,
                 daily_goal_minutes = excluded.daily_goal_minutes,
                 prose_font_family = excluded.prose_font_family,
                 font_weight_boost = excluded.font_weight_boost,
                 prose_align = excluded.prose_align,
                 running_chrome_mode = excluded.running_chrome_mode,
                 pdf_view_mode = excluded.pdf_view_mode,
                 pdf_cover_alone = excluded.pdf_cover_alone,
                 pdf_rotation_deg = excluded.pdf_rotation_deg,
                 pdf_page_rotations = excluded.pdf_page_rotations,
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
                epub_flow_mode,
                epub_column_mode,
                if toc_docked { 1_i64 } else { 0_i64 },
                if ai_docked { 1_i64 } else { 0_i64 },
                library_view_mode,
                daily_goal_minutes,
                prose_font_family,
                font_weight_boost,
                prose_align,
                running_chrome_mode,
                pdf_view_mode,
                if pdf_cover_alone { 1_i64 } else { 0_i64 },
                pdf_rotation_deg,
                pdf_page_rotations,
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
            epub_flow_mode,
            epub_column_mode,
            toc_docked,
            ai_docked,
            library_view_mode,
            daily_goal_minutes,
            prose_font_family,
            font_weight_boost,
            prose_align,
            running_chrome_mode,
            pdf_view_mode,
            pdf_cover_alone,
            pdf_rotation_deg,
            pdf_page_rotations,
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
                paragraph_spacing_em, pdf_trim_margins, pdf_dark_style,
                epub_flow_mode, epub_column_mode, toc_docked, ai_docked,
                library_view_mode, daily_goal_minutes,
                prose_font_family, font_weight_boost, prose_align, running_chrome_mode,
                pdf_view_mode, pdf_cover_alone, pdf_rotation_deg, pdf_page_rotations,
                updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27)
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
                 epub_flow_mode = excluded.epub_flow_mode,
                 epub_column_mode = excluded.epub_column_mode,
                 toc_docked = excluded.toc_docked,
                 ai_docked = excluded.ai_docked,
                 library_view_mode = excluded.library_view_mode,
                 daily_goal_minutes = excluded.daily_goal_minutes,
                 prose_font_family = excluded.prose_font_family,
                 font_weight_boost = excluded.font_weight_boost,
                 prose_align = excluded.prose_align,
                 running_chrome_mode = excluded.running_chrome_mode,
                 pdf_view_mode = excluded.pdf_view_mode,
                 pdf_cover_alone = excluded.pdf_cover_alone,
                 pdf_rotation_deg = excluded.pdf_rotation_deg,
                 pdf_page_rotations = excluded.pdf_page_rotations,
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
                DEFAULT_EPUB_FLOW_MODE,
                DEFAULT_EPUB_COLUMN_MODE,
                if DEFAULT_TOC_DOCKED { 1_i64 } else { 0_i64 },
                if DEFAULT_AI_DOCKED { 1_i64 } else { 0_i64 },
                DEFAULT_LIBRARY_VIEW_MODE,
                DEFAULT_DAILY_GOAL_MINUTES,
                DEFAULT_PROSE_FONT_FAMILY,
                DEFAULT_FONT_WEIGHT_BOOST,
                DEFAULT_PROSE_ALIGN,
                DEFAULT_RUNNING_CHROME_MODE,
                DEFAULT_PDF_VIEW_MODE,
                if DEFAULT_PDF_COVER_ALONE { 1_i64 } else { 0_i64 },
                DEFAULT_PDF_ROTATION_DEG,
                DEFAULT_PDF_PAGE_ROTATIONS,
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
            epub_flow_mode: DEFAULT_EPUB_FLOW_MODE.to_string(),
            epub_column_mode: DEFAULT_EPUB_COLUMN_MODE.to_string(),
            toc_docked: DEFAULT_TOC_DOCKED,
            ai_docked: DEFAULT_AI_DOCKED,
            library_view_mode: DEFAULT_LIBRARY_VIEW_MODE.to_string(),
            daily_goal_minutes: DEFAULT_DAILY_GOAL_MINUTES,
            prose_font_family: DEFAULT_PROSE_FONT_FAMILY.to_string(),
            font_weight_boost: DEFAULT_FONT_WEIGHT_BOOST,
            prose_align: DEFAULT_PROSE_ALIGN.to_string(),
            running_chrome_mode: DEFAULT_RUNNING_CHROME_MODE.to_string(),
            pdf_view_mode: DEFAULT_PDF_VIEW_MODE.to_string(),
            pdf_cover_alone: DEFAULT_PDF_COVER_ALONE,
            pdf_rotation_deg: DEFAULT_PDF_ROTATION_DEG,
            pdf_page_rotations: DEFAULT_PDF_PAGE_ROTATIONS.to_string(),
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
                "SELECT base_url, api_key, model, target_lang, thinking_mode, auto_translate,
                        vision_base_url, vision_api_key, vision_model, updated_at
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
                        vision_base_url: row.get(6)?,
                        vision_api_key: row.get(7)?,
                        vision_model: row.get(8)?,
                        updated_at: row.get(9)?,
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
            vision_base_url: String::new(),
            vision_api_key: String::new(),
            vision_model: String::new(),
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
        let vision_base_url = match patch.vision_base_url.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => {
                let clean = s.trim_end_matches('/').to_string();
                if !clean.starts_with("https://") && !clean.starts_with("http://") {
                    return Err(AppError::InvalidInput(
                        "Vision Base URL must start with https:// or http://".to_string(),
                    ));
                }
                clean
            }
            Some(_) => String::new(),
            None => current.vision_base_url,
        };
        let vision_api_key = match patch.vision_api_key.as_deref() {
            Some(s) => s.trim().to_string(),
            None => current.vision_api_key,
        };
        let vision_model = match patch.vision_model.as_deref().map(str::trim) {
            Some(s) => s.to_string(),
            None => current.vision_model,
        };
        let thinking_mode = patch.thinking_mode.unwrap_or(current.thinking_mode);
        let auto_translate = patch.auto_translate.unwrap_or(current.auto_translate);
        let updated_at = now_millis();

        self.conn.execute(
            "INSERT INTO ai_config (
                id, base_url, api_key, model, target_lang, thinking_mode, auto_translate,
                vision_base_url, vision_api_key, vision_model, updated_at
             )
             VALUES ('default', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                base_url = excluded.base_url,
                api_key = excluded.api_key,
                model = excluded.model,
                target_lang = excluded.target_lang,
                thinking_mode = excluded.thinking_mode,
                auto_translate = excluded.auto_translate,
                vision_base_url = excluded.vision_base_url,
                vision_api_key = excluded.vision_api_key,
                vision_model = excluded.vision_model,
                updated_at = excluded.updated_at",
            params![
                base_url,
                api_key,
                model,
                target_lang,
                if thinking_mode { 1_i64 } else { 0_i64 },
                if auto_translate { 1_i64 } else { 0_i64 },
                vision_base_url,
                vision_api_key,
                vision_model,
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
            vision_base_url,
            vision_api_key,
            vision_model,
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

    #[cfg(test)]
    pub fn put_ai_cache(
        &self,
        cache_key: &str,
        book_id: &str,
        mode: &str,
        selected_text: &str,
        response_text: &str,
    ) -> AppResult<()> {
        self.put_ai_cache_with_meta(
            cache_key,
            book_id,
            mode,
            selected_text,
            response_text,
            &AiCacheMetaInput::default(),
        )
    }

    pub fn put_ai_cache_with_meta(
        &self,
        cache_key: &str,
        book_id: &str,
        mode: &str,
        selected_text: &str,
        response_text: &str,
        meta: &AiCacheMetaInput<'_>,
    ) -> AppResult<()> {
        if cache_key.trim().is_empty() || response_text.trim().is_empty() {
            return Ok(());
        }
        let resolved_kind = match meta.selection_kind.map(str::trim) {
            Some("word") => "word",
            Some("phrase") => "phrase",
            Some("sentence") => "sentence",
            Some("summary") => "summary",
            _ => classify_selection_kind_rust(mode, selected_text),
        };
        let context_text = meta.context_text.unwrap_or("").trim();
        let anchor = meta.anchor.unwrap_or("").trim();
        let chapter_label = meta.chapter_label.unwrap_or("").trim();
        let now = now_millis();

        self.conn.execute(
            "INSERT INTO ai_cache (
                cache_key, book_id, mode, selected_text, response_text, created_at,
                selection_kind, context_text, anchor, page_number, chapter_label,
                lookup_count, starred, last_accessed_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, 0, ?6)
             ON CONFLICT(cache_key) DO UPDATE SET
                response_text = excluded.response_text,
                selection_kind = excluded.selection_kind,
                context_text = CASE
                    WHEN excluded.context_text != '' THEN excluded.context_text
                    ELSE ai_cache.context_text
                END,
                anchor = CASE
                    WHEN excluded.anchor != '' THEN excluded.anchor
                    ELSE ai_cache.anchor
                END,
                page_number = COALESCE(excluded.page_number, ai_cache.page_number),
                chapter_label = CASE
                    WHEN excluded.chapter_label != '' THEN excluded.chapter_label
                    ELSE ai_cache.chapter_label
                END,
                last_accessed_at = excluded.last_accessed_at",
            params![
                cache_key,
                book_id,
                mode,
                selected_text,
                response_text,
                now,
                resolved_kind,
                context_text,
                anchor,
                meta.page_number,
                chapter_label
            ],
        )?;
        Ok(())
    }

    pub fn touch_ai_cache_hit(
        &self,
        cache_key: &str,
        meta: &AiCacheMetaInput<'_>,
    ) -> AppResult<()> {
        if cache_key.trim().is_empty() {
            return Ok(());
        }
        let context_text = meta.context_text.unwrap_or("").trim();
        let anchor = meta.anchor.unwrap_or("").trim();
        let chapter_label = meta.chapter_label.unwrap_or("").trim();
        let now = now_millis();
        self.conn.execute(
            "UPDATE ai_cache
             SET lookup_count = MAX(1, lookup_count) + 1,
                 last_accessed_at = ?1,
                 context_text = CASE
                     WHEN ai_cache.context_text = '' AND ?2 != '' THEN ?2
                     ELSE ai_cache.context_text
                 END,
                 anchor = CASE
                     WHEN ai_cache.anchor = '' AND ?3 != '' THEN ?3
                     ELSE ai_cache.anchor
                 END,
                 page_number = COALESCE(ai_cache.page_number, ?4),
                 chapter_label = CASE
                     WHEN ai_cache.chapter_label = '' AND ?5 != '' THEN ?5
                     ELSE ai_cache.chapter_label
                 END
             WHERE cache_key = ?6",
            params![
                now,
                context_text,
                anchor,
                meta.page_number,
                chapter_label,
                cache_key
            ],
        )?;
        Ok(())
    }

    pub fn set_ai_lookup_starred(&self, cache_key: &str, starred: bool) -> AppResult<bool> {
        let key = cache_key.trim();
        if key.is_empty() {
            return Err(AppError::InvalidInput("cache_key cannot be empty".to_string()));
        }
        let affected = self.conn.execute(
            "UPDATE ai_cache SET starred = ?1 WHERE cache_key = ?2",
            params![if starred { 1_i64 } else { 0_i64 }, key],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Lookup {key} not found")));
        }
        Ok(starred)
    }

    pub fn delete_ai_lookup(&self, cache_key: &str) -> AppResult<()> {
        let key = cache_key.trim();
        if key.is_empty() {
            return Err(AppError::InvalidInput("cache_key cannot be empty".to_string()));
        }
        let affected = self
            .conn
            .execute("DELETE FROM ai_cache WHERE cache_key = ?1", params![key])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Lookup {key} not found")));
        }
        Ok(())
    }

    pub fn clear_ai_cache_filtered(&self, keep_starred: bool) -> AppResult<usize> {
        let deleted = if keep_starred {
            self.conn
                .execute("DELETE FROM ai_cache WHERE starred = 0", [])?
        } else {
            self.conn.execute("DELETE FROM ai_cache", [])?
        };
        Ok(deleted)
    }

    pub fn review_vocab_card(&self, cache_key: &str, rating: &str) -> AppResult<VocabReviewResult> {
        let key = cache_key.trim();
        let (prev_reps, prev_interval, prev_ease): (i64, f64, f64) = self
            .conn
            .query_row(
                "SELECT srs_repetitions, srs_interval_days, srs_ease_factor FROM ai_cache WHERE cache_key = ?1",
                params![key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Lookup {key} not found")))?;

        let now = now_millis();
        let (next_reps, next_interval, next_ease, next_due) =
            compute_next_srs_state(prev_reps, prev_interval, prev_ease, rating, now)?;

        self.conn.execute(
            "UPDATE ai_cache
             SET srs_repetitions = ?1,
                 srs_interval_days = ?2,
                 srs_ease_factor = ?3,
                 srs_due_at = ?4,
                 srs_last_reviewed_at = ?5
             WHERE cache_key = ?6",
            params![next_reps, next_interval, next_ease, next_due, now, key],
        )?;

        Ok(VocabReviewResult {
            cache_key: key.to_string(),
            srs_repetitions: next_reps,
            srs_interval_days: next_interval,
            srs_ease_factor: next_ease,
            srs_due_at: next_due,
            srs_last_reviewed_at: now,
        })
    }

    pub fn list_ai_lookups(&self, filter: &AiLookupFilter) -> AppResult<Vec<GlobalAiLookupItem>> {
        let query_like = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(|q| format!("%{}%", q.to_lowercase()));
        let book_id = filter
            .book_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let shelf_id = filter
            .shelf_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let tag_id = filter
            .tag_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let kind_group = filter
            .kind_group
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "all");
        let starred_only: i64 = if filter.starred_only.unwrap_or(false) {
            1
        } else {
            0
        };
        let due_only: i64 = if filter.due_only.unwrap_or(false) { 1 } else { 0 };
        let now_ts = now_millis();
        let sort_clause = match filter.sort_by.as_deref().map(str::trim) {
            Some("frequent") => "c.lookup_count DESC, c.last_accessed_at DESC, c.created_at DESC",
            Some("alpha") => "LOWER(c.selected_text) ASC, c.last_accessed_at DESC",
            Some("due") => "c.srs_due_at ASC, c.lookup_count DESC",
            _ => "c.last_accessed_at DESC, c.created_at DESC",
        };
        let limit = filter.limit.unwrap_or(500).clamp(1, 2000);

        let sql = format!(
            "SELECT c.cache_key, c.book_id, c.mode, c.selection_kind,
                    c.selected_text, c.response_text, c.context_text,
                    c.anchor, c.page_number, c.chapter_label,
                    c.lookup_count, c.starred, c.created_at,
                    CASE WHEN c.last_accessed_at > 0 THEN c.last_accessed_at ELSE c.created_at END,
                    c.srs_repetitions, c.srs_interval_days, c.srs_ease_factor,
                    c.srs_due_at, c.srs_last_reviewed_at,
                    COALESCE(b.title, 'Untitled Book'),
                    COALESCE(b.author, ''),
                    COALESCE(b.format, 'epub'),
                    b.cover_path,
                    b.shelf_id
             FROM ai_cache c
             LEFT JOIN books b ON b.id = c.book_id
             WHERE (?1 IS NULL OR c.book_id = ?1)
               AND (?2 IS NULL
                    OR (?2 = '__uncategorized__' AND b.shelf_id IS NULL)
                    OR b.shelf_id = ?2)
               AND (?3 IS NULL OR EXISTS (SELECT 1 FROM book_tags bt WHERE bt.book_id = c.book_id AND bt.tag_id = ?3))
               AND (?4 IS NULL
                    OR (?4 = 'vocab' AND c.mode = 'translate' AND c.selection_kind IN ('word', 'phrase'))
                    OR (?4 = 'sentence' AND c.mode = 'translate' AND c.selection_kind = 'sentence')
                    OR (?4 = 'explain' AND c.mode = 'explain')
                    OR (?4 = 'summary' AND (c.mode = 'summary' OR c.selection_kind = 'summary')))
               AND (?5 = 0 OR c.starred = 1)
               AND (?6 = 0 OR c.srs_due_at <= ?7)
               AND (?8 IS NULL
                    OR LOWER(c.selected_text) LIKE ?8
                    OR LOWER(c.response_text) LIKE ?8
                    OR LOWER(c.context_text) LIKE ?8
                    OR LOWER(c.chapter_label) LIKE ?8
                    OR LOWER(COALESCE(b.title, '')) LIKE ?8)
             ORDER BY {sort_clause}
             LIMIT ?9"
        );

        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt
            .query_map(
                params![
                    book_id,
                    shelf_id,
                    tag_id,
                    kind_group,
                    starred_only,
                    due_only,
                    now_ts,
                    query_like,
                    limit
                ],
                |row| {
                    Ok(GlobalAiLookupItem {
                        cache_key: row.get(0)?,
                        book_id: row.get(1)?,
                        mode: row.get(2)?,
                        selection_kind: row.get(3)?,
                        selected_text: row.get(4)?,
                        response_text: row.get(5)?,
                        context_text: row.get(6)?,
                        anchor: row.get(7)?,
                        page_number: row.get(8)?,
                        chapter_label: row.get(9)?,
                        lookup_count: row.get(10)?,
                        starred: row.get::<_, i64>(11)? != 0,
                        created_at: row.get(12)?,
                        last_accessed_at: row.get(13)?,
                        srs_repetitions: row.get(14)?,
                        srs_interval_days: row.get(15)?,
                        srs_ease_factor: row.get(16)?,
                        srs_due_at: row.get(17)?,
                        srs_last_reviewed_at: row.get(18)?,
                        book_title: row.get(19)?,
                        book_author: row.get(20)?,
                        book_format: row.get(21)?,
                        book_cover_path: row.get(22)?,
                        book_shelf_id: row.get(23)?,
                    })
                },
            )?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_ai_usage(&self) -> AppResult<AiUsageStats> {
        let cached_entries: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM ai_cache", [], |row| row.get(0))
            .unwrap_or(0);
        let starred_entries: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM ai_cache WHERE starred = 1",
                [],
                |row| row.get(0),
            )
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
                        starred_entries,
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
            starred_entries,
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

fn validate_epub_flow_mode(mode: &str) -> AppResult<&str> {
    if VALID_EPUB_FLOW_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported epub_flow_mode '{mode}'. Expected one of: {}",
            VALID_EPUB_FLOW_MODES.join(", ")
        )))
    }
}

fn validate_epub_column_mode(mode: &str) -> AppResult<&str> {
    if VALID_EPUB_COLUMN_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported epub_column_mode '{mode}'. Expected one of: {}",
            VALID_EPUB_COLUMN_MODES.join(", ")
        )))
    }
}

fn validate_library_view_mode(mode: &str) -> AppResult<&str> {
    if VALID_LIBRARY_VIEW_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported library_view_mode '{mode}'. Expected one of: {}",
            VALID_LIBRARY_VIEW_MODES.join(", ")
        )))
    }
}

fn validate_prose_font_family(font: &str) -> AppResult<&str> {
    if VALID_PROSE_FONT_FAMILIES.contains(&font) {
        Ok(font)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported prose_font_family '{font}'. Expected one of: {}",
            VALID_PROSE_FONT_FAMILIES.join(", ")
        )))
    }
}

fn normalize_font_weight_boost(boost: i64) -> i64 {
    if boost >= 150 {
        200
    } else if boost >= 50 {
        100
    } else {
        0
    }
}

fn validate_prose_align(align: &str) -> AppResult<&str> {
    if VALID_PROSE_ALIGNS.contains(&align) {
        Ok(align)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported prose_align '{align}'. Expected one of: {}",
            VALID_PROSE_ALIGNS.join(", ")
        )))
    }
}

fn validate_running_chrome_mode(mode: &str) -> AppResult<&str> {
    if VALID_RUNNING_CHROME_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported running_chrome_mode '{mode}'. Expected one of: {}",
            VALID_RUNNING_CHROME_MODES.join(", ")
        )))
    }
}

fn validate_pdf_view_mode(mode: &str) -> AppResult<&str> {
    if VALID_PDF_VIEW_MODES.contains(&mode) {
        Ok(mode)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported pdf_view_mode '{mode}'. Expected one of: {}",
            VALID_PDF_VIEW_MODES.join(", ")
        )))
    }
}

fn normalize_rotation_deg(deg: i64) -> i64 {
    let m = ((deg % 360) + 360) % 360;
    let snapped = ((m + 45) / 90) * 90;
    snapped % 360
}

fn validate_page_rotations_json(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "{}".to_string();
    }
    let Ok(map) = serde_json::from_str::<std::collections::BTreeMap<String, i64>>(trimmed) else {
        return "{}".to_string();
    };
    let mut cleaned = std::collections::BTreeMap::<String, i64>::new();
    for (k, v) in map {
        if let Ok(page_num) = k.parse::<u32>() {
            if page_num >= 1 {
                let norm = normalize_rotation_deg(v);
                if norm != 0 {
                    cleaned.insert(page_num.to_string(), norm);
                }
            }
        }
    }
    serde_json::to_string(&cleaned).unwrap_or_else(|_| "{}".to_string())
}

fn validate_tag_name(name: &str) -> AppResult<String> {
    let trimmed = name.trim().trim_start_matches('#').trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Tag name cannot be empty".to_string()));
    }
    if trimmed.chars().count() > 32 {
        return Err(AppError::InvalidInput(
            "Tag name must be 32 characters or fewer".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn compute_next_srs_state(
    prev_reps: i64,
    prev_interval_days: f64,
    prev_ease_factor: f64,
    rating: &str,
    now_ms: i64,
) -> AppResult<(i64, f64, f64, i64)> {
    const DAY_MS: f64 = 86_400_000.0;
    let ease = if prev_ease_factor.is_finite() && prev_ease_factor >= 1.3 {
        prev_ease_factor
    } else {
        2.5
    };
    let interval = if prev_interval_days.is_finite() && prev_interval_days >= 0.0 {
        prev_interval_days
    } else {
        0.0
    };
    let reps = prev_reps.max(0);

    match rating.trim().to_ascii_lowercase().as_str() {
        "again" => {
            let next_ease = (ease - 0.2).max(1.3);
            let ten_min_ms = 10 * 60 * 1000;
            Ok((0, 0.0, (next_ease * 100.0).round() / 100.0, now_ms + ten_min_ms))
        }
        "good" => {
            let next_reps = reps + 1;
            let next_interval = if next_reps == 1 {
                1.0
            } else if next_reps == 2 {
                3.0
            } else {
                (interval.max(3.0) * ease).round()
            };
            let next_due = now_ms + (next_interval * DAY_MS).round() as i64;
            Ok((next_reps, next_interval, (ease * 100.0).round() / 100.0, next_due))
        }
        "easy" => {
            let next_reps = reps + 1;
            let next_ease = (ease + 0.15).min(3.5);
            let next_interval = if next_reps == 1 {
                4.0
            } else if next_reps == 2 {
                7.0
            } else {
                (interval.max(4.0) * next_ease * 1.25).round()
            };
            let next_due = now_ms + (next_interval * DAY_MS).round() as i64;
            Ok((
                next_reps,
                next_interval,
                (next_ease * 100.0).round() / 100.0,
                next_due,
            ))
        }
        other => Err(AppError::InvalidInput(format!(
            "Unsupported SRS rating '{other}'. Expected 'again', 'good', or 'easy'."
        ))),
    }
}

fn parse_ymd(date: &str) -> Option<(i32, u32, u32)> {
    let trimmed = date.trim();
    if trimmed.len() != 10 {
        return None;
    }
    let bytes = trimmed.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i32 = trimmed[0..4].parse().ok()?;
    let month: u32 = trimmed[5..7].parse().ok()?;
    let day: u32 = trimmed[8..10].parse().ok()?;
    if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    let max_day = days_in_month(year, month);
    if day < 1 || day > max_day {
        return None;
    }
    Some((year, month, day))
}

fn validate_local_date(date: &str) -> AppResult<&str> {
    let trimmed = date.trim();
    if parse_ymd(trimmed).is_some() {
        Ok(trimmed)
    } else {
        Err(AppError::InvalidInput(format!(
            "Invalid local_date '{date}'. Expected YYYY-MM-DD"
        )))
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

/// Howard Hinnant's civil-from-days / days-from-civil algorithm for dependency-free date math.
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = i64::from(y) - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = u64::from(m);
    let d = u64::from(d);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year as i32, m as u32, d as u32)
}

fn subtract_days_ymd(date: &str, days: i64) -> Option<String> {
    let (y, m, d) = parse_ymd(date)?;
    let serial = days_from_civil(y, m, d) - days;
    let (ny, nm, nd) = civil_from_days(serial);
    Some(format!("{ny:04}-{nm:02}-{nd:02}"))
}

fn compute_reading_streaks(
    sorted_days: &[ReadingDailyPoint],
    active_dates: &std::collections::HashSet<&str>,
    today: &str,
) -> (i64, i64) {
    if sorted_days.is_empty() {
        return (0, 0);
    }

    // Longest streak across all recorded history
    let mut longest = 0_i64;
    let mut run = 0_i64;
    let mut prev_serial: Option<i64> = None;
    for day in sorted_days {
        if let Some((y, m, d)) = parse_ymd(&day.date) {
            let serial = days_from_civil(y, m, d);
            if let Some(prev) = prev_serial {
                if serial == prev + 1 {
                    run += 1;
                } else if serial > prev + 1 {
                    run = 1;
                }
            } else {
                run = 1;
            }
            prev_serial = Some(serial);
            if run > longest {
                longest = run;
            }
        }
    }

    // Current streak: counts backwards starting from today (or yesterday if user hasn't read yet today)
    let mut current = 0_i64;
    let start_anchor = if active_dates.contains(today) {
        Some(today.to_string())
    } else {
        subtract_days_ymd(today, 1).filter(|d| active_dates.contains(d.as_str()))
    };
    if let Some(mut cursor) = start_anchor {
        while active_dates.contains(cursor.as_str()) {
            current += 1;
            match subtract_days_ymd(&cursor, 1) {
                Some(prev) => cursor = prev,
                None => break,
            }
        }
    }

    (current, longest)
}

fn validate_reading_status(status: &str) -> AppResult<&str> {
    if VALID_READING_STATUSES.contains(&status) {
        Ok(status)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported reading_status '{status}'. Expected one of: {}",
            VALID_READING_STATUSES.join(", ")
        )))
    }
}

fn validate_shelf_name(name: &str) -> AppResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Folder name cannot be empty".to_string()));
    }
    if trimmed.chars().count() > 48 {
        return Err(AppError::InvalidInput(
            "Folder name must be 48 characters or fewer".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

fn validate_annotation_kind(kind: &str) -> AppResult<&str> {
    if VALID_ANNOTATION_KINDS.contains(&kind) {
        Ok(kind)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported annotation kind '{kind}'"
        )))
    }
}

fn validate_annotation_color(color: &str) -> AppResult<&str> {
    if VALID_ANNOTATION_COLORS.contains(&color) {
        Ok(color)
    } else {
        Err(AppError::InvalidInput(format!(
            "Unsupported annotation color '{color}'"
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

    #[test]
    fn new_pdf_book_scope_does_not_inherit_global_epub_font_scale() {
        let db = Database::open_in_memory().unwrap();

        // Simulate user bumping EPUB global font scale & column width
        db.update_settings(&SettingsPatch {
            scope: Some("global".into()),
            theme: Some("sepia".into()),
            font_scale: Some(150),
            max_width_px: Some(880),
            pdf_width_mode: Some("fit-width".into()),
            pdf_trim_margins: Some(true),
            ..Default::default()
        })
        .unwrap();

        // First write to a brand-new PDF book scope (e.g. toggling width mode) must initialize
        // unspecified PDF fields from clean defaults (100%, 720px, false), NOT EPUB's 150%.
        let created = db
            .update_settings(&SettingsPatch {
                scope: Some("book:pdf-fresh".into()),
                pdf_width_mode: Some("auto".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(created.scope, "book:pdf-fresh");
        assert_eq!(created.theme, "sepia");
        assert_eq!(created.font_scale, DEFAULT_FONT_SCALE);
        assert_eq!(created.max_width_px, DEFAULT_MAX_WIDTH_PX);
        assert_eq!(created.pdf_width_mode, "auto");
        assert!(!created.pdf_trim_margins);

        // Subsequent updates on an existing book scope preserve its own saved font_scale
        db.update_settings(&SettingsPatch {
            scope: Some("book:pdf-fresh".into()),
            font_scale: Some(120),
            ..Default::default()
        })
        .unwrap();
        let after_trim = db
            .update_settings(&SettingsPatch {
                scope: Some("book:pdf-fresh".into()),
                pdf_trim_margins: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(after_trim.font_scale, 120);
        assert!(after_trim.pdf_trim_margins);
    }

    #[test]
    fn shelves_crud_duplicate_guard_and_safe_delete() {
        let db = Database::open_in_memory().unwrap();
        let s1 = db.create_shelf("Systems", Some("#2563EB")).unwrap();
        assert_eq!(s1.name, "Systems");
        assert_eq!(s1.color, "#2563EB");

        // Case-insensitive duplicate folder name must fail
        assert!(db.create_shelf("  systems  ", None).is_err());

        let s1_renamed = db
            .rename_shelf(&s1.id, "Distributed Systems", Some("#059669"))
            .unwrap();
        assert_eq!(s1_renamed.name, "Distributed Systems");
        assert_eq!(s1_renamed.color, "#059669");

        db.insert_book(&NewBookInput {
            id: "b-shelf".into(),
            format: "epub".into(),
            file_path: "C:\\Books\\DDIA.epub".into(),
            source_path: None,
            file_size: 100,
            file_mtime: 1000,
            title: "DDIA".into(),
            author: "Kleppmann".into(),
            cover_path: None,
            added_at: 100,
        })
        .unwrap();

        let moved = db
            .move_books_to_shelf(&["b-shelf".into()], Some(&s1.id))
            .unwrap();
        assert_eq!(moved, 1);
        assert_eq!(
            db.get_book("b-shelf").unwrap().unwrap().record.shelf_id.as_deref(),
            Some(s1.id.as_str())
        );

        // Deleting folder moves books back to Uncategorized without deleting books
        db.delete_shelf(&s1.id).unwrap();
        assert!(db.list_shelves().unwrap().is_empty());
        let kept = db.get_book("b-shelf").unwrap().unwrap().record;
        assert_eq!(kept.shelf_id, None);
    }

    #[test]
    fn annotations_crud_and_delete_book_cleans_up_orphans() {
        let db = Database::open_in_memory().unwrap();
        db.insert_book(&NewBookInput {
            id: "b-ann".into(),
            format: "pdf".into(),
            file_path: "C:\\Books\\Paper.pdf".into(),
            source_path: None,
            file_size: 100,
            file_mtime: 1000,
            title: "Paper".into(),
            author: "Author".into(),
            cover_path: None,
            added_at: 100,
        })
        .unwrap();

        // Bookmarks deduplicate identical anchors
        let bm1 = db
            .create_annotation(&NewAnnotationInput {
                book_id: "b-ann".into(),
                kind: "bookmark".into(),
                anchor: "pdf:p=4&y=0.2500".into(),
                page_number: Some(4),
                chapter_label: Some("Page 4".into()),
                quote: None,
                note: None,
                color: None,
                rects_json: None,
                image_path: None,
            })
            .unwrap();
        let bm_dup = db
            .create_annotation(&NewAnnotationInput {
                book_id: "b-ann".into(),
                kind: "bookmark".into(),
                anchor: "pdf:p=4&y=0.2500".into(),
                page_number: Some(4),
                chapter_label: Some("Page 4".into()),
                quote: None,
                note: None,
                color: None,
                rects_json: None,
                image_path: None,
            })
            .unwrap();
        assert_eq!(bm1.id, bm_dup.id);

        let hl = db
            .create_annotation(&NewAnnotationInput {
                book_id: "b-ann".into(),
                kind: "highlight".into(),
                anchor: "pdf:p=4&y=0.3100".into(),
                page_number: Some(4),
                chapter_label: Some("Section 2".into()),
                quote: Some("Important insight".into()),
                note: Some("Remember this".into()),
                color: Some("sage".into()),
                rects_json: Some("[{\"leftPct\":10,\"topPct\":31,\"widthPct\":40,\"heightPct\":2}]".into()),
                image_path: None,
            })
            .unwrap();
        assert_eq!(db.list_annotations("b-ann").unwrap().len(), 2);

        let hl_updated = db
            .update_annotation(
                &hl.id,
                &AnnotationPatch {
                    note: Some("Updated note".into()),
                    color: Some("sky".into()),
                },
            )
            .unwrap();
        assert_eq!(hl_updated.note, "Updated note");
        assert_eq!(hl_updated.color, "sky");

        // Add per-book settings and AI cache entries for this book
        db.update_settings(&SettingsPatch {
            scope: Some("book:b-ann".into()),
            font_scale: Some(125),
            ..Default::default()
        })
        .unwrap();
        db.put_ai_cache("k1", "b-ann", "translate", "hello", "你好")
            .unwrap();

        // Deleting book must cascade/clean annotations, book settings, and AI cache
        db.delete_book("b-ann").unwrap();
        assert!(db.list_annotations("b-ann").unwrap().is_empty());
        assert_eq!(db.get_ai_usage().unwrap().cached_entries, 0);
        let fallback_settings = db.get_settings(Some("book:b-ann")).unwrap();
        assert_eq!(fallback_settings.scope, "global");
    }

    #[test]
    fn book_info_edit_and_progress_reset_flow() {
        let db = Database::open_in_memory().unwrap();
        let shelf = db.create_shelf("ML", None).unwrap();
        db.insert_book(&NewBookInput {
            id: "b-edit".into(),
            format: "epub".into(),
            file_path: "C:\\Books\\Draft.epub".into(),
            source_path: None,
            file_size: 100,
            file_mtime: 1000,
            title: "draft_v1".into(),
            author: "".into(),
            cover_path: None,
            added_at: 100,
        })
        .unwrap();
        db.save_reading_progress("b-edit", "epubcfi(/6/4!/2)", 0.55, 200)
            .unwrap();

        let edited = db
            .update_book_info(
                "b-edit",
                &BookInfoPatch {
                    title: Some("Deep Learning Foundations".into()),
                    author: Some("Chris Bishop".into()),
                    shelf_id: Some(Some(shelf.id.clone())),
                    reading_status: Some("finished".into()),
                    reset_progress: None,
                },
            )
            .unwrap();
        assert_eq!(edited.title, "Deep Learning Foundations");
        assert_eq!(edited.author, "Chris Bishop");
        assert!(edited.metadata_edited);
        assert_eq!(edited.shelf_id.as_deref(), Some(shelf.id.as_str()));
        assert_eq!(edited.reading_status, "finished");
        assert!((edited.progress - 1.0).abs() < f64::EPSILON);

        let reset = db
            .update_book_info(
                "b-edit",
                &BookInfoPatch {
                    reset_progress: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(reset.reading_status, "unread");
        assert_eq!(reset.last_cfi, None);
        assert!((reset.progress - 0.0).abs() < f64::EPSILON);
    }

    #[test]
    fn v3_settings_themes_paginated_and_docking_roundtrip() {
        let db = Database::open_in_memory().unwrap();
        let updated = db
            .update_settings(&SettingsPatch {
                theme: Some("nord".into()),
                epub_flow_mode: Some("paginated".into()),
                epub_column_mode: Some("double".into()),
                toc_docked: Some(true),
                ai_docked: Some(true),
                library_view_mode: Some("list".into()),
                daily_goal_minutes: Some(45),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.theme, "nord");
        assert_eq!(updated.epub_flow_mode, "paginated");
        assert_eq!(updated.epub_column_mode, "double");
        assert!(updated.toc_docked);
        assert!(updated.ai_docked);
        assert_eq!(updated.library_view_mode, "list");
        assert_eq!(updated.daily_goal_minutes, 45);

        for t in ["solarized-light", "forest", "solarized-dark", "oled"] {
            let res = db
                .update_settings(&SettingsPatch {
                    theme: Some(t.into()),
                    ..Default::default()
                })
                .unwrap();
            assert_eq!(res.theme, t);
        }
    }

    #[test]
    fn v3_reading_time_streaks_and_global_annotations() {
        let db = Database::open_in_memory().unwrap();
        let shelf = db.create_shelf("Systems", None).unwrap();
        for (id, title) in [("b1", "DDIA"), ("b2", "Rustonomicon")] {
            db.insert_book(&NewBookInput {
                id: id.into(),
                format: "epub".into(),
                file_path: format!("C:\\Books\\{title}.epub"),
                source_path: None,
                file_size: 1024,
                file_mtime: 1000,
                title: title.into(),
                author: "Author".into(),
                cover_path: None,
                added_at: 100,
            })
            .unwrap();
        }
        db.move_books_to_shelf(&["b1".into()], Some(&shelf.id))
            .unwrap();

        assert_eq!(
            db.record_reading_time("b1", "2026-12-17", 600, true).unwrap(),
            600
        );
        assert_eq!(
            db.record_reading_time("b1", "2026-12-18", 900, true).unwrap(),
            1500
        );
        assert_eq!(
            db.record_reading_time("b2", "2026-12-19", 420, true).unwrap(),
            420
        );

        let stats = db.get_reading_stats("2026-12-19").unwrap();
        assert_eq!(stats.total_seconds, 1920);
        assert_eq!(stats.today_seconds, 420);
        assert_eq!(stats.current_streak_days, 3);
        assert_eq!(stats.longest_streak_days, 3);
        assert_eq!(stats.top_books.len(), 2);
        assert_eq!(stats.top_books[0].book_id, "b1");

        db.create_annotation(&NewAnnotationInput {
            book_id: "b1".into(),
            kind: "highlight".into(),
            anchor: "epubcfi(/6/2!/4)".into(),
            page_number: Some(1),
            chapter_label: Some("Chapter 1".into()),
            quote: Some("Consensus algorithms are tricky".into()),
            note: Some("Review Raft".into()),
            color: Some("sky".into()),
            rects_json: None,
            image_path: None,
        })
        .unwrap();
        db.create_annotation(&NewAnnotationInput {
            book_id: "b2".into(),
            kind: "bookmark".into(),
            anchor: "epubcfi(/6/4!/2)".into(),
            page_number: Some(2),
            chapter_label: Some("Ownership".into()),
            quote: Some("Aliasing XOR Mutability".into()),
            note: None,
            color: Some("amber".into()),
            rects_json: None,
            image_path: None,
        })
        .unwrap();

        let all = db
            .list_all_annotations(&GlobalAnnotationFilter::default())
            .unwrap();
        assert_eq!(all.len(), 2);

        let raft = db
            .list_all_annotations(&GlobalAnnotationFilter {
                query: Some("raft".into()),
                color: Some("sky".into()),
                shelf_id: Some(shelf.id.clone()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(raft.len(), 1);
        assert_eq!(raft[0].book_title, "DDIA");

        let updated = db
            .batch_update_reading_status(&["b1".into(), "b2".into()], "finished")
            .unwrap();
        assert_eq!(updated, 2);
        let stats_after = db.get_reading_stats("2026-12-19").unwrap();
        assert_eq!(stats_after.finished_books_count, 2);
    }

    #[test]
    fn v31_ai_cache_migration_vocab_filtering_frequency_and_starred_protection() {
        let dir = std::env::temp_dir().join(format!("epub_v31_vocab_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("legacy_v30.db");

        // 1. Seed a v3.0 schema database with legacy 6-column `ai_cache` rows
        {
            let conn = Connection::open(&db_path).unwrap();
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
                VALUES ('b-ddia', 'epub', 'C:\\Books\\DDIA.epub', 'Designing Data-Intensive Applications', 'Kleppmann', 100);

                CREATE TABLE ai_cache (
                    cache_key TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL DEFAULT '',
                    mode TEXT NOT NULL DEFAULT 'translate',
                    selected_text TEXT NOT NULL DEFAULT '',
                    response_text TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                );
                INSERT INTO ai_cache (cache_key, book_id, mode, selected_text, response_text, created_at)
                VALUES
                    ('k-word', 'b-ddia', 'translate', 'idempotence', '**幂等性**：多次执行效果相同', 1000),
                    ('k-phrase', 'b-ddia', 'translate', 'write-ahead log compaction in storage', '**存储中的预写日志压缩**', 2000),
                    ('k-sent', 'b-ddia', 'translate', 'Linearizability is a recency guarantee on reads and writes.', '线性一致性是读写的新鲜度保证。', 3000),
                    ('k-sum', 'b-ddia', 'summary', 'Chapter 7: Transactions', '本章围绕事务隔离级别展开。', 4000);
                PRAGMA user_version = 4;
                ",
            )
            .unwrap();
        }

        // 2. Opening Database upgrades schema to v5 and auto-classifies legacy entries
        let db = Database::open(&db_path).unwrap();
        let vocab_only = db
            .list_ai_lookups(&AiLookupFilter {
                kind_group: Some("vocab".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(vocab_only.len(), 2);
        assert_eq!(
            vocab_only[0].selected_text,
            "write-ahead log compaction in storage"
        );
        assert_eq!(vocab_only[0].selection_kind, "phrase");
        assert_eq!(vocab_only[1].selected_text, "idempotence");
        assert_eq!(vocab_only[1].selection_kind, "word");
        assert_eq!(
            vocab_only[1].book_title,
            "Designing Data-Intensive Applications"
        );

        let summaries = db
            .list_ai_lookups(&AiLookupFilter {
                kind_group: Some("summary".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].selection_kind, "summary");

        // 3. Cache hit increments lookup_count and backfills missing anchor/context
        db.touch_ai_cache_hit(
            "k-word",
            &AiCacheMetaInput {
                anchor: Some("epubcfi(/6/14!/4/2/1:0)"),
                context_text: Some("Idempotence ensures safe retries over unreliable networks."),
                chapter_label: Some("Chapter 8"),
                page_number: Some(7),
                selection_kind: None,
            },
        )
        .unwrap();
        db.touch_ai_cache_hit("k-word", &AiCacheMetaInput::default())
            .unwrap();

        let by_freq = db
            .list_ai_lookups(&AiLookupFilter {
                kind_group: Some("vocab".into()),
                sort_by: Some("frequent".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_freq[0].cache_key, "k-word");
        assert_eq!(by_freq[0].lookup_count, 3);
        assert_eq!(by_freq[0].anchor, "epubcfi(/6/14!/4/2/1:0)");
        assert_eq!(by_freq[0].chapter_label, "Chapter 8");

        // 4. Starring + starred-safe cache clearing
        db.set_ai_lookup_starred("k-word", true).unwrap();
        assert_eq!(db.get_ai_usage().unwrap().starred_entries, 1);

        // Regenerating response preserves starred & lookup_count
        db.put_ai_cache_with_meta(
            "k-word",
            "b-ddia",
            "translate",
            "idempotence",
            "**幂等性（更新版）**",
            &AiCacheMetaInput::default(),
        )
        .unwrap();

        let cleared = db.clear_ai_cache_filtered(true).unwrap();
        assert_eq!(cleared, 3);
        let remaining = db.list_ai_lookups(&AiLookupFilter::default()).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].cache_key, "k-word");
        assert!(remaining[0].starred);
        assert_eq!(remaining[0].lookup_count, 3);
        assert_eq!(remaining[0].response_text, "**幂等性（更新版）**");

        db.delete_ai_lookup("k-word").unwrap();
        assert!(db.list_ai_lookups(&AiLookupFilter::default()).unwrap().is_empty());

        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn v4_tags_srs_and_backup_roundtrip_work() {
        let dir = std::env::temp_dir().join(format!("epub_v4_test_{}", Uuid::new_v4()));
        let db_path = dir.join("library.db");
        let covers_dir = dir.join("covers");
        let snippets_dir = dir.join("snippets");
        let library_dir = dir.join("library");
        std::fs::create_dir_all(&covers_dir).unwrap();
        std::fs::create_dir_all(&snippets_dir).unwrap();
        std::fs::create_dir_all(&library_dir).unwrap();
        let fake_book = library_dir.join("b-1.pdf");
        std::fs::write(&fake_book, b"%PDF-1.7 test").unwrap();
        let fake_snip = snippets_dir.join("snap-1.png");
        std::fs::write(&fake_snip, b"\x89PNG\r\n\x1a\nSNAP").unwrap();

        let mut db = Database::open(&db_path).unwrap();
        let version: i64 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 6);

        // API key sanitization test
        db.update_ai_config(&AiConfigPatch {
            api_key: Some("sk-secret-key".into()),
            vision_api_key: Some("sk-vision-secret".into()),
            vision_model: Some("gpt-4o-mini".into()),
            ..Default::default()
        })
        .unwrap();

        // Book + Tags
        db.insert_book(&NewBookInput {
            id: "b-1".into(),
            format: "pdf".into(),
            file_path: fake_book.to_string_lossy().into_owned(),
            source_path: None,
            file_size: 13,
            file_mtime: 1,
            title: "DDIA".into(),
            author: "Martin Kleppmann".into(),
            cover_path: None,
            added_at: 10,
        })
        .unwrap();
        db.save_reading_progress("b-1", "pdf:p=10&y=0.5000", 0.35, 100)
            .unwrap();
        let t1 = db.create_tag("#distributed", Some("#3b82f6")).unwrap();
        assert_eq!(t1.name, "distributed");
        let t2 = db.create_tag("systems", Some("#10b981")).unwrap();
        db.set_book_tags("b-1", &[t1.id.clone(), t2.id.clone()])
            .unwrap();
        let books = db.list_books().unwrap();
        assert_eq!(books[0].tags.len(), 2);

        // Snapshot annotation + tag filter
        let snap = db
            .create_annotation(&NewAnnotationInput {
                book_id: "b-1".into(),
                kind: "snapshot".into(),
                anchor: "pdf:p=10&y=0.2000".into(),
                page_number: Some(10),
                chapter_label: Some("Chapter 5".into()),
                quote: None,
                note: Some("Diagram".into()),
                color: Some("sky".into()),
                rects_json: None,
                image_path: Some(fake_snip.to_string_lossy().into_owned()),
            })
            .unwrap();
        assert_eq!(snap.kind, "snapshot");
        assert_eq!(
            db.list_all_annotations(&GlobalAnnotationFilter {
                tag_id: Some(t1.id.clone()),
                ..Default::default()
            })
            .unwrap()
            .len(),
            1
        );

        // SRS scheduler math
        db.put_ai_cache_with_meta(
            "k-srs",
            "b-1",
            "translate",
            "linearizability",
            "**线性一致性**",
            &AiCacheMetaInput {
                selection_kind: Some("word"),
                context_text: Some("linearizability is a strong guarantee".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let r1 = db.review_vocab_card("k-srs", "good").unwrap();
        assert_eq!(r1.srs_repetitions, 1);
        assert_eq!(r1.srs_interval_days, 1.0);
        let r2 = db.review_vocab_card("k-srs", "easy").unwrap();
        assert_eq!(r2.srs_repetitions, 2);
        assert_eq!(r2.srs_interval_days, 7.0);
        let r3 = db.review_vocab_card("k-srs", "again").unwrap();
        assert_eq!(r3.srs_repetitions, 0);
        assert_eq!(r3.srs_interval_days, 0.0);

        // Settings extensions & rotation normalization
        let s = db
            .update_settings(&SettingsPatch {
                scope: Some("book:b-1".into()),
                prose_font_family: Some("serif".into()),
                font_weight_boost: Some(100),
                prose_align: Some("justify".into()),
                running_chrome_mode: Some("book".into()),
                pdf_view_mode: Some("scroll-spread".into()),
                pdf_cover_alone: Some(false),
                pdf_rotation_deg: Some(450),
                pdf_page_rotations: Some("{\"4\": 90, \"5\": 360, \"bad\": 90}".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(s.pdf_rotation_deg, 90);
        assert_eq!(s.pdf_page_rotations, "{\"4\":90}");
        assert!(!s.pdf_cover_alone);

        // Dual-tier ZIP backup (sanitized) + restore
        let zip_path = dir.join("backup-full.zip");
        let manifest = crate::backup::create_library_backup(
            &db,
            &covers_dir,
            &snippets_dir,
            &library_dir,
            &zip_path,
            "full",
            false,
            "4.0.0",
        )
        .unwrap();
        assert!(!manifest.includes_api_keys);
        assert_eq!(manifest.books_count, 1);
        assert_eq!(manifest.annotations_count, 1);
        assert_eq!(manifest.tags_count, 2);
        assert_eq!(manifest.snippets_count, 1);
        assert!(manifest.has_library_files);

        let inspected = crate::backup::inspect_library_backup(&zip_path).unwrap();
        assert_eq!(inspected, manifest);

        // Clean replace preserves local secret API keys & creates .bak file
        let summary_replace = crate::backup::restore_library_backup(
            &mut db,
            &db_path,
            &covers_dir,
            &snippets_dir,
            &library_dir,
            &zip_path,
            "replace",
        )
        .unwrap();
        assert!(summary_replace.backup_db_path.is_some());
        assert_eq!(db.get_ai_config().unwrap().api_key, "sk-secret-key");
        assert_eq!(db.get_ai_config().unwrap().vision_api_key, "sk-vision-secret");
        assert_eq!(db.list_books().unwrap().len(), 1);
        assert_eq!(db.list_books().unwrap()[0].tags.len(), 2);

        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
