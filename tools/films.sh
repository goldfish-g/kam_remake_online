#!/bin/sh
# The films of a game folder in a form every browser plays (Docs/WebPort/DESIGN.md 8.3): VP9 and Opus in
# WebM. The desktop game plays them with VLC, whatever they are; browsers do not all have MPEG-4.
#
#   tools/films.sh <game folder> <out dir>
#
# Every film of the game folder is put into <out dir>, at the same place under the same name but for
# its ending. A film with sound in several languages becomes one file for each, as the page cannot
# choose: Intro.ger.webm beside Intro.webm, which is the first of them. The game takes the one of the
# player's language, as it does with Logo.rus.avi.
#
# The films are the original game's: they are for a site of your own, not for the repository
# (`tools/web.sh films <out dir> <site dir>` puts them there). No network, two processors.
set -eu
cd "$(dirname "$0")/.."
FFMPEG_IMAGE=${FFMPEG_IMAGE:-mwader/static-ffmpeg:7.1.1}
GAME=${1:?usage: tools/films.sh <game folder> <out dir>}
OUT=${2:?out dir}
mkdir -p "$OUT"
C=kmr-films-$$
trap 'docker rm -f "$C" >/dev/null 2>&1 || true' EXIT INT TERM
# ffmpeg <film> <arguments ...>: in a container of its own, where the film is /in. What it makes is /out.webm
ffmpeg() {
  film_in=$1; shift
  docker rm -f "$C" >/dev/null 2>&1 || true
  docker create --name "$C" --network none --cpus 2 --memory 2g --memory-swap 2g --entrypoint /ffmpeg "$FFMPEG_IMAGE" -hide_banner -i /in "$@" >/dev/null
  docker cp -q "$film_in" "$C:/in"
  docker start -a "$C" 2>&1
}

(cd "$GAME" && find data/gfx/video Campaigns Tutorials Maps MapsMP -type f \
  \( -iname '*.avi' -o -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.mpg' -o -iname '*.webm' \) 2>/dev/null | sort) |
while IFS= read -r film; do
  to="$OUT/${film%.*}"
  mkdir -p "$(dirname "$to")"
  # Languages of its sound, in order; two of them are named another way in the game (data/locales.txt)
  languages=$(ffmpeg "$GAME/$film" < /dev/null |
    sed -n 's/^ *Stream #0:[0-9]*\(\[[^]]*\]\)*\((\([a-z]*\))\)*: Audio.*/\3/p' | sed 's/^deu$/ger/; s/^fra$/fre/; s/^$/-/')
  n=0
  for language in ${languages:--}; do
    name="$to.webm"
    [ "$n" = 0 ] || name="$to.$language.webm"
    ffmpeg "$GAME/$film" -loglevel error \
      -map 0:v:0 -map "0:a:$n?" -map_metadata -1 -pix_fmt yuv420p \
      -c:v libvpx-vp9 -crf 28 -b:v 0 -deadline good -cpu-used 2 -row-mt 1 -g 120 \
      -c:a libopus -b:a 96k -ac 2 /out.webm < /dev/null
    docker cp -q "$C:/out.webm" "$name"
    echo "$film ($language): $(($(stat -c %s "$GAME/$film") / 1024)) KB to $(($(stat -c %s "$name") / 1024)) KB"
    n=$((n + 1))
  done
done
