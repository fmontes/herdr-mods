// Shows an image file as a pane, fitted to the pane, and reloads it when the file changes.
// Zoom: the header's − / % / + / Fit, trackpad pinch, ⌘/Ctrl + scroll, or keys while the pane has focus
// (+ or ⌘=, - or ⌘-, 0 or ⌘0 fits, 1 or ⌘1 for 100%), or the image.zoom-* commands.
// ← / → (or the header's ‹ ›) show the folder's previous / next image; zoomed in, plain
// arrows pan and ⌘← / ⌘→ still browse. Double-click toggles fit and 100%. Zoomed in, the image pans: drag it, scroll, or
// use the arrow keys.
//
// Opened by clicking an image in the Files panel (my-files), or by hand:
//   herdr-app do pane.split '{"direction":"right","mod":"image","props":{"file":"/abs/path/shot.png"}}'
// `file` may be absolute or start with ~/.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, Button } from "gpui-base";
import { props, exec, watchFolder, home, theme, nextCommand, panes, run } from "herdr";

// Under the app folder, where image() can open files; one copy per open viewer.
const CACHE = "data/image-preview";
const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16];
const MIN = STEPS[0], MAX = STEPS.at(-1);
const clamp = (z) => Math.min(MAX, Math.max(MIN, z));
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|ico|svg)$/i;
const dirOf = (file) => file.slice(0, file.lastIndexOf("/")) || "/";

function resolve(file) {
  if (!file) return null;
  if (file === "~" || file.startsWith("~/")) return home() + file.slice(1);
  return file.startsWith("/") ? file : `${home()}/${file}`;
}

export default class ImageView extends View {
  init(_props, cx) {
    this.file = resolve(props()?.file);
    this.info = null; // "1920×1080 · 240 KB"
    this.dims = null; // { w, h } in image pixels
    this.zoom = null; // null: fit to the pane; else 1 = one image pixel per point
    this.view = null; // the image area's size, for what "fit" means
    this.focus = cx.focus_handle();
    this.siblings = []; // the folder's images, sorted by name
    // Keys need this view's focus handle, which Herdr doesn't hand over when it focuses
    // the pane (a click on it, a pane.focus key): take it when the pane becomes focused.
    cx.timer.every(150, () => {
      const pane = panes().find((p) => p.mod === "image" && (props()?.pane ? p.pane === props().pane : p.focused));
      const on = Boolean(pane?.focused);
      if (on && !this.paneFocused && !this.focus.is_focused()) this.focus.focus();
      this.paneFocused = on;
    });
    // `herdr-app do image.zoom-in` (or a keys.json binding): zoom-in, zoom-out, zoom-fit, zoom-actual, next, prev.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        ({ "zoom-in": () => this.step(1, cx), "zoom-out": () => this.step(-1, cx), "zoom-fit": () => this.setZoom(null, cx), "zoom-actual": () => this.setZoom(1, cx), next: () => this.go(1, cx), prev: () => this.go(-1, cx) })[command]?.();
      }
    });
    this.error = this.file ? null : "No file given. Pass props: {file}.";
    if (!this.file) return;
    this.load(cx);
    this.list(cx);
    const dir = dirOf(this.file);
    // Watching a folder is recursive; never watch all of home, poll there instead.
    if (dir === home() || dir === "/") cx.timer.every(2000, (cx) => { this.load(cx); this.list(cx); });
    else cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir);
        if (changed.some((p) => p === this.file)) this.load(cx);
        if (changed.some((p) => dirOf(p) === dir)) this.list(cx);
      }
    });
  }

  async close() {
    this.focus?.release();
    if (this.shown) await exec("rm", ["-f", `${home()}/.config/herdr-app/${this.shown}`]);
  }

  // The images beside this one, for ← / →.
  list(cx) {
    const dir = dirOf(this.file);
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", 'for f in "$1"/* "$1"/.[!.]*; do [ -f "$f" ] && printf "%s\\0" "${f##*/}"; done; true', "images", dir]);
      if (r.code !== 0) return;
      this.siblings = r.stdout.split("\0").filter((n) => IMAGE.test(n))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })).map((n) => `${dir}/${n}`);
      cx.notify();
    });
  }

  // Shows the previous (-1) or next (1) image in the folder, wrapping around, at fit.
  go(dir, cx) {
    const n = this.siblings.length, at = this.siblings.indexOf(this.file);
    if (n < 2 || at < 0) return;
    if (this.shown) exec("rm", ["-f", `${home()}/.config/herdr-app/${this.shown}`]);
    this.file = this.siblings[(at + dir + n) % n];
    this.shown = null; this.mtime = null; this.dims = null; this.info = null; this.error = null;
    this.zoom = null; this.pan = null; this.drag = null;
    this.load(cx);
    cx.notify();
  }

  // image() only opens files under the app's own folder (~/.config/herdr-app), so the
  // file is copied there. The copy's name carries the mtime: an edited image gets a new
  // path instead of the cached old picture.
  load(cx) {
    cx.spawn(async (cx) => {
      const r = await exec("stat", ["-f", "%m %z", this.file]);
      if (r.code !== 0) { this.error = `File not found: ${this.file}`; cx.notify(); return; }
      const [mtime, bytes] = r.stdout.trim().split(" ").map(Number);
      if (mtime === this.mtime && !this.error) return;
      this.mtime = mtime; this.error = null;
      const app = `${home()}/.config/herdr-app`;
      const id = [...this.file].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
      const ext = this.file.includes(".") ? this.file.split(".").pop().toLowerCase() : "img";
      const copy = `${CACHE}/${id}-${mtime}.${ext}`;
      const cp = await exec("sh", ["-c", 'mkdir -p "$1" && rm -f "$1/$2"-* && cp "$3" "$1/$4"', "image", `${app}/${CACHE}`, id, this.file, copy.split("/").pop()]);
      if (cp.code !== 0) { this.error = `Cannot read ${this.file}: ${cp.stderr.trim()}`; cx.notify(); return; }
      this.shown = copy;
      const dims = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", this.file]);
      const w = dims.stdout.match(/pixelWidth: (\d+)/)?.[1], h = dims.stdout.match(/pixelHeight: (\d+)/)?.[1];
      const size = bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
      this.dims = w && h ? { w: Number(w), h: Number(h) } : null;
      this.info = [w && h ? `${w}×${h}` : null, size].filter(Boolean).join(" · ");
      cx.notify();
    });
  }

  // The scale "fit" shows at: the whole image in the area, never enlarged.
  fitScale() {
    if (!this.dims || !this.view) return 1;
    const PAD = 32;
    return Math.min(1, (this.view.width - PAD) / this.dims.w, (this.view.height - PAD) / this.dims.h);
  }

  scale() {
    return this.zoom ?? this.fitScale();
  }

  // Where the image's top-left sits in the area at scale z: centered on an axis it
  // fits, else held so no empty space shows past its edges.
  clampPan(x, y, z) {
    const PAD = 16, iw = this.dims.w * z, ih = this.dims.h * z, vw = this.view?.width ?? iw, vh = this.view?.height ?? ih;
    const axis = (p, size, room) => size + 2 * PAD <= room ? (room - size) / 2 : Math.min(PAD, Math.max(room - size - PAD, p));
    return { x: axis(x, iw, vw), y: axis(y, ih, vh) };
  }

  // `at`: the area point that stays put while zooming (the cursor), else the area's middle.
  setZoom(z, cx, at = null) {
    if (!this.dims) return;
    const old = this.scale();
    const from = this.zoom === null ? this.clampPan(0, 0, old) : this.pan ?? this.clampPan(0, 0, old);
    this.zoom = z == null ? null : clamp(z);
    if (this.zoom !== null) {
      const ax = at?.x ?? (this.view?.width ?? 0) / 2, ay = at?.y ?? (this.view?.height ?? 0) / 2, k = this.zoom / old;
      this.pan = this.clampPan(ax - (ax - from.x) * k, ay - (ay - from.y) * k, this.zoom);
    } else this.pan = null;
    cx.notify();
  }

  panBy(dx, dy, cx) {
    if (this.zoom === null || !this.pan) return;
    this.pan = this.clampPan(this.pan.x + dx, this.pan.y + dy, this.zoom);
    cx.notify();
  }

  // One step up or down the ladder from wherever it is now (fit can sit between steps).
  step(dir, cx) {
    const now = this.scale();
    const next = dir > 0 ? STEPS.find((s) => s > now + 0.001) ?? MAX : [...STEPS].reverse().find((s) => s < now - 0.001) ?? MIN;
    this.setZoom(next, cx);
  }

  key(e, cx) {
    if (e.keystroke === "escape") {
      const pane = props()?.pane ?? panes().find((p) => p.mod === "image" && p.focused)?.pane;
      if (pane) run("pane.close", { pane });
      cx.stop_propagation();
      return;
    }
    // ←/→ browse at fit, ⌘←/⌘→ always; zoomed in, plain arrows pan (below).
    const browse = { "cmd-left": -1, "cmd-right": 1, "ctrl-left": -1, "ctrl-right": 1, ...(this.zoom === null ? { left: -1, right: 1 } : {}) }[e.keystroke];
    if (browse) { this.go(browse, cx); cx.stop_propagation(); return; }
    const k = e.keystroke.replace(/^(cmd|ctrl)-/, "");
    const handled = { "=": () => this.step(1, cx), "+": () => this.step(1, cx), "shift-=": () => this.step(1, cx), "-": () => this.step(-1, cx),
      "0": () => this.setZoom(null, cx), "1": () => this.setZoom(1, cx) }[k];
    if (handled) { handled(); cx.stop_propagation(); }
    else if (this.arrow(e.keystroke, cx)) cx.stop_propagation();
  }

  // ⌘/Ctrl + wheel or trackpad: zoom toward the cursor. Plain scrolling pans.
  wheel(e, cx) {
    if (!this.dims) return;
    const d = e.delta_lines ? { x: e.delta_lines.x * 20, y: e.delta_lines.y * 20 } : e.delta;
    if (e.modifiers.platform || e.modifiers.control) {
      if (!d.y) return;
      this.setZoom(this.scale() * Math.exp(d.y * 0.01), cx, e.local_position ?? null);
    } else this.panBy(d.x, d.y, cx);
    cx.stop_propagation();
  }

  // Trackpad pinch: each step scales by (1 + delta), toward the fingers.
  pinch(e, cx) {
    if (!this.dims || !e.delta) return;
    this.drag = null;
    this.setZoom(this.scale() * (1 + e.delta), cx, e.local_position ?? null);
    cx.stop_propagation();
  }

  // Dragging with the left button pans; a move with no button held ends a drag
  // released outside the pane.
  press(e, cx) {
    this.focus.focus();
    // Double-click: fit ⇄ 100%, zooming in toward the clicked point.
    if (e.click_count === 2 && this.dims) {
      this.drag = null;
      this.setZoom(this.zoom === null ? 1 : null, cx, e.local_position ?? null);
      return;
    }
    if (this.zoom !== null && this.pan) this.drag = { x: e.position.x, y: e.position.y, pan: this.pan };
  }

  move(e, cx) {
    if (!this.drag) return;
    if (!e.pressed_button) { this.drag = null; cx.notify(); return; }
    this.pan = this.clampPan(this.drag.pan.x + e.position.x - this.drag.x, this.drag.pan.y + e.position.y - this.drag.y, this.zoom);
    cx.notify();
  }

  // Arrow keys pan a zoomed image.
  arrow(k, cx) {
    const STEP = 60, d = { left: [STEP, 0], right: [-STEP, 0], up: [0, STEP], down: [0, -STEP] }[k];
    if (!d || this.zoom === null) return false;
    this.panBy(d[0], d[1], cx);
    return true;
  }

  // ‹ 3 / 12 › in the header, when the folder has more than one image.
  browseBar(t) {
    const at = this.siblings.indexOf(this.file) + 1, n = this.siblings.length;
    const btn = (id, label, tip, dir) => Button.new(`browse-${id}`).h(22).min_w(22).px(6).flex().items_center().justify_center().rounded(4)
      .text_size(12).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click((_e, cx) => { this.focus.focus(); this.go(dir, cx); }).child(label);
    return h_flex().flex_none().p(2).gap(1).items_center().rounded(6).bg(t.chrome).border_1().border_color(t.border)
      .child(btn("prev", "‹", "Previous image (←)", -1))
      .child(div().px(4).text_size(11.5).text_color(t.muted).child(`${at} / ${n}`))
      .child(btn("next", "›", "Next image (→)", 1));
  }

  zoomBar(t) {
    const btn = (id, label, tip, onClick, on = false) => Button.new(`zoom-${id}`).h(22).min_w(22).px(6).flex().items_center().justify_center().rounded(4)
      .text_size(11.5).cursor_pointer().text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => onClick(cx)).child(label);
    return h_flex().flex_none().p(2).gap(1).items_center().rounded(6).bg(t.chrome).border_1().border_color(t.border)
      .child(btn("out", "−", "Zoom out (−)", (cx) => this.step(-1, cx)))
      .child(btn("pct", `${Math.round(this.scale() * 100)}%`, "Actual size (1)", (cx) => this.setZoom(1, cx), this.zoom === 1))
      .child(btn("in", "+", "Zoom in (+)", (cx) => this.step(1, cx)))
      .child(btn("fit", "Fit", "Fit to pane (0)", (cx) => this.setZoom(null, cx), this.zoom === null));
  }

  body(t) {
    if (this.error || !this.shown) return div().p(20).text_size(13).text_color(t.dim).child(this.error ?? "Loading…");
    const area = v_flex().id("img-area").relative().flex_1().min_h(0).min_w(0).overflow_hidden()
      .on_mouse_down("left", (e, cx) => this.press(e, cx))
      .on_mouse_move((e, cx) => this.move(e, cx))
      .on_mouse_up("left", (_e, cx) => { if (this.drag) { this.drag = null; cx.notify(); } })
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .on_pinch((e, cx) => this.pinch(e, cx))
      .on_size_change((size, cx) => {
        this.view = size;
        if (this.pan) this.pan = this.clampPan(this.pan.x, this.pan.y, this.zoom);
        cx.notify();
      });
    if (this.zoom === null || !this.dims) return area.items_center().justify_center().p(16)
      .child(image(this.shown).max_w_full().max_h_full());
    const z = this.zoom, pan = this.pan ?? this.clampPan(0, 0, z);
    const iw = this.dims.w * z, ih = this.dims.h * z;
    const movable = !this.view || iw + 32 > this.view.width || ih + 32 > this.view.height;
    return area.when(movable, (el) => this.drag ? el.cursor_grabbing() : el.cursor_grab())
      .child(image(this.shown).absolute().left(pan.x).top(pan.y).w(iw).h(ih));
  }

  render() {
    const t = theme();
    const name = this.file ? this.file.split("/").pop() : "";
    // The whole pane holds the keyboard, so keys work after clicking the header too.
    return v_flex().id("image-root").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.focus).on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", () => this.focus.focus())
      .child(h_flex().h(38).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(name))
        .when(Boolean(this.info), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(this.info)))
        .when(this.siblings.length > 1 && this.siblings.includes(this.file), (el) => el.child(this.browseBar(t)))
        .when(Boolean(this.dims && this.shown && !this.error), (el) => el.child(this.zoomBar(t))))
      .child(this.body(t));
  }
}
