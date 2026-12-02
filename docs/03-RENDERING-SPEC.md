# 03 — 高保真渲染与样式保真规范 (Rendering Spec)

本文档定义阅读器最核心的竞争壁垒：**如何在不破坏 EPUB 原生字体、排版与技术书结构的前提下，实现等比缩放、防溢出与温和保真自定义主题。**

---

## 1. 非破坏性 CSS 级联铁律

### 1.1 严禁注入的破坏性规则
在注入章节 `<iframe>` 的任何样式中，**严禁**出现以下写法：
- 严禁 `* { font-family: ... !important; }` 或 `body { font-family: ... !important; }`
- 严禁 `* { line-height: ... !important; }`、`p { margin: ... !important; text-indent: ... !important; }`
- 严禁 `pre, code { white-space: pre-wrap !important; }`（破坏技术书代码对齐与 ASCII 图）
- 严禁 `img, svg { filter: invert(1); }`

### 1.2 基准注入样式（Low-Specificity Base Sheet）
阅读器仅通过一个专属 `<style id="reader-base-style">` 注入低优先级安全边界，且**不干涉字体族**：

```css
/* 阅读画布基础定位与安全边界 */
html {
  box-sizing: border-box;
  scroll-behavior: smooth;
}

body {
  margin-left: auto !important;
  margin-right: auto !important;
  max-width: var(--reader-max-width, 760px);
  padding-left: 24px;
  padding-right: 24px;
  background-color: var(--reader-bg, transparent);
  color: var(--reader-fg, inherit);
}

/* 媒体等比安全边界：不拉伸、不裁切、不撑破视口 */
img, svg, video, canvas {
  max-width: 100%;
  height: auto;
}

/* 内联代码：保护等宽字体，仅允许超长连续 token 在必要时断行 */
:not(pre) > code, kbd, samp {
  overflow-wrap: break-word;
}

/* 技术书代码块：保留缩进与行结构，容器内横向滚动 */
pre {
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  box-sizing: border-box;
  white-space: pre;
  tab-size: 4;
}

/* 运行时宽表格外层包裹容器 */
.reader-table-scroll {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  box-sizing: border-box;
  margin: 0.5em 0;
}
```

> **关于 `body` 的 `margin-left/right: auto !important` 与 `max-width`**：部分出版商会在 `body` 上写死 `margin: 0` 或 `width: 100%`。若发现原书 `body` 声明了固定宽度导致无法居中，可在 `styleInjector` 中用内联容器约束或仅在 `body` 上协调 `max-width` 与居中边距，确保内部通栏元素不溢出 `body`。

---

## 2. 等比字号缩放算法（Proportional Font Scaling）

目标：用户调节 `fontScale`（`75%`–`200%`，默认 `100%`）时，原书的 `h1` / `h2` / `body` / `pre` / `code` / `small` / 脚注之间的**相对字号比例必须完全不变**。

### 2.1 常见出版商写法的坑
1. **规范写法**：书内 CSS 对 `html` / `body` 使用 `1em` / `100%`，子元素使用 `em`、`rem` 或 `%`。此时直接缩放 `html` 的 `font-size` 即可让 `rem`/`em` 全链路等比缩放。
2. **硬编码 `px`/`pt` 坑**：大量 O'Reilly / Manning / 老式 EPUB 会在 `body`、`p` 或 `pre` 上直接写死 `font-size: 16px` 或 `11pt`。如果只改 `html { font-size }`，写死 `px` 的元素完全不会跟着放大！

### 2.2 分层等比缩放算法
在每章 `<iframe>` 首次 `load` 完成后（且尚未应用缩放前）执行一次基线采集，并缓存于 `doc` 生命周期中：

1. **基线采集（`captureBaseline`）**：
   - 遍历 `doc.querySelectorAll('html, body, p, h1, h2, h3, h4, h5, h6, pre, code, blockquote, table, td, th, li, span, div')`（或基于已计算样式检测）：
   - 对实际计算后、拥有显式或继承绝对 `px` 值的根节点/独立 `px`/`pt` 声明元素，若仅对 `html` 缩放无效，则采用以下**无损双层策略**：
     - **策略 A（优先，CSS `zoom` 不可用/有副作用时慎用；Chromium/WebView2 现已标准化 `zoom` 但会干扰 CFI `getBoundingClientRect` 坐标）**：**严禁盲目使用 CSS `zoom` 破坏 `foliate-js` 的 Range 坐标测算**！
     - **策略 B（推荐，精确字号基线等比重算）**：
       1. 在首次 `load` 时，记录 `html` 与所有具有独立字号规则的元素在 `100%` 时的 `computedFontSize`（例如 `basePx = parseFloat(getComputedStyle(el).fontSize)`）存入 `WeakMap<Element, number>`（注意：**仅记录字号与它父元素渲染字号比率不同于继承值的节点**，避免把全量继承链写死成固定 `px` 造成级联混乱；或者直接记录每个叶级/样式化元素的 `origPx`，缩放时仅对直接设置了绝对 `px`/`pt` 或会脱离 `html` 基准的元素按 `origPx * (fontScale / 100)` 写入，其余纯 `em/%` 子树跟随其祖先自然等比缩放）。
       2. 当 `fontScale === 100` 时：**移除所有运行时缩放写入的 `font-size`**，100% 回归原书原始规则。
       3. 当 `fontScale !== 100` 时：对 `html` 设置 `(origHtmlPx * scale)px`，同时对原书 CSS 写死了绝对单位（`px`/`pt`/`mm`/`cm`/`in`）且未继承 `html` 缩放的节点设置 `(origElPx * scale)px`（保留内联还原记录，切回 `100%` 时彻底清除）。

> **验证要点**：放大到 `150%` 后，检查 `h1 / body` 与 `code / body` 的像素比值，应与 `100%` 时保持一致（误差 `< 2%`）。

---

## 3. 英文技术书防错位与介质保护 (`techBookGuards.ts`)

1. **宽代码块（`<pre>`）保护**：
   - 保持 `white-space: pre`，**绝不**将超长代码行强行折行。
   - 若书内 CSS 给 `<pre>` 写了 `overflow: visible` 或 `width: max-content`，以安全边界保证 `max-width: 100%; overflow-x: auto;` 生效，使滚动条仅出现在 `<pre>` 盒子底部。
2. **宽表格（`<table>`）运行时包装**：
   - 原因：直接在 `<table>` 上设 `overflow-x: auto` 在标准 CSS `display: table` 下无效，只有 `display: block` 会破坏表格自适应列宽。
   - **正确做法**：在章节 `load` 后及窗口 `resize` / `fontScale` 变化时，检查每个 `table`：
     - 若 `table.parentElement` 尚未是 `.reader-table-scroll` 且 `table.scrollWidth > table.parentElement.clientWidth`（或为了稳定防御，对顶层非嵌套的章节主 `table` 统一检查），在 DOM 运行时将其包裹进 `<div class="reader-table-scroll"><table>...</table></div>`。
     - 此包裹仅存在于内存 DOM 中，**不修改磁盘上的 `.epub` 文件**。
3. **内联代码与链接防撑破**：
   - 对长方法名/URL（如 `com.example.VeryLongClassNameWithoutSpaces.doSomething()`），仅对非 `<pre>` 内的 `code`、`a` 应用 `overflow-wrap: break-word`，防止单个长单词把整个页面横向撑出滚动条。
4. **图片与 SVG 保护**：
   - 施加 `max-width: 100%; height: auto;`，保留原书图注（`<figcaption>`）与居中对齐。

---

## 4. “温和保真”主题与深色模式规范 (`darkModeAdapter.ts`)

### 4.1 主题色板定义

| 主题 ID | 名称 | 窗口外框底色 (`--chrome-bg`) | 阅读画布底色 (`--reader-bg`) | 默认正文兜底色 (`--reader-fg`) | 适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `default` | 原书默认 | `#F7F7F7` | `#FFFFFF` | 遵循原书 (`inherit`) | 100% 原汁原味白天阅读 |
| `sepia` | 暖纸护眼 | `#EFE6D5` | `#F4ECD8` | `#3B3126` | 长时间英文阅读护眼 |
| `soft-gray` | 柔和浅灰 | `#DFE2E5` | `#E8EAED` | `#24292E` | 降低纯白屏幕眩光 |
| `dark` | 深色夜间 | `#16181D` | `#1C1E24` | `#D8DCE3` | 夜间低光阅读 |
| `custom` | 自定义背景 | 由 `--reader-bg` 微调派生 | 用户选取 `#RRGGBB` | 按相对亮度自动选 `#1F2328` 或 `#D8DCE3` | 个性化背景 |

### 4.2 浅色系主题规则（`default` / `sepia` / `soft-gray` / 浅色 `custom`）
- **`default`**：不注入任何颜色覆盖，保留原书 100% 色彩与背景。
- **`sepia` / `soft-gray` / 浅色 `custom`**：
  - 设置 `body` 的画布底色与默认兜底文字色（当原书未显式指定文字色时生效）。
  - **不强行覆写**原书的语法高亮着色、链接色、Callout（Note/Tip/Warning）背景与边框色。
  - 若遇到写死纯白背景（`#FFFFFF`）的普通正文容器与护眼底色冲突，保持克制或仅对其做透明化处理（Callout 与代码块保留原浅底色作为区分框，在浅色主题下依然协调）。

### 4.3 深色模式可逆自适应算法（`dark` / 深色 `custom`）
当当前画布处于深色（`relativeLuminance(bg) < 0.2`）时，在章节 `load` 或主题切换时执行以下步骤，并将**所有修改前元素的原始行内样式（`style.color`、`style.backgroundColor`、`style.borderColor`）存入 `WeakMap`** 以便随时无损恢复：

1. **设置暗色基准**：
   - 给 `html` 设置 `color-scheme: dark`，给 `body` 设置 `--reader-bg` 与 `--reader-fg`（`#D8DCE3`）。
2. **暗化刺眼大面积亮块底色（Surface Softening）**：
   - 遍历容器类元素（`body, div, section, article, aside, blockquote, pre, table, thead, tbody, tr, th, td, figure, figcaption`）。
   - 读取其 `getComputedStyle(el).backgroundColor`（忽略透明 `alpha === 0`）。
   - 若背景相对亮度 `L > 0.55`（如 `#FFFFFF`、`#F5F5F5`、`#FFF8DC` 等刺眼浅底块）：
     - 保留其原有色相（Hue）与少量饱和度（如黄色 Warning 框依然带微弱暖琥珀暗调，蓝底 Note 框保留微弱冷蓝暗调），将 HSL 亮度 `Lightness` 映射压缩至 **`14% ~ 22%`** 区间。
     - 若存在刺眼浅色边框（`borderColor`），同步适度降亮以免刺眼。
3. **提亮低对比度文字（Contrast Rescue）**：
   - 对具有文本内容的可见元素，计算其 `computedColor` 与当前有效背景色（向上查找最近非透明背景，无则取画布底色 `--reader-bg`）之间的 **WCAG 2.1 对比度**。
   - 若对比度 **`< 4.5`**（例如原书 CSS 写死 `#000000`、`#333333` 或深蓝代码关键字 `#000080`）：
     - 保持其色相（Hue）与饱和度比例，仅在 HSL 空间逐步提高亮度 `L`，直到对比度达到 **`>= 4.8`**（普通正文控制在柔和的 `#D0D5DD`–`#E2E6EE` 范围，避免纯白 `#FFFFFF` 眩光）。
     - 这样技术书代码高亮的蓝/绿/紫/橙语义色在暗底上依然可辨，不会变成全白单色！
4. **插图与媒体绝对豁免**：
   - **严禁**对 `<img>`、`<svg>`、`<video>`、`<canvas>` 施加 `filter: invert(...)` 或色彩反转。
   - *已知边界说明*：极少数透明背景纯黑线稿 PNG/SVG 在深色底上可能偏暗；v1 坚持“绝不反色插图”原则，若个别技术框图极难辨认，可在 v2 评估“仅对透明小图标/线稿提供手动切换底板”开关，v1 不自动反色。
5. **无损复原（`restorePublisherStyles`）**：
   - 当用户切回 `default` 或浅色主题时，遍历 `WeakMap` 中记录过的元素，精确还原其原始 `style.color` / `style.backgroundColor` / `style.borderColor`（原无行内样式则 `removeProperty`），无需重载 `<iframe>` 即可瞬间恢复 100% 原书视觉。

---

## 5. `foliate-js` 集成、CFI 续读与事件透传 (`eventBridge.ts`)

1. **视图配置**：
   - 使用 `<foliate-view>` 并通过 `view.renderer.setAttribute('flow', 'scrolled')` 固定启用**章节连续滚动模式**。
   - 通过 `max-inline-size` / `body` `max-width` 控制居中阅读列宽，保留阅读器顶部留白与底部章末留白。
2. **章节切换体验**：
   - 当滚动到当前章节末尾或点击章末轻量“下一章 / 上一章”条、或按 `ArrowRight`/`]`、`ArrowLeft`/`[` 时，调用 `view.next()` / `view.prev()` 切换至相邻 spine 章节，并自动滚动到新章节顶部（向上切回上一章时到顶部或按 `foliate-js` 默认行为一致）。
3. **精准断点续读（CFI）**：
   - 监听 `<foliate-view>` 的 `relocate` 事件，获取 `detail.cfi`、`detail.fraction`（全书进度 `0..1`）与 `detail.tocItem`。
   - 对 `save_reading_progress` 做 **`500ms` 防抖**，同时在切换章节、返回书架（组件卸载）和窗口关闭前执行一次**立即刷新落盘（flush）**。
   - 打开书籍时若 `book.lastCfi` 非空，在 `view.open()` 完成后调用 `await view.goTo(book.lastCfi)`。
4. **焦点与事件透传 (`eventBridge.ts`)**：
   - 因为每章在 `<iframe>` 内渲染，一旦用户在正文选中文本或点击，键盘焦点就进入 `iframe.contentWindow`。
   - 在 `view` 的 `load` 事件回调中，为每个 `doc` 注册：
     - `keydown`：捕获 `Esc`、`T`、`S`、`Ctrl + =/- /0`、`[`、`]`、`ArrowLeft`/`ArrowRight`（注意：仅当非文本选区微调或未在输入框时触发章节切换）并派发/调用宿主统一快捷键处理器。
     - `mousemove`：将 `iframe` 内鼠标坐标换算加上 `iframe.getBoundingClientRect().top` 后的窗口 Y 坐标通知宿主，确保鼠标移到顶部 `48px` 热区时即便经过 `iframe` 也能稳定唤醒顶栏。
