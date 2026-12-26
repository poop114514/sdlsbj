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
  assert.equal(result[1].tittle_2, "灭佛");
  const section = result[1].sections[0];
  assert.equal(section.tittle_2, "灭佛原因");
  assert.equal(section.content, "独立正文");
  assert.equal(section.highlight, "FF9933");
  assert.equal(section.sourceTitle, "北朝宗教");
  assert.equal(section.tittle_1, "宗教");
  assert.equal(JSON.stringify(parsed), original);
});

test("同名 topic 合成一页，入口与同名普通章节平级且互不覆盖", () => {
  const result = pages([
    { tittle_1: "灭佛", content: "普通章节正文" },
    { tittle_1: "北朝宗教", topic: "灭佛", content: "北朝正文" },
    { tittle_1: "唐朝宗教", items: [{ topic: "灭佛", content: "唐朝正文" }] }
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].content, "普通章节正文");
  assert.deepEqual(json(result[1].sections.map(section => section.content)), ["北朝正文", "唐朝正文"]);
  context.testPages = result;
  vm.runInContext('state.notes = testPages; state.subject = "history"; buildTree();', context);
  const buttons = descendants(elements["#tree"]).filter(node => node.tag === "button");
  const topics = buttons.filter(node => node.className.includes("tree-topic"));
  assert.equal(buttons.length, 2);
  assert.equal(topics.length, 1);
  assert.deepEqual(topics.map(node => node.dataset.indices), ["1"]);
  const groups = elements["#tree"].children;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].tag, "details");
  assert.equal(groups[0].className, "tree-group");
  assert.deepEqual(groups[0].children[1].children, buttons);
  assert.equal(elements["#archive-count"].textContent, "02");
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

test("同名顶层专题与抽出分项合在一页，正文不重复", () => {
  const result = pages([{ topic: "甲", content: "甲正文", items: ["甲分项", { topic: "甲", content: "独立子项" }] }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].sections.length, 2);
  assert.deepEqual(json(result[0].sections[0].items), ["甲分项"]);
  assert.equal(result[0].sections[1].content, "独立子项");
});

test("专题连续渲染朝代标签、小标题和正文，颜色区分且不执行 HTML", () => {
  const result = pages([
    { tittle_1: "东汉", topic: "宗教", items: [
      { heading: "儒学", content: "儒学正文", highlight: "FF9933" },
      { heading: "道教", content: "<img src=x onerror=alert(1)>" }
    ] },
    { tittle_1: "唐朝", topic: "宗教", tittle_2: "唐朝：三教并行", content: "唐朝正文" },
    { tittle_1: "东汉", topic: "宗教", content: "补充正文" },
    { tittle_1: "唐朝", topic: "宗教", tittle_2: "唐朝灭佛及其影响", items: [{ heading: "原因", content: "原因正文" }] }
  ]);
  const article = new Node("article");
  context.renderTopicSections(article, result[0].sections);
  assert.equal(article.children.length, 4);
  const labels = descendants(article).filter(node => node.className === "topic-era-label");
  assert.deepEqual(labels.map(node => node.textContent), ["东汉：", "唐朝：", "东汉：", "唐朝："]);
  assert.notEqual(article.children[0].style["--era-color"], article.children[1].style["--era-color"]);
  assert.equal(article.children[0].style["--era-color"], article.children[2].style["--era-color"]);
  const nodes = descendants(article);
  assert.deepEqual(nodes.filter(node => node.tag === "strong").map(node => node.textContent), ["儒学：", "道教：", "三教并行：", "灭佛及其影响：", "原因："]);
  assert.ok(nodes.some(node => node.textContent === "<img src=x onerror=alert(1)>"));
  assert.equal(nodes.some(node => node.tag === "img"), false);
  assert.ok(nodes.some(node => node.style["--highlight"] === "#FF9933"));
});

test("顶层及分项 topic 都必须是非空字符串，历史和地理都可使用", () => {
  for (const topic of [null, "", "  ", 42, [], {}]) {
    assert.throws(() => parse([{ topic }]), error => error.code === "FORMAT");
    assert.throws(() => parse([{ items: [{ topic }] }]), error => error.code === "FORMAT");
  }
  assert.doesNotThrow(() => parse([{ tittle_1: "章节", topic: "知识点" }]));
  assert.doesNotThrow(() => parse([{ topic: "知识点" }], "geography"));
  assert.doesNotThrow(() => parse([{ items: [{ topic: "知识点" }] }], "geography"));
  const geography = parse([{ tittle_1: "大气", items: [{ tittle_3: "气温", content: "地理正文" }] }], "geography");
  assert.deepEqual(json(context.organizeNotes(geography, "geography")), json(geography));
});

test("地理答题模板抽为同一专题页，来源课时与普通知识点保留", () => {
  const input = context.parseNotes(fs.readFileSync(path.join(root, "geography.txt"), "utf8"), "geography");
  const result = context.organizeNotes(input, "geography");
  const template = result.find(page => page.topic === "答题模板");
  assert.ok(template);
  assert.equal(template.kind, "topic");
  assert.equal(template.sections.length, 3);
  assert.deepEqual(json(template.sections.map(section => section.tittle_1)), [
    "太阳对地球的影响", "大气受热过程和大气运动", "大气受热过程和大气运动"
  ]);
  assert.deepEqual(json(template.sections.map(section => section.tittle_2)), [
    "描述空间分布类题的一般方法",
    "利用大气削弱作用原理分析某地区太阳能的多寡",
    "风向判读的三步骤"
  ]);
  const solar = result.find(page => page.tittle_1 === "太阳对地球的影响");
  assert.ok(solar.items.some(item => item.tittle_3 === "太阳辐射对地球的影响"));
  assert.equal(result.filter(page => page.topic === "答题模板").length, 1);
});

test("17 条源记录生成 10 个普通页面和 1 个宗教专题，7 段正文逐条保留一次", () => {
  const input = context.parseNotes(fs.readFileSync(path.join(root, "history.txt"), "utf8"), "history");
  const result = context.organizeNotes(input, "history");
  assert.equal(input.length, 17);
  assert.equal(result.length, 11);
  assert.equal(result.filter(page => page.kind !== "topic").length, 10);
  assert.deepEqual(json(result.filter(page => page.kind === "topic").map(page => page.topic)), ["汉-唐的宗教"]);
  assert.equal(result[10].sections.length, 7);
  assert.deepEqual(json(result[10].sections.map(section => section.tittle_1)), ["两汉", "西汉", "东汉", "三国两晋南北朝", "隋朝", "唐朝", "唐朝"]);
  context.testPages = result;
  vm.runInContext('state.notes = testPages; buildTree();', context);
  const groups = elements["#tree"].children;
  assert.equal(groups.length, 1);
  const buttons = groups[0].children[1].children;
  assert.deepEqual(buttons.map(button => button.children[1].textContent), ["新石器时代", "夏朝", "商朝、西周", "春秋战国", "两汉", "西汉", "东汉", "三国两晋南北朝", "汉-唐的宗教"]);
  assert.equal(buttons.at(-1).dataset.indices, "10");
  assert.deepEqual(json(content(result)), json(content(input)));
});
