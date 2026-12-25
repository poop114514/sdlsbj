# 神的笔记

原生 HTML / CSS / JavaScript 静态站点，通过相对路径 fetch 同仓库的 UTF-8 文本。无需构建、无需后端。GSAP 随站点提供；加载失败时仍可浏览。

界面只保留放大的「神的笔记」、学科切换、树状目录、铺满阅读区的笔记正文和翻页操作。没有首屏宣传区、右侧辅助栏、卡片外框或页脚；全屏加载画面只有「神寻找中...」和一条循环进度条，不显示百分比。

## 文件

```text
sdbj/
├── index.html       完整页面
├── styles.css       工业风、响应式布局及故障拼贴视觉
├── app.js           加载、重试、数据校验、目录、渲染及动画（带注释）
├── history.txt      历史示例数据，UTF-8 JSON 数组
├── geography.txt    地理示例数据，UTF-8 JSON 数组
├── 数据格式.md       用户提供的 readme.md 原文
└── vendor/gsap.min.js
```

用户最初提供的 history.txt 与 geography.txt 为空，因此本目录另附演示数据。所有演示条目包含 `"demo": true`，页面会在标题下显示「示例内容」。请替换为自己的笔记；正式条目可省略 `demo`。

## 本地与 GitHub Pages

在本目录运行 `python3 -m http.server 8080`，访问 `http://localhost:8080/`。也可在父目录启动服务后访问 `/sdbj/`。请使用 HTTP 开发服务；双击 HTML 的 `file://` 方式通常无法 fetch 本地文本。

把本目录内的文件一起放到 GitHub 仓库的 Pages 发布目录（仓库根目录或已配置的 docs 目录），在仓库 Settings → Pages 中选择对应的分支和目录，然后等待部署完成。也可把整个 sdbj 文件夹放在已发布仓库内，访问 `https://用户名.github.io/仓库名/sdbj/`。

路径使用 `./history.txt`、`./geography.txt`，支持 GitHub Pages 的仓库子路径。更新 txt 并推送后，等待 Pages 发布，再刷新页面。切换学科也会重新请求该学科的文本；已打开的页面不会自动轮询。

每次请求携带 `_t=时间戳-尝试次数` 并设置 `cache: "no-store"`，尽量避免浏览器及中间缓存命中。这不能跳过 GitHub Pages 发布流程，也不能绝对保证 CDN 立刻传播刚发布的内容。

## 文本格式与导航

JSON 格式遵循附带的《数据格式.md》，保留 `tittle` 的原始拼写：

- 树状导航按 `tittle_0` 分组，子节点来自 `tittle_1`；分组可折叠。
- 点击章节显示其第一篇笔记；上一篇 / 下一篇按文件数组顺序浏览全部笔记。
- `tittle_2` 显示为正文标题；地理的 `tittle_3` 显示为知识点标题。
- 不适用的字段可以省略；缺少目录层级时使用「未分类 / 单元概览」作为导航占位，缺少 `tittle_2` 时使用上一级标题。不要填写 `null` 或空标题。
- 正文使用 `content`，分项使用 `items`。历史分项可用可选 `heading` 作为小标题，地理使用 `tittle_3`。`items` 也接受字符串条目。
- `year` 作为教材标签。`subject` 如提供，须与文件学科对应。
- `highlight` 只允许原文规定的 `FF006F`、`04FFA4`、`00FFFF`、`FF9933`；这些颜色仅用于知识标记，不附加颜色含义。整体界面与页内标题使用 `#FF266F`、`#FF3B3B`、白色及中性色。
- 纯段落 `.txt` 也可读取，按原文换行展示在「文本档案 → 全部笔记」。以 `[` 或 `{` 开头的文件按 JSON 校验，避免把损坏的 JSON 当正文展示。

例如，history.txt：

```json
[
  {
    "subject": "history",
    "year": "中古",
    "tittle_0": "文化技术宗教类",
    "tittle_1": "唐朝",
    "tittle_2": "科技与文化",
    "content": "你的笔记正文。\n此处换行。",
    "items": [
      { "heading": "知识点标题", "content": "需要标记的正文。", "highlight": "FF006F" }
    ]
  }
]
```

## 请求与安全

`app.js` 中的 `loadTextFile()` 可独立提取，连同 `NoteError` 类复制到现有项目；不依赖 GSAP。页面启动逻辑在文件底部，集成自己的页面时只提取加载函数，不要直接引入依赖本页 DOM 的完整 app.js。

```js
// 将 NoteError 与 loadTextFile 的定义复制到现有 JS 后调用：
const container = document.querySelector("#your-container");
container.style.whiteSpace = "pre-wrap";
container.textContent = "神寻找中...";
try {
  container.textContent = await loadTextFile("./history.txt", {
    retries: 2,    // 最多重试 2 次，总共最多请求 3 次
    timeout: 8000  // 每次请求超时 8 秒
  });
} catch (error) {
  container.textContent = `${error.code || "UNKNOWN"} + 神寻找失败😨😭`;
}
```

每次请求会检查 `response.ok`，网络及 HTTP 错误采用 500 ms、1000 ms 退避重试；超时也会重试。无效 UTF-8、空文件、JSON 格式或结构错误会直接显示对应错误。切换学科会取消旧请求，防止迟到的结果覆盖当前学科。

HTML 声明 UTF-8，文件通过 `TextDecoder("utf-8", { fatal: true })` 解码。请将源 txt 实际保存为 UTF-8，声明不能修复原本的 GBK 文件。所有外部文本通过 `textContent` / 文本节点渲染，内容中的 HTML 不会执行。

## 动画与无障碍

首次请求期间只显示「神寻找中...」与不定进度条。请求结束后，全屏加载层向上退出，顶部导航自上方进入，侧栏用更快的指数缓动自左侧进入，侧栏层级低于顶部导航。请求失败时也会退出加载层并显示重试入口。

页面文字按 DOM 自上而下顺序逐字显现，总时长 0.5 秒。超过 8000 个字符时按阅读块渐显，避免大量字符节点拖慢页面。动画结束后恢复普通文本节点，保留复制体验。系统「减少动态效果」开启时跳过入场动画。移动端目录按钮支持展开 / 关闭，Escape 可关闭。

中文工业字形优先使用设备已有的无衬线字体，英文使用 Arial Black 与等宽字体，完全离线可用。若需要所有设备上严格一致的中文字体，可将获得授权的 WOFF2 放入项目，并自行添加 `@font-face`。
