#!/bin/sh
# The game in the browser (Docs/WebPort/DESIGN.md 3, 4, 6, 10; phase P5): builds the site from the
# web flavour and a game folder, then serves it or runs it headless.
#
#   WEB=<dir> tools/web.sh start <game folder> [port]   serves the site (default port 8767); open
#                                                       http://10.253.0.1:<port>/ over WireGuard
#   tools/web.sh log | stop
#   WEB=<dir> tools/web.sh check <game folder> <out dir> [chromium|firefox|webkit ...]
#                                                       opens it headless in each browser (default
#                                                       all three), keeps a screenshot after the
#                                                       game has started and its console output
#                                                       FLOW=<name> runs tests/web/flows/<name>.json
#                                                       instead: clicks, keys, touch, screenshots
#   tools/web.sh test                                   unit tests of the page's code
#                                                       (tests/web/*.test.ts) in Node
#
# WEB holds KaM_RemakeWeb, as KEEP=<dir> tools/build.sh web writes it. First version of the game
# files (the manifest and caching are P5.6): gzipped tar packs of a subset of the game folder, the
# data folder without sound, video and the release's .rxa atlases (the game builds its atlases
# from the sprites, DESIGN.md 7.4), the tutorials, one campaign and a few maps. Sources travel into
# the containers through docker cp or stdin, so no host path reaches the Docker daemon. Memory caps:
# 3g for the build, 1g for the server, MEM_LIMIT (default 6g) for the browsers.
set -eu
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r4}
BROWSERS_IMAGE=${BROWSERS_IMAGE:-kmr-browsers:latest}
NAME=kmr-web

# Inside the build container, in /w: the site in /w/site
if [ "${1:-}" = --site ]; then
  cd /w
  T="node --no-warnings tests/smoke/web/transpile.ts"
  mkdir -p site/wasi site/worker site/packs
  $T web/wasi/vfs.ts site/wasi/vfs.js
  $T web/wasi/wasi.ts site/wasi/wasi.js
  $T web/wasi/persist.ts site/wasi/persist.js
  for f in worker gl packs idb; do $T web/worker/$f.ts site/worker/$f.js; done
  for f in main keys touch; do $T web/shell/$f.ts site/$f.js; done
  cp web/shell/index.html site/
  cp wasm/KaM_RemakeWeb site/kmr.wasm
  # Packs: the files unpack under /kmr, the game's folder (DESIGN.md 6.1)
  (cd g && tar --format=ustar -c data) > site/packs/base.tar
  (cd g && tar --format=ustar -c Tutorials Campaigns Maps MapsMP) > site/packs/maps.tar
  node -e '
    const fs = require("fs");
    const packs = ["base.tar", "maps.tar"].map((file) => ({ file, bytes: fs.statSync("site/packs/" + file).size }));
    fs.writeFileSync("site/packs.json", JSON.stringify({ packs }));'
  gzip -kf -9 site/kmr.wasm site/packs/*.tar site/*.js site/worker/*.js site/wasi/*.js
  ls -l site site/packs >&2
  exit 0
fi

# The site as a tar archive on standard output, as w/site
build_site() {
  game=$1
  : "${WEB:?set WEB to the folder holding KaM_RemakeWeb (KEEP=<dir> tools/build.sh web)}"
  {
    tar -c tools/web.sh web tests/smoke/web/transpile.ts
    tar -c -C "$WEB" --transform 's,^,wasm/,' KaM_RemakeWeb
    (cd "$game" && tar -c --transform 's,^,g/,' --exclude=data/sfx --exclude=data/gfx/video \
      --exclude='data/Sprites/*.rxa' --exclude='*.mi' \
      data Tutorials 'Campaigns/The Shattered Kingdom' Maps/tsk01 Maps/tpr01 'Maps/Town Defence' \
      'MapsMP/Border Rivers' MapsMP/Canyon)
  } | docker run --rm -i --network none --memory 3g --memory-swap 3g "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/web.sh --site && tar -c -C / w/site'
}

case "${1:-}" in
  start)
    GAME=${2:?usage: WEB=<dir> tools/web.sh start <game folder> [port]}
    PORT=${3:-8767}
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker create --name "$NAME" -p "$PORT:$PORT" --memory 1g --memory-swap 1g "$IMAGE" \
      node --no-warnings /w/server.ts /w/site "$PORT" /w/reports >/dev/null
    tar -c --transform 's,^tests/bench/web/,w/,' tests/bench/web/server.ts | docker cp - "$NAME:/"
    build_site "$GAME" | docker cp - "$NAME:/"
    docker start "$NAME" >/dev/null
    sleep 2
    docker logs "$NAME" 2>&1 | tail -3
    echo "open http://10.253.0.1:$PORT/ (over WireGuard), or http://<build host>:$PORT/"
    ;;
  log)
    docker logs "$NAME" 2>&1 | grep -v '^GET ' ;;
  test)
    tar -c web tests/web | docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x && node --no-warnings --test tests/web/*.test.ts' ;;
  stop)
    docker rm -f "$NAME" >/dev/null ;;
  check)
    GAME=${2:?usage: WEB=<dir> tools/web.sh check <game folder> <out dir> [browser...]}
    OUT=${3:?out dir}
    shift 3
    mkdir -p "$OUT"
    C=kmr-web-check
    docker rm -f "$C" >/dev/null 2>&1 || true
    docker create --name "$C" --init --shm-size=2g --network none --memory "${MEM_LIMIT:-6g}" --memory-swap "${MEM_LIMIT:-6g}" \
      "$BROWSERS_IMAGE" xvfb-run -a -s "-screen 0 1280x1024x24" node /e2e/check.mjs /w/site /out \
      ${FLOW:+--flow /e2e/flows/$FLOW.json} "$@" >/dev/null
    # Beside the Playwright the image installs in /e2e
    tar -c --transform 's,^tests/web/,e2e/,' tests/web/check.mjs tests/web/flows | docker cp - "$C:/"
    build_site "$GAME" | docker cp - "$C:/"
    rc=0
    docker start -a "$C" || rc=$?
    docker cp "$C:/out/." "$OUT/" 2>/dev/null || true
    docker rm "$C" >/dev/null
    exit $rc ;;
  *)
    sed -n '2,22p' "$0" >&2; exit 2 ;;
esac
