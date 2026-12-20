#!/bin/sh
# Exit check of phase P3 (Docs/WebPort/WORK.md P3.8), driven through tools/sdl.sh with the real
# frame loop: from the main menu into the campaign The Shattered Kingdom, mission 1 started from
# the campaign map, on to the victory screen, and back to the campaign map with mission 2 open.
#
#   tests/scenes/exit-check.sh <game folder> <dir with KaM_RemakeSDL> <out dir>
#
# The mission is not fought: victory comes from the game's own single-player storehouse cheat,
# which release builds have (KM_HouseStore.ToggleNotAcceptFlag: "do not accept" marks on the wares
# in the shape of an A, then a click on horses). Every step goes through the input path: clicks on
# menus, the campaign map, the storehouse and its ware buttons. <out dir> gets a screenshot of
# each stage. Positions are for the 1024 x 768 window tools/sdl.sh opens.
set -eu
cd "$(dirname "$0")/../.."
game=${1:?game folder}
bin=${2:?folder holding KaM_RemakeSDL}
out=${3:?out dir}
mkdir -p "$out"
x() { tools/sdl.sh x "$@"; }
shot() { tools/sdl.sh shot "$out/$1.png"; }

tools/sdl.sh start "$game" "$bin"
x mousemove 512 354 click 1; sleep 2                    # Single Player
x mousemove 512 454 click 1; sleep 2                    # Campaigns
x mousemove 200 124 click 1; sleep 1                    # The Shattered Kingdom
x mousemove 754 694 click 1; sleep 3; shot 1-campaign-map   # Start Campaign!
x mousemove 890 732 click 1; sleep 20                   # Start Mission
x mousemove 720 540 click 1; sleep 1; shot 2-storehouse # select the storehouse
# The pattern, wares counted from 0 in the panel's order, five to a row
for i in 2 6 8 10 14 15 19 20 21 22 23 24; do
  x mousemove $((24 + i % 5 * 36)) $((520 + i / 5 * 42)) click 1; sleep 0.3
done
x mousemove 60 730 click 1; sleep 2                     # horses
x mousemove 600 300; sleep 1; shot 3-won
x mousemove 512 438 click 1; sleep 3; shot 4-victory    # Victory!
x mousemove 170 584 click 1; sleep 3; shot 5-mission-2  # Continue
if tools/sdl.sh log | grep -aqE 'game crashed|notice \(error\)'; then
  tools/sdl.sh log | grep -aE 'game crashed|notice \(error\)' >&2
  tools/sdl.sh stop; exit 1
fi
tools/sdl.sh stop
echo "exit check done; screens in $out"
