#!/bin/sh
# Plays made-up scripts natively and as WebAssembly and compares the two, to check changes to how
# scripts are run or to what their calls cost (Docs/WebPort/trials/heavy-scripts.md).
#
#   NATIVE=<dir> WASM=<dir> tools/scripts.sh <game folder> <out dir> [script...]
#
# A script is a name in tests/scripts (calls, calc, text, passing, errors, nocompile), the path of any
# .script file, or random:<first>-<last>, which writes one script per seed with
# tests/scripts/gen-random.pl. Without names: these six, and random:1-60. Each runs on a copy of the
# multiplayer map Border Rivers (from the game folder) with Advanced AI on every free location, for
# TICKS ticks (default 300) with a check line every 25.
#
# Must be the same: tick, seed and save CRC at every check line (the save holds the script's global
# variables), and every line about scripts in the game log (what they log, their errors and the
# game's warnings about their calls). A script must compile, except nocompile. Random scripts that
# take more than LIMIT seconds (default 60) are reported, not skipped silently. <out dir> gets one
# folder per script with the script, both logs and check logs, and result.tsv.
#
# If NATIVE holds a HeadlessSim.wasm instead of a native HeadlessSim, two WebAssembly builds are
# compared with each other; the script resized is for that alone (see there).
#
# TIMING=1 also prints the mean tick of both. JOBS (default 3) scripts run at once, in a container
# capped at MEM_LIMIT (default 4g) that gives way to others (CPU_SHARES, default 256).
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --one ]; then
  # Container side, one script: $2 is its name
  set +e
  n=$2; o=/o/$n; mkdir -p "$o" "/tmp/$n/MapsMP/$n" "/tmp/$n/home"
  ln -s /w/g/data "/tmp/$n/data"
  for e in dat map; do cp "/w/g/MapsMP/Border Rivers/Border Rivers.$e" "/tmp/$n/MapsMP/$n/$n.$e"; done
  cp "/w/s/$n.script" "/tmp/$n/MapsMP/$n/"; cp "/w/s/$n.script" "$o/"
  A="--ai advanced --ticks $TICKS --log-every 25 ${TIMING:+--timing /tmp/$n/timing}"
  wasm() { # as what, which HeadlessSim.wasm
    timeout $((LIMIT * 2)) node web/wasi/node-run.ts --mount "/w/g/data=/tmp/$n/data" --mount "/tmp/$n/MapsMP=/tmp/$n/MapsMP" \
      --save "/tmp/$n/check=$o/$1.check" --save "/tmp/$n/log=$o/$1.log" "$2" -- \
      --data "/tmp/$n/" --map "/tmp/$n/MapsMP/$n/$n.dat" $A --out "/tmp/$n/check" --log "/tmp/$n/log" > /dev/null 2> "$o/$1.err"
  }
  if [ -e HeadlessSim ]; then
    HOME="/tmp/$n/home" timeout "$LIMIT" ./HeadlessSim --data "/tmp/$n/" --map "/tmp/$n/MapsMP/$n/$n.dat" $A \
      --out "$o/native.check" --log "$o/native.log" > /dev/null 2> "$o/native.err"; rn=$?
  else
    wasm native ref/HeadlessSim.wasm; rn=$?
  fi
  wasm wasm HeadlessSim.wasm; rw=$?
  for t in native wasm; do
    grep -a 'Script: \|\] ERR \|\] RND \|^\[Error\]' "$o/$t.log" 2>/dev/null | sed 's/^[^S]*Script: /Script: /; s/^.*\] \(ERR\|RND\) /\1 /' > "$o/$t.lines"
  done
  r=same
  cmp -s "$o/native.check" "$o/wasm.check" || r='CHECK LOGS DIFFER'
  cmp -s "$o/native.lines" "$o/wasm.lines" || r='LINES DIFFER'
  if grep -q 'Script compile errors' "$o/native.lines"; then [ "$n" = nocompile ] || r='DOES NOT COMPILE'
  elif [ "$n" = nocompile ]; then r='COMPILES'; fi
  [ $rn = 0 ] && [ $rw = 0 ] && [ -s "$o/native.check" ] || r="EXIT native $rn wasm $rw"
  mean() { sed -n 's/.*mean \([0-9.]*\) ms.*/\1 ms/p' "$1"; }
  printf '%s\t%s\t%s lines, %s errors\t%s\n' "$n" "$r" "$(wc -l < "$o/native.lines")" \
    "$(grep -c 'Exception in script' "$o/native.lines")" "${TIMING:+native $(mean "$o/native.err"), wasm $(mean "$o/wasm.err")}" | tee "$o/result.tsv" >&2
  rm -rf "/tmp/$n"
  exit 0
fi

GAME=${1:?usage: NATIVE=<dir> WASM=<dir> tools/scripts.sh <game folder> <out dir> [script...]}
OUT=${2:?usage: NATIVE=<dir> WASM=<dir> tools/scripts.sh <game folder> <out dir> [script...]}
shift 2
: "${NATIVE:?set NATIVE to the folder holding the native HeadlessSim}"
: "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
[ $# -gt 0 ] || set -- calls calc text passing errors nocompile random:1-60
mkdir -p "$OUT"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/s"
for s in "$@"; do
  case "$s" in
    random:*-*)
      r=${s#random:}
      for i in $(seq "${r%-*}" "${r#*-}"); do perl tests/scripts/gen-random.pl "$i" > "$STAGE/s/random$i.script"; done;;
    *.script) cp "$s" "$STAGE/s/";;
    *) cp "tests/scripts/$s.script" "$STAGE/s/";;
  esac
done

{
  if [ -e "$NATIVE/HeadlessSim" ]; then tar -c -C "$NATIVE" HeadlessSim; else tar -c -C "$NATIVE" --transform 's,^,ref/,' HeadlessSim.wasm; fi
  tar -c -C "$WASM" HeadlessSim.wasm
  tar -c web/wasi tools/scripts.sh
  tar -c -C "$STAGE" s
  tar -c -C "$GAME" --transform 's,^,g/,' --exclude=data/sfx --exclude=data/gfx/video --exclude='data/Sprites/*' data
  tar -c -C "$GAME" --transform 's,^,g/,' data/Sprites/Tileset.rxx 'MapsMP/Border Rivers'
} | docker run --rm -i --network none --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" --cpu-shares "${CPU_SHARES:-256}" \
    -e TICKS="${TICKS:-300}" -e LIMIT="${LIMIT:-60}" -e TIMING="${TIMING:-}" "${IMAGE:-kmr-toolchain:fpc-37918075-r5}" sh -c '
  mkdir -p /w /o && cd /w && tar -x --ignore-zeros
  ls s | sed "s/\.script$//" | sort -V | xargs -P '"${JOBS:-3}"' -n 1 sh tools/scripts.sh --one
  tar -c -C /o .' | tar -x -C "$OUT"
cat "$OUT"/*/result.tsv | sort -V > "$OUT/result.tsv"
awk -F'\t' '{ n++; if ($2 == "same") s++; else { print "  " $0 } } END { printf "%d scripts, %d the same\n", n, s; exit s != n }' "$OUT/result.tsv"
