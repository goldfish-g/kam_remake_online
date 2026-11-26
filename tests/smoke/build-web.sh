#!/bin/sh
# Assembles the browser version of the smoke test under $OUT/web from what build.sh produced.
set -eu
OUT=${OUT:-/work/out}
HERE=$(cd "$(dirname "$0")" && pwd)
WEB="$OUT/web"
rm -rf "$WEB"
mkdir -p "$WEB/wasi" "$WEB/wasm"

T="node --no-warnings $HERE/web/transpile.ts"
$T "$HERE/../../web/wasi/vfs.ts"  "$WEB/wasi/vfs.js"
$T "$HERE/../../web/wasi/wasi.ts" "$WEB/wasi/wasi.js"
$T "$HERE/harness.ts"             "$WEB/harness.js" "../../web/wasi/=./wasi/"
$T "$HERE/web/worker.ts"          "$WEB/worker.js"
$T "$HERE/web/main.ts"            "$WEB/main.js"
cp "$HERE/web/index.html" "$WEB/index.html"

manifest='{"modes":{'
first=1
for mode in exnref exnref-opt legacy bf; do
  [ -d "$OUT/$mode" ] || continue
  mkdir -p "$WEB/wasm/$mode"
  names=""
  for wasm in "$OUT/$mode"/*.wasm; do
    [ -f "$wasm" ] || continue
    cp "$wasm" "$WEB/wasm/$mode/"
    names="$names\"$(basename "$wasm" .wasm)\","
  done
  [ "$first" = 1 ] || manifest="$manifest,"
  first=0
  manifest="$manifest\"$mode\":[${names%,}]"
done
echo "$manifest}}" > "$WEB/manifest.json"
echo "web build: $(du -sh "$WEB" | cut -f1) in $WEB"
