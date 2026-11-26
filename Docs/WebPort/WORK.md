# KaM Remake in the browser: work packages

Companion to `PLAN.md` (decisions, trials, gates) and `DESIGN.md` (specifications). This file breaks each phase into packages that can be picked up one at a time.

Each package says what it **does**, what it **touches**, when it is **done**, and what it **needs** first. "D" and "T" numbers refer to `PLAN.md`; "§" numbers refer to `DESIGN.md`. Nothing here is ordered by calendar: order comes from the "needs" lines and from the gates.

**Gates.** No package in P3 or later starts before G1 is passed. No package in P6 or P7 starts before G2.

Contents: P0 Setup · P1 Free Pascal compatibility and headless simulation · P2 WebAssembly simulation and scripting · P3 Platform layer on the native host · P4 GL compatibility layer · P5 Browser host · P6 Single-player completeness · P7 Multiplayer · P8 Hardening and release

---

## P0. Setup

**P0.1 Remotes and base revision**
- Does: adds the `upstream` remote; finds the upstream commit of the release chosen as base by its `KM_Revision.inc` value; tags it `base-r<number>`.
- Done when: the tag exists and `Docs/WebPort/trials/README.md` records the base revision.
- Needs: the owner's choice of base release (`PLAN.md` §9).

**P0.2 Toolchain image (T0)** — done 2026-11-26
- Does: Dockerfile that bootstraps with the latest stable Free Pascal, builds trunk at the pinned commit for x86_64-linux, cross-installs wasm32-wasip1 with the runtime compiled for the chosen exception mode, and adds Node 25+, wabt, Binaryen, Mesa software OpenGL, Xvfb, SDL2, Wine or an AArch64 emulator for `headless-ref`.
- Touches: `docker/toolchain/`.
- Done when: built twice from scratch it reports the same compiler version; hello-world runs natively and in Node.
- Notes: built with `docker build` from a build context, no volume mounts (host rule).

**P0.3 Build driver**
- Does: one script that builds any flavour of §1.1 inside the image. Derives the unit list from `KaM_Remake.dpr` (§1.3).
- Touches: `tools/build.sh`, `src/web/*.lpr`.
- Done when: `tools/build.sh hello-native` and `hello-wasm` succeed; the flavour names of §1.1 are accepted (and fail in the compiler, not in the script).
- Needs: P0.2.

**P0.4 Inline-variable lint** — done 2026-11-26
- Does: script that lists every inline variable declaration in game code and exits non-zero if any exist.
- Touches: `tools/lint-inline-vars.sh`.
- Done when: it reports the known sites on the current tree. It reports 145 in 35 files; the earlier figure of 131 missed one file (`trials/T0.md`).

**P0.5 CI skeleton**
- Does: workflow running the lint and the two hello builds.
- Done when: green on the fork, with the lint step marked as expected-to-fail until P1.1 lands.
- Needs: P0.2, P0.4.

**P0.6 Game data on the build host**
- Does: places the base release's installation where builds and tests can read it; never committed. Produces a size report per folder.
- Done when: the report is in `Docs/WebPort/trials/T0.md`. It decides the pack grouping of §7.2 and whether maps stay eager (§6.4).
- Needs: the installation from the owner.

**P0.7 Trial log** — started 2026-11-26
- Does: creates `Docs/WebPort/trials/` with a README naming the reference machine and confirming or changing the proposed pass criteria.
- Done when: the README exists and T0's report is filed.

---

## P1. Free Pascal compatibility and the headless simulation → T2

**P1.1 Convert inline variables**
- Does: rewrites all 145 sites (35 files) as ordinary declarations with explicit types. Most need the type worked out from the initialiser.
- Touches: the 35 files listed by P0.4. One commit per source directory, so later upstream merges conflict in small pieces.
- Done when: the lint passes.

**P1.2 Compiler mode and platform symbols**
- Does: the `KaM_Remake.inc` addition of §1.2 (`UNIX` under `KMR_WEB`), and the Unicode manager set-up of §2 in every project file. No mode switch is needed (T1c).
- Done when: a unit using an anonymous procedure and a Unix-branch `uses` clause compiles for both targets.

**P1.3 Delphi library facilities**
- Does: resolves each facility below to its trunk equivalent, or supplies it in a new unit `KM_DelphiCompat`.

  | Facility | Sites | Expected source in trunk |
  |---|---|---|
  | `TProc`, `TFunc<>`, `TProc<>` | 33 | Absent from the runtime (T1). Declared in `KM_DelphiCompat`, which T1 showed works. |
  | `TEncoding` | 19 | Runtime library; works on WebAssembly (T1) |
  | `TDirectory`, `TFile`, `TPath` | 27 | `System.IOUtils` from `packages/vcl-compat`; works on WebAssembly (T1) |
  | `TMonitor` | 13 | Declared by the runtime but traps when used (T1). Replaced by a do-nothing lock in `KM_DelphiCompat`. |
  | `UITypes` | 9 | `System.UITypes`; works (T1) |
  | `TRegEx` | 5 | Compiles, but on WebAssembly it calls twelve host functions that only Free Pascal's own JavaScript host supplies (T1). Rewrite the five sites on the pure-Pascal `RegExpr` unit unless they prove awkward; then supply the bridge. |
  | `System.Hash` | 4 | `packages/vcl-compat`; works (T1, MD5 checked) |
  | `TFormatSettings.Create(name)` | 4 | Runtime library; works (T1). The guard upstream added for older compilers at `src/utils/io/KM_IoXML.pas` can go. |
  | `TStopwatch` | 2 | `System.Diagnostics`; works (T1) |
  | `NetEncoding` | 1 | `System.NetEncoding`; works (T1) |
- Done when: every row is marked "trunk", "compat unit" or "site rewritten", and the units that use them compile natively.
- Needs: P0.2.

**P1.4 Audit of Delphi-only blocks**
- Does: lists every `{$IFDEF WDC}` block with no Free Pascal branch in code the web build reaches (static counts: `utils` 96, `res` 21, `common` 18, `game` 17, `net` 16, `render` 12). Classifies each as desktop-only (leave), needs an equivalent (write it), or dead.
- Done when: the list is in `Docs/WebPort/trials/T2.md` with every entry classified and the "needs an equivalent" entries done or ticketed to a later package.

**P1.5 Stand-in units, first cut**
- Does: creates the units of §2 with types, constants and do-nothing bodies; `dglOpenGL`, `OpenAL`, `Bass` as declarations only. The compiler's "identifier not found" errors define the exact member lists.
- Touches: `src/web/shim/`.
- Done when: no unresolved identifier from a framework or third-party unit remains in the `headless-native` build.
- Needs: P1.2.

**P1.6 First-party platform units**
- Does: whole-unit replacement (§1.4) with stub bodies for `KM_Main` (the members of `TKMMain` that 16 game files call, and a `FormMain` stand-in with the nine members game code touches), `KM_RenderControl`, `KM_System`, `KromOGLUtils`. Handles the Unix branches that need more than a stand-in: cursor building in `src/KM_System.pas:166`, the `Mouse` unit in `src/gui/KM_Viewport.pas:7-14, 408-411`, `cthreads` in `src/net/KM_NetServer.pas:19`, X11 units in `src/utils/KromOGLUtils.pas`.
- Touches: those four units (three added lines each), `src/web/*.web.inc`.
- Done when: the four units compile under `KMR_WEB` and unchanged without it.

**P1.7 Threads made inline**
- Does: under `KMR_WEB`, `TKMWorkerThread.QueueWork` runs the work immediately; the map, save and campaign scanners run to completion when started; old-log cleanup runs once at start; sound initialisation runs on the caller; `WaitFor` calls become no-ops.
- Touches: `src/common/KM_WorkerThread.pas`, `src/mission/KM_Maps.pas`, `src/mission/KM_Campaigns.pas`, `src/res/KM_Saves.pas`, `src/KM_Log.pas`, `src/media/KM_Sound.pas`.
- Done when: no `TThread` is created in a `KMR_WEB` build (asserted by a counter in the stub).

**P1.8 Networking and image code for headless builds**
- Does: under `KMR_WEB`, `KM_NetClient` and `KM_HTTPClient` select placeholder classes that never connect; the UDP scanner and in-process server are not constructed; PNG reading in `src/utils/io/KM_IoPNG.pas` uses Free Pascal's bundled image package instead of BGRABitmap.
- Done when: no unit from `src/ext/LNet`, Overbyte or BGRABitmap is compiled.

**P1.9 PascalScript under Free Pascal, native**
- Does: initialises the submodule (it is not checked out in this worktree); builds it natively with the existing x64 call path.
- Done when: a scripted map loads and its script runs in `headless-native`.

**P1.10 `Utils/HeadlessSim`**
- Does: console program following the recipe of `Utils/Runner/Unit_Runner.pas:152-190` (render and sound off, nil render control, settings objects, then `TKMGameApp`). Options: `--map`, `--save`, `--replay`, `--ticks`, `--log-every`, `--out`. Every N ticks it writes the tick number, the random-number check value and `GetCurrectTickSaveCRC` (`src/game/KM_Game.pas:1983`).
- Touches: `Utils/HeadlessSim/`.
- Done when: it starts a single-player map and writes a check log.
- Needs: P1.1 to P1.9.

**P1.11 Fixtures, first set**
- Does: assembles fixtures that need no copyrighted data if possible: AI skirmishes on maps from the public maps repository, with and without scripts. Records whether the simulation starts without sprite packs (the loader returns early when rendering is off: `src/res/KM_ResSprites.pas:789-790`).
- Touches: `tests/fixtures/` (lists and settings, not game files).
- Done when: five fixtures run for 36,000 ticks each, twice, with identical logs.

**P1.12 Files from the official build**
- Does: loads saves, replays and maps written by the official Windows build of the base revision. Fixes layout differences with packing directives in `KaM_Remake.inc` and a converter for 10-byte `Extended` values if any are found in files.
- Done when: an official save loads and continues; an official replay plays to its end.
- Needs: P0.6, replays from the owner.

**P1.13 T2 report**
- Done when: `Docs/WebPort/trials/T2.md` records the compile-error categories found, the layout findings, and the verdict.

---

## P2. Simulation and scripting on WebAssembly → T1, T3, T4 → G1

**P2.1 Smoke library and runners (T1)** — done 2026-11-26 (Node, Edge and Firefox by hand, Chromium, Firefox and WebKit headless)
- Does: the test library of `PLAN.md` T1 items a to h, a Node runner, and a bare page that runs the same tests in a browser.
- Touches: `tests/smoke/`.
- Done when: `Docs/WebPort/trials/T1.md` records the result per item per engine, the chosen exception mode, the mode switches, and the list of WASI calls the runtime imports. G0 is decided there.
- Needs: P0.2. Can run before or alongside P1.

**P2.2 WASI layer, first version** — first cut done 2026-11-26
- Does: the WASI calls from P2.1's list over the virtual file system of §6.1 and §6.2 (union, case-insensitive names, backslashes), loaded from a plain directory under Node. No persistence yet.
- State: all 28 calls are implemented over one in-memory tree with case-insensitive names and backslashes, and pass T1 item f. Still to add for P2.3: the read-only base with a writable layer on top, and loading a directory from disk.
- Touches: `web/wasi/`.
- Done when: T1 item f passes on it, and the same code runs in Node and in a browser page.

**P2.3 `headless-wasm`**
- Does: builds `HeadlessSim` for wasm32-wasip1 with explicit stack and memory settings; runs the P1.11 fixtures in Node.
- Done when: all fixtures complete without a trap.
- Needs: P1.10, P2.2.

**P2.4 `headless-ref` and log comparison**
- Does: builds `HeadlessSim` for a target with 64-bit `Extended` and runs it (Wine or emulator). Adds a tool that compares two check logs and reports the first differing tick.
- Touches: `tools/compare-logs`.
- Done when: `headless-ref` and `headless-wasm` logs are compared for every fixture, and `headless-ref` against `headless-native` as the early read on T5.

**P2.5 Divergence tooling**
- Does: wires the existing random-number call logging (`DBG_RNG_SPY`, `src/game/misc/KM_RandomChecks.pas`) into `HeadlessSim` so that, for a differing tick, the first differing call site can be named.
- Done when: a deliberately injected difference is located to its call site.

**P2.6 Measurements (T3)**
- Does: tick time (mean and 95th percentile), peak memory, module size raw and compressed, mission load time, autosave duration, deepest recursion, effect of optimisation switches and `wasm-opt`.
- Done when: `Docs/WebPort/trials/T3.md` holds the numbers against the pass criteria.

**P2.7 PascalScript on the RTTI call path (T4)**
- Does: builds PascalScript with `USEINVOKECALL` for WebAssembly (the fork enables it only for ARM under Free Pascal: `Source/PascalScriptFPC.inc`), on the patched `Rtti.Invoke` of the toolchain. Natively it keeps its x64 call path: `Rtti.Invoke` needs libffi there and fails some cases (T1). Adds an explicit zero check to the interpreter's integer division, which today relies on catching an exception that WebAssembly never raises (`Source/uPSRuntime.pas:4679, 5370, 6388`). Adds a corpus runner (every scripted map in the public maps repository: 669 script files) and a generated test that calls each of the 493 API methods once.
- Done when: `Docs/WebPort/trials/T4.md` shows identical compile results and check logs, native against WebAssembly.

**P2.8 Call trampolines (only if P2.7 fails)**
- Does: the generator of D13: reads the declarations in `src/scripting/KM_Scripting.pas`, groups by parameter shape, emits a `wasm.inc` beside the fork's `x86.inc` and `x64.inc`.
- Done when: P2.7's criteria pass on it.

**P2.9 G1**
- Done when: `Docs/WebPort/trials/G1.md` states the decision with the T2, T3 and T4 reports linked.

---

## P3. Platform layer on the native SDL host

**P3.1 Host interface, Pascal side**
- Does: `KM_HostAPI` with the declarations of §3, bound to imports on WebAssembly and to `KM_HostSDL` natively. Export wrappers per §3.1 rule 7.
- Touches: `src/web/KM_HostAPI.pas`, `src/web/KaM_RemakeWeb.lpr`.

**P3.2 SDL2 host**
- Does: window, OpenGL context (compatibility profile for now), event loop calling the exports, file access through the real file system.
- Touches: `src/web/KM_HostSDL.pas`, vendored SDL2 headers.
- Done when: an empty frame loop runs and receives input events.

**P3.3 `KM_Main` web variant, complete**
- Does: replaces the P1.6 stubs with the frame loop of §4, resize, focus, tick-interval control, screen bounds, and the `FormMain` stand-in.
- Done when: the main menu draws and animates in `sdl-legacy`.
- Needs: P3.1, P3.2.

**P3.4 Input path**
- Does: `kmr_key_*`, `kmr_char`, `kmr_mouse_*`, `kmr_paste` into `TKMGameApp`; key-state tracking for `GetKeyState`; SDL scancodes to virtual-key codes.
- Done when: every menu is navigable; text boxes accept typing and paste; scrolling, selection and build placement work in a mission.

**P3.5 Stand-in units, complete**
- Does: real behaviour for `TTimer` (frame loop), `Clipboard`, `Screen` and `Application` values, `Dialogs` (notices), cursor definition and selection through `sys_cursor_*`.
- Done when: no stand-in still has a body marked as placeholder.

**P3.6 Render control and system unit**
- Does: web variants of `KM_RenderControl` (context made by the host, swap by the host) and `KM_System` (cursors built from sprite data without the desktop bitmap types).
- Done when: custom cursors show and change.

**P3.7 Scene harness**
- Does: command-line options that load a fixture, advance to a chosen tick or open a chosen screen, and capture the frame with `TKMRender.SaveBufferToFile` (`src/render/KM_Render.pas:330`). Defines the twelve scenes of T6.
- Touches: `tests/scenes/`.
- Done when: all twelve scenes capture reproducibly (two runs, identical files) under software OpenGL.

**P3.8 Exit check**
- Done when: in `sdl-legacy`, a campaign mission is played from menu to victory screen, with nothing from `src/forms` or the desktop framework linked.

---

## P4. GL compatibility layer → T6

**P4.1 Back-end interface and native back end**
- Does: the small set of ES 3.0 calls the layer needs (§3.3 `gl` list), implemented natively over an OpenGL 3.3 core context.
- Touches: `src/web/gl/`.

**P4.2 Shadow state and matrices**
- Does: §5.4: matrix stacks, current colour and coordinate, shadow of enables and functions, attribute stack.

**P4.3 Batcher and shader**
- Does: §5.2 and §5.3: vertex format, clip-space transform at submit, eight texture slots, lazy state comparison, end-of-batch rules.
- Done when: the main menu matches its reference scene.
- Needs: P4.1, P4.2.

**P4.4 Triangle primitives**
- Does: quads, quad strips, fans, polygons, triangles.

**P4.5 Lines and points**
- Does: width expansion in screen space, loops and strips, stipple dashes, point squares.
- Done when: the map-editor overlay and statistics-chart scenes match.

**P4.6 Textures**
- Does: §5.5: the three formats, alpha-only flag, wrap and filter mapping, texture names.

**P4.7 Vertex-array path**
- Does: `glVertexPointer`, `glTexCoordPointer` (including the one-component case used by the lighting pass), `glDrawElements`, client-state switches, on the second shader program.
- Done when: terrain scenes match, including fog of war, lighting and shadows.

**P4.8 Stencil, alpha test, clipping**
- Does: stencil and colour-mask pass-through, alpha threshold in the shader, clip planes as scissor.
- Done when: the house-under-construction scene (`src/render/KM_RenderPool.pas:1268-1341`) and scrolling lists inside clipped panels match.

**P4.9 Read-back, stubs, limits**
- Does: framebuffer objects and `glReadPixels` with channel swap; stubbed timer queries and bitmap-font text; `glGetString` and `glGetIntegerv` answers.
- Done when: screenshots and map-image export produce correct files.

**P4.10 Counters and image comparison**
- Does: §5.7 counters; a comparison tool and CI job that render the twelve scenes with `sdl-legacy` and `sdl-layer` under software OpenGL and report differences.
- Touches: `tools/compare-images`, CI.

**P4.11 T6 report**
- Done when: `Docs/WebPort/trials/T6.md` holds per-scene differences and the counter values for the heaviest scene.

---

## P5. Browser host → T7 → G2

**P5.1 Shell and worker bootstrap**
- Does: the page, the worker, streaming instantiation of the module, canvas hand-over as an OffscreenCanvas, a loading screen fed by `sys_loading`.
- Touches: `web/shell/`, `web/worker/`.

**P5.2 WebGL2 back end**
- Does: the `gl` imports over a WebGL2 context created with a stencil buffer; handle tables for objects.
- Done when: the main menu draws in the browser and matches the `sdl-layer` scene.
- Needs: P4.

**P5.3 Frame driver**
- Does: animation frames when visible, a 20 ms timer when hidden, switching on visibility changes; stops on the crash flag.

**P5.4 Input capture**
- Does: §10 in full: capture on the main thread, ordered forwarding, key table, wheel normalisation, pointer capture, release-all on focus loss.

**P5.5 WASI layer, second version**
- Does: §6.3: overlay persistence in IndexedDB, load before start, write-back policy, log trimming, persistent-storage request.
- Done when: a save made in one session loads in the next.

**P5.6 Pack tool and URL source**
- Does: the tool that turns an installation into packs and a manifest (§7.1, §7.2), including `.mi` generation by running the game's scanner in `HeadlessSim`; the fetch-and-cache path.
- Touches: `web/tools/`, `web/assets/`.

**P5.7 Local-import source**
- Does: §7.3: folder selection, hashing, the missing-or-different report, storage under the same hashes.
- Done when: a browser profile with no network access to the asset host starts the game from an imported folder.

**P5.8 `sys` imports**
- Does: cursor, title, notices, questions, fullscreen, download offers, file import requests, time zone, log, crash.

**P5.9 Browser test harness** — groundwork exists: `tools/browsers.sh` runs a page headless in Chromium, Firefox and WebKit through Playwright in Docker and collects its report (built for T1)
- Does: Playwright runs that boot the game, drive the scene harness, capture frames and compare them with the `sdl-layer` images.

**P5.10 T7 and G2**
- Does: sub-checks a to g of T7.
- Done when: `Docs/WebPort/trials/T7.md` and `G2.md` are filed.

---

## P6. Single-player completeness

**P6.1 Sound effects** — the `OpenAL` stand-in and the page's audio engine (§8.1). Done when: effects play with correct direction and distance falloff, and 32 simultaneous sources do not drop out.

**P6.2 OGG and speech** — encoded buffers decoded by the host; duration read from the container; speech fetched on demand. Done when: a scripted map's custom sounds and unit speech play in all three browsers, or the Safari fallback of D12 is scheduled.

**P6.3 Music** — the `Bass` stand-in and audio elements (§8.2). Done when: menu and in-game tracks play, fade under briefings, and advance at track end.

**P6.4 Autosave hitch** (only if T3 or T7f flagged it) — raw save bytes handed to the host for compression. Done when: no frame exceeds 50 ms during an autosave on the heaviest fixture.

**P6.5 Atlas cache** — §7.4. Done when: the second start skips bin-packing and the scenes still match.

**P6.6 Export and import** — saves, replays and maps out through `sys_offer_download`; in through `sys_request_import`. Done when: a save exported from one browser profile loads in another, and a save from the native game loads (subject to P1.12).

**P6.7 Settings, locale, time** — settings persist; all locales and font levels load; displayed times use the time zone offset.

**P6.8 Dialogs** — the two question dialogs reworked (`src/KM_Main.pas:396` becomes the browser's leave-page prompt; `src/game/KM_Game.pas:1149` becomes an in-game popup); the other 25 sites become notices.

**P6.9 Map editor** — every editor function that used a desktop file dialog or opened a folder works through in-game lists or the import and export calls. Done when: a map is created, saved, reloaded, exported and played.

**P6.10 Crash report** — §11. Done when: a forced exception produces a downloadable report naming the Pascal function.

**P6.11 Menu pruning** — hides what version 1 does not have: videos, display resolution, LAN, local server, open-folder buttons.

**P6.12 Acceptance** — a campaign mission, a skirmish, a replay and a map-editor session completed in Chrome and Firefox; a three-hour session shows no upward trend in memory.

---

## P7. Multiplayer → T8, T5 → G3

**P7.1 WebSocket transport** — `TKMNetClientWS` and the `net` imports (§9.1). Done when: the client connects to a local dedicated server through a local relay and enters the lobby.

**P7.2 HTTP client** — `TKMHTTPClientWeb` over `http_get`; master address pointed at the relay. Done when: the server list and announcements show.

**P7.3 Relay** — the Go service of §9.2 and §9.3 with allow-list, limits, health endpoint and a container image. Touches: `services/relay/`.

**P7.4 Poller without LAN scan** — null scanner under `KMR_WEB` (`src/net/KM_Networking.pas:273`); room queries and pings through the relay.

**P7.5 Lobby file transfer and reconnection** — map and save transfer land in `MapsDL` and `SavesMP` in the overlay; a dropped WebSocket reconnects into the running game.

**P7.6 Hidden tabs in multiplayer** — the hidden-mode driver under real lockstep load. Done when: a player hidden for five minutes does not stall the others.

**P7.7 Parity with the official build (T5)** — runs the owner's replays through `headless-ref` and `headless-wasm`; triages divergences; then either enables cross-play or applies the revision segregation of D15. Done when: `Docs/WebPort/trials/T5.md` states outcome A, B or C and what was done.

**P7.8 T8 and G3** — the checks of T8. Done when: `T8.md` and `G3.md` are filed.

---

## P8. Hardening and release

**P8.1 Browser matrix** — the automated suite on Chrome, Edge, Firefox and Safari at the floor versions and current versions. Safari's engine is covered by WebKit on Linux (`tools/browsers.sh`); the owner has no Mac, so a run in Apple's Safari needs a remote-browser service.

**P8.2 Size and load** — compressed delivery, pack tuning from real measurements, `wasm-opt` in the release build.

**P8.3 Controls on the web** — the default keymap from T7b; fullscreen with keyboard lock where the browser offers it; an install manifest so the game can run in its own window.

**P8.4 Licence compliance** — a menu link to the exact source revision (AGPL-3.0); licences of vendored code listed.

**P8.5 Upstream merge routine** — written procedure: merge, run the lint, convert new inline variables, rebuild all flavours, rerun fixtures and scenes. Done when: one real merge has been carried through it.

**P8.6 Release pipeline** — builds from a base-revision tag, publishes the site, the module, the manifest and the relay image.

**P8.7 Player documentation** — importing the game data, backing up saves, known limits per browser.
