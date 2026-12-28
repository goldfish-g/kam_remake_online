#!/bin/sh
# The game in the browser (Docs/WebPort/DESIGN.md 3, 4, 6, 7, 10; phase P5): builds the site from
# the web flavour and a game folder, then serves it or runs it headless.
#
#   WEB=<dir> tools/web.sh site <game folder> <site dir>
#                                                       builds the site into <site dir>, an empty one;
#                                                       BEFORE=<site dir> names the site it replaces,
#                                                       so that players keep what has not changed; what
#                                                       it has compressed is then taken from there
#   WEB=<dir> tools/web.sh code <site dir>              puts new scripts and module into a site
#                                                       built before, keeping its game files
#   tools/web.sh bench <saved game folder> <site dir>   puts a saved game of the speed test into a
#                                                       site (trial T7 item f): a folder holding
#                                                       "Speed test.sav", .bas and .rpl, for ?bench
#                                                       in the address, or the same of "Long
#                                                       mission", which ?bench=short needs as well.
#                                                       ?stats shows and sends the counters of an
#                                                       ordinary visit; ?own takes the game's files
#                                                       from the player's own installation
#   tools/web.sh shell <site dir>                       makes anew what the page starts from without a
#                                                       connection; the others do so themselves
#   tools/web.sh films <folder> <site dir>              puts the films into a site, made by
#                                                       tools/films.sh; they are the original game's
#   WEB=<dir> tools/web.sh start <game folder> [port]   serves the site (default port 8767); open
#                                                       http://<this machine>:<port>/
#                                                       The server it replaces is kept, stopped, as
#                                                       kmr-web-before
#   tools/web.sh back                                   puts that one in its place again, and the
#                                                       other way round
#   tools/web.sh log | stop
#                                                       SERVER=<name> means a container of another
#                                                       name than kmr-web, for a trial at another port
#   tools/web.sh reports <dir>                          copies the reports visits have sent
#   WEB=<dir> tools/web.sh check <game folder> <out dir> [chromium|firefox|webkit ...]
#                                                       opens it headless in each browser (default
#                                                       all three), keeps a screenshot after the
#                                                       game has started and its console output
#                                                       FLOW=<name> runs tests/web/flows/<name>.json
#                                                       instead: clicks, keys, touch, screenshots
#   SITE=<site dir> tools/web.sh t7 <check> <out dir> [arguments ...]
#                                                       a check of trial T7: tests/web/t7/<check>.mjs
#                                                       WITH=<dir> puts files of yours beside it, for
#                                                       "transfer" (export and import, P6.6)
#                                                       AT=<address> lets "multi" play on a site that is
#                                                       served somewhere, LOGIN=<file> has its login as
#                                                       curl's --config takes it
#   tools/web.sh test                                   unit tests of the page's code
#                                                       (tests/web/*.test.ts) in Node
#
# WEB holds KaM_RemakeWeb and its .symbols, as KEEP=<dir> tools/build.sh web writes them. With SITE=<site dir>, start
# and check use a site built before instead of building one; WEB and the game folder are then not
# read. The game's files are made by web/tools/pack.ts (DESIGN.md 7): manifest.json, and packs and
# on-demand files under assets/, named by SHA-256. Sources travel into the containers through
# docker cp or stdin, so no host path reaches the Docker daemon. Memory caps: 3g for the build, 1g
# for the server, MEM_LIMIT (default 6g) for the browsers.
set -eu
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
BROWSERS_IMAGE=${BROWSERS_IMAGE:-kmr-browsers:latest}
NAME=${SERVER:-kmr-web}
# The official release the site's game files are from; players who bring their own are told
RELEASE=${RELEASE:-r16397}

# Inside the build container, in /w: the site in /w/site
if [ "${1:-}" = --site ]; then
  cd /w
  T="node --no-warnings tests/smoke/web/transpile.ts"
  mkdir -p site/wasi site/worker
  for f in vfs wasi persist sha256; do $T web/wasi/$f.ts site/wasi/$f.js; done
  for f in web/worker/*.ts; do $T $f site/worker/$(basename $f .ts).js; done
  for f in web/shell/*.ts; do $T $f site/$(basename $f .ts).js; done
  # The revision the page's scripts and the program are from, for its players (tools/release.sh)
  sed "s,\(rel=\"code-repository\" href=\"[^\"]*\),\1${SOURCE:+/tree/$SOURCE}," web/shell/index.html > site/index.html
  mkdir -p site/icons
  cp web/shell/icons/*.png site/icons/
  cp web/shell/app.webmanifest site/
  cp wasm/KaM_RemakeWeb site/kmr.wasm
  rm -f site/kmr.symbols site/kmr.symbols.*
  [ ! -f wasm/KaM_RemakeWeb.symbols ] || cp wasm/KaM_RemakeWeb.symbols site/kmr.symbols
  node --no-warnings web/tools/open.ts open site "$RELEASE" >&2
  # Compressed copies: brotli for browsers over HTTPS, gzip for the others (tests/bench/web/server.ts)
  set -- site/kmr.wasm $(ls site/kmr.symbols 2>/dev/null) site/*.js site/worker/*.js site/wasi/*.js
  gzip -kf -9 "$@"
  node --no-warnings -e '
    const { brotliCompress, constants: c } = require("node:zlib"), fs = require("node:fs");
    for (const f of process.argv.slice(1)) {
      const data = fs.readFileSync(f);
      brotliCompress(data, { params: { [c.BROTLI_PARAM_QUALITY]: 11, [c.BROTLI_PARAM_SIZE_HINT]: data.length } }, (e, out) => { if (e) throw e; fs.writeFileSync(`${f}.br`, out); });
    }' "$@"
  # The game's files, unpacked under /kmr in the browser (DESIGN.md 6.1, 7); not for "code"
  if [ -d g ]; then
    revision=$(sed -n 's/.*=\([0-9]*\).*/\1/p' KM_Revision.inc)
    node --no-warnings web/tools/pack.ts g site "r$revision" $(ls -d before 2>/dev/null) >&2
    du -sh site site/assets >&2
  fi
  exit 0
fi

# The project's own files for players who start from their own installation (?own in the address;
# DESIGN.md 7.3), as open/: texts this repository tracks, in formats the original game does not have
open_files() {
  # FILES: git's list of data/, where the folder is a copy of a commit alone (tools/release.sh)
  if [ -n "${FILES:-}" ]; then grep -zE '\.(json|libx|txt)$' "$FILES"; else git ls-files -z 'data/*.json' 'data/*.libx' 'data/*.txt'; fi |
    tar -c --null -T - --transform 's,^,open/,'
}

# What the page needs to start without a connection, for its service worker (DESIGN.md 7.5): shell.json
# in the site folder. Last, as it names what the others have written
shell_of() {
  list=$(mktemp) # outside of the site, whose files are being listed
  tar -c web -C "$1" --exclude=./assets --exclude=./open --exclude='*.br' --exclude='*.gz' --exclude=./kmr.symbols --transform 's,^\.,site,' . |
    docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x && node --no-warnings web/tools/shell.ts site >&2 && cat site/shell.json' > "$list"
  [ -s "$list" ] || { echo "no shell.json for $1" >&2; exit 1; }
  cp "$list" "$1/shell.json.new"
  rm "$list"
  mv "$1/shell.json.new" "$1/shell.json"
}

# The site as a tar archive on standard output, as w/site. With a site in $2 from before, its players
# keep what has not changed (web/tools/pack.ts, earlier.json)
build_site() {
  game=$1
  before=${2:-}
  : "${WEB:?set WEB to the folder holding KaM_RemakeWeb (KEEP=<dir> tools/build.sh web)}"
  {
    tar -c tools/web.sh web tests/smoke/web/transpile.ts KM_Revision.inc
    open_files
    tar -c -C "$WEB" --transform 's,^\.,wasm,' .
    # Not sent, as the pack tool leaves them out anyway: prebuilt atlases, map caches
    (cd "$game" && tar -c --transform 's,^,g/,' --exclude='*.rxa' --exclude='*.mi' \
      data Sounds Maps MapsMP Campaigns Tutorials Music)
    [ ! -f "$before/manifest.json" ] || {
      tar -c -C "$before" --transform 's,^,site/,' manifest.json $(cd "$before" && ls earlier.json 2>/dev/null)
      tar -c -C "$before" --transform 's,^,before/,' assets
    }
  } | docker run --rm -i --network none --memory 3g --memory-swap 3g -e RELEASE="$RELEASE" -e SOURCE="${SOURCE:-}" "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/web.sh --site && tar -c -C / w/site'
}

# The site as a tar archive of w/site: the one in SITE, or a new one
# Stops the running server and keeps it as $1; what visits have reported to it goes on to $2. A
# container that restarts "always" would come back after a reboot, and take the port
retire() {
  KEPT=$(mktemp -d)
  docker stop "$NAME" >/dev/null
  docker cp "$NAME:/w/reports/." "$KEPT/" >/dev/null 2>&1 || true
  tar -c -C "$KEPT" --transform 's,^\.,w/reports,' . | docker cp - "$2:/"
  rm -rf "$KEPT"
  docker update --restart no "$NAME" >/dev/null
  docker rename "$NAME" "$1"
}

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
    build_site "$GAME" "${BEFORE:-}" | tar -x -C "$OUT" --strip-components=2
    shell_of "$OUT"
    ;;
  code)
    OUT=${2:?usage: WEB=<dir> tools/web.sh code <site dir>}
    : "${WEB:?set WEB to the folder holding KaM_RemakeWeb (KEEP=<dir> tools/build.sh web)}"
    [ -f "$OUT/manifest.json" ] || { echo "$OUT holds no site (tools/web.sh site)" >&2; exit 2; }
    {
      tar -c tools/web.sh web tests/smoke/web/transpile.ts
      open_files
      tar -c -C "$WEB" --transform 's,^\.,wasm,' .
    } | docker run --rm -i --network none --memory 3g --memory-swap 3g -e RELEASE="$RELEASE" -e SOURCE="${SOURCE:-}" "$IMAGE" \
        sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/web.sh --site && tar -c -C /w/site .' \
      | tar -x -C "$OUT"
    shell_of "$OUT"
    ;;
  bench)
    SAVED=${2:?usage: tools/web.sh bench <saved game folder> <site dir>}
    OUT=${3:?site dir}
    NAMED=
    for n in 'Speed test' 'Long mission'; do [ ! -f "$SAVED/$n.sav" ] || NAMED=$n; done
    [ -n "$NAMED" ] || { echo "$SAVED holds neither 'Speed test.sav' nor 'Long mission.sav'" >&2; exit 2; }
    {
      tar -c web/tools
      tar -c -C "$SAVED" --transform 's,^\.,bench,' .
      tar -c -C "$OUT" --transform 's,^,site/,' manifest.json
    } | docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
        sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && node --no-warnings web/tools/pack.ts --add bench site "Bench/$1" >&2 && tar -c -C site .' - "$NAMED" \
      | tar -x -C "$OUT"
    shell_of "$OUT"
    ;;
  shell)
    shell_of "${2:?usage: tools/web.sh shell <site dir>}"
    ;;
  films)
    FILMS=${2:?usage: tools/web.sh films <folder> <site dir>}
    OUT=${3:?site dir}
    {
      tar -c web/tools
      tar -c -C "$FILMS" --transform 's,^\.,films,' .
      tar -c -C "$OUT" --transform 's,^,site/,' manifest.json
    } | docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
        sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && node --no-warnings web/tools/pack.ts --films films site >&2 && tar -c -C site .' \
      | tar -x -C "$OUT"
    shell_of "$OUT"
    ;;
  relay)
    OUT=${2:?usage: tools/web.sh relay <site dir> [no]}
    {
      tar -c web/tools
      tar -c -C "$OUT" --transform 's,^,site/,' manifest.json
    } | docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
        sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && node --no-warnings web/tools/pack.ts --relay site "$1" >&2 && tar -c -C site .' - "${3:-}" \
      | tar -x -C "$OUT"
    ;;
  start)
    GAME=${2:?usage: WEB=<dir> tools/web.sh start <game folder> [port]}
    PORT=${3:-8767}
    # Made ready beside the one that runs, which is stopped only when all is there
    docker rm -f "$NAME-next" >/dev/null 2>&1 || true
    # It starts again by itself after a reboot, its site being in the container. Not unless-stopped:
    # the host stops its containers as it shuts down, and those would stay off (owner, 2026-12-24)
    docker create --name "$NAME-next" --restart always -p "$PORT:$PORT" --memory 1g --memory-swap 1g ${RELAY:+-e RELAY="$RELAY"} "$IMAGE" \
      node --no-warnings /w/server.ts /w/site "$PORT" /w/reports >/dev/null
    tar -c --transform 's,^tests/bench/web/,w/,' tests/bench/web/server.ts | docker cp - "$NAME-next:/"
    site_tar "$GAME" | docker cp - "$NAME-next:/"
    if docker inspect "$NAME" >/dev/null 2>&1; then
      docker rm -f "$NAME-before" >/dev/null 2>&1 || true
      retire "$NAME-before" "$NAME-next"
    fi
    # Beside the relay, in a network that leads nowhere else (tools/multiplayer.sh)
    [ -z "${RELAY:-}" ] || docker network connect "${RELAY_NETWORK:-kmr-multiplayer}" "$NAME-next"
    docker rename "$NAME-next" "$NAME"
    docker start "$NAME" >/dev/null
    sleep 2
    docker logs "$NAME" 2>&1 | tail -3
    echo "open http://<this machine>:$PORT/"
    ;;
  log)
    docker logs "$NAME" 2>&1 | grep -v '^GET ' ;;
  test)
    tar -c web tests/web tests/bench/web/server.ts src/res/KM_ResKeys.pas | docker run --rm -i --network none --memory 1g --memory-swap 1g "$IMAGE" \
      sh -c 'mkdir -p /w && cd /w && tar -x && node --no-warnings --test tests/web/*.test.ts' ;;
  back)
    docker inspect "$NAME-before" >/dev/null || exit 1
    docker rename "$NAME-before" "$NAME-next"
    retire "$NAME-before" "$NAME-next"
    docker rename "$NAME-next" "$NAME"
    docker update --restart always "$NAME" >/dev/null
    docker start "$NAME" >/dev/null
    sleep 2
    docker logs --tail 3 "$NAME" 2>&1 ;;
  reports)
    OUT=${2:?usage: tools/web.sh reports <dir>}
    mkdir -p "$OUT"
    docker cp "$NAME:/w/reports/." "$OUT/" 2>/dev/null || echo 'no reports yet' >&2 ;;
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
  t7)
    CHECK=${2:?usage: SITE=<site dir> tools/web.sh t7 <check> <out dir> [arguments ...]}
    OUT=${3:?out dir}
    : "${SITE:?set SITE to a site built before}"
    shift 3
    mkdir -p "$OUT"
    C=kmr-web-t7-$CHECK-$$ NET=none
    [ -z "${AT:-}" ] || NET=bridge
    trap 'docker rm -f "$C" >/dev/null 2>&1 || true' EXIT
    # HOST_WORK: a folder of ours as the Docker host names it. The site and the files beside it are then read from
    # there and the browsers keep their files there, instead of a gigabyte being copied into every container
    docker create --name "$C" --init --shm-size=2g ${AT:+-i -e AT="$AT"} --network $NET --add-host kmr-server:127.0.0.1 --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" \
      ${HOST_WORK:+-v "$HOST_WORK/$SITE:/w/site:ro" -v "$HOST_WORK/tmp/$C:/tmp"} ${HOST_WORK:+${WITH:+-v "$HOST_WORK/$WITH:/with"}} \
      "$BROWSERS_IMAGE" xvfb-run -a -s "-screen 0 1920x1080x24 -fbdir /tmp" node /e2e/t7/$CHECK.mjs "$@" >/dev/null
    tar -c --transform 's,^tests/web/,e2e/,' tests/web/t7 | docker cp - "$C:/"
    tar -c --transform 's,^tests/bench/web/,w/,' tests/bench/web/server.ts | docker cp - "$C:/"
    if [ -z "${HOST_WORK:-}" ]; then
      [ -z "${WITH:-}" ] || tar -c -C "$WITH" --transform 's,^\.,with,' . | docker cp - "$C:/"
      site_tar - | docker cp - "$C:/"
    fi
    rc=0
    docker start ${AT:+-i} -a "$C" < "${LOGIN:-/dev/null}" || rc=$?
    docker cp "$C:/out/." "$OUT/" 2>/dev/null || true
    [ -z "${HOST_WORK:-}" ] || docker run --rm --network none -v "$HOST_WORK/tmp:/t" "$BROWSERS_IMAGE" rm -rf "/t/$C"
    exit $rc ;;
  *)
    sed -n '2,45p' "$0" >&2; exit 2 ;;
esac
