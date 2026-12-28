#!/bin/sh
# Everything that shows whether the game still computes and draws the same after a merge with upstream
# (Docs/WebPort/UPSTREAM-MERGE.md): the same checks before and after, kept, and compared to the last bit.
#
#   tools/merge-checks.sh build <dir>              the programs of this working folder, into <dir>/bin/<flavour>
#   tools/merge-checks.sh run <dir> [step...]      runs them; results in <dir>/<step>. Steps, in this order without any:
#                                                  fixtures replays api scripts scenes corpus
#   tools/merge-checks.sh compare <before> <after> every check line (tick, seed, save CRC), dump of the state, script
#                                                  message and picture of the two; ends with 1 if one differs
#
# DATA is the folder with exedir-kmr (the fixtures' game folder), official-r16397 (the official game's recordings) and
# kam_remake_maps. RECORDINGS names more folders to replay, one per line: a folder holds Saves/ or SavesMP/ of one game.
# RUN is put before each check with its limit in seconds, for a machine that others use as well. JOBS (default 3):
# how many missions of the corpus run at once.
set -eu
cd "$(dirname "$0")/.."
DO=${1:-} OUT=${2:-}
[ -n "$OUT" ] || { sed -n '2,17p' "$0" >&2; exit 2; }
shift 2
OFFICIAL="wine-mp-cross-1 wine-mp-canyon-1 wine-aor-1 wine-aor-2 wine-aor-3 wine-cf-1"
status=0
# go <name> <seconds> <command...>: its last lines are shown, all of it is kept
go() {
  n=$1 t=$2; shift 2
  mkdir -p "$OUT/log"
  rc=0; ${RUN:+$RUN $t} "$@" > "$OUT/log/$n.log" 2>&1 || rc=$?
  grep -v 'WARNING: Your\|Warning: ' "$OUT/log/$n.log" | tail -${L:-8} || true
  echo "== $n: ended with $rc"
  [ $rc = 0 ] || status=1
}

case "$DO" in
  build)
    [ -d "$OUT/lnet" ] || tools/multiplayer.sh lnet "$OUT/lnet"
    export LNET="$OUT/lnet"
    for f in headless-native headless-wasm sdl-layer sdl-legacy web server; do
      [ -d "$OUT/bin/$f" ] || KEEP=$OUT/bin/$f L=1 go "build-$f" 900 tools/build.sh $f
    done ;;
  run)
    : "${DATA:?the folder with exedir-kmr, official-r16397 and kam_remake_maps}"
    G=$DATA/exedir-kmr
    export NATIVE="$OUT/bin/headless-native" WASM="$OUT/bin/headless-wasm"
    for step in ${*:-fixtures replays api scripts scenes corpus}; do case $step in
      fixtures) go fixtures 3000 tools/fixtures.sh "$G" "$OUT/fixtures" ;;
      replays)
        # Most official recordings go another way than they did: the port is on a later revision (T5.md). What counts
        # here is that they go the same way before and after
        was=$status
        for r in $OFFICIAL; do go "replay-$r" 2400 tools/replays.sh "$G" "$DATA/official-r16397/$r" "$OUT/replays/$r"; done
        status=$was
        [ -z "${RECORDINGS:-}" ] || echo "$RECORDINGS" | { while IFS= read -r r; do
          go "replay-$(basename "$r" | tr ' ' '-')" 2400 tools/replays.sh "$G" "$r" "$OUT/replays/$(basename "$r")" < /dev/null
        done; exit $status; } || status=1 ;;
      api)
        go api 900 tools/scriptapi.sh "$G" "$OUT/api"
        WRONG=1 go api-wrong 900 tools/scriptapi.sh "$G" "$OUT/api-wrong" ;;
      scripts) JOBS=${JOBS:-2} go scripts 2400 tools/scripts.sh "$G" "$OUT/scripts" ;;
      scenes) EXTRA=$DATA/official-r16397/wine-mp-canyon-1 L=16 go scenes 3000 tools/scenes.sh "$G" "$OUT/bin/sdl-layer" "$OUT/scenes" ;;
      corpus) JOBS=${JOBS:-3} go corpus 6000 tools/corpus.sh "$G" "$DATA/kam_remake_maps" "$OUT/corpus" ;;
      *) echo "no step $step" >&2; exit 2 ;;
    esac; done ;;
  compare)
    A=$OUT B=${1:?the second folder}
    for step in fixtures replays api api-wrong scripts scenes corpus; do
      [ -d "$A/$step" ] || { echo "$step: not run before"; status=1; continue; }
      list=$(mktemp)
      (cd "$A/$step" && find . -type f \( -name '*.check' -o -name '*.txt' -o -name '*.state' -o -name '*.script' -o -name '*.api' \
        -o -name '*.lines' -o -name '*.tsv' -o -name '*.png' -o -name result -o -name recorded \) | sort) > "$list"
      n=0 other=0
      while IFS= read -r f; do
        n=$((n + 1))
        cmp -s "$A/$step/$f" "$B/$step/$f" || { other=$((other + 1)); [ $other -gt 20 ] || echo "  differs: $step/${f#./}"; }
      done < "$list"
      more=$( (cd "$B/$step" 2>/dev/null && find . -type f | sort) | wc -l); had=$( (cd "$A/$step" && find . -type f) | wc -l)
      rm -f "$list"
      echo "$step: $((n - other)) of $n files the same; $had files in all before, $more after"
      [ $other = 0 ] && [ $n -gt 0 ] && [ "$had" = "$more" ] || status=1
    done
    [ $status = 0 ] && echo "the same to the last bit" || echo "NOT the same" ;;
  *) sed -n '2,17p' "$0" >&2; exit 2 ;;
esac
exit $status
