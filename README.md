# herdr-mods

Mods for [Herdr](https://herdr.dev/), the native macOS app for terminals and coding agents. They add a sidebar that groups spaces into domains, worktree actions in the right-click menu, and in-pane viewers for markdown (with mermaid diagrams), images and video.

Built and tested on herdr-app 0.1.20, macOS.

## What's here

| Mod | What you get |
|---|---|
| [`domain-spaces`](mods/domain-spaces/) | Sidebar. Spaces grouped into domains (Work, Business, Personal, Experiments, Ungrouped by default), a separate set of domains for each connected machine, agents listed under their space, worktrees nested under their checkout. Right-click a domain header to add, rename, recolor or remove domains. Started from Herdr's `spaces`. |
| [`my-space-menu`](mods/my-space-menu/) | Right-click menu for spaces in `domain-spaces`, with Herdr's New worktree / Open worktree for any space inside a git repo. Started from Herdr's `menu`. |
| [`my-files`](mods/my-files/) | Files panel. Clicking a `.md` file, an image or a video opens it in the matching viewer, beside the focused pane. Started from Herdr's `files`. |
| [`markdown`](mods/markdown/) | Markdown viewer with a rendered / source toggle. ` ```mermaid ` blocks render as diagrams. Re-renders on save. |
| [`image`](mods/image/) | Image viewer. Fit or 100%, zoom with pinch, ⌘-scroll or `+` / `-`, drag to pan, `←` / `→` through the folder's images. |
| [`video`](mods/video/) | Video player. Play / pause, seek bar, sound, 1× / 1.5× / 2× speed. `mp4 m4v mov webm mkv avi`. |
| [`go-to`](mods/go-to/) | Tab picker that lists spaces needing attention first. Started from Herdr's `picker`. |

Each mod's `main.js` starts with a comment listing its keys, commands and props.

## Requirements

- [Herdr](https://herdr.dev/download/)
- `markdown` diagrams: Google Chrome, Chromium, Microsoft Edge or Brave in `/Applications`. Mermaid itself is bundled.
- `video`: `ffmpeg` (`brew install ffmpeg`). Sound uses macOS's built-in `afplay`.

## Install

```sh
git clone https://github.com/fmontes/herdr-mods.git
cd herdr-mods
./install.sh
```

`install.sh` links each folder in `mods/` into `~/.config/herdr-app/mods/`. Herdr loads mods from there and reloads them on save, so `git pull` updates them in place. Re-running is safe. A folder already in Herdr's `mods/` with the same name is moved to `~/.config/herdr-app/mods-backup/`. Set `HERDR_APP_HOME` for a different app folder.

To install only some mods, link them yourself:

```sh
ln -s "$PWD/mods/video" ~/.config/herdr-app/mods/video
```

## Turn them on

The viewers (`markdown`, `image`, `video`) work as soon as they're installed. `my-files` opens them on click, or open one by hand:

```sh
herdr-app do pane.split '{"direction":"right","mod":"video","props":{"file":"/path/to/clip.mp4"}}'
```

The panels replace Herdr's own in a layout. Herdr's shipped layouts are its own, so clone one first: ask Herdr's agent to clone the `main` layout, or copy `~/.config/herdr-app/layouts/main.json` to `my-main.json`. Then, in your copy:

- `"mod": "spaces"` → `"mod": "domain-spaces"` for the sidebar. `my-space-menu` comes with it.
- `"mod": "files"` → `"mod": "my-files"` for the Files panel.

`go-to` needs a key. In `~/.config/herdr-app/keys.json`:

```json
"cmd-p": "mod.open:go-to"
```

## Uninstall

Delete the links in `~/.config/herdr-app/mods/`, and point your layout back at `spaces` and `files`. Domain assignments are stored in Herdr's `~/.config/herdr-app/shared.json` under `space.domains`.

## Development

- `herdr-app check ~/.config/herdr-app/mods/<name>` loads a mod and reports errors
- `herdr-app status` shows errors from the running app
- `cd mods/domain-spaces && node --test *.test.mjs` runs the sidebar's tests
- Herdr's mod API reference lives in `~/.config/herdr-app/AGENTS.md`, `herdr.d.ts` and `gpui-kit.d.ts`. See [AGENTS.md](AGENTS.md).

## License

[Apache-2.0](LICENSE), the same as Herdr. `domain-spaces`, `my-space-menu`, `my-files` and `go-to` are modified copies of Herdr's shipped mods. `markdown` bundles [mermaid](https://github.com/mermaid-js/mermaid) under the MIT license. See [NOTICE](NOTICE).
