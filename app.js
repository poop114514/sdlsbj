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
  notes.forEach((note, i) => {
    if (!note || typeof note !== "object" || Array.isArray(note)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记必须是对象。`);
    ["tittle_0", "tittle_1", "tittle_2"].forEach(key => {
      checkText(note, key, i);
      if (note[key] !== undefined && !note[key].trim()) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 ${key} 不应为空；不适用时请省略此字段。`);
    });
    ["year", "content", "tittle_3"].forEach(key => checkText(note, key, i));
    if (note.subject !== undefined && note.subject !== subject) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 subject 与当前学科不符。`);
    if (subject === "history" && note.tittle_0 !== undefined && !["文化技术宗教类", "经济与社会治理", "各类历史事件的背景影响等方面"].includes(note.tittle_0)) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记的 tittle_0 须使用《数据格式.md》规定的三个分类之一。`);
    if (subject === "history" && note.tittle_3 !== undefined) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记不应包含 tittle_3。`);
    checkHighlight(note, i);
    if (note.items !== undefined) {
      if (!Array.isArray(note.items)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 items 必须是数组。`);
      note.items.forEach(item => {
        if (typeof item === "string") return;
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记的 items 条目必须是文本或对象。`);
        ["tittle_3", "heading", "content"].forEach(key => checkText(item, key, i));
        if (subject === "history" && item.tittle_3 !== undefined) throw new NoteError("FORMAT", `第 ${i + 1} 条历史笔记的小标题请使用 heading，不使用 tittle_3。`);
        checkHighlight(item, i);
      });
    }
    if (!["tittle_0", "tittle_1", "tittle_2", "tittle_3", "content"].some(key => note[key]?.trim()) && !note.items?.length) throw new NoteError("FORMAT", `第 ${i + 1} 条笔记没有可展示的标题或正文。`);
  });
  return notes;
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
    const chapterName = note.tittle_1 || "单元概览";
    if (!groups.has(groupName)) groups.set(groupName, new Map());
    const chapters = groups.get(groupName);
    if (!chapters.has(chapterName)) chapters.set(chapterName, []);
    chapters.get(chapterName).push(index);
  });
  const fragment = document.createDocumentFragment();
  groups.forEach((chapters, name) => {
    const group = element("details", "tree-group");
    group.open = true;
    const summary = element("summary");
    const count = [...chapters.values()].reduce((total, pages) => total + pages.length, 0);
    const folder = element("span", "folder-icon"); folder.setAttribute("aria-hidden", "true");
    summary.append(element("span", "tree-chevron", "⌄"), folder, element("span", "", name), element("span", "group-count", String(count).padStart(2, "0")));
    group.append(summary);
    const children = element("div", "tree-children");
    chapters.forEach((indices, chapter) => {
      const button = element("button", "tree-leaf");
      button.dataset.indices = indices.join(",");
      const icon = element("span", "leaf-icon", "⌑"); icon.setAttribute("aria-hidden", "true");
      button.append(icon, element("span", "", chapter));
      button.addEventListener("click", () => { selectNote(indices[0], true); closeMenu(); });
      children.append(button);
    });
    group.append(children); fragment.append(group);
  });
  $("#tree").replaceChildren(fragment);
  $("#archive-count").textContent = String(state.notes.length).padStart(2, "0");
}

function addHighlight(parent, text, color) {
  const block = element("div", "highlight-note");
  block.style.setProperty("--highlight", `#${color}`); // 颜色已通过白名单校验。
  block.textContent = text;
  parent.append(block);
}

function renderNote(note) {
  const article = $("#note-content");
  const config = SUBJECTS[state.subject];
  const titleRow = element("header", "note-title-row");
  const title = element("h1", "", note.tittle_2 || note.tittle_1 || note.tittle_0 || `${config.label}笔记`); title.id = "note-title";
  const meta = element("div", "note-meta mono");
  if (note.year) meta.append(element("span", "note-badge", note.year));
  meta.append(element("span", "", [note.tittle_0, note.tittle_1].filter(Boolean).join(" / ")));
  if (note.demo === true) meta.append(element("span", "demo-badge", "示例内容"));
  titleRow.append(title, meta);
  article.replaceChildren(titleRow);
  if (note.content) {
    if (note.highlight) addHighlight(article, note.content, note.highlight);
    else article.append(element("p", note.plain ? "plain-text" : "note-intro", note.content));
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
      else section.append(element("p", "", item.content));
    }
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
  const texts = roots.flatMap(root => [...root.querySelectorAll("h1,h2,h3,p,.highlight-note")]);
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
    state.notes = parseNotes(text, subject);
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
