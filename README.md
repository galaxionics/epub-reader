# Local EPUB & PDF Reader

[![Release](https://img.shields.io/github/v/release/galaxionics/epub-reader?style=flat-square&color=2563eb)](https://github.com/galaxionics/epub-reader/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0ea5e9?style=flat-square)](https://github.com/galaxionics/epub-reader/releases/latest)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-f59e0b?style=flat-square)](https://v2.tauri.app/)
[![License: MIT](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)](./LICENSE)

一款面向英文计算机技术书、学术论文、小说、社科书与中文技术教材的轻量级本地高保真 Windows 桌面阅读器，基于 **Tauri v2 + React 19 + TypeScript + Rust** 构建。

> 最新版本：**v2.4.0** — 前往 [GitHub Releases](https://github.com/galaxionics/epub-reader/releases/latest) 下载安装，或查看完整 [CHANGELOG.md](./CHANGELOG.md)

## 下载与安装（Windows）

前往 [GitHub Releases](https://github.com/galaxionics/epub-reader/releases/latest) 下载对应安装包：

- **安装版（推荐）**：`EPUB.Reader_2.4.0_x64-setup.exe`（NSIS）或 `EPUB.Reader_2.4.0_x64_en-US.msi`（MSI）
- **便携单文件版**：`epub-reader-2.4.0-windows-x64-portable.exe`（双击即用，无需安装）
- **文件校验**：同版本附带 `SHA256SUMS.txt` 可核验完整性

> 运行依赖系统内置 **Microsoft Edge WebView2 Runtime**（Windows 10/11 默认已安装）。导入后的电子书会逐字节原样复制存放在 `%APPDATA%\com.local.epub-reader\library\`，删除原路径文件不影响继续阅读。

## 核心特性

- **静谧光学界面与无边框融合窗口（v2.0）**：采用三层光学材质体系（纯哑光实体纸面画布 + 主题感知 OKLCH 半透明磨砂浮层 + 顶部镜面高光描边），搭配 `motion/react` 可中断弹簧物理动效与原生 View Transitions 视图转场；Windows 无边框窗口保留原生圆角、阴影与边缘缩放，书架页单层吸顶融合，阅读静置时实现 100% 全视口纯净纸面，悬停顶部浮现圆角悬浮岛顶栏。
- **编辑级现代书架**：吸顶光学工具栏内置实时搜索（`/` 或 `Ctrl+F`）、`All / EPUB / PDF` 液态分段筛选与多维排序；新增紧凑 **Continue Reading** 氛围聚焦条、精装书脊立体质感卡片与悬浮光学操作菜单；启用 `content-visibility: auto`、`decoding="async"` 与 `React.memo` 保障大书库满帧滚动。
- **高保真 EPUB 排版与进阶阅读体验（v2.2 齐平）**：基于 `foliate-js`，完整保留出版商 CSS、嵌入式 `@font-face`（含 IDPF / Adobe 字体反混淆）、字体层级与代码缩进；提供出版级默认基线行高（`1.65`）与温和段距（`0.45em`）、上标行盒保护，并对超宽 `<pre>` 代码块与 `<table>` 自动启用局部横向滚动及**代码块悬停一键复制**；独立插图受控于 `min(65vh, 580px)` 等比居中、`Sepia` / `Soft Gray` 无缝融纸与全屏灯箱；内置 **`Ctrl+F` 跨章全文搜索与高亮**、**`Alt+←/→` 跳转历史栈与回跳胶囊**以及**脚注/尾注就地浮层预览**。
- **大 PDF 瞬开流式读取与精读闭环（v2.1–v2.2）**：基于 `pdfjs-dist` v6，超过 `4 MiB` 的 PDF 自动切换至 Rust 随机寻址 + `PDFDataRangeTransport` 按需分片加载并受控于 `12M` 像素显存预算，同时首次打开后自动在后台缓存**真实首页封面缩略图**；支持离线 CJK CMap、像素级文字层选区与智能去换行复制（`Ctrl+C` / `Ctrl+Shift+C`）、**`Ctrl+F` 跨行中英文搜索**、**内部链接点击跳转 + `Alt+←/→` 历史栈**、**`Ctrl+G` 物理/印刷页码直达**、**`Contents | Thumbnails` 纸感缩略图侧栏**、**零错位智能裁白边**、**`Ctrl+滚轮` 缩放**、**单书独立视图记忆**与深色 **Soft Paper / Midnight Ink** 双态切换。
- **AI 语境翻译与「AI 问书」（v2.3）**：EPUB 与 PDF 统一划词触发，自动提取书名、章节与前后上下文，流式输出精准中文语境释义/译文与多轮追问（类似微信读书 AI 问书，支持右下角浮卡与右侧伴读抽屉切换）；Rust 后端直连 **DeepSeek 官方 API（默认 `deepseek-flash` 并关闭冗余思考模式）**，内置 SQLite 本地译文缓存（重复查词 0 Token）、固定前缀最大化 DeepSeek 缓存命中、`/user/balance` 零消耗余额查询与本地费用估算面板，亦兼容任意 OpenAI-Compatible 与本地 Ollama 模型。
- **全链路 60fps 性能优化（v2.4）**：Rust 后端配备无锁 LRU 文件句柄池（Windows `seek_read` 零 DB 锁分片读）、全局 HTTP/2 连接池、SQLite WAL/mmap 调优与锁解耦多线程并发导书；PDF 引入中心页优先渲染调度器（并发 ≤ 2）、两阶段渲染与 `contain: layout style paint`；EPUB 深色模式采用严格 Read/Write 批处理消除 Layout Thrashing；阅读滚动进度发丝直走 GPU 合成层零 React 重渲染，AI 流式输出按 `rAF` 合批。
- **桌面原生体验与快捷引导**：自动记忆并恢复主窗口尺寸、位置与最大化状态（多显示器越界安全保护）；内置 `?` / `Ctrl+/` 光学快捷键速查浮层。
- **阅读器悬浮光学交互**：悬浮圆角目录侧栏支持实时章节过滤；外观面板配备弹簧主题色环、液态分段滑块与定制光学 Range Slider；支持顶部 `2px` 自动隐匿阅读进度发丝、底部悬浮章节胶囊与呼吸书徽加载态，并自动遵循系统 `prefers-reduced-motion` 无障碍降级。
- **独立受管拷贝存储与格式差异化宽度（v2.3.1）**：导入 `.epub` / `.pdf` 时自动将原文件逐字节原样复制至 `$APPDATA/library/` 独立存储（绝不修改原文件），导入后删除桌面/下载目录原文件完全不影响阅读，并自动将历史旧书后台无感迁移至受管目录；移除书籍时仅清理受管副本与封面缓存，绝不触碰原文件；EPUB 默认居中黄金列宽（`720px`），PDF 默认自适应满屏宽度（`fit-width`），按格式独立记忆、互不干扰。

## AI 语境翻译与「AI 问书」配置

1. 打开阅读器后，点击书架页或阅读顶栏右上角的 **`✨`（AI Settings）** 图标；
2. 默认已内置 **DeepSeek Flash** 官方预设（`Base URL: https://api.deepseek.com`，`Model: deepseek-flash`，自动关闭思考模式确保低延迟与极低费用），粘贴你自己的 DeepSeek API Key（仅加密存储在本地 SQLite，绝不上传第三方）；
3. 点击 **`Test & Check Balance (0 token)`** 即可通过 DeepSeek `/user/balance` 零消耗验证连通性与实时余额；
4. 在 EPUB 或 PDF 阅读页划选任意单词或句子，点击 **`Translate`**（`Alt+T`）或 **`Ask AI`**（`Alt+A`）即可流式查看语境翻译并继续多轮追问；亦支持切换至任意 OpenAI-Compatible 接口或本地 **Ollama** 模型。

## 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `/` 或 `Ctrl + F` | 书架页：快速聚焦书库搜索框 |
| `T` | 阅读页：切换悬浮目录抽屉（支持目录内即时过滤） |
| `S` | 阅读页：切换外观设置面板 |
| `W` | 阅读页：切换当前格式的宽度模式（`Fixed` / `Fit Width`） |
| `Ctrl + C` | PDF 阅读页：复制当前选中文本（自动规范化连字与控制符） |
| `Ctrl + Shift + C` | PDF 阅读页：智能去换行复制（中英文自动衔接、英文连字符断词合并） |
| `Ctrl + F` | 阅读页（EPUB / PDF）：打开书内全文搜索（`Enter` / `Shift+Enter` 切换命中项） |
| `Alt + T` / `Alt + A` | 阅读页（EPUB / PDF）：对当前划选文本触发 AI 语境翻译 / AI 问书精讲 |
| `Ctrl + G` | PDF 阅读页：打开快捷跳页胶囊（支持物理页码与印刷页码标签） |
| `Alt + ←` / `Alt + →`（或鼠标侧键） | 阅读页（EPUB / PDF）：阅读位置跳转历史后退 / 前进 |
| `?` 或 `Ctrl + /` | 阅读页：打开 / 关闭快捷键速查面板 |
| `Ctrl + 滚轮` | PDF 阅读页：以当前位置为锚点平滑缩放并浮现光学百分比 HUD |
| `Esc` | 优先关闭快捷键面板/脚注/搜索条/跳页/灯箱/浮层或取消 PDF 选区，否则返回书架 |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | 放大 / 缩小 / 重置字号 |
| `ArrowUp` / `ArrowDown` | 逐行向上 / 向下滚动（灯箱放大态下平移画面） |
| `ArrowLeft` / `[` · `ArrowRight` / `]` | 上一章 / 下一章 |
| `Space` / `PageDown` · `Shift + Space` / `PageUp` | 向下 / 向上翻屏（保留上下文） |
| `Home` / `End` | 回到当前章节顶部 / 底部 |

## 技术栈

- **桌面端与后端**：Tauri v2 (Rust + Edge WebView2 无边框融合窗口) · SQLite (`rusqlite` bundled) · `walkdir` / `zip` / `quick-xml`
- **前端与视觉动效**：React 19 · TypeScript · Vite 7 · Zustand · CSS Modules + OKLCH / `@property` · `motion/react` (`LazyMotion`) · Web View Transitions API
- **渲染内核**：`foliate-js` (Git Submodule) · `pdfjs-dist` v6

## 快速开始

### 环境要求（Windows）

- Node.js 24+、pnpm 11+
- Rust (`rustup`, `stable-x86_64-pc-windows-msvc`)
- Visual Studio C++ Build Tools (MSVC + Windows SDK)
- Microsoft Edge WebView2 Runtime（Windows 10/11 通常已内置）

### 安装与运行

```powershell
# 克隆仓库并拉取 foliate-js 子模块
git clone --recurse-submodules https://github.com/galaxionics/epub-reader.git
cd epub-reader

# 安装前端依赖
pnpm install

# 启动桌面端开发模式
pnpm tauri dev
```

### 测试与打包

```powershell
# 后端单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 前端类型检查、单元测试与构建
pnpm exec tsc --noEmit
pnpm test
pnpm build

# 打包 Windows 主程序与安装包 (MSI / NSIS)
pnpm tauri build
```

## 项目结构

```text
├── docs/                  # 产品需求、架构设计、渲染规范与验收文档
├── src/
│   ├── components/
│   │   ├── bookshelf/     # 书架卡片、Continue Reading 聚焦条、布面封面与文件夹弹窗
│   │   ├── chrome/        # 无边框窗口控制、拖拽交互与 AI 设置弹窗
│   │   └── reader/        # 悬浮岛顶栏、目录/缩略图抽屉、搜索条、脚注浮层、AI 问书浮卡与灯箱
│   ├── engine/            # EPUB / PDF 引擎、RangeTransport 分片流、PDF 优先级调度器、AI Prompt、脚注/代码复制与批处理深色适配
│   ├── pages/             # 书架页与阅读页
│   ├── stores/            # Zustand 状态管理（书库、阅读会话、设置、AI 会话与用量）
│   ├── styles/            # OKLCH 光学设计令牌、全局过渡样式与弹簧动效预设
│   └── vendor/foliate-js/ # foliate-js 子模块
├── src-tauri/             # Rust 后端（SQLite WAL/mmap、LRU 句柄池、并发扫盘、封面缓存、HTTP/2 AI 流式代理与窗口状态）
└── CHANGELOG.md           # 版本更新日志
```

## 设计文档

- [`AGENTS.md`](./AGENTS.md) — 项目工程原则与约束
- [`CHANGELOG.md`](./CHANGELOG.md) — 版本更新日志
- [`docs/01-PRD.md`](./docs/01-PRD.md) — 产品需求文档 (v1.0)
- [`docs/02-ARCHITECTURE.md`](./docs/02-ARCHITECTURE.md) — 系统架构与 IPC 契约
- [`docs/03-RENDERING-SPEC.md`](./docs/03-RENDERING-SPEC.md) — 高保真渲染与深色适配规范
- [`docs/04-IMPLEMENTATION-PLAN.md`](./docs/04-IMPLEMENTATION-PLAN.md) — 分阶段实施计划
- [`docs/05-TESTING-AND-ACCEPTANCE.md`](./docs/05-TESTING-AND-ACCEPTANCE.md) — 测试与验收清单
- [`docs/06-V1.2-TYPOGRAPHY-AND-UX-PRD.md`](./docs/06-V1.2-TYPOGRAPHY-AND-UX-PRD.md) — v1.2 排版美学、插图治理与质感升级规格
- [`docs/07-V2.0-UI-MOTION-AND-PERFORMANCE-PRD.md`](./docs/07-V2.0-UI-MOTION-AND-PERFORMANCE-PRD.md) — v2.0 静谧光学界面、物理动效与高帧率前端架构需求说明书
- [`docs/08-V2.1-PDF-ENHANCEMENT-PLAN.md`](./docs/08-V2.1-PDF-ENHANCEMENT-PLAN.md) — v2.1 PDF 精读流畅闭环与视觉质感增强实施计划
- [`docs/09-V2.2-PARITY-AND-STREAMING-SPEC.md`](./docs/09-V2.2-PARITY-AND-STREAMING-SPEC.md) — v2.2 EPUB/PDF 体验齐平、大 PDF 分片流式读取与窗口状态规格说明
- [`docs/10-V2.3-AI-CONTEXT-TRANSLATION-SPEC.md`](./docs/10-V2.3-AI-CONTEXT-TRANSLATION-SPEC.md) — v2.3 AI 语境翻译与「AI 问书」（DeepSeek Flash）规格说明
- [`docs/11-V2.4-PERFORMANCE-OPTIMIZATION-PLAN.md`](./docs/11-V2.4-PERFORMANCE-OPTIMIZATION-PLAN.md) — v2.4 全链路性能优化架构计划与瓶颈治理规格

## 开源许可与致谢

本项目基于 [MIT License](./LICENSE) 开源。核心渲染与生态致谢：

- [`foliate-js`](https://github.com/johnfactotum/foliate-js)（MIT）— EPUB 高保真流式渲染与搜索内核
- [`pdf.js` (`pdfjs-dist`)](https://github.com/mozilla/pdf.js)（Apache-2.0）— PDF Canvas 渲染、文字层与分片流式加载内核
- [`Tauri v2`](https://v2.tauri.app/) · [`Motion`](https://motion.dev/) · [`Lucide Icons`](https://lucide.dev/)
