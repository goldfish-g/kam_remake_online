#!/bin/sh
# Wraps a first-party unit so the web build compiles src/web/<Unit>.web.inc instead of its
# body (Docs/WebPort/DESIGN.md 1.4). Adds three lines after '{$I KaM_Remake.inc}' and one
# before the final 'end.'; the original body is untouched, so upstream changes still merge.
#   tools/webwrap.sh src/render/KM_RenderControl.pas
set -eu
f=$1
u=$(basename "$f" .pas)
grep -q 'KMR_WEB' "$f" && { echo "$f already mentions KMR_WEB; not wrapping" >&2; exit 1; }
n=$(LC_ALL=C grep -n '^{\$I KaM_Remake.inc}' "$f" | head -1 | cut -d: -f1)
[ -n "$n" ] || { echo "no {\$I KaM_Remake.inc} line in $f" >&2; exit 1; }
last=$(LC_ALL=C grep -n '^end\.' "$f" | tail -1 | cut -d: -f1)
[ -n "$last" ] || { echo "no final 'end.' in $f" >&2; exit 1; }
LC_ALL=C awk -v n="$n" -v last="$last" -v u="$u" '
  { eol = ($0 ~ /\r$/) ? "\r" : "" }
  NR == last { print "{$ENDIF}" eol }
  { print }
  NR == n { print "{$IFDEF KMR_WEB}" eol; print "  {$I " u ".web.inc} // the web build'"'"'s version of this unit, in src/web" eol; print "{$ELSE}" eol }
' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
