#!/bin/sh
# Runs the headless fixtures (tests/fixtures/first-set.tsv, Docs/WebPort/WORK.md P1.11) inside the
# toolchain image: each one natively twice and once as WebAssembly in Node, then compares.
#
#   NATIVE=<dir> WASM=<dir> tools/fixtures.sh <game folder> <out dir> [fixture name...]
#
# NATIVE and WASM are the folders holding HeadlessSim and HeadlessSim.wasm, as written by
# KEEP=<dir> tools/build.sh headless-native|headless-wasm. TICKS (default 36000) and EVERY (default
# 1000) set the run length and the check interval. With no names, every fixture in the list runs.
# With TIMING=1, every run also records how long each tick took (HeadlessSim --timing): per run a
# <name>.<run>.timing file in <out dir>, and the summary lines are printed with the results (trial T3).
#
# Only data/ (without speech, songs and video) and each fixture's own folder are streamed into
# the container, which mounts them at /g for both builds, so both see the same files at the same
# path. Results come back into <out dir>: per fixture the check logs native-a, native-b and wasm,
# text dumps of the final tick, the game logs, and each run's standard output and error (standard
# output is kept apart because the results travel back over the container's own).
#
# Comparison: native-a against native-b must be identical; no game log may hold a script compile
# error or exception (a map whose script fails still plays, without it), and the game's warnings
# about a map's script calls must be the same on both targets. Native against WebAssembly compares
# every column of the check logs (tick, seed and save CRC: both builds write the 32-bit save layout
# since 2026-12-03, Docs/WebPort/trials/T2.md) and the final-tick text dumps.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --inside ]; then
  # Container side: /w holds the programs, the list and the game folder g/
  cd /w
  cp -r g /g
  export HOME=/w/home
  mkdir -p "$HOME" /out
  TAB=$(printf '\t')
  grep -v '^#' tests/fixtures/first-set.tsv | while IFS="$TAB" read -r name mission opts source; do
    [ -n "$name" ] || continue
    if [ -n "${ONLY:-}" ]; then
      case " $ONLY " in *" $name "*) ;; *) continue;; esac
    fi
    # $opts is split into words on purpose: it holds options such as "--ai advanced"
    [ "$opts" = - ] && opts=
    for run in native-a native-b; do
      rm -rf /g/Saves
      s=$(date +%s%N)
      ./HeadlessSim --data /g/ --map "/g/$mission" $opts --ticks "$TICKS" --log-every "$EVERY" \
        ${TIMING:+--timing "/out/$name.$run.timing"} \
        --out "/out/$name.$run.check" --log "/out/$name.$run.log" --dump "/out/$name.$run" --dump-tick "$TICKS" \
        > "/out/$name.$run.out" 2> "/out/$name.$run.err" \
        || echo "exit $?" >> "/out/$name.$run.err"
      echo "$name $run: $(( ($(date +%s%N) - s) / 1000000 )) ms" >&2
    done
    rm -rf /g/Saves
    s=$(date +%s%N)
    node web/wasi/node-run.ts --time --mount /g=/g --save "/g/$name.wasm.check=/out/$name.wasm.check" \
      ${TIMING:+--save "/g/$name.wasm.timing=/out/$name.wasm.timing"} \
      --save "/g/$name.wasm.txt=/out/$name.wasm.txt" --save "/g/$name.wasm.log=/out/$name.wasm.log" HeadlessSim.wasm -- \
      --data /g/ --map "/g/$mission" $opts --ticks "$TICKS" --log-every "$EVERY" ${TIMING:+--timing "/g/$name.wasm.timing"} \
      --out "/g/$name.wasm.check" --log "/g/$name.wasm.log" --dump "/g/$name.wasm" --dump-tick "$TICKS" \
      > "/out/$name.wasm.out" 2> "/out/$name.wasm.err" \
      || echo "exit $?" >> "/out/$name.wasm.err"
    echo "$name wasm: $(( ($(date +%s%N) - s) / 1000000 )) ms" >&2
    rm -f /out/*.bin
  done
  tar -c -C /out .
  exit 0
fi

GAME=${1:?usage: NATIVE=<dir> WASM=<dir> tools/fixtures.sh <game folder> <out dir> [fixture...]}
OUT=${2:?usage: NATIVE=<dir> WASM=<dir> tools/fixtures.sh <game folder> <out dir> [fixture...]}
shift 2
ONLY="$*"
: "${NATIVE:?set NATIVE to the folder holding the native HeadlessSim}"
: "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r4}
TICKS=${TICKS:-36000}
EVERY=${EVERY:-1000}
GAME=$(cd "$GAME" && pwd)
mkdir -p "$OUT"

# The folder of every fixture to run, relative to the game folder
TAB=$(printf '\t')
DIRS=$(grep -v '^#' tests/fixtures/first-set.tsv | while IFS="$TAB" read -r name mission opts source; do
  [ -n "$name" ] || continue
  if [ -n "$ONLY" ]; then case " $ONLY " in *" $name "*) ;; *) continue;; esac; fi
  dirname "$mission"
done)
[ -n "$DIRS" ] || { echo "no fixture matches: $ONLY" >&2; exit 2; }

# Several tar streams one after the other; the container reads them with --ignore-zeros
{
  tar -c -C "$NATIVE" HeadlessSim
  tar -c -C "$WASM" HeadlessSim.wasm
  tar -c tools/fixtures.sh tests/fixtures/first-set.tsv web/wasi
  printf '%s\n' "$DIRS" | tar -c -C "$GAME" --transform 's,^,g/,' \
    --exclude='data/sfx/speech.*' --exclude=data/sfx/songs --exclude=data/gfx/video --exclude='*.mi' \
    data -T -
} | docker run --rm -i --network none --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" -e TICKS="$TICKS" -e EVERY="$EVERY" -e ONLY="$ONLY" -e TIMING="${TIMING:-}" "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/fixtures.sh --inside' \
  | tar -x -C "$OUT"

# Compare
status=0
for f in "$OUT"/*.native-a.check; do
  name=$(basename "$f" .native-a.check)
  a="$OUT/$name.native-a.check"; b="$OUT/$name.native-b.check"; w="$OUT/$name.wasm.check"
  rep=$(cmp -s "$a" "$b" && echo identical || echo DIFFERENT)
  [ "$rep" = identical ] || status=1
  lines=$(grep -vc '^#' "$a" || true)
  if [ -s "$w" ]; then
    # First check point where seed or save CRC differ, or where one log has a line the other lacks
    first=$(awk -F'\t' 'NR == FNR { if (!/^#/) line[$1] = $0; n++; next }
                        !/^#/ { m++; if (!($1 in line) || line[$1] != $0) { print $1; found = 1; exit } }
                        END { if (!found && m != n - 1) print "the end (" n - 1 " against " m " lines)" }' "$a" "$w")
    if [ -n "$first" ]; then seeds="differ from tick $first"; status=1; else seeds="identical at all $lines check points"; fi
    # Since toolchain patch 0004 (ExpandFileName) the dumps can match line for line, mission path included
    if [ -s "$OUT/$name.wasm.txt" ] && [ -s "$OUT/$name.native-a.txt" ]; then
      n=$(diff "$OUT/$name.native-a.txt" "$OUT/$name.wasm.txt" | grep -c '^[<>]' || true)
      [ "$n" = 0 ] || status=1
      dump="final-tick text dumps: $n differing lines"
    else
      dump="no final-tick dump (the run ended early; see the .err files)"; status=1
    fi
  else
    seeds="no WebAssembly log"; dump=""; status=1
  fi
  # A script that fails to compile or throws still lets the map play, without it: that fails the
  # fixture. Other script lines are the game's warnings about the map's own calls (such as a
  # group of 0 soldiers); they must be the same on both targets.
  failures=$(cat "$OUT/$name".*.log 2>/dev/null | grep -c -E 'Script compile errors|Exception in script' || true)
  warnn=$(grep 'Script: ' "$OUT/$name.native-a.log" 2>/dev/null | grep -v -c -E 'Script compile errors|Exception in script' || true)
  warnw=$(grep 'Script: ' "$OUT/$name.wasm.log" 2>/dev/null | grep -v -c -E 'Script compile errors|Exception in script' || true)
  script=""
  [ "$failures" = 0 ] || { script="; $failures script errors or exceptions in the game logs"; status=1; }
  [ "$warnn" = 0 ] && [ "$warnw" = 0 ] || script="$script; script warnings: native $warnn, wasm $warnw"
  [ "$warnn" = "$warnw" ] || status=1
  echo "$name: native twice $rep ($lines check points); native vs wasm check logs (seed, save CRC) $seeds; $dump$script"
  if [ -n "${TIMING:-}" ]; then
    for run in native-a native-b wasm; do
      echo "  $run: $(grep -h -o 'timing: .*' "$OUT/$name.$run.err" 2>/dev/null || echo 'no timing line')"
    done
  fi
done
exit $status
