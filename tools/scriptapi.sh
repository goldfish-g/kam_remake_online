#!/bin/sh
# Calls every script function the game registers once, natively and as WebAssembly, and compares
# the results (trial T4, Docs/WebPort/trials/T4.md).
#
#   NATIVE=<dir> WASM=<dir> tools/scriptapi.sh <game folder> <out dir>
#
# tests/scriptapi/gen-probe.pl writes the script from src/scripting/KM_Scripting.pas. It runs on a
# copy of the multiplayer map Border Rivers (from the game folder) with Advanced AI on every free
# location, so player 1 has units, houses and groups to pass. The game then plays TICKS ticks
# (default 600) with a check line every 100. Both targets must log the same "API ..." lines and
# write the same check logs. <out dir> gets the script, both game logs, the API lines and the
# check logs. The container is capped at MEM_LIMIT (default 3g).
#
# WRONG=1 calls everything with arguments that make no sense instead, in seven rounds (see
# gen-probe.pl); the lines the game logs about them must be the same too.
set -eu
cd "$(dirname "$0")/.."
GAME=${1:?usage: NATIVE=<dir> WASM=<dir> tools/scriptapi.sh <game folder> <out dir>}
OUT=${2:?usage: NATIVE=<dir> WASM=<dir> tools/scriptapi.sh <game folder> <out dir>}
: "${NATIVE:?set NATIVE to the folder holding the native HeadlessSim}"
: "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
TICKS=${TICKS:-600}
mkdir -p "$OUT"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/g/MapsMP/ApiProbe"
cp "$GAME/MapsMP/Border Rivers/Border Rivers.dat" "$STAGE/g/MapsMP/ApiProbe/ApiProbe.dat"
cp "$GAME/MapsMP/Border Rivers/Border Rivers.map" "$STAGE/g/MapsMP/ApiProbe/ApiProbe.map"
perl tests/scriptapi/gen-probe.pl ${WRONG:+--wrong} src/scripting/KM_Scripting.pas > "$STAGE/g/MapsMP/ApiProbe/ApiProbe.script"
cp "$STAGE/g/MapsMP/ApiProbe/ApiProbe.script" "$OUT/"

{
  tar -c -C "$NATIVE" HeadlessSim
  tar -c -C "$WASM" HeadlessSim.wasm
  tar -c web/wasi
  tar -c -C "$GAME" --transform 's,^,g/,' --exclude=data/sfx --exclude=data/gfx/video --exclude='data/Sprites/*' data
  tar -c -C "$GAME" --transform 's,^,g/,' data/Sprites/Tileset.rxx
  tar -c -C "$STAGE" g/MapsMP/ApiProbe
} | docker run --rm -i --network none --memory "${MEM_LIMIT:-3g}" --memory-swap "${MEM_LIMIT:-3g}" -e TICKS="$TICKS" "$IMAGE" sh -c '
  mkdir -p /w /o && cd /w && tar -x --ignore-zeros
  A="--map /w/g/MapsMP/ApiProbe/ApiProbe.dat --ai advanced --ticks $TICKS --log-every 100"
  timeout 600 ./HeadlessSim --data /w/g/ $A --out /o/native.check --log /o/native.log >/dev/null 2>/o/native.err
  echo "native exit $?" > /o/status
  timeout 900 node web/wasi/node-run.ts --mount /w/g=/w/g --save /w/g/wasm.check=/o/wasm.check \
    --save /w/g/wasm.log=/o/wasm.log HeadlessSim.wasm -- --data /w/g/ $A --out /w/g/wasm.check --log /w/g/wasm.log \
    >/dev/null 2>/o/wasm.err
  echo "wasm exit $?" >> /o/status
  tar -c -C /o .' | tar -x -C "$OUT"

for t in native wasm; do
  grep -a '\] API \|Script: ' "$OUT/$t.log" | sed 's/^.*\] API /API /; s/^[^S]*Script: /Script: /' > "$OUT/$t.api" || true
done
sed 's/^/  /' "$OUT/status"
calls=$(grep -c '^API [A-Z][a-z]*\.' "$OUT/native.api" || true)
diffs=$(diff -a "$OUT/native.api" "$OUT/wasm.api" | grep -c '^[<>]' || true)
excs=$(grep -c ': exception$' "$OUT/native.api" || true)
logs=$(cmp -s "$OUT/native.check" "$OUT/wasm.check" && echo identical || echo DIFFERENT)
echo "script functions called: $calls; results differing native vs wasm: $diffs lines; calls that raised: $excs; check logs $logs"
[ "$calls" -gt 0 ] && [ "$diffs" = 0 ] && [ "$logs" = identical ] && grep -q 'native exit 0' "$OUT/status" && grep -q 'wasm exit 0' "$OUT/status"
