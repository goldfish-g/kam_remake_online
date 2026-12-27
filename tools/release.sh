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
    find "$S" -mindepth 1 -maxdepth 1 ! -name assets ! -name manifest.json ! -name 'earlier.json*' -exec rm -rf {} +
    into "$C" "$D" "$S" ;;
  servers)
    C=$(full "${2:?commit}") D=$(realpath -m "${3:?dir}")
    tree "$C" "$D"
    SOURCE=$C "$D/tree/tools/multiplayer.sh" build ;;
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
      for i in kmr-relay kmr-gameserver; do
        r=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' $i)
        [ -n "$r" ] || { echo "$i does not say what it is made from"; bad=$((bad + 1)); continue; }
        git merge-base --is-ancestor "$r" FETCH_HEAD || { echo "$i is from $r, which is not public"; bad=$((bad + 1)); }
        # What each is made of has to be what the site's commit has, as that is where the players are led
        case $i in kmr-relay) of=services/relay ;; *) of='services/gameserver Utils/DedicatedServer src/net src/web/net' ;; esac
        if git diff --quiet "$r" "$C" -- $of; then echo "$i is from $r, and its source is the same in $C"
        else echo "differs: $i is from $r, and its source has changed until $C"; bad=$((bad + 1)); fi
      done
    fi
    [ $bad = 0 ] ;;
  *)
    sed -n '2,21p' "$0" >&2; exit 2 ;;
esac
