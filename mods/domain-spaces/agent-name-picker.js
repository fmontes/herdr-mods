import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Button } from "gpui-base";
import { props, agents, terminals, shared, setShared, closeOverlay, theme } from "herdr";
import { AGENT_ALIASES_KEY, agentName, setAgentAlias } from "./agent-aliases.js";
import { terminalAgent } from "./sidebar-model.js";

export class AgentNamePicker {
  init(_props, cx) {
    this.page = "menu";
    this.at = 0;
    this.error = "";
    this.handle = cx.focus_handle();
    this.inputFocused = false;
    this.input = InputState.new({ value: "", placeholder: "Agent name" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.save(cx));
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle.focus();
    cx.timer.after(100, () => this.page === "edit" ? this.input.focus() : this.handle.focus());
  }

  agent() {
    const address = props().address;
    const agent = agents().find(a => a.address === address);
    const terminal = !agent && terminals().find(t => t.address === address);
    return agent || (terminal ? terminalAgent(terminal) : null);
  }
  aliases() { return shared(AGENT_ALIASES_KEY); }
  close() { if (props().overlay) closeOverlay(props().overlay); }

  items() {
    return [
      { label: "Rename agent…", icon: "square-pen", action: cx => this.edit(cx) },
      { label: "Reset name", icon: "clock", action: () => this.reset() },
    ];
  }

  edit(cx) {
    const agent = this.agent();
    if (!agent) { this.error = "This agent is no longer running."; cx.notify(); return; }
    const name = agentName(agent, this.aliases());
    this.input.set_value(name);
    this.input.set_selected_range({ start: 0, end: name.length });
    this.page = "edit";
    this.error = "";
    this.input.focus();
    cx.notify();
  }

  save(cx) {
    if (this.page !== "edit") return;
    try {
      if (!this.agent()) throw new Error("This agent is no longer running.");
      setShared(AGENT_ALIASES_KEY, setAgentAlias(this.aliases(), props().address, this.input.value()));
      this.close();
    } catch (e) { this.error = e.message; cx.notify(); }
  }

  reset() {
    setShared(AGENT_ALIASES_KEY, setAgentAlias(this.aliases(), props().address, ""));
    this.close();
  }

  key(e, cx) {
    if (e.key === "escape") this.close();
    else if (this.page !== "menu") return;
    else if (e.key === "up" || e.key === "down") this.at = (this.at + (e.key === "up" ? -1 : 1) + this.items().length) % this.items().length;
    else if (e.key === "enter") this.items()[Math.min(this.at, this.items().length - 1)].action(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme();
    const root = v_flex().id("agent-name-picker").track_focus(this.handle).w_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx));
    if (this.page === "menu") return root.p(5)
      .children(this.items().map((item, index) => h_flex().id(`agent-name-option-${index}`).h(31).px(8).gap(9).items_center().rounded(6).text_size(12.8)
        .when(index === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => item.action(cx))
        .child(svg(`mods/workspace-chrome/${item.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(item.label)))
      .when(Boolean(this.error), el => el.child(div().px(8).py(6).text_size(11.5).text_color(t.blocked).child(this.error)));
    return root.p(16).gap(12)
      .child(div().text_size(15).font_semibold().child("Rename agent"))
      .child(Input.new(this.input).h(36).px(10).rounded(6).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(12.8))
      .child(div().text_size(11.5).text_color(t.muted).child("Only this agent. Leave empty to use its automatic name."))
      .when(Boolean(this.error), el => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().gap(8).justify_end()
        .child(Button.new("agent-name-cancel").h(32).px(12).flex().items_center().justify_center().rounded(6).border_1().border_color(t.input).text_size(12.5).cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => this.close()).child("Cancel"))
        .child(Button.new("agent-name-save").h(32).px(12).flex().items_center().justify_center().rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(12.5).cursor_pointer().hover(s => s.opacity(0.9)).on_click((_e, cx) => this.save(cx)).child("Save")));
  }
}
