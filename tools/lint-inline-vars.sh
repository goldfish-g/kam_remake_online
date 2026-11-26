#!/bin/sh
# Lists Delphi inline variable declarations in game code (work package P0.4).
# Free Pascal has no such syntax, so each one stops the web build. Exits non-zero if any exist.
# grep runs with -a: some source files hold bytes that make it skip them as binary otherwise.
#
#   var X := Expr;   var X: T := Expr;   for var I := ...   and, inside a body,   var X: T;
cd "$(dirname "$0")/.."
DIRS="src"
[ -d Utils/HeadlessSim ] && DIRS="$DIRS Utils/HeadlessSim"
ASSIGNED='^\s*(for\s+)?var\s+[A-Za-z_][A-Za-z0-9_]*\s*(:[^=;]+)?:='
BARE='^\s{4,}var\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*[A-Za-z_][A-Za-z0-9_<>., ]*;\s*(//.*)?$'
found=$(grep -arnE --include='*.pas' -e "$ASSIGNED" -e "$BARE" $DIRS | grep -v '^src/ext/')
if [ -n "$found" ]; then
  [ "${1:-}" = "--quiet" ] || echo "$found"
  echo "$(echo "$found" | wc -l) inline variable declarations in $(echo "$found" | cut -d: -f1 | sort -u | wc -l) files" >&2
  exit 1
fi
echo "no inline variable declarations" >&2
