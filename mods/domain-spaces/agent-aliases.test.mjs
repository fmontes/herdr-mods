import { test } from "node:test";
import assert from "node:assert/strict";
import { agentAlias, agentName, setAgentAlias } from "./agent-aliases.js";

test("aliases persist as JSON and remain independent across terminals and machines", () => {
  const initial = { t1: "Local" };
  const renamed = setAgentAlias(initial, "remote/t1", "  🔎 Reviewer  ");
  const saved = JSON.parse(JSON.stringify(renamed));
  assert.equal(agentName({ address: "remote/t1", title: "Changing title" }, saved), "🔎 Reviewer");
  assert.equal(agentAlias(saved, "t1"), "Local");
  assert.equal(agentAlias(initial, "remote/t1"), "");
  const reset = setAgentAlias(saved, "remote/t1", "");
  assert.equal(agentAlias(reset, "remote/t1"), "");
  assert.equal(agentAlias(reset, "t1"), "Local");
  assert.equal(agentAlias(saved, "remote/t1"), "🔎 Reviewer");
});

test("automatic names fall back from cleaned live titles to harness and app names", () => {
  assert.equal(agentName({ address: "a", title: "✻ Live task", program: { name: "Codex" } }), "Live task");
  assert.equal(agentName({ address: "a", title: "✻ ", program: { name: "Codex" } }), "Codex");
  assert.equal(agentName({ address: "a", title: "", app: "opencode" }), "opencode");
  assert.equal(agentName({ address: "a", title: "" }), "agent");
  assert.equal(agentName({ address: "a", title: "Task" }, { a: 4 }), "Task");
});

test("invalid aliases cannot overwrite existing names", () => {
  const aliases = { a: "Reviewer" };
  assert.throws(() => setAgentAlias(aliases, "a", "x".repeat(81)), /80/);
  assert.throws(() => setAgentAlias(aliases, "a", "line\nbreak"), /single-line/);
  assert.throws(() => setAgentAlias(aliases, "", "Name"), /available/);
  assert.equal(aliases.a, "Reviewer");
});
