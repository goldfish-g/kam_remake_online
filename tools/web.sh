#!/bin/sh
# The game in the browser (Docs/WebPort/DESIGN.md 3, 4, 6, 7, 10; phase P5): builds the site from
# the web flavour and a game folder, then serves it or runs it headless.
#
#   WEB=<dir> tools/web.sh site <game folder> <site dir>
#                                                       builds the site into <site dir>
#   WEB=<dir> tools/web.sh code <site dir>              puts new scripts and module into a site
#                                                       built before, keeping its game files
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
# WEB holds KaM_RemakeWeb, as KEEP=<dir> tools/build.sh web writes it. With SITE=<site dir>, start
# and check use a site built before instead of building one; WEB and the game folder are then not
# read. The game's files are made by web/tools/pack.ts (DESIGN.md 7): manifest.json, and packs and
# on-demand files under assets/, named by SHA-256. Sources travel into the containers through
# docker cp or stdin, so no host path reaches the Docker daemon. Memory caps: 3g for the build, 1g
# for the server, MEM_LIMIT (default 6g) for the browsers.
set -eu
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r4}
BROWSERS_IMAGE=${BROWSERS_IMAGE:-kmr-browsers:latest}
NAME=kmr-web

# Inside the build container, in /w: the site in /w/site
if [ "${1:-}" = --site ]; then
  cd /w
  T="node --no-warnings tests/smoke/web/transpile.ts"
  mkdir -p site/wasi site/worker
  for f in vfs wasi persist sha256; do $T web/wasi/$f.ts site/wasi/$f.js; done
  for f in worker gl idb assets tz; do $T web/worker/$f.ts site/worker/$f.js; done
  for f in main keys touch audio music mp2 mp2-worker; do $T web/shell/$f.ts site/$f.js; done
  cp web/shell/index.html site/
  cp wasm/KaM_RemakeWeb site/kmr.wasm
  gzip -kf -9 site/kmr.wasm site/*.js site/worker/*.js site/wasi/*.js
  # The game's files, unpacked under /kmr in the browser (DESIGN.md 6.1, 7); not for "code"
  if [ -d g ]; then
    revision=$(sed -n 's/.*=\([0-9]*\).*/\1/p' KM_Revision.inc)
    node --no-warnings web/tools/pack.ts g site "r$revision" >&2
    du -sh site site/assets >&2
  fi
  exit 0
fi

# The site as a tar archive on standard output, as w/site
build_site() {
  game=$1
  : "${WEB:?set WEB to the folder holding KaM_RemakeWeb (KEEP=<dir> tools/build.sh web)}"
  {
    tar -c tools/web.sh web tests/smoke/web/transpile.ts KM_Revision.inc
    tar -c -C "$WEB" --transform 's,^,wasm/,' KaM_RemakeWeb
    # Not sent, as the pack tool leaves them out anyway: prebuilt atlases, map caches
    (cd "$game" && tar -c --transform 's,^,g/,' --exclude='*.rxa' --exclude='*.mi' \
      data Sounds Maps MapsMP Campaigns Tutorials Music)
  } | docker run --rm -i --network none --memory 3g --memory-swap 3g "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/web.sh --site && tar -c -C / w/site'
}

# The site as a tar archive of w/site: the one in SITE, or a new one
site_tar() {
  if [ -n "${SITE:-}" ]; then
    tar -c -C "$(dirname "$SITE")" --transform "s,^$(basename "$SITE"),w/site," "$(basename "$SITE")"
  else
    build_site "$1"
  fi
}

case "${1:-}" in
  site)
    GAME=${2:?usage: WEB=<dir> tools/web.sh site <game folder> <site dir>}
    OUT=${3:?site dir}
    mkdir -p "$OUT"
    build_site "$GAME" | tar -x -C "$OUT" --strip-components=2
    ;;
  code)
    OUT=${2:?usage: WEB=<dir> tools/web.sh code <site dir>}
    : "${WEB:?set WEB to the folder holding KaM_RemakeWeb (KEEP=<dir> tools/build.sh web)}"
    [ -f "$OUT/manifest.json" ] || { echo "$OUT holds no site (tools/web.sh site)" >&2; exit 2; }
    {
      tar -c tools/web.sh web tests/smoke/web/transpile.ts
      tar -c -C "$WEB" --transform 's,^,wasm/,' KaM_RemakeWeb
    } | docker run --rm -i --network none --memory 3g --memory-swap 3g "$IMAGE" \
        sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/web.sh --site && tar -c -C /w/site .' \
      | tar -x -C "$OUT"
    ;;
  start)
    GAME=${2:?usage: WEB=<dir> tools/web.sh start <game folder> [port]}
    PORT=${3:-8767}
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker create --name "$NAME" -p "$PORT:$PORT" --memory 1g --memory-swap 1g "$IMAGE" \
      node --no-warnings /w/server.ts /w/site "$PORT" /w/reports >/dev/null
    tar -c --transform 's,^tests/bench/web/,w/,' tests/bench/web/server.ts | docker cp - "$NAME:/"
    site_tar "$GAME" | docker cp - "$NAME:/"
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
    # A name of its own, so that several checks can run at once
    C=kmr-web-check-$$
    trap 'docker rm -f "$C" >/dev/null 2>&1 || true' EXIT
    docker create --name "$C" --init --shm-size=2g --network none --memory "${MEM_LIMIT:-6g}" --memory-swap "${MEM_LIMIT:-6g}" \
      "$BROWSERS_IMAGE" xvfb-run -a -s "-screen 0 1280x1024x24" node /e2e/check.mjs /w/site /out \
      ${FLOW:+--flow /e2e/flows/$FLOW.json} "$@" >/dev/null
    # Beside the Playwright the image installs in /e2e
    tar -c --transform 's,^tests/web/,e2e/,' tests/web/check.mjs tests/web/listen.mjs tests/web/flows | docker cp - "$C:/"
    site_tar "$GAME" | docker cp - "$C:/"
    rc=0
    docker start -a "$C" || rc=$?
    docker cp "$C:/out/." "$OUT/" 2>/dev/null || true
    exit $rc ;;
  *)
    sed -n '2,26p' "$0" >&2; exit 2 ;;
esac
