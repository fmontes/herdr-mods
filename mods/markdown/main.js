// Renders a markdown file as a pane, and re-renders it when the file changes.
// A toolbar switches between the rendered view and the raw source.
//
// Opened by clicking a .md file in the Files panel (my-files), or by hand:
//   herdr-app do pane.split '{"direction":"right","mod":"markdown","props":{"file":"/abs/path/README.md"}}'
// `file` may be absolute or start with ~/.
//
// ```mermaid blocks are drawn with the mod's own vendor/mermaid.min.js (mermaid 12.3.0)
// in headless Chrome: one pass measures the diagram, a second screenshots it at 2x.
// PNGs are cached in data/mermaid/ because image() only opens files under the app folder.

import { v_flex, h_flex, TextView, Editor, EditorState } from "gpui-base";
import { View, div, image } from "gpui-kit";
import { props, readTextFile, watchFolder, home, theme, settings, exec } from "herdr";

const CACHE = "data/mermaid";
const FENCE = /^(```|~~~)\s*mermaid\s*\n([\s\S]*?)\n\1\s*$/gm;
const BROWSERS = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"]
  .map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`);

// Splits markdown into text and mermaid parts, in order.
function split(text) {
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(FENCE)) {
    if (m.index > at) parts.push({ md: text.slice(at, m.index) });
    parts.push({ mermaid: m[2] });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ md: text.slice(at) });
  return parts;
}

function unescape(s) {
  return s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");
}

function hash(s) {
  return [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);
}

function isDark(t) {
  const hex = (t.background ?? "").replace("#", "");
  if (hex.length < 6) return true;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

let browser;
async function findBrowser() {
  if (browser !== undefined) return browser;
  for (const path of BROWSERS) if ((await exec("test", ["-x", path])).code === 0) return (browser = path);
  return (browser = null);
}

// The page that draws one diagram. The code goes in as JSON with "<" escaped, so
// nothing in it can close the script tag.
function page(code, dark, lib) {
  const json = JSON.stringify(code).replaceAll("<", "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:transparent}#out{display:inline-block;padding:8px}#size{display:none}</style>
<script src="file://${lib}"></script></head><body><div id="out"></div><pre id="size"></pre><script>
(async () => {
  const size = document.getElementById("size"), out = document.getElementById("out");
  try {
    mermaid.initialize({ startOnLoad: false, theme: ${dark ? '"dark"' : '"default"'}, securityLevel: "strict" });
    out.innerHTML = (await mermaid.render("d", ${json})).svg;
    const svg = out.querySelector("svg"), vb = svg.viewBox.baseVal;
    svg.style.maxWidth = "none";
    if (vb && vb.width) { svg.setAttribute("width", vb.width); svg.setAttribute("height", vb.height); }
    const r = out.getBoundingClientRect();
    size.textContent = "SIZE " + Math.ceil(r.width) + " " + Math.ceil(r.height);
  } catch (e) { size.textContent = "ERR " + (e && e.message || e); }
})();
</script></body></html>`;
}

function resolve(file) {
  if (!file) return null;
  if (file === "~" || file.startsWith("~/")) return home() + file.slice(1);
  return file.startsWith("/") ? file : `${home()}/${file}`;
}

export default class Markdown extends View {
  init(_props, cx) {
    this.file = resolve(props()?.file);
    this.text = null;
    this.mode = "rendered";
    this.raw = null; // EditorState for the source view, made the first time it's shown
    this.diagrams = new Map(); // key -> { state: "busy" | "ok" | "error", path, w, h, error }
    this.width = 820;
    exec("sh", ["-c", 'mkdir -p "$1" && find "$1" -name "*.png" -mtime +14 -delete', "mermaid", `${home()}/.config/herdr-app/${CACHE}`]).catch(() => {});
    this.error = this.file ? null : "No file given. Pass props: {file}.";
    if (!this.file) return;
    this.load(cx);
    cx.timer.every(1000, (cx) => this.drawDiagrams(cx));
    const dir = this.file.slice(0, this.file.lastIndexOf("/")) || "/";
    // Watching a folder is recursive; never watch all of home, poll there instead.
    if (dir === home() || dir === "/") cx.timer.every(2000, (cx) => this.load(cx));
    else cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir);
        if (changed.some((p) => p === this.file || p === dir)) this.load(cx);
      }
    });
  }

  // Herdr calls this when the pane goes away.
  async close() {
    this.raw?.release();
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(this.file);
        if (text === this.text && !this.error) return;
        this.text = text;
        this.error = text == null ? `File not found: ${this.file}` : null;
        if (text != null) this.raw?.set_value(text);
        this.drawDiagrams(cx);
      } catch (e) {
        this.error = `Cannot read ${this.file}: ${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  // EditorState can't be created during render, so this runs from the toggle's click handler.
  ensureRaw() {
    if (this.raw) return;
    const t = theme();
    this.raw = EditorState.new({
      language: "markdown", value: this.text ?? "", readonly: true, soft_wrap: true, folding: false,
      font_family: settings().font_family, font_size: 13,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
    });
  }

  source() {
    return Editor.new(this.raw).flex_1().min_h(0);
  }

  diagramKey(code) {
    return hash(`${isDark(theme()) ? "d" : "l"}:${code}`);
  }

  // Renders every mermaid block that has no picture yet to data/mermaid/<key>.png (2x
  // for sharpness). Runs from load() and a 1s timer (theme switches), never from render().
  drawDiagrams(cx) {
    if (this.drawing || this.text == null) return;
    const todo = split(this.text).filter((p) => p.mermaid != null && !this.diagrams.has(this.diagramKey(p.mermaid)));
    if (!todo.length) return;
    this.drawing = true;
    cx.spawn(async (cx) => {
      const app = `${home()}/.config/herdr-app`;
      for (const { mermaid: code } of todo) {
        const dark = isDark(theme()), key = this.diagramKey(code), png = `${CACHE}/${key}.png`;
        if (this.diagrams.has(key)) continue;
        const d = {};
        try {
          if ((await exec("test", ["-s", `${app}/${png}`])).code !== 0) {
            const chrome = await findBrowser();
            if (!chrome) throw new Error("Drawing diagrams needs Google Chrome (or Chromium, Edge, Brave) in /Applications.");
            const dir = `${app}/${CACHE}`, html = `${dir}/${key}.html`;
            const lib = `${app}/mods/markdown/vendor/mermaid.min.js`;
            await exec("sh", ["-c", 'printf "%s" "$2" > "$1"', "mermaid", html, page(code, dark, lib)]);
            const base = ["--headless", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars",
              "--virtual-time-budget=8000", `--user-data-dir=${dir}/chrome-profile`];
            const measure = await exec(chrome, [...base, "--window-size=4000,4000", "--dump-dom", `file://${html}`]);
            const m = measure.stdout.match(/<pre id="size">([^<]*)<\/pre>/)?.[1] ?? "";
            if (!m.startsWith("SIZE ")) {
              await exec("rm", ["-f", html]);
              throw new Error(m.startsWith("ERR ") ? unescape(m.slice(4)) : "Chrome could not draw this diagram.");
            }
            const [w, h] = m.slice(5).split(" ").map(Number);
            await exec(chrome, [...base, "--default-background-color=00000000", "--force-device-scale-factor=2",
              `--window-size=${w},${h}`, `--screenshot=${app}/${png}`, `file://${html}`]);
            await exec("rm", ["-f", html]);
            if ((await exec("test", ["-s", `${app}/${png}`])).code !== 0) throw new Error("Chrome did not write the diagram picture.");
          }
          const dims = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", `${app}/${png}`]);
          d.w = Number(dims.stdout.match(/pixelWidth: (\d+)/)?.[1]) / 2;
          d.h = Number(dims.stdout.match(/pixelHeight: (\d+)/)?.[1]) / 2;
          d.path = png;
        } catch (e) {
          d.error = e?.message ?? String(e);
        }
        this.diagrams.set(key, d);
        cx.notify();
      }
      this.drawing = false;
      this.drawDiagrams(cx); // the text may have changed meanwhile
    });
  }

  mermaidView(code, i, t) {
    const d = this.diagrams.get(this.diagramKey(code));
    const box = div().w_full().my(12).p(12).rounded(6).border_1().border_color(t.border);
    if (d?.path) {
      const avail = Math.max(120, Math.min(820, this.width) - 56 - 26);
      const s = Math.min(1, avail / d.w);
      return box.flex().justify_center().child(image(d.path).w(d.w * s).h(d.h * s));
    }
    if (d?.error) return box.child(v_flex().gap(6)
      .child(div().text_size(12).text_color(t.ansi1 ?? t.dim).child(d.error))
      .child(TextView.markdown(`mmd-${i}`, "```\n" + code + "\n```").text_size(13)));
    return box.child(div().text_size(12).text_color(t.dim).child("Rendering diagram…"));
  }

  rendered(t) {
    const parts = split(this.text);
    return v_flex().w_full().max_w(820).px(28).py(20).children(parts.map((p, i) => p.md != null
      ? TextView.markdown(`doc-${i}`, p.md).selectable(true).text_size(14)
      : this.mermaidView(p.mermaid, i, t)));
  }

  toggle(t) {
    const option = (mode, label) => {
      const on = this.mode === mode;
      return div().id(`md-${mode}`).px(8).py(2).rounded(4).cursor_pointer()
        .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => { if (mode === "raw") this.ensureRaw(); this.mode = mode; cx.notify(); })
        .child(label);
    };
    return h_flex().flex_none().p(2).gap(2).rounded(6).bg(t.chrome).border_1().border_color(t.border).text_size(11.5)
      .child(option("rendered", "Rendered"))
      .child(option("raw", "Raw"));
  }

  render() {
    const t = theme();
    const name = this.file ? this.file.split("/").pop() : "";
    const message = this.error ?? (this.text == null ? "Loading…" : null);
    return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().h(38).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(name))
        .when(message == null, (el) => el.child(this.toggle(t))))
      .child(message != null
        ? div().p(20).text_size(13).text_color(t.dim).child(message)
        : this.mode === "raw" && this.raw
          ? this.source()
          : v_flex().id("md-rendered").flex_1().min_h(0).overflow_y_scrollbar().items_center()
            .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
            .child(this.rendered(t)));
  }
}
