import { test } from "node:test";
import assert from "node:assert/strict";
import { domainState, domainOf, assignDomain, removeDomain, domainBuckets, domainColor, setDomainColor } from "./domains.js";

const repo = (machine, path) => JSON.stringify([machine, path]);
const row = (id, name, folder, git = null, tree = null) => ({ w: { id, name, folder }, g: git, tree });

test("suggests domains from explicit name prefixes and repository folders", () => {
  const state = domainState();
  assert.equal(domainOf(row("1", "dot/Core", "/tmp"), state), "work");
  assert.equal(domainOf(row("2", "personal/Video", "/Developer/experiments/old"), state), "personal");
  assert.equal(domainOf(row("3", "auditing", "/Developer/business/auditing"), state), "business");
  assert.equal(domainOf(row("4", "prototype", "/Developer/experiments/prototype"), state), "experiments");
  assert.equal(domainOf(row("5", "homeassistant", ""), state), "other");
  assert.equal(domainOf(row("6", "business", "/Developer/business"), state), "business");
  assert.equal(domainOf({ ...row("7", "app", "/Developer/experiments/old"), folder: "/Developer/personal/current" }, state), "personal");
});

test("worktrees infer their domain from the original repository", () => {
  const child = row("child", "fix-login", "/.herdr/worktrees/core/fix-login", { repo: repo(null, "/Developer/dotcms/core/.git"), linked: true });
  assert.equal(domainOf(child, domainState()), "work");
});

test("manual repository assignments reach future worktrees and allow per-worktree overrides", () => {
  const git = { repo: repo(null, "/Developer/personal/app/.git"), linked: false };
  const main = row("main", "app", "/Developer/personal/app", git);
  const child = row("child", "fix", "/.herdr/worktrees/app/fix", { ...git, linked: true }, "└─");
  const initial = domainState();
  const state = assignDomain(initial, main, "business");
  assert.equal(domainOf(child, state), "business");
  assert.deepEqual(initial.spaces, {});
  const override = assignDomain(state, child, "experiments");
  assert.equal(domainOf(child, override), "experiments");
  assert.equal(domainOf(main, override), "business");
  assert.equal(domainOf(child, assignDomain(override, child, null)), "business");
});

test("repository assignments do not leak between machines", () => {
  const folder = "/Developer/personal/app/.git";
  const main = row("main", "app", "/app", { repo: repo(null, folder), linked: false });
  const remote = row("remote", "app", "/app", { repo: repo("mac2", folder), linked: false });
  assert.equal(domainOf(remote, assignDomain(domainState(), main, "work")), "personal");
});

test("groups keep worktree nesting only when their parent is in the same domain", () => {
  const git = { repo: repo(null, "/Developer/personal/app/.git"), linked: false };
  const main = row("main", "app", "/app", git);
  const child = row("child", "fix", "/fix", { ...git, linked: true }, "└─");
  const state = domainState();
  assert.equal(domainBuckets([main, child], state)[0].rows[1].tree, "└─");
  const moved = assignDomain(state, child, "work");
  assert.equal(domainBuckets([main, child], moved).find(g => g.id === "work").rows[0].tree, null);
});

test("removing a domain preserves spaces and maps assignments to Ungrouped", () => {
  const main = row("main", "app", "/Developer/personal/app", { repo: repo(null, "/app/.git"), linked: false });
  const state = assignDomain(domainState(), main, "work");
  const next = removeDomain(state, "work");
  assert.equal(domainOf(main, next), "other");
  assert.equal(next.repos[main.g.repo], "other");
  assert.equal(state.spaces.main, "work");
  assert.equal(removeDomain(next, "other"), next);
  assert.equal(domainOf(row("new", "dot/New", "/tmp"), next), "other");
});

test("domain colors have defaults and can change without touching assignments", () => {
  const initial = assignDomain(domainState(), row("main", "app", "/app"), "work");
  const changed = setDomainColor(initial, "work", "ansi5");
  assert.equal(domainColor(changed.groups.find(g => g.id === "work")), "ansi5");
  assert.equal(domainColor(initial.groups.find(g => g.id === "work")), "ansi4");
  assert.equal(domainColor({ id: "personal", name: "Old saved group" }), "muted");
  assert.deepEqual(changed.spaces, initial.spaces);
  assert.equal(setDomainColor(initial, "work", "invalid"), initial);
});
