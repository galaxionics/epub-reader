<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="EPUB Reader 图标" />

# EPUB Reader

**轻量、高保真的 Windows 本地 EPUB & PDF 桌面阅读器，内置划词 AI 语境翻译与「AI 问书」。**

[![Release](https://img.shields.io/github/v/release/galaxionics/epub-reader?style=flat-square&color=2563eb)](https://github.com/galaxionics/epub-reader/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/galaxionics/epub-reader/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/galaxionics/epub-reader/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0ea5e9?style=flat-square)](https://github.com/galaxionics/epub-reader/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

---

## 核心特性

- **原书高保真 EPUB 排版** — 完整保留出版商 CSS、嵌入式字体（含 IDPF/Adobe 反混淆字体）、标题层级与代码缩进；超宽代码块与表格支持局部横向滚动及代码块一键复制；深色模式温和优化对比度，绝不反色插图；支持脚注就地浮层预览、跨章搜索与跳转历史。
- **大体积 PDF 流畅精读** — 按需分片流式加载与中心页优先渲染，支持离线中文字体映射、智能裁白边、印刷页码直达（`Ctrl+G`）、内部交叉引用跳转与回跳历史（`Alt+←/→`）、缩略图侧栏、全文搜索（`Ctrl+F`）以及智能去换行复制（`Ctrl+Shift+C`）。
- **AI 语境翻译与「AI 问书」** — EPUB 与 PDF 统一划词触发，自动结合书名、章节与上下文流式输出精准译文，并支持悬浮卡片 / 侧栏抽屉多轮追问。内置 **DeepSeek** 官方预设、本地 SQLite 译文缓存（重复查词 0 Token）、零消耗实时余额查询，同时兼容任意 OpenAI-Compatible 接口与本地 **Ollama** 模型。
- **本地独立书库与文件夹归类** — 导入时自动将书籍逐字节原样复制至本地受管书库目录（绝不改动原文件），导入后可安心清理桌面或下载目录；支持自定义彩色**文件夹归类**、拖拽书籍或整个本地文件夹直接导入、编辑书名/作者/阅读状态及更换自定义封面；全程离线存储、无账号体系、无遥测上报。
- **书签、四色高亮批注与 Markdown 导出** — 统一支持 EPUB 与 PDF 一键书签（`Ctrl+D`）和四色柔和文本高亮批注；在目录抽屉「笔记」页签中集中浏览、筛选、点击直达原文，并支持一键复制或导出为整洁的 **Markdown**（`.md`）文档。
- **Windows 右键直开与默认阅读器集成** — 支持在资源管理器中右键任意 `.pdf` / `.epub` 直接使用 EPUB Reader 打开，支持在系统设置中设为默认 PDF 阅读器；应用已运行时自动单实例唤起窗口并切换书籍（保留原阅读进度），书架顶栏提供免管理员权限的一键右键菜单开关。
- **静谧沉浸的原生桌面体验** — 无边框融合窗口在阅读时完全隐退，提供四套护眼/夜间主题、单书 PDF 视图参数记忆、多显示器安全窗口恢复，基于 Rust + Tauri v2 打造轻量流畅的 60fps 交互体验。

---

## 下载与安装

前往 [**GitHub Releases**](https://github.com/galaxionics/epub-reader/releases/latest) 下载最新 Windows x64 版本：

| 文件 | 说明 |
| :--- | :--- |
| **`EPUB.Reader_*_x64-setup.exe`** | NSIS 标准安装版（**推荐**） |
| **`EPUB.Reader_*_x64_en-US.msi`** | Windows MSI 安装包 |
| **`epub-reader-*-windows-x64-portable.exe`** | 单文件便携版，无需安装、双击即用 |
| **`SHA256SUMS.txt`** | 下载文件 SHA-256 完整性校验值 |

> **运行要求**：Windows 10/11（64 位）及系统内置 Microsoft Edge WebView2 Runtime。

### 在资源管理器中右键打开 PDF / EPUB

- **安装版（NSIS / MSI）**：自动注册 `.pdf` 与 `.epub` 系统文件关联，右键文件即可在 **「打开方式 → EPUB Reader」** 中直接打开，也可勾选「始终」或在 Windows 设置中将其设为默认 PDF 阅读器。
- **一键右键菜单开关（安装版 & 便携版通用）**：点击书架右上角的 **右键菜单图标**，无需管理员权限即可一键添加或移除 `.pdf` / `.epub` 的 **「Open with EPUB Reader」** 右键菜单项。
- **单实例无缝切换**：若 EPUB Reader 已在运行，再次右键打开其他 PDF/EPUB 会自动置顶当前窗口并直接切换阅读（已导入书籍自动去重并续读原进度）。

---

## AI 翻译快速配置

1. 点击书架页或阅读顶栏右上角的 **`✨`（AI Settings）** 图标。
2. 默认已内置 **DeepSeek** 快速低成本预设，填入你的 API Key 即可；也可自由切换至任意 **OpenAI-Compatible** 接口或本地 **Ollama** 模型。
3. 点击 **`Test & Check Balance`** 即可验证连通性（DeepSeek 渠道零 Token 消耗查询实时余额）。
4. 阅读 EPUB 或 PDF 时划选任意词句，点击 **`Translate`**（`Alt+T`）或 **`Ask AI`**（`Alt+A`）即可开始。

> API Key 仅保存在本机 SQLite 数据库中，请求仅直连你配置的服务端地址。

---

## 快捷键速查

<details>
<summary><strong>点击展开全部快捷键</strong></summary>

<br />

| 快捷键 | 功能 |
| :--- | :--- |
| `/` 或 `Ctrl + F` | 书架页：聚焦书库搜索框 |
| `T` | 阅读页：切换目录 / 笔记 / PDF 缩略图抽屉 |
| `Ctrl + D` | 阅读页：添加或取消当前页/章书签 |
| `S` | 阅读页：切换外观设置面板 |
| `W` | 阅读页：切换阅读宽度模式（PDF：`Auto` / `Fit Width` / `Fixed`；EPUB：固定列宽 / 铺满宽度） |
| `Ctrl + F` | 书内全文搜索（`Enter` / `Shift+Enter` 切换命中项） |
| `Alt + T` / `Alt + A` | 对当前划选内容触发 AI 语境翻译 / AI 问书 |
| `Ctrl + G` | PDF：按物理页码或印刷页码快捷跳页 |
| `Alt + ←` / `Alt + →` | 跳转历史后退 / 前进（同样支持鼠标侧键） |
| `Ctrl + C` / `Ctrl + Shift + C` | PDF：复制选区 / 智能去换行复制 |
| `Ctrl + =` / `-` / `0` | 放大 / 缩小 / 重置字号或缩放 |
| `Ctrl + 滚轮` | PDF：锚定当前位置平滑缩放 |
| `ArrowLeft` / `[` · `ArrowRight` / `]` | 上一章 / 下一章 |
| `Space` / `PageDown` · `Shift + Space` / `PageUp` | 向下 / 向上翻屏 |
| `?` 或 `Ctrl + /` | 打开 / 关闭快捷键速查面板 |
| `Esc` | 优先关闭当前浮层、搜索条或取消选区，否则返回书架 |

</details>

---

## 从源码构建

Windows 环境需安装 **Node.js 24+**、**pnpm 11+**、**Rust (stable MSVC)** 与 **Visual Studio C++ Build Tools**。

```powershell
git clone --recurse-submodules https://github.com/galaxionics/epub-reader.git
cd epub-reader
pnpm install
pnpm tauri dev
```

打包 Windows 安装程序（`NSIS` / `MSI`）：

```powershell
pnpm tauri build
```

更多开发与测试说明请参阅 [CONTRIBUTING.md](./.github/CONTRIBUTING.md)，完整版本演进请参阅 [CHANGELOG.md](./CHANGELOG.md)。

---

## 致谢与开源许可

基于 [Tauri v2](https://v2.tauri.app/)、[React 19](https://react.dev/)、[foliate-js](https://github.com/johnfactotum/foliate-js)、[PDF.js](https://github.com/mozilla/pdf.js)、[Motion](https://motion.dev/) 与 [Lucide](https://lucide.dev/) 构建。

本项目采用 [MIT License](./LICENSE) 开源。
