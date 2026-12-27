#!/bin/sh
# Builds one flavour of the game inside the toolchain image (Docs/WebPort/DESIGN.md 1.1).
#
#   tools/build.sh headless-native|headless-wasm|sdl-legacy|sdl-layer|web|server [extra compiler options]
#
# Prints the compiler output on standard error. With KEEP=<dir>, the built program is copied
# into <dir>.
# A WebAssembly program then goes through wasm-opt (work package P8.2), which takes more than half of
# its size away and none of its behaviour: the headless comparisons run on what comes out. It leaves
# the functions' names out as well; they are in <program>.symbols, for stack traces. OPT=0 keeps the
# compiler's own output, names included.
# The sources are piped into the container, so no host path reaches the Docker daemon.
#
# The compiler is called directly, not through the image's fpc-native wrapper, so the unit
# search order is ours: stand-in units first, then the game, then only the Free Pascal
# packages the game needs. The wrapper would put every package first, and Free Pascal ships
# units named mouse, openal and opengl that must not be picked up instead of ours.
set -eu
cd "$(dirname "$0")/.."
FLAVOUR=${1:?usage: tools/build.sh <flavour> [compiler options]}
shift
IMAGE=${IMAGE:-kmr-toolchain:fpc-37918075-r5}
REAL_GL=
OUTTAR=$(mktemp)
trap 'rm -f "$OUTTAR" "$OUTTAR.rc"' EXIT

case "$FLAVOUR" in
  headless-native)
    TARGET=native
    PROGRAM=${PROGRAM:-Utils/HeadlessSim/HeadlessSim.lpr}
    DEFINES="-dKMR_WEB -dKMR_HEADLESS -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    ;;
  headless-wasm)
    TARGET=wasm
    PROGRAM=${PROGRAM:-Utils/HeadlessSim/HeadlessSim.lpr}
    DEFINES="-dKMR_WEB -dKMR_HEADLESS -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    ;;
  sdl-legacy)
    # The game on the native SDL2 host with the real OpenGL renderer (DESIGN.md 1.1, P3), built in
    # the image that adds SDL2 (docker/sdl/Dockerfile)
    TARGET=native
    PROGRAM=${PROGRAM:-src/web/KaM_RemakeSDL.lpr}
    DEFINES="-dKMR_WEB -dKMR_HOST_SDL -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    IMAGE=${SDL_IMAGE:-kmr-sdl:r2}
    REAL_GL=1
    ;;
  sdl-layer)
    # The same, drawing through the GL compatibility layer (src/web/gl) on OpenGL 3.3 core: the
    # native stand-in for the browser's WebGL2 (DESIGN.md 5; trial T6)
    TARGET=native
    PROGRAM=${PROGRAM:-src/web/KaM_RemakeSDL.lpr}
    DEFINES="-dKMR_WEB -dKMR_HOST_SDL -dKMR_GL_LAYER -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    IMAGE=${SDL_IMAGE:-kmr-sdl:r2}
    ;;
  web)
    # The product: the game as a WebAssembly library for the browser host, drawing through the GL
    # layer on WebGL2 (DESIGN.md 1.1; phase P5)
    TARGET=wasm
    PROGRAM=${PROGRAM:-src/web/KaM_RemakeWeb.lpr}
    DEFINES="-dKMR_WEB -dKMR_GL_LAYER -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    ;;
  server)
    # The game's dedicated server for Linux (services/gameserver). Its connections are the game's own, over
    # the LNet library, whose folder is in LNET; all else that speaks to the network is the web build's
    # stand-in, so this server cannot announce itself anywhere
    TARGET=native
    PROGRAM=${PROGRAM:-Utils/DedicatedServer/KaM_DedicatedServer.dpr}
    DEFINES="-dKMR_WEB -dKMR_HEADLESS -dNO_ASYNC_LOAD -dDBG_SKIP_SECURE_AUTH"
    : "${LNET:?set LNET to the folder of the LNet library (tools/multiplayer.sh)}"
    ;;
  *)
    echo "unknown flavour $FLAVOUR" >&2; exit 2;;
esac

# Third-party code the web build never compiles stays out of the context
tar -c \
  --exclude='src/ext/Overbyte ICS 8' --exclude=src/ext/Virtual-TreeView --exclude=src/ext/BGRABitmap \
  --exclude=src/ext/pascalscript_submodule/Samples --exclude=src/ext/pascalscript_submodule/Help \
  --exclude=src/forms \
  KaM_Remake.inc KM_Revision.inc KM_NetProtocolRevision.inc KM_TextIDs.inc src Utils/HeadlessSim tests/fpc \
  $([ "$FLAVOUR" = server ] && echo "Utils/DedicatedServer services/gameserver --transform s,^lib/,lnet/, -C $LNET lib") \
| { rc=0; docker run --rm -i --memory "${MEM_LIMIT:-6g}" --memory-swap "${MEM_LIMIT:-6g}" -e TARGET="$TARGET" -e PROGRAM="$PROGRAM" -e DEFINES="$DEFINES" -e EXTRA="$*" -e KEEP="${KEEP:-}" -e OPT="${OPT:-1}" -e REAL_GL="$REAL_GL" "$IMAGE" sh -c '
  set -u
  mkdir -p /w && cd /w && tar -x
  # Sources are written for Windows, where file names ignore case. The compiler tries the name as
  # written and in lower case, so give every source a lower-case link (this copy only).
  find src Utils -type f \( -name "*.pas" -o -name "*.pp" -o -name "*.inc" \) | while read -r f; do
    b=${f##*/}; l=$(printf "%s" "$b" | tr "A-Z" "a-z")
    [ "$b" = "$l" ] || [ -e "${f%/*}/$l" ] || ln -s "$b" "${f%/*}/$l"
  done
  # The sdl flavours draw with the real dglOpenGL in src/ext; the others with the stand-in
  [ "$REAL_GL" = 1 ] && rm -f src/web/shim/dglOpenGL.pas src/web/shim/dglopengl.pas
  # The dedicated server has the transport of the desktop game
  [ -d lnet ] && cp src/net/KM_NetServerLNet.pas src/web/net/ && ln -sf KM_NetServerLNet.pas src/web/net/km_netserverlnet.pas
  # Patches to the PascalScript submodule (src/web/patches/pascalscript), applied to this copy only
  for p in src/web/patches/pascalscript/*.patch; do
    [ -f "$p" ] || continue
    patch -s -p1 -d src/ext/pascalscript_submodule < "$p" || { echo "patch failed: $p" >&2; exit 3; }
  done
  if [ "$TARGET" = native ]; then
    V=$(dirname /opt/fpc/lib/fpc/*/ppcx64); PP=$V/ppcx64; UNITS=$V/units/x86_64-linux; TOPT="-g -gl"
  else
    V=$(dirname /opt/fpcwasm/exnref/lib/fpc/*/ppcrosswasm32); PP=$V/ppcrosswasm32; UNITS=$V/units/wasm32-wasip1
    # 16 MiB stack and a 2 GiB memory ceiling (PLAN.md D19): a runaway allocation fails inside
    # the module instead of growing up to the 4 GiB an engine allows
    TOPT="-Twasip1 -CTwasmexceptions -Cs16777216 -k--max-memory=2147483648"
  fi
  PATHS=""
  # WebAssembly only: stand-ins for the Unix units that WASI lacks
  [ "$TARGET" = wasm ] && PATHS="-Fusrc/web/shim/wasm"
  [ -d lnet ] && PATHS="$PATHS -Fuservices/gameserver -Fulnet -Filnet -Filnet/sys -Fu$UNITS/fcl-net"
  for d in src/web/shim src/web/net src/web src/web/gl; do [ -d "$d" ] && PATHS="$PATHS -Fu$d -Fi$d"; done
  for d in $(find src -type d -not -path "src/ext*" -not -path "src/web*" | sort); do PATHS="$PATHS -Fu$d -Fi$d"; done
  PATHS="$PATHS -Fusrc/ext -Fisrc/ext -Fusrc/ext/pascalscript_submodule/Source -Fisrc/ext/pascalscript_submodule/Source -Fi."
  for p in rtl rtl-objpas rtl-extra rtl-generics rtl-unicode fcl-base fcl-image fcl-json fcl-xml fcl-hash hash paszlib pasjpeg regexpr vcl-compat fcl-res fcl-process fcl-web pthreads libffi x11; do
    [ -d "$UNITS/$p" ] && PATHS="$PATHS -Fu$UNITS/$p"
  done
  mkdir -p out/units out/bin
  # Compiler messages go to standard error; standard output carries the built program when KEEP is set
  $PP -n $TOPT -Mdelphi -FNsystem $DEFINES -O1 -Se1000 -ve -FUout/units -FEout/bin $PATHS $EXTRA "$PROGRAM" >&2
  rc=$?
  # The features the compiler uses, one by one: with --all-features V8 rejects the module (T1h)
  if [ "$TARGET" = wasm ] && [ $rc = 0 ] && [ "$OPT" != 0 ]; then
    for f in $(find out/bin -maxdepth 1 -type f ! -name "*.o" ! -name "*.ppu"); do
      [ "$(head -c 4 "$f" | tail -c 3)" = asm ] || continue
      wasm-opt -O3 --enable-exception-handling --enable-reference-types --enable-bulk-memory --enable-bulk-memory-opt \
        --enable-mutable-globals --enable-sign-ext --enable-nontrapping-float-to-int --enable-multivalue \
        --strip-debug --strip-producers --symbolmap="$f.symbols" "$f" -o out/small >&2 && cat out/small > "$f" || rc=$?
      echo "$f: $(wc -c < "$f") bytes after wasm-opt" >&2
    done
  fi
  if [ -n "$KEEP" ] && [ $rc = 0 ]; then tar -c -C out/bin --exclude="*.o" --exclude="*.ppu" .; fi
  exit $rc
' > "$OUTTAR" || rc=$?; echo $rc > "$OUTTAR.rc"; }
rc=$(cat "$OUTTAR.rc")
if [ "$rc" = 0 ] && [ -n "${KEEP:-}" ]; then mkdir -p "$KEEP" && tar -x -C "$KEEP" -f "$OUTTAR"; fi
exit "$rc"
