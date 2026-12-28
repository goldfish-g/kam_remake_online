#!/bin/sh
# Compares how long the ticks take in two versions of the program (Docs/WebPort/UPSTREAM-MERGE.md), on a machine that
# has other work as well: both play the same map in one container, in turns, and for each tick the shortest time of
# all rounds counts. What else the machine does only ever makes a tick longer.
#
#   tools/tick-times.sh <headless-wasm before> <headless-wasm after> <game folder> [fixture...]
#
# The folders hold HeadlessSim.wasm (KEEP=<dir> tools/build.sh headless-wasm). Without names: age-old-rivalry and
# border-rivers of tests/fixtures/first-set.tsv. TICKS (default 10000) is the length of a round, ROUNDS (default 4)
# their number. The first 200 ticks do not count: the browser's engine still translates the program there.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --inside ]; then
  cd /w; cp -r g /g; export HOME=/w; TAB=$(printf '\t')
  grep -v '^#' tests/fixtures/first-set.tsv | while IFS="$TAB" read -r name mission opts source; do
    case " $ONLY " in *" $name "*) ;; *) continue;; esac
    [ "$opts" = - ] && opts=
    r=0
    while [ $r -lt "$ROUNDS" ]; do
      r=$((r + 1))
      [ $((r % 2)) = 1 ] && order="a b" || order="b a"
      for v in $order; do
        node web/wasi/node-run.ts --mount /g=/g --save /g/t=/w/$v.$r HeadlessSim.$v.wasm -- --data /g/ \
          --map "/g/$mission" $opts --ticks "$TICKS" --log-every 1000 --timing /g/t --out /g/o > /w/out 2>&1 < /dev/null \
          || { tail -5 /w/out; exit 1; }
      done
    done
    for v in a b; do
      cat /w/$v.[0-9]* | awk '$1 ~ /^[0-9]+$/ && $1 > 200 { if (!($1 in m) || $2 < m[$1]) m[$1] = $2 }
        END { for (t in m) { s += m[t]; n++ } printf "%d %d\n", s, n }' > /w/sum.$v
      for r in /w/$v.[0-9]*; do awk '$1 ~ /^[0-9]+$/ && $1 > 200 { s += $2 } END { printf " %d", s / 1000 }' "$r"; done > /w/each.$v
    done
    echo "$(cat /w/sum.a) $(cat /w/sum.b)" | awk -v n="$name" '{ printf "%s: before %.0f ms, after %.0f ms for %d ticks (%+.1f %%)\n", n, $1/1000, $3/1000, $2, 100*($3-$1)/$1 }'
    echo "  single rounds, ms: before$(cat /w/each.a), after$(cat /w/each.b)"
    rm -f /w/[ab].[0-9]*
  done
  exit 0
fi

A=${1:?the headless-wasm of before} B=${2:?the one of after} GAME=${3:?the game folder}
shift 3
ONLY=${*:-age-old-rivalry border-rivers}
TAB=$(printf '\t')
{
  tar -c -C "$A" --transform 's,HeadlessSim,HeadlessSim.a,' HeadlessSim.wasm
  tar -c -C "$B" --transform 's,HeadlessSim,HeadlessSim.b,' HeadlessSim.wasm
  tar -c tools/tick-times.sh tests/fixtures/first-set.tsv web/wasi
  grep -v '^#' tests/fixtures/first-set.tsv | while IFS="$TAB" read -r name mission opts source; do
    case " $ONLY " in *" $name "*) dirname "$mission";; esac
  done | tar -c -C "$GAME" --transform 's,^,g/,' \
    --exclude='data/sfx/speech.*' --exclude=data/sfx/songs --exclude=data/gfx/video --exclude='*.mi' data -T -
} | docker run --rm -i --network none --memory 4g --memory-swap 4g -e TICKS="${TICKS:-10000}" -e ROUNDS="${ROUNDS:-4}" \
      -e ONLY="$ONLY" "${IMAGE:-kmr-toolchain:fpc-37918075-r5}" \
      sh -c 'mkdir -p /w && cd /w && tar -x --ignore-zeros && sh tools/tick-times.sh --inside'
