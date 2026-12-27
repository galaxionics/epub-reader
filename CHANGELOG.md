# Changelog

All notable user-facing changes to **EPUB Reader** are documented in this file.

## [v4.0.1] - 2026-12-27

### Added
- **Inline Bookshelf Tag Management (`TagFilterBar`)**: Right-click any tag pill (or click its inline menu button) to rename the tag, switch among 6 color swatches, or delete the tag with live book-count confirmation.
- **Global Notes Hub PDF Snapshot Filter, Lightbox & Asset Export**: Added a dedicated **`Snapshots`** filter pill in the Global Notes view with clickable thumbnail lightbox zoom, and upgraded both single-file `.md` and **Per-Book Folder** Markdown exports to copy `./assets/snap-*.png` files automatically.

### Fixed
- **AI Companion Header Overlap (`Summary` vs `deepseek-flash`)**: Relocated the active model pill (now clickable to open AI Settings and vision-model aware on PDF snapshots) into the excerpt sub-header, eliminating header overlap across `436px` floating cards, `360px` docked split sidebars, and narrow windows.
- **Multimodal PDF Snapshot Regenerate & Save-to-Note Loop**: Clicking **Regenerate (`↻`)** on a PDF snapshot AI explanation now preserves the captured bitmap and vision prompt; clicking **Save to Note** saves a full `snapshot` annotation with the cropped PNG asset instead of a plain text highlight, and PDF same-line highlights no longer collide by `yRatio` alone.
- **PDF Paginated Mode Scroll Teleport & Native `/Rotate` TextLayer Stability**: Fixed `updateCurrentPageFromScroll` binary-searching hidden `display: none` spread rows (`offsetTop === 0`) and jumping to the final page on scroll; added `Space` / `PageDown` / boundary-wheel page turning in PDF paginated modes; preserved hydrated `TextLayer`s on natively rotated PDF pages; and applied composite page rotation to TOC page thumbnails.
- **4-Column Split View Flex Overflow, Divider Offset & Focus Routing**: Wrapped dual reading panes in an isolated `.panesContainer` with narrow-window (`< 760px` reading width) smart sidebar float protection, forwarded keyboard/hover events from secondary EPUB iframes, routed scroll/page keys to the active split pane, preserved cross-book per-book settings overrides, and added capture-phase `Escape`/arrow isolation to `CommandPalette`.
- **Bookshelf Tag Empty-State Reset**: Included active tag filters in `isFiltered` and `"Show All Books"` reset logic.

### Performance
- **Zero-Reflow Default `100%` EPUB Chapter Load**: `applyFontScale` now skips the synchronous 2× DOM baseline probe until the user scales away from `100%`, and trims redundant inline `<span>` probes on syntax-highlighted technical chapters by 85%+.
- **Instant Dark/Sepia Slider Dragging**: Cached applied theme signatures per chapter `Document` (`WeakMap`) and coalesced `applySettings` via `requestAnimationFrame` so dragging font-size, line-height, or column-width sliders no longer re-walks thousands of dark-mode DOM nodes; switched `App.tsx` to granular Zustand selectors to eliminate top-level tree re-renders and redundant `window.setTheme` IPC calls.
- **Lazy Sidebar IPC, Large-List Containment & SQLite Transactions**: Deferred `TocDrawer` vocabulary IPC queries until the `Vocab` tab is opened; added `content-visibility: auto` and 80-card progressive batch rendering to `GlobalNotesView` and `GlobalVocabView`; wrapped backup path remapping in a single SQLite transaction and added composite indexes for filtered annotation and vocabulary queries.

## [v4.0.0] - 2026-12-26

### Added
- **Side-by-Side Split Reference View (`Alt+V`)**: Open a second EPUB or PDF right beside your primary reading stage with a draggable `30%–70%` divider, equal highlight/AI capabilities on both panes, and one-click **Open in Split Pane** from any TOC chapter. Same-book reference mode automatically protects primary reading progress while syncing highlights live across both panes; cross-book mode remembers independent progress and settings.
- **PDF Deep-Reading Suite (Spreads, Rotation & Area Snapshot AI)**:
  - Added **2-Page Spread Scroll** (with **Cover Page Alone** toggle) and **Paginated Flip** modes alongside classic Single-Column Scroll.
  - Added independent **Book Rotation** and **Per-Page Rotation (`R` / `Shift+R`)** with pixel-aligned Canvas, TextLayer, highlights, search boxes, and links.
  - Added **PDF Area Snapshot (`Alt+X`)** to drag-capture diagrams, formulas, or scanned blocks for clipboard image copy, note previews (exported cleanly to `./assets/` in Markdown), and multimodal `image_url` AI explanations (with optional separate Vision Model config and automatic text+context fallback on text-only models like DeepSeek).
- **Streamlined Reader TopBar, `F11` Fullscreen & Gentle Typography**: Reorganized the reader header with a clean **`⋯ More`** overflow menu (restoring direct access to **AI Settings**), added native **`F11` fullscreen** and optional book-style **Running Header & Footer**, plus opt-in publisher-safe **Prose Font**, **Optical Text Weight**, and **Prose Alignment** controls that never override `<pre>`/`<code>` monospace styling.
- **Library Multi-Tags, 0-Token SRS Flashcards & Dual-Tier ZIP Backup/Restore**:
  - Added many-to-many color-coded **Tags** alongside existing folders with cross-filtering across Bookshelf, batch tagging, and `#tag` search in `Ctrl+K`.
  - Built local **Spaced-Repetition Flashcards (`Space`, `1 Again / 2 Good / 3 Easy`)** directly inside `Vocab` using real book context sentences at 0 tokens.
  - Added streaming **Lightweight Data** and **Full Portable Library** `.zip` backup/restore (API keys sanitized by default) with **Smart Merge** and **Clean Replace (auto `.bak` snapshot)**.

### Fixed
- Added missing `dialog:allow-save` and fullscreen permissions in Tauri v2 capabilities so Markdown/CSV/ZIP save dialogs work seamlessly.
- Fixed EPUB font scaling dead-zone between `50%` and `75%` (`computeScaledPx` & `applyFontScale`).
- Fixed EPUB in-book search (`Ctrl+F`) jumping backward to Chapter 1 by prioritizing matches at or after the active reading section.
- Fixed reader TopBar `✨` button shadowing direct access to AI Settings.
- Fixed EPUB floating selection toolbar repositioning on scroll and cross-column bounding rect inflation in 2-column paginated mode.
- Fixed Peek navigation unlocking progress writes prematurely on resize/font-load events.
- Fixed filename collisions and illegal characters when batch-exporting per-book Markdown notes for same-title multi-format books.

## [v3.1.0] - 2026-12-26

### Added
- **Zero-Mask Click-Anywhere Dismiss, Near-Selection Anchor & Draggable AI Card**:
  - Clicking anywhere outside the floating AI translation card — across both PDF pages and embedded EPUB chapter `<iframe>` documents — immediately dismisses it without using a blocking backdrop, so scrolling, turning pages, or dragging a new word selection works in a single motion (while the docked right split-pane stays pinned until explicitly closed).
  - Floating translation cards now open right beside the selected passage (automatically flipping above near the bottom edge without overlapping the selection toolbar) and can be freely dragged by their header.
- **Silent One-Click "Save to Note" from AI Answers**: Every AI translation, explanation, and follow-up answer now includes a **`Save to Note`** action that silently highlights the snapshotted passage in **`Sky`** blue (or cleanly appends to an existing highlight at that anchor without duplicate layers), while chapter summaries save directly to a bookmark note.
- **Zero-Token Dual-End Vocabulary & AI Lookups Hub (`Vocab`)**:
  - Upgraded the local SQLite `ai_cache` (`user_version = 5`) to automatically classify legacy and new lookups (`word` / `phrase` / `sentence` / `summary`), track repeat lookup counts on `0-token` cache hits, record exact book anchors, and protect **`★ Starred`** terms when clearing cache.
  - Added a 4th Library workspace view (**`Vocab`**), an in-book **`Vocab`** sidebar tab, and cross-book vocabulary search inside **`Ctrl+K` Command Palette**, with progress-preserving jumps back to context and one-click **Markdown (`.md`)** and **Anki / Excel UTF-8 CSV (`.csv`)** export.
- **On-Demand AI Chapter & Section Guide (`Alt+S` / `Summary` Tab)**: Summarize the active EPUB chapter or PDF outline section / page (`Alt+S`, reader `✨` toolbar button, `Ctrl+K`, or the new `Summary` tab in the AI panel) with deterministic token-safe sampling for long chapters, `0-token` local caching, and interactive follow-up Q&A.

## [v3.0.0] - 2026-12-19

### Added
- **Global Command Palette (`Ctrl+K`)**: Press `Ctrl+K` anywhere (Bookshelf, Notes, Stats, or inside EPUB/PDF chapters) to jump to books, current TOC chapters, page numbers, cross-book highlights/bookmarks, themes, and layout actions via keyboard.
- **EPUB Paginated & Two-Column Book Mode + Per-Book Memory**: Unlock `foliate-js` native `Paginated` flow (`Auto 2-Col` / `1 Col` / `2 Col`) with mouse-wheel, arrow-key, and margin edge-tap page turning alongside the tech-book-safe `Continuous Scroll` default. Flow, columns, width, font scale, line height, and paragraph spacing are now remembered independently for every EPUB and PDF.
- **Dockable Split-Pane Reader Workspace & Chapter Scrubber**: Pin the left Contents/Notes sidebar or right AI panel flush beside the reading stage (automatically re-centering columns via `ResizeObserver` without obscuring text), plus a Foliate-style floating bottom scrubber with chapter tick marks, hover chapter previews, one-click scrub return, and live chapter remaining time estimates.
- **3-View Library Workspace (`Books` / `Notes` / `Activity`)**:
  - **Bookshelf Upgrades**: Compact List view toggle, reading status filter pills (`Reading` / `Unread` / `Finished`), sorting by Progress and Reading Time, FLIP spring layout transitions, and multi-select batch action bar (bulk move to folder, bulk status update, bulk safe removal).
  - **Global Notes & Highlights Hub**: Search, filter (by book, folder, kind, or 4 colors), edit, and jump directly to passages across your entire library while protecting your saved reading progress (`Alt+←` returns to your original spot). Supports single-file `.md` and per-book folder Markdown bundle export.
  - **Reading Activity & 52-Week Heatmap**: Idle-aware local reading session timer (auto-pauses when unfocused or after 2 minutes idle), customizable daily reading goal ring, current & best streak tracking, 52-week SVG heatmap, 14-day trend chart, and most-read books leaderboard.
- **9 Curated Reading Themes & Shared-Element Cover Morph**: Added `Solarized Light`, `Forest Mist`, `Nord Night`, `Solarized Dark`, and `OLED Ink` presets (all obeying reversible WCAG contrast adaptation with zero media inversion), plus native View Transitions shared-element cover morphing between bookshelf and reader.

### Performance
- **Zero-Copy Streaming Large-EPUB Range Loader**: EPUB files larger than 4 MiB stream on demand through a 256 KiB aligned LRU block cache backed by Rust's lock-free `BookFileHandleCache` (no full-archive IPC copies while keeping same-origin `blob:` chapter iframes).
- **HiDPI Cover Thumbnail Downscaling**: Oversized EPUB and custom covers are downscaled in Rust (`image` crate) to crisp `480×720` thumbnails (with background optimization of legacy cached covers > 250 KiB), reducing bookshelf bitmap memory by up to 85%.
- **Code Splitting & Idle Pre-Warming**: Split `pdfjs-dist` (`pdf-engine`), `foliate-js` (`epub-engine`), and `ReaderPage` into async chunks with idle pre-warming on the bookshelf for fast cold starts and instant book opens.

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
