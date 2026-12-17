#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

base=$(CDPATH='' cd -P "$(dirname "$0")" && pwd -P) || fail 'Cannot find the launcher directory.'
jar="$base/ahc-lan.jar"
[ -f "$jar" ] && [ ! -L "$jar" ] && [ -r "$jar" ] || fail 'Extract the entire ahc-lan ZIP before starting (missing ahc-lan.jar).'
command -v java >/dev/null 2>&1 || fail 'Install Java 21 or newer and add java to PATH.'
version=$(java -version 2>&1) || fail 'Could not run java -version. Install Java 21 or newer.'
major=$(printf '%s\n' "$version" | sed -n 's/^[^ ]* version "\([0-9][0-9]*\).*$/\1/p' | head -n 1)
[ -n "$major" ] && [ "$major" -ge 21 ] || fail 'Java 21 or newer is required. Check java -version.'
exec java -jar "$jar" "$@"
