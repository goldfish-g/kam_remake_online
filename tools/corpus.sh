#!/bin/sh
# Runs every scripted mission of the public maps repository (reyandme/kam_remake_maps) natively and
# as WebAssembly, and compares them (trial T4, Docs/WebPort/WORK.md P2.7).
#
#   NATIVE=<dir> WASM=<dir> tools/corpus.sh <game folder> <maps repository> <out dir> [path filter]
#
# A mission is a .dat file with a .script of the same name beside it; the other .script files are
# includes. Each one plays TICKS ticks (default 6000) with a check line every EVERY (default 500);
# multiplayer maps (MapsMP) play with Advanced AI on every free location, as a skirmish; missions of
# a campaign start from it, with the scripts and data its missions share. JOBS (default 4) missions
# run at once. The optional filter is an extended regular expression the
# mission's path must match. The container gives way to others when the processors are short
# (CPU_SHARES, default 256; Docker's own default is 1024).
#
# Per mission, in <out dir>/runs/<mission path>/: check logs, game logs and standard error of both
# targets. <out dir>/corpus.tsv has one line per mission:
#   path, native result, WebAssembly result, check logs, scripts that did not compile (native/wasm),
#   script exceptions (native/wasm), script warnings (native/wasm, and whether their texts match)
# A result is "ok", "exit N" or "timeout". The script lines are read from the game logs.
#
# Only data/ without sounds, music, video and sprites (except the terrain tiles the simulation
# reads) is streamed into the container with the maps, so no host path reaches the Docker daemon.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --one ]; then
  # Container side, one mission: $2 is its path relative to /g
  set +e # a failing step must not cost the mission its summary line
  m=$2
  out="/out/runs/$m"
  mkdir -p "$out"
  opts="" at=$m
  case "$m" in MapsMP/*) opts="--ai advanced";; esac
  dir=$(dirname "$m") to=$(dirname "$m")
  # A campaign lies whole in the game's folder for campaigns, wherever the repository keeps it
  case "$m" in
    Campaign*/*/*/*/*) dir=$(dirname "$dir"); to=$dir;; # one that lies in another mission's folder, and in no campaign
    Campaign*/*/*/*) opts=--campaign dir=$(dirname "$dir"); to=Campaigns/${dir#*/} at=Campaigns/${m#*/};;
  esac
  # Natively, each mission gets a game folder of its own (the data linked, its folder copied) and
  # a home of its own: the game writes its base save, settings and map caches there. The folder's name is
  # the mission's own, the same in every run: a save holds the paths of the script files
  R=/tmp/run.$(printf '%s' "$m" | cksum | cut -d' ' -f1)
  mkdir "$R"
  ln -s /g/data "$R/data"
  mkdir -p "$R/$(dirname "$to")" "$R/home"
  cp -r "/g/$dir" "$R/$to"
  # $opts is split into words on purpose
  rn=0
  HOME="$R/home" timeout "$LIMIT" ./HeadlessSim --data "$R/" --map "$R/$at" $opts --ticks "$TICKS" --log-every "$EVERY" \
    --out "$out/native.check" --log "$out/native.log" > /dev/null 2> "$out/native.err" || rn=$?
  rm -rf "$R"
  # WebAssembly sees only the data and the mission's folder, at the same paths as the native run
  rw=0
  timeout "$LIMIT" node web/wasi/node-run.ts --mount "/g/data=$R/data" --mount "/g/$dir=$R/$to" \
    --save "$R/wasm.check=$out/wasm.check" --save "$R/wasm.log=$out/wasm.log" HeadlessSim.wasm -- \
    --data "$R/" --map "$R/$at" $opts --ticks "$TICKS" --log-every "$EVERY" \
    --out "$R/wasm.check" --log "$R/wasm.log" > /dev/null 2> "$out/wasm.err" || rw=$?
  result() { case $1 in 0) echo ok;; 124) echo timeout;; *) echo "exit $1";; esac; }
  if [ -s "$out/native.check" ] && cmp -s "$out/native.check" "$out/wasm.check"; then
    logs=identical
  else
    first=$(awk -F'\t' 'NR == FNR { if (!/^#/) line[$1] = $0; next }
                        !/^#/ { if (!($1 in line) || line[$1] != $0) { print $1; exit } }' \
      "$out/native.check" "$out/wasm.check" 2>/dev/null)
    logs="differ from tick ${first:-?}"
  fi
  # Script lines in the game logs, without the time stamps
  for t in native wasm; do
    grep 'Script: ' "$out/$t.log" 2>/dev/null | sed 's/^[^S]*Script: /Script: /' > "$out/$t.script" || true
  done
  count() { grep -c -E "$1" "$2" 2>/dev/null || true; }
  bad='Script (compile|preprocessing) errors'
  ce="$(count "$bad" "$out/native.script")/$(count "$bad" "$out/wasm.script")"
  ex="$(count 'Exception in script' "$out/native.script")/$(count 'Exception in script' "$out/wasm.script")"
  wn=$(grep -v -c -E "$bad|Exception in script" "$out/native.script" 2>/dev/null || true)
  ww=$(grep -v -c -E "$bad|Exception in script" "$out/wasm.script" 2>/dev/null || true)
  same=$(cmp -s "$out/native.script" "$out/wasm.script" && echo same || echo different)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s/%s %s\n' "$m" "$(result $rn)" "$(result $rw)" "$logs" "$ce" "$ex" "$wn" "$ww" "$same" \
    > "$out/summary.tsv"
  exit 0
fi

if [ "${1:-}" = --inside ]; then
  cd /w
  mkdir -p /out
  # Missions: a .dat with a .script of the same name
  (cd /g && find . -name '*.dat' -not -path './data/*' | sed 's,^\./,,' | sort | while IFS= read -r d; do
    [ -f "${d%.dat}.script" ] && printf '%s\n' "$d"; done) | grep -E "${FILTER:-.}" > /out/missions.txt || true
  echo "corpus: $(wc -l < /out/missions.txt) missions, $JOBS at a time" >&2
  tr '\n' '\0' < /out/missions.txt | xargs -0 -P "$JOBS" -n 1 sh tools/corpus.sh --one || true
  printf 'mission\tnative\twasm\tcheck logs\tcompile errors\texceptions\twarnings\n' > /out/corpus.tsv
  find /out/runs -name summary.tsv -exec cat {} + | sort >> /out/corpus.tsv
  exit 0
fi

GAME=${1:?usage: NATIVE=<dir> WASM=<dir> tools/corpus.sh <game folder> <maps repository> <out dir> [path filter]}
MAPS=${2:?usage: NATIVE=<dir> WASM=<dir> tools/corpus.sh <game folder> <maps repository> <out dir> [path filter]}
OUT=${3:?usage: NATIVE=<dir> WASM=<dir> tools/corpus.sh <game folder> <maps repository> <out dir> [path filter]}
FILTER=${4:-}
: "${NATIVE:?set NATIVE to the folder holding the native HeadlessSim}"
: "${WASM:?set WASM to the folder holding HeadlessSim.wasm}"
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
mkdir -p "$OUT"
NAME=kmr-corpus
docker rm -f "$NAME" >/dev/null 2>&1 || true

# The results are copied out of the stopped container afterwards, so they survive a failure inside it
{
  tar -c -C "$NATIVE" HeadlessSim
  tar -c -C "$WASM" HeadlessSim.wasm
  tar -c tools/corpus.sh web/wasi
  tar -c -C "$GAME" --transform 's,^,g/,' --exclude=data/sfx --exclude=data/gfx/video \
    --exclude='data/Sprites/*' data
  # In an archive of its own: the exclusion above would drop it too, even named. Without the
  # terrain tiles a map with terrain layers fails natively and, on WebAssembly, where reading
  # through nil does not fault, plays with passability computed from zeroes (trial T2)
  tar -c -C "$GAME" --transform 's,^,g/,' data/Sprites/Tileset.rxx
  tar -c -C "$MAPS" --transform 's,^,g/,' --exclude=.git --exclude='*.mi' --exclude='*.png' --exclude='*.jpg' \
    --exclude='*.ogg' --exclude='*.wav' --exclude='*.bmp' --exclude='*.rxx' .
} | docker run --name "$NAME" -i --network none --memory "${MEM_LIMIT:-8g}" --memory-swap "${MEM_LIMIT:-8g}" --cpu-shares "${CPU_SHARES:-256}" -e TICKS="${TICKS:-6000}" -e EVERY="${EVERY:-500}" -e JOBS="${JOBS:-4}" \
      -e LIMIT="${LIMIT:-900}" -e FILTER="$FILTER" "$IMAGE" \
      sh -c 'mkdir -p /w /g && cd /w && tar -x --ignore-zeros && mv g/* /g/ && sh tools/corpus.sh --inside' || true
docker cp "$NAME:/out/." "$OUT/"
docker rm "$NAME" >/dev/null

# Summary
awk -F'\t' 'NR > 1 { n++; if ($2 == "ok") on++; if ($3 == "ok") ow++; if ($4 == "identical") same++
                     split($5, c, "/"); if (c[1] > 0 || c[2] > 0) ce++
                     split($6, e, "/"); if (e[1] > 0 || e[2] > 0) ex++
                     if ($7 ~ /different/) wd++ }
            END { printf "%d missions: native ran %d, WebAssembly ran %d; check logs identical %d; scripts that did not compile %d, with script exceptions %d, script warnings differing %d\n", n, on, ow, same, ce, ex, wd }' \
  "$OUT/corpus.tsv"
