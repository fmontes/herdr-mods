# herdr-mods

My mods for [herdr.app](https://herdr.dev/). Herdr runs them straight from this repo: each folder in `mods/` is linked into `~/.config/herdr-app/mods/`, and Herdr reloads a mod within a second of a file changing.

## Install

```sh
./install.sh
```

It links every folder in `mods/` and is safe to re-run. A real folder already in Herdr's `mods/` with the same name is moved to `~/.config/herdr-app/mods-backup/` first. Set `HERDR_APP_HOME` to install into another app folder.

## Mods

| Mod | What it does |
|---|---|
| [`domain-spaces`](mods/domain-spaces/) | The sidebar: spaces grouped into domains (Work, Business, Personal…), one set of domains per machine, agents under each space, worktrees under their checkout. A clone of Herdr's `spaces`. |
| [`my-space-menu`](mods/my-space-menu/) | Right-click menus for spaces, tabs and panes, including New / Open worktree for git spaces. A clone of Herdr's `menu`. |
| [`my-files`](mods/my-files/) | The Files panel. Clicking a markdown file, image or video opens it in the viewers below. A clone of Herdr's `files`. |
| [`markdown`](mods/markdown/) | Renders a markdown file in a pane, including mermaid diagrams. |
| [`image`](mods/image/) | Shows an image in a pane: zoom, pan, pinch, and ← / → through the folder. |
| [`video`](mods/video/) | Plays a video in a pane: play / pause, seek bar, sound, 1× / 1.5× / 2× speed. |
| [`go-to`](mods/go-to/) | A tab picker that puts spaces needing attention first. A clone of Herdr's `picker`. |

Each `main.js` starts with a comment covering its keys, commands and how to open it by hand.

## Needs

Mods stay self-contained: no global installs. Libraries are vendored into the mod folder, and everything else is a tool already on the Mac.

- `markdown` draws mermaid with [`vendor/mermaid.min.js`](mods/markdown/vendor/) in headless Google Chrome (or Chromium, Edge, Brave).
- `video` needs `ffmpeg` and `ffprobe` (`brew install ffmpeg`), and plays sound with macOS's `afplay`.

## Not here

- The layout that places these mods (`~/.config/herdr-app/layouts/my-main.json`). Herdr owns layout files.
- Domain assignments, which Herdr keeps in `~/.config/herdr-app/shared.json` with other app state.

## Develop

`herdr-app check ~/.config/herdr-app/mods/<name>` loads a mod headlessly and reports errors. `herdr-app status` lists errors from the running app. `domain-spaces` has unit tests: `cd mods/domain-spaces && node --test *.test.mjs`.

Herdr writes `gpui-kit.d.ts` and `jsconfig.json` into each mod folder for editors; they are ignored here. `~/.config/herdr-app/AGENTS.md` is the API reference.
