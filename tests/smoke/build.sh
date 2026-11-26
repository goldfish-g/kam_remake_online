#!/bin/sh
# Compiles every t_*.lpr natively and for each WebAssembly exception mode the image
# provides. A compile failure is a result, not an error: it is recorded in
# $OUT/compile.tsv and the build carries on.
set -u
OUT=${OUT:-/work/out}
cd "$(dirname "$0")"

MODES=""
for m in exnref legacy bf; do
  [ -d "/opt/fpcwasm/$m" ] && MODES="$MODES $m"
done

mkdir -p "$OUT"
: > "$OUT/compile.tsv"
for src in t_*.lpr; do
  name=${src%.lpr}
  for target in native $MODES; do
    dir="$OUT/$target"
    mkdir -p "$dir/units"
    if [ "$target" = native ]; then
      compiler="fpc-native"
    else
      compiler="fpc-wasm $target"
    fi
    if $compiler -O2 -FE"$dir" -FU"$dir/units" "$src" > "$dir/$name.log" 2>&1; then
      [ "$target" != native ] && [ -f "$dir/$name" ] && mv "$dir/$name" "$dir/$name.wasm"
      printf '%s\t%s\tok\t\n' "$name" "$target" >> "$OUT/compile.tsv"
    else
      reason=$(grep -m1 -E 'Error:|Fatal:' "$dir/$name.log" | cut -c1-200)
      printf '%s\t%s\tFAILED\t%s\n' "$name" "$target" "$reason" >> "$OUT/compile.tsv"
      rm -f "$dir/$name.wasm" "$dir/$name"
    fi
  done
done

# T1h: the same modules after Binaryen's optimiser. Features are named one by one:
# with --all-features the optimiser emits encodings V8 rejects ("unknown import kind").
WASM_OPT_FEATURES="--enable-exception-handling --enable-reference-types --enable-bulk-memory --enable-mutable-globals --enable-sign-ext --enable-nontrapping-float-to-int --enable-multivalue"
if [ -d "$OUT/exnref" ] && command -v wasm-opt >/dev/null 2>&1; then
  mkdir -p "$OUT/exnref-opt"
  for wasm in "$OUT"/exnref/*.wasm; do
    name=$(basename "$wasm")
    if wasm-opt -O3 $WASM_OPT_FEATURES "$wasm" -o "$OUT/exnref-opt/$name" > "$OUT/exnref-opt/$name.log" 2>&1; then
      printf '%s\t%s\tok\t%s -> %s bytes\n' "${name%.wasm}" "exnref-opt" "$(stat -c %s "$wasm")" "$(stat -c %s "$OUT/exnref-opt/$name")" >> "$OUT/compile.tsv"
    else
      printf '%s\t%s\tFAILED\t%s\n' "${name%.wasm}" "exnref-opt" "$(head -c 200 "$OUT/exnref-opt/$name.log" | tr '\n' ' ')" >> "$OUT/compile.tsv"
      rm -f "$OUT/exnref-opt/$name"
    fi
  done
fi

echo "compiled: $(grep -c '	ok	' "$OUT/compile.tsv") ok, $(grep -c '	FAILED	' "$OUT/compile.tsv") failed"
grep '	FAILED	' "$OUT/compile.tsv" || true
