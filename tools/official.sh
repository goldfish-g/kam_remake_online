#!/bin/sh
# Drives the official KaM Remake release under Wine in a container (Docs/WebPort/trials/T5.md), to
# record saves and replays with the official build.
#
#   tools/official.sh start <release folder>   build the image if needed, start container kmr-official,
#                                              copy the release in (without music), start the game
#   tools/official.sh x <xdotool arguments>    e.g. x mousemove 515 360 click 1; x key F8
#   tools/official.sh shot <file.png>          screenshot of the virtual display
#   tools/official.sh saves <dir>              copy the game's Saves folder out into <dir>
#   tools/official.sh log                      the game's newest log
#   tools/official.sh stop                     remove the container
#
# The container has no network. The game's settings are changed before its first start: autosave
# every 300 ticks (the minimum), keep 50 autosaves (the maximum), top speed (F8) 40 times normal.
# Every autosave holds a save (.sav), the base save of the game (.bas) and its replay (.rpl).
# AUTOSAVE_EVERY, TOP_SPEED and FPS_CAP override the autosave interval in ticks (300 to 6000), the
# F8 speed (40) and the frame cap (the game's own default, 60; 10 to 1000). Trial T3 times the
# official game with a low frame cap, so that drawing takes as little of the processor as it can.
set -eu
cd "$(dirname "$0")/.."
IMAGE=kmr-wine:r1
NAME=kmr-official
SETTINGS='/wine/drive_c/users/kmr/Documents/My Games/Knights and Merchants Remake/KaM Remake Settings.xml'

inbox() { docker exec "$NAME" sh -c "$1"; }

case "${1:-}" in
start)
  release=${2:?release folder}
  if [ -z "$(docker images -q $IMAGE)" ]; then
    tar -c docker/wine/Dockerfile | docker build -f docker/wine/Dockerfile -t $IMAGE - >&2
  fi
  docker run -d --name "$NAME" --network none --shm-size 512m --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" $IMAGE sleep infinity >/dev/null
  (cd "$release" && tar -c --exclude=./Music --exclude='./Modding graphics' .) | docker cp - "$NAME":/home/kmr/game
  inbox 'wine oalinst.exe /s >/dev/null 2>&1; wineserver -w'
  docker exec -d "$NAME" sh -c 'Xvfb :1 -screen 0 1280x800x24 +extension GLX >/tmp/xvfb.log 2>&1'
  sleep 2
  # First start writes the settings file; then set autosaves and speed, and start again
  docker exec -d "$NAME" sh -c 'wine KaM_Remake.exe >/tmp/game.log 2>&1'
  i=0; until inbox "test -f \"$SETTINGS\"" 2>/dev/null; do i=$((i+1)); [ $i -lt 60 ] || { echo 'no settings file' >&2; exit 1; }; sleep 1; done
  sleep 3; inbox 'wineserver -k' || true; sleep 1
  inbox "sed -i -e 's/Frequency=\"[0-9]*\" Count=\"[0-9]*\"/Frequency=\"${AUTOSAVE_EVERY:-300}\" Count=\"50\"/' -e 's/VeryFast=\"[0-9.]*\"/VeryFast=\"${TOP_SPEED:-40}.0000\"/' \"$SETTINGS\""
  [ -z "${FPS_CAP:-}" ] || inbox "sed -i -e 's/FPSCap=\"[0-9]*\"/FPSCap=\"$FPS_CAP\"/' \"$SETTINGS\""
  inbox 'rm -rf Logs Saves'
  docker exec -d "$NAME" sh -c 'wine KaM_Remake.exe >/tmp/game.log 2>&1'
  sleep 10
  echo "started; main menu on the virtual display (tools/official.sh shot <file.png>)" ;;
x)
  shift; inbox "xdotool $*" ;;
shot)
  out=${2:?file}
  inbox 'import -window root /tmp/shot.png' && docker cp -q "$NAME":/tmp/shot.png "$out" ;;
saves)
  out=${2:?dir}; mkdir -p "$out"; docker cp -q "$NAME":/home/kmr/game/Saves "$out"/ ;;
log)
  inbox 'cat "$(ls -t Logs/*.log | head -1)"' ;;
stop)
  docker rm -f "$NAME" >/dev/null ;;
*)
  sed -n '2,17p' "$0" >&2; exit 2 ;;
esac
