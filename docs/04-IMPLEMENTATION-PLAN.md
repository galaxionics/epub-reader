# 04 — 分阶段实施计划 (Implementation Plan)

本计划面向下一阶段负责编码实施的会话。请严格按 Phase 顺序推进，**每个 Phase 必须满足 Exit Gate（退出门槛）后才能进入下一 Phase**。

---

## Phase 0：本机环境补齐与项目脚手架搭建

### 前置环境检查（已知现状）
- 已确认本机已安装：`Node.js v24.19.0`、`npm 11.17.0`、`pnpm 11.24.0`、`Git 2.55.0`。
- 已确认本机缺失：`rustc`、`cargo`（未在 PATH 中），且需确认 Windows 上 **Visual Studio C++ Build Tools（MSVC + Windows SDK）** 与 **WebView2 Runtime** 是否就绪。

### 任务清单
1. 验证 / 引导安装 Rust 工具链（`rustup`）与 VS C++ Build Tools，直到 `rustc --version`、`cargo --version` 正常输出。
2. 在当前仓库根目录 `c:\Users\Volta\Desktop\epub-reader` 初始化 Git 仓库（保留已有 `AGENTS.md`、`README.md` 与 `docs/`）。
3. 初始化 Tauri v2 + React 19 + TypeScript + Vite 工程结构（注意**不要覆盖**现有 `README.md`、`AGENTS.md` 与 `docs/`）。
4. 安装核心依赖：
   - 前端：`zustand`、`lucide-react`（轻量图标，可选）
   - Tauri 插件：`@tauri-apps/api`、`@tauri-apps/plugin-dialog` 及对应的 Rust crate `tauri-plugin-dialog`
   - Rust crates：`rusqlite`（`features = ["bundled"]`）、`walkdir`、`zip`、`quick-xml`、`uuid`（`features = ["v4"]`）、`serde`、`serde_json`、`thiserror`
5. 引入 `foliate-js` Git Submodule：
   ```bash
   git submodule add https://github.com/johnfactotum/foliate-js.git src/vendor/foliate-js
   ```
   并在代码/记录中锁定测试验证过的 commit hash。
6. 配置 `vite.config.ts`、`tsconfig.json`、`src-tauri/tauri.conf.json`（CSP 白名单放行 `blob:` 与 `asset:`，开启 `assetProtocol`）及 `src-tauri/capabilities/default.json`。

### Exit Gate（退出门槛）
- `pnpm tauri dev` 在 Windows 下成功编译并打开应用窗口，控制台无 CSP 报错或模块解析错误。

---

## Phase 1：Rust 后端（持久化、扫盘器与无损字节读取）

### 任务清单
1. 实现 `src-tauri/src/error.rs`：定义结构化 `AppError { code, message }`。
2. 实现 `src-tauri/src/db.rs`：
   - 初始化 `{app_data_dir}/library.db`，建表 `watched_folders`、`books`、`settings` 并插入默认 `'global'` 配置行。
   - 编写全部 CRUD 与校验逻辑（`font_scale` 钳制 `75..=200`、`max_width_px` 钳制 `560..=1000`）。
3. 实现 `src-tauri/src/epub_meta.rs`：
   - 基于 `zip` + `quick-xml` 仅读取 `META-INF/container.xml` -> `.opf` 文件。
   - 兼容 EPUB 2（`<meta name="cover" content="..."/>`）与 EPUB 3（`properties="cover-image"`）封面提取逻辑，并兼容带空格/相对路径/URL 编码的路径解析。
   - 将封面图缓存到 `{app_cache_dir}/covers/<book_id>.<ext>`。
4. 实现 `src-tauri/src/scanner.rs`：
   - 递归扫描 `watched_folders` 中的 `.epub` 文件，规范化 Windows 路径去重。
   - 根据 `file_size` 与 `file_mtime` 增量更新；磁盘文件不存在时将状态更新为 `'missing'` 并保留 `last_cfi` 与 `progress`。
5. 实现 `src-tauri/src/commands.rs` 并注册全部 13 个 IPC 命令（详见 `docs/02-ARCHITECTURE.md` 第 5.2 节），其中 `read_epub_bytes` 返回二进制 `tauri::ipc::Response`。
6. 编写 Rust 单元测试（OPF 2/3 解析、封面提取、路径规范化、missing 保留进度、`settings` 校验与重置）。

### Exit Gate（退出门槛）
- `cargo test` 全部通过；通过前端开发控制台或临时调用验证 `add_watched_folder`、`scan_library`、`read_epub_bytes` 与 `get_settings` 均按契约正常工作。

---

## Phase 2：阅读引擎内核 (`foliate-js` 适配层)

### 任务清单
1. 实现 `src/engine/ReaderEngine.ts`：
   - 封装 `<foliate-view>` Web Component 与生命周期（挂载、打开 `File`、销毁清理 ObjectURL）。
   - 强制设置连续滚动模式 `flow="scrolled"`。
   - 解析并向 Store 暴露标准化嵌套目录树（`TocItem[]`）与当前章节信息。
   - 暴露 `openBook(bytes, filename, initialCfi?)`、`goTo(target)`、`nextSection()`、`prevSection()`、`applySettings(settings)`、`destroy()`。
2. 实现 `src/engine/eventBridge.ts`：
   - 在 `load` 钩子中把章节 `<iframe>` 内部的 `keydown` 与 `mousemove` 透传给宿主窗口。
3. 对接 CFI 断点续读：
   - 监听 `relocate` 事件，防抖 `500ms` 调用 `save_reading_progress`，在切换书籍/返回书架/窗口关闭前执行 flush。

### Exit Gate（退出门槛）
- 能从磁盘读取真实 `.epub` 文件，在连续滚动视图中流畅阅读、切换章节、点击 TOC 准确跳转，重启应用后能精确恢复至上次读到的段落。

---

## Phase 3：高保真渲染、技术书防护与温和自定义

### 任务清单
1. 实现 `src/engine/styleInjector.ts`：
   - 注入非破坏性基础样式（`docs/03-RENDERING-SPEC.md` 第 1.2 节）。
   - 实现等比字号缩放算法（第 2.2 节）：采集基线后等比放大/缩小 `html` 与写死绝对字号的节点，切回 `100%` 时彻底清除运行时注入。
2. 实现 `src/engine/techBookGuards.ts`：
   - 保证 `<pre>` 保留原始缩进且局部横向滚动。
   - 在章节 `load` 与视口大小变化时检测超宽 `<table>`，运行时包裹 `.reader-table-scroll` 容器。
3. 实现 `src/engine/darkModeAdapter.ts`：
   - 实现第 4.2/4.3 节“温和保真”主题引擎：4 套预设 + 自定义背景色；深色模式亮块柔化与 WCAG 对比度提亮；`WeakMap` 缓存原始行内样式，支持无损复原。
4. 编写前端纯逻辑单元测试（对比度计算/提亮函数、等比缩放比例计算）。
5. 联调 `useSettingsStore` 与后端 SQLite 持久化及一键“恢复原书默认”。

### Exit Gate（退出门槛）
- 测试样书中嵌入式字体（含混淆字体）正确渲染；长代码 `<pre>` 与宽表格不破坏页面结构；深色模式下代码着色保留可辨识且插图不反色；点击重置后 100% 恢复原书视觉。

---

## Phase 4：极简书架与沉浸式阅读 UI

### 任务清单
1. 实现全局样式变量 `src/styles/tokens.css`（UI 壳层自身遵循当前主题氛围，与书内 `iframe` 完全隔离）。
2. 实现 `BookshelfPage`：
   - 书架网格（封面 / 默认排版封面、书名、作者、阅读进度百分比、Missing 断链标识与“重新定位 / 移除”操作）。
   - 顶部简洁操作栏：添加单本、管理监听目录弹窗（`FolderManagerModal`）、刷新扫描按钮。
   - 监听窗口原生拖拽事件（`onDragDropEvent`）拖入 `.epub` 直接入库。
3. 实现 `ReaderPage`（沉浸式阅读界面）：
   - 默认全屏沉浸，无常驻杂乱控件。
   - **自动隐显 `TopBar`**：鼠标移入顶部 `48px` 热区或浮层打开时浮现（返回书架、TOC 按钮、书名/章节标题、外观设置按钮）；移出后延时隐去。
   - **浮层 `TocDrawer`**：左侧覆盖滑出，高亮当前章节，不挤压正文宽。
   - **浮层 `AppearancePopover`**：4 套主题圆点 + 自定义颜色选择器、字号缩放滑块/步进按钮（`75%–200%`）、最大阅读宽度滑块（`560–1000px`）、一键“恢复原书默认”。
   - **章节边缘轻量切换 `ChapterFooterNav`**：章末展示优雅的上一章 / 下一章按钮。
   - 绑定 `docs/01-PRD.md` 第 4 节全部键盘快捷键。

### Exit Gate（退出门槛）
- 书架导入、断链恢复、沉浸式阅读、目录跳转、外观调节、断点续读全流程端到端丝滑可用。

---

## Phase 5：全面测试、构建与验收

### 任务清单
1. 运行自动化检查：`cargo test`、`pnpm tsc --noEmit`、`pnpm build`。
2. 执行 `docs/05-TESTING-AND-ACCEPTANCE.md` 中的全部 5 类样本测试与人工验收项。
3. 执行 `pnpm tauri build` 验证 Windows 正式安装/可执行产物构建与离线启动运行。

### Exit Gate（退出门槛）
- 全部自动化校验通过，验收清单无 P0/P1 遗留缺陷。
