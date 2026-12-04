import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { props, spaces, shared, setShared, closeOverlay, theme, settings } from "herdr";
import { domainKey, readDomains, DOMAIN_COLORS, domainState, domainOf, assignDomain, removeDomain, domainColor, setDomainColor } from "./domains.js";

const cycle = (choices, current, direction = 1) => choices[(choices.findIndex(c => c.id === current) + direction + choices.length) % choices.length].id;

export class DomainPicker {
  init(_props, cx) {
    this.page = "list";
    this.editing = null;
    this.error = "";
    this.at = 0;
    this.inputFocused = false;
    this.color = "ansi4";
    this.slideWidth = 312;
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ value: "", placeholder: "Domain name" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.save(cx));
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    const target = this.target();
    this.at = target ? Math.max(0, this.state().groups.findIndex(g => g.id === domainOf(target, this.state()))) : 0;
    this.scroll.scroll_to_item(this.at);
    cx.timer.after(100, () => this.page === "list" ? this.handle.focus() : this.input.focus());
  }

  // The machine whose domains this edits: the space's, else the one the sidebar shows.
  machine() {
    const p = props() ?? {};
    const w = spaces().find(s => s.id === p.space);
    if (w) return w.machine ?? null;
    // Said explicitly by whoever opened the picker. Never guessed: a wrong guess edits
    // another computer's domains.
    return "domainMachine" in p ? p.domainMachine || null : null;
  }

  state() { return readDomains(shared, this.machine()); }

  target() {
    const p = props();
    const w = spaces().find(s => s.id === p.space);
    return w ? { w, folder: p.folder, g: p.repo ? { repo: p.repo, linked: p.linked } : null } : null;
  }

  close() { if (props().overlay) closeOverlay(props().overlay); }

  assign(id) {
    const target = this.target();
    if (!target) return;
    setShared(domainKey(this.machine()), assignDomain(this.state(), target, id));
    this.close();
  }

  create(cx) {
    this.page = "form";
    this.editing = null;
    this.color = "ansi4";
    this.input.set_value("");
    this.error = "";
    this.input.focus();
    cx.notify();
  }

  rename(group, cx) {
    this.page = "form";
    this.editing = group.id;
    this.at = this.state().groups.findIndex(g => g.id === group.id);
    this.color = domainColor(group);
    this.input.set_value(group.name);
    this.input.set_selected_range({ start: 0, end: group.name.length });
    this.input.focus();
    this.error = "";
    cx.notify();
  }

  back(cx) {
    this.page = "list";
    this.editing = null;
    this.input.set_value("");
    this.inputFocused = false;
    this.error = "";
    this.handle.focus();
    this.scroll.scroll_to_item(this.at);
    cx.notify();
  }

  save(cx) {
    if (this.page !== "form") return;
    const name = this.input.value().trim();
    const state = this.state();
    if (!name) this.error = "Enter a domain name.";
    else if (name.length > 40) this.error = "Use 40 characters or fewer.";
    else if (state.groups.some(g => g.id !== this.editing && g.name.toLowerCase() === name.toLowerCase())) this.error = "That domain already exists.";
    else {
      const id = this.editing ?? `domain-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const groups = this.editing ? state.groups.map(g => g.id === id ? { ...g, name, color: this.color } : g) : [...state.groups.slice(0, -1), { id, name, color: this.color }, state.groups.at(-1)];
      const target = !this.editing && this.target();
      const next = { ...state, groups };
      setShared(domainKey(this.machine()), target ? assignDomain(next, target, id) : next);
      this.at = groups.findIndex(g => g.id === id);
      if (target) this.close();
      this.back(cx);
      return;
    }
    cx.notify();
  }

  remove(group, cx) {
    const next = removeDomain(this.state(), group.id);
    setShared(domainKey(this.machine()), next);
    this.at = Math.min(this.at, next.groups.length - 1);
    this.scroll.scroll_to_item(this.at);
    cx.notify();
  }

  key(e, cx) {
    const state = this.state(), target = this.target();
    const group = state.groups[this.at];
    const direction = e.key === "left" ? -1 : 1;
    if (this.page === "form") {
      if (e.key === "escape") this.back(cx);
      else if (e.key === "tab") this.inputFocused ? this.handle.focus() : this.input.focus();
      else if (!this.inputFocused && (e.key === "left" || e.key === "right")) this.color = cycle(DOMAIN_COLORS, this.color, direction);
      else if (!this.inputFocused && e.key === "enter") this.save(cx);
      else return;
    } else if (e.key === "escape") this.close();
    else if (e.key === "up" || e.key === "down") {
      this.at = (this.at + (e.key === "up" ? -1 : 1) + state.groups.length) % state.groups.length;
      this.scroll.scroll_to_item(this.at);
    } else if (e.key === "enter") {
      if (target) this.assign(group.id);
      else if (group.id !== "other") this.rename(group, cx);
    } else if (e.key.toLowerCase() === "n") this.create(cx);
    else if (!target && (e.key === "delete" || e.key === "backspace")) this.remove(group, cx);
    else if (!target && (e.key === "left" || e.key === "right")) setShared(domainKey(this.machine()), setDomainColor(state, group.id, cycle(DOMAIN_COLORS, domainColor(group), direction)));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  action(id, icon, hint, click, t) {
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(hint)
      .on_click((_e, cx) => { cx.stop_propagation(); click(cx); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(13));
  }

  list(t, state, target) {
    const selected = target ? domainOf(target, state) : null;
    return v_flex().w_full().min_w(0).h_full().gap(10)
      .child(h_flex().h(28).flex_none().gap(8).items_center()
        .child(div().flex_1().text_size(14).font_semibold().child(`${target ? "Move to domain" : "Manage domains"}${this.machine() ? ` · ${this.machine()}` : ""}`))
        .child(this.action("domain-close", "x", "Close", () => this.close(), t)))
      .when(Boolean(target), el => el.child(div().flex_none().truncate().text_size(12).text_color(t.muted).child(target.w.name)))
      .child(v_flex().id("domain-options").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).gap(2).children(state.groups.map((group, index) =>
        h_flex().id(`domain-option-${group.id}`).h(34).flex_none().px(8).gap(8).items_center().rounded(6).border_1().border_color("#00000000")
          .when(Boolean(target), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => this.assign(group.id)))
          .when(!target && group.id !== "other", el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => this.rename(group, cx)))
          .when(selected === group.id, el => el.bg(t.selected))
          .when(this.page === "list" && index === this.at, el => el.bg(t.hover).border_color(t.input))
          .child(div().size(7).rounded(2).flex_none().bg(t[domainColor(group)] ?? t.muted))
          .child(div().flex_1().truncate().text_size(12.8).child(group.name))
          .when(selected === group.id, el => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent)))
          .when(!target && group.id !== "other", el => el
            .child(this.action(`domain-rename-${group.id}`, "square-pen", "Edit domain", cx => this.rename(group, cx), t))
            .child(this.action(`domain-remove-${group.id}`, "minus", "Remove domain; move its spaces to Ungrouped", cx => this.remove(group, cx), t))))))
      .when(Boolean(target), el => el.child(div().id("domain-auto").flex_none().text_size(12).text_color(t.accent).cursor_pointer().on_click(() => this.assign(null)).child("Use suggested domain")))
      .child(h_flex().id("domain-create").h(32).flex_none().px(10).gap(7).items_center().justify_center().rounded(6)
        .border_1().border_color(t.input).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => this.create(cx))
        .child(svg("mods/workspace-chrome/plus.svg").size(13).text_color(t.muted))
        .child(div().text_size(12.5).child("New domain")))
      .child(div().flex_none().text_size(10.5).text_color(t.muted).child(target ? "↑↓ select · Enter move · N new" : "↑↓ select · Enter edit · N new · Delete remove"));
  }

  form(t) {
    return v_flex().w_full().min_w(0).h_full().gap(14)
      .child(h_flex().h(28).flex_none().gap(8).items_center()
        .child(this.action("domain-back", "chevron-left", "Back to domains (Esc)", cx => this.back(cx), t))
        .child(div().flex_1().text_size(14).font_semibold().child(this.editing ? "Edit domain" : "New domain"))
        .child(this.action("domain-form-close", "x", "Close", () => this.close(), t)))
      .child(v_flex().flex_1().min_h(0).gap(14)
        .child(v_flex().gap(6)
          .child(div().text_size(11.5).text_color(t.muted).child("Name"))
          .child(Input.new(this.input).h(36).px(10).rounded(6).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground)))
        .child(v_flex().gap(7)
          .child(div().text_size(11.5).text_color(t.muted).child("Color"))
          .child(h_flex().gap(8).children(DOMAIN_COLORS.map(color => div().id(`domain-color-${color.id}`).size(26).flex_none().p(4).rounded(6)
            .border_1().border_color(this.color === color.id ? t.foreground : t.border).cursor_pointer().tooltip(color.name)
            .on_click((_e, cx) => { this.color = color.id; cx.notify(); })
            .child(div().size_full().rounded(3).bg(t[color.id] ?? t.muted))))))
        .when(Boolean(this.error), el => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error))))
      .child(div().flex_none().text_size(10.5).text_color(t.muted).child("Esc back · Tab name / options · ←→ color"))
      .child(h_flex().flex_none().gap(8).justify_end()
        .child(div().id("domain-cancel").h(32).px(12).flex().items_center().rounded(6).border_1().border_color(t.input).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => this.back(cx)).child("Cancel"))
        .child(div().id("domain-save").h(32).px(12).flex().items_center().rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(12.5).cursor_pointer().on_click((_e, cx) => this.save(cx)).child(this.editing ? "Save changes" : "Create domain")));
  }

  render() {
    const t = theme(), state = this.state(), target = this.target();
    const form = this.page === "form";
    const slide = (id, left, content) => div().id(id).absolute().top(0).left(left).w(this.slideWidth).h_full().overflow_hidden()
      .transition("left", { duration: 180, easing: "ease-out" }).child(content);
    return v_flex().id("domain-picker").track_focus(this.handle).w_full().min_h(0).p(14).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(div().id("domain-slides").relative().w_full().h(370).overflow_hidden()
        .on_size_change((size, cx) => {
          const width = size.width / settings().zoom;
          if (width > 0 && Math.abs(width - this.slideWidth) > 0.5) { this.slideWidth = width; cx.notify(); }
        })
        .child(slide("domain-list-slide", form ? -this.slideWidth : 0, this.list(t, state, target)))
        .child(slide("domain-form-slide", form ? 0 : this.slideWidth, this.form(t))));
  }
}
