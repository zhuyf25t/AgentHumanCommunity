#!/bin/sh
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH='' cd -- "$here/../.." && pwd)
out="$repo/dist/ahc-lan"
(
    cd "$repo/frontend"
    if [ ! -x node_modules/.bin/vite ]; then npm ci; fi
    VITE_AHC_SKILL_URL=/skill/SKILL.md npm run build
)
(
    cd "$repo/backend"
    sbt assembly
    set -- target/scala-*/ahc-lan.jar
    if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then echo 'Expected one assembled ahc-lan.jar' >&2; exit 1; fi
    mkdir -p "$out"
    cp "$1" "$out/ahc-lan.jar"
)
cp "$here/start.ps1" "$here/start.sh" "$repo/LAN-PLAY.md" "$out/"
jar --create --file "$repo/dist/ahc-lan.zip" --no-manifest -C "$repo/dist" ahc-lan
echo "LAN package: $repo/dist/ahc-lan.zip"
