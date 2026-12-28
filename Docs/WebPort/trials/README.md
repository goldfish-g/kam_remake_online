# Trial reports

One file per trial or gate of `../PLAN.md`. A report records what was run, the numbers, the verdict, and any decision it changed.

| Trial | Status | Report |
|---|---|---|
| T0 Toolchain image and inputs | Passed; original game (2026-12-01) and KaM Remake release r16397 (2026-12-02) in place with size reports | [T0.md](T0.md) |
| T1 Language and runtime smoke test | Passed: Node; Edge and Firefox by hand; Chromium, Firefox and WebKit headless | [T1.md](T1.md) |
| T2 Free Pascal headless simulation | **Passed** 2026-12-19: six fixtures (original missions, AI skirmishes, scripted maps) repeat exactly natively, and WebAssembly matches native on all six, save streams byte for byte; saves load across builds. Official saves load and continue, and an official replay plays to its end (2026-12-08). Multiplayer saves and replays of the official build load and play in step too (2026-12-19) | [T2.md](T2.md) |
| T3 The simulation on WebAssembly | **Passed** 2026-12-19 on the reference phone (Galaxy Z Fold7, Chrome): the same game as native; criterion set by the owner, parity with the PC game. Replaying the PC's own hour of the heaviest fixture, the phone took 1.35 times as long per tick as the official build | [T3.md](T3.md) |
| T4 Scripts on WebAssembly | **Passed** 2026-12-20: 410 of the 411 scripted missions of the public maps repository compute the same game natively and as WebAssembly (the 411th differs through the native build's case-sensitive file names), and all 493 script functions give the same results. Widened 2026-12-25 to senseless arguments and made-up scripts, which found and fixed three more faults | [T4.md](T4.md) |
| T5 Parity with the official build | Started 2026-12-08: the official release records saves and replays under Wine. Built from the release's revision (upstream `6ba0a2e97`), native and WebAssembly stay in step with it over 14,700 ticks of one recording, whole state identical; the branch's later base revision does not. 2026-12-19: a second map, an hour of Crystalline Falls with seven Advanced AI, in step on both targets | [T5.md](T5.md) |
| T6 GL compatibility layer, native | **Passed** 2026-12-20: drawn through the layer on OpenGL 3.3 core, every one of the twelve scenes matches the legacy OpenGL 1.x renderer in at least 99.98 per cent of its pixels (two identical to the pixel); heaviest scene 252 draw calls and 1.5 ms of layer time per frame | [T6.md](T6.md) |
| T7 Browser vertical slice | **Passed**; hidden tab, keys, sound, storage, on-demand files, load time and memory in Chromium and Firefox by 2026-12-25, the frame rate on the owner's laptop and phone and the play-through with G2 on 2026-12-26 | [T7.md](T7.md) |
| T8 Multiplayer through the relay | **Passed on our own server** (2026-12-27 and 28): two to four players in Chromium, Firefox and Safari's engine stay in step for 30 minutes, a lost connection heals, a hidden player stalls nobody. A public server and players of the desktop game are put aside (G3). Open: a real phone | [T8.md](T8.md) |
| Heavy scripts (P6.13) | Built 2026-12-25 with the owner's consent: the browser version runs scripts by a faster route with the same results. The big battle's tick went from 16.5 to 6.3 ms on the build host; the phone's test is open | [heavy-scripts.md](heavy-scripts.md) |
| Smaller downloads (P8.2, first part) | Built and checked 2026-12-25: 9.3 instead of 85.5 MB until the menu, the rest while the game runs; the same game results. Live since 2026-12-25 | [downloads.md](downloads.md) |
| Browsers (P8.1) | **The limit is known and tried** (2026-12-28): Chrome and Edge 137, Firefox 131, Safari 18.4 as far as its engine on Linux shows it. The versions before get one line instead of the game. Open: a real iPhone, a Mac | [browsers.md](browsers.md) |

**Gate G0** (does the toolchain work on the features this code needs?): **passed** on 2026-11-26, with three local patches to the runtime and a list of known differences (T1.md). Results were identical in Node and in Chromium, Firefox and WebKit.

**Gate G1** (is the simulation, with scripts, correct and fast enough on WebAssembly?): **go** on 2026-12-20, after T2, T3 and T4 passed ([G1.md](G1.md)).

**Gate G2** (is it playable in a browser at the target frame rate?): **yes** (2026-12-26), for Chrome on the owner's laptop and phone ([G2.md](G2.md)).

**Gate G3** (which multiplayer ships?): **browsers only, on a server of our own** (the owner, 2026-12-27; [G3.md](G3.md)).

## Where measurements were taken

Everything so far ran in Docker on the build host: AMD Ryzen 7 3700X (8 cores, 16 threads), 31 GB of memory, Node 26.13.1 (V8 14.6). This is a desktop processor. The reference device, named on 2026-12-19, is a Samsung Galaxy Z Fold7 (`../PLAN.md` section 9 item 4); the pass criteria that depend on it (T3, T7f) are measured there through a test page (`T3.md`; for T7f, `?bench` in the game's own address). The build host has no graphics card, so no frame rate measured on it counts for a real device.

## How to rerun

```
tools/toolchain.sh                                   # toolchain image, exception mode the port uses
WASM_MODES="exnref legacy bf" tools/toolchain.sh     # all three modes, as T1 compared them
tools/smoke.sh                                       # compile and run the T1 tests in Node; prints one line per result
tools/ci.sh lint units relay smoke game fixes server # P0.5: all that needs none of the game's files; GitHub runs it at
                                                     # every push
tools/browsers.sh <dir>                              # the same tests headless in Chromium, Firefox and WebKit; reports into <dir>
KEEP=<dir> tools/build.sh headless-native            # T2: the game, natively; the program lands in <dir>
KEEP=<dir> tools/build.sh headless-wasm              # the same for WebAssembly (HeadlessSim.wasm)
node web/wasi/node-run.ts --mount <game>=/g <dir>/HeadlessSim.wasm -- --data /g/ --map /g/Maps/<map>/<map>.dat
                                                     # runs it in Node (inside the toolchain image)
PROGRAM=tests/fpc/t_fpc_fixes.lpr KEEP=<dir> tools/build.sh headless-native
                                                     # checks of the P1.4 fixes; run as: t_fpc_fixes <repository root>
NATIVE=<dir> WASM=<dir> tools/fixtures.sh <game folder> <out dir> [fixture...]
                                                     # the fixtures of tests/fixtures/first-set.tsv: each natively
                                                     # twice and as WebAssembly, compared (T2)
TIMING=1 NATIVE=<dir> WASM=<dir> tools/fixtures.sh ...  # T3: the fixtures with per-tick times
WASM=<dir> tools/bench-web.sh start <game folder>    # T3: the speed test page for the reference phone, port 8766
NATIVE=<dir> WASM=<dir> tools/corpus.sh <game folder> <maps repository> <out dir>
                                                     # T4: every scripted mission of the public maps repository
NATIVE=<dir> WASM=<dir> tools/scriptapi.sh <game folder> <out dir>   # T4: every script function once
                                                     # WRONG=1: with arguments that make no sense
NATIVE=<dir> WASM=<dir> tools/scripts.sh <game folder> <out dir> [script...]
                                                     # P6.13: made-up scripts, 60 of them random
tools/official.sh start <release folder>             # T5: the official release under Wine, recording saves and
                                                     # replays; see T5.md for driving it
NATIVE=<dir> WASM=<dir> tools/replays.sh <game folder> <recording> <out dir>
                                                     # T5: a recorded game replayed on both, and compared
SITE=<site> tools/web.sh t7 same <out dir> <browser> <map.dat>[=<AI>] ...
                                                     # records a game played by the site's own program
SITE=<site with a relay> WITH=<dir> tools/web.sh t7 multi <out dir> [parts] [seconds] [browser] [browser]
                                                     # T8: two browsers play each other; <dir> holds the relay and the server
                                                     # parts: keep saves the game, saved goes on from kept saves, mixed gives
                                                     # the second player the site before (<dir>/site-before)
SITE=... WITH=<dir> tools/web.sh t7 kept <out dir>    # P8.5: saves of the site before are opened and played on
tools/merge-checks.sh build|run|compare ...           # P8.5: everything measured before and after a change of the game
                                                     # and compared to the last bit (../UPSTREAM-MERGE.md)
SITE=... WITH=<dir> tools/web.sh t7 many <out dir> [seconds] [browser,browser,...] [who leaves]
                                                     # T8: three to six players
SITE=... WITH=<dir> tools/web.sh t7 crowd <out dir>  # T8: made-up players: the limits, and whom a ban meets
SITE=<site> tools/web.sh t7 asleep <out dir>         # T8: which hidden tabs Chromium puts to sleep to save power
SITE=<site> tools/web.sh t7 install <out dir>        # P8.3: whether Chromium would install the game
KEEP=<dir> tools/build.sh sdl-legacy                 # P3: the game on the native SDL host, legacy renderer
tools/sdl.sh start <game folder> <dir>               # runs it under Xvfb and Mesa; then x, shot, cursor, log, stop
EXTRA=<official canyon folder> tools/scenes.sh <game folder> <dir> <out dir> [scene...]
                                                     # P3.7/T6: the scenes of tests/scenes/scenes.tsv, each twice
tests/scenes/exit-check.sh <game folder> <dir> <out dir>   # P3.8: menu to victory screen in a campaign mission
KEEP=<dir> tools/build.sh sdl-layer                  # P4/T6: the same, drawing through the GL compatibility layer
tools/compare-images.sh <ref dir> <dir> <out dir>    # T6: two sets of scene captures, pixel by pixel
KEEP=<dir> tools/build.sh web                        # P5/T7: the game for the browser
WEB=<dir> tools/web.sh site <game folder> <site>     # the site with it; then start, check, t7 (T7.md)
```

The scripts pipe their sources into Docker, so no host path is passed to the Docker daemon.
