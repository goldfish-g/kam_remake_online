#!/bin/sh
# Replays a recorded game natively and as WebAssembly and compares both with the recording: the
# random numbers' seed at the tick of every save the recording holds (trial T5,
# Docs/WebPort/trials/T5.md; for the site's own program tests/web/t7/same.mjs records the game).
#
#   NATIVE=<dir> WASM=<dir> tools/replays.sh <game folder> <recording> <out dir>
#
# <recording> is a folder with Saves/ or SavesMP/ of one game: saves made one after another, each
# with its .sav, .bas and .rpl, as the game's automatic saves are. Every .sav is loaded for its tick
# and seed. The newest one's replay is then played from the game's start to the last of these ticks.
# <out dir> gets the recording's ticks and seeds, both check logs, and a dump of the last state as
# text from the save and from both replays, which must be the same too. The container is capped at
# MEM_LIMIT (default 4g). The programs must be of the revision the recording was made with: for the
# official release that is the port on its source (T5.md).
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --inside ]; then
  cd /w
  export HOME=/w/home
  mkdir -p /o /g "$HOME"
  cp -r g/data /g/
  for f in s/*/*.sav; do
    n=$(basename "$f" .sav)
    ./HeadlessSim --data /g/ --sav "/w/$f" --ticks 0 --out "/o/one" > /dev/null 2>> /o/recorded.err || true
    printf '%s\t%s\n' "$(tail -n 1 /o/one | cut -f1,2)" "$n"
  done | awk -F'\t' '$1 + 0 > 0' | sort -n > /o/recorded
  rm -f /o/one
  [ -s /o/recorded ] || { echo "no save could be read" > /o/result; tar -c -C /o .; exit 0; }
  max=$(tail -n 1 /o/recorded | cut -f1)
  last=$(tail -n 1 /o/recorded | cut -f3)
  every=$(awk 'function g(a, b, t) { while (b) { t = a % b; a = b; b = t } return a } { x = g(x, $1) } END { print x }' /o/recorded)
  ./HeadlessSim --data /g/ --sav "/w/s/$last/$last.sav" --ticks 0 --dump /o/recorded --dump-tick "$max" > /dev/null 2>> /o/recorded.err || true
  ./HeadlessSim --data /g/ --replay "/w/s/$last/$last.bas" --ticks "$max" --log-every "$every" --out /o/native.check \
    --dump /o/native --dump-tick "$max" > /dev/null 2> /o/native.err &
  node web/wasi/node-run.ts --mount /g=/g --mount /w/s=/w/s --save /g/wasm.check=/o/wasm.check --save /g/wasm.txt=/o/wasm.txt HeadlessSim.wasm -- \
    --data /g/ --replay "/w/s/$last/$last.bas" --ticks "$max" --log-every "$every" --out /g/wasm.check \
    --dump /g/wasm --dump-tick "$max" > /dev/null 2> /o/wasm.err &
  wait
  rm -f /o/*.bin
  for t in native wasm; do
    awk -F'\t' -v t=$t 'NR == FNR { if ($1 !~ /^#/) s[$1] = $2; next }
      { n++; if (!($1 in s)) none++; else if (s[$1] == $2) same++; else if (!first) first = $1 }
      END { printf "%s: same seed at %d of %d saves up to tick %s%s%s\n", t, same, n, $1, first ? "; differs from tick " first : "", none ? "; " none " not reached" : "" }' /o/$t.check /o/recorded
  done > /o/result
  tar -c -C /o .
  exit 0
fi

GAME=${1:?usage: NATIVE=<dir> WASM=<dir> tools/replays.sh <game folder> <recording> <out dir>}
RECORDING=${2:?a folder with Saves/ or SavesMP/}
OUT=${3:?out dir}
: "${NATIVE:?set NATIVE to the folder holding the native HeadlessSim}"
: "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
SAVES=Saves; [ -d "$RECORDING/Saves" ] || SAVES=SavesMP
mkdir -p "$OUT"
{
  tar -c -C "$NATIVE" HeadlessSim
  tar -c -C "$WASM" HeadlessSim.wasm
  tar -c tools/replays.sh web/wasi
  tar -c -C "$GAME" --transform 's,^,g/,' --exclude=data/sfx --exclude=data/gfx/video --exclude='data/Sprites/*' data
  tar -c -C "$GAME" --transform 's,^,g/,' data/Sprites/Tileset.rxx
  tar -c -C "$RECORDING" --transform "s,^$SAVES,s," "$SAVES"
} | docker run --rm -i --network none --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/replays.sh --inside' | tar -x -C "$OUT"

# What the state holds of the game's calculation. Two things differ between a game and its replay by
# the game's own design: the result so far, which stands after the seed, and the messages the local
# player was shown, which end the file
state() {
  awk '{ line[NR] = $0 } /^\[StackMessage\]/ && !cut { cut = NR - 1 }
    END { if (!cut) cut = NR
      for (i = 1; i < cut; i++) { if (line[i - 1] ~ /^\[UIDTracker\]/) sub(/ [0-9A-F]+h *\r?$/, "", line[i]); print line[i] } }' "$1"
}

# Compare
status=0
name=$(basename "$RECORDING")
while read -r line; do
  echo "$name $line"
  case "$line" in *differs*|*'not reached'*|no*) status=1;; esac
done < "$OUT/result"
cmp -s "$OUT/native.check" "$OUT/wasm.check" && echo "$name native and wasm: every check line identical" || { echo "$name native and wasm: check lines DIFFER"; status=1; }
for t in native wasm; do
  if [ ! -s "$OUT/recorded.txt" ] || [ ! -s "$OUT/$t.txt" ]; then echo "$name $t: no dump to compare"; status=1; continue; fi
  state "$OUT/recorded.txt" > "$OUT/recorded.state"; state "$OUT/$t.txt" > "$OUT/$t.state"
  n=$(diff "$OUT/recorded.state" "$OUT/$t.state" | grep -c '^[<>]' || true)
  if [ "$n" = 0 ]; then echo "$name $t: the last state is the recording's, all $(wc -l < "$OUT/$t.state") lines"
  else echo "$name $t: the last state differs from the recording's in $n lines (recorded.state, $t.state)"; status=1; fi
done
exit $status
