#!/bin/sh
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
version=$(java -version 2>&1 || true)
major=$(printf '%s\n' "$version" | sed -n 's/.*version "\([0-9][0-9]*\).*/\1/p' | head -n 1)
if [ "${major:-0}" -lt 21 ]; then
    echo 'Java 21+ is required: https://adoptium.net/temurin/releases/?version=21' >&2
    exit 1
fi
jar="$here/ahc-lan.jar"
if [ ! -f "$jar" ]; then
    if [ ! -f "$here/build.sh" ]; then
        echo 'ahc-lan.jar is missing. Extract the entire LAN package first.' >&2
        exit 1
    fi
    jar="$here/../../dist/ahc-lan/ahc-lan.jar"
    if [ ! -f "$jar" ]; then sh "$here/build.sh"; fi
fi
exec java -jar "$jar" "$@"
