#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ -L "${BASH_SOURCE[0]}" ]]; then
    printf '%s\n' 'Refusing a linked launcher.' >&2
    exit 1
fi
base=$(CDPATH='' cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
exec python3 -I -B "$base/operations.py" restore "$@"
