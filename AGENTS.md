# AGENTS.md

Mods for [herdr.app](https://herdr.dev/). `mods/<name>` is linked into `~/.config/herdr-app/mods/<name>` by `install.sh`.

## Docs

- `~/.config/herdr-app/AGENTS.md` — Herdr's reference: mods, commands, layouts
- `~/.config/herdr-app/AGENTS.local.md` — local setup notes, if present
- `~/.config/herdr-app/herdr.d.ts` — app API
- `~/.config/herdr-app/gpui-kit.d.ts` — elements and styles
- `~/.config/herdr-app/mods/` — Herdr's shipped mods, as examples
- `herdr-app commands`, `herdr-app --help`, `hc --help`

## Mods

- Each `mods/<name>/main.js` opens with a comment on its keys, commands and props
- `mods/<name>/mod.json` — `cloned_from` names the shipped mod it started from
- `mods/domain-spaces/*.test.mjs` — `node --test`
