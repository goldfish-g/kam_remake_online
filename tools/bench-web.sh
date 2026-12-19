#!/bin/sh
# Serves the T3 speed test page (tests/bench/web) from the build host, for a browser on another
# device such as the reference phone (Docs/WebPort/trials/T3.md). The page runs HeadlessSim.wasm in
# a worker on each scenario of tests/bench/scenarios.json, shows the game's minimap and a chart of
# tick times while it runs, and sends the timings and check log back.
#
#   WASM=<dir> [WASM_R16397=<dir> PC_REPLAY=<dir>] tools/bench-web.sh start <game folder> [port]
#   tools/bench-web.sh results <dir>      # copies the reports received so far into <dir>
#   tools/bench-web.sh log                # the server's output: one REPORT line per result
#   tools/bench-web.sh stop
#
# WASM holds the branch's HeadlessSim.wasm. The scenario that replays the official PC game needs a
# HeadlessSim.wasm built from the release's revision (WASM_R16397, see T5.md) and the folder of the
# official autosave whose replay it plays (PC_REPLAY, holding autosave01.bas and autosave01.rpl);
# without them that scenario is left out. Default port 8766.
#
# Only the files the simulation reads are packed (about 20 MB: definitions, texts, fonts, palettes,
# the terrain tile sprites) with the fixture maps. Sources are copied into the container with
# docker cp, so no host path reaches the Docker daemon.
set -eu
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r4}
NAME=kmr-bench-web

if [ "${1:-}" = --inside ]; then
  cd /w
  T="node --no-warnings tests/smoke/web/transpile.ts"
  mkdir -p site/wasi site/packs
  $T web/wasi/vfs.ts site/wasi/vfs.js
  $T web/wasi/wasi.ts site/wasi/wasi.js
  $T tests/bench/web/worker.ts site/worker.js
  $T tests/bench/web/main.ts site/main.js
  cp tests/bench/web/index.html HeadlessSim.wasm site/
  [ -f r16397/HeadlessSim.wasm ] && cp r16397/HeadlessSim.wasm site/HeadlessSim-r16397.wasm
  tar --format=ustar -c -C g . > site/packs/game.tar
  [ -d replay ] && tar --format=ustar -c -C replay . > site/packs/pc-replay.tar
  # Only the scenarios whose module and packs are here
  node -e '
    const fs = require("fs");
    const all = JSON.parse(fs.readFileSync("tests/bench/scenarios.json", "utf8"));
    const ok = all.filter((s) => fs.existsSync("site/" + (s.module ?? "HeadlessSim.wasm"))
      && s.packs.every((p) => fs.existsSync("site/packs/" + p + ".tar")));
    fs.writeFileSync("site/scenarios.json", JSON.stringify(ok));
    console.error("scenarios: " + ok.map((s) => s.name).join(", "));'
  gzip -kf -9 site/*.wasm site/packs/*.tar
  ls -l site site/packs >&2
  exec node --no-warnings tests/bench/web/server.ts site "$PORT" /reports
fi

case "${1:-}" in
  start)
    GAME=${2:?usage: WASM=<dir> tools/bench-web.sh start <game folder> [port]}
    PORT=${3:-8766}
    : "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker create --name "$NAME" -p "$PORT:$PORT" --memory 1g --memory-swap 1g -e PORT="$PORT" "$IMAGE" sh /w/tools/bench-web.sh --inside >/dev/null
    TAB=$(printf '\t')
    MAPS=$(grep -v '^#' tests/fixtures/first-set.tsv | while IFS="$TAB" read -r name mission opts source; do
      [ -n "$name" ] && dirname "$mission"; done)
    {
      tar -c -C "$WASM" HeadlessSim.wasm
      [ -z "${WASM_R16397:-}" ] || tar -c -C "$WASM_R16397" --transform 's,^,r16397/,' HeadlessSim.wasm
      [ -z "${PC_REPLAY:-}" ] || tar -c -C "$PC_REPLAY" --transform 's,^,replay/Saves/autosave01/,' autosave01.bas autosave01.rpl
      tar -c tools/bench-web.sh tests/bench tests/smoke/web/transpile.ts web/wasi
      (cd "$GAME" && printf '%s\n' data/defines data/text data/gfx/fonts data/gfx/*.bbm data/locales.txt \
        data/Sprites/Tileset.rxx && printf '%s\n' "$MAPS") \
        | tar -c -C "$GAME" --transform 's,^,g/,' --exclude='*.mi' -T -
    } | docker run --rm -i --network none --memory 2g --memory-swap 2g "$IMAGE" sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && tar -c -C / w' \
      | docker cp - "$NAME:/"
    docker start "$NAME" >/dev/null
    sleep 2
    docker logs "$NAME" 2>&1 | grep -E 'scenarios:|serving'
    echo "open http://10.253.0.1:$PORT/ on the phone (over WireGuard), or http://<build host>:$PORT/"
    ;;
  results)
    OUT=${2:?usage: tools/bench-web.sh results <dir>}
    mkdir -p "$OUT"
    docker cp "$NAME:/reports/." "$OUT/"
    ;;
  log)
    docker logs "$NAME" 2>&1 | grep -v '^GET '
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null
    ;;
  *)
    sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
