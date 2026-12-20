#!/bin/sh
# Compares two sets of scene captures pixel by pixel (trial T6; Docs/WebPort/WORK.md P4.10): as
# made by tools/scenes.sh with the sdl-legacy build (the reference) and the sdl-layer build.
#
#   tools/compare-images.sh <reference dir> <compared dir> <out dir> [scene...]
#
# Per scene it reports the share of pixels whose channels all lie within TOLERANCE (default 2, in
# 255ths) of the reference, the number outside, the largest channel difference, and whether the
# scene passes T6's proposed bar (PASS_SHARE, default 99.5 per cent). <out dir> gets
# <scene>.diff.png: the reference darkened, with the pixels outside the tolerance in red. The
# third column of tests/scenes/scenes.tsv may name a rectangle (x,y,w,h) to leave out of a scene;
# the comment above the scene says why. Runs in the SDL image, which has ImageMagick; capped at
# MEM_LIMIT (default 2g). Exits non-zero when a scene fails or is missing.
set -eu
cd "$(dirname "$0")/.."
ref=${1:?reference dir}
cmp=${2:?compared dir}
out=${3:?out dir}
shift 3
IMAGE=${IMAGE:-kmr-sdl:r2}
LIST=tests/scenes/scenes.tsv
TOLERANCE=${TOLERANCE:-2}
PASS_SHARE=${PASS_SHARE:-99.5}
mkdir -p "$out"

names="$*"
[ -n "$names" ] || names=$(grep -v '^#' "$LIST" | grep -v '^\s*$' | cut -f1)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
missing=0
for n in $names; do
  if [ -f "$ref/$n.png" ] && [ -f "$cmp/$n.png" ]; then
    mkdir -p "$work/$n"
    cp "$ref/$n.png" "$work/$n/ref.png"
    cp "$cmp/$n.png" "$work/$n/cmp.png"
    ig=$(grep "^$n	" "$LIST" | cut -f3)
    [ -z "$ig" ] || printf '%s\n' "$ig" > "$work/$n/ignore"
  else
    echo "$n: MISSING (a capture is absent)"; missing=1
  fi
done

# Inside: max-of-channels difference per pixel, the ignored rectangle blacked out, then a count of
# the pixels above the tolerance
tar -c -C "$work" . | docker run --rm -i --network none --memory "${MEM_LIMIT:-2g}" --memory-swap "${MEM_LIMIT:-2g}" \
  -e TOLERANCE="$TOLERANCE" -e PASS_SHARE="$PASS_SHARE" "$IMAGE" sh -c '
  set -eu
  mkdir /w && cd /w && tar -x
  for d in */; do
    n=${d%/}
    cd "/w/$n"
    convert ref.png cmp.png -compose difference -composite -separate -evaluate-sequence max dmax.png
    total=$(identify -precision 16 -format "%[fx:w*h]" dmax.png)
    ignored=0
    if [ -s ignore ]; then
      IFS=, read -r x y w h < ignore
      convert dmax.png -fill black -draw "rectangle $x,$y,$((x + w - 1)),$((y + h - 1))" dmax.png
      ignored=$((w * h))
    fi
    # Above the tolerance means at least TOLERANCE+1: the threshold sits halfway between
    convert dmax.png -threshold "$(awk "BEGIN { print ($TOLERANCE + 0.5) * 100 / 255 }")%" mask.png
    over=$(identify -precision 16 -format "%[fx:round(mean*w*h)]" mask.png)
    maxd=$(identify -precision 16 -format "%[fx:round(maxima*255)]" dmax.png)
    counted=$((total - ignored))
    awk -v n="$n" -v over="$over" -v counted="$counted" -v maxd="$maxd" -v ignored="$ignored" -v bar="$PASS_SHARE" "BEGIN {
      share = 100 * (counted - over) / counted
      verdict = (share >= bar) ? \"pass\" : \"FAIL\"
      extra = (ignored > 0) ? sprintf(\", %d pixels left out\", ignored) : \"\"
      printf \"%s: %.3f%% within; %d of %d pixels outside; largest difference %d%s: %s\n\", n, share, over, counted, maxd, extra, verdict
    }" >&2
    convert ref.png -modulate 50 \( mask.png -fill red -opaque white -transparent black \) -composite "/w/$n.diff.png"
  done
  cd /w && tar -c *.diff.png' 2>"$work/report" | tar -x -C "$out" || { cat "$work/report" >&2; exit 2; }
grep -v 'swap limit' "$work/report" | tee "$out/report.txt"
if grep -q ': FAIL$' "$work/report" || [ $missing = 1 ]; then exit 1; fi
