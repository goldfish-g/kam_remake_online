#!/bin/sh
# What players run is what the public repository holds (Docs/WebPort/WORK.md P8.4): the game is under the AGPL, and
# its players are offered the source of exactly the program they have.
#
#   tools/release.sh make <commit> <dir>        builds the program and the page's files from that commit alone, not
#                                               from what lies in the working folder: <dir>/tree is its source,
#                                               <dir>/web the program (WEB for tools/web.sh). What is there already
#                                               is not built again
#   tools/release.sh site <commit> <dir> <site dir>
#                                               makes it and puts it into a site built before, with the commit's
#                                               address, to which the menu's "Source code" leads. The site keeps its
#                                               game files and nothing else of what was there
#   tools/release.sh servers <commit> <dir>     the images of relay and game server from that commit
#                                               (tools/multiplayer.sh start then runs them)
#   tools/release.sh pushed <commit>            whether the public branch has it
#   tools/release.sh live <commit> <dir> <site dir> [port]
#                                               puts that site and the servers in place of those that run (8767), when
#                                               GitHub has the commit and its checks have passed, and nobody plays.
#                                               What ran before is kept: tools/web.sh back. UNCHECKED=1 does not wait
#                                               for GitHub's checks
#   tools/release.sh check <address> <dir>      asks a site which commit it is from, whether the public branch has that,
#                                               builds it and compares every file the site gives out with it. LOGIN=<file>
#                                               has the site's login as curl's --config takes it. With LOCAL=1 also the
#                                               site's server and the images of relay and game server on this machine
#
# The game's files (graphics, sounds, maps) are the official release's and not part of the comparison.
set -eu
cd "$(dirname "$0")/.."
REPOSITORY=${REPOSITORY:-https://github.com/goldfish-g/kam_remake_online.git}
BRANCH=${BRANCH:-Initial-Work}
SUBMODULE=src/ext/pascalscript_submodule

full() { git rev-parse --verify --quiet "$1^{commit}" || { echo "no commit $1 here" >&2; exit 1; }; }

pushed() {
  git fetch -q "$REPOSITORY" "$BRANCH"
  git merge-base --is-ancestor "$1" FETCH_HEAD || { echo "$1 is not on $BRANCH of $REPOSITORY" >&2; return 1; }
  echo "$1 is on $BRANCH of $REPOSITORY"
}

# All of GitHub's checks (.github/workflows/checks.yml) have passed. They run for the last commit of a push
green() {
  R=$(curl -fsS "https://api.github.com/repos/$(echo "$REPOSITORY" | sed 's,.*github\.com/,,; s,\.git$,,')/commits/$1/check-runs") || return 1
  ALL=$(echo "$R" | sed -n 's/^  "total_count": \([0-9]*\).*/\1/p') GOOD=$(echo "$R" | grep -c '^      "conclusion": "success"' || true)
  echo "GitHub's checks of $1: $GOOD of $ALL passed"
  [ "${ALL:-0}" -gt 0 ] && [ "$ALL" = "$GOOD" ]
}

# Relay and game server ($3 is nothing for the ones that run, :latest for their images) are made of what the commit
# $1 has, as that is where the players are led, and from a commit that the branch $2 has
servers_of() {
  bad_servers=0
  for i in kmr-relay kmr-gameserver; do
    r=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$i${3:-}")
    [ -n "$r" ] || { echo "$i does not say what it is made from"; bad_servers=$((bad_servers + 1)); continue; }
    git merge-base --is-ancestor "$r" "$2" || { echo "$i is from $r, which is not public"; bad_servers=$((bad_servers + 1)); }
    case $i in kmr-relay) of=services/relay ;; *) of='services/gameserver Utils/DedicatedServer src/net src/web/net' ;; esac
    if git diff --quiet "$r" "$1" -- $of; then echo "$i is from $r, and its source is the same in $1"
    else echo "differs: $i is from $r, and its source has changed until $1"; bad_servers=$((bad_servers + 1)); fi
  done
}

# The commit's files alone, in $2/tree
tree() {
  T=$2/tree
  [ "$(cat "$2/commit" 2>/dev/null)" != "$1" ] || return 0
  [ ! -e "$T" ] || { echo "$2 holds another commit" >&2; exit 1; }
  mkdir -p "$T/$SUBMODULE"
  git archive "$1" | tar -x -C "$T"
  git -C "$SUBMODULE" archive "$(git rev-parse "$1:$SUBMODULE")" | tar -x -C "$T/$SUBMODULE"
  # tools/web.sh asks git for the project's own files
  git ls-tree -r -z --name-only "$1" -- data > "$2/files"
  echo "$1" > "$2/commit"
}

make() {
  tree "$1" "$2"
  [ -f "$2/web/KaM_RemakeWeb" ] || KEEP="$2/web" "$2/tree/tools/build.sh" web 2> "$2/log" || { tail -20 "$2/log" >&2; exit 1; }
}

# The page's files and the program, into a site that has its game files
into() {
  (cd "$2/tree" && SOURCE=$1 FILES=$2/files WEB=$2/web tools/web.sh code "$3")
}

case "${1:-}" in
  pushed) pushed "$(full "${2:?commit}")" ;;
  make) make "$(full "${2:?commit}")" "$(realpath -m "${3:?dir}")" ;;
  site)
    C=$(full "${2:?commit}") D=$(realpath -m "${3:?dir}") S=$(realpath "${4:?site dir}")
    make "$C" "$D"
    # Files the site had from another commit do not stay
    find "$S" -mindepth 1 -maxdepth 1 ! -name assets ! -name 'manifest.json*' ! -name 'earlier.json*' -exec rm -rf {} +
    into "$C" "$D" "$S" ;;
  servers)
    C=$(full "${2:?commit}") D=$(realpath -m "${3:?dir}")
    tree "$C" "$D"
    SOURCE=$C "$D/tree/tools/multiplayer.sh" build ;;
  live)
    C=$(full "${2:?commit}") D=$(realpath -m "${3:?dir}") S=$(realpath "${4:?site dir}") NAME=${SERVER:-kmr-web}
    pushed "$C"
    green "$C" || [ -n "${UNCHECKED:-}" ] || exit 1
    grep -q "/tree/$C\"" "$S/index.html" || { echo "$S is not from $C (tools/release.sh site)" >&2; exit 1; }
    # A first visit waits for this list, which is a third of its size when compressed
    gzip -dc "$S/manifest.json.gz" 2>/dev/null | cmp -s - "$S/manifest.json" || { echo "$S/manifest.json.gz is missing or another list (tools/web.sh relay writes both)" >&2; exit 1; }
    servers_of "$C" FETCH_HEAD :latest
    [ $bad_servers = 0 ] || { echo "make them first (tools/release.sh servers)" >&2; exit 1; }
    tree "$C" "$D"
    if docker inspect "$NAME" >/dev/null 2>&1; then
      # Whoever has the page open holds a connection for a while, and a player all the time
      n=$(docker exec "$NAME" sh -c 'cat /proc/net/tcp /proc/net/tcp6 | grep -cE "^ *[0-9]+: [^ ]+ [^ ]+ 01 "' || true)
      [ "$n" = 0 ] || { echo "$n connections: somebody is there" >&2; exit 1; }
    fi
    cd "$D/tree"
    # The servers stay if they are those already
    for i in kmr-relay kmr-gameserver; do
      [ "$(docker inspect -f '{{.State.Running}} {{.Image}}' $i 2>/dev/null)" = "true $(docker image inspect -f '{{.Id}}' $i:latest)" ] || { tools/multiplayer.sh start; break; }
    done
    RELAY=kmr-relay:8080 SITE=$S tools/web.sh start - "${5:-8767}" ;;
  check)
    AT=${2:?usage: tools/release.sh check <address> <dir>} D=$(realpath -m "${3:?dir}")
    AT=${AT%/}/
    get() { curl -fsS --compressed ${LOGIN:+-K "$LOGIN"} "$AT$1"; }
    C=$(get '' | sed -n 's,.*rel="code-repository" href="[^"]*/tree/\([0-9a-f]\{40\}\)".*,\1,p')
    [ -n "$C" ] || { echo "$AT does not say what it is made from" >&2; exit 1; }
    pushed "$C"
    make "$C" "$D"
    # The same files again, beside a manifest that only says that a site is there
    rm -rf "$D/site"
    mkdir "$D/site"
    get manifest.json > "$D/site/manifest.json"
    into "$C" "$D" "$D/site" 2>> "$D/log"
    bad=0 n=0
    for f in $(cd "$D/site" && find . -type f ! -name '*.gz' ! -name '*.br' ! -name manifest.json | sed 's,^\./,,'); do
      n=$((n + 1))
      [ "$(get "$f" | sha256sum)" = "$(sha256sum < "$D/site/$f")" ] || { echo "differs: $f"; bad=$((bad + 1)); }
    done
    echo "$AT gives out $n files made from the source, $bad of them differ from what $C gives"
    if [ -n "${LOCAL:-}" ]; then
      # Nothing else may lie there but the game's files and their lists
      for f in $(docker exec kmr-web sh -c 'cd /w/site && find . -type f ! -path "./assets/*" ! -name "*.gz" ! -name "*.br"' | sed 's,^\./,,'); do
        [ -f "$D/site/$f" ] || [ "$f" = earlier.json ] || { echo "not from the source: $f"; bad=$((bad + 1)); }
      done
      [ "$(docker exec kmr-web cat /w/server.ts | sha256sum)" = "$(git show "$C:tests/bench/web/server.ts" | sha256sum)" ] || { echo "differs: the site's server"; bad=$((bad + 1)); }
      servers_of "$C" FETCH_HEAD
      bad=$((bad + bad_servers))
    fi
    [ $bad = 0 ] ;;
  *)
    sed -n '2,26p' "$0" >&2; exit 2 ;;
esac
