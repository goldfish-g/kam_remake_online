# KaM Remake in the browser: port plan

Status: draft 1, 2026-11-25, updated 2026-11-26 after trials T0 and T1. Written against commit `b20588b68` (game revision r16437).

**Progress.** The toolchain is built, trial T1 has passed in Node and in Chromium, Firefox and WebKit, and gate G0 is passed (`trials/T0.md`, `trials/T1.md`). The whole game now compiles with Free Pascal for Linux and for WebAssembly. With the original game and the KaM Remake release r16397 in place (2026-12-02), both builds play six fixtures headless for an hour of game time each, including Advanced AI skirmishes and scripted maps. Native runs repeat exactly, and WebAssembly matches native on all six, down to byte-identical save streams; saves load across the two builds (2026-12-03). Trial T2 passed on 2026-12-19, once multiplayer saves and replays of the official build loaded and played in step too (`trials/T2.md`). The official release now runs under Wine on the build host and records its own saves and replays. Built from the release's revision, both builds load them and stay in step with the official game, field by field over 14,700 ticks of one recording. This is an early read of outcome A for T5. The port's branch, though, sits on a later upstream revision that does not stay in step (2026-12-08, `trials/T5.md`). On the reference phone (a Galaxy Z Fold7, named 2026-12-19), the WebAssembly build computes the same game as native. Five of six fixtures stay far inside the tick budget; the sixth exceeds it in the official build too, because of its map script. Playing the official game's own hour of that map, the phone took 1.35 times as long per tick as the official build on the build host: T3 passed under the owner's criterion, parity with the PC (`trials/T3.md`). Every scripted mission of the public maps repository but one computes the same game natively and as WebAssembly, and so does every script function (T4, `trials/T4.md`). With T2, T3 and T4 passed, gate G1 is go (2026-12-20, `trials/G1.md`). Every statement about this repository was read from the code (file references given). Every statement about how something will behave on WebAssembly or in a browser is an assumption until the trial named next to it has run. The plan is built so that the cheapest, most decisive trials run first and nothing browser-specific is built until the simulation is proven on WebAssembly.

**Route decided (2026-11-25).** Everything stays Pascal and is compiled to WebAssembly; the source is changed wherever that is needed (section 10 records the alternatives). No durations appear in this plan by design: order and evidence gate the work, never the calendar.

**Documents.** `PLAN.md` (this file): findings, decisions, trials, gates, phases. `DESIGN.md`: how each part is built. `WORK.md`: every phase broken into work packages. `trials/`: one report per trial and gate.

Identifiers used throughout: **F** = finding, **D** = decision, **T** = trial, **G** = go/no-go gate, **P** = phase, **R** = risk.

Contents: 1 Goal and scope · 2 Findings · 3 Decisions · 4 Architecture · 5 Trials and gates · 6 Phases · 7 Repository, build, CI · 8 Risks · 9 Needed from the owner · 10 Route decision · Appendices

---

## 1. Goal and scope

**Goal.** Open a URL in a desktop browser and play KaM Remake: campaigns, skirmish against AI, replays, the map editor and multiplayer. The existing Pascal game code is compiled to WebAssembly; it is not rewritten.

**In version 1**

- Single-player: campaigns, single maps, tutorials, saves and loads, replays, map editor.
- Multiplayer on dedicated servers, through a relay (D14). Browser players can always play each other. Playing with native Windows players is a goal that depends on trial T5.
- Desktop Chrome/Edge 137+, Firefox 131+, Safari 18.4+ (the floor is set by D5). Mouse and keyboard.
- Phones and tablets, with basic touch: tap, long press, two-finger scroll, pinch zoom and an on-screen keyboard, mapped onto the game's mouse and keys (owner's decision of 2026-12-20; the Galaxy Z Fold7 is the reference device).

**Not in version 1**

- A touch-first interface: on a phone the game keeps its own controls, drawn at 1024 x 768 or more and scaled to the screen.
- In-game videos (already Delphi-only: `KaM_Remake.inc:46`).
- LAN game discovery, and running a server inside the tab ("Start local server").
- Text input through an input method editor (Chinese, Japanese, Korean chat).
- Threads.
- Desktop-only debug tooling: the forms debug menus (`src/forms/KM_FormMain.pas`, 2,253 lines), madExcept crash reports, performance-log windows.

**Must not change.** Simulation and AI code, save and replay formats, the network protocol, the script API. Any behavioural difference in these is a bug in the port.

---

## 2. Findings that shape the plan

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| F1 | The full game does not compile with Free Pascal today. There are 145 Delphi inline variable declarations in 35 files by the lint of P0.4 (139 with an initialiser, most with inferred type, and 6 bare). Free Pascal has no inline variables. One was added on 2026-11-07. | `src/KM_Main.pas:592`, `src/KM_GameApp.pas:734`, commit `322bf2441`; fpc-pascal list, April 2026 | All must be converted by hand, and upstream will keep adding them (D3, R3). |
| F2 | The code uses anonymous procedures (5 sites) and `TProc<...>` types. | `src/mission/KM_Campaigns.pas:936`, `src/KM_GameApp.pas:186` | Needs Free Pascal trunk; the 3.2.x releases cannot compile these. |
| F3 | Free Pascal's WebAssembly backend exists only in trunk (3.3.1). Targets: `wasip1`, `wasip1threads`, `embedded`. Internal assembler and linker. Four exception modes. Experimental DWARF debug info. | Free Pascal wiki (pages last edited 2025), trunk source tree | Toolchain must be pinned and built from source (D1). |
| F4 | The in-game UI is drawn by the game (`src/controls` + `src/gui`, about 50,000 lines). Outside `src/forms`, the desktop UI framework is used mostly for types (`TShiftState` 397 uses, `TMouseButton` 130) plus a thin layer of calls: `Application`, `Screen`, `Clipboard`, 27 message-box sites (2 use the answer), and 17 references to `gMain.FormMain`. | grep counts; `src/KM_Main.pas:396`, `src/game/KM_Game.pas:1149` | The framework can be replaced by small same-named stand-in units (D3, D8). |
| F5 | The main loop already does one unit of work per call. | `TKMMain.DoIdle`, `src/KM_Main.pas:561-610` | Maps directly onto a per-frame call from the browser. |
| F6 | Rendering is OpenGL 1.x fixed-function: 756 call sites in 9 files, 82 `glBegin` blocks. Only one texture is ever bound at a time. Terrain already uses vertex buffers. Three texture formats. Full inventory in Appendix B. | `src/render/*.pas`, `src/utils/KromOGLUtils.pas` | WebGL has none of the fixed-function calls, but the subset used is small and regular (D9). |
| F7 | Threads are used in 7 places, all peripheral: log cleanup, save worker, three folder scanners, sprite loader, sound init. Asynchronous sprite loading has a compile-time off switch. | `src/KM_Log.pas:112`, `src/common/KM_WorkerThread.pas:19`, `src/mission/KM_Campaigns.pas:154`, `src/mission/KM_Maps.pas:217`, `src/res/KM_Saves.pas:63`, `src/res/KM_ResSprites.pas:209`, `src/media/KM_Sound.pas:185`; `KaM_Remake.inc:80-82` | Can run single-threaded (D6). |
| F8 | Network transport is a swappable class (Overbyte on Delphi, LNet on Free Pascal). The protocol is a TCP byte stream with its own framing. LAN discovery uses UDP. The master server is plain `http://master.kamremake.com/`. A dedicated server binds each room to the first client's game revision. | `src/net/KM_NetClient.pas:25-29, 189-260`, `src/settings/KM_ServerSettings.pas:156`, `src/net/KM_NetServer.pas:543-547` | A WebSocket transport fits the existing seam; browsers need a relay and a proxy for the master list (D14). Rooms can be segregated by revision without server changes (D15). |
| F9 | Scripts call 493 game methods registered by address. The PascalScript fork calls them with CPU-specific assembly and stops with `{$fatal}` on unknown CPUs. It also contains an RTTI-based call path (`InvokeCall.inc`), which the game disables on Delphi as "unstable". Free Pascal trunk has an RTTI call implementation for WebAssembly, dated 2025. | `src/scripting/KM_Scripting.pas`; fork `Source/uPSRuntime.pas`, `Source/PS_KMR.inc`; trunk `packages/rtl-objpas/src/wasm32/invoke.inc` | A ready-made path may exist; a generated fallback is straightforward because the parameter types are few (D13). |
| F10 | Audio uses OpenAL (21 functions) for effects, the BASS DLL (11 functions) for music, and the vorbisfile DLL to decode OGG script sounds. | `src/media/KM_Sound.pas`, `src/media/KM_Music.pas` | Small surfaces; replace the libraries, keep the game's audio logic (D12). |
| F11 | Files are read and written with the ordinary runtime file API at roughly 700 call sites, all relative to `ExeDir`. There is no abstraction layer. | grep counts: `FileExists` 118, `SaveToFile` 132, `LoadFromFile` 114, `ForceDirectories` 53, `ExeDir` 146 | The file API must keep working as is; the browser side provides the file system underneath (D10). |
| F12 | Multiplayer is lockstep with a random-number check every tick. Simulation code uses floating point (`Round` 261, `Ceil` 43, `Trunc` 36, `Frac` 23, `Sqrt` 17, `Power` 11). The Delphi build forces the x87 control word to `$133F` (64-bit mantissa) every tick. Streams have a `Write(Extended)` overload. There are no explicit packing directives for sets, enums or records. | `src/game/gip/KM_GameInputProcess_Multi.pas:449`, `src/KM_Main.pas:589`, `src/common/KM_CommonClasses.pas:75` | Whether a Free Pascal build computes the same results and reads the same files as the official Delphi build is unknown (T2, T5, R4). |
| F13 | The game data is not in this repository: sprite packs, sounds and music come from an installed copy; maps and campaigns live in a separate repository. The installer refuses to run without the original game. | `.gitignore`, `Installer/Translations.iss:3` | Asset delivery must not depend on hosting the original game's files (D11, R6). |
| F14 | Sprite packs (`.rxx`) are bin-packed into atlases at every start. A prebuilt-atlas format (`.rxa`) can be loaded directly and written by existing code. | `src/res/KM_ResSprites.pas:841, 928`, `src/res/KM_ResSpritesEdit.pas:717` | Atlases can be built once in the browser and cached. |
| F15 | `Utils/Runner` runs the simulation with rendering and sound off and a nil render control, but it is a forms application. The fork has no CI, no tags and only an `origin` remote. | `Utils/Runner/Unit_Runner.pas:162-190` | A headless console program is the first build target; scaffolding comes first (P0). |
| F16 | This machine has Docker (the shared host daemon) and no Free Pascal, Node or Python. | `command -v` | All builds run in Docker images built from a build context. |
| F17 | A static scan finds no newer Delphi syntax beyond inline variables that Free Pascal lacks (no multi-line strings, conditional expressions, digit separators or attributes). Library facilities to check: `TProc`/`TFunc` (33 sites), `TDirectory`/`TFile`/`TPath` (27), `TEncoding` (19), `TMonitor` (13), `TRegEx` (5), `System.Hash` (4), `TFormatSettings.Create` (4). Trunk carries a Delphi-compatibility package with `system.ioutils`, `system.hash`, `system.regularexpressions`, `system.diagnostics`; `TMonitor` and `TFormatSettings.Create(name)` are in the trunk runtime; `TProc` was not located. | grep counts; trunk `packages/vcl-compat/src`, `rtl/inc/objpash.inc`, `rtl/objpas/sysutils/sysinth.inc` | Known work for P1; the compiler will find more. |
| F18 | Platform conditionals come as Windows/Unix pairs (about 75 Unix sites). WebAssembly defines neither. 53 of the Unix sites only add `LCLIntf` or `LCLType` to a `uses` clause. | grep of `{$IFDEF Unix}` | Defining `UNIX` for game units in the web build selects the right branches with no per-site edit (D3). |
| F19 | With rendering switched off, sprite packs are not loaded and the renderer accepts a nil control. `TKMGameApp` still builds the menu and UI objects. | `src/res/KM_ResSprites.pas:789-790, 856-857`, `src/render/KM_Render.pas:100`, `src/KM_GameApp.pas:185-246` | The headless build compiles nearly the whole game and may run from repository data plus maps. |
| F20 | A sprite with a team colour is drawn as two quads from two different textures, and sprites are submitted in depth order. | `src/render/KM_RenderPool.pas:1195-1238` | Batches must hold several textures, or every unit costs two draw calls (D9). |
| F21 | Sound uses a fixed pool of 32 sources and buffers; the only state read back is "still playing". Distance model is linear and clamped. | `src/media/KM_Sound.pas:12, 31, 246, 525, 669-671` | Maps directly onto Web Audio; no round trip to the page is needed (D12). |
| F22 | The client builds its server poller together with a UDP scanner. The master server offers `serverquery.php`, `announcements.php`, `maps.php`, `serveradd.php`. | `src/net/KM_Networking.pas:273`, `src/net/KM_NetServerLocator.pas:112-151` | Three read-only endpoints to proxy; the scanner is replaced by a null object (D14). |
| F23 | The map scanner writes a `.mi` cache file beside each map and checksums every file of every multiplayer map. Settings live under the user's documents folder; on non-Delphi builds that is `GetUserDir`. The Lazarus project's unit paths are stale. | `src/mission/KM_Maps.pas:386-461`, `src/utils/io/KM_FileIO.pas:541-560`, `KaM_Remake.lpi` | Maps cannot be loaded lazily; map folders need a writable layer; build paths come from `KaM_Remake.dpr`. |
| F24 | Free Pascal trunk has defects that only a real run shows. On WebAssembly, failed file calls reported success, and `Rtti.Invoke` broke the compiler's own calling convention. Both are patched in the toolchain image. | `trials/T1.md`; `docker/toolchain/patches/0001`, `0002` | The port carries local runtime patches and re-checks them when the compiler pin moves (R1). |
| F25 | On WebAssembly, faults are not exceptions: integer division by zero and abstract calls trap, and a nil read returns 0. PascalScript's interpreter handles a script's division by zero by catching the exception. | `trials/T1.md`; `src/ext/pascalscript_submodule/Source/uPSRuntime.pas:4679, 5370, 6388` | Explicit checks where a fault was relied on (P2.7; `DESIGN.md` 12). |
| F26 | The runtime lacks `TProc`/`TFunc`, a working `TMonitor`, and any Unicode manager; `TRegEx` needs host functions. The rest of the Delphi-compatibility package works on WebAssembly. Delphi mode needs no switch for anonymous procedures. | `trials/T1.md` | `KM_DelphiCompat`, unit `fpwidestring` with UTF-8, and a decision on the five `TRegEx` sites (P1.3). |
| F27 | The native x86-64 Linux compiler carries float constants in 80-bit precision: `0.1 + 0.2` differs from the WebAssembly result in the last bit. `Power` differs in the last bit too. | `trials/T1.md` (`c.float.double-add`, `c.float.power`) | Confirms that the comparison baseline of T3 must have 64-bit `Extended`; `Power` is a candidate cause for T5. |

---

## 3. Decisions

Each decision names what was chosen, why, what was rejected, the trial that proves it, and what happens if the trial fails.

### D1. Compiler: Free Pascal trunk, pinned, built from source

- **Chosen.** One pinned trunk commit (start with `37918075fb`, the 2026-11-24 snapshot) built in a Docker image for two targets: `x86_64-linux` and `wasm32-wasip1`. The runtime library and packages are rebuilt with our switches. Internal assembler and linker.
- **Why.** It is the only Pascal compiler that produces WebAssembly from this code. The daily snapshot tarballs move every day and are built with a different exception mode (`-CTbfexceptions`), and the runtime must be built with the same mode as the game.
- **Rejected.** Delphi (no WebAssembly target). pas2js (cannot express this code's pointer and record memory model). Rewriting in another language (227,000 lines).
- **Proven by.** T0, T1, T2, T3.
- **If it fails.** Move the pin, reduce the failure to a small test case and report it. An unresolved blocker ends the project at G1 (see R1).

### D2. Three build flavours, one variable changed at a time

- **Chosen.** (a) native headless simulation; (b) native windowed build on a small SDL2 host, first with the legacy renderer, then with the new one; (c) WebAssembly in Node, then in the browser.
- **Why.** Each step isolates one class of fault: compiler front end, platform layer, renderer, WebAssembly code generation, browser. Native builds can be debugged with ordinary tools; WebAssembly debugging is still weak.
- **Rejected.** Reviving the Lazarus desktop client as the native reference: it would mean porting 2,253 lines of forms that the web build discards.

### D3. Changing the Pascal source

- **Chosen.** Change whatever has to change, through the mechanism that touches the fewest existing lines, so merging from upstream stays possible. In order of preference:
  1. **Stand-in units** with the same name as a framework or third-party unit, pinned in the web project file: `Forms`, `Controls`, `Graphics`, `Dialogs`, `ExtCtrls`, `Clipbrd`, `LCLType`, `LCLIntf`, `Mouse`, `OpenGLContext`, `FileUtil`, `LazFileUtils`, `LazUTF8`, `dglOpenGL`, `OpenAL`, `Bass`, `VorbisFile`, `Codec`. Game files that use them compile unchanged.
  2. **`UNIX` defined for game units in the web build**, by one line in `KaM_Remake.inc`. The code's platform conditionals come as Windows/Unix pairs and WebAssembly is neither; the Unix branches are the ones written for the units the stand-ins replace (F18).
  3. **Whole-unit replacement by include** for first-party platform units: the original body is wrapped in `{$IFDEF KMR_WEB} {$I …web.inc} {$ELSE} … {$ENDIF}`, three added lines. Used for `KM_Main`, `KM_RenderControl`, `KM_System`, `KromOGLUtils`.
  4. **Small `{$IFDEF KMR_WEB}` blocks** where a unit needs a different line or two (net client selection, worker thread, scanners, music).
  5. **New code** under `src/web/`.
- Inline variables are converted by hand with explicit types, in a commit series the fork carries permanently. Nothing is asked of upstream. After each upstream merge a lint step lists the new ones and they are converted as part of that merge.
- **Why.** Upstream is active (last commit 2026-11-09). Every edited line is a future merge conflict. The owner confirmed on 2026-11-25 that the fork keeps merging from upstream.
- **Rejected.** An automatic source rewriter for inline variables: most of the 145 rely on type inference, which needs a full type checker. Patching the compiler to accept them: an unmaintained compiler fork is a worse dependency.
- **Proven by.** T2.
- **Detail.** `DESIGN.md` sections 1 and 2.

### D4. Module shape: a library with exports

- **Chosen.** `library` with exported functions. The host calls `_initialize`, then `kmr_init`, then `kmr_frame` on every frame.
- **Why.** A `program` runs to completion and finalises its units; the game must stay alive between calls.
- **Proven by.** T1a. **Confirmed 2026-11-26**, with the rule that every export is declared in the library's own source file.
- **If it fails.** Use a `program` whose main body ends in a host call that unwinds the stack without running finalisation.

### D5. Exceptions: native WebAssembly exceptions, current standard

- **Chosen.** `-CTwasmexceptions`. This sets the browser floor: Chrome/Edge 137, Firefox 131, Safari 18.4.
- **Why.** The code relies on `try/except`. The portable mode (`-CTbfexceptions`) adds a check after every call.
- **Proven by.** T1b, which also measures the three modes against each other. **Confirmed 2026-11-26:** the two native modes cost the same; the portable mode is slower and cannot deliver an escaping exception to the host.
- **No fallback** (decided after T1). Firefox deprecates the older proposal (`-CTlegacyexceptions`), and the portable mode (`-CTbfexceptions`) returns wrong values after an exception escapes. Chromium, Firefox and WebKit all run the chosen mode.

### D6. No threads in version 1

- **Chosen.** Target `wasip1`. The seven thread uses run inline: `NO_ASYNC_LOAD` for sprites; `TKMWorkerThread.QueueWork` executes immediately; scanners run to completion when started; log cleanup runs once at start.
- **Why.** Free Pascal's WebAssembly threads are young, and threads in browsers need shared memory with special HTTP headers. Nothing in the game needs them for correctness.
- **Proven by.** T2, T3 (autosave duration).
- **If autosaves cause a visible hitch.** Hand the raw save bytes to the browser's `CompressionStream` and write the file when it finishes.
- **Applied 2026-12-24 (T7f, P6.4), in another form.** An autosave of the heaviest save held the picture for half a second, nine tenths of it compression. The save is now written uncompressed, and a second worker compresses it with the game's own code beside the game (DESIGN.md 6.3). Not `CompressionStream`: its bytes differ between browsers, and multiplayer compares whole save files. The game itself still runs without threads.

### D7. The game runs in a Web Worker and draws to an OffscreenCanvas

- **Chosen.** The page's main thread is a thin shell: canvas element, input capture, audio output, dialogs, asset download. The WebAssembly module runs in one dedicated worker.
- **Why.**
  1. Hidden tabs. Browsers stop animation frames and slow main-thread timers to about once a second in hidden tabs. In a lockstep game that stalls every other player whenever one player switches tabs. Worker timers are expected to keep running (assumption, T7a).
  2. Long synchronous work (first load, mission load, save) does not freeze the page.
  3. Synchronous HTTP requests are allowed in workers, which makes on-demand file loading possible underneath a synchronous file API.
- **Cost.** Audio, cursor, clipboard, fullscreen and dialogs go through messages. Queries that need an immediate answer (is this sound still playing?) are answered from bookkeeping kept in the worker.
- **Rejected.** Main thread only: simpler, but item 1 breaks multiplayer in normal use.
- **Proven by.** T7, T7a.
- **Confirmed 2026-12-24 (T7a)** in Chromium and Firefox: hidden for ten minutes under the heaviest save, the worker kept 39 to 42 calls a second and the WebSocket stayed open. Chrome can still freeze a hidden, silent tab with heavy computing after five minutes when its Energy Saver is on, and an open WebSocket is not among the published exceptions (T7.md). The fallback below is kept for that case (P7.6).
- **If hidden-tab ticking fails in a browser.** Keep a silent audio stream alive (audible tabs are not throttled); if that fails too, document the limitation for that browser.

### D8. Platform layer: a web variant of `KM_Main` replaces the forms

- **Chosen.** A web variant of `KM_Main`, included by the original unit (D3 item 3), provides the `gMain` members the game uses (16 files reference `gMain`), including a stand-in `FormMain` with the nine members game code touches (`ControlsReset`, `GameStarted`, `GameEnded`, `SetExportGameStats`, `SetMySpecHandIndex`, `SetEntitySelected`, `SuppressAltForMenu`, `Defocus`, `RenderArea`). The tick and render scheduling is ported from `DoIdle`. The host delivers input as Windows virtual-key codes, which is what the game's key settings use.
- **Proven by.** P3 exit criteria, T6, T7.

### D9. Rendering: an OpenGL 1.x compatibility layer in Pascal on the WebGL2 feature set

- **Chosen.** Keep all 756 call sites. A new unit implements the functions the game uses on top of OpenGL ES 3.0 features only, and is presented to the web build under the unit name `dglOpenGL`. It batches immediate-mode geometry into vertex buffers and draws with one small shader. Appendix B lists every feature and its treatment. The layer has two back ends: native (real OpenGL, for the SDL host) and browser (imported WebGL2 calls). Batches carry up to eight textures, and immediate-mode vertices are transformed to clip space on the processor, so neither a texture change nor a matrix change ends a batch (F20; `DESIGN.md` section 5).
- **Why.** The subset is small: single texturing, orthographic projection, no lighting. A layer changes no game files, can be compared pixel by pixel against the legacy renderer in a native build, and keeps the fork mergeable.
- **Rejected.** Rewriting the renderer (large divergence from upstream, no reference to compare against until finished). Emulating in JavaScript (a boundary crossing per vertex).
- **Proven by.** T6 natively, T7f in the browser.
- **If batching is not enough.** Rewrite only the sprite submission in `TKMRenderPool` to hand quads straight to the batcher. The rest stays on the layer.
- **Measured 2026-12-24 (T7f).** Ordinary views leave ample time at 60 frames a second. The view of a whole 256 × 256 map does not, and there the fallback above would not be enough: a frame sends 7.9 MB of vertex data, two thirds of it the terrain's. If that view has to be faster, less data has to be sent (`trials/G2.md`).

### D10. Files: WASI file API over our own virtual file system

- **Chosen.** Because the target is `wasip1`, the runtime's file functions work unchanged and arrive at the host as WASI calls. The host implements those calls in TypeScript over a virtual file system that is:
  - case-insensitive and tolerant of backslashes (the code and community content assume Windows);
  - a read-only base built from asset packs (D11), with files that can be fetched on first open;
  - a writable overlay for `Saves`, `SavesMP`, settings, logs, downloaded maps and generated atlases, persisted to IndexedDB shortly after each file is closed and on page hide.
- **Why.** Roughly 700 call sites stay untouched. IndexedDB works without HTTPS, which keeps development over the private network simple.
- **Rejected.** An off-the-shelf WASI library: the file system semantics above are exactly the part we need to own. The origin private file system: needs a secure context and adds nothing we need yet.
- **Proven by.** T1f, T7d, T7e. **T1f confirmed 2026-11-26**, with toolchain patches 0001 and 0003.

### D11. Assets: one pack format, two interchangeable sources

- **Chosen.** A build tool turns a KaM Remake installation into content-addressed packs plus a manifest of paths and hashes. Groups: `core` (definitions, texts, fonts, menu sprites), `game` (unit, house, tree and tile sprites, sound effects), per-locale speech, `maps` (maps, tutorials and campaigns, packed whole because the map scanner checksums every file: F23), music streamed and never preloaded, and only speech and briefing audio fetched on demand. The browser can obtain the same packs from either:
  - (a) a URL, or
  - (b) the player's own KaM Remake installation folder, read in the browser and checked against the published hash manifest.
- **Cut finer since P8.2** (2026-12-25): 38 packs instead of the first five. The menu waits for four of them, 9 MB with the program; the others come while the game runs (`DESIGN.md` 7.2, `trials/downloads.md`).
- The public site hosts code and hash manifests only, and uses (b) by default. Source (a) is for development and for any deployment that has permission to host the data.
- Sprite atlases are made in the browser at every start. Storing them, as first planned, would have saved little; making them has become quicker instead (2026-12-26, `DESIGN.md` 7.4).
- **Why.** The hosting question (R6) becomes a deployment setting, not an architectural fork.
- **Proven by.** T0 (sizes), T7d, T7g.

### D12. Audio: keep the game's logic, replace the libraries

- **Chosen.**
  - Effects: a stand-in `OpenAL` unit with the 21 functions used. The worker keeps source and buffer tables; the main thread plays through Web Audio.
  - OGG script sounds: the bytes go to the main thread and are decoded by the browser.
  - Music: a stand-in `Bass` unit drives an audio element on the main thread, streaming from the asset source.
  - Video: none.
- **Proven by.** T7c (latency, simultaneous sources, OGG decoding in Safari).
- **If Safari cannot decode OGG Vorbis.** Ship a small Vorbis decoder for that browser only.
- **Changed 2026-12-22 (P6.3).** No browser decodes the game's music, which is MP2: neither Web Audio nor media elements, in Chromium and Firefox. So the page decodes MP2 itself, in a worker, and plays it through Web Audio in one-second chunks, instead of an audio element (DESIGN.md 8.2). This works for both sources of 7.3, including the player's own files.
- **Checked 2026-12-24 (P6.2).** Chromium, Firefox and Playwright's WebKit decode every OGG file of the release. Apple's Safari does from version 18.4, the floor of D5, on macOS 15.4 and iOS 18.4 or later. The fallback is left for Safari on an older macOS, and decided in P8.1.

### D13. Scripting: PascalScript's RTTI call path on Free Pascal's WebAssembly `Rtti.Invoke`

- **Chosen.** Build PascalScript with `USEINVOKECALL` so calls go through `InvokeCall.inc` and Free Pascal's `Rtti.Invoke`.
- **Why.** Both halves already exist. Nothing has to be generated or maintained.
- **Fallback, designed now.** A generator reads the 493 declarations in `KM_Scripting.pas`, groups them by parameter shape, and emits one typed call per shape into a `wasm.inc` that slots in beside the fork's `x86.inc` and `x64.inc`. The type vocabulary is small (integers, booleans, singles, strings, enums, sets, a few records and arrays; 13 declarations have `var` or `out` parameters), so the generator is small.
- **Proven by.** T1d (early signal), T4 (full corpus). **T1d 2026-11-26:** `Rtti.Invoke` failed as shipped and passes every check with toolchain patch 0002, so it stays the first choice. **T2 2026-12-03:** `InvokeCall.inc` has a Free Pascal version of its own (PascalScript patch 0004). It calls the function call manager behind `Rtti.Invoke` directly, without `TValue`: through `TValue`, a scripted map spent over a third of its WebAssembly time on record bookkeeping. Records, static arrays and large sets come back through a buffer of a stand-in type, since Free Pascal cannot look up declared types as Delphi does.
- **The other direction (found in P1.9).** The game also calls into scripts: event handlers and console commands, through a method pointer that lands in the fork's CPU-specific `MyAllMethodsHandler`. Free Pascal builds compile that empty on 64-bit targets, and WebAssembly cannot have it. Chosen: a portable entry `PSCallScriptMethod` in the fork (patch `src/web/patches/pascalscript/0003`) that mirrors `MyAllMethodsHandler2` and takes arguments as pointers; the game's three call sites use it under Free Pascal. Checked by T2 (scripted fixtures) and T4.

### D14. Networking: WebSocket transport, relay to existing servers

- **Chosen.**
  - Client: `TKMNetClientWS`, a third implementation beside the Overbyte and LNet ones, using a WebSocket inside the worker.
  - Relay: a small Go service. `wss://relay/connect?host=…&port=…` opens a TCP connection to that server and pipes bytes both ways. It only connects to servers on the master server's current list plus configured extras, and rate-limits per client.
  - Master list: the same service proxies the master server's HTTP queries (the master server is plain HTTP; an HTTPS page cannot call it directly).
  - LAN discovery and "Start local server" are removed from the web menus.
- **Why.** Every existing dedicated server becomes reachable with no change on their side.
- **Rejected for now.** WebSocket support inside the dedicated server: needs every operator to upgrade. Worth adding later for self-hosted servers.
- **Proven by.** T8.

### D15. Playing with native clients is a goal, decided by evidence

- **Chosen.** Browser-to-browser play ships regardless. Browser-to-native play is enabled only if T5 shows zero divergences. If it does not and the causes are not cheap to fix, the web build reports a distinct game revision, which makes servers place web players in their own rooms (F8).
- **Proven by.** T5, T8.

### D16. Base revision

- **Chosen.** Development happens on the fork's `master`, tracking upstream. Web releases are cut from the upstream commit that matches each public KaM Remake release, so revision, protocol and data checks line up with what players run.

### D17. Host-side languages and tools

- **Chosen.** TypeScript bundled with esbuild for the shell, worker and tools. Go for the relay. Playwright for browser tests. Node 25 or later for headless WebAssembly tests, running the same WASI layer as the browser.

### D18. Blocking calls and dialogs

- **Chosen.** Nothing in the web build blocks. Message boxes become page notices. The two dialogs whose answer is used are handled individually: exit confirmation becomes the browser's leave-page prompt; "replay failed, continue?" becomes an in-game popup. `Sleep` returns immediately (every remaining call site is thread coordination that no longer exists).

### D19. Memory limits

- **Chosen.** 32-bit WebAssembly with explicit stack (16 MiB) and maximum memory settings. Target peak below 1.5 GB inside the module. Sprite source data is released once atlases are uploaded. Interpolated animation sprites are off by default.
- **Proven by.** T3, T7g.

### D20. Deployment

- **Chosen.** Development: images built with `docker build` from a build context, test server published on a port and reached over the private network. Production: static files and the relay behind TLS. The menu carries a link to the exact source revision (AGPL-3.0).

---

## 4. Target architecture

```
Browser tab
├─ Main thread: "shell" (TypeScript)
│    canvas element ── handed to the worker as an OffscreenCanvas
│    input capture: keyboard, mouse, wheel, paste
│    audio: Web Audio for effects, audio element for music
│    page UI: loading screen, notices, import and export of files
│    asset manager: download or import, cache in IndexedDB
│                       ▲
│                       │ messages
│                       ▼
└─ Worker: "game"
     kmr.wasm = game code + in-game UI + GL compatibility layer + PascalScript
     imports   gl.*     → WebGL2 on the OffscreenCanvas
               wasi.*   → virtual file system (asset packs + writable overlay)
               net.*    → WebSocket, fetch
               audio.*, sys.* → messages to the shell
     frame driver: animation frames when visible, a timer when hidden

Servers
├─ Static host: site, kmr.wasm, hash manifests (asset packs only where permitted)
├─ Relay (Go): /connect → TCP to allow-listed dedicated servers
│              /master  → master.kamremake.com
└─ Existing KaM Remake dedicated servers and master server, unchanged
```

The boundary between the module and its host is one interface, sketched in Appendix A. The native SDL host (D2) implements the same interface, so the platform layer and renderer are exercised natively before any browser work.

---

## 5. Trials and gates

Pass criteria marked "proposed" are starting values to confirm in P0 against a chosen reference machine.

### T0. Toolchain image and inputs

**Status 2026-11-26:** toolchain part passed; game data not yet supplied. Report: `trials/T0.md`.

- **Question.** Can the pinned compiler be built reproducibly here for both targets, and do we have the game data?
- **Method.** Dockerfile: bootstrap with the latest stable Free Pascal, build trunk at the pinned commit for `x86_64-linux`, then cross-install `wasm32-wasip1` with the runtime compiled for the chosen exception mode. Add Node 25+, wabt, Binaryen, Mesa software OpenGL, Xvfb, SDL2. Compile and run a hello-world for both targets. Obtain a full KaM Remake installation of the base release and record the size of each data folder.
- **Pass.** The image builds from scratch twice with the same compiler version string; hello-world runs natively and in Node.
- **If it fails.** Try the daily snapshot tarball to tell "our build recipe" from "trunk is broken today"; move the pin.

### T1. Language and runtime smoke test on WebAssembly

**Status 2026-11-26:** passed in Node, in Edge 158 and Firefox 160 by hand, and headless in Chromium 159, Firefox 159 and WebKit 27.2 (standing in for Safari), with three local runtime patches. Gate G0 passed. Report: `trials/T1.md`.

One small Pascal library, run in Node, Chrome, Firefox and Safari.

| Item | What it checks | Decision |
|---|---|---|
| a | Library with exports; unit initialisation through `_initialize`; calls after initialisation | D4 |
| b | Raise through five frames, `try/finally` order, an exception escaping an export; cost of the three exception modes on a call-heavy loop | D5 |
| c | Delphi-mode features the game uses: generic collections, anonymous procedures and `TProc<T>` (and which mode switches they need), advanced records, 64-bit integers, sets over 32 elements, string conversions, `Format` | D1 |
| d | `Rtti.Invoke` on a method taking Integer, Single, Extended, AnsiString, UnicodeString, enum, set, small record, dynamic array, open array and a `var` parameter; returning a string and a record | D13 |
| e | zlib inflate and deflate of 50 MB; PNG decode with the bundled image package | D10, D11 |
| f | `FileExists`, `FindFirst`, `TFileStream`, `ForceDirectories`, `RenameFile`, `DeleteFile` over our WASI layer, with mixed case and backslashes | D10 |
| g | Passing strings as pointer and length; memory growth invalidating host-side views | Appendix A |
| h | Output still runs after `wasm-opt -O3` | T3 |

- **Pass.** Every item on all four engines. Outputs: the exception mode, the list of WASI calls the runtime imports, the mode switches needed.
- **If an item fails.** a: D4 fallback. b: D5 fallback order. d: the D13 fallback becomes the primary. e: decompress in the host with the browser's `DecompressionStream`.

### T2. Free Pascal-clean headless simulation, native

**Status 2026-12-19: passed.** Report: `trials/T2.md`.

- **Questions.** How much does trunk Free Pascal reject beyond inline variables? Does the simulation run correctly under it? Can it start without the sprite packs? Does it read files written by the official build?
- **Method.**
  1. Convert the 145 inline variables. (T1c showed no mode switch is needed.)
  2. Create the stand-in framework units (types and no-op calls at this stage).
  3. New console program `Utils/HeadlessSim`, modelled on `Utils/Runner/Unit_Runner.pas:162-190`: rendering and sound off, nil render control. It loads a save or replay, runs N ticks, and writes the random-number check value and `GetCurrectTickSaveCRC` (`src/game/KM_Game.pas:1983`) every 100 ticks.
  4. Checkpoint after the first full compile attempt: sort the remaining errors by category. A category with no known fix is the signal to stop and re-plan.
  5. Layout check: load saves, replays and maps written by the official Windows build. A mismatch in set, enum, record or `Extended` layout shows up as a load failure.
- **Pass.** Builds with no simulation code stubbed out. Loads an official save and an official replay. Runs 36,000 ticks (one game hour) of an 8-player AI skirmish without an exception. Two runs give identical check logs.
- **If it fails.** Layout mismatch: add packing directives under Free Pascal in `KaM_Remake.inc`; for 10-byte `Extended` values in files, add a reader that converts them. Sprite packs required to start: note it, and keep asset-dependent tests off public CI.

### T3. The simulation on WebAssembly

**Status 2026-12-19: passed.** Criterion set by the owner: parity with the official PC build (on the reference device within 1.5 times the official build on the same game); script handling does not change (since 2026-12-25 the browser version may run scripts by a faster route with the same results, `trials/heavy-scripts.md`). Replaying the PC's own hour of the heaviest fixture, the reference phone took 1.35 times as long per tick. Report: `trials/T3.md`.

- **Method.** The same `HeadlessSim` source compiled for `wasm32-wasip1`, run in Node through our WASI layer, on 5 fixtures including the heaviest available late-game replay.
- **Reference build.** On x86-64 Linux, Free Pascal's `Extended` is an 80-bit type; on WebAssembly it is 64-bit, as it is in 64-bit Delphi. Build the comparison baseline for a target where it is also 64-bit (cross-compile `HeadlessSim` for Win64 and run it under Wine, or for AArch64 under emulation). Keep the plain Linux build too: any difference between the two baselines marks code whose result depends on extended precision, which is an early read on T5.
- **Measure.** Check logs against the native Free Pascal run; tick time (mean and 95th percentile); peak memory; module size raw and compressed; mission load time; autosave duration; effect of `wasm-opt`; deepest recursion without a trap.
- **Pass (proposed).** Logs identical to native on all fixtures. On the heaviest fixture: mean tick ≤ 6 ms, 95th percentile ≤ 12 ms (a tick must fit in a 16.7 ms frame next to rendering). Peak memory ≤ 1.5 GB. Mission load ≤ 2× native.
- **If it fails.** Divergence: find the first differing tick with the existing random-number logging (`src/game/misc/KM_RandomChecks.pas`), fix or report. Speed up to 2× over budget: profile, optimisation switches, `wasm-opt`, targeted fixes. More than 3× over budget with no fix in sight: G1 fails.

### T4. Scripts on WebAssembly

**Status 2026-12-20: passed.** 410 of 411 scripted missions and all 493 script functions agree on both targets. Report: `trials/T4.md`. Gate G1: go (`trials/G1.md`).

- **Method.** Build PascalScript with `USEINVOKECALL` natively first, then for WebAssembly. Corpus: every map with a script in the public maps repository, plus campaign scripts. For each: compile, run 6,000 ticks headless, compare check logs native against WebAssembly. Add a generated test that calls each of the 493 API methods once with representative arguments and compares results.
- **Pass.** Identical compile results and check logs across the corpus; no invocation errors.
- **If it fails.** Build the D13 fallback and rerun.

### T5. Parity with the official Windows build (starts after T2; does not block G1 or G2)

- **Method.** At least 30 replays recorded by the official release of the base revision: single-player and multiplayer, 2 to 8 players, with AI, with scripted maps, long games. Replays carry their own check values and the game reports the first mismatch (`src/game/gip/KM_GameInputProcess_Single.pas:66-69`). Play each in the native Free Pascal build and in the WebAssembly build.
- **Outcomes.**
  - A: both stay in sync → cross-play enabled.
  - B: native Free Pascal in sync, WebAssembly not → a code-generation or floating-point difference specific to WebAssembly; fix.
  - C: native Free Pascal out of sync → compiler-level differences (x87 extended precision if the official build is 32-bit, evaluation order, uninitialised values). Triage the first five causes. If each fix is local and does not alter behaviour for Delphi, fix; otherwise D15 fallback.
- **Pass for cross-play.** Zero mismatches over at least 50 hours of game time.

### T6. The GL compatibility layer, native

- **Precondition.** P3: the game boots to the menu and plays a mission in the native SDL host with the legacy renderer.
- **Method.** Implement the layer. Run the same build with the legacy renderer and with the layer. Capture twelve scenes with the existing frame capture (`TKMRender.SaveBufferToFile`, `src/render/KM_Render.pas:330`): main menu, lobby, campaign map, mission start, late game zoomed in, zoomed out fully, fog-of-war edge, a house under construction (the stencil and alpha-test path, `src/render/KM_RenderPool.pas:1268-1341`), map editor with overlays, statistics charts, a text-heavy screen, a replay.
- **Pass (proposed).** At least 99.5% of pixels within ±2/255 per channel in every scene, remaining differences explained (line rasterisation). Heaviest scene: ≤ 300 draw calls and ≤ 4 ms of processor time in the layer.
- **If it fails.** Fidelity: fix the layer. Draw calls: D9 fallback for the sprite path.

### T7. Browser vertical slice

- **Method.** Worker, OffscreenCanvas, WebGL2 back end, WASI file system, asset loading, input. Reach the main menu, start a mission, play. The owner plays a campaign mission by hand from the menu to the victory screen there (moved from P3.8 on 2026-12-20, where it was reached through the storehouse cheat).

| Item | Check | Pass |
|---|---|---|
| a | Tab hidden for 10 minutes | Worker timer keeps ≥ 20 Hz and the WebSocket stays open, in Chrome, Firefox and Safari |
| b | The game's default key bindings against browser-reserved shortcuts, in a window, in fullscreen, in fullscreen with keyboard lock (Chromium), and as an installed app | A web default keymap with no unreachable action |
| c | Effect latency through messages; 32 simultaneous sources; OGG decoding | < 50 ms; no dropouts; decodes in all three or the D12 fallback is scheduled |
| d | 1 GB in IndexedDB; survives restart; eviction behaviour | Works in Chrome and Firefox; Safari behaviour documented |
| e | On-demand file through a synchronous request from the worker | Works in all three |
| f | Heaviest save at 1080p on the reference laptop | ≥ 55 frames per second average; no frame over 50 ms during autosave |
| g | First-run and repeat-run load time; peak tab memory | Recorded; tab ≤ 2 GB |
| h | Touch on the reference device, folded and unfolded: tap, long press, two-finger scroll, pinch, on-screen keyboard | A campaign mission played by touch alone in Chrome on the Fold7 |

- **Pass.** All items in Chrome and Firefox (h in Chrome on the Fold7). Safari must pass a, e and f; c and d may pass with a documented workaround.

### T8. Multiplayer through the relay

- **Method.** The relay; a dedicated server in Docker (the server already builds with Free Pascal); two browser clients: lobby, chat, map transfer, a 30-minute game, reconnect after a dropped WebSocket, one player tabbed away for five minutes. Then a public server through the allow-list. If T5 ended in outcome A: a browser client and a native Windows client in one room for 30 minutes.
- **Also check.** How the server treats several clients from the relay's single address; added round-trip time; that revision segregation works if D15 needs it.
- **Pass.** No desync; reconnect works; a hidden-tab player does not stall the others.

### Gates

| Gate | After | Question | If no |
|---|---|---|---|
| G0 | T0, T1 | Does the toolchain work at all on the features this code needs? | Apply the listed fallbacks; if none hold, stop. |
| G1 | T2, T3, T4 | Is the simulation, with scripts, correct and fast enough on WebAssembly? | Stop. Nothing browser-specific has been built. Contingency in R1. |
| G2 | T6, T7 | Is it playable in a browser at the target frame rate? | Apply D9 fallback; re-measure. |
| G3 | T5, T8 | Which multiplayer mode ships: cross-play or web-only rooms? | Web-only rooms. |

---

## 6. Phases

### P0. Setup

- Add the `upstream` remote; identify and tag the upstream commit of the base release.
- Toolchain image (T0).
- CI skeleton: inline-variable lint, native headless build, WebAssembly build.
- Collect the game data and the T5 replays (section 9).
- Choose the reference machine and confirm the proposed pass criteria.
- **Exit.** T0 passed; a hello-world for both targets builds in CI.

### P1. Free Pascal compatibility and the headless simulation → T2

- Inline-variable conversion as its own commit series.
- Mode switches and other front-end fixes in `KaM_Remake.inc`.
- Stand-in framework units, first cut.
- `Utils/HeadlessSim`.
- Guard or stub Windows-only code that the simulation reaches (for example the x86 assembly in `src/utils/KM_CommonShellUtils.pas:80-93`).
- **Exit.** T2 passed. T5 can start.

### P2. Simulation and scripting on WebAssembly → T1, T3, T4 → G1

- T1 runs at the start of this phase (it needs only T0, and can overlap P1).
- The WASI layer and virtual file system, minimum needed for Node.
- WebAssembly build of `HeadlessSim`; fixture runner comparing check logs.
- PascalScript on the RTTI path, or the fallback generator.
- **Exit.** G1.

### P3. Platform layer on the native SDL host

- `KM_Main` web variant: the `gMain` surface, frame scheduling from `DoIdle`, resize, focus.
- Pascal side of the host interface (Appendix A); SDL2 implementation of it.
- Stand-in units completed: timers driven by the frame loop, clipboard, cursors, dialogs, key state.
- Web variant of `KM_RenderControl`.
- Thread uses made inline (D6).
- **Exit.** The native SDL build boots to the menu and plays a mission with the legacy renderer, with no code from `src/forms` or the desktop framework linked.

### P4. GL compatibility layer → T6

- Batcher, matrix stacks, state groups, shader, texture upload conversions, line and point expansion, stipple, clip, vertex-array path for terrain, stubs (Appendix B).
- Scene capture harness and image comparison in CI under software OpenGL.
- **Exit.** T6 passed.

### P5. Browser host → T7 → G2

- Shell and worker; canvas transfer; frame driver with visible and hidden modes.
- WebGL2 back end for the layer.
- Asset pack tool, manifest, download and local-import sources, IndexedDB cache.
- File system overlay persistence.
- Input mapping, focus handling, fullscreen.
- **Exit.** G2.

### P6. Single-player completeness

- Sound effects, speech, music.
- Save and settings persistence; export and import of saves, replays and maps.
- Quicker making of the atlases; loading screens with progress.
- Cursors, notices, the two reworked dialogs, locale and fonts, time zone offset.
- Map editor; replays; campaigns end to end.
- Crash report: message, host stack trace, log tail, offered as a download.
- **Exit.** A full campaign mission, a skirmish, a replay and a map-editor session each complete in Chrome and Firefox; a soak test of 3 hours shows no memory growth trend.

### P7. Multiplayer → T8, T5 result → G3

- `TKMNetClientWS`; HTTP client over fetch.
- Relay with allow-list, limits and master proxy; deployment.
- Menu changes (no LAN, no local server); server list; lobby file transfer.
- Hidden-tab behaviour and reconnection.
- Cross-play switch or revision segregation, per T5.
- **Exit.** G3.

### P8. Hardening and release

- Browser matrix and automated Playwright suite.
- Load-time and download-size work; compressed delivery.
- Web keymap from T7b; fullscreen and installed-app guidance.
- AGPL source link and build provenance; player-facing documentation for importing assets.
- Upstream sync runbook; release pipeline tied to upstream releases.
- **Exit.** Public release candidate.

**Order.** P0 → P1 → P2 → G1 → P3 → P4 → P5 → G2 → P6 and P7 → P8. T5 runs in the background from the end of P1. With a second person, P3 and P4 can start during P2, accepting that the work is discarded if G1 fails.

Each phase is broken into work packages in `WORK.md`.

---

## 7. Repository layout, build and CI

```
src/web/
  KaM_RemakeWeb.lpr      library entry point and exports
  KM_Main.web.inc        web variant of KM_Main, included by the original unit (same for
                         KM_RenderControl, KM_System, KromOGLUtils)
  KM_HostAPI.pas         host interface: imports on WebAssembly, SDL2 calls natively
  KM_HostSDL.pas         native host
  shim/                  stand-in units: Forms, Controls, Graphics, Dialogs, ExtCtrls, Clipbrd,
                         LCLType, LCLIntf, Mouse, OpenGLContext, FileUtil, LazFileUtils, LazUTF8,
                         dglOpenGL, OpenAL, Bass, VorbisFile, Codec; KM_DelphiCompat
  gl/                    compatibility layer and its two back ends
  net/                   KM_NetClientWS, KM_HTTPClientWeb
Utils/HeadlessSim/       console simulation runner
web/                     TypeScript: shell/, worker/, wasi/, assets/, audio/, input/, tools/
services/relay/          Go relay and master proxy
docker/                  toolchain image, dev server image
tests/                   fixture lists, golden images, Playwright specs
Docs/WebPort/            PLAN.md, DESIGN.md, WORK.md, trials/
```

- **Compile-time switches.** `KMR_WEB`, `KMR_HEADLESS`, `KMR_HOST_SDL`, plus the existing `NO_ASYNC_LOAD`. Full table in `DESIGN.md` section 1.2.
- **Builds.** `headless-native`, `headless-ref`, `headless-wasm`, `sdl-legacy`, `sdl-layer`, `web` (`DESIGN.md` section 1.1). All run inside the toolchain image.
- **CI.** Lint (no inline variables) → native headless build → WebAssembly build → fixture runs that need no copyrighted data → golden-image comparison under software OpenGL → browser tests. Tests that need the game data run on a private runner.
- **Trial reports.** Each trial ends with a short report in `Docs/WebPort/trials/` recording method, numbers, verdict and any decision changed.

---

## 8. Risks

| # | Risk | Found by | Response |
|---|---|---|---|
| R1 | Compiler bugs. The WebAssembly backend is unreleased and this is a large program. | T1 to T4 | Two runtime defects were found and patched locally in T1 (F24). Minimal test cases reported to the Free Pascal project (the backend is actively maintained: the RTTI call support is dated 2025); workarounds; move the pin. If a blocker cannot be worked around, the project stops at G1. The only alternative then is streaming the native build from a server, which costs server time per player. |
| R2 | The simulation is too slow in WebAssembly, especially with many AI players. | T3 | Optimisation switches, `wasm-opt`, profiling. Hard stop if more than 3× over budget. |
| R3 | Upstream keeps adding syntax Free Pascal rejects. | Lint, every merge | Convert on merge. This is a permanent cost of the fork; nothing is asked of upstream. |
| R4 | Free Pascal and Delphi builds differ in results or file layouts, so official saves do not load or cross-play desyncs. | T2 step 5, T5 | Packing directives, value converters, local fixes; otherwise web-only rooms (D15). |
| R5 | Hidden-tab throttling stalls multiplayer. | T7a | Timer in the worker (enough in Chromium and Firefox, T7a); silent-audio keepalive for Chrome's Energy Saver, to be tried in P7.6; documented limitation per browser. |
| R6 | Rights to the original game's assets. | Section 9 | Player-supplied assets by default (D11). Hosting them would need the rights holder's permission. |
| R7 | The compatibility layer cannot batch well enough. | T6, T7f | Seen only in the view of a whole large map (T7f). Sending less vertex data (`trials/G2.md`); direct batcher submission for sprites (D9). |
| R8 | Browser shortcuts collide with game controls (function keys, Ctrl combinations, Escape in fullscreen). | T7b | Settled in T7b: no action is unreachable. The browser keeps F11, F12 and reloading; keyboard lock in fullscreen on Chromium; installed-app mode (P8.3). |
| R9 | Memory: 4 GB address space, sprite data held in memory. | T3, T7g | Release source data after upload; interpolation off. |
| R10 | Safari gaps: OGG decoding, storage quotas, OffscreenCanvas defects. The owner has no Safari, so its engine is tested as WebKit on Linux through Playwright, which is not Apple's build. | T7, P8.1 | Safari is a second tier with documented workarounds; a run in Apple's Safari, on a Mac or a remote-browser service, before release. |
| R11 | Relay: every web player appears from one address; the relay could be abused as a proxy. | T8 | Allow-list from the master server, rate limits, more than one relay. |
| R12 | PascalScript's RTTI path misbehaves (the game calls it unstable on Delphi). | T1d, T4 | Generated trampolines (D13). |
| R13 | Saves lost when a browser evicts storage. | T7d | Request persistent storage and flush on page hide (done); easy export, with a word of warning beside it (P6.6, done); a warning in the game's menu when storage is not persistent (open). Safari deletes after seven days of use without a visit. |
| R14 | Deep recursion exhausts the engine's call stack, which a page cannot enlarge: each WebAssembly frame also uses the engine's own stack (about 1 MB in V8), so the module's 16 MiB stack does not help. Seen in T2: the walk-connect flood fill recursed once per tile and trapped on a 4-player map. | T2 fixtures, T3 | Rewrite recursion whose depth grows with the map as loops with an explicit stack (done for the flood fill); fixtures on large maps; a recursion stress fixture. |

---

## 9. Needed from the owner

1. **Game data.** A full KaM Remake installation of the release chosen as the base, available to the build host. Proposed base: the latest public release. (In place since 2026-12-02. Decided on 2026-12-08: development follows the latest upstream commit, and builds for play with official clients come from the release's own upstream commit, as D16 says. T5 shows why: built from later master, the port does not stay in step with the official r16397 build, but built from `6ba0a2e97` it does.)
2. **Replays for T5.** At least 30 recorded with that release, covering multiplayer, AI and scripted maps. (No longer needed from the owner: since 2026-12-08 the release records them itself under Wine, `trials/T5.md`. Replays of real games played by people are still welcome, because they hold player commands.)
3. **Asset hosting.** Confirm the default (players supply their own installation), or decide to seek permission to host the data.
4. **Reference machine.** One named laptop with integrated graphics for the frame-rate and tick-time criteria. (Named on 2026-12-19: a Samsung Galaxy Z Fold7, a phone: Snapdragon 8 Elite for Galaxy, Adreno 830 graphics, 12 GB of memory, 8-inch inner screen at 2184 x 1968. Settled on 2026-12-20: it is also a device the game must be playable on, with the basic touch of section 1.)
5. **Hosting.** A hostname with TLS for the site and the relay. Not needed before P7. (Since 2026-12-24 the test server can be reached through one, behind a password.)
6. **Browser floor.** Confirm Chrome/Edge 137, Firefox 131, Safari 18.4 is acceptable.
7. **Reporting the two Free Pascal defects.** Filing needs an account with that project; the patch files are written to be pasted.

---

## 10. Route decision

**Decided 2026-11-25: route A.** Everything stays Pascal and is compiled; the source is changed where it has to be (D3). Routes B and C were considered and set aside. The comparison is kept for the record, because trial T3 is the evidence that would reopen it: if the simulation cannot be made to run correctly on WebAssembly, route C is what remains.

| | A. Compile everything (chosen) | B. Hybrid | C. Full JavaScript rewrite |
|---|---|---|---|
| Pascal that remains | All of it (about 227,000 lines) | Simulation, AI, scripts, resource and save loading (about 145,000 lines), compiled as a headless core | None |
| Written new in TypeScript | The host only | Renderer, all UI, audio, input, lobby and networking (replacing about 63,000 lines), plus a query interface into the core | Everything, plus an interpreter compatible with PascalScript |
| Depends on the unreleased compiler backend | Yes | Yes, for plain logic code only | No |
| Following upstream | Merge and convert new inline variables | Same for the core; UI changes redone by hand | Every change re-translated by hand, or a permanent fork |
| Same behaviour as the native game | Inherited from the shared source; compiler differences remain (T5) | As A | Must be shown, function by function, against a reference build |
| Scripted maps | Through PascalScript (T4) | As A | Need the new interpreter and all 493 API functions |
| Largest cost | The stand-in layers of sections 3 and 4 | The query interface: UI code reads simulation state in about 1,200 places today | Volume, and verifying the translated simulation |

Measured while comparing, and still useful: player actions already go through 74 command kinds (`src/game/gip/KM_GameInputProcess.pas`); `src/gui` refers to `gMySpectator` 492 times, `gGame` 325, `gHands` 212, `gGameParams` 124 and `gTerrain` 52; the public maps repository holds 669 script files next to 584 mission files.

---

## Appendix A. Host interface

The interface between the module and its host is specified in `DESIGN.md` section 3: the rules for crossing it, every export with its signature, and the imports by module (`wasi_snapshot_preview1`, `gl`, `audio`, `net`, `sys`).

---

## Appendix B. OpenGL inventory and treatment in the compatibility layer

Counts are occurrences in game code outside `src/ext`.

| Legacy feature | Count | Treatment |
|---|---|---|
| `glBegin`/`glEnd` with QUADS (31), TRIANGLE_FAN (12), LINE_STRIP (12), LINES (9), TRIANGLES (8), LINE_LOOP (8), POLYGON (6), QUAD_STRIP (1), POINTS (1) | 82 blocks | Batcher converts to triangles; lines and points become quads when width or size is not 1 |
| `glVertex2f/3f/2d`, `glTexCoord2f/2fv/1f`, `glColor3f/4f/3ub/4ub/4ubv` | about 390 | Current-attribute state feeding the batcher |
| Matrix stack: push and pop (11 each), `glTranslatef` (17), `glRotatef` (7), `glScalef` (4), `glLoadIdentity` (4), `glMatrixMode` (2), `glOrtho` (1) | | 4×4 stacks in Pascal; immediate-mode vertices transformed at submit so batches survive matrix changes |
| Client-state vertex arrays with buffers (terrain): `glEnableClientState` (13), `glVertexPointer` (7), `glTexCoordPointer` (7), `glDrawElements` (7), buffer calls (9 each) | | Vertex array objects on the same shader; matrix as a uniform |
| `glPushAttrib`/`glPopAttrib` for line, point, depth-buffer and colour-buffer groups | 9 | A small saved-state stack for exactly those groups |
| Alpha test: `glAlphaFunc` (3) | | Threshold uniform and `discard` |
| Stencil (`glStencilFunc` 2, `glStencilOp` 3), `glColorMask` (2) | | Native in WebGL2; context created with a stencil buffer |
| Clip planes 0 to 3 for UI clipping, axis-aligned (`src/render/KM_RenderUI.pas:84-110`) | 4 | Scissor rectangle computed through the current matrix; shader discard if a rotation is active |
| `glLineStipple` | 5 | Dashes generated at submit |
| `glLineWidth` (18), `glPointSize` (2) | | Quads |
| Textures: RGB5_A1, RGBA8 and alpha-only, all uploaded from RGBA data (`src/render/KM_Render.pas:301-305`); `GL_CLAMP` | | First two as is; alpha masks reduced to one channel at upload; clamp to edge |
| `glTexCoord1f` on 256×1 and 4×1 gradient textures (`src/render/KM_RenderTerrain.pas:150-157`) | 32 | Ordinary 2D textures, second coordinate fixed |
| `glBlendFunc` (18), depth, cull, viewport, clear | | Passed through |
| Framebuffer objects and `glReadPixels` in BGRA (screenshots, map image export) | | Passed through; channel order swapped after reading |
| Timer queries (`src/render/KM_RenderQuery.pas`) | 18 | Stubbed; performance log is off in the web build |
| Bitmap-font debug text (`wglUseFontBitmaps`, `glCallLists`, `glRasterPos2f`) | | Stubbed |
| `glPolygonMode`, `glShadeModel`, `glHint`, `glTexEnvi(MODULATE)`, lighting switches | | No-ops; defaults already match |
| Context creation (`wgl*`, `glX*` in `src/utils/KromOGLUtils.pas`) | | Done by the host |

---

## Appendix C. Sources

- This repository at `b20588b68`; PascalScript fork `reyandme/pascalscript` (default branch, read 2026-11-25).
- Free Pascal trunk source tree (GitLab, `main`, read 2026-11-25): `packages/rtl-objpas/src/wasm32/invoke.inc`, `rtl/wasip1`, `rtl/wasip1threads`, `packages/fcl-web/src/websocket`, `packages/wasm-utils`.
- Free Pascal wiki: [WebAssembly](https://wiki.freepascal.org/WebAssembly), [Compiler](https://wiki.freepascal.org/WebAssembly/Compiler), [Roadmap](https://wiki.freepascal.org/WebAssembly/Roadmap), [Exceptions](https://wiki.freepascal.org/WebAssembly/Exceptions), [Threads](https://wiki.freepascal.org/WebAssembly/Threads), [Debugging](https://wiki.freepascal.org/WebAssembly/Debugging), [New features in trunk](https://wiki.freepascal.org/FPC_New_Features_Trunk). Several pages were last edited in 2025 and partly lag the source tree.
- [Trunk snapshot for wasm32-wasip1](https://downloads.freepascal.org/fpc/snapshot/trunk/wasm32-wasi/README-fpc-3.3.1.wasm32-wasip1.built.on.x86_64-linux).
- Inline variables in Free Pascal: [fpc-pascal, April 2026](https://lists.freepascal.org/fpc-pascal/2026-April/063261.html), [feature request 34486](https://gitlab.com/freepascal.org/fpc/source/-/work_items/34486).
