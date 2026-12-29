#!/bin/sh
# Fetches RuneScape Cache Studio (MIT) at the version this was made for,
# applies our few changes to it, and builds the asset service.
set -e
cd "$(dirname "$0")"
REVISION=a273f897268362365a445d18b93b73723ae20288
if [ ! -d studio ]; then
  git init -q studio
  git -C studio fetch -q --depth 1 --filter=blob:limit=400k https://github.com/MrGoodGuy2144/runescape-cache-studio "$REVISION"
  git -C studio -c core.autocrlf=false checkout -q FETCH_HEAD
  git -C studio apply ../studio.patch
fi
[ "$1" = fetch ] || cargo build --release
