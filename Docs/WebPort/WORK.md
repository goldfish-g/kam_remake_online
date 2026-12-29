# KaM Remake in the browser: work packages

Companion to `PLAN.md` (decisions, trials, gates) and `DESIGN.md` (specifications). This file breaks each phase into packages that can be picked up one at a time.

Each package says what it **does**, what it **touches**, when it is **done**, and what it **needs** first. "D" and "T" numbers refer to `PLAN.md`; "§" numbers refer to `DESIGN.md`. Nothing here is ordered by calendar: order comes from the "needs" lines and from the gates.

**Gates.** No package in P3 or later starts before G1 is passed. No package in P6 or P7 starts before G2. The owner has made exceptions: the sound (2026-12-22), P6.6 (2026-12-25), and P6.13, which G2 itself waits for (2026-12-25). The first part of P8.2, smaller downloads, was taken out of its turn (2026-12-25). **G2 was passed on 2026-12-26** (`trials/G2.md`). The owner gave the word for P7 on the same day; P6.14 to P6.17 come before it.

Contents: P0 Setup · P1 Free Pascal compatibility and headless simulation · P2 WebAssembly simulation and scripting · P3 Platform layer on the native host · P4 GL compatibility layer · P5 Browser host · P6 Single-player completeness · P7 Multiplayer · P8 Hardening and release

---

## P0. Setup

**P0.1 Remotes and base revision**
- Does: adds the `upstream` remote; finds the upstream commit of the release chosen as base by its `KM_Revision.inc` value; tags it `base-r<number>`.
- Done when: the tag exists and `Docs/WebPort/trials/README.md` records the base revision.
- Needs: the owner's choice of base release (`PLAN.md` §9).
- State (2026-12-08): the branch sits on upstream `b20588b68`, master at r16437. The release r16397 is upstream `6ba0a2e97`, 40 commits earlier, and those commits change the simulation. Built from the branch, the port leaves the official game within 11 ticks; built from `6ba0a2e97` with the port's changes, it stays in step (`trials/T5.md`). Cross-play and official replays need the port to build the release's revision. The owner decided on 2026-12-08 that development follows the latest upstream commit. That was already the branch's base: upstream `master` had nothing newer than `b20588b68`, so the rebase changed nothing. As decision D16 has it, a web release for play with official clients, and every T5 comparison, is built from the upstream commit of the public release: `6ba0a2e97` for r16397. Still to do: the `base-r<number>` tag.
- State (2026-12-19): rebased onto upstream `d3a5a521f`, master at r16441. Its four new commits change only Delphi project files, upstream's `.ai/rules`, tool submodule pointers and the revision number; no game code. No release after r16397 yet.
- State (2026-12-28): upstream `5a192b520`, master at r16487, is merged and live (P8.5). The game's own number stays 16441, so that saves of before can be opened: nothing in what is saved has changed.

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

**P0.5 CI skeleton** — done 2026-12-28, much later than planned
- Does: `.github/workflows/checks.yml` runs `tools/ci.sh` on GitHub at every push: the lint, the page's tests, the relay with its tests, the game for the browser, `HeadlessSim` natively and as WebAssembly, the game server, the checks of the Free Pascal fixes (T2) and the language and runtime tests (T1), these two natively and as WebAssembly. Every step runs the same on any machine with Docker. What T1 knows not to be as on the desktop is kept in `tests/smoke/known.tsv`; anything else is a failure.
- It has none of the game's files, so it plays no game: that remains for `tools/merge-checks.sh` and the browser checks here.
- The compiler's image is built there once, in four minutes, and kept. It is built anew after a change in `docker/toolchain`, on another branch for the first time, and when nothing was pushed for a week, as GitHub then forgets it.
- Done when: green on the fork. Green since 2026-12-28: under four minutes a run, some eight with a new compiler. The first runs failed for reasons of the checks themselves, and one of T1's native tests is left out, as its result is chance (`tools/ci.sh`).
- Needs: P0.2, P0.4.

**P0.6 Game data on the build host** — done 2026-12-02
- Does: places the base release's installation where builds and tests can read it; never committed. Produces a size report per folder.
- Done when: the report is in `Docs/WebPort/trials/T0.md`. It decides the pack grouping of §7.2 and whether maps stay eager (§6.4).
- Needs: the installation from the owner.
- State: the original game (GOG, TPR 1.60, 2026-12-01) and the KaM Remake release r16397 (public download, 2026-12-02) are unpacked under `/home/orca/repos/kmr-game-data/`, with size reports in `trials/T0.md`. The release is self-contained. The report changed §6.4 (map media lazy, mission files eager) and filled in §7.2 (about 60 MB gzip before the first mission). `exedir-kmr` is the release with the repository's `data/` over it, the game folder for the fixtures (`trials/T2.md`).

**P0.7 Trial log** — started 2026-11-26
- Does: creates `Docs/WebPort/trials/` with a README naming the reference machine and confirming or changing the proposed pass criteria.
- Done when: the README exists and T0's report is filed.

---

## P1. Free Pascal compatibility and the headless simulation → T2

**P1.1 Convert inline variables** — done 2026-11-26
- Does: rewrites all 145 sites (35 files) as ordinary declarations with explicit types. Most need the type worked out from the initialiser.
- Touches: the 35 files listed by P0.4. Each change is a few lines inside one routine, so upstream merges conflict only where upstream edits the same routine; one commit for all of them is enough.
- State: the lint reports none. Types follow what Delphi infers, not what reads best (`trials/T2.md`). The one site in the PascalScript fork is patch 0001 in `src/web/patches/pascalscript/`.
- Done when: the lint passes.

**P1.2 Compiler mode and platform symbols** — done 2026-11-26
- Does: the `KaM_Remake.inc` addition of §1.2 (`UNIX` under `KMR_WEB`), and the Unicode manager set-up of §2 in every project file. No mode switch is needed (T1c).
- Done when: a unit using an anonymous procedure and a Unix-branch `uses` clause compiles for both targets.
- State: `KaM_Remake.inc` defines `UNIX` and `NO_OGG_SOUND` under `KMR_WEB`. The Unicode set-up is unit `src/web/KM_WebInit.pas`, first in every program after `cthreads`. WASI lacks the Unix runtime units, so WebAssembly builds add `src/web/shim/wasm/` to the unit path with stand-ins for them.

**P1.3 Delphi library facilities** — done 2026-11-26
- Does: resolves each facility below to its trunk equivalent, or supplies it in a new unit `KM_DelphiCompat`.

  | Facility | Sites | Expected source in trunk | Resolved |
  |---|---|---|---|
  | `TProc`, `TFunc<>`, `TProc<>` | 33 | Absent from the runtime (T1). Declared in `KM_DelphiCompat`, which T1 showed works. | Compat: declared in `src/common/KM_CommonTypes.pas`, which already held the Free Pascal `TProc`; no new unit was needed |
  | `TEncoding` | 19 | Runtime library; works on WebAssembly (T1) | Trunk |
  | `TDirectory`, `TFile`, `TPath` | 27 | `System.IOUtils` from `packages/vcl-compat`; works on WebAssembly (T1) | Trunk (`System.IOUtils` is linked) |
  | `TMonitor` | 13 | Declared by the runtime but traps when used (T1). Replaced by a do-nothing lock in `KM_DelphiCompat`. | Not needed: only `KM_WorkerThread` uses it, and the web build replaces that unit with a synchronous one (P1.7) |
  | `UITypes` | 9 | `System.UITypes`; works (T1) | Not needed: only Delphi branches name it |
  | `TRegEx` | 5 | Compiles, but on WebAssembly it calls twelve host functions that only Free Pascal's own JavaScript host supplies (T1). Rewrite the five sites on the pure-Pascal `RegExpr` unit unless they prove awkward; then supply the bridge. | Site rewritten upstream already: `KM_ScriptingEvents` has a Free Pascal branch on `RegExpr`, and no unit needing the host bridge is linked |
  | `System.Hash` | 4 | `packages/vcl-compat`; works (T1, MD5 checked) | Trunk |
  | `TFormatSettings.Create(name)` | 4 | Runtime library; works (T1). The guard upstream added for older compilers at `src/utils/io/KM_IoXML.pas` can go. | Kept the existing Free Pascal branches (`DefaultFormatSettings`). `KM_IoXML` now has one too: `'dd/mm/yyyy'` is not a locale name, so Delphi falls back to the user's settings, which is what `DefaultFormatSettings` is |
  | `TStopwatch` | 2 | `System.Diagnostics`; works (T1) | Not needed: the navigation mesh generator names it only in a comment, and `KM_ConsoleTimer` is not compiled |
  | `NetEncoding` | 1 | `System.NetEncoding`; works (T1) | Trunk |
- Done when: every row is marked "trunk", "compat unit" or "site rewritten", and the units that use them compile natively.
- Needs: P0.2.

**P1.4 Audit of Delphi-only blocks** — done 2026-11-26
- Does: lists every `{$IFDEF WDC}` block with no Free Pascal branch in code the web build reaches (static counts: `utils` 96, `res` 21, `common` 18, `game` 17, `net` 16, `render` 12). Classifies each as desktop-only (leave), needs an equivalent (write it), or dead.
- Done when: the list is in `Docs/WebPort/trials/T2.md` with every entry classified and the "needs an equivalent" entries done or ticketed to a later package.
- State: 199 entries classified in `trials/T2-audit.md`, summarised in `trials/T2.md`. The six that changed saved data are fixed and checked by `tests/fpc/t_fpc_fixes.lpr`; the rest are ticketed to P2.2, P4 and P6.

**P1.5 Stand-in units, first cut** — done 2026-11-26
- Does: creates the units of §2 with types, constants and do-nothing bodies; `dglOpenGL`, `OpenAL`, `Bass` as declarations only. The compiler's "identifier not found" errors define the exact member lists.
- Touches: `src/web/shim/`.
- Done when: no unresolved identifier from a framework or third-party unit remains in the `headless-native` build.
- Needs: P1.2.
- State: 23 units in `src/web/shim/`; `dglOpenGL` is generated by `tools/gen-gl-shim.sh`. WebAssembly builds add five more for Unix runtime units WASI lacks (`src/web/shim/wasm/`).

**P1.6 First-party platform units** — done 2026-11-26
- Does: whole-unit replacement (§1.4) with stub bodies for `KM_Main` (the members of `TKMMain` that 16 game files call, and a `FormMain` stand-in with the nine members game code touches), `KM_RenderControl`, `KM_System`, `KromOGLUtils`. Handles the Unix branches that need more than a stand-in: cursor building in `src/KM_System.pas:166`, the `Mouse` unit in `src/gui/KM_Viewport.pas:7-14, 408-411`, `cthreads` in `src/net/KM_NetServer.pas:19`, X11 units in `src/utils/KromOGLUtils.pas`.
- Touches: those four units (three added lines each), `src/web/*.web.inc`.
- Done when: the four units compile under `KMR_WEB` and unchanged without it.
- State: seven units, not four. Besides the four planned, `KM_IoPNG` (BGRABitmap), `KM_DevPerfLog` and `KM_WorkerThread` (P1.7) are replaced the same way; `tools/webwrap.sh` inserts the lines. `KM_FormLogistics`, a form, is replaced by a same-named unit in `src/web/`.

**P1.7 Threads made inline** — done 2026-12-03
- Does: under `KMR_WEB`, `TKMWorkerThread.QueueWork` runs the work immediately; the map, save and campaign scanners run to completion when started; old-log cleanup runs once at start; sound initialisation runs on the caller; `WaitFor` calls become no-ops.
- Touches: `src/common/KM_WorkerThread.pas`, `src/mission/KM_Maps.pas`, `src/mission/KM_Campaigns.pas`, `src/res/KM_Saves.pas`, `src/KM_Log.pas`, `src/media/KM_Sound.pas`.
- Done when: no `TThread` is created in a `KMR_WEB` build (asserted by a counter in the stub).
- State: `TKMWorkerThread` runs each job at once, then its completion. `HeadlessSim` reports the process's thread count at the end of a native run; the scanners still need checking on a run with game data. On WebAssembly a thread start fails outright, so a fixture run there checks the rest. 2026-12-01: fixture runs complete on WebAssembly; native runs end with 2 threads. 2026-12-02: the second thread is the campaigns scanner (`TKMCampaignsScanner`, `src/mission/KM_Campaigns.pas:154`), started when the main menu is created and left waiting in `TThread.Synchronize` because `HeadlessSim` never calls `CheckSynchronize`. Still to replace: that scanner, the maps and saves scanners (`KM_Maps.pas:217`, `KM_Saves.pas:63`), the old-logs deleter (`KM_Log.pas:112`) and the asynchronous resource loader (`KM_ResSprites.pas:209`). On WebAssembly none of them runs at all, so a web build would show empty campaign, map and save lists. 2026-12-03: the scanners, the old-logs deleter and the sound initialisation derive from `TKMInlineThread` (`src/web/KM_WebThreads.pas`) under `KMR_WEB`: a stand-in with the members of `TThread` that the game uses, which queues a started object until the main loop calls `TKMInlineThread.RunPending`, where the desktop runs `CheckSynchronize` (the game relies on that delay; `trials/T2.md`). No thread is started: native runs end with 1 thread, and both builds find the same 11 campaigns and the same maps (`HeadlessSim --scan`). The asynchronous resource loader is not compiled (`NO_ASYNC_LOAD`). On the way: toolchain patch 0005, as `TThread.Synchronize` corrupted the heap without a thread manager. The web frame driver must call `RunPending` once per frame (P5.3).

**P1.8 Networking and image code for headless builds** — done 2026-11-26
- Does: under `KMR_WEB`, `KM_NetClient` and `KM_HTTPClient` select placeholder classes that never connect; the UDP scanner and in-process server are not constructed; PNG reading in `src/utils/io/KM_IoPNG.pas` uses Free Pascal's bundled image package instead of BGRABitmap.
- Done when: no unit from `src/ext/LNet`, Overbyte or BGRABitmap is compiled.
- State: the LNet transport units are shadowed by same-named units in `src/web/net/`; PNG reading uses `FPReadPNG` and keeps alpha.

**P1.9 PascalScript under Free Pascal, native** — done 2026-12-02
- Does: initialises the submodule (it is not checked out in this worktree); builds it natively with the existing x64 call path.
- Done when: a scripted map loads and its script runs in `headless-native`.
- State: compiles natively and for WebAssembly with four patches (`src/web/patches/pascalscript/`). Found on the way: calls from the game into scripts (events, console commands) went through assembly that Free Pascal builds compile empty, so events would never have fired. Patch 0003 adds `PSCallScriptMethod`, which the game uses under Free Pascal (`trials/T2.md`). 2026-12-02: two scripted Remake maps run their scripts natively and on WebAssembly, after three more fixes: an uninitialised string result that rejected every script with a global variable, Free Pascal's inexact `MaxSingle` behind the event dispatch, and PascalScript patch 0004 for dynamic-array results and open-array arguments on the WebAssembly call path. 2026-12-03: patch 0004 rewritten as a Free Pascal version of the RTTI call path that calls the function call manager directly: record, static-array and large-set results work too, and the heaviest scripted fixture runs 2.2 times faster on WebAssembly (`trials/T2.md`). The game's string comparisons need a collation table, now linked by `KM_WebInit`; script includes failed without it.

**P1.10 `Utils/HeadlessSim`** — done 2026-12-01
- Does: console program following the recipe of `Utils/Runner/Unit_Runner.pas:152-190` (render and sound off, nil render control, settings objects, then `TKMGameApp`). Options: `--map`, `--save`, `--replay`, `--ticks`, `--log-every`, `--out`. Every N ticks it writes the tick number, the random-number check value and `GetCurrectTickSaveCRC` (`src/game/KM_Game.pas:1983`).
- Touches: `Utils/HeadlessSim/`.
- Done when: it starts a single-player map and writes a check log.
- Needs: P1.1 to P1.9.
- State: both targets start the first mission of each original campaign and write check logs. Added: `--seed` (the game seeds single-player games from the system `Random`, which only the desktop `KM_Main` seeds), one tick per update (`DBG_SIMPLE_TICK_RATE`), and `--dump`/`--dump-tick`, which write the checked save stream as bytes and as text for field-by-field comparison (`trials/T2.md`).

**P1.11 Fixtures, first set** — done 2026-12-02
- Does: assembles fixtures that need no copyrighted data if possible: AI skirmishes on maps from the public maps repository, with and without scripts. Records whether the simulation starts without sprite packs (the loader returns early when rendering is off: `src/res/KM_ResSprites.pas:789-790`).
- Touches: `tests/fixtures/` (lists and settings, not game files).
- Done when: five fixtures run for 36,000 ticks each, twice, with identical logs.
- State: five fixtures in `tests/fixtures/first-set.tsv`: the first mission of each original campaign, two multiplayer maps as Advanced AI skirmishes (one scripted) and a scripted single-player map. `tools/fixtures.sh` runs them natively twice and on WebAssembly and compares. All five repeat exactly natively; WebAssembly matches native on all but `tsk01` (`trials/T2.md`). The simulation starts without sprite packs. 2026-12-03: a sixth, `age-old-rivalry` (a scripted single-player map in eight files). All six repeat exactly natively and match on WebAssembly, save CRC included. Maps with terrain layers need the tile sprites (`HeadlessSim` loads them, as `Utils/Runner` does), and a map with difficulty levels starts on the level the menu would pick.

**P1.12 Files from the official build** — done (single-player 2026-12-08, multiplayer 2026-12-19)
- Does: loads saves, replays and maps written by the official Windows build of the base revision. Fixes layout differences with packing directives in `KaM_Remake.inc` and a converter for 10-byte `Extended` values if any are found in files.
- Done when: an official save loads and continues; an official replay plays to its end.
- Needs: P0.6. (Replays from the owner are no longer needed: `tools/official.sh` runs the official release under Wine and records them.)
- State: until 2026-12-08 this waited for saves and replays from the owner. The official r16397 build is a 32-bit Windows program (`trials/T0.md`), so its pointer-dependent layout is the WebAssembly one. Since 2026-12-03 64-bit builds write and read that layout too, and each build loads the other's saves (`trials/T2.md`). No `Extended` value is written into saves. 2026-12-08: official saves and replays, recorded by the release itself under Wine. They load and play on both targets and stay in step with the official game, field by field after 14,700 ticks, once the port is built from the release's revision (`trials/T5.md`). One layout difference was found and fixed: Delphi aligns a set on a byte boundary, so official terrain rows hold `Passability` and `WalkConnect` a byte earlier than Free Pascal's record. Loading reported nothing, since the record size is the same. `KM_Terrain` now converts rows to and from the official layout on every Free Pascal target. Packing directives were not needed. Multiplayer saves and replays are still to try.

**P1.13 T2 report** — done 2026-12-19: `trials/T2.md`, T2 passed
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
- State: all 28 calls are implemented over one in-memory tree with case-insensitive names and backslashes, and pass T1 item f. `web/wasi/node-run.ts` runs a WASI program in Node, loading host folders in and copying results out. Still to add: the read-only base with a writable layer on top.
- Touches: `web/wasi/`.
- Done when: T1 item f passes on it, and the same code runs in Node and in a browser page.

**P2.3 `headless-wasm`** — built; fixtures wait for game data
- Does: builds `HeadlessSim` for wasm32-wasip1 with explicit stack and memory settings; runs the P1.11 fixtures in Node.
- Done when: all fixtures complete without a trap.
- Needs: P1.10, P2.2.
- State: `tools/build.sh headless-wasm` (16 MiB stack, 2 GiB memory ceiling) gives an 18.2 MB module that runs in Node through `web/wasi/node-run.ts` as far as the native build does.

**P2.4 `headless-ref` and log comparison**
- Does: builds `HeadlessSim` for a target with 64-bit `Extended` and runs it (Wine or emulator). Adds a tool that compares two check logs and reports the first differing tick.
- Touches: `tools/compare-logs`.
- Done when: `headless-ref` and `headless-wasm` logs are compared for every fixture, and `headless-ref` against `headless-native` as the early read on T5.
- State (2026-12-08): the official executable itself is now the reference. It runs under Wine (`tools/official.sh`), its autosaves give states and replays, and a copy patched to autosave every tick locates a divergence to the tick (`trials/T5.md`). A Free Pascal reference build may no longer be needed.

**P2.5 Divergence tooling**
- Does: wires the existing random-number call logging (`DBG_RNG_SPY`, `src/game/misc/KM_RandomChecks.pas`) into `HeadlessSim` so that, for a differing tick, the first differing call site can be named.
- Done when: a deliberately injected difference is located to its call site.

**P2.6 Measurements (T3)** — done 2026-12-19: T3 passed (parity with the official PC build, the owner's criterion)
- Does: tick time (mean and 95th percentile), peak memory, module size raw and compressed, mission load time, autosave duration, deepest recursion, effect of optimisation switches and `wasm-opt`.
- Done when: `Docs/WebPort/trials/T3.md` holds the numbers against the pass criteria.
- State: `trials/T3.md`. `HeadlessSim --timing`, `TIMING=1 tools/fixtures.sh` and the phone page (`tools/bench-web.sh`). Native `-O3` computes a different game from `-O1` (80-bit intermediates), so native stays at `-O1`; WebAssembly gives the same game at `-O3` with `wasm-opt`, 3% faster and half the size. Deepest recursion not measured.

**P2.7 PascalScript on the RTTI call path (T4)** — done 2026-12-20: T4 passed (`trials/T4.md`); `tools/corpus.sh` (410 of 411 missions the same on both targets) and `tools/scriptapi.sh` (all 493 functions); PascalScript patches 0005 (native call path) and 0006 (division by zero)
- Does: builds PascalScript with `USEINVOKECALL` for WebAssembly (the fork enables it only for ARM under Free Pascal: `Source/PascalScriptFPC.inc`), on the patched `Rtti.Invoke` of the toolchain. Natively it keeps its x64 call path: `Rtti.Invoke` needs libffi there and fails some cases (T1). Adds an explicit zero check to the interpreter's integer division, which today relies on catching an exception that WebAssembly never raises (`Source/uPSRuntime.pas:4679, 5370, 6388`). (Done 2026-12-20: PascalScript patch 0006, `trials/T4.md`.) Adds a corpus runner (every scripted map in the public maps repository: 669 script files) and a generated test that calls each of the 493 API methods once.
- Done when: `Docs/WebPort/trials/T4.md` shows identical compile results and check logs, native against WebAssembly.

**P2.8 Call trampolines (only if P2.7 fails)**
- Does: the generator of D13: reads the declarations in `src/scripting/KM_Scripting.pas`, groups by parameter shape, emits a `wasm.inc` beside the fork's `x86.inc` and `x64.inc`.
- Done when: P2.7's criteria pass on it.

**P2.9 G1** — done 2026-12-20: go (`trials/G1.md`)
- Done when: `Docs/WebPort/trials/G1.md` states the decision with the T2, T3 and T4 reports linked.

---

## P3. Platform layer on the native SDL host

**P3.1 Host interface, Pascal side** — done 2026-12-20 (native side)
- Does: `KM_HostAPI` with the declarations of §3, bound to imports on WebAssembly and to `KM_HostSDL` natively. Export wrappers per §3.1 rule 7.
- Touches: `src/web/KM_HostAPI.pas`, `src/web/KaM_RemakeWeb.lpr`.
- State: `KM_HostAPI` binds the `sys` calls to `KM_HostSDL` under `KMR_HOST_SDL` and to imports otherwise; `KM_WebApp` holds the export bodies, each wrapped (rule 7). The library source with the thin WebAssembly wrappers (rule 8) is written with P5.1, where it is first built: a WebAssembly build that draws needs the GL layer (P4). Two calls joined §3.3: `sys_present` and `sys_vsync`.

**P3.2 SDL2 host** — done 2026-12-20
- Does: window, OpenGL context (compatibility profile for now), event loop calling the exports, file access through the real file system.
- Touches: `src/web/KM_HostSDL.pas`, vendored SDL2 headers.
- Done when: an empty frame loop runs and receives input events.
- State: `KM_HostSDL` over a hand-written binding of the 27 SDL2 calls it uses (`KM_SDL2`, every constant and offset printed from the SDL 2.26 headers), in the image `kmr-sdl:r2` (`docker/sdl/Dockerfile`: SDL2, Mesa, Xvfb, xdotool). `tools/build.sh sdl-legacy` builds `src/web/KaM_RemakeSDL.lpr` with the real `dglOpenGL`; `tools/sdl.sh` runs it under Xvfb with llvmpipe (OpenGL 4.5 compatibility) and drives it with xdotool; `KMR_SDL_TRACE=1` prints every event.

**P3.3 `KM_Main` web variant, complete** — done 2026-12-20
- Does: replaces the P1.6 stubs with the frame loop of §4, resize, focus, tick-interval control, screen bounds, and the `FormMain` stand-in.
- Done when: the main menu draws and animates in `sdl-legacy`.
- Needs: P3.1, P3.2.
- State: the main menu draws and animates; missions load and play. Found on the way: the frame loop ran `UpdateStateIdle` on every call, so held keys scrolled up to 16 times too fast (§4 now follows the desktop: once per render slot); without the asynchronous loader the alpha-shadow sprites of houses, units and trees never became textures (`KM_ResSprites.LoadRXASpritesAndGenTextures`, guarded by the loader's define).

**P3.4 Input path** — done 2026-12-20
- Does: `kmr_key_*`, `kmr_char`, `kmr_mouse_*`, `kmr_paste` into `TKMGameApp`; key-state tracking for `GetKeyState`; SDL scancodes to virtual-key codes.
- Done when: every menu is navigable; text boxes accept typing and paste; scrolling, selection and build placement work in a mission.
- State: every main-menu branch opens and closes (Escape); typing, beyond ASCII too, and paste work in text boxes; arrow-key and edge scrolling, selection, road and house placement work in the Town Tutorial. Found on the way: the pointer position the game reads outside its handlers was never set (the view sat at the top-left edge, scrolling); `KeyPress` took a one-byte `Char` under Free Pascal, so `ů` arrived as two characters (now `WideChar`, as `Char` is in the Windows build); `CharInSet` turned every character from 128 to 255 into `?` (`KromUtils`, `URLUtils`), so file-name boxes refused `é` and ASCII-only boxes let `ß` through.

**P3.5 Stand-in units, complete** — done 2026-12-20
- Does: real behaviour for `TTimer` (frame loop), `Clipboard`, `Screen` and `Application` values, `Dialogs` (notices), cursor definition and selection through `sys_cursor_*`.
- Done when: no stand-in still has a body marked as placeholder.
- State: dialogs go to `sys_notice` (the one question the web build can ask, replay mismatch, keeps the safest answer), `OpenURL` to `sys_open_url`, text the game copies to `sys_clipboard_write`; the clipboard holds `UnicodeString`, as in the Windows build. Held keys and buttons feed `GetKeyState`, and focus loss releases them.

**P3.6 Render control and system unit** — done 2026-12-20
- Does: web variants of `KM_RenderControl` (context made by the host, swap by the host) and `KM_System` (cursors built from sprite data without the desktop bitmap types).
- Done when: custom cursors show and change.
- State: the game's own cursors show through `sys_cursor_define` and SDL colour cursors, and change (scroll arrows at the edges); the host hears only of changes. `tools/sdl.sh cursor` reads the pointer image back through XFixes.

**P3.7 Scene harness** — done 2026-12-20
- Does: command-line options that load a fixture, advance to a chosen tick or open a chosen screen, and capture the frame with `TKMRender.SaveBufferToFile` (`src/render/KM_Render.pas:330`). Defines the twelve scenes of T6.
- Touches: `tests/scenes/`.
- Done when: all twelve scenes capture reproducibly (two runs, identical files) under software OpenGL.
- State: `KM_SceneHarness` runs a scene's steps in the SDL build (`--scene <steps> --shot <file.png>`): menu pages, campaign missions, maps, saves, replays, the map editor, ticks, view, zoom, layers, and clicks and keys through the same exports the host uses. It captures with `TKMRender.SaveBufferToFile`, which now has a branch for the web build (RGBA, the one layout WebGL2 reads back), and writes PNG (`SavePixelDataToFile`). The twelve scenes are in `tests/scenes/scenes.tsv`; `tools/scenes.sh` runs each twice under Xvfb and llvmpipe, and all twelve give identical files. What makes them repeatable: ticks played one at a time as `HeadlessSim` plays them, seed 4 for maps, no interpolation between ticks, the buffer swap held so the frame is read before it, and `TimeGet` frozen while the frame is brought up to date and drawn (the minimap's battle alert pulses by the clock, and made `mission-start` differ). The lobby shows unconnected until P7.1 brings connections. The replays start from the Canyon game's `.bas`: given the `.sav`, the game opens the replay at a late savepoint. Open: a replay the harness kept unpausing far past its end hung while drawing; that path (`Hold(False, grWin)` on a replay) is the harness's own, and the game's "Continue Watching" was not tried.

**P3.8 Exit check** — done 2026-12-20, with the storehouse cheat; the play-through by hand moved to T7 (owner, 2026-12-20), where it happens in the owner's own browser
- Done when: in `sdl-legacy`, a campaign mission is played from menu to victory screen, with nothing from `src/forms` or the desktop framework linked.
- State: `tests/scenes/exit-check.sh` goes from the main menu through Campaigns into The Shattered Kingdom, starts mission 1 from the campaign map, reaches the victory screen (mission statistics and charts), and returns to the campaign map with mission 2 open, all by clicks through the input path with the real frame loop. The victory comes from the single-player storehouse cheat release builds have (`KM_HouseStore.ToggleNotAcceptFlag`), not from fighting the mission; the menus, the mission, the house panel, the victory path and the campaign progress are the real ones. Linked: nothing from `src/forms` (not in the build context; the one `KM_FormLogistics` is the web replacement in `src/web`), and every unit with an LCL name in the binary's debug information is a stand-in from `src/web/shim`. Found on the way: mouse-up did not carry the released button in its shift state, so the storehouse's ware buttons did nothing; the desktop form adds it, and so does `kmr_mouse_up` now, which also passes the middle button to the game as the key `VK_MBUTTON`, as the desktop does.

---

## P4. GL compatibility layer → T6

**P4.1 Back-end interface and native back end** — done 2026-12-20
- Does: the small set of ES 3.0 calls the layer needs (§3.3 `gl` list), implemented natively over an OpenGL 3.3 core context.
- Touches: `src/web/gl/`.
- State: `src/web/gl/KM_GLES.pas`: 64 calls shaped after WebGL (single objects, one value per query), loaded natively through `SDL_GL_GetProcAddress` from an OpenGL 3.3 core context (flavour `sdl-layer`, symbol `KMR_GL_LAYER`). The browser side is declared as imports from the module `gl`; the page implements them in P5.2.

**P4.2 Shadow state and matrices** — done 2026-12-20
- Does: §5.4: matrix stacks, current colour and coordinate, shadow of enables and functions, attribute stack.
- State: in `src/web/gl/KM_GLLayer.pas`, with OpenGL's initial state. Vertices are transformed as Mesa's vertex stage computes them (fused multiply-adds, emulated exactly in double precision), which T6 showed is needed where texel edges fall on pixel centres.

**P4.3 Batcher and shader** — done 2026-12-20
- Does: §5.2 and §5.3: vertex format, clip-space transform at submit, eight texture slots, lazy state comparison, end-of-batch rules.
- Done when: the main menu matches its reference scene.
- Needs: P4.1, P4.2.
- State: the main menu matches its reference (99.999% of pixels within ±2/255, the renderer's name in the version label left out).

**P4.4 Triangle primitives** — done 2026-12-20
- Does: quads, quad strips, fans, polygons, triangles.
- State: all of them, triangle strips included.

**P4.5 Lines and points** — done 2026-12-20
- Does: width expansion in screen space, loops and strips, stipple dashes, point squares.
- Done when: the map-editor overlay and statistics-chart scenes match.
- State: widened along the minor axis and drawn half-open in the direction of drawing, as OpenGL draws aliased lines; the map-editor and statistics scenes match (99.980% and 99.999%).

**P4.6 Textures** — done 2026-12-20
- Does: §5.5: the three formats, alpha-only flag, wrap and filter mapping, texture names.
- State: a `GL_ALPHA` texture keeps the alpha byte of the RGBA data the game uploads (the one channel fixed-function OpenGL uses), as a one-channel texture flagged for the shader.

**P4.7 Vertex-array path** — done 2026-12-20
- Does: `glVertexPointer`, `glTexCoordPointer` (including the one-component case used by the lighting pass), `glDrawElements`, client-state switches, on the second shader program.
- Done when: terrain scenes match, including fog of war, lighting and shadows.
- State: `mission-start` and `fog-edge` are identical to the legacy renderer to the pixel, lighting, shadows and fog of war included.

**P4.8 Stencil, alpha test, clipping** — done 2026-12-20
- Does: stencil and colour-mask pass-through, alpha threshold in the shader, clip planes as scissor.
- Done when: the house-under-construction scene (`src/render/KM_RenderPool.pas:1268-1341`) and scrolling lists inside clipped panels match.
- State: the house-under-construction scene matches (99.999%), and so do the lobby's and options page's clipped lists (99.999% and 100.000%).

**P4.9 Read-back, stubs, limits** — done 2026-12-20
- Does: framebuffer objects and `glReadPixels` with channel swap; stubbed timer queries and bitmap-font text; `glGetString` and `glGetIntegerv` answers.
- Done when: screenshots and map-image export produce correct files.
- State: every scene capture reads back through the layer, and the game's whole-map export, drawn into a framebuffer object, is identical to the legacy renderer's (scene `map-image`; the harness step `mapimage`).

**P4.10 Counters and image comparison** — done 2026-12-20, without the CI job
- Does: §5.7 counters; a comparison tool and CI job that render the twelve scenes with `sdl-legacy` and `sdl-layer` under software OpenGL and report differences.
- Touches: `tools/compare-images`, CI.
- State: `GLLayerLastFrame` (draw calls, vertices, bytes, uploads, batch ends by cause, back-end time), printed by the scene harness, which also measures the layer's processor time by difference (DESIGN.md 5.7). `tools/compare-images.sh` compares two sets of captures. It is no job of the CI (P0.5), as the scenes need the game's files.

**P4.11 T6 report** — done 2026-12-20
- Done when: `Docs/WebPort/trials/T6.md` holds per-scene differences and the counter values for the heaviest scene.
- State: `Docs/WebPort/trials/T6.md`; T6 passed.

---

## P5. Browser host → T7 → G2

**P5.1 Shell and worker bootstrap** — first version 2026-12-20
- Does: the page, the worker, streaming instantiation of the module, canvas hand-over as an OffscreenCanvas, a loading screen fed by `sys_loading`.
- Touches: `web/shell/`, `web/worker/`.
- State: the library `src/web/KaM_RemakeWeb.lpr` (flavour `web`: the game's exports as thin wrappers, 21 exports, imports `wasi_snapshot_preview1`, `sys` and `gl` only), the page `web/shell/`, the worker `web/worker/` (streaming compile, packs unpacked into the in-memory file system under `/kmr`, the canvas handed over as an OffscreenCanvas). `tools/web.sh start` serves it on port 8767. The loading screen is a status line for now; `sys_loading` is not wired yet.

**P5.2 WebGL2 back end** — done 2026-12-20
- Does: the `gl` imports over a WebGL2 context created with a stencil buffer; handle tables for objects.
- Done when: the main menu draws in the browser and matches the `sdl-layer` scene.
- Needs: P4.
- State: `web/worker/gl.ts`, the 64 `gl` imports with handle tables. The main menu matches the `sdl-layer` scene: identical to the pixel in Firefox (Mesa, as `sdl-layer`), 99.777% within ±2/255 in Chromium (SwiftShader, never more than 9/255 off).

**P5.3 Frame driver** — first version 2026-12-20
- Does: animation frames when visible, a 20 ms timer when hidden, switching on visibility changes; stops on the crash flag. Each frame also calls `TKMInlineThread.RunPending`, which runs the background jobs (map, save and campaign scans) that the desktop runs on threads (P1.7).
- State: animation frames while visible, a 20 ms timer while hidden; a change of visibility schedules afresh (a hidden page may never deliver an animation frame already asked for). `TKMInlineThread.RunPending` runs inside `kmr_frame`. T7a passed (2026-12-24): 39 to 42 calls a second over ten minutes hidden. Since T7f the render slots go by the display's frames instead of the clock (DESIGN.md 4).

**P5.4 Input capture** — first version 2026-12-20
- Does: §10 in full: capture on the main thread, ordered forwarding, key table, wheel normalisation, pointer capture, release-all on focus loss. Basic touch (§10 Touch; owner's decision of 2026-12-20).
- State: §10 as written, touch included: key table by `KeyboardEvent.code`, characters, paste ahead of its Ctrl+V (and only then), pointer capture, wheel steps of 100 pixels, release-all on blur and when hidden; on a small window the canvas is drawn at 1024 x 768 or more and scaled down. Gestures: `tests/web/touch.test.ts` (9 cases, `tools/web.sh test`). In Chromium and Firefox, `FLOW=tutorial` (1024 x 768, mouse and keys: menu clicks, the Town Tutorial, middle-button drag-scroll, arrow keys) and `FLOW=phone` (915 x 412 with touch: taps, two-finger scroll, pinch zoom, long press, on-screen keyboard typing H, é, Backspace, Enter) do what they should, checked by screenshots and the input trace. On the Fold7 itself the owner found it working on 2026-12-21; a whole mission by touch is T7 item h. Not yet tried: paste in a browser.

**P5.5 WASI layer, second version** — done 2026-12-21
- Does: §6.3: overlay persistence in IndexedDB, load before start, write-back policy, log trimming, persistent-storage request.
- Done when: a save made in one session loads in the next.
- State: §6.3 as built: changes recorded by path in `web/wasi/vfs.ts` and `wasi.ts`, written to IndexedDB two seconds after the first change and at once when the page is hidden, applied over the packs at start, logs trimmed to the five newest. `tests/web/persist.test.ts` (9 cases with the touch tests, `tools/web.sh test`). In Chromium and Firefox, `FLOW=persist` saves the Town Tutorial as "Browser save é" (the é sent as a French keyboard sends it), reloads the page, finds the save in the menu's list and loads it: the game clock carries on from the save. On the way: under Free Pascal `KMCopyFile` never copied anything, because it passed `PChar` of a `UnicodeString`, which reads the UTF-16 data as bytes and ends the name after its first character. So no save got its `.bas`, and the game did not list such saves; fixed in `src/utils/io/KM_FileIO.pas` (two lines; the native Free Pascal builds had the same fault). Not done: telling the game whether persistent storage was granted (the menu warning), and two tabs at once.

**P5.6 Pack tool and URL source** — done 2026-12-21
- Does: the tool that turns an installation into packs and a manifest (§7.1, §7.2), including `.mi` generation by running the game's scanner in `HeadlessSim`; the fetch-and-cache path.
- Touches: `web/tools/`, `web/assets/`.
- Done when (set 2026-12-21): a repeat visit fetches only the manifest, and a pack is fetched again only when its contents change.
- State:
  - Built: `web/tools/pack.ts` (§7.2 rules; `maps` split into `maps`, `maps-mp` and `campaigns`); `web/worker/assets.ts` with the `kmr-assets` cache in `idb.ts`; on-demand files in `vfs.ts` and `wasi.ts` (§6.4); a synchronous SHA-256 (`web/wasi/sha256.ts`).
  - `tools/web.sh site` builds the site once, and `SITE=<dir>` reuses it.
  - The development servers revalidate with ETags.
  - Tests: `tests/web/assets.test.ts`, 7 cases: the hash against Node's at every padding boundary, the sorting rules, a first visit and a repeat one, a changed map fetching only its pack and evicting the old one, a damaged pack refused, on-demand files fetched on open and kept, a failed fetch not taken for a deletion.
  - In Chromium and Firefox with the whole release: a first visit transfers 81 MB. `FLOW=revisit` shows a repeat visit transferring no bodies (every request 304), with the packs from the cache in 1.2 s and 2.3 s. `FLOW=persist` still saves, reloads and loads.
  - The `lazy` probe passes T7e in all three browsers.
  - Not done, by decision: `.mi` generation in HeadlessSim. The game's own first-start scan writes them in about 3 seconds and they are kept (§7.2 as built). It comes back if the reference phone is slow there.
  - Seen once: in one of two Firefox runs, a screenshot 20 seconds after loading a save was entirely black. The rerun was normal, with no WebGL context loss reported. The worker now reports a lost context to the player.

**P5.7 Local-import source**
- Does: §7.3: folder selection, hashing, the missing-or-different report, storage under the same hashes.
- Done when: a browser profile with no network access to the asset host starts the game from an imported folder.
- Order: the last package of P5, after P5.8 (owner's decision of 2026-12-21).
- State: built and checked 2026-12-25; §7.3 as built. On the test server as an extra, until the owner has seen it.
  - `?own` in the address asks for the folder, or a zip file of it, and starts the game from it (`web/worker/own.ts`, `web/shell/own.ts`; `tests/web/own.test.ts`). The ordinary address is as before.
  - `SITE=<site without assets/> WITH=<folder holding the installation> tools/web.sh t7 own <out> chromium folder secure refuse phone both`: from the r16397 release the game starts and plays with music and voices, in Chromium and Firefox, on a site that has no `assets/` at all. The next visit starts by itself.
  - Only `data/defines/tiles.json` and `data/text/text.cze.libx` differ from the release. The site gives them itself, with the other texts this repository tracks (`web/tools/open.ts`: 30 files, 1.1 MB, none of them the original game's).
  - On-demand files are kept in bundles: one write for each of the 5,492 took 35 of the 41 seconds (Chromium). The import takes 18 s now, and 33 instead of about 58 s in Firefox.
  - All parts of the check pass: `folder` and `phone` (by touch, with a .zip file of 770 MB) in both browsers; `secure`, `refuse` (four wrong choices, each with its reason) and `both` in Chromium. The ordinary way with the same page: `FLOW=persist` in Chromium, `FLOW=revisit` in Firefox.
  - Open: a real phone, and the owner's word on whether `?own` becomes the ordinary way for others.

**P5.8 `sys` imports** — done 2026-12-21
- Does: cursor, title, notices, questions, fullscreen, download offers, file import requests, time zone, log, crash.
- Done when (set 2026-12-21): every call the game makes has a page behaviour checked in Chromium and Firefox: a question that waits for its answer, the loading steps, full screen in both directions, the player's time zone, and a warning before leaving a game in progress.
- State:
  - §3.3 as built. Cursor, title, notices, log and crash came with P5.1.
  - Added: `sys_question`/`kmr_dialog_result` (`AskQuestion` in the Dialogs stand-in; the replay question in `KM_Game`), `sys_loading`, `sys_fullscreen`/`kmr_fullscreen` (one resolution in `KM_Resolutions` under `KMR_WEB`), `sys_leave_warning`, and the time zone as `TZ` plus `WasiUtil.UTCTimeOffset` (`web/worker/tz.ts`).
  - Tests: `tests/web/tz.test.ts` (12 zones), plus a check outside the suite: a WebAssembly program under the WASI layer gave the browser's own local times at every daylight-saving change in 15 zones, for both `UniversalTimeToLocal` and `Now`.
  - In Chromium and Firefox:
    - `FLOW=sys`: Berlin time in the game's log name; Apply on the full-screen box enters full screen, leaving it unticks the box; starting a mission arms the leave-page dialog, which a reload then shows.
    - `FLOW=question`: a saved game's replay has one consistency value changed in IndexedDB (`tests/web/flows/desync-replay.js`). Watching it asks the game's question; No stops it as the desktop does ("An Error Has Occurred"), and Yes to all plays it to its end.
  - The other flavours build, and the headless fixture still agrees with native.
  - Not done:
    - Download offers and import requests, which nothing in the game calls before P6.9.
    - Offsets east of +12:59, which the runtime folds; they are shown an hour or two early until a toolchain patch to `tzenv.inc`.
    - The question's button labels, which are English.
  - The SDL flavours now offer the full-screen box too, so T6's options scene would differ from its references; T6 is not affected, as both flavours changed alike.

**P5.9 Browser test harness** — groundwork exists: `tools/browsers.sh` runs a page headless in Chromium, Firefox and WebKit through Playwright in Docker and collects its report (built for T1); first version 2026-12-20
- Does: Playwright runs that boot the game, drive the scene harness, capture frames and compare them with the `sdl-layer` images.
- State: `tools/web.sh check` serves the site inside `kmr-browsers` and opens it in Chromium (headless, SwiftShader), Firefox (a window under Xvfb: headless Firefox has no WebGL there) and WebKit, keeps screenshots and console output, and plays a flow of clicks and keys (`tests/web/flows/`). Playwright's WebKit offers no WebGL in a worker in any mode (Safari does from version 17), so it stops at start-up: covering WebKit needs either a way to run the game on the page's own thread (there is one since 2026-12-27, P8.1) or a real Safari. Flows can also drag with any mouse button, touch with several fingers (synthetic touch pointer events, as Playwright only taps), and turn on the input trace. Since P6.2 they can record what the browser plays and find tones and known sound files in it.

**P5.10 T7 and G2**
- Does: sub-checks a to g of T7.
- Done when: `Docs/WebPort/trials/T7.md` and `G2.md` are filed.
- State (2026-12-24): both are filed. a to e and g passed in Chromium and Firefox. f and the gate wait for the speed test on the owner's PC and phone, h for the play-through by hand. **Done on 2026-12-26:** both are in, and the gate is passed.
  - Built: the page's counters and speed test (`?stats`, `?bench`; DESIGN.md 11), the checks in `tests/web/t7/` (`tools/web.sh t7`), and a test server that keeps visitors' reports (`tools/web.sh reports`).
  - Changed because of it: P6.4, the frame pacing (DESIGN.md 4), the keys (DESIGN.md 10).
  - All flavours build, two headless fixtures agree with native, and the flows `persist`, `sys`, `phone`, `question` and `voices` still pass. Three scenes of T6 (`main-menu`, `mission-start`, `late-game-zoomed-in`), captured again with both native builds, match to the same pixel counts as in T6; the others were not rerun.

---

## P6. Single-player completeness

Order: P6.1 and P6.3 come before P5.10 (T7 and G2), so that T7's hand play-through has sound and T7c measures the real path (owner's decision of 2026-12-22). P6.6 comes before G2 as well (owner's decision of 2026-12-25). P6.13 follows it: that heavy maps must be smooth on the phone is the owner's decision of the same day, that it goes before the other packages is only the order of work. P5.7 was begun while its proposal waited for the owner, and goes on after it.

**P6.1 Sound effects** — the `OpenAL` stand-in and the page's audio engine (§8.1). Done when: effects play with correct direction and distance falloff, and 32 simultaneous sources do not drop out. — done 2026-12-22
- State: §8.1 as built.
  - Built: the stand-in `src/web/shim/openal.pas` and the page's `web/shell/audio.ts`; the worker sends plays at once; WAV files are read in the stand-in.
  - Tests: `tests/web/audio.test.ts` (sample formats). `FLOW=audio` gives, offline in Chromium and Firefox, OpenAL's distance gains to three decimals, panning both ways and 32 sources at once; live in Chromium, every sound played, with a delay of 0.1 ms without music and 3–5 ms with it.
  - Firefox's live audio could not run in the test container (no sound server); covered since P6.2.
  - By ear (owner, 2026-12-24): the sound is good on the PC and on the phone.
  - Changed in P6.2: stereo sounds have no distance, no sound exceeds a level of 1, and clicks and voices are 3 dB quieter, all as OpenAL has it (§8.1).

**P6.2 OGG and speech** — encoded buffers decoded by the host; duration read from the container; speech fetched on demand. Done when: a scripted map's custom sounds and unit speech play in all three browsers, or the Safari fallback of D12 is scheduled. — done 2026-12-24
- State: §8.1 as built (P6.2).
  - Built: `alutLoadOGGFile` and the encoded buffer format in `src/web/shim/openal.pas`, a block in `KM_Sound`, decoding and OpenAL's loudness rules in `web/shell/audio.ts`, background fetching of a folder's other sounds in `web/worker/assets.ts`.
  - Checks play the game and record the browser's sound output (`tests/web/check.mjs` with `record`, `tests/web/listen.mjs`). `tests/web/sound-map.sh` makes the small game folder they use. In Chromium and Firefox:
    - `FLOW=sound-map`: a map with our own script and tones. Each scripted sound is heard when, as loud, and on the side it should be: following the listener, placed left and right, stereo, looped until stopped, from a WAV file, and with the music faded for it.
    - `FLOW=voices`: units selected and sent somewhere answer with their own voices. The files are found in the recording with a match of 0.995 to 1; the best wrong file reaches 0.35.
    - `FLOW=release-map`: the ducks of the release's Citadel of Darkness, OGG files, match 0.97 to 1; the best wrong file 0.05. A placed script sound is heard only where the map is explored, a rule of the game (`KM_ScriptSound`).
  - WebKit cannot start the game in the test container (P5.9), so there the page's part alone is checked (`FLOW=sound-probes`): it decodes all 69 OGG files of the release, and the engine plays the tones at the same levels as in the other two.
  - Tests: `tests/web/audio.test.ts` and `assets.test.ts` (54 cases in the suite). `tests/fpc/t_sound_files.lpr` reads rate and length of all 69 OGG files and 117 WAV files as ffprobe does, and comes back from 74,400 damaged versions of them. All flavours build, and two headless fixtures agree with native.
  - The Safari fallback of D12 is scheduled in P8.1.
  - By ear (owner, 2026-12-24): the sound is good on the PC and on the phone.
  - Not checked: Apple's Safari.

**P6.3 Music** — the `Bass` stand-in and audio elements (§8.2). Done when: menu and in-game tracks play, fade under briefings, and advance at track end. — done 2026-12-22
- State: §8.2 as built.
  - Not audio elements: the game's MP2 tracks are decoded in the page by `web/shell/mp2.ts` in a worker (JSMpeg's decoder, with the standard's dequantisation), and played by `web/shell/music.ts`. The stand-in is `src/web/shim/bass.pas`; `Music/` is on-demand.
  - Tests:
    - `tests/web/mp2.test.ts`: window, matrixing, and a two-tone file made with ffmpeg.
    - Against ffmpeg on a game track: 64.8 dB, the rest being ffmpeg's clipping.
    - `music-probe`: chunks join sample-exactly, in both browsers.
    - `FLOW=music` and `FLOW=briefing` in Chromium: the menu track fades in on the first click; a track's end moves to the next; a briefing fades the music out, pauses it and plays its voice-over; then the music resumes and fades in.
    - By ear (owner, 2026-12-24): the sound is good on the PC and on the phone.
  - Found on the way: `KM_Music` passed `PChar` of a UnicodeString to BASS, which no Free Pascal build could open; two lines.

**P6.4 Autosave hitch** (only if T3 or T7f flagged it) — raw save bytes handed to the host for compression. Done when: no frame exceeds 50 ms during an autosave on the heaviest fixture. — first version 2026-12-24, taken into P5.10 because T7f flagged it
- State: DESIGN.md 6.3 and 4 as built.
  - Built: saves are written uncompressed and compressed in a second worker with the game's own code (`TKMemoryStream.AppendStreamUncompressed` and `CompressAppended`, `sys_compress_later`, `kmr_compress`, `web/worker/compress.ts`). A single player's automatic save is made in the frame after its tick.
  - Tests: `tests/web/compress.test.ts`. `tools/web.sh t7 saves`, in Chromium and Firefox: a save made both ways at the same moment is the same file but for its time stamp, and the game loads it and plays on. `FLOW=persist` still saves, reloads and loads.
  - Measured on the build host, calm (T7.md f): at normal speed no frame over 50 ms, against 510 to 540 ms before. At three times the speed the picture stood still for up to 39 ms in Chromium and 57 ms in Firefox. With a whole large map in view, where drawing alone takes 27 to 50 ms, a save's frame is over 50 ms.
- **The replay's save points too, 2026-12-26.** Every fifteen minutes of the game one was compressed inside the frame. It is now made at the same tick as before and compressed in the second worker (DESIGN.md 6.3).
  - Built: `TKMGameSavePoints` keeps a point as it is until `kmr_point_compressed` brings the result (`sys_compress_point`, `sys_point_in_file`, `SaveCompressor.point`, `pointInFile` and `finish`). No map script and nothing in the game's course is changed.
  - Found while measuring: storing the automatic saves of a long game held the picture as well, each minute. Their folders are now copied one after another and stored by a worker of their own (`web/worker/store.ts`).
  - Tests: `compress.test.ts`, `store.test.ts`, `persist.test.ts`. `tools/web.sh t7 points`, in Chromium and Firefox: the stop before and after, on two maps; the same file both ways; the page closed before a point is compressed or in the middle of storing; the second worker missing.
  - Measured (T7.md f): 325 to 405 ms before, 49 to 94 now, on a busy machine; that is the automatic save which follows a tick later. `?bench=points` measures it on any device in a minute.

**P6.5 Atlas cache** — §7.4. Done when: the second start skips bin-packing and the scenes still match.
- **Done another way, 2026-12-26: nothing is stored, making the atlases became quicker** (`DESIGN.md` 7.4). A stored atlas would have to be unpacked and sent to the graphics card just the same. Making them takes about half the time it did, on a first visit as well. The layout was checked against the old one with made-up sizes: the same places wherever no two sprites are of equal size, and nothing over anything else in any case. With the old order for sprites of equal size, the browser gets the very same graphics calls and pixels in the four views of `tests/web/t7/drawing.mjs`. With the new order a town close up is still the same; from far away single pixels round the other way, 325 of two million with the whole map in view.

**P6.6 Export and import** — saves, replays and maps out through `sys_offer_download`; in through `sys_request_import`. Done when: a save exported from one browser profile loads in another, and a save from the native game loads (subject to P1.12).

- State (2026-12-25): **done**, before G2 by the owner's exception of the same day. How it is built: `DESIGN.md` 6.5.
  - The lists of saved games, replays and single maps and the map editor's list have two buttons, "Save to a file" and "Open from a file"; the list of saved games has a third, "Save all to a file". Files can be dropped on the page too.
  - **One press for each, since 2026-12-25.** The first version had a window of its own for opening, a message for saving, and explanations under both; the owner used it and disliked that. Now the browser saves the file, or opens its own file window, and the save is in the list, selected. **This is the rule for everything we add:** few dialogs, few words, no subtitles; a message only when something went wrong, would be overwritten, or needs a decision. The own-folder window, the speed test and all loading and trouble messages were shortened by it.
  - Tests: `tests/web/transfer.test.ts` for the rules, and `tools/web.sh t7 transfer`, which plays it through in Chromium and Firefox with clicks, touches, real downloads and the browser's file window.
  - *A save from one browser profile loads in another:* a game saved in one browser, opened in a second one of a folded phone's size by touch alone, loads and plays on. The same within one browser between a plain http address and a secure one, whose storages are separate.
  - *A save from the native game loads:* one of the native build of the same code (two hours of a mission in `HeadlessSim`, 72,000 ticks) loads and plays on, and its replay runs. **Saves of the official release r16397 are refused, with the reason.** Not a matter of export: the game loads no save of another version, on the desktop either (P1.12). A build from the release's own commit would open them.
  - Also checked: a replay watched; a map out and in again under another name, selected in the list and played; the progress in a campaign, which the check showed to be written otherwise than the rules had expected; another version's, damaged and hostile files refused; nothing replaced unasked; saves made with the build before this one are still there after an update of the site and play on.
  - Checked by the owner on 2026-12-25, on the live site: a save moved from their PC to their phone through a file, and it worked. They found the windows and words around it too many; that part has been redone, and the owner has not seen the new one yet.
  - Not checked: whether the browser's file window ends full screen on the owner's devices (the page takes it up again with the next touch); Safari.
  - Noticed, not looked into: with the software renderer, a second window of the game in the same browser does not start while a first one is visible. One tab at a time is assumed anyway (`DESIGN.md` 6.3).

**P6.7 Settings, locale, time** — settings persist; all locales and font levels load; displayed times use the time zone offset.
- **Built 2026-12-25.** The desktop writes its settings on leaving the options and when its window closes, which a browser's tab never tells it in time. Now the worker asks the game 0.7 s after the last click or key in the menus, and when the page is hidden, and the game writes them if they have changed (`TKMGameAppSettings.SaveIfChanged`). Nothing is asked while a mission runs in front, so it costs no frame.
- Checked in Chromium and Firefox (`tests/web/t7/settings.mjs`): options and a key changed, the page closed without going back, and all of it there on the next visit; the volume changed by key in a mission is kept once the page is hidden. All 27 languages load and are written with the right letters, Japanese, Korean and Chinese with the large fonts, and the next visit speaks the language chosen. The time zone was done in P5.8 (`web/worker/tz.ts`).
- **The first visit speaks the browser's language** (the owner's decision of 2026-12-25; `web/worker/language.ts`): the first in the browser's list that the game has, English otherwise. The game has one Portuguese, the Brazilian, and one Chinese, in simplified characters; readers of the others get those. A language the player has chosen always wins, and whoever has settings keeps them. The language is known before the texts and fonts load, so nothing loads twice. Chinese, Japanese and Korean visits load the full fonts with the first download, 12 MB more. Checked in Chromium and Firefox (`tests/web/t7/firstlang.mjs`).

**P6.8 Dialogs** — the two question dialogs reworked (`src/KM_Main.pas:396` becomes the browser's leave-page prompt; `src/game/KM_Game.pas:1149` becomes an in-game popup); the other 25 sites become notices.
- **Built 2026-12-25.** Most of it was there already. New: the description of a map, a PDF, opens in a tab of its own, and closing the page asks only when something could be lost, no longer on the results of a finished game (a campaign's results do ask, as its next mission is unlocked on the way back). Checked with `tests/web/t7/leave.mjs`.

**P6.9 Map editor** — every editor function that used a desktop file dialog or opened a folder works through in-game lists or the import and export calls. Done when: a map is created, saved, reloaded, exported and played.
- **Done 2026-12-26.** The list's file buttons of P6.6 were all it lacked. A fault came to light: deleting a map, or a saved game, left every second file of its folder behind, as the listing of a folder moved up while its files were deleted. A listing now stays as it was when it began (`fd_readdir`, `tests/web/wasi.test.ts`). `tests/web/t7/maped.mjs` does it all as a player does, with clicks: a map made, painted, built on and saved, there and the same on the next visit, saved to a file, played from the editor and from the list of maps, renamed and deleted.

**P6.10 Crash report** — §11. Done when: a forced exception produces a downloadable report naming the Pascal function.
- **Done 2026-12-26** (`web/worker/crash.ts`, DESIGN.md 11). The page says "The game stopped with an error." with "Save report" and "Reload". The report is a text file with the error, the Pascal functions it came from, the version, the browser and the end of the game's log. It goes nowhere by itself. Checked with an exception and a processor's fault in a mission (`tests/web/t7/crash.mjs`).

**P6.11 Menu pruning** — hides what version 1 does not have: videos, display resolution, LAN, local server, open-folder buttons.
- **Built 2026-12-25.** Gone in the browser: multiplayer (until P7) and leaving the game in the main menu; resolution, refresh rate and waiting for the display in the options; the drawing's version beside the game's. Since 2026-12-26 the option for smoother animations too: the pictures it shows between the drawn ones are only in the release's `.rxa` files (213 MB), so in the browser it did nothing.

**P6.12 Acceptance** — a campaign mission, a skirmish, a replay and a map-editor session completed in Chrome and Firefox; a three-hour session shows no upward trend in memory.
- **Played through in Chromium and Firefox on 2026-12-26,** with clicks as a player makes them (`tests/web/t7/accept.mjs`, `maped.mjs`):
  - *A campaign mission:* chosen from the list of campaigns, begun, won, its results looked at and the next mission begun from there. On the next visit the campaign offers that next mission.
  - *A skirmish:* a single map chosen from the list, to the end the game itself gives it: the opponent wins, as nobody defends.
  - *A replay* of that game, from the list of replays to its last tick, with the game's own checks in it.
  - *The map editor:* a map made, saved, taken out to a file, played, renamed and deleted (P6.9).
- What this does not show: the time inside the missions is played by the test driver as fast as the browser can, and the campaign's victory is given by it, not fought for. Missions played by hand are the owner's, on the phone and on the laptop (G2).
- What single player still lacks against the desktop game: `DESIGN.md` 12.1.
- **Memory** (`tests/web/t7/long.mjs`, Chromium): three hours of a mission with two large towns, at ten times the speed, drawn and saved as always. The whole browser took 1469 MB after the first ten minutes of the game and 1504 MB at the end. It rose by about 50 MB once, after two hours, and then fell again; the game's own memory stayed at 151 MB. Twelve more missions, each started, saved, loaded and left, brought it to 1487 MB. Textures grew by 3 MB over those twelve. In Firefox an hour of the game and six missions: 1223 MB after the first ten minutes, 1148 MB at the end of the hour, 1123 MB after the missions.
- **Three hours by the clock** (Chromium, the night to 2026-12-29, at a load of 3 to 27): 3.01 hours of the game in 180 minutes, 59 to 60.5 pictures a second in every minute, no error. The check counted only what is in memory, and the machine had moved about half of it to the disk by the end: 1586 MB with that, and how much at the beginning is not known. So the three hours of the game were repeated at ten times the speed, with what is swapped out counted: 1507 MB in the second minute, 1604 after 1.9 hours, and from there to the end between 1582 and 1612; after six more missions 1588. It rises by about 100 MB in the first two hours and then no more. The game's own memory rose from 151 to 158 MB.
- Seen once and not explained: in Chromium the visit after a played map did not bring up the menu within the check's time, on the version before P6.5. It did in 30 further visits, 8 of them on a single processor core. `tests/web/t7/again.mjs` now keeps the log and a picture should it come back.
- Found on the way: two reports of one visit that arrived together made the test server refuse the second, and the page then sent no more. Mended in the server (`tests/web/server.test.ts`).

**P6.13 Heavy maps on the phone** — before G2; being built since the owner's answer of 2026-12-25. The owner decided on 2026-12-25 that maps with heavy scripts must be smooth on the phone too, at the bar of G2 (55 frames a second in the big battle of T7f). The remedy belongs in the game: how it runs scripts, what the functions cost that scripts call, and how a long tick is spread over time. No map's script is changed, no map is treated specially, and scripts give exactly the same results. It starts with measuring and a proposal to the owner. **Measured 2026-12-25** ([trials/heavy-scripts.md](trials/heavy-scripts.md)): 88% of the big battle's tick is the script, and nearly all of that is overhead in how scripts are run, not work they ask for. The proposal was a cheaper way of running them with the same results. **The owner agreed on 2026-12-25**: the browser version may run map scripts by a faster route with the same results, which replaces that part of the decision of 2026-12-19 (T3). Three steps, each a commit of its own: units, houses and groups are found through an index; calls go straight to the function; a short path for the interpreter's common instructions. The last two are for the browser version only, and the PC build stays the reference. Nothing goes live before the whole comparison has passed. **Built and checked 2026-12-25:** the comparison found no difference, and the big battle's tick went from 16.5 to 6.3 ms on the build host. **The phone (2026-12-25)** takes 2.6 times less for a tick when its processor is kept busy, but slows it down by as much when it is not: 51.9 frames a second, still under 55 (T7.md f). So the next step is that a slow tick no longer holds up a picture: pictures drawn before their time (DESIGN.md 4), or a processor woken shortly before each tick. Both were built behind switches of the speed test. **The phone decided (2026-12-25): two pictures ahead**, 59.9 frames a second in the big battle with no more work for the processor than before (T7.md f). The game now switches it on by itself where its steps are too long for the device, and ordinary missions stay as they were; the waking stays behind its switch. **Done on the phone:** 60.0 frames a second in the short test with the game that does it by itself, 52.9 with it off, and Town Defence and a campaign mission by hand, "Both good" (2026-12-25). Built before the decision, since it did not touch it: long texts that scripts put on the screen no longer cost a tick of 40 to 50 ms (Furious Warriors; now 14 ms). The tools for checking the proposal are ready too (`tools/scripts.sh`, and `WRONG=1` for `tools/scriptapi.sh`); they found four faults in how scripts ran before any change, three of which are fixed ([T4.md](trials/T4.md), findings 9 to 12).

**P6.14 to P6.17** are what the owner chose on 2026-12-26 from the list of what single player lacks (`DESIGN.md` 12.1), in this order, each live before the next.

**P6.14 Films** — the original game's short films where the desktop plays them (`DESIGN.md` 8.3). They are the original's and never in the repository; `tools/films.sh` makes them for a site. Done when: opening, campaign and mission films play in Chromium and Firefox, one press skips, a film that fails holds up nothing, and the start is no slower (`tests/web/t7/films.mjs`).

**P6.15 Playing offline** — who has been there once starts the game, plays what the device has and saves, all without a connection. No large download the player has not chosen. Done when: that holds behind a password too, an update of the site still reaches everyone, and the space it takes is known (`DESIGN.md` 7.5, `tests/web/t7/away.mjs`).

**P6.16 Better controls on the phone** — what fingers do in a mission, not only the size of the buttons (`DESIGN.md` 10). The owner chose on 2026-12-26 that the side panel stays, larger; that what is placed or drawn waits for a button that confirms it; that a tap sends the chosen soldiers at once and a tap on an enemy attacks; and that all of it looks like the game. Tried first at an address of its own; the owner found it good the same day and missed an easy way to let go of soldiers, which came with the numbers and the next one of a kind when it moved to the normal page. Done when: houses, roads, fields and soldiers can be handled on the opened and the closed phone with nothing done by mistake (`tests/web/t7/fingers.mjs`), the mouse and the keys do what they did, and the owner has found it good. The results after a mission followed, laid out for the small screen too. Editing maps on a phone stays as it is.

**P6.17 Own campaigns, music and graphics** — players bring them in as they bring in maps (P6.6), and can take them out again (`DESIGN.md` 6.5). Done when: a campaign, a track and graphics come in, are in the game at the next visit too, and go out again, in Chromium and Firefox (`tests/web/t7/transfer.mjs`, parts `campaign` and `media`).

---

## P7. Multiplayer → T8, T5 → G3

The owner's limits (2026-12-26): P7.1 to P7.4 and T8 use a server and a relay of our own only. Nothing is announced to the official master server, and no player reaches official servers, before the owner has chosen between playing with desktop players and rooms for browser players only. The relay reaches nothing else in the network it stands in.

**P7.1 WebSocket transport** — the WebSocket client in the place of the LNet one, and the `net` imports (§9.1). Done when: the client connects to a local dedicated server through a local relay and enters the lobby.
- **Built 2026-12-27.** `src/web/net/KM_NetClientLNet.pas` and `web/worker/net.ts`. Two browsers meet, talk and play (`tests/web/t7/multi.mjs`, T8.md). The browser's console says how each connection went.

**P7.2 HTTP client** — the game's requests to the master server go through the relay. Done when: the server list and announcements show.
- **Built 2026-12-27.** The list holds our own server alone. Nothing asks the official master server, and the text beside the list is empty.

**P7.3 Relay** — the Go service of §9.2 and §9.3 with allow-list, limits, health endpoint and a container image. Touches: `services/relay/`.
- **Built 2026-12-27,** with the game's own server beside it (`services/gameserver`); `tools/multiplayer.sh` builds and starts both in a Docker network that leads nowhere. The image is built only if the relay's tests pass.

**P7.4 Poller without LAN scan** — a scanner that finds nothing; room queries and pings through the relay.
- **Built 2026-12-27.** Without a relay the menu has no multiplayer, as before.

**P7.5 Lobby file transfer and reconnection** — map and save transfer land in `MapsDL` and `SavesMP` in the overlay; a dropped WebSocket reconnects into the running game.
- **Built 2026-12-27.** Both work with the game's own means (T8.md). The note about a map brought in for several players now names the place where it is played.

**P7.6 Hidden tabs in multiplayer** — the hidden-mode driver under real lockstep load, and Chrome's freezing of hidden, silent tabs while its Energy Saver is on (T7.md a). Done when: a player hidden for five minutes does not stall the others.
- **Built 2026-12-27.** The game plays on at full speed in a hidden tab. Against Chrome's freezing the page holds a lock while there is a connection; one held by the worker does not help (T8.md, finding 2).

**P7.9 Signals with fingers** — the desktop's key for a signal to the allies, as a button of the finger controls (point 23 of their list). Done when: a phone signals, and the ally sees it.
- **Built 2026-12-27** (`multi.mjs play,signal`).

**P7.7 Parity with the official build (T5)** — runs the owner's replays through `headless-ref` and `headless-wasm`; triages divergences; then either enables cross-play or applies the revision segregation of D15. Done when: `Docs/WebPort/trials/T5.md` states outcome A, B or C and what was done. Started 2026-12-08 with replays recorded by the official build under Wine. Early read: outcome A on one single-player recording, for both targets. Comparisons build the release's own upstream commit with the port's changes applied (D16, P0.1).

**P7.8 T8 and G3** — the checks of T8. Done when: `T8.md` and `G3.md` are filed.
- **Filed 2026-12-28:** [T8.md](trials/T8.md), [G3.md](trials/G3.md). P7 is closed but for P7.7, which stays put, since the owner chose browser players only. What only a phone can show is listed in both.

---

## P8. Hardening and release

**P8.1 Browser matrix** — the automated suite on Chrome, Edge, Firefox and Safari at the floor versions and current versions. Safari's engine is covered by WebKit on Linux (`tools/browsers.sh`); the owner has no Mac, so a run in Apple's Safari needs a remote-browser service. That run also decides D12's fallback: Safari decodes Ogg Vorbis from version 18.4, but only on macOS 15.4 and iOS 18.4 or later, so Safari 18.4 on an older macOS may lack scripted maps' OGG sounds. If it does, add a small Vorbis decoder for it, as for MP2 (§8.2), or list the gap.
- State (2026-12-27): the game itself plays in WebKit on Linux, at the size of an iPhone and an iPad, alone and against Chromium and Firefox, with its worker on the page's thread (`tests/web/t7/inframe.mjs`), since that WebKit has no WebGL in a worker. What was changed for Safari and what only a real iPhone can show: `trials/T8.md`, finding 9.
- State (2026-12-28): the oldest versions that will do are Chrome and Edge 137, Firefox 131 and Safari 18.4, set by the form of WebAssembly's exceptions (D5). They pass the checks, and so does today's Edge; the last versions before them say in one line that they are too old: `trials/browsers.md`. Open: Apple's Safari, on an iPhone and a Mac, and with it D12's fallback.

**P8.2 Size and load** — compressed delivery, pack tuning from real measurements, `wasm-opt` in the release build. Measured in T7f: `wasm-opt -O3` halves the module (19.0 to 9.1 MB) and changes the game's speed by nothing that shows.
- State (2026-12-25): the first part, smaller downloads, is **live since 2026-12-25**; it was taken out of its turn because the owner's connection is slow at times. A first visit downloads 9.3 MB until the menu instead of 85.5, and the rest while the game runs; an update of one text or map 1 to 2 MB instead of 20. Measurements, what was done and what was found: `trials/downloads.md`. How it is built: `DESIGN.md` 1.5, 6.4, 7.
- **Measured again on 2026-12-28,** with the films, the own files and the merge in it: as on the 25th, but for the first mission on a slow line, which the music's next track held up. Repaired. Cutting the packs smaller again would gain little (`trials/downloads.md`). With `wasm-opt` in every release build and the delivery compressed, nothing of this package is open.
- **A fault of it, found and fixed on 2026-12-26: a black screen on the next visit** for whoever had looked at a campaign. A campaign's picture is loaded when it is first shown, and the list behind the main menu shows the last one as the game starts, inside a `TThread.Synchronize` of the scan. The picture's own `Synchronize` then ran the outer one again, without end. With the version of 25 December, 14:12 UTC, which keeps every choice at once (P6.7), it met everybody. Free Pascal's `Synchronize` cannot be nested when the outer call passes a method and the inner one a procedure (`ExecuteThreadQueueEntry` prefers the method, which is still set); nothing else in the game nests it. No check had looked at a campaign and come again. `tests/web/t7/again.mjs` does now, after everything a player can choose or keep.

**P8.3 Controls on the web** — the default keymap from T7b; fullscreen with keyboard lock where the browser offers it; an install manifest so the game can run in its own window. The first two are done since T7 (DESIGN.md 10).
- **The manifest: built 2026-12-28** (DESIGN.md 10, "On the home screen", also for what happens to the saves). The icons are made from the game's own, `KaM_Remake_Icon.png`. `install.mjs` asks Chromium whether it would install the game, with and without a password in front of the site.
- Only a phone can show: the icon and the window themselves; on an iPhone behind a password, whether Safari gets the icon and how often it asks for the password; and whether a save can be written to a file from the iPhone's app.

**P8.4 Licence compliance** — a menu link to the exact source revision (AGPL-3.0); licences of vendored code listed.
- **Built 2026-12-27.** "Source code (AGPL)" in the main menu, where the button to quit is on the desktop, opens this repository at the revision the site was built from (`source.mjs`, with a mouse and with fingers). The build writes the revision into the page's head, so anybody can read it there as well. [LICENCES.md](LICENCES.md) lists the foreign code in the program and in the servers.
- **What is live is what is pushed.** `tools/release.sh` builds program and page from a commit alone, never from the working folder. The same commit gives the same program to the last bit: `a9097b86a` built again was the one that was live. `tools/release.sh check <address> <dir>` asks a site for its revision, looks for that on the public branch, builds it and compares every file made from source. Relay and game server carry their revision on their images, and the check compares their source with the site's.

**P8.5 Upstream merge routine** — written procedure: merge, run the lint, convert new inline variables, rebuild all flavours, rerun fixtures and scenes. Done when: one real merge has been carried through it.
- **Written and carried through once, 2026-12-28,** on the branch `upstream-merge`: [UPSTREAM-MERGE.md](UPSTREAM-MERGE.md), with upstream's `5a192b520` (r16487, 46 commits). Every recorded game came out the same to the last bit before and after, and saves of the version before go on. With the repair of T4 finding 14 in the branch, all checks without a browser ran once more, and in the browser the saves of before, a game of two and the four maps of that finding. The other browser checks ran before it. **Live since 2026-12-28 16:24:50 UTC**, commit `d84338049`; `Initial-Work` has taken the branch since.

**P8.6 Release pipeline** — builds from a base-revision tag, publishes the site, the module, the manifest and the relay image.
- **Built 2026-12-28,** as four commands on one commit (`tools/release.sh`): `site` and `servers` build it, `live` puts it in place of what runs, `check` compares what players get with the source. `live` refuses a commit that is not on GitHub or whose checks there (P0.5) have not all passed, a site or servers from another one, and to do it while anybody is connected. Relay and game server stay up if they are the same already. `tools/web.sh back` is the way back. First used for `ab6059f97`, 2026-12-28, 19:27 UTC: the page was away for three seconds.
- **By hand remain** the checks in the browser before it and the look at both addresses after it, as they need a judgement.
- **Not published:** the site, as it holds the original game's files; and the program and the images, as anybody can build the same from the commit, to the last bit for the program (P8.4). Commits take the place of tags.

**P8.7 Player documentation** — importing the game data, backing up saves, known limits per browser.
- **Written 2026-12-28:** `PLAYERS.md`, one page in plain words. The game itself has no help texts, as the owner wants it, and does not link to it; the repository's README does.
