const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");

// 最小 DOM 仅用于检查导航输出；直接运行生产函数，跳过页面事件绑定和首次请求。
class Node {
  constructor(tag) {
    this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {};
    this.style = { setProperty: (key, value) => { this.style[key] = value; } };
    this.classList = { add: name => { this.className = `${this.className || ""} ${name}`.trim(); } };
  }
  append(...nodes) {
    nodes.forEach(node => this.children.push(...(node.tag === "fragment" ? node.children : [node])));
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener() {}
}
const elements = { "#tree": new Node("nav"), "#archive-count": new Node("span") };
const context = vm.createContext({
  window: { matchMedia: () => ({ matches: true }) },
  document: {
    createElement: tag => new Node(tag),
    createDocumentFragment: () => new Node("fragment"),
    querySelector: selector => elements[selector]
  }
});
const bootstrap = source.indexOf('\ndocument.querySelectorAll(".subject").forEach');
assert.ok(bootstrap > 0);
vm.runInContext(source.slice(0, bootstrap), context);
const parse = (notes, subject = "history") => context.parseNotes(JSON.stringify(notes), subject);
const pages = notes => context.organizeNotes(parse(notes), "history");
const json = value => JSON.parse(JSON.stringify(value));
const descendants = node => [node, ...node.children.flatMap(descendants)];
const content = notes => notes.flatMap(note => note.sections ? content(note.sections) : [note.content, ...(note.items || []).map(item => typeof item === "string" ? item : item.content)]).filter(Boolean).sort();

const tree = "土壤肥力\n├─ 有机质与养分\n│  ├─ 来源\n│  └─ 流失\n└─ 水、气、热及土壤结构\n说明：需要综合判断。";

test("仅识别分支行，不将普通文字、行内符号或标题当作树", () => {
  for (const text of [tree, "根\r\n   └─ 末级", "根\n│  │  ├─ 子级"]) assert.equal(context.isTextTree(text), true);
  for (const text of ["树状图", "说明中提到 ├─ 和 └─", "普通文字\n没有分支", "根\n├ 标点", "", null]) assert.equal(context.isTextTree(text), false);
});

test("保留文字树所有字符、缩进、补充说明，HTML 仅按文本写入", () => {
  const text = tree + "\n   └─ <img src=x onerror=alert(1)>";
  const node = context.contentElement("p", "正文", text);
  assert.ok(node.className.includes("note-text-tree"));
  assert.equal(node.textContent, text);
  assert.equal(node.children.length, 0);
  assert.equal(context.contentElement("p", "正文", "普通内容").className, "正文");
});

test("荧光标记覆盖整段文字树并保留指定颜色", () => {
  const parent = new Node("section");
  context.addHighlight(parent, tree, "04FFA4");
  assert.ok(parent.children[0].className.includes("highlight-note"));
  assert.ok(parent.children[0].className.includes("note-text-tree"));
  assert.equal(parent.children[0].style["--highlight"], "#04FFA4");
  assert.equal(parent.children[0].textContent, tree);
});

test("文字树不会自动抽为专题，显式专题中的文字树仍保留", () => {
  const input = [{ tittle_1: "土壤", items: [{ tittle_3: "土壤肥力", content: tree }] }];
  const parsed = parse(input, "geography");
  const organized = context.organizeNotes(parsed, "geography");
  assert.equal(organized.length, 1);
  assert.equal(organized[0].kind, undefined);
  assert.equal(organized[0].items[0].content, tree);
  const topic = context.organizeNotes(parse([{ tittle_1: "土壤", items: [{ topic: "答题模板", content: tree, highlight: "FF9933" }] }], "geography"), "geography");
  const article = new Node("article");
  context.renderTopicSections(article, topic[0].sections);
  const nodes = descendants(article).filter(node => node.className?.includes("note-text-tree"));
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].textContent, tree);
  assert.equal(nodes[0].style["--highlight"], "#FF9933");
});

test("实际土壤肥力树状图原文通过解析与页面整理后保持完整", () => {
  const input = JSON.parse(fs.readFileSync(path.join(root, "geography.txt"), "utf8"));
  const original = input.flatMap(note => note.items || []).find(item => item.tittle_3?.includes("树状图"));
  assert.ok(original);
  assert.ok(context.isTextTree(original.content));
  const result = context.organizeNotes(parse(input, "geography"), "geography");
  const item = result.flatMap(note => note.items || []).find(item => item.tittle_3 === original.tittle_3);
  assert.equal(item.content, original.content);
  assert.ok(!Object.hasOwn(item, "tree"));
});
