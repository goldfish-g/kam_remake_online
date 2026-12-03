#!/bin/sh
# Lists Delphi inline variable declarations in game code (work package P0.4).
# Free Pascal has no such syntax, so each one stops the web build. Exits non-zero if any exist.
#
#   var X := Expr;   var X: T := Expr;   for var I := ...   and, inside a body,   var X: T;
#
# The last form looks exactly like an ordinary one-line var section of a nested routine,
# so it is reported only when the line before it is not a routine header.
# Files are read as bytes: some source files are not UTF-8.
cd "$(dirname "$0")/.."
DIRS="src"
[ -d Utils/HeadlessSim ] && DIRS="$DIRS Utils/HeadlessSim"
found=$(find $DIRS -name '*.pas' -not -path 'src/ext/*' | sort | while read -r f; do
  LC_ALL=C awk -v f="$f" '
    { line = $0; sub(/\r$/, "", line) }
    line ~ /^[ \t]*(for[ \t]+)?var[ \t]+[A-Za-z_][A-Za-z0-9_]*[ \t]*(:[^=;]+)?:=/ { print f ":" FNR ":" line }
    line ~ /^    +var[ \t]+[A-Za-z_][A-Za-z0-9_]*[ \t]*:[ \t]*[A-Za-z_][A-Za-z0-9_<>., ]*;[ \t]*(\/\/.*)?$/ {
      if (prev !~ /^[ \t]*(class[ \t]+)?(procedure|function|constructor|destructor)[ \t]/) print f ":" FNR ":" line
    }
    line !~ /^[ \t]*$/ { prev = line }
  ' "$f"
done)
if [ -n "$found" ]; then
  [ "${1:-}" = "--quiet" ] || echo "$found"
  echo "$(echo "$found" | wc -l) inline variable declarations in $(echo "$found" | cut -d: -f1 | sort -u | wc -l) files" >&2
  exit 1
fi
echo "no inline variable declarations" >&2
