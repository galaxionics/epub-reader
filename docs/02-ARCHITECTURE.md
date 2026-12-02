# 02 — 系统架构设计 (Architecture & Contracts)

## 1. 技术栈与关键架构决策 (ADR)

### ADR-01：桌面运行壳 — Tauri v2 (Rust + Windows Edge WebView2)
- **决策**：采用 Tauri v2 构建 Windows 桌面应用。
- **理由**：
  1. 原生具备本地文件系统扫描、文件监听与二进制流读取能力，无需为本地阅读额外运行外部服务端。
  2. Windows 下复用系统 Edge WebView2（Chromium 内核），完整支持现代 CSS3、`@font-face`、Web Crypto、SVG 与精确字形渲染，包体极小、内存占用远低于 Electron。

### ADR-02：EPUB 渲染核心 — `foliate-js` (Git Submodule)
- **决策**：将 [`johnfactotum/foliate-js`](https://github.com/johnfactotum/foliate-js) 以 **Git Submodule** 形式引入 `src/vendor/foliate-js`，通过项目自身的 `src/engine/ReaderEngine.ts` 进行薄封装。
- **理由**：
  1. `foliate-js` 作者明确推荐以 Git Submodule 引入原生 ES 模块，而非依赖非官方且更新滞后的 npm 封装包。
  2. 原生支持 EPUB 2（NCX）/ EPUB 3（Nav）、IDPF/Adobe 字体混淆还原、URL 编码容错、标准 EPUB CFI 计算与 `relocate` 定位事件。
  3. 其 `paginator.js` 原生支持 `flow="scrolled"`（章节连续滚动）与 `flow="paginated"`（多栏分页），完美契合 v1 连续滚动需求与 v2 分页扩展。

### ADR-03：EPUB 文件加载策略 — Tauri 二进制 IPC (`tauri::ipc::Response`) -> `File` -> 同源 `blob:` iframe
- **决策**：打开一本书时，前端调用 Rust IPC 命令 `read_epub_bytes(bookId)`，Rust 通过 `tauri::ipc::Response` 直接返回原始字节流；前端将其包装为 `File` 对象传入 `foliate-js`，由 `foliate-js` 在同源 `blob:` URL 上下文中渲染章节 `<iframe>`。
- **理由**：
  1. **规避跨域 DOM 阻塞**：若直接用自定义 URI 协议（如 `http://epub.localhost/...`）作为 `iframe.src`，部分 WebView2 场景下主页面与自定义协议 `iframe` 之间受 Origin 限制，导致无法稳定操作 `iframe.contentDocument` 来执行温和保真深色适配、表格滚动包装与事件透传。而 `foliate-js` 原生解压 Zip 并在同源 `blob:` 下构造资源 URL，主页面对 `iframe.contentDocument` 拥有完全同步访问权。
  2. **规避 Base64/JSON 序列化开销**：Tauri v2 支持原生 `tauri::ipc::Response::new(Vec<u8>)` 零 JSON 编码二进制传输，常规技术/小说 EPUB（1MB–50MB）读取在百毫秒内完成。
  3. *后续优化预留*：若未来遇到超大体积（如 `>150MB` 多媒体画册）EPUB，可在 `ReaderEngine` 内部平滑扩展基于 `register_asynchronous_uri_scheme_protocol` 的流式分片读取器。

### ADR-04：扫盘与持久化 — Rust 侧元数据解析 + SQLite (`rusqlite` bundled)
- **决策**：使用 `walkdir` + `zip` + `quick-xml` 在 Rust 侧递归扫描目录并提取 OPF 元数据与封面缓存；使用 `rusqlite`（开启 `bundled` 特性）操作本地 `library.db`。
- **理由**：避免扫盘时把整本 EPUB 传入 JS 线程，保证一次扫描数百本本地书籍时 UI 流畅无卡顿，且 `bundled` 特性确保 Windows 环境零外部 SQLite DLL 依赖。

---

## 2. 核心数据流图

### 2.1 书库扫描与零复制入库流程

```mermaid
flowchart LR
    U["用户添加书库文件夹 / 单本 .epub"] --> R1["Rust: scanner.rs"]
    R1 -->|"walkdir 递归查找 .epub"| R2["路径规范化 & 检查 books 表"]
    R2 -->|"新文件或 mtime 变化"| R3["Rust: epub_meta.rs (zip + quick-xml)"]
    R3 -->|"仅读取 container.xml / OPF / 封面图"| C["写入 app_cache_dir/covers/"]
    R3 -->|"写入 title / author / cover_path / status='ok'"| DB[("SQLite: library.db")]
    R2 -->|"原路径不存在"| M["标记 status='missing' (保留 CFI 进度)"]
    M --> DB
    DB --> UI["前端书架列表渲染"]
```

### 2.2 打开书籍、高保真渲染与断点续读流程

```mermaid
sequenceDiagram
    participant UI as Bookshelf / Reader UI
    participant Engine as ReaderEngine (TS)
    participant Foliate as foliate-js (<foliate-view>)
    participant Rust as Tauri Backend (Rust)
    participant DB as SQLite (library.db)

    UI->>Engine: openBook(bookId)
    Engine->>Rust: invoke('read_epub_bytes', { bookId })
    Rust->>DB: 查询 file_path 并校验文件存在
    Rust-->>Engine: tauri::ipc::Response (ArrayBuffer)
    Engine->>Foliate: view.open(new File([buf], filename))
    Foliate-->>Engine: 触发 'load' (每章同源 iframe doc)
    Engine->>Engine: styleInjector + techBookGuards + darkModeAdapter + 事件透传
    Engine->>Foliate: 若存在 last_cfi，调用 view.goTo(last_cfi)
    loop 用户阅读滚动
        Foliate-->>Engine: 触发 'relocate' { cfi, fraction, tocItem }
        Engine->>Rust: 防抖 500ms 调用 save_reading_progress(bookId, cfi, fraction)
        Rust->>DB: 更新 books.last_cfi / progress / last_opened_at
    end
```

---

## 3. 建议仓库目录结构

```text
epub-reader/
├── AGENTS.md
├── README.md
├── docs/
│   ├── 01-PRD.md
│   ├── 02-ARCHITECTURE.md
│   ├── 03-RENDERING-SPEC.md
│   ├── 04-IMPLEMENTATION-PLAN.md
│   └── 05-TESTING-AND-ACCEPTANCE.md
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vite.config.ts
├── index.html
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── styles/
│   │   ├── tokens.css              # UI 壳层设计变量（与书内样式完全隔离）
│   │   └── global.css
│   ├── types/
│   │   ├── library.ts              # Book, WatchedFolder, ScanResult DTO
│   │   ├── reader.ts               # TocItem, ReadingLocation, ReaderSettings DTO
│   │   └── ipc.ts                  # Tauri 命令封装与错误类型
│   ├── stores/
│   │   ├── useLibraryStore.ts      # 书架列表、监听目录、扫描状态
│   │   ├── useSettingsStore.ts     # 全局外观配置（对接 SQLite settings）
│   │   └── useReaderStore.ts       # 当前书籍、TOC、当前章节、浮层显隐状态
│   ├── engine/
│   │   ├── ReaderEngine.ts         # <foliate-view> 适配器（对外唯一引擎接口）
│   │   ├── styleInjector.ts        # 非破坏性 CSS 注入与等比字号缩放
│   │   ├── techBookGuards.ts       # 宽表格运行时滚动包装、媒体边界与 <pre> 保护
│   │   ├── darkModeAdapter.ts      # 温和保真深色适配算法与原始样式恢复缓存
│   │   └── eventBridge.ts          # iframe -> host 键盘快捷键与顶部悬停鼠标事件透传
│   ├── pages/
│   │   ├── BookshelfPage.tsx       # 极简书架视图、拖拽导入与目录管理入口
│   │   └── ReaderPage.tsx          # 沉浸式阅读视图宿主容器
│   ├── components/
│   │   ├── bookshelf/
│   │   │   ├── BookCard.tsx        # 封面、书名、作者、进度条、断链提示
│   │   │   ├── DefaultCover.tsx    # 无封面书籍默认排版封面
│   │   │   └── FolderManagerModal.tsx
│   │   └── reader/
│   │       ├── TopBar.tsx          # 自动隐显顶部浮层工具栏
│   │       ├── TocDrawer.tsx       # 左侧浮层多级目录抽屉
│   │       ├── AppearancePopover.tsx # 主题预设、自定义底色、字号缩放、最大宽度、重置
│   │       └── ChapterFooterNav.tsx  # 章节末尾/顶部上一章与下一章轻量切换
│   └── vendor/
│       └── foliate-js/             # Git Submodule: johnfactotum/foliate-js
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/
    │   └── default.json            # dialog 权限与核心窗口权限
    └── src/
        ├── main.rs
        ├── lib.rs                  # Tauri Builder、状态注入与命令注册
        ├── error.rs                # 统一 AppError { code, message } 序列化
        ├── db.rs                   # SQLite 初始化、建表与 CRUD
        ├── epub_meta.rs            # zip + quick-xml 提取 OPF 元数据与封面缓存
        ├── scanner.rs              # 递归扫盘、路径规范化与 missing 检测
        └── commands.rs             # Tauri #[tauri::command] 对外接口
```

---

## 4. 本地数据持久化设计（SQLite + 封面缓存）

- **数据库路径**：`{app_data_dir}/library.db`（Windows 下通常位于 `%APPDATA%\<bundle_id>\library.db`）
- **封面缓存目录**：`{app_cache_dir}/covers/<book_id>.<ext>`（仅缓存提取出的封面图，不缓存整本 EPUB）

### SQLite 表结构 DDL

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS watched_folders (
    id              TEXT PRIMARY KEY,          -- UUID v4
    path            TEXT NOT NULL UNIQUE,      -- 规范化原始目录路径
    added_at        INTEGER NOT NULL,          -- Unix 毫秒时间戳
    last_scanned_at INTEGER                    -- 上次扫描时间戳
);

CREATE TABLE IF NOT EXISTS books (
    id              TEXT PRIMARY KEY,          -- UUID v4
    file_path       TEXT NOT NULL UNIQUE,      -- 规范化原始 .epub 文件路径
    file_size       INTEGER NOT NULL DEFAULT 0,
    file_mtime      INTEGER NOT NULL DEFAULT 0,
    title           TEXT NOT NULL,
    author          TEXT NOT NULL DEFAULT '',
    cover_path      TEXT,                      -- 本地封面缓存文件绝对路径，可为 NULL
    status          TEXT NOT NULL DEFAULT 'ok', -- 'ok' | 'missing'
    last_cfi        TEXT,                      -- EPUB CFI 断点锚点
    progress        REAL NOT NULL DEFAULT 0.0, -- 0.0 ~ 1.0
    added_at        INTEGER NOT NULL,
    last_opened_at  INTEGER                    -- 最近打开时间戳，用于书架排序
);

CREATE INDEX IF NOT EXISTS idx_books_last_opened
    ON books (last_opened_at DESC, added_at DESC);

-- v1 仅读写 scope = 'global'；v2 支持单书独立配置时可直接写入 'book:<book_id>'
CREATE TABLE IF NOT EXISTS settings (
    scope           TEXT PRIMARY KEY,          -- 'global' | 'book:<id>'
    theme           TEXT NOT NULL DEFAULT 'default', -- 'default' | 'sepia' | 'soft-gray' | 'dark' | 'custom'
    custom_bg_color TEXT NOT NULL DEFAULT '#FAF8F5',
    font_scale      INTEGER NOT NULL DEFAULT 100,    -- 75 ~ 200 (百分比整数)
    max_width_px    INTEGER NOT NULL DEFAULT 760,    -- 560 ~ 1000
    updated_at      INTEGER NOT NULL
);

INSERT OR IGNORE INTO settings (scope, theme, custom_bg_color, font_scale, max_width_px, updated_at)
VALUES ('global', 'default', '#FAF8F5', 100, 760, strftime('%s', 'now') * 1000);
```

---

## 5. Tauri IPC 接口契约

所有命令在出错时返回统一错误对象：`{ code: string; message: string }`（例如 `FILE_NOT_FOUND`、`INVALID_EPUB`、`DB_ERROR`、`IO_ERROR`）。

### 5.1 TypeScript DTO 定义

```ts
export type BookStatus = 'ok' | 'missing';

export interface BookRecord {
  id: string;
  filePath: string;
  title: string;
  author: string;
  coverPath: string | null; // 前端通过 convertFileSrc(coverPath) 显示
  status: BookStatus;
  lastCfi: string | null;
  progress: number; // 0.0 ~ 1.0
  addedAt: number;
  lastOpenedAt: number | null;
}

export interface WatchedFolder {
  id: string;
  path: string;
  addedAt: number;
  lastScannedAt: number | null;
}

export interface ScanSummary {
  added: number;
  updated: number;
  markedMissing: number;
  total: number;
}

export type ThemePreset = 'default' | 'sepia' | 'soft-gray' | 'dark' | 'custom';

export interface ReaderSettings {
  scope: string; // v1 固定为 'global'
  theme: ThemePreset;
  customBgColor: string; // '#RRGGBB'
  fontScale: number; // 75..200
  maxWidthPx: number; // 560..1000
  updatedAt: number;
}
```

### 5.2 Rust `#[tauri::command]` 命令列表

| 分组 | 命令名 | 参数 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| **书库** | `list_books` | 无 | `BookRecord[]` | 按 `last_opened_at DESC, added_at DESC` 返回全部书籍 |
| **书库** | `add_watched_folder` | `{ path: string }` | `WatchedFolder` | 新增监听目录（校验存在性并立即触发该目录扫描） |
| **书库** | `remove_watched_folder` | `{ id: string }` | `void` | 移除监听目录（保留已导入书籍记录与进度） |
| **书库** | `list_watched_folders` | 无 | `WatchedFolder[]` | 获取所有监听目录 |
| **书库** | `scan_library` | 无 | `ScanSummary` | 扫描所有监听目录 + 校验所有已入库路径是否存在（更新 `ok`/`missing`） |
| **书库** | `add_book_files` | `{ paths: string[] }` | `BookRecord[]` | 批量导入单本 `.epub` 文件（文件选择框或拖拽） |
| **书库** | `remove_book` | `{ bookId: string }` | `void` | 删除 `books` 记录及缓存封面，**绝不删原文件** |
| **书库** | `relocate_book` | `{ bookId: string, newPath: string }` | `BookRecord` | 为 `missing` 书籍重新绑定磁盘新路径，保留 `last_cfi` 与 `progress` |
| **阅读** | `read_epub_bytes` | `{ bookId: string }` | `tauri::ipc::Response` (binary) | 校验文件存在后流式读取 `.epub` 原始字节返回前端；同时更新 `last_opened_at` |
| **阅读** | `save_reading_progress` | `{ bookId: string, cfi: string, progress: number }` | `void` | 持久化阅读锚点与百分比进度，更新 `last_opened_at` |
| **设置** | `get_settings` | `{ scope?: string }` | `ReaderSettings` | 默认读取 `'global'` |
| **设置** | `update_settings` | `{ patch: Partial<ReaderSettings> }` | `ReaderSettings` | 校验数值边界后写入 SQLite 并返回最新配置 |
| **设置** | `reset_settings` | `{ scope?: string }` | `ReaderSettings` | 重置为出厂原书默认（`default`, `100`, `760`） |

---

## 6. Tauri v2 安全与 CSP 配置要求

### `src-tauri/tauri.conf.json` 关键片段

1. **启用 `assetProtocol`（用于加载本地缓存封面图 `convertFileSrc`）**：
   - 允许读取 `$APPCACHE/covers/**`（或 `$APPDATA` 对应缓存范围）。
2. **CSP 白名单放行 `blob:` 与 `asset:`**：
   - 由于 `foliate-js` 在同源 `blob:` URL 中构建章节 `<iframe>` 及内部字体/CSS/图片对象 URL，CSP 必须包含 `blob:`：

```json
{
  "app": {
    "security": {
      "assetProtocol": {
        "enable": true,
        "scope": ["$APPCACHE/covers/**"]
      },
      "csp": "default-src 'self' blob:; frame-src 'self' blob:; img-src 'self' blob: data: asset: http://asset.localhost; style-src 'self' 'unsafe-inline' blob:; font-src 'self' blob: data:; script-src 'self' blob:; connect-src 'self' blob: ipc: http://ipc.localhost;"
    }
  }
}
```

> **实施注意**：若 Windows WebView2 对自定义封面显示还涉及 `https://asset.localhost`（开启 `use_https_scheme` 时），按实际生效的 `convertFileSrc` 协议放行对应 `asset.localhost` 源即可；**章节 `<iframe>` 始终走同源 `blob:`**。

### `src-tauri/capabilities/default.json` 权限
必须声明：
- `core:default`
- `dialog:allow-open`（用于选择 `.epub` 文件与选择书库文件夹）
- 窗口拖拽监听所需事件权限（Tauri v2 默认窗口 `onDragDropEvent` 可直接接收系统拖入的真实磁盘文件路径数组 `paths`，无需前端通过 FileReader 读入内存）。
