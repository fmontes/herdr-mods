import { test } from "node:test";
import assert from "node:assert/strict";
import { agentTree, domainSummary, spaceSections, spaceLabel, terminalAgent } from "./sidebar-model.js";

const agent = (address, space = "space", extra = {}) => ({ address, space, tab: "tab", pane: `pane-${address}`, title: address, status: "idle", ...extra });

test("sub-agents nest under their parent without duplicating pane-backed children", () => {
  const model = agentTree([agent("parent"), agent("child"), agent("other")], [
    { address: "parent", state: "live" }, { address: "child", parent: "parent", state: "live" },
    { address: "background", parent: "child", state: "live", status: "working" },
  ]);
  assert.deepEqual(model.roots.map(a => a.address), ["parent", "other"]);
  assert.deepEqual(model.descendants("parent").map(a => a.address), ["child", "background"]);
  assert.deepEqual(model.bySpace.get("space").map(a => a.address), ["parent", "other"]);
});

test("workers in another worktree or computer remain in their own spaces", () => {
  const model = agentTree([agent("lead", "source"), agent("remote/worker", "remote/worktree")], [
    { address: "lead", state: "live" },
    { address: "remote/worker", parent: "lead", state: "live" },
    { address: "remote/helper", parent: "remote/worker", state: "live", status: "working" },
  ]);
  assert.equal(model.roots.length, 2);
  assert.deepEqual(model.descendants("lead"), []);
  assert.deepEqual(model.descendants("remote/worker").map(a => a.address), ["remote/helper"]);
  assert.equal(model.nodes.get("remote/helper").space, "remote/worktree");
});

test("finished and failed children have explicit states and waiting counts include children", () => {
  const model = agentTree([agent("parent", "one"), agent("other", "two", { status: "blocked" })], [
    { address: "done", parent: "parent", state: "finished", exit_code: 0 },
    { address: "failed", parent: "parent", state: "finished", exit_code: 1 },
    { address: "waiting", parent: "parent", state: "live", status: "blocked" },
  ]);
  assert.equal(model.nodes.get("done").status, "done");
  assert.equal(model.nodes.get("failed").status, "blocked");
  assert.deepEqual(domainSummary([{ w: { id: "one" } }], model), { agents: 1, spaces: 1, waiting: 2 });
  assert.equal(domainSummary([{ w: { id: "two" } }], model).waiting, 1);
  assert.equal(terminalAgent({ address: "raw", status: { state: "working" }, name: "Task" }).title, "Task");
  assert.equal(terminalAgent({ address: "raw", status: "error" }).status, "blocked");
});

test("bad parent cycles do not hide agents or recurse forever", () => {
  const model = agentTree([agent("a"), agent("b")], [{ address: "a", parent: "b" }, { address: "b", parent: "a" }]);
  assert.equal(model.roots.length, 2);
  assert.deepEqual(model.descendants("a"), []);
});

test("active project sections precede empty spaces and retain their worktrees", () => {
  const rows = [
    { w: { id: "empty", name: "dot/Web" } },
    { w: { id: "core", name: "dot/Core" } },
    { w: { id: "tree", name: "dot/Core · MCP QA" }, tree: "└─" },
    { w: { id: "vault", name: "dot/Vault" } },
  ];
  const sections = spaceSections(rows, new Map([["tree", [agent("a")]], ["vault", [agent("b")]]]));
  assert.deepEqual(sections.map(s => s.label), ["Core", "Vault", "Web"]);
  assert.deepEqual(sections[0].rows.map(r => r.w.id), ["core", "tree"]);
  assert.equal(spaceLabel(rows[2]), "MCP QA");
  assert.equal(rows[2].w.name, "dot/Core · MCP QA");
});

test("named project subspaces group together without altering their stored names or git state", () => {
  const rows = [
    { w: { id: "clips", name: "biz/Podcast · Clips" }, g: { linked: false } },
    { w: { id: "business", name: "business" } },
    { w: { id: "chapters", name: "biz/Podcast · Capítulos" }, g: { linked: false } },
  ];
  const sections = spaceSections(rows, new Map([["chapters", [agent("a")]]]));
  assert.equal(sections[0].label, "Podcast");
  assert.ok(sections[0].virtual);
  assert.deepEqual(sections[0].rows.map(spaceLabel), ["Clips", "Capítulos"]);
  assert.equal(sections[0].rows[0].g.linked, false);
  assert.equal(rows[0].projectChild, undefined);
});

test("sections needing input are shown before other active projects", () => {
  const rows = [{ w: { id: "active", name: "App" } }, { w: { id: "waiting", name: "Review" } }];
  const sections = spaceSections(rows, new Map([["active", [agent("a")]], ["waiting", [agent("b", "waiting", { status: "blocked" })]]]));
  assert.deepEqual(sections.map(s => s.label), ["Review", "App"]);
});

test("a blocked grandchild prioritizes its project even when parent and child are idle or done", () => {
  const model = agentTree([agent("active", "active", { status: "working" }), agent("parent", "needs-input")], [
    { address: "child", parent: "parent", state: "live", status: "done" },
    { address: "grandchild", parent: "child", state: "live", status: "blocked" },
  ]);
  const rows = [{ w: { id: "active", name: "Active" } }, { w: { id: "needs-input", name: "Needs input" } }];
  assert.deepEqual(spaceSections(rows, model.bySpace, model.descendants).map(s => s.label), ["Needs input", "Active"]);
  assert.equal(model.nodes.get("grandchild").space, "needs-input");
});
