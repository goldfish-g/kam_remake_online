#!/bin/sh
# Runs the sdl-legacy build of the game (Docs/WebPort/DESIGN.md 1.1, phase P3) in a container
# with Xvfb and Mesa's software OpenGL, and drives it with xdotool, as tools/official.sh does for
# the official game.
#
#   tools/sdl.sh start <game folder> <dir with KaM_RemakeSDL>   container kmr-sdl-game, game running
#   tools/sdl.sh x <xdotool arguments>       e.g. x mousemove 512 354 click 1; x key Escape
#   tools/sdl.sh shot <file.png>             screenshot of the display
#   tools/sdl.sh cursor <file.png>           the pointer's current image (screenshots leave it out)
#   tools/sdl.sh log                         the game's newest log and its standard error
#   tools/sdl.sh stop                        remove the container
#
# The window is placed at the top left of a 1024 x 768 display, so xdotool coordinates are the
# game's own. The game folder is copied in without music, videos and speech; the container has
# no network and a memory cap (MEM_LIMIT, default 3g).
set -eu
cd "$(dirname "$0")/.."
IMAGE=${IMAGE:-kmr-sdl:r2}
NAME=kmr-sdl-game
inbox() { docker exec "$NAME" sh -c "$1"; }
case "${1:-}" in
start)
  game=${2:?game folder}
  bin=${3:?folder holding KaM_RemakeSDL}
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --network none --memory "${MEM_LIMIT:-3g}" --memory-swap "${MEM_LIMIT:-3g}" \
    --pids-limit 512 "$IMAGE" sleep infinity >/dev/null
  # One archive per docker cp: it stops at the first archive's end
  (cd "$game" && tar -c --transform 's,^,g/,' --exclude='data/sfx/speech.*' --exclude=data/sfx/songs \
    --exclude=data/gfx/video --exclude=Music --exclude='*.mi' data Maps MapsMP Campaigns Tutorials) | docker cp - "$NAME":/
  tar -c -C "$bin" --transform 's,^,g/,' KaM_RemakeSDL | docker cp - "$NAME":/
  docker exec -d "$NAME" sh -c 'Xvfb :1 -screen 0 1024x768x24 >/tmp/xvfb.log 2>&1'
  sleep 2
  docker exec -d -e KMR_SDL_TRACE="${KMR_SDL_TRACE:-}" "$NAME" sh -c 'cd /g && DISPLAY=:1 ./KaM_RemakeSDL --width 1024 --height 768 >/tmp/game.err 2>&1'
  i=0; until inbox 'DISPLAY=:1 xdotool search --name "KaM Remake" >/dev/null 2>&1'; do
    i=$((i+1)); [ $i -lt 60 ] || { echo 'no game window' >&2; inbox 'cat /tmp/game.err' >&2; exit 1; }; sleep 1; done
  # Xvfb has no window manager to give the window the keyboard focus
  inbox 'DISPLAY=:1 xdotool search --name "KaM Remake" windowmove 0 0 windowfocus'
  sleep 3
  echo "started; main menu on the display (tools/sdl.sh shot <file.png>)" ;;
x)
  # A UTF-8 locale, so that "type" can enter text beyond ASCII
  shift; inbox "LC_ALL=C.UTF-8 DISPLAY=:1 xdotool $*" ;;
shot)
  out=${2:?file}
  inbox 'DISPLAY=:1 import -window root /tmp/shot.png' && docker cp -q "$NAME":/tmp/shot.png "$out" ;;
cursor)
  out=${2:?file}
  # Screenshots leave the pointer out; XFixes hands over the image of the cursor the game set
  inbox 'test -x /tmp/xcursor' || docker exec -i "$NAME" sh -c \
    'cat > /tmp/xcursor.c && gcc -O1 -o /tmp/xcursor /tmp/xcursor.c -lX11 -lXfixes' <<'EOF'
#include <stdio.h>
#include <X11/Xlib.h>
#include <X11/extensions/Xfixes.h>
int main(int argc, char **argv) {
  Display *d = XOpenDisplay(NULL);
  XFixesCursorImage *c;
  FILE *f;
  int i;
  if (!d || argc < 2 || !(c = XFixesGetCursorImage(d))) return 1;
  printf("cursor %dx%d, hotspot %d,%d, serial %lu\n", c->width, c->height, c->xhot, c->yhot, c->cursor_serial);
  if (!(f = fopen(argv[1], "wb"))) return 1;
  fprintf(f, "P7\nWIDTH %d\nHEIGHT %d\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n", c->width, c->height);
  for (i = 0; i < c->width * c->height; i++) {
    unsigned long p = c->pixels[i]; /* ARGB in a long */
    unsigned char px[4] = { (p >> 16) & 255, (p >> 8) & 255, p & 255, (p >> 24) & 255 };
    fwrite(px, 1, 4, f);
  }
  return fclose(f) != 0;
}
EOF
  inbox 'DISPLAY=:1 /tmp/xcursor /tmp/cursor.pam && convert /tmp/cursor.pam -background "#808080" -flatten -scale 400% /tmp/cursor.png' \
    && docker cp -q "$NAME":/tmp/cursor.png "$out" ;;
log)
  inbox 'cat "$(ls -t /g/Logs/*.log | head -1)"; echo "--- standard error:"; cat /tmp/game.err' ;;
stop)
  docker rm -f "$NAME" >/dev/null ;;
*)
  sed -n '2,15p' "$0" >&2; exit 2 ;;
esac
