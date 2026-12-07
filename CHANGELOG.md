# Changelog

All notable user-facing changes to **EPUB Reader** are documented in this file.

## [v2.6.0] - 2026-12-07

### Added
- **Bookshelf Folders (Shelves / Collections)**: Organize books into custom color-coded shelves alongside built-in **All** and **Uncategorized** views. Supports inline shelf creation, renaming, recoloring, and safe deletion (moving books back to Uncategorized), card menu **Move to Folder**, smooth pointer drag-to-folder, and recursive drag-and-drop import of files and directories straight into the active folder.
- **Bookmarks, Highlights & Markdown Notes Export**:
  - Added one-click / `Ctrl+D` bookmarks (`TopBar` toggle) and 4-color soft text highlights (`amber`, `sage`, `sky`, `rose`) with editable notes for both **EPUB** (via `foliate-js` SVG Overlayer) and **PDF** (via scalable percentage overlay layers).
  - Added a **Notes** tab in the TOC drawer with type filtering, click-to-jump navigation, clipboard **Copy MD**, and **Export `.md`** file saving.
- **Edit Book Info & Custom Covers**: Added an **Edit Info** modal on book cards to update title, author, folder assignment, and reading status (`Unread` / `Reading` / `Finished`), reset reading progress, and set or clear custom cover images stored in versioned cache without modifying original `.epub`/`.pdf` files. Manual metadata edits are automatically preserved across future library rescans.

### Fixed
- **PDF Search Initial Match Selection**: Stopped locking `activeSearchIndex` to `0` on early search batches so searches reliably prioritize matches at or after the current reading page.
- **Windows File-Handle Invalidation on Overwrite**: Invalidated cached file handles in `BookFileHandleCache` before replacing managed library files during scan, import, drag-drop, or external file open.
- **Transactional Book Deletion Cleanup**: `delete_book` now cleans up orphaned `annotations`, per-book `settings`, and `ai_cache` rows atomically inside a SQLite transaction.
- **Debounced Settings & Out-of-Order IPC Protection**: Added 160ms debouncing for continuous sliders, monotonic `persistSeq` guards against stale IPC responses, `flushPendingSettings()` on unmount/exit, and stabilized the `ReaderPage` book-open effect via `bookLastCfiRef`.
- **AI Auto-Translate Re-Selection**: Cleared `lastAutoTranslatedKeyRef` when text selection becomes empty so re-selecting the same passage triggers translation again.
- **Recursive Directory Drop Import**: Bookshelf drag-and-drop now recursively imports folders alongside `.epub`/`.pdf` files and reports imported/skipped counts via toast notifications.

### Performance
- **Fast Large-PDF Metadata Extraction**: `pdf_meta.rs` scans head and tail 512 KiB windows first and falls back to full-file reads only if neither title nor author is found.
- **Bounded Concurrent PDF Search**: `PdfReaderEngine.search()` extracts page text with bounded 4-page concurrency.
- **PDF Thumbnail Grid Memory Cap**: Memoized `PdfThumbnailItem` and evicted offscreen thumbnail canvases past a 48-canvas cap.
- **Coalesced EPUB Image Load Layout Sync**: Coalesced multiple image `load` events per chapter via a single `requestAnimationFrame`.
- **SQLite Path/Shelf Indexes & In-Place Store Updates**: Added `LOWER(file_path)`, `LOWER(source_path)`, and `shelf_id` indexes in SQLite and patched `books` state in place after edits, moves, and imports.

## [v2.5.1] - 2026-12-06

### Fixed & Improved
- **Comfortable Default PDF Auto-Fit (`Auto` Mode)**: Added a new default **`Auto`** PDF width mode that shrinks smoothly on narrow windows while capping the 100% baseline at a comfortable **`900px`** on wide and maximized monitors (preventing PDFs from over-zooming to 1800px+ on startup).
- **3-Mode PDF Width Selector & Wider Controls**: PDF readers now offer **`Auto` / `Fit Width` / `Fixed`** width modes (cycled via `W` or the Appearance panel), lowered the minimum zoom scale from `75%` to **`50%`**, and expanded `Fixed` max column width up to **`1400px`**.
- **Seamless Legacy Migration**: Automatically upgrades existing global `pdf_width_mode = 'fit-width'` defaults to `'auto'` via a one-time SQLite `user_version` migration without touching per-book PDF settings you already customized.

## [v2.5.0] - 2026-12-06

### Added
- **Windows Right-Click & File Association Support (PDF & EPUB)**: Added native Windows file associations (`.pdf` and `.epub`) in the NSIS and MSI installers so EPUB Reader appears in **"Open with"** and can be set as your default PDF/EPUB reader in Windows Settings.
- **One-Click Windows Context Menu Toggle**: Added a per-user (`HKCU`, no admin rights required) right-click **"Open with EPUB Reader"** context menu toggle in the bookshelf toolbar for both installed and portable builds, with instant File Explorer refresh (`SHChangeNotify`).
- **Single-Instance External File Opening**: Opening a PDF or EPUB from File Explorer launches directly into the reader on cold start, or focuses the existing window and switches cleanly to the newly opened file when EPUB Reader is already running (deduplicating against the managed library to preserve reading progress).

## [v2.4.0] - 2026-12-05

### Performance
- **Faster Large-PDF Streaming & Backend I/O**: Added an LRU file-handle pool with lock-free positional reads for PDF byte-range requests, SQLite WAL/mmap tuning, and multi-threaded non-blocking book import and folder scanning.
- **Lower AI Response Latency**: Reused a shared HTTP/2 connection pool across consecutive translations and follow-up questions.
- **60fps PDF Scrolling & Rendering**: Added a center-page priority render scheduler (concurrency capped at 2) with fast-scroll deferral, two-stage canvas/text-layer hydration, and CSS containment.
- **Smoother EPUB & UI Interactions**: Eliminated layout thrashing during EPUB dark-mode chapter transitions, isolated scroll progress updates to the GPU layer, batched fast AI streaming tokens per animation frame, and deferred bookshelf search filtering.

## [v2.3.1] - 2026-12-04

### Changed
- **Self-Contained Managed Library Storage**: Imported `.epub` and `.pdf` files are now copied verbatim into local app storage (`$APPDATA/library/`) without modifying source files, so deleting original files from Desktop or Downloads never breaks reading.
- **Seamless Migration & Safe Removal**: Existing library entries migrate automatically in the background while preserving progress and covers; removing a book cleans up only the managed copy and cover cache.

## [v2.3.0] - 2026-12-04

### Added
- **AI Context Translation & "Ask Book"**: Unified text-selection toolbar across EPUB and PDF (`Translate` with `Alt+T`, `Ask AI` with `Alt+A`) with automatic surrounding context extraction, streaming responses, floating card / pinned side-drawer modes, and multi-turn follow-up questions.
- **DeepSeek Official Integration & Local Cache**: Pre-configured for `deepseek-flash` with low-latency non-thinking mode by default, SQLite local translation cache (0 tokens on repeat lookups), zero-token live balance check, local cost estimation, and support for any OpenAI-compatible API or local Ollama model.

## [v2.2.0] - 2026-12-04

### Added
- **Streaming Large PDFs & Real Cover Thumbnails**: PDFs larger than 4 MiB now stream on demand in chunks with a safe canvas pixel budget, and automatically cache a real first-page cover thumbnail for the bookshelf.
- **EPUB / PDF Feature Parity**: Added EPUB in-book full-text search (`Ctrl+F`), jump history stack (`Alt+←/→` and mouse side buttons), inline footnote preview popovers, and hover one-click copy on `<pre>` code blocks.
- **Window State Memory & Shortcuts Guide**: Restores window size, position, and maximized state safely across multi-monitor setups, plus a built-in shortcuts cheatsheet (`?` / `Ctrl+/`).

## [v2.1.0] - 2026-12-03

### Added
- **PDF Deep-Reading Suite**: Added full-text search with non-intrusive highlights (`Ctrl+F`), clickable internal links & jump history (`Alt+←/→`), physical/printed page jump (`Ctrl+G`), lazy-loaded thumbnail sidebar, smart margin trimming, `Ctrl + Wheel` smooth zoom, per-book PDF settings memory, and dual dark-mode paper styles (`Soft Paper` / `Midnight Ink`).

### Fixed
- Resolved an issue where opening a PDF could loop indefinitely on `"Preparing pages..."` when per-book settings loaded.

## [v2.0.0] - 2026-12-03

### Added
- **Frameless Optical UI & Spring Motion**: Introduced a frameless native Windows shell with auto-hiding reader chrome, theme-aware translucent floating panels, interruptible spring animations (`prefers-reduced-motion` aware), and smooth bookshelf-to-reader transitions.
- **Modern Bookshelf**: Added instant search (`/` or `Ctrl+F`), format filters (`All / EPUB / PDF`), sorting controls, a compact **Continue Reading** spotlight bar, and book-spine cover cards.

## [v1.2.0] - 2026-12-02

### Added
- **Editorial Typography & Illustration Polish**: Added publisher-safe baseline rhythm, controlled figure sizing with fullscreen lightbox zoom, seamless paper blending for figures in tinted themes, and refined chapter navigation.

## [v1.1.0] - 2026-12-01

### Added
- **PDF Format Support**: Added local PDF importing and reading with offline CJK CMap support, pixel-aligned text selection, and smart line-join copy (`Ctrl+Shift+C`).

## [v1.0.0] - 2026-12-01

### Added
- **Initial Release**: High-fidelity local EPUB reader built with Tauri v2, React, TypeScript, Rust, SQLite, and `foliate-js`, featuring publisher-first CSS rendering, proportional font scaling, 4 reading themes, table of contents drawer, and precise CFI reading progress persistence.
