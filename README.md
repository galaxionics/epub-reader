# Local EPUB & PDF Reader

一款面向英文计算机技术书、小说与社科书的轻量级本地高保真 Windows 桌面阅读器，基于 **Tauri v2 + React 19 + TypeScript + Rust** 构建。

> 最新版本：**v1.2.0** — 详见 [CHANGELOG.md](./CHANGELOG.md)

## 核心特性

- **原书排版高保真（EPUB）**：基于 `foliate-js`，完整保留出版商 CSS、嵌入式 `@font-face`（含 IDPF / Adobe 字体反混淆）、字体层级与代码缩进；提供出版级默认基线行高（`1.65`）与温和段距（`0.45em`）、上标行盒保护，并对超宽 `<pre>` 代码块与 `<table>` 自动启用局部横向滚动。
- **插图比例治理与全屏灯箱**：自动豁免行内小图，独立插图/图表受控于 `min(65vh, 580px)` 等比居中展示；`Sepia` / `Soft Gray` 浅色主题下白底图表无缝融纸（深色模式绝不反色）；单击插图可呼出全屏高清灯箱（支持滚轮缩放与拖拽/方向键平移）。
- **高清晰度 PDF 阅读**：基于 `pdfjs-dist`，支持连续滚动、HiDPI 渲染、离线 CJK CMap 与标准字体、可选中文本层（TextLayer）、多级目录大纲以及页码与滚动位置精确续读。
- **格式差异化版面宽度**：EPUB 默认居中黄金列宽（`720px`），PDF 默认自适应满屏宽度（`fit-width`），按格式独立记忆、互不干扰，随时通过 `W` 键或面板切换。
- **零复制无损导入**：仅在本地 SQLite 中索引磁盘原路径与封面缓存，绝不拷贝或修改原 `.epub` / `.pdf` 文件；支持文件夹递归扫描、单文件导入与拖拽打开。
- **温和保真自定义与沉浸式质感**：等比字号缩放（`75%`–`200%`）、行高/段距调节、4 套预设主题（`default` / `sepia` / `soft-gray` / `dark`）及自定义底色，支持一键恢复原书默认；Windows 标题栏随主题明暗同步、极细主题化滚动条、顶部柔和防切边渐隐与底部极轻进度微标。

## 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `T` | 切换目录抽屉（TOC） |
| `S` | 切换外观设置面板 |
| `W` | 切换当前格式的宽度模式（`Fixed` / `Fit Width`） |
| `Esc` | 关闭灯箱/浮层面板，或返回书架 |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | 放大 / 缩小 / 重置字号 |
| `ArrowUp` / `ArrowDown` | 逐行向上 / 向下滚动（灯箱放大态下平移画面） |
| `ArrowLeft` / `[` · `ArrowRight` / `]` | 上一章 / 下一章 |
| `Space` / `PageDown` · `Shift + Space` / `PageUp` | 向下 / 向上翻屏（保留上下文） |
| `Home` / `End` | 回到当前章节顶部 / 底部 |

## 技术栈

- **桌面端与后端**：Tauri v2 (Rust + Edge WebView2) · SQLite (`rusqlite` bundled) · `walkdir` / `zip` / `quick-xml`
- **前端与渲染**：React 19 · TypeScript · Vite · Zustand · CSS Modules · `foliate-js` (Git Submodule) · `pdfjs-dist`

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
pnpm tsc --noEmit
pnpm test
pnpm build

# 打包 Windows 安装包 (MSI / NSIS)
pnpm tauri build
```

## 项目结构

```text
├── docs/                  # 产品需求、架构设计、渲染规范与验收文档
├── src/
│   ├── components/        # 书架与阅读器 UI 组件（顶栏、目录、外观面板、插图灯箱等）
│   ├── engine/            # EPUB / PDF 渲染引擎、样式注入、深色适配与进度追踪
│   ├── pages/             # 书架页与阅读页
│   ├── stores/            # Zustand 状态管理（书库、阅读会话、设置）
│   └── vendor/foliate-js/ # foliate-js 子模块
├── src-tauri/             # Rust 后端（SQLite 持久化、书库扫描、元数据解析、IPC）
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
