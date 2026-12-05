# Changelog

All notable changes to this project are documented in this file.

## [v2.4.0] - 2026-12-05

### Performance
- **Rust 后端 I/O 句柄缓存与 HTTP/2 连接池复用**：
  - 新增 `src-tauri/src/file_cache.rs`（`BookFileHandleCache`，8 槽位 LRU + Windows `seek_read` / Unix `read_at` 无锁位置读）：大 PDF 分片读取在缓存命中时实现 **0 次 DB 锁、0 次 SQL 查询、0 次重复 `File::open`**；并在 `get_book_file_size` 预热句柄，在移除/重定位书籍前精准释放句柄防占用。
  - 在 `AppState` 中复用全局 `reqwest::Client`（HTTP/2 + Keep-Alive + TLS session 复用），显著降低连续划词翻译与多轮追问的 TTFT 首字延迟。
- **SQLite 引擎调优与扫盘并发无锁化**：
  - `src-tauri/src/db.rs` 补齐 `synchronous=NORMAL`、`busy_timeout=5000`、`cache_size=-16000`（16 MiB）、`temp_store=MEMORY`、`mmap_size=64MiB` 及 `idx_books_source_path` 索引。
  - `src-tauri/src/scanner.rs` 新增锁解耦有界并发管线（`<= 4` 工作线程）：将 `WalkDir`、ZIP/PDF 元数据提取、受管目录拷贝与旧书迁移全部移出 `Mutex<Database>` 锁外并行执行，导书与扫盘期间 UI 读写零阻塞。
- **PDF 60fps 优先级渲染调度与合成层治理**：
  - 新增 `src/engine/pdfRenderScheduler.ts`（并发上限 `≤ 2`、按距当前页距离动态排序、离屏自动剪枝、快速拖滚 75ms 防抖）；将 Canvas 绘制与 TextLayer / LinkLayer 解耦为两阶段渲染；维护 `renderedPages` 集合将内存回收降至 `O(RenderedPages)`。
  - `src/engine/pdfReader.css` 为 `.pdf-page-slot` 启用 `contain: layout style paint`，并将微光骨架动画严格收敛至仅在屏未渲染页（`[data-visible='true']`），消除数百个离屏页的无效合成器动画开销。
- **EPUB 深色模式零 Layout Thrashing 与 React 19 滚动隔离**：
  - `src/engine/darkModeAdapter.ts` 重构为严格 Read-Batch → Write-Batch 批处理并增加颜色解析与对比度修复缓存，彻底消除长章节切章的数千次强制同步样式重算。
  - `src/stores/useReaderStore.ts` 为 `setLocation` 增加 UI 语义去重；`ReaderPage` 顶部 2px 进度发丝改由 GPU ref 直接更新（滚动 0 次 React 重渲染），`TopBar` 与 `PdfSearchBar` 包裹 `React.memo`。
- **AI 流式 rAF 帧合批与书架流畅响应**：
  - `src/stores/useAiStore.ts` 对高频 SSE `delta` 启用 `requestAnimationFrame` 帧合批；`AiTranslatePopover` 拆分 `React.memo` 轮次组件冻结历史 Markdown 渲染并支持用户上滚查看时不强拉回底部。
  - `BookshelfPage` 引入 React 19 `useDeferredValue` 实时搜索分流与 `IntersectionObserver` 吸顶哨兵替代高频 `onScroll`。

### Verification
- 前端单元测试（`pnpm test`）：76 passed（8 test files，含 `v2.4-perf.test.ts` 调度器并发与优先级、语义去重与零 Layout Thrashing 验证）
- Rust 后端单元测试（`cargo test`）：26 passed（含无锁并发 `seek_read` 句柄缓存、LRU 释放与多线程并发导书测试），0 警告
- TypeScript 类型检查（`pnpm exec tsc --noEmit`）、Vite 生产构建（`pnpm build`）与 Windows `v2.4.0` 正式包构建（`pnpm tauri build`）全部零错误零警告通过

---

## [v2.3.1] - 2026-12-04

### Changed
- **独立受管书库拷贝存储（删原文件不影响阅读）**：
  - 导入单本 `.epub` / `.pdf`、拖放文件、扫描监听目录或重定位文件时，Rust 后端自动通过临时文件 + 原子重命名将原书**逐字节原样复制**至应用持久数据目录 `$APPDATA/library/<book_id>.<ext>`，绝不改写原文件内容；导入完成后用户可放心删除桌面、下载目录等原路径下的文件，阅读、检索与刷新书库均不受影响。
  - SQLite `books` 表新增向后兼容字段 `source_path` 用于来源路径去重（重复导入或刷新监听目录不会生成重复副本）。
  - **旧书无感自动迁移**：应用启动时在后台自动将此前已导入且原路径仍存在的旧书迁移拷贝至受管书库目录（完整保留阅读进度、CFI 与封面）。
  - **安全移除清理**：从书库移除书籍时，自动清理 `$APPDATA/library/` 内的受管副本与封面缓存（严格路径归属校验），绝不误删书库目录外的用户原始文件。

### Verification
- Rust 后端单元测试（`cargo test`）：24 passed（新增受管拷贝防删原文件、旧书自动迁移保进度、移除安全清理测试）
- 前端单元测试（`pnpm test`）：72 passed，TypeScript 检查与 Windows 正式版编译打包（`pnpm tauri build`）全部零错误通过

---

## [v2.3.0] - 2026-12-04

### Added
- **AI 语境翻译与「AI 问书」（DeepSeek Flash 官方协议深度适配）**：
  - **Rust 后端流式代理与本地缓存（`src-tauri/src/ai.rs`、`db.rs`）**：基于 `reqwest` (`rustls-tls`) + SSE 流式推送事件 `ai-stream-event`，零 CORS/CSP 障碍，支持随时取消正在生成的请求；默认内置 DeepSeek 开放平台预设（`https://api.deepseek.com`、`deepseek-flash`），遵循官方文档默认传入 `"thinking": {"type": "disabled"}` 避免额外思维链 Token 消耗，同时开启 `stream_options.include_usage` 实时捕获 `prompt_cache_hit_tokens` 并按峰谷定价估算单次与累计费用。
  - **0 Token 本地译文缓存与实时余额查询**：SQLite 新增 `ai_config`、`ai_cache`、`ai_usage_stats` 表；同书同语境选区重复查询直接命中本地缓存（0 Token 瞬出）；设置页内置 `Test & Check Balance` 调用 DeepSeek `/user/balance` 零消耗直查实时余额，并兼容自定义 OpenAI-Compatible 与本地 Ollama 接口。
  - **EPUB & PDF 统一划词上下文提取（`src/engine/aiPrompts.ts`、`eventBridge.ts`、`PdfReaderEngine.ts`）**：划词自动抓取当前段落/页内前后约 300 字符上下文、书名与章节名；固定 System Prompt 前缀以最大化命中 DeepSeek 硬盘前缀缓存（¥0.02–0.04/1M），按「单词/术语」「短语」「长难句」自适应分流控长。
  - **静谧光学 AI 浮卡与侧栏伴读（`AiTranslatePopover`、`AiSettingsModal`）**：EPUB 与 PDF 共享悬浮划词工具条（`Copy` · `Join Lines` · `Translate` (`Alt+T`) · `Ask AI` (`Alt+A`)）；支持 `Translate | Ask AI` 一键切换、流式输出、本地缓存/单次费用微标、一键固定为右侧伴读抽屉、多轮上下文追问、快捷追问胶囊与可选“划词自动翻译”开关。

### Verification
- 前端单元测试（`pnpm test`）：72 passed（7 test files，含 `v2.3-ai.test.ts` 词句分类、上下文窗口、缓存键、Prompt 前缀稳定与流式状态机测试）
- Rust 后端单元测试（`cargo test`）：23 passed（含 DeepSeek `thinking: disabled` 负载、SSE 增量与缓存命中计费解析、错误码映射测试）
- TypeScript 类型检查（`pnpm exec tsc --noEmit`）、Vite 生产构建（`pnpm build`）与 Windows 正式版主程序/安装包构建（`pnpm tauri build`）全部零错误通过

---

## [v2.2.0] - 2026-12-04

### Added
- **大体积 PDF 流式分片读取与显存预算治理（性能跃升）**：
  - Rust 后端新增零复制随机寻址接口 `get_book_file_size` 与 `read_book_range`（单次上限 8 MiB、安全 EOF 截断、不改写原文件）。
  - 新增 `src/engine/pdfRangeTransport.ts` 接入 `pdfjs-dist` 原生 `PDFDataRangeTransport`：超过 `4 MiB` 的 PDF 自动启用按需分片加载（`256 KiB` 块 + `64 KiB` 首块），彻底消除整本 3× 内存峰值与大书首屏等待。
  - 新增 `computeSafeCanvasDpr` 将单页离屏/主 Canvas 像素量限制在 `12M` 像素预算内，防止 4K 屏 + `200%` 缩放时显存暴涨卡顿。
- **PDF 真实首页封面自动缓存**：
  - 新增 Rust `save_book_cover` 与前端 `capturePdfCoverThumbnail`：首次打开无封面的 PDF 后，在后台将第 1 页渲染为轻量化 JPEG 缩略图写入 `$APPCACHE/covers/<book_id>.jpg` 并同步刷新书架状态，让 PDF 在书架上拥有高辨识度真实封面（绝不触碰原文件）。
- **EPUB 与 PDF 核心阅读体验全面齐平**：
  - **EPUB 书内全文搜索（`Ctrl+F`）**：基于 `foliate-js` `view.search()` 与 `Overlayer.highlight` 实现跨章流式搜索、章节高亮与上下文摘录列表，复用统一光学悬浮搜索条。
  - **EPUB 跳转历史栈（`Alt+←/→` / 鼠标侧键 / 回跳胶囊）**：目录跳转、内部交叉引用与搜索定位自动记录 CFI 历史，支持一键回退至原阅读位置。
  - **EPUB 脚注/尾注就地浮层预览（`FootnotePopover`）**：自动识别 `epub:type="noteref"`、`role="doc-noteref"` 及上标数字注记，采用轻量安全 HTML 净化提取在底部光学浮卡就地预览，并支持一键 `Jump to note` 跳转。
  - **技术书 `<pre>` 代码块一键复制**：悬停 EPUB `<pre>` 代码块右上角轻浮极简 `Copy` 按钮，复制时自动剥离按钮文本并保持原缩进与行结构。
- **桌面原生窗口状态记忆与快捷键速查面板**：
  - 新增 `src-tauri/src/window_state.rs` 自动记忆并恢复主窗口尺寸、位置与最大化状态，内置多显示器可见性校验，拔掉外接屏绝不丢窗。
  - 新增 `ShortcutsModal` 光学快捷键速查浮层（按 `?`、`Ctrl+/` 或点击顶栏键盘图标呼出），按当前格式动态展示 EPUB / PDF 快捷键。

### Verification
- 前端单元测试（`pnpm test`）：66 passed（6 test files，含 `v2.2.test.ts` 分片传输、像素预算、脚注净化、代码块复制与 CFI 历史栈测试）
- Rust 后端单元测试（`cargo test`）：20 passed（含分片读取、封面缓存落盘、窗口状态持久化与多屏可见性校验测试）
- TypeScript 类型检查（`pnpm exec tsc --noEmit`）、Vite 生产构建（`pnpm build`）与 Windows 正式版主程序/安装包构建（`pnpm tauri build`）全部零错误通过

---

## [v2.1.0] - 2026-12-03

### Added
- **PDF 书内全文搜索与零侵入页内高亮（`Ctrl+F`）**：
  - 新增 `src/engine/pdfSearch.ts` 惰性分批索引器（支持跨行中文短语匹配、英文忽略大小写与连字归一化）及 `PdfSearchBar` 光学悬浮搜索胶囊（含匹配计数、`Enter`/`Shift+Enter` 逐条居中定位与可折叠上下文摘录列表）。
  - 通过只读 DOM `Range.getClientRects()` 在独立 `.pdf-search-layer` 渲染柔和双色光块高亮，绝不修改 `TextLayer` DOM，保障文本选区与复制 100% 完好。
- **PDF 内部链接层与阅读跳转历史栈（`Alt+←/→` / 鼠标侧键）**：
  - 新增 `src/engine/pdfLinkLayer.ts` 轻量链接热区层：支持 PDF 内部目录、公式/图表/参考文献交叉引用点击精准跳转（含 `XYZ`/`FitH` 纵向落点）及安全外链（仅放行 `http:`/`https:`/`mailto:`，悬停显示底角光学 URL 预览微标），拖拽 > 4px 自动放行划词选区。
  - 新增 `src/engine/navigationHistory.ts` 跳转历史栈，支持 `Alt+←`/`Alt+→`、Windows 鼠标侧键、悬浮顶栏微按钮，以及跨页跳转后的底部 `← Back to Page X` 光学回跳胶囊与目标行柔光定位脉冲。
- **快捷跳页（`Ctrl+G`）与纸感懒加载缩略图侧栏**：
  - 新增 `PdfPageJumpPopover`（按 `Ctrl+G` 或点击顶栏/底部页码直达），自动读取 PDF 印刷页码标签（`getPageLabels()`），同时支持印刷页码与物理页码。
  - 升级 `TocDrawer` 新增 PDF `Contents | Thumbnails` 液态分段双页签与基于 `IntersectionObserver` 的 `PdfThumbnailGrid` 懒渲染缩略图（并发受控 `<= 2`，无目录 PDF 默认展示缩略图）。
- **零错位 PDF 智能裁白边与 `Ctrl+滚轮` 缩放**：
  - 新增 `src/engine/pdfMarginTrim.ts` 离屏奇偶页采样裁边算法与 `.pdf-page-stage` 统一偏移几何，Canvas、文字层、链接层与搜索高亮层共享同一坐标系零漂移。
  - 支持 `Ctrl + 滚轮` 锚定缩放与底部光学百分比缩放 HUD 胶囊。
- **单书 PDF 参数记忆与双态夜间视觉**：
  - 激活 SQLite `settings.scope`（`book:<id>`），每本 PDF 独立持久化缩放、宽屏/固定宽、裁白边（`pdf_trim_margins`）与夜间样式（`pdf_dark_style`），主题全局同步。
  - 深色模式下新增 PDF `Soft Paper`（护眼微暗纸面）与 `Midnight Ink`（暖炭静谧墨夜）双段切换，并升级纸页双层微阴影、微光加载骨架与双缓冲零闪烁重绘。

### Fixed
- 修复打开 PDF 时因按书加载配置触发 `App` 重渲染传递内联 `onExit` 回调，导致 `ReaderPage` 开书 `useEffect` 无限销毁重建并停留在 `Preparing pages...` 的问题（通过 `useCallback` 稳定回调、`ref` 桥接与严格收窄依赖列表根治，并补充回归测试）。

### Verification
- 前端单元测试（`pnpm test`）：59 passed（5 test files，含 `pdf-v2.1.test.ts` 历史栈、印刷页码、裁白边算法、链接安全、跨行中英文搜索与开书稳定性回归测试）
- Rust 后端单元测试（`cargo test`）：17 passed（含 `pdf_trim_margins` / `pdf_dark_style` 旧库迁移与单书 scope 隔离测试）
- TypeScript 类型检查（`pnpm exec tsc --noEmit`）、Vite 生产构建（`pnpm build`）与 Windows 正式版主程序/安装包构建（`pnpm tauri build`）全部零错误通过

---

## [v2.0.0] - 2026-12-03

### Added
- **静谧光学设计系统与物理动效基座（Calm Optical Craft）**：
  - 引入 `motion`（`motion/react` `LazyMotion` + `MotionConfig reducedMotion="user"`）统一驱动全应用可中断弹簧动效与 `AnimatePresence` 进出场，并结合原生 **View Transitions API** 实现书架 ↔ 阅读页的无缝交叉过渡。
  - 升级 `tokens.css`、`global.css` 与 `darkModeAdapter.ts` 为 **OKLCH 感知均匀色彩派生** + 三层材质体系（哑光纸面画布 / 实体表面 / Tinted Soft Glass 悬浮光学材质），自动为 `Default`、`Sepia`、`Soft Gray`、`Dark` 及自定义底色生成匹配色温的半透明底、顶部镜面高光描边（Specular Rim）与双层环境影；通过 CSS `@property` 支持主题平滑溶变。
- **无边框一体化桌面窗口框架**：
  - 在 `tauri.conf.json` 中启用 `decorations: false` + `shadow: true`（保留 Windows 11 原生圆角、阴影与缩放），并在 `capabilities/default.json` 补齐最小权限窗口控制。
  - 新增 `WindowControls` 组件融入书架吸顶栏与阅读悬浮岛顶栏：阅读静置时实现全视口纯净纸面，悬停顶部浮现圆角悬浮岛顶栏，拖动顶栏空白区移动窗口、双击最大化，绝不占用正文顶部选区。
- **编辑级现代书架焕新**：
  - 书架顶栏升级为滚动感知单行光学吸顶栏，内置实时搜索（`/` 或 `Ctrl+F` 快捷聚焦）、`All / EPUB / PDF` 液态滑动分段筛选与排序（`Recent` / `Added` / `Title`）。
  - 新增紧凑 **Continue Reading** 氛围聚焦条，呈现最近阅读书籍的立体封面、氛围色晕、进度条与一键续读入口。
  - `BookCard` 升级为精装书脊光影、异步解码淡入与悬浮光学 `...` 操作菜单（零布局抖动确认移除），同步升级 `DefaultCover` 精装布面视觉与 `FolderManagerModal` 光学模态框、底部光学 Toast 与拖拽接纳遮罩。
- **阅读器悬浮光学界面全面升级**：
  - `TopBar` 升级为圆角悬浮岛顶栏；`TocDrawer` 升级为左侧悬浮圆角光学卡片并新增**实时章节目录搜索**（按 `Esc` 优先清空搜索词）。
  - `AppearancePopover` 升级为光学浮卡，配备弹簧主题选择环、`layoutId` 液态分段滑块与定制光学 Range Slider。
  - 新增视口顶部 `2px` 自动隐匿阅读进度发丝（GPU `scaleX` 驱动）、呼吸书徽加载态，并全面统一 `ChapterFooterNav`、`ImageLightbox` 与 `PdfSelectionToolbar` 的光学材质与弹簧动效。
- **PDF 精准文字层选区与快捷复制体系**：
  - 新增 `src/engine/pdfTextCopy.ts` 与悬浮复制条 `PdfSelectionToolbar`：支持一键 **Copy**（`Ctrl+C`）与中英文智能去换行 **Join Lines**（`Ctrl+Shift+C`，自动衔接中文断行、合并英文行尾连字符断词并保留段落/列表/缩进代码），提供带选区保护的 `execCommand('copy')` 剪贴板回退机制。
  - 新增设计文档 `docs/07-V2.0-UI-MOTION-AND-PERFORMANCE-PRD.md` 与 `src/engine/__tests__/ui-v2.test.ts`。

### Fixed
- **彻底修复 `pdfjs-dist` v6 PDF 文本选区错位、高度偏小与字符断层问题**：
  - 补齐 `pdfjs-dist` v6 `TextLayer` 必需的 `--total-scale-factor`、`--text-scale-factor`、`--min-font-size-inv`、`--font-height`、`--scale-x`、`--rotate`、`display: contents` 与 `[data-main-rotation]` 样式及 DOM 属性同步。
  - 切换为 `page.streamTextContent({ includeMarkedContent: true, disableNormalization: true })` 流式渲染并完善 `TextLayer` 取消生命周期；补全 `.endOfContent` + `.selecting` + `selectionchange` 选区防跳变稳定机制，保护持有选区的页面不被远距内存回收清空，并在 `copy` 事件中统一处理单页与跨页文本规范化。
- 按 `Esc` 时若当前存在 PDF 文本选区，优先清除选区而非直接退出阅读器。

### Performance
- `BookCard` 启用 `content-visibility: auto`（搭配 `overflow-clip-margin` 保护悬停与浮层）、封面 `decoding="async"` 与 `React.memo` 稳定回调。
- 在 `vite.config.ts` 配置 `manualChunks` 拆分 `motion-vendor` 与 `react-vendor`，主业务代码 chunk 控制在 `45.55 kB` gzip，消除构建体积告警。

### Verification
- 前端单元测试（`pnpm test`）：48 passed（4 test files，含 PDF 选区/复制清洗、v2.0 光学令牌、书架筛选排序、目录搜索与架构契约测试）
- Rust 后端单元测试（`cargo test`）：16 passed
- TypeScript 类型检查（`pnpm exec tsc --noEmit`）、Vite 生产构建（`pnpm build`）与 Windows 正式版主程序/安装包构建（`pnpm tauri build`）全部零错误通过

---

## [v1.2.0] - 2026-12-02

### Added
- **EPUB 与 PDF 独立版面宽度体系（Format-Aware Width）**：
  - 将全局 `width_mode` 拆分为 `epub_width_mode`（默认 `fixed`，居中黄金列宽 `720px`）与 `pdf_width_mode`（默认 `fit-width`，自适应满屏宽度），按当前书籍格式独立读写、互不干扰。
  - SQLite `settings` 表采用三段式向后兼容迁移，无损保留 v1.0 / v1.1 旧库数据。
- **出版级排版基线与微排版精修（EPUB）**：
  - 新增可读性基线行高（`line_height`：`1.35–2.10`，默认 `1.65`）与温和段落间距（`paragraph_spacing_em`：`Tight 0` / `Cozy 0.45` / `Relaxed 0.75` / `Wide 1.1`，默认 `0.45em`），严格豁免 `<pre>`、`<code>`、`::first-letter`、`<sup>`、`<sub>` 与标题装饰元素。
  - 增加上标/下标行盒保护、字距与连字优化、克制链接下划线与章节上下呼吸留白。
- **插图比例治理、护眼融纸与全屏灯箱**：
  - 自动豁免行内小图，对独立块级插图/图表施加 `max-height: min(65vh, 580px)` 等比居中约束，彻底解决滚动模式下插图超大撑破屏幕的问题。
  - 在 `Sepia`、`Soft Gray` 及浅色自定义主题下启用 `mix-blend-mode: multiply` 白底插图无缝融纸；深色模式保持绝不反色原则，仅温和柔边降亮。
  - 新增全屏高清插图灯箱（`ImageLightbox`），单击独立插图即可放大查看（`100%–300%` 滚轮缩放、鼠标拖拽平移、放大态方向键微移、`Esc` 或点击空白关闭）。
- **窗口视觉与沉浸式质感升级**：
  - Windows 窗口标题栏随主题明暗自动同步（接入 Tauri `setTheme` API）。
  - EPUB 与 PDF 统一启用极细主题化滚动条（`8px`）。
  - 阅读视口顶部新增 `24px` 柔和防切边渐隐遮罩，底部新增低干扰极轻进度微标。
- **键盘上下方向键滚动**：
  - 为 EPUB 与 PDF 补齐 `ArrowUp` / `ArrowDown` 逐行滚动（EPUB 具备章界保护，长按不误跳章；PDF 点按平滑、长按防卡顿）；同步优化 `Space` / `PageDown` / `PageUp` 翻屏步长为 `86%` 视口高度以保留上下文。
- **外观面板三区重构**：
  - `AppearancePopover` 整理为 `Theme` / `Typography` / `Layout` 三个清晰分区，支持一键恢复原书默认。

### Fixed
- 修复 EPUB 切换 `Fixed` / `Fit Width` 时 `foliate-paginator` 的 `gap` 属性设置滞后一次渲染的问题。
- 修复切换章节后首次向下滚动未能立即收起顶栏的问题（切章时重置滚动追踪基线）。
- 修复打开目录抽屉或外观面板时导航快捷键穿透误滚正文的问题。
- 修复目录抽屉、顶栏与章末导航在隐藏态下仍可被键盘 `Tab` 聚焦的问题，并支持打开目录时自动将当前高亮章节滚入可视区域。
- 修复 PDF 滚动至文档最底端时进度百分比未精确显示为 `100%` 的问题。
- 修复书架卡片（`BookCard`）在封面路径更新后错误回退状态未重置的问题，统一文件夹选择框标题为 `Select Book Library Folder`。
- 补充 `pagehide` 生命周期钩子，进一步保障阅读进度安全落盘。

### Verification
- Rust 后端单元测试（`cargo test`）：16 passed（含 v1.0 / v1.1 旧库无损迁移测试）
- 前端单元测试（`pnpm test`）：30 passed
- TypeScript 类型检查（`pnpm tsc --noEmit`）与 Windows 正式包构建（`pnpm tauri build`）全部通过

---

## [v1.1.0] - 2026-12-02

### Added
- 新增基于 `pdfjs-dist` 的本地 PDF 阅读引擎，支持离线 CJK CMap、标准字体、HiDPI 渲染、可选中文本层（TextLayer）、多级大纲目录、自适应屏宽缩放与页码+滚动位置精准续读。
- Rust 后端新增零复制 PDF 元数据提取（支持 UTF-16BE 中文 Info 字典、UTF-8 XMP 元数据与压缩对象流）。

---

## [v1.0.0] - 2026-12-02

### Added
- 初始版本：基于 Tauri v2 + React 19 + TypeScript + Rust + `foliate-js` 构建的本地高保真 EPUB 阅读器。
- 实现零复制无损导入与本地 SQLite 书库索引、技术书 `<pre>` / `<table>` 防溢出保护、等比字号缩放（`75%–200%`）、4 套预设主题与 WCAG 2.1 温和深色适配、沉浸式极简 UI 以及 EPUB CFI 断点续读。

[v2.4.0]: https://github.com/galaxionics/epub-reader/compare/v2.3.1...v2.4.0
[v2.3.1]: https://github.com/galaxionics/epub-reader/compare/v2.3.0...v2.3.1
[v2.3.0]: https://github.com/galaxionics/epub-reader/compare/v2.2.0...v2.3.0
[v2.2.0]: https://github.com/galaxionics/epub-reader/compare/v2.1.0...v2.2.0
[v2.1.0]: https://github.com/galaxionics/epub-reader/compare/v2.0.0...v2.1.0
[v2.0.0]: https://github.com/galaxionics/epub-reader/compare/v1.2.0...v2.0.0
[v1.2.0]: https://github.com/galaxionics/epub-reader/releases/tag/v1.2.0
