/*
 * 神的笔记 · 原生 JavaScript / GitHub Pages
 * 将 index.html、styles.css、app.js、两份 txt 和 vendor/ 一起部署即可。
 * txt 优先按 README 的 JSON 格式渲染，也兼容普通纯文本。
 */
"use strict";

const SUBJECTS = {
  history: {
    label: "历史", file: "./history.txt"
  },
  geography: {
    label: "地理", file: "./geography.txt"
  }
};
const HIGHLIGHTS = new Set(["FF006F", "04FFA4", "00FFFF", "FF9933"]);
const $ = (selector) => document.querySelector(selector);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const state = { subject: "history", notes: [], selected: 0, controller: null, request: 0, initial: true };

class NoteError extends Error {
  constructor(code, message) { super(message); this.name = "NoteError"; this.code = code; }
}

/**
 * 可直接复用的文本加载函数：初次请求 + 最多 2 次重试，合计最多 3 次。
 * 相对路径保留 GitHub Pages 的仓库子路径；本地请通过 HTTP 服务访问。
 * 时间戳 + no-store 尽量绕过缓存；GitHub Pages 的发布仍需先完成。
 */
async function loadTextFile(path, { retries = 2, timeout = 8000, signal, onRetry = () => {} } = {}) {
  // 双击 HTML 时浏览器通常禁止读取同目录 txt，直接说明本地启动方法。
  if (window.location.protocol === "file:") {
    throw new NoteError("LOCAL_FILE", "当前通过 file:// 打开页面，浏览器无法正常读取笔记文本。请在项目目录运行 python3 -m http.server 8080，然后访问 http://localhost:8080/。");
  }
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw new DOMException("请求已取消", "AbortError");
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
    try {
      // 不使用 /history.txt，否则项目型 GitHub Pages 会丢失仓库路径。
      const url = new URL(path, window.location.href);
      url.searchParams.set("_t", `${Date.now()}-${attempt}`);
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      // fetch 在 404、500 时仍会 resolve，必须显式检查 HTTP 状态。
      if (!response.ok) throw new NoteError(`HTTP ${response.status}`, `服务器返回 ${response.status} ${response.statusText}`);
      const bytes = await response.arrayBuffer();
      try {
        // 明确使用 UTF-8；文件编码错误时友好报错，避免静默显示乱码。
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
      } catch {
        throw new NoteError("UTF8", "文本不是有效的 UTF-8，请将 txt 文件另存为 UTF-8 编码。");
      }
    } catch (cause) {
      if (signal?.aborted) throw new DOMException("请求已取消", "AbortError");
      const error = timedOut ? new NoteError("TIMEOUT", "请求超时，请检查网络后重试。")
        : cause instanceof NoteError ? cause : new NoteError("NETWORK", "网络连接失败，请检查网络或本地 HTTP 服务。");
      if (attempt === retries || error.code === "UTF8") throw error;
      onRetry(attempt + 1, retries, error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
    // 指数退避：500 ms、1000 ms；切换学科时可立即取消等待。
    await new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException("请求已取消", "AbortError")); return; }
      const abort = () => { clearTimeout(wait); reject(new DOMException("请求已取消", "AbortError")); };
      const wait = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, 500 * 2 ** attempt);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }
}
// 集成到其他页面时也可直接调用 window.loadTextFile("./history.txt")。
window.loadTextFile = loadTextFile;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 保留 README 中的 tittle 拼写；严禁将 txt 内容直接写入 innerHTML。 */
function parseNotes(text, subject) {
  const trimmed = text.trim();
  if (!trimmed) throw new NoteError("EMPTY", "我去有点吓人了怎么成滚木了");
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) throw new NoteError("FORMAT", "222");
  // 普通文本也可以直接展示；JSON 开头的内容若格式错误，则明确报错。
  if (!/^[\[{]/.test(trimmed)) return [{ tittle_0: "文本档案", tittle_1: "全部笔记", tittle_2: `${SUBJECTS[subject].label}笔记`, content: text, plain: true }];
  let notes;
  try { notes = JSON.parse(trimmed); }
  catch { throw new NoteError("JSON", "txt 中的 JSON 格式有误，请检查双引号、逗号及换行转义。数据格式见《数据格式.md》。"); }
  if (!Array.isArray(notes)) throw new NoteError("FORMAT", "txt 的顶层必须是 JSON 数组 [ … ]。");
  if (!notes.length) throw new NoteError("EMPTY", "尚未收录笔记。请在数组中添加一个知识点。");
  const checkText = (item, key, index, required = false) => {
    if ((required && (typeof item[key] !== "string" || !item[key].trim())) || (item[key] !== undefined && typeof item[key] !== "string")) {
      throw new NoteError("FORMAT", `第 ${index + 1} 条笔记的 ${key} 必须是${required ? "非空" : ""}字符串。`);
    }
  };
  const checkHighlight = (item, i) => {
    if (item.highlight !== undefined && !HIGHLIGHTS.has(item.highlight)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记使用了不支持的 highlight 颜色，须与《数据格式.md》一致。`);
  };
  const checkTopic = (item, i) => {
    if (item.topic === undefined) return;
    if (!new Set(["history", "geography"]).has(subject)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记不能在当前学科使用 topic。`);
    checkText(item, "topic", i, true);
  };
  const checkTable = (item, noteIndex, itemIndex) => {
    if (item.table === undefined) return;
    const fail = detail => { throw new NoteError("FORMAT", `第 ${noteIndex + 1} 条笔记的第 ${itemIndex + 1} 个分项 table：${detail}`); };
    const table = item.table;
    if (!table || typeof table !== "object" || Array.isArray(table)) fail("必须是包含 headers 和 rows 的对象。");
    if (!Array.isArray(table.headers) || !table.headers.length || !table.headers.every(cell => typeof cell === "string")) fail("headers 必须是至少包含一列的字符串数组。");
    if (!Array.isArray(table.rows)) fail("rows 必须是二维字符串数组。");
    table.rows.forEach((row, rowIndex) => {
      if (!Array.isArray(row) || row.length !== table.headers.length) fail(`第 ${rowIndex + 1} 行的单元格数量须与表头 ${table.headers.length} 列一致。`);
      if (!row.every(cell => typeof cell === "string")) fail(`第 ${rowIndex + 1} 行的单元格必须全部是字符串。`);
    });
  };
  notes.forEach((note, i) => {
    if (!note || typeof note !== "object" || Array.isArray(note)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记必须是对象。`);
    ["tittle_0", "tittle_1", "tittle_2"].forEach(key => {
      checkText(note, key, i);
      if (note[key] !== undefined && !note[key].trim()) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 ${key} 不应为空；不适用时请省略此字段。`);
    });
    ["year", "content", "tittle_3"].forEach(key => checkText(note, key, i));
    // topic 标记独立知识点，与普通章节 tittle_1 含义不同。
    checkTopic(note, i);
    if (note.subject !== undefined && note.subject !== subject) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 subject 与当前学科不符。`);
    if (subject === "history" && note.tittle_0 !== undefined && !["文化技术宗教类", "经济与社会治理", "各类历史事件的背景影响等方面"].includes(note.tittle_0)) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记的 tittle_0 须使用《数据格式.md》规定的三个分类之一。`);
    if (subject === "history" && note.tittle_3 !== undefined) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记不应包含 tittle_3。`);
    checkHighlight(note, i);
    if (note.items !== undefined) {
      if (!Array.isArray(note.items)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 items 必须是数组。`);
      note.items.forEach((item, itemIndex) => {
        if (typeof item === "string") return;
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 items 条目必须是文本或对象。`);
        ["tittle_3", "heading", "content"].forEach(key => checkText(item, key, i));
        checkTopic(item, i);
        if (subject === "history" && item.tittle_3 !== undefined) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记的小标题请使用 heading，不使用 tittle_3。`);
        checkHighlight(item, i);
        checkTable(item, i, itemIndex);
      });
    }
    if (!["topic", "tittle_0", "tittle_1", "tittle_2", "tittle_3", "content"].some(key => note[key]?.trim()) && !note.items?.length) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记没有可展示的标题或正文。`);
  });
  return notes;
}

/** 仅抽出显式标记的知识点；同分类同名 topic 合成一页，保留各段朝代与正文。 */
function organizeNotes(notes, subject) {
  const chapters = [];
  const topics = [];
  notes.forEach(note => {
    const remaining = [];
    const extracted = [];
    (note.items || []).forEach(item => {
      if (typeof item === "string" || item.topic === undefined) { remaining.push(item); return; }
      extracted.push({
        subject, year: note.year, demo: note.demo,
        tittle_0: note.tittle_0, tittle_1: note.tittle_1,
        tittle_2: item.heading || item.topic,
        topic: item.topic, content: item.content, highlight: item.highlight, table: item.table,
        kind: "topic", sourceTitle: note.tittle_2
      });
    });
    const page = { ...note, items: remaining };
    if (note.topic !== undefined) {
      // 对象本身就是一个独立知识点时，在对象上标记；子项仍可单独抽出。
      const hasBody = Boolean(note.content?.trim() || remaining.length);
      if (hasBody || !extracted.length) topics.push({ ...page, kind: "topic" });
    } else if (!extracted.length || note.content?.trim() || note.tittle_3?.trim() || remaining.length) {
      // 所有正文都被抽走时不留下空白章节页；原本的纯标题页照常保留。
      chapters.push(page);
    }
    topics.push(...extracted);
  });
  const merged = new Map();
  topics.forEach(note => {
    // 地理答题模板跨课时合页，统一收在「知识方法」分类；历史仍按原分类分别合页。
    const group = subject === "geography" ? "知识方法" : note.tittle_0 || "未分类";
    const key = JSON.stringify([group, note.topic]);
    if (!merged.has(key)) merged.set(key, {
      subject, kind: "topic", tittle_0: group,
      topic: note.topic, tittle_2: note.topic, sections: []
    });
    merged.get(key).sections.push(note);
  });
  return [...chapters, ...merged.values()];
}

function updateSubjectUI(subject) {
  const config = SUBJECTS[subject];
  document.querySelectorAll(".subject").forEach(button => {
    const active = button.dataset.subject === subject;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  $("#archive-label").textContent = `${config.label}知识档案`;
  document.title = `${config.label}档案 / 神的笔记`;
}

function buildTree() {
  const groups = new Map();
  state.notes.forEach((note, index) => {
    const groupName = note.tittle_0 || "未分类";
    const isTopic = note.kind === "topic";
    const title = isTopic ? note.topic : note.tittle_1 || "单元概览";
    // topic 与章节都是同一分类下的叶节点，专题一页连续阅读。
    const key = `${isTopic ? "topic" : "chapter"}:${title}`;
    if (!groups.has(groupName)) groups.set(groupName, new Map());
    const chapters = groups.get(groupName);
    if (!chapters.has(key)) chapters.set(key, { title, isTopic, indices: [] });
    chapters.get(key).indices.push(index);
  });
  const fragment = document.createDocumentFragment();
  groups.forEach((chapters, name) => {
    const group = element("details", "tree-group");
    group.open = true;
    const summary = element("summary");
    const count = [...chapters.values()].reduce((total, entry) => total + entry.indices.length, 0);
    const folder = element("span", "folder-icon"); folder.setAttribute("aria-hidden", "true");
    summary.append(element("span", "tree-chevron", "⌄"), folder, element("span", "", name), element("span", "group-count", String(count).padStart(2, "0")));
    group.append(summary);
    const children = element("div", "tree-children");
    chapters.forEach(({ indices, title, isTopic }) => {
      const button = element("button", isTopic ? "tree-leaf tree-topic" : "tree-leaf");
      button.dataset.indices = indices.join(",");
      const icon = element("span", "leaf-icon", isTopic ? "◇" : "⌑"); icon.setAttribute("aria-hidden", "true");
      const label = element("span", "tree-leaf-label", title);
      if (isTopic) {
        // 来源放入悬停提示，保持与普通章节相同的单行结构和缩进。
        button.title = indices.map(index => state.notes[index].tittle_2 || title).join("\n");
      }
      button.append(icon, label);
      button.addEventListener("click", () => { selectNote(indices[0], true); closeMenu(); });
      children.append(button);
    });
    group.append(children); fragment.append(group);
  });
  $("#tree").replaceChildren(fragment);
  $("#archive-count").textContent = String(state.notes.length).padStart(2, "0");
}

/** 只识别独占一行的 Unicode 分支，普通标点及标题中的「树状图」不会触发。 */
function isTextTree(text) {
  return typeof text === "string" && /(?:^|\r?\n)[ │]*(?:├─|└─)/u.test(text);
}

/** 保留原始文本，不拆分、重排或执行节点文字；同样适用于专题内的文字树。 */
function contentElement(tag, className, text) {
  const node = element(tag, className, text);
  if (isTextTree(text)) node.classList.add("note-text-tree");
  return node;
}

function addHighlight(parent, text, color) {
  const block = contentElement("div", "highlight-note", text);
  block.style.setProperty("--highlight", `#${color}`); // 颜色已通过白名单校验。
  // 底纹跟随每行文字，避免整块阅读区域被涂满；原文及文字树缩进保持不变。
  block.replaceChildren(element("span", "highlight-ink", text));
  parent.append(block);
}

/** 只用文本节点写入单元格；分组名称按原数据重复显示，不解释 HTML 或合并标记。 */
function renderTable(parent, data, label) {
  const region = element("div", "note-table-scroll");
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", `${label}（宽表格可横向滚动）`);
  region.setAttribute("tabindex", "0");
  const table = element("table", "note-table");
  table.setAttribute("aria-label", label);
  table.style.setProperty("--table-columns", String(data.headers.length));
  const head = element("thead");
  const headerRow = element("tr");
  data.headers.forEach(text => {
    const cell = element("th", "", text);
    cell.setAttribute("scope", "col");
    headerRow.append(cell);
  });
  head.append(headerRow);
  const body = element("tbody");
  data.rows.forEach(row => {
    const line = element("tr");
    row.forEach(text => line.append(element("td", "", text)));
    body.append(line);
  });
  table.append(head, body);
  region.append(table);
  parent.append(region);
}

/** 专题来源标签使用独立的深色调色板，不改变原文 highlight 的含义。 */
function renderTopicSections(article, sections) {
  const colors = ["#245AC2", "#9C3D16", "#08776C", "#7541A1", "#8F3D65", "#696016", "#355E71"];
  const eras = new Map();
  sections.forEach((source, index) => {
    const label = source.tittle_1 || "未注明章节";
    if (!eras.has(label)) eras.set(label, colors[eras.size % colors.length]);
    const block = element("section", "topic-era-block");
    block.id = `topic-section-${index + 1}`;
    block.setAttribute("aria-label", source.tittle_2 || label);
    block.style.setProperty("--era-color", eras.get(label));
    block.append(element("h2", "topic-era-label", `${label}：`));
    // 某些来源页只用「原因 / 影响」作分项标题，需保留其事件名以免失去语境。
    if (source.items?.length && source.tittle_2 && source.tittle_2 !== source.topic && !source.tittle_2.startsWith(`${label}：`)) {
      const context = source.tittle_2.startsWith(label) ? source.tittle_2.slice(label.length) : source.tittle_2;
      if (context) block.append(element("strong", "topic-point-heading", `${context}：`));
    }
    const appendPoint = (item, heading) => {
      const line = element("p", "topic-line");
      if (heading) line.append(element("strong", "topic-point-heading", `${heading}：`));
      if (item.content) {
        const text = contentElement("span", "topic-point-content", item.content);
        if (item.highlight) {
          text.classList.add("has-highlight");
          text.style.setProperty("--highlight", `#${item.highlight}`);
        }
        line.append(text);
      }
      block.append(line);
      if (item.table) renderTable(block, item.table, heading || source.topic || "笔记表格");
    };
    if (source.content || !source.items?.length) {
      // 只去掉已单独显示的朝代前缀；笔记正文始终通过文本节点输出。
      const prefix = `${label}：`;
      const heading = (source.tittle_2 || "").startsWith(prefix) ? source.tittle_2.slice(prefix.length) : source.tittle_2;
      appendPoint(source, heading === source.topic ? "" : heading);
    }
    (source.items || []).forEach(raw => {
      const item = typeof raw === "string" ? { content: raw } : raw;
      appendPoint(item, item.heading);
    });
    article.append(block);
  });
}

function renderNote(note) {
  const article = $("#note-content");
  const config = SUBJECTS[state.subject];
  const isTopic = note.kind === "topic";
  article.classList.toggle("is-topic", isTopic);
  const titleRow = element("header", "note-title-row");
  const chapter = note.tittle_1;
  const title = element("h1", "", note.tittle_2 || note.topic || chapter || note.tittle_0 || `${config.label}笔记`); title.id = "note-title";
  const meta = element("div", "note-meta mono");
  const year = note.sections ? [...new Set(note.sections.map(section => section.year).filter(Boolean))].join(" / ") : note.year;
  if (year) meta.append(element("span", "note-badge", year));
  if (isTopic) meta.append(element("span", "topic-badge", `专题 / ${note.topic}`));
  meta.append(element("span", "", [note.tittle_0, chapter].filter(Boolean).join(" / ")));
  if (note.sourceTitle) meta.append(element("span", "", `来源：${note.sourceTitle}`));
  if (note.demo === true || note.sections?.some(section => section.demo === true)) meta.append(element("span", "demo-badge", "示例内容"));
  titleRow.append(title, meta);
  article.replaceChildren(titleRow);
  if (isTopic) renderTopicSections(article, note.sections);
  if (note.content) {
    if (note.highlight) addHighlight(article, note.content, note.highlight);
    else article.append(contentElement("p", note.plain ? "plain-text" : "note-intro", note.content));
  }
  if (note.tittle_3) {
    const heading = element("h2", "", note.tittle_3); heading.id = "knowledge-heading";
    article.append(heading);
  }
  (note.items || []).forEach((rawItem, i) => {
    const item = typeof rawItem === "string" ? { content: rawItem } : rawItem;
    const section = element("section", "note-item"); section.id = `knowledge-${i + 1}`;
    const headingText = item.tittle_3 || item.heading;
    if (headingText) {
      const heading = element("div", "note-item-heading");
      heading.append(element("span", "note-item-number", String(i + 1).padStart(2, "0")), element("h2", "", headingText));
      section.append(heading);
    }
    if (item.content) {
      if (item.highlight) addHighlight(section, item.content, item.highlight);
      else section.append(contentElement("p", "", item.content));
    }
    if (item.table) renderTable(section, item.table, headingText || `表格 ${i + 1}`);
    article.append(section);
  });
  $("#note-pagination").hidden = state.notes.length <= 1;
  $("#page-number").textContent = `${String(state.selected + 1).padStart(2, "0")} / ${String(state.notes.length).padStart(2, "0")}`;
  $("#previous-note").disabled = state.selected === 0;
  $("#next-note").disabled = state.selected === state.notes.length - 1;
}

function selectNote(index, scroll = false, animate = true) {
  state.selected = Math.max(0, Math.min(index, state.notes.length - 1));
  document.querySelectorAll(".tree-leaf").forEach(button => {
    const active = button.dataset.indices.split(",").map(Number).includes(state.selected);
    button.classList.toggle("is-active", active);
    if (active) { button.setAttribute("aria-current", "page"); button.closest("details").open = true; }
    else button.removeAttribute("aria-current");
  });
  renderNote(state.notes[state.selected]);
  const url = new URL(window.location.href);
  url.searchParams.set("subject", state.subject);
  url.searchParams.set("note", String(state.selected + 1));
  url.hash = "";
  window.history.replaceState(null, "", url);
  if (scroll) $("#note-content").scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "start" });
  if (animate) revealText([$("#note-content")]);
}

/**
 * 逐字由上到下显示；总时长固定在 0.5s 内，不随笔记长度增长。
 * aria-label 保留原文供读屏器使用。结束后还原文本节点，方便选择和复制。
 * 长文按阅读块渐显，避免生成数万个 span 导致页面卡顿。
 */
function revealText(roots, delay = 0) {
  if (!window.gsap || reducedMotion.matches) return;
  const texts = roots.flatMap(root => [...root.querySelectorAll("h1,h2,h3,p,.highlight-note,th,td")]);
  const total = texts.reduce((sum, node) => sum + node.textContent.length, 0);
  if (total > 8000) {
    gsap.fromTo(texts, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: .15, stagger: { amount: .35 }, delay, clearProps: "opacity,transform" });
    return;
  }
  const chars = [];
  const originals = [];
  texts.forEach(node => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(textNode => {
      const fragment = document.createDocumentFragment();
      const label = element("span", "reveal-text");
      label.setAttribute("aria-label", textNode.textContent);
      Array.from(textNode.textContent).forEach(char => {
        const span = element("span", "reveal-char", char);
        span.setAttribute("aria-hidden", "true");
        label.append(span); chars.push(span);
      });
      fragment.append(label);
      originals.push({ label, text: textNode.textContent });
      textNode.replaceWith(fragment);
    });
  });
  if (!chars.length) return;
  gsap.fromTo(chars, { opacity: 0 }, {
    opacity: 1, duration: .08, stagger: { amount: .42, from: "start" }, delay,
    onComplete: () => originals.forEach(({ label, text }) => { if (label.isConnected) label.replaceWith(document.createTextNode(text)); })
  });
}

function finishBoot() {
  if (!state.initial) return;
  state.initial = false;
  const boot = $("#boot");
  const hideBoot = () => { boot.hidden = true; document.body.classList.remove("is-booting"); };
  if (!window.gsap || reducedMotion.matches) { hideBoot(); return; }
  const timeline = gsap.timeline();
  timeline.to(boot, { yPercent: -100, duration: .9, ease: "power4.inOut", onComplete: hideBoot }, 0)
    .fromTo("#topbar", { yPercent: -105 }, { yPercent: 0, duration: .8, ease: "power3.out", clearProps: "transform" }, .28);
  // 树状目录位于 navbar 下层；更短时长、更陡的缓动形成更快的入场。
  if (window.innerWidth > 650) timeline.fromTo("#sidebar", { xPercent: -110 }, { xPercent: 0, duration: .64, ease: "expo.out", clearProps: "transform" }, .4);
  revealText([$("#note-content")], .62);
}

async function loadSubject(subject, initialIndex = 0) {
  state.controller?.abort();
  const controller = new AbortController(); state.controller = controller;
  const request = ++state.request;
  state.subject = subject;
  updateSubjectUI(subject);
  $("#load-status").textContent = "神寻找中...";
  $("#load-status").classList.remove("sr-only");
  $("#note-content").setAttribute("aria-busy", "true");
  $("#note-content").hidden = true;
  $("#error-panel").hidden = true;
  $("#note-pagination").hidden = true;
  $("#archive-count").textContent = "—";
  $("#tree").replaceChildren(element("p", "tree-loading", "神寻找中..."));
  try {
    const text = await loadTextFile(SUBJECTS[subject].file, {
      signal: controller.signal,
      onRetry: (number, max, error) => {
        if (request === state.request) $("#load-status").textContent = `神寻找中... 第 ${number}/${max} 次重试 · ${error.code}`;
      }
    });
    if (request !== state.request) return;
    state.notes = organizeNotes(parseNotes(text, subject), subject);
    buildTree();
    $("#note-content").hidden = false;
    selectNote(initialIndex, false, !state.initial);
    $("#load-status").textContent = `已载入 ${state.notes.length} 篇笔记`;
  } catch (error) {
    if (request !== state.request || error.name === "AbortError") return;
    const code = error.code || "UNKNOWN";
    $("#load-status").textContent = `${code} + 神寻找失败😨😭`;
    $("#error-title").textContent = `${code} + 神寻找失败😨😭`;
    $("#error-message").textContent = `${error.message}\n请确认 ${SUBJECTS[subject].file} ，`;
    $("#error-panel").hidden = false;
    $("#archive-count").textContent = "00";
    $("#tree").replaceChildren(element("p", "tree-loading", "档案=滚木"));
  } finally {
    if (request === state.request) {
      $("#note-content").setAttribute("aria-busy", "false");
      $("#load-status").classList.add("sr-only");
      finishBoot(); // 失败也退出全屏加载，确保错误与重试按钮可见。
    }
  }
}

function closeMenu() {
  $("#sidebar").classList.remove("is-open");
  $("#menu-button").setAttribute("aria-expanded", "false");
  $("#menu-button").setAttribute("aria-label", "打开知识目录");
}
document.querySelectorAll(".subject").forEach(button => button.addEventListener("click", () => {
  closeMenu(); window.scrollTo({ top: 0, behavior: "instant" }); loadSubject(button.dataset.subject);
}));
$("#retry-button").addEventListener("click", () => loadSubject(state.subject, state.selected));
$("#previous-note").addEventListener("click", () => selectNote(state.selected - 1, true));
$("#next-note").addEventListener("click", () => selectNote(state.selected + 1, true));
$("#menu-button").addEventListener("click", () => {
  const open = $("#sidebar").classList.toggle("is-open");
  $("#menu-button").setAttribute("aria-expanded", String(open));
  $("#menu-button").setAttribute("aria-label", open ? "关闭知识目录" : "打开知识目录");
});
document.addEventListener("keydown", event => { if (event.key === "Escape") closeMenu(); });
$("#main").addEventListener("click", closeMenu);
const query = new URLSearchParams(window.location.search);
const initialSubject = Object.hasOwn(SUBJECTS, query.get("subject")) ? query.get("subject") : "history";
const initialNote = Math.max(0, (parseInt(query.get("note"), 10) || 1) - 1);
loadSubject(initialSubject, initialNote);
