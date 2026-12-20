#!/bin/sh
# Captures the scenes of trial T6 (tests/scenes/scenes.tsv; Docs/WebPort/WORK.md P3.7) with the
# SDL build of the game, under Xvfb and Mesa's software OpenGL, each one twice, and checks that
# both runs give the same file.
#
#   [EXTRA=<dir>] tools/scenes.sh <game folder> <dir with KaM_RemakeSDL> <out dir> [scene name...]
#
# EXTRA is merged into the game folder, for files a scene needs from elsewhere (the official
# game's autosaves: EXTRA=.../official-r16397/wine-mp-canyon-1 brings its SavesMP). With no names,
# every scene in the list runs. <out dir> gets <scene>.png per scene (and <scene>.b.png when the
# second run differs), each run's standard error, and sheet.png with all scenes side by side.
# Every run starts from the folder as copied in: files the game wrote before (logs, settings, map
# caches) are removed first. The container has no network and a memory cap (MEM_LIMIT, default 4g).
# A run is stopped after 10 minutes with SIGTERM and then SIGKILL: SDL turns SIGTERM into a quit
# event, which a scene run never reads.
set -eu
cd "$(dirname "$0")/.."
game=${1:?game folder}
bin=${2:?folder holding KaM_RemakeSDL}
out=${3:?out dir}
shift 3
IMAGE=${IMAGE:-kmr-sdl:r2}
LIST=tests/scenes/scenes.tsv
NAME=kmr-scenes-$$
mkdir -p "$out"

# name <TAB> steps; comment lines start with #
names="$*"
[ -n "$names" ] || names=$(grep -v '^#' "$LIST" | grep -v '^\s*$' | cut -f1)
for n in $names; do
  grep -q "^$n	" "$LIST" || { echo "no scene $n in $LIST" >&2; exit 2; }
done

docker run -d --name "$NAME" --network none --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" \
  --pids-limit 512 "$IMAGE" sleep infinity >/dev/null
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
# One archive per docker cp: it stops at the end of the first
(cd "$game" && tar -c --transform 's,^,g/,' --exclude='data/sfx/speech.*' --exclude=data/sfx/songs \
  --exclude=data/gfx/video --exclude=Music --exclude='*.mi' data Maps MapsMP Campaigns Tutorials) | docker cp - "$NAME":/
if [ -n "${EXTRA:-}" ]; then
  (cd "$EXTRA" && tar -c --transform 's,^\./,g/,' .) | docker cp - "$NAME":/
fi
tar -c -C "$bin" --transform 's,^,g/,' KaM_RemakeSDL | docker cp - "$NAME":/
docker exec "$NAME" sh -c 'mkdir -p /o && touch /tmp/pristine && (Xvfb :1 -screen 0 1024x768x24 >/tmp/xvfb.log 2>&1 &) && sleep 2'
docker cp "$LIST" "$NAME":/tmp/scenes.tsv

rc=0
for n in $names; do
  for run in a b; do
    docker exec -e N="$n" -e RUN="$run" "$NAME" sh -c '
      find /g -newer /tmp/pristine -type f -delete
      steps=$(grep "^$N	" /tmp/scenes.tsv | cut -f2)
      cd /g && DISPLAY=:1 timeout -k 10 600 ./KaM_RemakeSDL --scene "$steps" --shot "/o/$N.$RUN.png" > "/o/$N.$RUN.err" 2>&1
      echo "exit $?" >> "/o/$N.$RUN.err"' || true
  done
  for f in $n.a.png $n.b.png $n.a.err $n.b.err; do docker cp -q "$NAME":/o/$f "$out"/ 2>/dev/null || true; done
  if ! grep -q '^exit 0$' "$out/$n.a.err" || ! [ -f "$out/$n.a.png" ]; then
    echo "$n: FAILED: $(grep -v '^exit' "$out/$n.a.err" | tail -1)"; rc=1; continue
  fi
  mv "$out/$n.a.png" "$out/$n.png"
  if [ -f "$out/$n.b.png" ] && cmp -s "$out/$n.png" "$out/$n.b.png"; then
    rm "$out/$n.b.png"; echo "$n: captured, both runs identical"
  else
    echo "$n: captured, the second run DIFFERS ($n.b.png)"; rc=1
  fi
done
docker exec "$NAME" sh -c 'cd /o && ls *.png >/dev/null 2>&1 && montage *.a.png -tile 4x -geometry 320x240+4+4 -label "%t" /tmp/sheet.png' \
  && docker cp -q "$NAME":/tmp/sheet.png "$out/sheet.png" || true
exit $rc
