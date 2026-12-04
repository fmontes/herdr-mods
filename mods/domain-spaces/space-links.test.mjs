import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as domains from "./domains.js";
import * as names from "./agent-aliases.js";
import * as sidebar from "./sidebar-model.js";

function element(type) {
  const node = { type, kids: [], events: {}, styles: {} };
  let el;
  el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "when" && args[0]) args[1](el);
      else if (key === "child") node.kids.push(args[0]);
      else if (key === "children") node.kids.push(...args[0]);
      else if (key === "href") node.url = args[0];
      else if (key === "id") node.idValue = args[0];
      else if (key === "on_click") node.events.click = args[0];
      else if (["h", "bottom", "bg", "text_color"].includes(key)) node.styles[key] = args[0];
      else if (key.startsWith("on_mouse_")) node.events[`${key}:${args[0]}`] = args[1];
      return el;
    };
  } });
  return el;
}

function find(node, type) {
  if (node?.type === type || node?.idValue === type) return node;
  for (const child of node?.kids ?? []) { const match = find(child, type); if (match) return match; }
}

const texts = node => typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts);

function fixture(spaces = [], aliases = {}, domainConfig, creation = {}) {
  const actions = [], overlays = [], notices = [];
  const store = { [domains.DOMAIN_KEY]: domainConfig };
  const graphic = type => source => { const el = element(type); el.source = source; return el; };
  const context = {
    ...domains, ...names, ...sidebar, View: class {}, spaces: () => spaces, machines: () => [], run: (...args) => actions.push(args),
    shared: key => key === names.AGENT_ALIASES_KEY ? aliases : store[key], localStorage: { setItem() {} },
    setShared: (key, value) => { store[key] = value; },
    exec: creation.exec, notify: notice => notices.push(notice),
    openOverlay: options => overlays.push(options),
    div: () => element("div"), svg: graphic("svg"), image: graphic("image"),
    h_flex: () => element("h_flex"), v_flex: () => element("v_flex"), Link: { new: () => element("Link") },
    Button: { new: id => { const node = element("Button"); node.idValue = id; return node; } },
  };
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class Spaces", "class Spaces").replace(/^export /gm, "");
  const Spaces = runInNewContext(`${source}\nSpaces`, context);
  const panel = new Spaces();
  const agentModel = sidebar.agentTree([], []);
  Object.assign(panel, { pressed: null, prs: { get: () => null }, domainFolded: new Set(), treeFolded: new Set(), domainFoldedReady: true, agentOrder: [], agentsBySpace: agentModel.bySpace, agentModel, subOpen: {}, machines: [], reconnecting: {}, shown: new Set(spaces.map(s => s.id)), machineScroll: { scroll_to_item() {} } });
  return { panel, actions, overlays, notices,
    domainState: (machine = null) => domains.domainState(store[domains.domainKey(machine)]),
    setDomainState: (value, machine = null) => { store[domains.domainKey(machine)] = value; } };
}

test("domain plus creates the exact new local space in that domain without toggling the header", async () => {
  const rows = [{ w: { id: "old", name: "personal/Notes" }, i: 0 }];
  const commands = [], tasks = [];
  const f = fixture(rows.map(r => r.w), {}, undefined, { exec: async (...args) => {
    commands.push(args);
    return { code: 0, stdout: JSON.stringify({ space: "new-space", tab: "new-tab" }) };
  } });
  const key = JSON.stringify([null, "personal"]);
  f.panel.domainFolded.add(key);
  const view = { kids: f.panel.domainRows(rows, {}, false, null) };
  const button = find(view, "domain-add-local-personal");
  assert.ok(button);
  let stopped = false;
  const cx = { notify() {}, stop_propagation() { stopped = true; }, spawn(task) { tasks.push(task(cx)); } };
  button.events.click({}, cx);
  assert.ok(stopped);
  assert.equal(f.panel.domainFolded.has(key), true);
  await tasks[0];
  assert.equal(commands[0][0], "herdr-app");
  assert.deepEqual(JSON.parse(commands[0][1][2]), { machine: "", focus: false });
  assert.equal(f.domainState().spaces["new-space"], "personal");
  assert.equal(f.domainState().spaces.old, undefined);
  assert.deepEqual(f.domainState().repos, {});
  assert.equal(f.panel.domainFolded.has(key), false);
  assert.equal(f.panel.shown.has("new-space"), true);
  assert.equal(f.actions[0][0], "space.select");
  assert.equal(f.actions[0][1].id, "new-space");
});

test("domain creation keeps the selected machine and latest assignments and ignores repeated clicks in flight", async () => {
  let complete;
  const commands = [], tasks = [];
  const f = fixture([], {}, undefined, { exec: (...args) => {
    commands.push(args);
    return new Promise(resolve => { complete = resolve; });
  } });
  const cx = { notify() {}, spawn(task) { tasks.push(task(cx)); } };
  f.panel.newDomainSpace({ id: "work" }, "remote", cx);
  f.panel.newDomainSpace({ id: "work" }, "remote", cx);
  assert.equal(commands.length, 1);
  assert.deepEqual(JSON.parse(commands[0][1][2]), { machine: "remote", focus: false });
  f.setDomainState(domains.assignDomain(domains.domainState(), { w: { id: "remote/elsewhere" } }, "business"), "remote");
  complete({ code: 0, stdout: JSON.stringify({ space: "remote/new-space" }) });
  await tasks[0];
  assert.equal(f.domainState("remote").spaces["remote/new-space"], "work");
  assert.equal(f.domainState("remote").spaces["remote/elsewhere"], "business");
  assert.equal(f.domainState().spaces["remote/new-space"], undefined);
  assert.equal(f.panel.creatingSpaces.size, 0);
});

test("failed space creation leaves assignments and focus unchanged and permits retry", async () => {
  const tasks = [];
  let succeeds = false;
  const f = fixture([], {}, undefined, { exec: async () => succeeds
    ? { code: 0, stdout: JSON.stringify({ space: "created" }) }
    : { code: 1, stderr: "Computer unavailable" } });
  const cx = { notify() {}, spawn(task) { tasks.push(task(cx)); } };
  f.panel.newDomainSpace({ id: "work" }, "remote", cx);
  await tasks[0];
  assert.deepEqual(f.domainState("remote").spaces, {});
  assert.equal(f.actions.length, 0);
  assert.match(f.notices[0].body, /Computer unavailable/);
  assert.equal(f.panel.creatingSpaces.size, 0);
  succeeds = true;
  f.panel.newDomainSpace({ id: "work" }, "remote", cx);
  await tasks[1];
  assert.equal(f.domainState("remote").spaces.created, "work");
});

test("a domain removed during space creation safely falls back to Ungrouped", async () => {
  const tasks = [];
  const f = fixture([], {}, domains.removeDomain(domains.domainState(), "work"), { exec: async () => ({ code: 0, stdout: '{"space":"created"}' }) });
  const cx = { notify() {}, spawn(task) { tasks.push(task(cx)); } };
  f.panel.newDomainSpace({ id: "work" }, null, cx);
  await tasks[0];
  assert.equal(f.domainState().spaces.created, "other");
});

test("a worktree PR is a native browser link and its press does not select or drag the space", () => {
  const w = { id: "worktree", name: "Feature", active: false };
  const g = { branch: "feature", linked: true, name: "repo", ahead: 0, behind: 0 };
  const pr = { number: 42, url: "https://github.com/org/repo/pull/42", title: "Feature" };
  const { panel, actions } = fixture([w]);
  panel.prs = { get: () => pr };
  const row = panel.row({ w, i: 0, g, tree: "└─" }, {});
  const link = find(row, "Link");
  assert.equal(link.url, pr.url);
  assert.ok(link.kids.includes("#42"));
  let stopped = false;
  const cx = { stop_propagation() { stopped = true; }, notify() {} };
  find(row, "space-pr-help-worktree").events["on_mouse_down:left"]({}, cx);
  row.events["on_mouse_up:left"]({}, cx);
  assert.ok(stopped);
  assert.equal(panel.pressed, null);
  assert.equal(actions.length, 0);
  row.events["on_mouse_down:left"]({}, cx);
  row.events["on_mouse_up:left"]({}, cx);
  assert.equal(actions[0][0], "space.select");
  assert.equal(actions[0][1].id, w.id);
});

test("boxed domains still reveal the exact active row and preserve agent order when folded", () => {
  const rows = [
    { w: { id: "root", name: "dot/Core" }, i: 0, folder: "/dotcms/core" },
    { w: { id: "tree", name: "dot/Feature" }, i: 1, folder: "/tree", tree: "└─" },
    { w: { id: "biz", name: "biz/App", active: true }, i: 2, folder: "/business/app" },
  ];
  const { panel } = fixture(rows.map(r => r.w));
  for (const r of rows) panel.agentsBySpace.set(r.w.id, [{ address: `agent-${r.w.id}`, title: "Task", status: "idle" }]);
  const items = panel.domainRows(rows, {}, false, null);
  assert.ok(find(items[panel.domainAt], "space-biz"));
  assert.deepEqual([...panel.agentOrder], ["agent-root", "agent-tree", "agent-biz"]);
  find(items[0], "domain-local-work").events.click({}, { notify() {} });
  panel.agentOrder = [];
  const folded = panel.domainRows(rows, {}, false, null);
  assert.ok(find(folded[panel.domainAt], "space-biz"));
  assert.ok(texts({ kids: folded }).includes("2 spaces"));
  assert.deepEqual([...panel.agentOrder], ["agent-biz"]);
  assert.equal(folded.some(el => find(el, "space-root")), false);
});

test("focusing another agent or background child unfolds its domain while manual folding survives redraws", () => {
  const rows = [
    { w: { id: "work", name: "dot/Core", active: true }, i: 0, folder: "/dotcms/core" },
    { w: { id: "biz", name: "biz/App" }, i: 1, folder: "/business/app" },
  ];
  const { panel } = fixture(rows.map(r => r.w));
  panel.agentModel = sidebar.agentTree([
    { address: "a", space: "biz", title: "First" },
    { address: "b", space: "biz", title: "Second" },
  ], [{ address: "child", parent: "b", title: "Child" }]);
  panel.agentsBySpace = panel.agentModel.bySpace;
  const key = JSON.stringify([null, "business"]);
  panel.domainFolded.add(key);
  panel.focusedAgent = "a";
  panel.domainRows(rows, {}, false, null);
  assert.equal(panel.domainFolded.has(key), false);
  panel.domainFolded.add(key);
  panel.domainRows(rows, {}, false, null);
  assert.equal(panel.domainFolded.has(key), true);
  panel.focusedAgent = "b";
  let items = panel.domainRows(rows, {}, false, null);
  assert.equal(panel.domainFolded.has(key), false);
  assert.ok(find(items[panel.domainAt], "space-agent-b"));
  panel.domainFolded.add(key);
  panel.focusedAgent = "child";
  panel.subOpen.b = true;
  items = panel.domainRows(rows, {}, false, null);
  assert.equal(panel.domainFolded.has(key), false);
  assert.ok(find(items[panel.domainAt], "space-agent-child"));
});

test("agent rows use each harness's program icon and still focus its pane", () => {
  const { panel, actions } = fixture();
  for (const [key, tint] of [["claude", false], ["codex", false], ["opencode", true]]) {
    panel.agentsBySpace.set("space", [{ address: key, pane: `pane-${key}`, status: "working", title: "Task", program: { icon: `icons/${key}.svg`, tint } }]);
    const [row] = panel.agentRows({ w: { id: "space" } }, {});
    assert.equal(find(row, tint ? "svg" : "image").source, `icons/${key}.svg`);
    row.events.click();
    assert.equal(actions.at(-1)[0], "pane.focus");
    assert.equal(actions.at(-1)[1].pane, `pane-${key}`);
  }
  panel.agentsBySpace.set("space", [{ address: "custom", status: "idle", title: "Task" }]);
  assert.equal(find(panel.agentRows({ w: { id: "space" } }, {})[0], "svg").source, "icons/agent.svg");
});

test("sub-agent disclosures expand independently and route child clicks to a preview", () => {
  const { panel, actions } = fixture();
  const parent = { address: "parent", pane: "parent-pane", space: "space", title: "Parent", status: "idle" };
  panel.agentModel = sidebar.agentTree([parent], [
    { address: "parent", state: "live" },
    { address: "running", parent: "parent", name: "Build implementation", state: "live", status: "working" },
    { address: "finished", parent: "parent", name: "Review implementation", state: "finished", exit_code: 0 },
  ]);
  panel.agentsBySpace = panel.agentModel.bySpace;
  panel.subOpen.parent = false;
  const w = { id: "space" }, cx = { notify() {} };
  let view = { kids: panel.agentRows({ w }, {}) };
  assert.ok(texts(find(view, "space-agent-parent")).includes("2"));
  assert.equal(find(view, "space-agent-running"), undefined);
  find(view, "agent-fold-parent").events.click({}, { ...cx, stop_propagation() {} });
  view = { kids: panel.agentRows({ w }, {}) };
  assert.ok(texts(view).includes("Build implementation"));
  assert.ok(texts(view).includes("Running"));
  assert.ok(texts(view).includes("Done"));
  assert.equal(find(find(view, "space-agent-finished"), "svg").source, "mods/workspace-chrome/check.svg");
  find(view, "space-agent-running").events.click();
  assert.equal(actions.at(-1)[0], "terminal.peek");
  assert.equal(actions.at(-1)[1].terminal, "running");
});

test("agents sharing a tab keep independent aliases and reset to their own live titles", () => {
  const w = { id: "space", tabs: [{ id: "tab", name: "Shared tab", named: true }] };
  const aliases = { first: "Reviewer", second: "Builder" };
  const { panel } = fixture([w], aliases);
  const agents = [
    { address: "first", tab: "tab", title: "✻ Review task", status: "working" },
    { address: "second", tab: "tab", title: "✻ Build task", status: "working" },
  ];
  panel.agentsBySpace.set(w.id, agents);
  let rows = panel.agentRows({ w }, {});
  assert.ok(texts(rows[0]).includes("Reviewer"));
  assert.ok(texts(rows[1]).includes("Builder"));
  w.tabs[0].name = "Renamed tab";
  agents[0].title = "✻ A different automatic title";
  rows = panel.agentRows({ w }, {});
  assert.ok(texts(rows[0]).includes("Reviewer"));
  delete aliases.first;
  rows = panel.agentRows({ w }, {});
  assert.ok(texts(rows[0]).includes("A different automatic title"));
  assert.ok(texts(rows[1]).includes("Builder"));
});

test("right-click opens naming for the exact agent without focusing another pane", () => {
  const w = { id: "remote/space" };
  const { panel, actions, overlays } = fixture([w], { a: "Local alias", "remote/a": "Remote reviewer" });
  panel.agentsBySpace.set(w.id, [{ address: "remote/a", pane: "remote/pane", title: "Task", status: "idle" }]);
  const [row] = panel.agentRows({ w }, {});
  assert.ok(texts(row).includes("Remote reviewer"));
  let stopped = false;
  row.events["on_mouse_down:right"]({}, { stop_propagation() { stopped = true; } });
  assert.ok(stopped);
  assert.equal(overlays[0].props.address, "remote/a");
  assert.equal(overlays[0].props.mode, "agent-name");
  assert.equal(overlays[0].mod, "domain-spaces");
  assert.equal(actions.length, 0);
  row.events.click();
  assert.equal(actions[0][0], "pane.focus");
  assert.equal(actions[0][1].pane, "remote/pane");
});

test("saved domain colors appear in header markers and compact selection", () => {
  const theme = { ansi3: "#ccaa55", ansi5: "#bb88cc", accent: "#88bbff", muted: "#999999", hover: "#222222" };
  const config = domains.setDomainColor(domains.domainState(), "business", "ansi3");
  const rows = [{ w: { id: "root", name: "biz/App", active: true }, i: 0 }];
  const { panel } = fixture(rows.map(r => r.w), {}, config);
  const view = { kids: panel.domainRows(rows, theme, false, null) };
  const header = find(view, "domain-local-business");
  assert.ok(header.kids.some(node => node?.styles?.bg === theme.ansi3));
  const compact = { kids: panel.domainRows(rows, theme, true, null) };
  assert.equal(find(compact, "space-root").styles.bg, `${theme.ansi3}12`);
});

test("machine tabs filter spaces without changing the focused pane", () => {
  const rows = [
    { w: { id: "local", name: "dot/Local", machine: null }, i: 0 },
    { w: { id: "remote/space", name: "dot/Remote", machine: "remote" }, i: 1 },
  ];
  const { panel, actions } = fixture(rows.map(r => r.w));
  panel.displayRows = rows;
  panel.machineNames = [null, "remote"];
  panel.machines = [{ name: "remote", state: "connected" }];
  panel.selectMachine("remote", { notify() {} });
  const view = { kids: panel.grouped({}, false) };
  assert.ok(texts(view).includes("Remote"));
  assert.equal(texts(view).includes("Local"), false);
  assert.equal(actions.length, 0);
  assert.equal(panel.selectedMachine, "remote");
});

test("pending grandchildren open their ancestors by default but preserve an explicit collapse", () => {
  const { panel } = fixture();
  panel.agentModel = sidebar.agentTree([{ address: "parent", space: "space", status: "idle" }], [
    { address: "child", parent: "parent", state: "live", status: "done" },
    { address: "grandchild", parent: "child", state: "live", status: "blocked" },
  ]);
  assert.equal(panel.subExpanded(panel.agentModel.nodes.get("parent")), true);
  assert.equal(panel.subExpanded(panel.agentModel.nodes.get("child")), true);
  panel.setSubExpanded(panel.agentModel.nodes.get("parent"), false, { notify() {} });
  assert.equal(panel.subExpanded(panel.agentModel.nodes.get("parent")), false);
});

test("changing agents in one active space restores its machine while unchanged focus preserves the filter", () => {
  const sp = [{ id: "local", machine: null, active: true }, { id: "remote", machine: "remote" }];
  const { panel } = fixture(sp);
  panel.machineNames = [null, "remote"];
  panel.agentModel = sidebar.agentTree([{ address: "a", space: "local" }, { address: "b", space: "local" }], [
    { address: "kid", parent: "b", state: "live", status: "working" },
  ]);
  panel.selectedMachine = null;
  panel.followSelection(sp, "a");
  panel.selectMachine("remote", { notify() {} });
  panel.followSelection(sp, "a");
  assert.equal(panel.selectedMachine, "remote");
  panel.followSelection(sp, "b");
  assert.equal(panel.selectedMachine, null);
  panel.selectMachine("remote", { notify() {} });
  panel.followSelection(sp, "kid");
  assert.equal(panel.selectedMachine, null);
});

test("completed primary agents have a muted check and remain distinct from running agents", () => {
  const { panel } = fixture();
  const theme = { accent: "#88bbff", muted: "#999999" };
  const row = panel.agentRow({ address: "done", title: "Completed", status: "done" }, theme, 26);
  assert.equal(find(row, "svg").source, "mods/workspace-chrome/check.svg");
  assert.equal(panel.statusTone("done", theme), theme.muted);
  assert.equal(panel.statusTone("working", theme), theme.accent);
});
