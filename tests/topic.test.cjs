const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");

// 最小 DOM 仅用于检查导航输出；直接运行生产函数，跳过页面事件绑定和首次请求。
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; }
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

test("仅抽出已标记分项，保留原正文、普通分项、来源和荧光标记", () => {
  const input = [{
    year: "中古", tittle_1: "宗教", tittle_2: "北朝宗教", content: "章节正文",
    items: ["普通分项", { heading: "灭佛原因", topic: "灭佛", content: "独立正文", highlight: "FF9933" }]
  }];
  const parsed = parse(input);
  const original = JSON.stringify(parsed);
  const result = context.organizeNotes(parsed, "history");
  assert.equal(result.length, 2);
  assert.equal(result[0].content, "章节正文");
  assert.deepEqual(json(result[0].items), ["普通分项"]);
  assert.equal(result[1].kind, "topic");
  assert.equal(result[1].tittle_2, "灭佛原因");
  assert.equal(result[1].content, "独立正文");
  assert.equal(result[1].highlight, "FF9933");
  assert.equal(result[1].sourceTitle, "北朝宗教");
  assert.equal(result[1].tittle_1, "宗教");
  assert.equal(JSON.stringify(parsed), original);
});

test("同名 topic 保留独立正文，入口与同名普通章节平级且互不覆盖", () => {
  const result = pages([
    { tittle_1: "灭佛", content: "普通章节正文" },
    { tittle_1: "北朝宗教", topic: "灭佛", content: "北朝正文" },
    { tittle_1: "唐朝宗教", items: [{ topic: "灭佛", content: "唐朝正文" }] }
  ]);
  assert.deepEqual(json(result.map(page => page.content)), ["普通章节正文", "北朝正文", "唐朝正文"]);
  context.testPages = result;
  vm.runInContext('state.notes = testPages; state.subject = "history"; buildTree();', context);
  const buttons = descendants(elements["#tree"]).filter(node => node.tag === "button");
  const topics = buttons.filter(node => node.className.includes("tree-topic"));
  assert.equal(buttons.length, 2);
  assert.equal(topics.length, 1);
  assert.deepEqual(topics.map(node => node.dataset.indices), ["1,2"]);
  const groups = elements["#tree"].children;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].tag, "details");
  assert.equal(groups[0].className, "tree-group");
  assert.deepEqual(groups[0].children[1].children, buttons);
  assert.equal(elements["#archive-count"].textContent, "03");
});

test("不同分类的 topic 各归原分类，不额外生成专题分组", () => {
  const result = pages([
    { tittle_0: "文化技术宗教类", topic: "同名专题", content: "文化正文" },
    { tittle_0: "经济与社会治理", topic: "同名专题", content: "经济正文" }
  ]);
  context.testPages = result;
  vm.runInContext('state.notes = testPages; buildTree();', context);
  const groups = elements["#tree"].children;
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.children[0].children[2].textContent), ["文化技术宗教类", "经济与社会治理"]);
  assert.deepEqual(groups.map(group => group.children[1].children[0].dataset.indices), ["0", "1"]);
});

test("不根据荧光颜色或知识点名称推测红字 topic", () => {
  const result = pages([{ tittle_1: "唐朝", items: [{ heading: "灭佛", content: "原正文", highlight: "FF006F" }] }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, undefined);
  assert.equal(result[0].items[0].content, "原正文");
});

test("内容全部抽出后不留下空白页，未标记的纯标题页照常保留", () => {
  const result = pages([
    { tittle_2: "原页", items: [{ topic: "甲", content: "甲正文" }, { topic: "乙", content: "乙正文" }] },
    { tittle_1: "纯标题页" }
  ]);
  assert.equal(result.length, 3);
  assert.equal(result[0].tittle_1, "纯标题页");
  assert.deepEqual(json(result.slice(1).map(page => page.topic)), ["甲", "乙"]);
});

test("顶层知识点与单独标记的子项分别列出，没有重复正文", () => {
  const result = pages([{ topic: "甲", content: "甲正文", items: ["甲分项", { topic: "甲", content: "独立子项" }] }]);
  assert.equal(result.length, 2);
  assert.deepEqual(json(result[0].items), ["甲分项"]);
  assert.equal(result[1].content, "独立子项");
});

test("顶层及分项 topic 都必须是非空历史字段，章节名可与之不同", () => {
  for (const topic of [null, "", "  ", 42, [], {}]) {
    assert.throws(() => parse([{ topic }]), error => error.code === "FORMAT");
    assert.throws(() => parse([{ items: [{ topic }] }]), error => error.code === "FORMAT");
  }
  assert.doesNotThrow(() => parse([{ tittle_1: "章节", topic: "知识点" }]));
  assert.throws(() => parse([{ topic: "知识点" }], "geography"), error => error.code === "FORMAT");
  assert.throws(() => parse([{ items: [{ topic: "知识点" }] }], "geography"), error => error.code === "FORMAT");
  const geography = parse([{ tittle_1: "大气", items: [{ tittle_3: "气温", content: "地理正文" }] }], "geography");
  assert.deepEqual(json(context.organizeNotes(geography, "geography")), json(geography));
});

test("实际历史数据保留 17 页，红字宗教专题与朝代入口平级，正文逐条保留一次", () => {
  const input = context.parseNotes(fs.readFileSync(path.join(root, "history.txt"), "utf8"), "history");
  const result = context.organizeNotes(input, "history");
  assert.equal(input.length, 17);
  assert.equal(result.length, 17);
  assert.equal(result.filter(page => page.kind !== "topic").length, 10);
  assert.deepEqual(json(result.filter(page => page.kind === "topic").map(page => page.topic)), Array(7).fill("汉-唐的宗教"));
  context.testPages = result;
  vm.runInContext('state.notes = testPages; buildTree();', context);
  const groups = elements["#tree"].children;
  assert.equal(groups.length, 1);
  const buttons = groups[0].children[1].children;
  assert.deepEqual(buttons.map(button => button.children[1].textContent), ["新石器时代", "夏朝", "商朝、西周", "春秋战国", "两汉", "西汉", "东汉", "三国两晋南北朝", "汉-唐的宗教"]);
  assert.equal(buttons.at(-1).dataset.indices, "10,11,12,13,14,15,16");
  const content = notes => notes.flatMap(note => [note.content, ...(note.items || []).map(item => typeof item === "string" ? item : item.content)]).filter(Boolean).sort();
  assert.deepEqual(json(content(result)), json(content(input)));
});
