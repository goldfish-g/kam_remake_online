#!/bin/sh
# Runs what build.sh produced: the native programs, then each WebAssembly build in Node.
OUT=${OUT:-/work/out}
HERE=$(cd "$(dirname "$0")" && pwd)

echo "### compile"
cat "$OUT/compile.tsv"

echo "### native"
for src in "$HERE"/t_*.lpr; do
  name=$(basename "$src" .lpr)
  if [ -x "$OUT/native/$name" ]; then
    echo "## $name"
    "$OUT/native/$name" 2>&1 || echo "FAIL	$name (process)	exit code $?"
  fi
done

for mode in exnref exnref-opt legacy bf; do
  if [ -d "$OUT/$mode" ]; then
    node --no-warnings "$HERE/run.ts" "$OUT/$mode" "$mode" 2>&1
  fi
done
