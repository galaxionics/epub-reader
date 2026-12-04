# AGENTS.md — 项目实施总纲与 AI 上下文指南

> 本文档为后续新对话中的实现 Agent 提供不可违背的工程宪法、技术约束、环境现状与文档导航。**开始任何编码前，请按下方“文档阅读顺序”通读全部设计文档。**

---

## 1. 项目身份与定位

- **项目名称**：本地高保真个人 EPUB 阅读器（工作目录：`c:\Users\Volta\Desktop\epub-reader`）
- **运行形态**：基于 **Tauri v2** 的轻量级 Windows 桌面客户端（独立窗口、原生读写磁盘、依托系统 Edge WebView2 Chromium 内核渲染）。
- **目标内容**：**英文计算机技术书籍**（如 O'Reilly、Manning、Pragmatic、Springer）、**英文小说**与**英文社科书籍**。
  - *v1.0 范围聚焦标准英文流式排版，暂不处理中文、日文竖排（`writing-mode: vertical-rl`）或固定版式（Fixed-Layout）。*
- **v1.0 核心目标**：构建“**零复制导入 + 原生高保真渲染 + 温和自定义 + 精准断点续读**”的极简可用闭环，保持代码架构干净解耦，为 v2+ 扩展预留接口。

---

## 2. 不可违背的设计铁律（Non-Negotiable Principles）

1. **原书意图优先（Publisher First）**
   - 默认完全尊重出版商原书 CSS 声明、字体层级、嵌入式 `@font-face`（含正文字体、标题字体、等宽代码字体）、首字下沉、连字与缩进。
   - **严禁**通过 `!important` 或全局选择器强制替换原书 `font-family`、行高或字体层次；所有外观调整必须支持一键“恢复原书默认”。
2. **无损导入与受管拷贝存储（Non-Destructive Import）**
   - 严禁清洗、重写或持久化修改原书内部的 XHTML/CSS/字体资源；原始磁盘文件永远保持只读不被修改或删除。
   - *v2.3.1 演进*：应用户需求，导入 `.epub` / `.pdf` 时自动逐字节原样复制一份存入 `$APPDATA/library/<book_id>.<ext>` 受管书库目录（并记录 `source_path` 去重），导入后用户可安全删除桌面/下载目录原文件而不影响阅读；移除书籍时仅清理受管目录内副本与封面缓存。
3. **温和保真自定义（Gentle Fidelity Customization）**
   - 字号调节采用**等比缩放**（`75%`–`200%`），保留标题、正文、代码、脚注之间的原比例。
   - 提供 4 套预设主题（`default` / `sepia` / `soft-gray` / `dark`）+ 自定义背景色；浅色/护眼模式只改画布底色，深色模式仅温和提亮低对比度文字与暗化刺眼亮块底色，**绝不粗暴反色插图**。
4. **技术书防错位安全边界（Tech-Book Layout Safety）**
   - v1 唯一默认视图为**章节连续滚动模式**（居中限宽、上下滚动）。
   - `<pre>` 代码块必须保留原始缩进与行结构，**禁止强行折行**；对超宽 `<pre>` 和 `<table>` 启用容器内局部横向滚动（`overflow-x: auto`），确保阅读视口绝不产生整页横向溢出。
5. **沉浸式极简 UI（Immersive Minimal UI）**
   - 阅读时隐藏多余控件；鼠标移至窗口顶部边缘或按下快捷键时平滑浮现极简顶栏、浮层目录抽屉或外观设置面板，不挤压正文导致重排抖动。

---

## 3. 已确认的技术栈

| 层级 | 选型 | 说明 |
| :--- | :--- | :--- |
| **桌面壳与后端** | **Tauri v2** (Rust + Windows Edge WebView2) | 原生磁盘扫描与二进制文件读取；标准 Chromium 内核渲染 |
| **前端框架** | **React 19 + TypeScript + Vite** | 现代组件开发与快速 HMR |
| **样式方案** | **CSS Modules + CSS Custom Properties** | 阅读器自身 UI 轻量隔离，主题变量清晰 |
| **状态管理** | **Zustand** | 轻量管理书库状态、阅读会话与外观配置 |
| **EPUB 渲染内核** | **`foliate-js`** (Git Submodule at `src/vendor/foliate-js`) | 原生支持 EPUB 2/3、`flow="scrolled"`、IDPF/Adobe 字体反混淆与 CFI 定位 |
| **本地持久化** | **SQLite (`rusqlite` with `bundled` feature)** | 单文件数据库 `library.db`，零外部运行依赖 |
| **系统对话框** | **`tauri-plugin-dialog`** | 原生选择本地文件夹与 `.epub` 文件 |

---

## 4. 已探明的本地开发环境（Windows）

在规划阶段实测本机环境如下：

- **已安装且可用**：
  - `node`: `v24.19.0`
  - `npm`: `11.17.0`
  - `pnpm`: `11.24.0`
  - `git`: `2.55.0.windows.3`
- **缺失项（Phase 0 首要阻塞）**：
  - `rustc` 与 `cargo` **当前未在 PATH 中**（未检测到 Rust 工具链）。
  - Windows 上编译 Tauri v2 + `rusqlite (bundled)` 还需要 **Microsoft Visual Studio C++ Build Tools**（含 MSVC 编译器与 Windows SDK）以及 **Edge WebView2 Runtime**（Windows 10/11 通常内置）。
  - *注意*：在 `Phase 0` 开始脚手架前，必须先检查/引导安装 `rustup` 与 VS C++ Build Tools，并验证 `rustc --version` 与 `cargo --version` 可用。

---

## 5. 关键工程避坑指南（Critical Pitfalls to Avoid）

1. **禁止使用非官方 npm 版 `foliate-js`**
   - 必须通过 `git submodule add https://github.com/johnfactotum/foliate-js.git src/vendor/foliate-js` 引入源码（并记录固定 commit hash），不要安装社区非维护的 npm 封装包。
2. **不要用跨域自定义协议加载需要注入 DOM 的章节 `<iframe>`**
   - Windows WebView2 下跨域协议的 `iframe.contentDocument` 会受同源策略限制而无法读取/注入保真样式。
   - **正确方案**：Rust 后端通过 Tauri v2 二进制响应 `tauri::ipc::Response` 返回 `.epub` 原始字节流，前端构造 `File` 对象交给 `foliate-js`，由 `foliate-js` 在同源 `blob:` URL 下创建沙箱 `<iframe>`（必须在 `tauri.conf.json` 的 CSP 中放行 `blob:`）。
3. **扫盘提取元数据严禁走前端 IPC 全量读取**
   - 扫描本地书库目录时，必须在 Rust 侧用 `walkdir` + `zip` + `quick-xml` 直接流式提取 OPF 元数据与封面图片并缓存到本地磁盘，绝不能把整本 `.epub` 传到前端再解析元数据。
4. **深色模式严禁使用 `filter: invert(1)`**
   - 不得对 `<img>`、`<svg>`、`<video>`、`<canvas>` 或整页根节点做反色滤镜。深色模式必须按照 `docs/03-RENDERING-SPEC.md` 中的可逆 DOM 对比度自适应算法实现。
5. **内嵌 `<iframe>` 的快捷键与鼠标移动事件必须透传给宿主窗口**
   - 当用户点击正文使焦点进入章节 `<iframe>` 后，宿主 `window` 收不到 `keydown` / `mousemove`。必须在 `foliate-js` 的 `load` 事件中为每个 `doc` 绑定事件转发，确保 `Esc`、`T`、`S`、`Ctrl +/-/0` 和顶部悬停呼出顶栏始终有效。
6. **严格恪守 v1.0 范围边界**
   - **不要**在 v1 中实现：分页视图 UI、单书独立设置 UI、插图灯箱、脚注弹窗、划线笔记/书签、全文搜索、词典查词、中文/竖排/固定版式支持。
   - 仅保留架构文档 `docs/02-ARCHITECTURE.md` 中规定的底层预留接口与数据库字段（如 `settings.scope`、`ReaderEngine` 抽象与 CFI 定位）。

---

## 6. 文档阅读顺序（Implementation Reading Order）

| 顺序 | 文档路径 | 核心内容 |
| :--- | :--- | :--- |
| **1** | `docs/01-PRD.md` | v1.0 完整产品需求、功能模块 M1–M4、快捷键表与明确不做清单 |
| **2** | `docs/02-ARCHITECTURE.md` | 技术栈 ADR、系统架构图、目录结构、SQLite DDL、Tauri IPC 契约与 CSP 配置 |
| **3** | `docs/03-RENDERING-SPEC.md` | 非破坏性 CSS 规则、等比字号缩放、技术书防错位与深色温和保真算法规范 |
| **4** | `docs/04-IMPLEMENTATION-PLAN.md` | 分阶段实施路线图（Phase 0–Phase 5）与每阶段退出门槛（Exit Gate） |
| **5** | `docs/05-TESTING-AND-ACCEPTANCE.md` | 测试样本矩阵、自动化命令与端到端人工验收清单 |
