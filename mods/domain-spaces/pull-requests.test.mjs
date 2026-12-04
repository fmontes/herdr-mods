import { test } from "node:test";
import assert from "node:assert/strict";
import { PullRequests } from "./pull-requests.js";

const git = (branch = "feature", machine = null) => ({ repo: JSON.stringify([machine, "/repo/.git"]), branch, linked: true });
const place = { cwd: "/worktree", on: null };
const pr = { number: 42, url: "https://github.com/org/repo/pull/42", title: "Fix editor", isDraft: true };
const response = value => ({ code: 0, stdout: JSON.stringify(value) });

test("finds an open draft PR for the worktree branch using argv and its machine", async () => {
  let call;
  const prs = new PullRequests(async (...args) => { call = args; return response([pr]); });
  const g = git("feature/$literal", "remote");
  await prs.refresh(g, { cwd: "/remote/tree", on: "remote" }, 0);
  assert.deepEqual(prs.get(g), { number: 42, url: pr.url, title: pr.title, draft: true });
  assert.equal(call[0], "gh");
  assert.ok(call[1].includes("--head=feature/$literal"));
  assert.ok(call[1].includes("open"));
  assert.deepEqual(call[2], { cwd: "/remote/tree", on: "remote", timeout: 8000 });
});

test("caches for a minute and removes the badge when the PR closes", async () => {
  let calls = 0;
  const prs = new PullRequests(async () => response(++calls === 1 ? [pr] : []));
  await prs.refresh(git(), place, 0);
  await prs.refresh(git(), place, 59999);
  assert.equal(calls, 1);
  assert.equal(prs.get(git()).number, 42);
  await prs.refresh(git(), place, 60000);
  assert.equal(calls, 2);
  assert.equal(prs.get(git()), null);
});

test("deduplicates concurrent checks and caches branches without a PR", async () => {
  let calls = 0, finish;
  const prs = new PullRequests(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const a = prs.refresh(git(), place, 0), b = prs.refresh(git(), place, 0);
  await Promise.resolve();
  assert.equal(calls, 1);
  finish(response([]));
  await Promise.all([a, b]);
  await prs.refresh(git(), place, 1);
  assert.equal(calls, 1);
  assert.equal(prs.get(git()), null);
});

test("keeps branch and machine results separate and skips roots and detached worktrees", async () => {
  let calls = 0;
  const prs = new PullRequests(async () => { calls++; return response([pr]); });
  await prs.refresh(git(), place, 0);
  assert.equal(prs.get(git("other")), null);
  assert.equal(prs.get(git("feature", "remote")), null);
  await prs.refresh({ ...git(), linked: false }, place, 0);
  await prs.refresh(git("(detached)"), place, 0);
  assert.equal(calls, 1);
  assert.equal(prs.get({ ...git(), linked: false }), null);
});

test("rejects unsafe or mismatched external links and accepts enterprise HTTPS PRs", async () => {
  for (const candidate of [
    { ...pr, url: "javascript:alert(1)" }, { ...pr, url: "http://github.com/org/repo/pull/42" },
    { ...pr, url: "https://github.com/org/repo/pull/43" }, { ...pr, number: -42 },
    { ...pr, url: "https://github.com@evil.com/org/repo/pull/42" },
  ]) {
    const prs = new PullRequests(async () => response([candidate]));
    await prs.refresh(git(), place, 0);
    assert.equal(prs.get(git()), null);
  }
  const prs = new PullRequests(async () => response([{ ...pr, url: "https://git.example.com/org/repo/pull/42", isDraft: false }]));
  await prs.refresh(git(), place, 0);
  assert.equal(prs.get(git()).draft, false);
});

test("offline and missing-gh failures keep prior data and allow a later retry", async () => {
  let fail = false, calls = 0;
  const prs = new PullRequests(() => { calls++; if (fail) throw new Error("offline"); return response([pr]); });
  await prs.refresh(git(), place, 0);
  fail = true;
  await prs.refresh(git(), place, 60000);
  assert.equal(prs.get(git()).number, 42);
  fail = false;
  await prs.refresh(git(), place, 120000);
  assert.equal(calls, 3);
  assert.equal(prs.get(git()).number, 42);
});
