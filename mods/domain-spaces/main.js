// Workspace spaces: typographic rows, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Each space's agents are listed under it. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Link, Button } from "gpui-base";
import { spaces, agents, terminals, focused, setAgentOrder, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, props, checking, nextCommand, notify } from "herdr";
import { DOMAIN_KEY, domainKey, readDomains, domainState, domainOf, domainBuckets, domainColor, assignDomain } from "./domains.js";
import { DomainPicker } from "./domain-picker.js";
import { PullRequests } from "./pull-requests.js";
import { AGENT_ALIASES_KEY, agentName } from "./agent-aliases.js";
import { AgentNamePicker } from "./agent-name-picker.js";
import { agentTree, domainSummary, spaceSections, spaceLabel, statusLabel } from "./sidebar-model.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = () => 26;
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    if (props()?.mode === "agent-name") {
      this.agentNames = new AgentNamePicker();
      this.agentNames.init(_props, cx);
      return;
    }
    if (props()?.mode === "domains") {
      this.picker = new DomainPicker();
      this.picker.init(_props, cx);
      return;
    }
    try {
      const stored = localStorage.getItem("domains.folded");
      this.domainFolded = new Set(JSON.parse(stored ?? "[]"));
      this.domainFoldedReady = stored != null;
    } catch { this.domainFolded = new Set(); this.domainFoldedReady = false; }
    // Main-checkout space ids whose worktrees are collapsed.
    try { this.treeFolded = new Set(JSON.parse(localStorage.getItem("worktrees.folded") ?? "[]")); } catch { this.treeFolded = new Set(); }
    try { this.subOpen = JSON.parse(localStorage.getItem("subagents.open") ?? "{}"); } catch { this.subOpen = {}; }
    if (!this.subOpen || typeof this.subOpen !== "object" || Array.isArray(this.subOpen)) this.subOpen = {};
    try { this.selectedMachine = JSON.parse(localStorage.getItem("machine.selected") ?? "null"); } catch { this.selectedMachine = null; }
    this.machineScroll = ScrollHandle.new();
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.prs = new PullRequests(exec);
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    if (checking()) return;
    if (!localStorage.getItem("sidebar.reference.palette")) {
      const state = domainState(shared(DOMAIN_KEY));
      if (state.groups.some(g => g.id === "business" && g.color === "ansi3") && state.groups.some(g => g.id === "personal" && g.color === "ansi5")) {
        setShared(DOMAIN_KEY, { ...state, groups: state.groups.map(g => g.id === "business" ? { ...g, color: "ansi5" } : g.id === "personal" ? { ...g, color: "muted" } : g) });
      }
      localStorage.setItem("sidebar.reference.palette", "1");
    }
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "domains") this.domainMenu();
      }
    });
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && (JSON.parse(k)[0] ?? null) === this.selectedMachine && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
      if (info.linked) {
        cx.notify();
        await this.prs.refresh(info, { cwd, on });
        cx.notify();
      }
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    const g = this.git[where(w, panes())];
    openOverlay({ mod: "my-space-menu", kind: "popup", width: 220, height: 320, props: { tab: "space", target: { id: w.id, repo: g?.repo, linked: g?.linked, folder: place(w, panes()) } } });
  }

  domainMenu() {
    openOverlay({ mod: "domain-spaces", kind: "popup", width: 340, height: 550, props: { mode: "domains", domainMachine: this.selectedMachine ?? null } });
  }

  agentMenu(agent) {
    openOverlay({ mod: "domain-spaces", kind: "popup", width: 320, height: 340, props: { mode: "agent-name", address: agent.address } });
  }

  newDomainSpace(group, machine, cx) {
    const key = JSON.stringify([machine, group.id]);
    this.creatingSpaces ??= new Set();
    if (this.creatingSpaces.has(key)) return;
    this.creatingSpaces.add(key);
    cx.notify();
    cx.spawn(async cx => {
      try {
        // run() has no result; the native CLI returns the exact new space ID.
        const result = await exec("herdr-app", ["do", "space.new", JSON.stringify({ machine: machine ?? "", focus: false })]);
        if (result.code !== 0) throw new Error(result.stderr || result.stdout || "Could not create the space.");
        const { space } = JSON.parse(result.stdout);
        if (typeof space !== "string" || !space) throw new Error("Herdr did not return the new space ID.");
        const state = readDomains(shared, machine ?? null);
        const domain = state.groups.some(g => g.id === group.id) ? group.id : "other";
        setShared(domainKey(machine ?? null), assignDomain(state, { w: { id: space } }, domain));
        this.shown.add(space);
        this.domainFolded.delete(JSON.stringify([machine, domain]));
        localStorage.setItem("domains.folded", JSON.stringify([...this.domainFolded]));
        run("space.select", { id: space });
      } catch (error) {
        notify({ title: "Could not add space", body: error.message, level: "error" });
      } finally {
        this.creatingSpaces.delete(key);
        cx.notify();
      }
    });
  }

  domainRows(rows, t, collapsed, machine) {
    this.domainAt = -1;
    this.domainFocusedAt = -1;
    const state = readDomains(shared, machine ?? null);
    if (collapsed) {
      this.domainAt = rows.findIndex(r => r.w.active);
      return rows.map(r => {
        const group = state.groups.find(g => g.id === domainOf(r, state));
        return this.compact({ ...r, domainTint: group ? t[domainColor(group)] ?? t.muted : t.muted }, t);
      });
    }
    const owner = this.agentModel.nodes.get(this.focusedAgent)?.space;
    const active = rows.find(r => r.w.id === owner) ?? rows.find(r => r.w.active);
    if (active) {
      const key = JSON.stringify([machine, domainOf(active, state)]);
      const selection = JSON.stringify([active.w.id, this.focusedAgent, key]);
      if (selection !== this.domainSelection) {
        this.domainSelection = selection;
        if (this.domainFolded.delete(key)) localStorage.setItem("domains.folded", JSON.stringify([...this.domainFolded]));
      }
    }
    const out = [];
    for (const group of domainBuckets(rows, state)) {
      const key = JSON.stringify([machine, group.id]);
      const folded = this.domainFolded.has(key);
      const color = t[domainColor(group)] ?? t.muted;
      const summary = domainSummary(group.rows, this.agentModel);
      const count = folded ? summary.spaces : summary.agents || summary.spaces;
      const unit = !folded && summary.agents ? "agent" : "space";
      out.push(h_flex().id(`domain-${machine ?? "local"}-${group.id}`).h(30).mt(out.length ? 12 : 0).mb(3).flex_none().px(10).gap(8).items_center().rounded(8)
        .bg(t.surface).text_size(13).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
        .tooltip(`${group.name} · Right-click to manage domains`)
        .on_click((_e, cx) => {
          this.holdScroll();
          folded ? this.domainFolded.delete(key) : this.domainFolded.add(key);
          localStorage.setItem("domains.folded", JSON.stringify([...this.domainFolded]));
          cx.notify();
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.domainMenu(); })
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.muted))
        .child(div().size(7).rounded(2).flex_none().bg(color))
        .child(div().flex_1().min_w(0).truncate().font_bold().child(group.name))
        .when(summary.waiting > 0, el => el.child(this.waitingBadge(`${summary.waiting} waiting`, t)))
        .child(div().flex_none().text_size(10.5).text_color(t.muted).child(`${count} ${unit}${count === 1 ? "" : "s"}`))
        .child(Button.new(`domain-add-${machine ?? "local"}-${group.id}`).size(22).flex_none().flex().items_center().justify_center().rounded(5)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .when(this.creatingSpaces?.has(key), el => el.opacity(0.45))
          .tooltip(`New space in ${group.name}`)
          .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.newDomainSpace(group, machine, cx); })
          .child(svg("mods/workspace-chrome/plus.svg").size(12))));
      if (folded) continue;
      for (const section of spaceSections(group.rows, this.agentsBySpace, this.agentModel.descendants)) {
        // A name group ("Podcast · Clips", "Podcast · Capítulos") folds like a checkout's worktrees.
        const groupKey = section.virtual ? `project:${machine ?? "local"}:${group.id}:${section.label}` : null;
        const groupShut = Boolean(groupKey && this.treeFolded.has(groupKey));
        if (section.virtual) {
          const groupHidden = groupShut ? section.rows.filter(r => !(r.w.active || r.w.id === owner)) : [];
          const waiting = domainSummary(groupHidden, this.agentModel).waiting;
          out.push(h_flex().id(`project-${machine ?? "local"}-${section.label}`).h(26).px(10).gap(8).items_center().flex_none().rounded(6)
            .text_size(12).font_semibold().text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(`${groupShut ? "Expand" : "Collapse"} ${section.label}`)
            .on_click((_e, cx) => this.toggleWorktrees(groupKey, cx))
            .child(svg(`mods/workspace-chrome/chevron-${groupShut ? "right" : "down"}.svg`).size(12).flex_none())
            .child(div().flex_1().min_w(0).truncate().child(section.label))
            .when(groupShut && waiting > 0, el => el.child(this.waitingBadge(String(waiting), t)))
            .when(groupShut, el => el.child(div().flex_none().text_size(10.5).font_normal().child(String(section.rows.length)))));
        }
        // A main checkout with worktrees under it can fold them away. The active
        // worktree and the one holding the focused agent stay visible.
        const worktrees = section.virtual ? [] : section.rows.filter(r => r.tree);
        const head = worktrees.length ? section.rows[0] : null;
        const shut = Boolean(head && this.treeFolded.has(head.w.id));
        const keep = r => r.w.active || r.w.id === owner;
        const hidden = shut ? worktrees.filter(r => !keep(r)) : groupShut ? section.rows.filter(r => !keep(r)) : [];
        for (const member of section.rows) {
          if (hidden.includes(member)) continue;
          const row = { ...member, domainTint: color, hasAgents: section.rows.some(r => this.agentsBySpace.get(r.w.id)?.length) };
          // Any space with something under it (worktrees, agents) folds it away.
          const spaceAgents = this.agentsBySpace.get(member.w.id) ?? [];
          const own = member === head ? worktrees.length : 0;
          const folded = this.treeFolded.has(member.w.id);
          if (own || spaceAgents.length) {
            const hiddenAgents = folded ? spaceAgents.filter(a => !this.holdsFocus(a)) : [];
            const waiting = (member === head ? domainSummary(hidden, this.agentModel).waiting : 0)
              + hiddenAgents.flatMap(a => [a, ...this.agentModel.descendants(a.address)]).filter(a => a.status === "blocked").length;
            row.fold = { open: !folded, count: (member === head ? hidden.length : 0) + hiddenAgents.length, waiting };
          }
          if (row.w.active) this.domainAt = out.length;
          out.push(this.row(row, t));
          out.push(...this.agentRows(row, t, out.length, folded));
        }
      }
    }
    if (this.domainFocusedAt >= 0) this.domainAt = this.domainFocusedAt;
    return out;
  }

  waitingBadge(text, t) {
    return div().flex_none().h(18).min_w(18).px(6).flex().items_center().justify_center().rounded(9)
      .bg(this.statusTone("blocked", t)).text_color(t.background).text_size(10.5).font_semibold().child(text);
  }

  sidebarMenu() {
    openOverlay({ mod: "my-space-menu", kind: "popup", width: 240, height: 220, props: { tab: "sidebar", target: { machine: this.selectedMachine } } });
  }

  selectMachine(machine, cx) {
    this.selectedMachine = machine;
    localStorage.setItem("machine.selected", JSON.stringify(machine));
    this.machineScroll.scroll_to_item(this.machineNames.indexOf(machine));
    cx.notify();
  }

  followSelection(sp, focusAddress) {
    const current = sp.find(s => s.active);
    const focusChanged = Boolean(focusAddress && focusAddress !== this.lastFocusedAgent);
    const spaceChanged = Boolean(current && this.lastActiveSpace && current.id !== this.lastActiveSpace);
    if (!this.machineNames.includes(this.selectedMachine) || focusChanged || spaceChanged) {
      const owner = focusChanged && this.agentModel.nodes.get(focusAddress)?.space;
      const machine = (sp.find(s => s.id === owner) ?? current)?.machine ?? null;
      if (machine !== this.selectedMachine) {
        this.selectedMachine = machine;
        localStorage.setItem("machine.selected", JSON.stringify(machine));
        this.machineScroll.scroll_to_item(this.machineNames.indexOf(machine));
      }
    }
    this.lastActiveSpace = current?.id;
    if (focusAddress) this.lastFocusedAgent = focusAddress;
    this.focusedAgent = focusAddress || this.lastFocusedAgent;
    return focusChanged;
  }

  machineBar(t, collapsed) {
    if (collapsed) return h_flex().h(38).justify_center().items_center().flex_none()
      .child(Button.new("sidebar-machine-cycle").size(28).flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover))
        .tooltip(`${this.selectedMachine ?? "This computer"} · Click to switch computer`)
        .on_click((_e, cx) => this.selectMachine(this.machineNames[(this.machineNames.indexOf(this.selectedMachine) + 1) % this.machineNames.length], cx))
        .child(svg(`mods/workspace-chrome/${this.selectedMachine ? "server" : "monitor"}.svg`).size(14)));
    return h_flex().h(34).mx(10).mt(6).mb(14).p(3).gap(3).items_center().flex_none().rounded(9).border_1().border_color(t.border).bg(t.background)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.sidebarMenu(); })
      .child(h_flex().flex_1().min_w(0).h_full().overflow_x_scroll().track_scroll(this.machineScroll).gap(3).children(this.machineNames.map(machine => {
        const selected = machine === this.selectedMachine;
        const connected = machine === null || this.machines.some(m => m.name === machine && m.state === "connected") || machines().some(m => m.name === machine && m.layout === "ready");
        const summary = domainSummary(this.displayRows.filter(r => (r.w.machine ?? null) === machine), this.agentModel);
        return Button.new(`sidebar-machine-${machine ?? "local"}`).h_full().px(7).gap(6).flex().items_center().rounded(6)
          .cursor_pointer()
          .when(this.machineNames.length <= 2, el => el.flex_1().min_w(0)).when(this.machineNames.length > 2, el => el.w(110).flex_none())
          .text_size(11.5).text_color(selected ? t.foreground : t.muted).when(selected, el => el.bg(t.selected).font_semibold())
          .hover(s => s.bg(t.hover)).tooltip(machine ?? "This computer")
          .on_click((_e, cx) => this.selectMachine(machine, cx))
          .child(div().size(5).rounded(3).flex_none().when(connected, el => el.bg(t.ansi2)).when(!connected, el => el.border_1().border_color(t.muted)))
          .child(div().flex_1().min_w(0).truncate().child(machine ?? "This computer"))
          .when(summary.waiting > 0, el => el.child(this.waitingBadge(String(summary.waiting), t)));
      })))
      .child(Button.new("sidebar-actions").size(25).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip("New space, domains and computers").on_click(() => this.sidebarMenu()).child(svg("mods/workspace-chrome/plus.svg").size(14)));
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, folder: place(w, ps), g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  grouped(t, collapsed) {
    const mine = this.displayRows.filter(r => (r.w.machine ?? null) === this.selectedMachine);
    const items = [];
    const remote = this.selectedMachine && (this.machines.find(m => m.name === this.selectedMachine) ?? this.reconnecting[this.selectedMachine]?.machine);
    const repair = remote && this.reconnecting[remote.name];
    if (remote && (remote.state !== "connected" || remote.keeps_running_after_logout === false)) {
      const rebuilt = this.rebuilt(remote) || Boolean(repair);
      const message = rebuilt ? repair?.error || (repair?.busy ? "Connecting…" : "Computer changed · reconnect") : remote.state === "needs_login" ? "Sign in to connect this computer" : remote.keeps_running_after_logout === false ? "Agents stop when you disconnect" : `${remote.name} · ${remote.state.replace(/_/g, " ")}`;
      items.push(div().id("machine-notice").px(10).py(7).text_size(11).text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => rebuilt ? this.reconnect(remote, cx) : run("app.settings", { section: "machines" })).child(message));
    }
    const domains = this.domainRows(mine, t, collapsed, this.selectedMachine);
    this.activeAt = this.domainAt < 0 ? -1 : items.length + this.domainAt;
    items.push(...domains);
    if (!mine.length) items.push(div().id("machine-empty").px(10).py(12).text_size(12).text_color(t.muted).cursor_pointer()
      .on_click(() => run("space.new", { machine: this.selectedMachine ?? "" })).child(collapsed ? "+" : "New space on this computer"));
    return items;
  }

  // A fold moves the active row's index; without this the list jumps back to it.
  holdScroll() {
    this.keepScrollUntil = Date.now() + 500;
  }

  toggleWorktrees(id, cx) {
    this.holdScroll();
    this.treeFolded.has(id) ? this.treeFolded.delete(id) : this.treeFolded.add(id);
    localStorage.setItem("worktrees.folded", JSON.stringify([...this.treeFolded]));
    cx.notify();
  }

  // An agent stays visible in a folded space when it, or one of its sub-agents, has focus.
  holdsFocus(agent) {
    const focus = this.focusedAgent;
    return Boolean(focus) && (agent.address === focus || this.agentModel.descendants(agent.address).some(a => a.address === focus));
  }

  // The leading icon of a space with worktrees or agents: a chevron that folds them.
  foldToggle(w, fold, t) {
    return div().id(`space-fold-${w.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(fold.open ? "Collapse" : "Expand")
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.pressed = null; this.over = null; })
      // Toggled on mouse up: the row selects on its own mouse up, which this stops.
      .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); this.toggleWorktrees(w.id, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${fold.open ? "down" : "right"}.svg`).size(12));
  }

  row({ w, i, g, tree, projectChild, hasAgents = false, fold = null }, t) {
    const nested = Boolean(tree || projectChild);
    const pr = this.prs.get(g);
    const label = spaceLabel({ w, tree, projectChild });
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    return h_flex().id(`space-${w.id}`).relative().h(rowHeight({ tree, projectChild })).flex_none()
      .pl(nested ? 28 : 10).pr(10).gap(8).items_center().rounded(6).text_size(12).text_color(w.active ? t.foreground : t.muted)
      .when(!nested && hasAgents, el => el.font_semibold()).when(nested || !hasAgents, el => el.font_normal())
      .hover(s => s.bg(t.hover)).tooltip(`${w.name}${g?.branch ? ` · ${g.branch}` : ""}`)
      .when(this.pressed === w.id && this.over !== w.id, el => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, el => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(fromIndex < i, line => line.bottom(0)).when(fromIndex > i, line => line.top(0))))
      .on_mouse_down("left", () => { this.pressed = w.id; this.over = w.id; })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed, over = this.over;
        this.pressed = null; this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(fold ? this.foldToggle(w, fold, t) : svg(`mods/workspace-chrome/${nested ? "git-branch" : "folder"}.svg`).size(13).flex_none())
      .child(div().flex_1().min_w(SIDE_MIN).truncate().child(label))
      .when(Boolean(fold && !fold.open), el => el
        .when(fold.waiting > 0, el => el.child(this.waitingBadge(String(fold.waiting), t)))
        .when(fold.count > 0, el => el.child(div().flex_none().text_size(10.5).text_color(t.muted).child(String(fold.count)))))
      .when(Boolean(pr), el => el.child(div().id(`space-pr-help-${w.id}`).flex_none()
        .tooltip(`${pr.draft ? "Draft PR" : "Open PR"} #${pr.number} · ${g.branch}${pr.title ? `: ${pr.title}` : ""}`)
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.pressed = null; this.over = null; })
        .child(Link.new(`space-pr-${w.id}`).href(pr.url).h(18).px(6).gap(4).flex().items_center().rounded(4).border_1().border_color(t.border).bg(t.surface)
          .text_size(10.5).font_medium().text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground).bg(t.hover))
          .child(svg("mods/workspace-chrome/git-branch.svg").size(10)).child(`#${pr.number}`))));
  }

  statusTone(status, t) {
    return status === "blocked" ? t.ansi3 ?? t.blocked : status === "working" ? t.accent : t.muted;
  }

  statusMark(agent, t) {
    if (agent.status === "done") return svg("mods/workspace-chrome/check.svg").size(10).flex_none().text_color(t.muted);
    return div().size(6).mx(2).rounded(3).flex_none()
      .when(agent.status === "idle", el => el.border_1().border_color(t.muted))
      .when(agent.status !== "idle", el => el.bg(this.statusTone(agent.status, t)));
  }

  openAgent(agent) {
    if (agent.pane) run("pane.focus", { pane: agent.pane });
    else run("terminal.peek", { terminal: agent.address });
  }

  // `fold`: { open, count, waiting } when the agent has sub-agents.
  agentRow(agent, t, indent, child = false, rail = null, fold = null) {
    const name = agentName(agent, shared(AGENT_ALIASES_KEY));
    const on = agent.focused || this.focusedAgent === agent.address;
    const program = agent.program;
    const icon = program?.icon ?? "icons/agent.svg";
    return h_flex().id(`space-agent-${agent.address}`).relative().h(child ? 24 : 26).flex_none().pl(indent).pr(10).gap(8).items_center().rounded(6)
      .text_size(child ? 11.5 : 12.5).text_color(child && agent.status === "done" ? t.muted : t.foreground)
      .when(on, el => el.bg(t.selected).font_semibold()).when(!on, el => el.font_normal().hover(s => s.bg(t.hover)))
      .tooltip(name).cursor_pointer().on_click(() => this.openAgent(agent))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.agentMenu(agent); })
      .when(rail !== null, el => el.child(div().absolute().left(rail).top(0).bottom(0).w(1).bg(t.border)))
      // The chevron sits in the indent, left of the status mark.
      .when(Boolean(fold), el => el.child(div().id(`agent-fold-${agent.address}`).absolute().left(indent - 18).top(0).bottom(0).w(16)
        .flex().items_center().justify_center().rounded(4).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip(`${fold.open ? "Collapse" : "Expand"} sub-agents`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.setSubExpanded(agent, !fold.open, cx); })
        .child(svg(`mods/workspace-chrome/chevron-${fold.open ? "down" : "right"}.svg`).size(11))))
      .child(this.statusMark(agent, t))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(Boolean(fold && !fold.open), el => el
        .when(fold.waiting > 0, el => el.child(this.waitingBadge(String(fold.waiting), t)))
        .child(div().flex_none().text_size(10.5).text_color(t.muted).font_normal().child(String(fold.count))))
      .when(child || agent.status === "blocked" || agent.status === "done", el => el.child(div().flex_none().text_size(11.5)
        .text_color(child && agent.status === "done" ? t.muted : this.statusTone(agent.status, t)).child(statusLabel(agent.status))))
      .when(!child, el => el.child(program?.icon && !program.tint ? image(icon).size(14).flex_none() : svg(icon).size(14).flex_none().text_color(t.foreground)));
  }

  subExpanded(agent) {
    return this.subOpen?.[agent.address] ?? this.agentModel.descendants(agent.address).some(a => a.status === "working" || a.status === "blocked");
  }

  setSubExpanded(agent, open, cx) {
    this.subOpen ??= {};
    this.holdScroll();
    this.subOpen[agent.address] = open;
    localStorage.setItem("subagents.open", JSON.stringify(this.subOpen));
    cx.notify();
  }

  // `folded`: the space is folded, so only an agent holding focus is listed.
  agentRows({ w, tree, projectChild }, t, offset = 0, folded = false) {
    const result = [];
    const emit = (agent, indent, child = false, rail = null) => {
      if (agent.focused || this.focusedAgent === agent.address) this.domainFocusedAt = offset + result.length;
      this.agentOrder.push(agent.address);
      const children = this.agentModel.children.get(agent.address) ?? [];
      const open = children.length > 0 && this.subExpanded(agent), line = indent + 8;
      const fold = children.length ? { open, count: children.length, waiting: this.agentModel.descendants(agent.address).filter(a => a.status === "blocked").length } : null;
      result.push(this.agentRow(agent, t, indent, child, rail, fold));
      if (open) for (const childAgent of children) emit(childAgent, indent + 28, true, line);
    };
    for (const agent of this.agentsBySpace.get(w.id) ?? []) if (!folded || this.holdsFocus(agent)) emit(agent, tree || projectChild ? 44 : 26);
    return result;
  }

  compact({ w, i, domainTint }, t) {
    const color = domainTint ?? t.accent;
    const selected = /^#[0-9a-f]{6}$/i.test(color) ? `${color}12` : t.selected;
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? color : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    if (this.agentNames) return this.agentNames.render();
    if (this.picker) return this.picker.render();
    const t = theme(), collapsed = narrow(), sp = spaces(), all = agents();
    this.agentModel = agentTree(all, terminals());
    this.agentsBySpace = this.agentModel.bySpace;
    this.agentOrder = [];
    this.displayRows = this.ordered();
    this.machineNames = [null, ...new Set([...sp.map(s => s.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort((a, b) => a === null ? -1 : b === null ? 1 : a.localeCompare(b));
    const current = sp.find(s => s.active);
    const nativeFocus = focused();
    const focusAddress = this.agentModel.nodes.has(nativeFocus?.terminal) ? nativeFocus.terminal : all.find(a => a.focused)?.address ?? nativeFocus?.agent;
    if (this.followSelection(sp, focusAddress)) {
      const seen = new Set();
      let node = this.agentModel.nodes.get(this.focusedAgent), changed = false;
      while (node?.parent && !seen.has(node.address) && this.agentModel.children.get(node.parent)?.some(a => a.address === node.address)) {
        seen.add(node.address);
        this.subOpen[node.parent] = true; changed = true;
        node = this.agentModel.nodes.get(node.parent);
      }
      if (changed) localStorage.setItem("subagents.open", JSON.stringify(this.subOpen));
    }
    const list = this.grouped(t, collapsed);
    const shown = new Set(this.agentOrder);
    setAgentOrder([...this.agentOrder, ...all.map(a => a.address).filter(x => !shown.has(x))]);
    const active = this.focusedAgent || current?.id;
    const holding = Date.now() < (this.keepScrollUntil ?? 0);
    if (holding && active === this.revealed) this.revealedAt = this.activeAt;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active; this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(12.5)
      .child(this.machineBar(t, collapsed))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 10).pb(12).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (this.activeAt >= 0 && Date.now() >= (this.keepScrollUntil ?? 0)) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); }).children(list));
  }
}
