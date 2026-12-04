#!/bin/sh
# Links each folder in mods/ into Herdr's mods folder, so Herdr runs them from this repo.
# A real folder already there is moved to ~/.config/herdr-app/mods-backup/ first
# (not beside it: Herdr would load a copy left in mods/ as another mod).
set -e
repo=$(cd "$(dirname "$0")" && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
mkdir -p "$app/mods"
for src in "$repo"/mods/*/; do
  name=$(basename "$src"); src=${src%/}; dest="$app/mods/$name"
  if [ -L "$dest" ] && [ "$(readlink "$dest")" = "$src" ]; then echo "  [skip]    $name"; continue; fi
  if [ -L "$dest" ]; then rm "$dest"
  elif [ -e "$dest" ]; then
    mkdir -p "$app/mods-backup"; bak="$app/mods-backup/$name-$(date +%Y%m%d-%H%M%S)"
    mv "$dest" "$bak"; echo "  [backup]  $name -> $bak"
  fi
  ln -s "$src" "$dest"; echo "  [linked]  $name"
done
