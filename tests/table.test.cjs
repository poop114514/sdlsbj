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

const table = { headers: ["分层", "特点"], rows: [["对流层", "天气多变\n水汽集中"], ["平流层", "平流运动为主"]] };
const geography = value => parse([{ tittle_1: "大气", items: [{ tittle_3: "垂直分层", table: value }] }], "geography");

test("表格分项无需 content，保留数据与地理导航层级", () => {
  const notes = geography(table);
  assert.deepEqual(json(notes[0].items[0].table), table);
  assert.deepEqual(json(context.organizeNotes(notes, "geography")), json(notes));
  assert.doesNotThrow(() => geography({ headers: ["仅表头"], rows: [] }));
  assert.doesNotThrow(() => geography({ headers: [""], rows: [[""]] }));
});

test("拒绝非法表格结构、非字符串单元格和行列数错误并指出位置", () => {
  for (const value of [null, [], "表格", {}, { headers: [], rows: [] },
    { headers: [1], rows: [] }, { headers: ["列"], rows: null },
    { headers: ["列"], rows: ["文本"] }, { headers: ["列"], rows: [[1]] },
    { headers: ["列"], rows: [[null]] }, { headers: ["列"], rows: [[{}]] },
    { headers: ["列"], rows: [[]] }, { headers: ["列"], rows: [["甲", "乙"]] }]) {
    assert.throws(() => geography(value), error => error.code === "FORMAT" && error.message.includes("第 1 条笔记的第 1 个分项 table"));
  }
  assert.throws(() => geography({ headers: ["列"], rows: [["合法"], []] }), error => error.message.includes("第 2 行"));
});

test("生成语义化表头与单元格，保留换行及重复分组，HTML 仅作文本", () => {
  const data = { headers: ["<b>组</b>", "说明"], rows: [["分组", "<img src=x onerror=alert(1)>"], ["分组", "中文\n下一行"]] };
  const parent = new Node("section");
  context.renderTable(parent, data, "表格标题");
  const nodes = descendants(parent);
  assert.equal(nodes.filter(node => node.tag === "table").length, 1);
  assert.equal(nodes.filter(node => node.tag === "thead").length, 1);
  assert.equal(nodes.filter(node => node.tag === "tbody").length, 1);
  const headers = nodes.filter(node => node.tag === "th");
  assert.deepEqual(headers.map(node => node.textContent), data.headers);
  assert.ok(headers.every(node => node.attributes.scope === "col"));
  assert.deepEqual(nodes.filter(node => node.tag === "td").map(node => node.textContent), data.rows.flat());
  assert.equal(nodes.some(node => node.tag === "img" || node.tag === "b"), false);
  assert.equal(parent.children[0].attributes.tabindex, "0");
  assert.equal(parent.children[0].attributes.role, "region");
});

test("专题抽出及合页保留表格，表格正文仅渲染一次", () => {
  const result = pages([{ tittle_1: "两汉", items: [{ topic: "独立知识点", table }] }]);
  assert.equal(result.length, 1);
  assert.deepEqual(json(result[0].sections[0].table), table);
  const article = new Node("article");
  context.renderTopicSections(article, result[0].sections);
  assert.equal(descendants(article).filter(node => node.tag === "table").length, 1);
});

test("现有地理笔记所有表格通过校验并保留", () => {
  const input = JSON.parse(fs.readFileSync(path.join(root, "geography.txt"), "utf8"));
  const notes = parse(input, "geography");
  const tables = notes.flatMap(note => note.items || []).filter(item => item.table).map(item => item.table);
  assert.ok(tables.length >= 4);
  assert.deepEqual(json(tables), input.flatMap(note => note.items || []).filter(item => item.table).map(item => item.table));
});
