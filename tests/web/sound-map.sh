#!/bin/sh
# Makes a small game folder for the sound checks (work package P6.2), so that a site built from it
# is quick to copy into the test containers: the game's data with English speech, the tutorials
# (tests/web/flows/voices.json), a scripted map of the release that plays OGG sounds
# (release-map.json), and "Sound Test" (sound-map.json), which is the Battle Tutorial's terrain and
# armies with the script and the tones of tests/web/fixtures/sound-test. The music is a tone too:
# fixtures/tones.mp2, over and over.
#
#   tests/web/sound-map.sh <game folder> <new folder>
#
# The new folder holds copies of the game's files: keep it out of the repository.
set -eu
FIXTURES=$(cd "$(dirname "$0")/fixtures" && pwd)
GAME=${1:?usage: tests/web/sound-map.sh <game folder> <new folder>}
OUT=${2:?new folder}
[ ! -e "$OUT" ] || { echo "$OUT exists" >&2; exit 2; }
mkdir -p "$OUT/Maps/Sound Test" "$OUT/MapsMP" "$OUT/Campaigns" "$OUT/Music"
(cd "$GAME" && tar -c --exclude='*.rxa' --exclude='*.mi' --exclude='data/gfx/video' --exclude='speech.[a-df-z]*' \
  data Sounds Tutorials) | tar -x -C "$OUT"
# Its ducks quack every 25 seconds of the game, by the lake east of the first start
cp -r "$GAME/MapsMP/Citadel of Darkness" "$OUT/Maps/"
for ext in dat map; do cp "$GAME/Tutorials/Battle Tutorial/Battle Tutorial.$ext" "$OUT/Maps/Sound Test/Sound Test.$ext"; done
cp "$FIXTURES/sound-test/"* "$OUT/Maps/Sound Test/"
i=0
while [ $i -lt 90 ]; do cat "$FIXTURES/tones.mp2"; i=$((i + 1)); done > "$OUT/Music/01 - Tone.mp2"
du -sh "$OUT"
