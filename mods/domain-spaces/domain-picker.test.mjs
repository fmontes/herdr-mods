import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as domains from "./domains.js";

function pickerFixture(target = false) {
  let saved, closed = false;
  const callbacks = {};
  const cx = {
    notify() {}, stop_propagation() {}, timer: { after() {} },
    focus_handle: () => ({ focus: () => callbacks.blur?.({}, cx) }),
  };
  const input = {
    text: "", value() { return this.text; }, set_value(value) { this.text = value; },
    set_selected_range() {}, on(name, callback) { callbacks[name] = callback; },
    focus() { callbacks.focus?.({}, cx); },
  };
  const context = {
    ...domains,
    props: () => ({ overlay: "test", ...(target ? { space: "space" } : {}) }),
    spaces: () => target ? [{ id: "space", name: "Project", folder: "/project" }] : [],
    shared: () => saved, setShared: (_key, value) => { saved = structuredClone(value); },
    closeOverlay: () => { closed = true; },
    InputState: { new: () => input }, ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
  };
  const source = readFileSync(new URL("./domain-picker.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export class DomainPicker", "class DomainPicker");
  const Picker = runInNewContext(`${source}\nDomainPicker`, context);
  const picker = new Picker();
  picker.init({}, cx);
  return { picker, cx, input, state: () => domains.domainState(saved), closed: () => closed };
}

test("create uses a separate form and saves back to the selected list row", () => {
  const f = pickerFixture();
  assert.equal(f.picker.page, "list");
  f.picker.create(f.cx);
  assert.equal(f.picker.page, "form");
  f.input.set_value("Clients"); f.picker.color = "ansi5";
  f.picker.save(f.cx);
  assert.equal(f.picker.page, "list");
  const created = f.state().groups[f.picker.at];
  assert.equal(created.name, "Clients");
  assert.equal(created.color, "ansi5");
  assert.equal(Object.hasOwn(created, "icon"), false);
});

test("Back discards form edits and preserves the saved group", () => {
  const f = pickerFixture();
  f.picker.rename(f.state().groups[0], f.cx);
  f.input.set_value("Unsaved name"); f.picker.color = "ansi1";
  f.picker.back(f.cx);
  assert.equal(f.picker.page, "list");
  assert.equal(f.state().groups[0].name, "Work");
  assert.equal(f.state().groups[0].color, "ansi4");
  f.picker.create(f.cx);
  assert.equal(f.input.value(), "");
  assert.equal(f.picker.color, "ansi4");
});

test("invalid input stays on the form and does not create a group", () => {
  const f = pickerFixture();
  f.picker.create(f.cx); f.input.set_value("Personal"); f.picker.save(f.cx);
  assert.equal(f.picker.page, "form");
  assert.equal(f.picker.error, "That domain already exists.");
  assert.equal(f.state().groups.length, 5);
});

test("keyboard enters the editor, changes draft appearance and goes Back before closing", () => {
  const f = pickerFixture();
  f.picker.key({ key: "enter" }, f.cx);
  assert.equal(f.picker.page, "form");
  f.picker.key({ key: "tab" }, f.cx);
  f.picker.key({ key: "right" }, f.cx);
  assert.equal(f.picker.color, "ansi5");
  assert.equal(f.state().groups[0].color, "ansi4");
  f.picker.key({ key: "escape" }, f.cx);
  assert.equal(f.picker.page, "list");
  assert.equal(f.closed(), false);
  f.picker.key({ key: "escape" }, f.cx);
  assert.equal(f.closed(), true);
});

test("creating from Move to domain assigns only after a valid save", () => {
  const f = pickerFixture(true);
  f.picker.create(f.cx); f.input.set_value("Clients");
  assert.deepEqual(f.state().spaces, {});
  f.picker.save(f.cx);
  const created = f.state().groups.find(g => g.name === "Clients");
  assert.equal(f.state().spaces.space, created.id);
  assert.equal(f.closed(), true);
});
