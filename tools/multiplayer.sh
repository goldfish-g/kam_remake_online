#!/bin/sh
# A game server and a relay of our own (services/gameserver, services/relay), for browsers to play each
# other. Both stand in a Docker network that leads nowhere: the relay reaches the game server and nothing
# else, and neither can be reached but through the site's server (tools/web.sh start with RELAY).
#
#   tools/multiplayer.sh build            the two images; the server's program is compiled first. SOURCE=<commit> is
#                                         written on them (tools/release.sh servers does all this for a commit)
#   tools/multiplayer.sh lnet <dir>       only the library the server's program needs: LNET for tools/build.sh server
#   tools/multiplayer.sh start            starts both, or starts them anew
#   tools/multiplayer.sh stop
#   tools/multiplayer.sh log
#
#   RELAY=kmr-relay:8080 SITE=<site dir> tools/web.sh start - <port>      a site with multiplayer; it has to
#                                         say so itself (tools/web.sh relay <site dir>)
set -eu
cd "$(dirname "$0")/.."
NETWORK=kmr-multiplayer SERVER=kmr-gameserver RELAY=kmr-relay
# The LNet library (LGPL with an exception for linking), which the game uses on Linux
LNET_COMMIT=b66c1c6ad6d8887e280d56d1d234d7987a96d70b
LNET_SHA256=990bd8796e90a12b875b3ef68b04967c1f28cb41176b02a183b8cee1293d4d28

# The library's source, in the folder $1
lnet() {
  mkdir -p "$1"
  curl -fsSL -o "$1/lnet.tgz" "https://codeload.github.com/almindor/lnet/tar.gz/$LNET_COMMIT"
  echo "$LNET_SHA256  $1/lnet.tgz" | sha256sum -c - >/dev/null
  tar -xzf "$1/lnet.tgz" -C "$1" --strip-components=1
  rm "$1/lnet.tgz"
}

case "${1:-}" in
  lnet) lnet "${2:?folder}" ;;
  build)
    T=$(mktemp -d)
    trap 'rm -rf "$T"' EXIT
    lnet "$T/lnet"
    mkdir "$T/server"
    LNET="$T/lnet" KEEP="$T/server" tools/build.sh server 2>"$T/log" || { tail -20 "$T/log" >&2; exit 1; }
    cp services/gameserver/Dockerfile services/gameserver/*.ini "$T/server/"
    tar -c -C "$T/server" . | docker build -q --label org.opencontainers.image.revision="${SOURCE:-}" -t $SERVER:latest -
    tar -c -C services/relay . | docker build -q --label org.opencontainers.image.revision="${SOURCE:-}" -t $RELAY:latest -
    ;;
  start)
    # Internal alone is not closed: the host itself answers at the network's gateway. Isolated, it has no address
    # there (Docker 28 and later; an older one refuses the option)
    docker network inspect $NETWORK >/dev/null 2>&1 || docker network create --internal \
      -o com.docker.network.bridge.gateway_mode_ipv4=isolated -o com.docker.network.bridge.gateway_mode_ipv6=isolated $NETWORK >/dev/null
    docker rm -f $RELAY $SERVER >/dev/null 2>&1 || true
    docker run -d --name $SERVER --restart always --network $NETWORK --read-only --tmpfs /server:uid=65534,size=64m,exec --cap-drop ALL --security-opt no-new-privileges \
      --memory 256m --memory-swap 256m $SERVER:latest >/dev/null
    # Two proxies of ours stand before it, the one that players from outside come through and the site's server.
    # Players at home come through the second alone
    docker run -d --name $RELAY --restart always --network $NETWORK --read-only --cap-drop ALL --security-opt no-new-privileges \
      --memory 128m --memory-swap 128m $RELAY:latest -servers "Browser games=$SERVER:56789" -tell -proxies "${PROXIES:-2}" >/dev/null
    sleep 1
    docker logs $SERVER 2>&1 | tail -3
    docker logs $RELAY 2>&1 | tail -3 ;;
  stop)
    docker rm -f $RELAY $SERVER >/dev/null ;;
  log)
    docker logs $SERVER 2>&1 | tail -20
    docker logs $RELAY 2>&1 | tail -20 ;;
  *)
    sed -n '2,13p' "$0" >&2; exit 2 ;;
esac
