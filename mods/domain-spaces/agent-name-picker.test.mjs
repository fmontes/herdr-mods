import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as names from "./agent-aliases.js";
import { terminalAgent } from "./sidebar-model.js";

function fixture(initial = {}, background = []) {
  let aliases = structuredClone(initial), closed = false;
  const live = [{ address: "a", tab: "same", title: "Task A" }, { address: "b", tab: "same", title: "Task B" }];
  const input = { text: "", value() { return this.text; }, set_value(text) { this.text = text; }, set_selected_range() {}, focus() {}, on() {} };
  const context = {
    ...names, terminalAgent, props: () => ({ address: "a", overlay: "test" }), agents: () => live, terminals: () => background,
    shared: () => aliases, setShared: (_key, value) => { aliases = value; }, closeOverlay: () => { closed = true; },
    InputState: { new: () => input },
  };
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), timer: { after() {} } };
  const source = readFileSync(new URL("./agent-name-picker.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export class AgentNamePicker", "class AgentNamePicker");
  const Picker = runInNewContext(`${source}\nAgentNamePicker`, context);
  const picker = new Picker();
  picker.init({}, cx);
  return { picker, input, cx, live, aliases: () => aliases, closed: () => closed };
}

test("menu rename saves only the chosen agent and reloads its alias for editing", () => {
  const f = fixture({ b: "Builder" });
  assert.equal(f.picker.items().length, 2);
  f.picker.key({ key: "enter" }, f.cx);
  assert.equal(f.picker.page, "edit");
  assert.equal(f.input.value(), "Task A");
  f.input.set_value("Reviewer");
  f.picker.save(f.cx);
  assert.ok(f.closed());
  assert.deepEqual(f.aliases(), { a: "Reviewer", b: "Builder" });
  const reopened = fixture(f.aliases());
  reopened.picker.edit(reopened.cx);
  assert.equal(reopened.input.value(), "Reviewer");
});

test("Reset name restores automatic naming for only that agent", () => {
  const f = fixture({ a: "Reviewer", b: "Builder" });
  assert.equal(f.picker.items()[1].label, "Reset name");
  f.picker.key({ key: "down" }, f.cx);
  f.picker.key({ key: "enter" }, f.cx);
  assert.ok(f.closed());
  assert.deepEqual(f.aliases(), { b: "Builder" });
  assert.equal(names.agentName(f.live[0], f.aliases()), "Task A");
});

test("Reset name remains available when the agent already uses its automatic name", () => {
  const f = fixture({ b: "Builder" });
  assert.equal(f.picker.items()[1].label, "Reset name");
  f.picker.key({ key: "down" }, f.cx);
  f.picker.key({ key: "enter" }, f.cx);
  assert.ok(f.closed());
  assert.deepEqual(f.aliases(), { b: "Builder" });
  assert.equal(names.agentName(f.live[0], f.aliases()), "Task A");
});

test("Escape cancels without saving; blank Save resets the chosen alias", () => {
  const f = fixture({ a: "Reviewer" });
  f.picker.edit(f.cx);
  f.input.set_value("Discard this");
  f.picker.key({ key: "escape" }, f.cx);
  assert.ok(f.closed());
  assert.equal(f.aliases().a, "Reviewer");
  const empty = fixture(f.aliases());
  empty.picker.edit(empty.cx);
  empty.input.set_value("  ");
  empty.picker.save(empty.cx);
  assert.equal(empty.aliases().a, undefined);
});

test("invalid names and disappeared agents do not change saved aliases", () => {
  const f = fixture({ a: "Reviewer" });
  f.picker.edit(f.cx);
  f.input.set_value("x".repeat(81));
  f.picker.save(f.cx);
  assert.match(f.picker.error, /80/);
  assert.equal(f.closed(), false);
  assert.equal(f.aliases().a, "Reviewer");
  f.input.set_value("New name");
  f.live.splice(0, 1);
  f.picker.save(f.cx);
  assert.match(f.picker.error, /no longer running/);
  assert.equal(f.aliases().a, "Reviewer");
});

test("a background sub-agent without a pane can have its own alias", () => {
  const f = fixture({ b: "Builder" }, [{ address: "a", parent: "parent", name: "Background reviewer", state: "finished", exit_code: 0 }]);
  f.live.splice(0, 1);
  f.picker.edit(f.cx);
  assert.equal(f.input.value(), "Background reviewer");
  f.input.set_value("My sub-agent");
  f.picker.save(f.cx);
  assert.equal(f.aliases().a, "My sub-agent");
  assert.equal(f.aliases().b, "Builder");
});
