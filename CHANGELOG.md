# Changelog

All notable changes to this project are documented in this file.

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
