#!/bin/sh
# The checks that need none of the original game's files (work package P0.5). GitHub runs them at every push
# (.github/workflows/checks.yml); here they run the same way, one by one or several in a row.
#
#   tools/ci.sh toolchain <file>    the compiler's image: taken from <file> if that is there, otherwise built
#                                   and kept in it without the compiler's sources
#   tools/ci.sh lint                no inline variables, which Free Pascal does not know
#   tools/ci.sh units               the page's code (tests/web/*.test.ts)
#   tools/ci.sh relay               the relay and its tests (services/relay)
#   tools/ci.sh smoke               language and runtime library, natively and as WebAssembly (trial T1)
#   tools/ci.sh game                the game: the browser's program, and HeadlessSim natively and as WebAssembly
#   tools/ci.sh fixes               the game's own code where Free Pascal once gave other results (trial T2), both ways
#   tools/ci.sh server              the game server
set -eu
export LC_ALL=C
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
OUT=${OUT:-$(mktemp -d)}

# The compiler says much; its last words are enough, or its errors
build() { # name, flavour
  echo "building $1"
  if KEEP="$OUT/$1" tools/build.sh "$2" > "$OUT/$1.log" 2>&1; then grep -E 'lines compiled|after wasm-opt' "$OUT/$1.log" || true
  else grep -E 'Error:|Fatal:|rror' "$OUT/$1.log" | head -40; tail -5 "$OUT/$1.log"; return 1; fi
}

for CHECK in "$@"; do
  [ "${SKIP:-}" != "$CHECK" ] || continue
  case "$CHECK" in
    toolchain)
      FILE=${2:?usage: tools/ci.sh toolchain <file>}
      if [ -f "$FILE" ]; then
        gzip -dc "$FILE" | docker import -c 'ENV PATH=/opt/node/bin:/opt/binaryen/bin:/usr/local/bin:/usr/bin:/bin' - "$IMAGE"
      else
        TAG=$IMAGE tools/toolchain.sh
        docker rm -f kmr-toolchain-slim >/dev/null 2>&1 || true
        docker run --name kmr-toolchain-slim "$IMAGE" rm -rf /src/fpc
        mkdir -p "$(dirname "$FILE")"
        docker export kmr-toolchain-slim | gzip -1 > "$FILE.new"
        docker rm kmr-toolchain-slim >/dev/null
        mv "$FILE.new" "$FILE"
      fi
      ls -l "$FILE"
      break ;;
    lint) tools/lint-inline-vars.sh ;;
    units) tools/web.sh test ;;
    relay)
      BUILT=$(tar -c -C services/relay . | docker build -q -) # its Dockerfile runs the tests
      docker rmi "$BUILT" >/dev/null 2>&1 || true ;; # it may be the one that runs
    smoke)
      tools/smoke.sh > "$OUT/smoke.log"
      # A test's lines say PASS or FAIL. What is known not to be as on the desktop (trial T1) stands in known.tsv.
      # What the native Free Pascal does with sets and records given to Invoke (t_d_rtti) is chance: here five of its
      # tests fail, on GitHub's machines the program ends. The game for the browser is not concerned, so that is left out
      awk -F'\t' '/^### /{ mode = substr($0, 5) } $3 == "FAILED" { print "compile\t" $1 " " $2 } $1 == "FAIL" { print mode "\t" $2 }' "$OUT/smoke.log" | grep -vP '^native\t(d\.|t_d_)' | sort > "$OUT/smoke.failed"
      echo "$(grep -c ^PASS "$OUT/smoke.log") passed, $(wc -l < "$OUT/smoke.failed") not"
      diff tests/smoke/known.tsv "$OUT/smoke.failed" ;;
    game) build web web; build wasm headless-wasm; build native headless-native ;;
    fixes)
      PROGRAM=tests/fpc/t_fpc_fixes.lpr build fixes-native headless-native
      PROGRAM=tests/fpc/t_fpc_fixes.lpr build fixes-wasm headless-wasm
      { tar -c web/wasi data/defines data/text; tar -c -C "$OUT" fixes-native fixes-wasm; } | docker run --rm -i --network none --memory 2g "$IMAGE" sh -ec '
        mkdir -p /w && cd /w && tar -x --ignore-zeros
        echo natively; fixes-native/t_fpc_fixes /w/
        echo as WebAssembly; node --no-warnings web/wasi/node-run.ts --mount /w/data=/g/data fixes-wasm/t_fpc_fixes.wasm -- /g/' ;;
    server)
      tools/multiplayer.sh lnet "$OUT/lnet"
      LNET="$OUT/lnet" build server server ;;
    *) sed -n '2,14p' "$0" >&2; exit 2 ;;
  esac
  echo "$CHECK: passed"
done
