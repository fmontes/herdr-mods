# AGENTS.md

This repo holds mods for [herdr.app](https://herdr.dev/), a native terminal app whose UI is built from JavaScript mods. Each folder in `mods/` is a mod. `install.sh` links it into `~/.config/herdr-app/mods/<name>`, so Herdr runs it straight from here and reloads within a second of a save.

## Read these first

Herdr writes its own documentation into the app folder on every start, matched to the installed version. It is more accurate than the website or anything remembered, so read it before writing mod code:

1. `~/.config/herdr-app/AGENTS.md` — the reference. Start with "Mods: `mods/<name>/`" (the mod format, "A mod", "UI", "The `herdr` module", "Check before you finish"), then "Commands", "Layouts" and "Keep in mind" as needed. It also covers what mods can't do: no HTML, CSS, DOM, Node APIs or `setTimeout`.
2. `~/.config/herdr-app/AGENTS.local.md`, if it exists — the person's own notes on their setup.
3. `~/.config/herdr-app/herdr.d.ts` — the app's data and functions: `spaces`, `panes`, `run`, `exec`, `shared` / `setShared`, `nextCommand`, `openOverlay`, `settings`, `theme`.
4. `~/.config/herdr-app/gpui-kit.d.ts` — every element and style method (`div`, `image`, `svg`, `Button`, `v_flex`, `on_mouse_*`, `cx.timer`, `cx.spawn`). The type files are the truth: if a method isn't there, it doesn't exist.
5. `~/.config/herdr-app/mods/<shipped mod>/main.js` — Herdr's own mods (`spaces`, `files`, `menu`, `picker`, `worktree`…) are working examples of the same API.

Herdr also writes `gpui-kit.d.ts` and `jsconfig.json` into each mod folder for editors. They are gitignored here; don't edit or commit them.

`herdr-app commands` prints every app command with its arguments. `hc --help` covers herdr-core, which runs the terminals and agents.

## Check your work

- `herdr-app check ~/.config/herdr-app/mods/<name>` loads a mod headlessly and reports errors. Run it after every change.
- `herdr-app status` lists errors from the running app; `"errors": []` is clean.
- `herdr-app shot <file.png>` saves a screenshot of the window. Look at it: a mod can load without errors and still draw wrong.
- `herdr-app do <command> '<json args>'` runs a command. Open a viewer by hand with `herdr-app do pane.split '{"direction":"right","mod":"video","props":{"file":"/abs/path"}}'`, and close it with `pane.close` when done. It splits whatever pane has focus, which is usually the one the person is working in, so close test panes promptly.
- To drive a mod from the shell, give it a `nextCommand()` loop (see `video` and `image`), then call `herdr-app do <mod>.<command>`.
- `domain-spaces` has unit tests: `cd mods/domain-spaces && node --test *.test.mjs`. Keep them passing; `space-links.test.mjs` loads `main.js` with a fake `herdr` and must be updated when the sidebar's state or element ids change.

## Rules learned in this repo

- **Self-contained.** No global installs (`npm -g`, new Homebrew packages). Vendor libraries into the mod folder (`markdown/vendor/mermaid.min.js`) and use tools already on the Mac (`sips`, `afplay`, headless Chrome, Homebrew's `ffmpeg`). Look tools up by absolute path; `exec` doesn't get a login shell's `PATH`.
- **New mod: write `mod.json` with `"place": "none"` before `main.js`.** Otherwise Herdr adds the mod to the layout as a block on its own.
- **`render()` only describes.** No state creation, `cx.spawn` or `cx.notify()` inside it. Start async work from `init`, from event handlers, or from timers.
- **No timers for animation.** Use native `.frames()` or animated images. A timer is fine for real work (video playback, polling); cancel it when idle.
- **`image()` only opens files under `~/.config/herdr-app`.** Viewers copy or generate into `data/<mod>/` and delete their files in `close()`.
- **Zoom.** Event positions and `on_size_change` sizes are window px; styles like `.w()` and `.left()` take px / `settings().zoom`. Divide before drawing anything sized from an event or a measured size.
- **Clean up processes.** A mod that starts a background process (`afplay` in `video`) must stop it on pause, close and Herdr quitting. Find it by a path unique to the pane rather than a saved PID.
- **Per-machine state.** `domain-spaces` keeps domains under `space.domains` (this computer) and `space.domains@<machine>`. Always pass the machine explicitly; never guess it.
- **Clones of shipped mods** (`my-files` from `files`, `my-space-menu` from `menu`, `domain-spaces` from `spaces`, `go-to` from `picker`) record it in `mod.json` under `cloned_from`. Change the clone here; never edit Herdr's shipped mods in `~/.config/herdr-app/mods/`.
- **Not in this repo:** the layout that places these mods (`~/.config/herdr-app/layouts/my-main.json`) and `shared.json` (app state, including domain assignments). Back up `shared.json` before any change that writes domains.

## Mods

| Mod | What it is |
|---|---|
| `domain-spaces` | The sidebar: spaces grouped into domains per machine, agents under each space, worktrees under their checkout |
| `my-space-menu` | Right-click menus, including New / Open worktree |
| `my-files` | The Files panel; opens markdown, images and videos in the viewers below |
| `markdown` | Markdown viewer with mermaid diagrams |
| `image` | Image viewer with zoom, pan and folder browsing |
| `video` | Video player: frames from ffmpeg, sound through afplay, 1× / 1.5× / 2× speed |
| `go-to` | Tab picker |

Each `main.js` starts with a comment covering its keys, commands and how to open it by hand. Keep that comment current when behavior changes.
