#!/usr/bin/env bash
# How far Bean Jam's engine files have drifted from Tumble Rush's (the files carrying an ENGINE: header).
# Read-only: it prints a diffstat, or the full diff with -v. Fixes worth sharing flow both ways by hand.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TUMBLE="${TUMBLE:-$ROOT/../tumble.slippylabs.com}"
FILES=$(grep -rl '^// ENGINE: shared with tumble' "$ROOT/js" | sed "s#$ROOT/##")
for f in $FILES; do
  if [ ! -f "$TUMBLE/$f" ]; then echo "$f: not in Tumble"; continue; fi
  if [ "${1:-}" = -v ]; then diff -u "$TUMBLE/$f" "$ROOT/$f" || true
  else echo "$f: $(diff "$TUMBLE/$f" "$ROOT/$f" | grep -c '^[<>]' || true) lines differ"; fi
done
