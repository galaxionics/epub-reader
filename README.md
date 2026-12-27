<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="EPUB Reader icon" />

# EPUB Reader

**A fast, high-fidelity local EPUB & PDF desktop reader for Windows — with context-aware AI translation.**

[![Release](https://img.shields.io/github/v/release/galaxionics/epub-reader?style=flat-square&color=2563eb)](https://github.com/galaxionics/epub-reader/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/galaxionics/epub-reader/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/galaxionics/epub-reader/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0ea5e9?style=flat-square)](https://github.com/galaxionics/epub-reader/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

## Highlights

- **Publisher-Fidelity EPUB Reading (Scroll & Paginated 2-Col)** — Preserves original book CSS, embedded fonts (including IDPF/Adobe obfuscated fonts), heading hierarchies, and code indentation. Choose between tech-book-safe continuous scroll (default) or paginated 1/2-column book layouts remembered per book, with horizontal-scroll code/table guards, one-click code copy, and 9 curated themes that never invert illustrations.
- **Smooth Large-PDF & Large-EPUB Streaming** — Streams large PDFs and EPUBs (`> 4 MiB`) on demand via a lock-free Rust range cache, paired with prioritized PDF page rendering, offline CJK font support, smart margin trimming, printed page labels (`Ctrl+G`), internal jump history (`Alt+←/→`), thumbnail sidebar, full-text search (`Ctrl+F`), and smart line-join copy (`Ctrl+Shift+C`).
- **Command Palette (`Ctrl+K`), Dockable Split Panes & Chapter Scrubber** — Press `Ctrl+K` anywhere to search books, chapters, cross-book notes, and themes; pin Contents/Notes and AI sidebars flush beside the page without covering text; scrub chapters with tick marks, previews, and remaining reading time estimates.
- **Side-by-Side Split Reference View (`Alt+V`)** — Open a second EPUB or PDF beside your primary reading stage with a draggable `30%–70%` divider, focus-aware keyboard routing, and narrow-window sidebar float protection. Same-book reference mode locks primary reading progress while syncing highlights live; cross-book mode remembers independent progress and settings.
- **PDF Deep-Reading Suite (Spreads, Rotation & Area Snapshot AI)** — Choose between Single-Column Scroll, 2-Page Spread (with Cover Page Alone), and Paginated Flip modes; rotate the whole book or individual pages (`R` / `Shift+R`) with pixel-aligned Canvas, TextLayer, highlights, and thumbnails; drag-capture diagrams or formulas (`Alt+X`) for clipboard copy, note previews (`./assets/` Markdown export), and multimodal AI explanations (with optional Vision Model config and automatic text fallback).
- **4-View Library (`Books` / `Notes` / `Vocab` / `Activity`) & Dual-Tier Backup** — Switch seamlessly between **Books** (Grid & Compact List, color folders, **many-to-many color Tags** with inline rename/recolor/delete, multi-select batch tagging/actions), **Notes** (cross-book highlight, **PDF snapshot** lightbox & bookmark search with progress-preserving jumps and `./assets/`-aware Markdown export), **Vocab** (zero-token vocabulary hub with **SM-2 spaced-repetition flashcards**, repeat counters, starred protection, and Markdown / Anki CSV export), and **Activity** (idle-aware focus timer, daily goal ring, streaks, and 52-week heatmap). Includes streaming **Lightweight / Full Portable `.zip` backup & restore** (API keys sanitized by default).
- **Context-Aware AI Translation, Ask Book & Chapter Guide (`Alt+S`)** — Select any word or passage in EPUB or PDF to pop up a clean, draggable card right beside your selection (active model pill neatly tucked beside the excerpt; click outside to dismiss or dock as a pinned split sidebar), save any AI answer silently into a highlight/snapshot note in one click, or press `Alt+S` for an instant `0-token`-cached chapter guide. Ships with a ready-to-use **DeepSeek** preset, live balance checking, and support for any OpenAI-compatible API or local **Ollama** model.
- **Private, Self-Contained Library & Folders** — Imported books are copied verbatim into your local app data folder without modifying original files. Organize your collection with color-coded **folders (shelves)**, drag books or drop entire directories straight into a folder, edit book titles/authors/reading status, and customize book covers. No cloud sync, no telemetry, no account required.
- **Bookmarks, Highlights & Markdown Export** — Bookmark pages/chapters (`Ctrl+D`) and highlight text in 4 soft colors with notes across both EPUB and PDF. Browse, filter, jump back to any passage, or copy/export all book notes to clean **Markdown** (`.md`) from the Notes tab.
- **Windows Right-Click & Default Reader Integration** — Right-click any `.pdf` or `.epub` in File Explorer to open it directly in EPUB Reader (or set EPUB Reader as your default PDF reader). Supports single-instance handoff when the app is already running, plus a one-click per-user context menu toggle in the bookshelf toolbar (no admin rights required).
- **Calm, Native Desktop Experience** — Frameless Windows UI with `F11` true fullscreen, `⋯ More` overflow menu, optional running header/footer, opt-in publisher-safe prose typography controls (font, optical weight, alignment), 9 curated themes (`Default`, `Sepia`, `Solarized Light`, `Soft Gray`, `Forest Mist`, `Dark`, `Nord`, `Solarized Dark`, `OLED Ink`), per-book view memory, multi-monitor-safe window restoration, and a lightweight Rust + Tauri v2 backend.

---

## Download & Install

Grab the latest Windows x64 build from [**GitHub Releases**](https://github.com/galaxionics/epub-reader/releases/latest):

| Package | Description |
| :--- | :--- |
| **`EPUB.Reader_*_x64-setup.exe`** | Standard NSIS installer (**Recommended**) |
| **`EPUB.Reader_*_x64_en-US.msi`** | Standard Windows MSI installer |
| **`epub-reader-*-windows-x64-portable.exe`** | Single-file portable executable — no installation needed |
| **`SHA256SUMS.txt`** | SHA-256 checksums for verifying downloads |

> **Requirements:** Windows 10/11 (64-bit) with Microsoft Edge WebView2 Runtime (pre-installed on modern Windows).

### Open PDF / EPUB from File Explorer

- **Installer builds (NSIS / MSI)** automatically register `.pdf` and `.epub` file associations so **EPUB Reader** appears in Windows **"Open with"** and can be set as your default PDF reader in Windows Settings.
- **Right-click context menu (Installer & Portable)**: Click the **`📄+` (Windows Right-Click Menu)** icon in the top-right bookshelf toolbar to enable or remove **"Open with EPUB Reader"** on `.pdf` and `.epub` files (stored under `HKCU`, no admin privileges needed).
- Opening a file while EPUB Reader is already running automatically focuses the existing window and opens the book directly while preserving any existing reading progress.

---

## AI Translation Setup

1. Click the **`✨` (AI Settings)** button in the top-right corner of the bookshelf or reader toolbar.
2. Choose **DeepSeek** (pre-configured for fast, low-cost contextual translation) and paste your API key — or switch to any **OpenAI-compatible** endpoint or local **Ollama** instance.
3. Click **`Test & Check Balance`** to verify connectivity (0 tokens used on DeepSeek).
4. Select any word or sentence while reading and click **`Translate`** (`Alt+T`) or **`Ask AI`** (`Alt+A`).

> Your API key is stored locally in SQLite and sent only to the provider endpoint you configure.

---

## Keyboard Shortcuts

<details>
<summary><strong>Click to expand keyboard shortcuts</strong></summary>

<br />

| Shortcut | Action |
| :--- | :--- |
| `/` or `Ctrl + F` | Bookshelf: focus library search |
| `Ctrl + K` | Global Command Palette (books, chapters, cross-book notes, vocab, themes, actions) |
| `T` | Toggle Table of Contents / Notes / Vocab / PDF Thumbnails drawer |
| `Ctrl + D` | Toggle bookmark at current page or chapter |
| `S` | Toggle Appearance settings panel |
| `W` | Cycle reading width (PDF: `Auto` / `Fit Width` / `Fixed`; EPUB: `Fixed` / `Fit Width`) |
| `Ctrl + F` | In-book full-text search (`Enter` / `Shift+Enter` to cycle matches) |
| `Alt + T` / `Alt + A` | Trigger AI context translation / Ask AI on selection |
| `Alt + S` | Generate AI guide & summary for current EPUB chapter or PDF section/page |
| `Alt + V` | Toggle Side-by-Side Split Reference View |
| `Alt + X` | PDF: drag-capture area snapshot (Copy Image / Save to Note / Ask AI) |
| `R` / `Shift + R` | PDF: rotate current page +90° / -90° |
| `F11` | Toggle native borderless fullscreen |
| `Ctrl + G` | PDF: jump to physical or printed page number |
| `Alt + ←` / `Alt + →` | Navigate back / forward through jump history (also mouse side buttons) |
| `Ctrl + C` / `Ctrl + Shift + C` | PDF: copy selection / smart line-join copy |
| `Ctrl + =` / `-` / `0` | Zoom in / zoom out / reset scale |
| `Ctrl + Wheel` | PDF: smooth zoom anchored to current position |
| `ArrowLeft` / `[` · `ArrowRight` / `]` | Previous / next chapter |
| `Space` / `PageDown` · `Shift + Space` / `PageUp` | Scroll down / up by screen |
| `?` or `Ctrl + /` | Open shortcuts cheatsheet |
| `Esc` | Dismiss active popover / search / selection, or return to bookshelf |

</details>

---

## Build from Source

Requires **Node.js 24+**, **pnpm 11+**, **Rust (stable MSVC)**, and **Visual Studio C++ Build Tools** on Windows.

```powershell
git clone --recurse-submodules https://github.com/galaxionics/epub-reader.git
cd epub-reader
pnpm install
pnpm tauri dev
```

To build production installers (`NSIS` / `MSI`):

```powershell
pnpm tauri build
```

See [CONTRIBUTING.md](./.github/CONTRIBUTING.md) for testing commands and contribution guidelines, and [CHANGELOG.md](./CHANGELOG.md) for release history.

---

## Credits & License

Built with [Tauri v2](https://v2.tauri.app/), [React 19](https://react.dev/), [foliate-js](https://github.com/johnfactotum/foliate-js), [PDF.js](https://github.com/mozilla/pdf.js), [Motion](https://motion.dev/), and [Lucide](https://lucide.dev/).

Licensed under the [MIT License](./LICENSE).
