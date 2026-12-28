# KaM Remake in the browser: design specifications

Companion to `PLAN.md` (what and why) and `WORK.md` (work packages). This file fixes how each part is built. Work packages refer to its sections.

Items marked **(confirm: Tn)** are settled by that trial in `PLAN.md`. Everything else is a decision and stays in force until a trial report changes it.

Contents: 1 Build configuration · 2 Stand-in units · 3 Host interface · 4 Frame loop · 5 GL compatibility layer · 6 Virtual file system · 7 Asset packs · 8 Audio · 9 Networking · 10 Input · 11 Diagnostics · 12 Behaviour that differs from the native game

---

## 1. Build configuration

### 1.1 Flavours

| Flavour | Target | Platform layer | Renderer | Used for |
|---|---|---|---|---|
| `headless-native` | x86_64-linux | stub `gMain`, no host | off | T2, fixtures, CI |
| `headless-ref` | a target where `Extended` is 64-bit: Win64 run under Wine, or AArch64 under emulation | same | off | baseline that WebAssembly is compared with (T3) |
| `headless-wasm` | wasm32-wasip1 | same | off | T3, T4 |
| `sdl-legacy` | x86_64-linux | web layer on the SDL2 host | real OpenGL, compatibility profile | P3, reference images |
| `sdl-layer` | x86_64-linux | same | GL layer on OpenGL 3.3 core | T6 |
| `web` | wasm32-wasip1 | web layer on the browser host | GL layer on WebGL2 | the product |

All six compile the whole game except `src/forms`. Even the headless flavours construct `TKMGameApp`, which builds the menu and UI objects, so UI and render units must compile and link everywhere; they are simply never asked to draw.

### 1.2 Compile-time symbols

| Symbol | Set | Effect |
|---|---|---|
| `KMR_WEB` | command line, every flavour | Selects the web platform layer and the stand-in units |
| `KMR_HEADLESS` | command line, headless flavours | `KM_Main` web variant compiles to stubs; no host interface is linked |
| `KMR_HOST_SDL` | command line, sdl flavours | Host interface bound to SDL2 instead of imports |
| `KMR_GL_LAYER` | command line, `sdl-layer` and `web` | The game's OpenGL calls go to the GL compatibility layer (`src/web/gl`, section 5) through the `dglOpenGL` stand-in; without it `sdl-legacy` uses the real `dglOpenGL` and headless builds draw nothing |
| `NO_ASYNC_LOAD` | command line, every flavour | Existing switch (`KaM_Remake.inc:80-82`): sprites load on the calling thread |
| `USEINVOKECALL` | `PascalScriptFPC.inc` for WebAssembly (patch 0002 in `src/web/patches/pascalscript/`); native builds keep the x64 path (T1) | PascalScript's RTTI call path. Under Free Pascal it is patch 0004's own version, which calls the function call manager directly (`trials/T2.md`) |

Addition to the Free Pascal block of `KaM_Remake.inc`:

```pascal
{$IFDEF FPC}
  {$MODE Delphi}
  {$modeSwitch advancedRecords}
  {$IFDEF KMR_WEB}
    {$IFNDEF UNIX}{$DEFINE UNIX}{$ENDIF}   // see below
  {$ENDIF}
{$ENDIF}
```

Anonymous procedures and `reference to` types need no mode switch in Delphi mode (T1c).

Why `UNIX` is defined: the code's platform conditionals come as Windows/Unix pairs (about 75 Unix sites) and WebAssembly is neither. The Unix branches are the ones written for the Lazarus build; 53 of them only add `LCLIntf` and `LCLType` to a `uses` clause, which section 2 supplies. The define is local to units that include `KaM_Remake.inc`; the runtime library is unaffected. Unix branches that need more than a stand-in are listed in `WORK.md` P1.6.

### 1.3 Unit resolution

- The unit list comes from `KaM_Remake.dpr` (its `in '…'` clauses). The Lazarus project's paths are stale: it names `src\ext\pascalscript\Source` and `src\missionscript`, neither of which exists.
- Stand-in units are pinned with `in` clauses in the web project file so they win over same-named files elsewhere **(confirm: T0)**.
- Which renderer a flavour gets is decided by which `dglOpenGL` its project file pins: the real one in `src/ext` for `sdl-legacy`, the stand-in for all others.
- Not on any web unit path: `src/forms`, `src/ext/LNet`, `src/ext/Overbyte ICS 8`, `src/ext/BGRABitmap`, `src/ext/Virtual-TreeView`, `src/ext/LazarusOpenGL`, the FastMM units.
- As built (`tools/build.sh`): the compiler is called directly with an explicit path, in this order: `src/web/shim/wasm` (WebAssembly only), `src/web/shim`, `src/web/net`, `src/web`, every game folder, `src/ext`, PascalScript, then only the Free Pascal packages the game needs. Pinning with `in` clauses was not needed. Free Pascal ships units named `mouse`, `openal` and `opengl`; listing packages one by one keeps them from shadowing the stand-ins.
- Sources name some units in a different case from their file names. The build gives every source a lower-case link in its own copy of the tree.

### 1.4 Whole-unit replacement

First-party platform units are replaced without moving or renaming them:

```pascal
unit KM_Main;
{$I KaM_Remake.inc}
{$IFDEF KMR_WEB}
  {$I web/KM_Main.web.inc}      // interface and implementation for the web layer
{$ELSE}
interface
  … original text, untouched …
{$ENDIF}
end.
```

Three added lines per unit, so upstream changes to the original body merge cleanly. `tools/webwrap.sh` inserts them. Used for `KM_Main`, `KM_RenderControl`, `KM_System`, `KromOGLUtils`, `KM_IoPNG`, `KM_DevPerfLog`, `KM_WorkerThread`.

A class is replaced the same way on a smaller scale where its unit must stay as it is. Under `KMR_WEB`, the map, save and campaign scanners, the old-logs deleter and the sound initialisation derive from `TKMInlineThread` (`src/web/KM_WebThreads.pas`) instead of `TThread`, with two changed lines per unit (the `uses` entry and the base class). It has the members of `TThread` that the game uses, and queues a started object until the frame loop runs it (section 4, P1.7).

### 1.5 Compiler switches

- Target `wasm32-wasip1`, exception mode `-CTwasmexceptions` (confirmed by T1). The wrapper `fpc-wasm exnref` in the toolchain image supplies both, with the matching unit path.
- A `library` compiles to a file with no extension; build scripts rename it to `.wasm`.
- `wasm-opt -O3` is safe and shrinks modules four to six times (T1h). `tools/build.sh` runs it on every WebAssembly program since P8.2 (`OPT=0` leaves it out): the game's goes from 19.0 to 8.2 MB. The functions' names, which a crash's stack trace needs, go into a file of their own beside it (`kmr.symbols` on the site, section 11). Its features must be named one by one (`--enable-exception-handling --enable-reference-types --enable-bulk-memory --enable-mutable-globals --enable-sign-ext --enable-nontrapping-float-to-int --enable-multivalue`); `--all-features` produces a module V8 rejects.
- Stack and memory: `-Cs16777216` (16 MiB stack) and `-k--max-memory=2147483648` (a 2 GiB ceiling), set by `tools/build.sh`.
- Still to settle in T3: optimisation level (builds use `-O1` for now) and DWARF (`-gw`) in development builds.

### 1.6 Toolchain patches

The toolchain image applies the patch files in `docker/toolchain/patches/` to the Free Pascal sources before building the WebAssembly runtime. Each file begins with what it fixes and why (`trials/T1.md` has the evidence).

| Patch | Kind | Effect |
|---|---|---|
| 0001 | Upstream defect | Failed file calls (`DeleteFile`, `RenameFile`, `RemoveDir` and others) report failure instead of success |
| 0002 | Upstream defect | `Rtti.Invoke` follows the compiler's calling convention, which PascalScript depends on |
| 0003 | Our choice | `FindFirst` masks match without regard to case |
| 0004 | Upstream defect | `ExpandFileName` no longer doubles the leading slash (`/g/a.dat` became `//g/a.dat`); WASI names have no drive letters in this port (`trials/T2.md`). Image `-r3`. |
| 0005 | Upstream defect | Without a thread manager, `TThread.Synchronize` disposed of its entry twice and released a closure through freed memory, which corrupted the heap on WebAssembly. On the main thread it now runs the entry itself (`trials/T2.md`). Image `-r4`. |

They are re-checked whenever the pinned compiler commit moves.

---

## 2. Stand-in units

Same name as the unit they replace, so game files compile unchanged. Each provides only what the game references; the compiler produces the exact member list during `WORK.md` P1.5.

| Unit | Provides | Behaviour |
|---|---|---|
| `Controls` | `TMouseButton`, `TCursor`, modal-result constants | Types only |
| `Forms` | `Application` (`MessageBox`, `Handle`, `Active`, `Minimize`, `ProcessMessages`, activation events), `Screen` (`Cursor`, `Cursors`, `Monitors`, `MonitorCount`, `Width`, `Height`), `Mouse.CursorPos` | Values come from the host; `ProcessMessages` does nothing |
| `Graphics` | `TColor`, colour constants, a minimal `TBitmap` (size and a 32-bit pixel buffer) | Enough for cursor building and image export code to compile |
| `Dialogs` | `MessageDlg`, `ShowMessage`, dialog-type and button enums, `TOpenDialog`, `TSaveDialog` | Notices go to `sys_notice`; `Execute` returns False until P6.9 |
| `ExtCtrls` | `TTimer` | Fired from the frame loop (section 4) |
| `Clipbrd` | `Clipboard.AsText` | Read returns the last pasted text; write calls `sys_clipboard_write` |
| `LCLType` | The 23 `VK_*` constants used, message-box flags, handle types | Constants |
| `LCLIntf` | `GetTickCount`, `GetKeyState`, `OpenURL`, `OpenDocument`, cursor-position functions | Key state tracked from input events; `OpenDocument` does nothing |
| `Mouse` | `GetMouseX`, `GetMouseY` (`src/gui/KM_Viewport.pas:408-410`) | Last pointer position |
| `OpenGLContext` | Nothing (named in `src/render/KM_Render.pas:6`) | Empty |
| `FileUtil`, `LazFileUtils`, `LazUTF8` | The few functions used in 6 files | Wrappers over `SysUtils` |
| `dglOpenGL` | Every GL name the game references, as procedural variables (the game tests some with `Assigned`: `src/render/KM_RenderTerrain.pas:217-219`, `src/render/KM_Render.pas:288`); `InitOpenGL`, `ReadExtensions` | Unassigned in headless flavours; bound to the layer of section 5 otherwise |
| `OpenAL` | The 21 functions used | Section 8 |
| `Bass` | The 11 functions used | Section 8 |
| `VorbisFile`, `Codec` | Nothing at run time | `KM_Sound` has a `{$IFDEF KMR_WEB}` block that hands the OGG file to the host instead (8.1) |

Delphi library facilities that Free Pascal trunk lacks are declared where the game already keeps its Free Pascal equivalents, not in stand-ins: the `TProc` and `TFunc` families in `KM_CommonTypes` (P1.3). `TMonitor` needed nothing: its only user, `KM_WorkerThread`, is replaced.

**Strings.** The game's strings are Unicode in Delphi and Ansi under Free Pascal, so conversions between the two happen everywhere. Without a Unicode manager they lose every non-ASCII character. The web project file therefore uses unit `fpwidestring` and calls `SetMultiByteConversionCodePage(CP_UTF8)` and `SetMultiByteRTLFileSystemCodePage(CP_UTF8)` before anything else runs (T1: `x.widestring.*`). The manager compares strings through a collation table, so `KM_WebInit` (the unit that does all this, first in every web program) also links the Unicode root collation, `unicodeducet`, and makes it active. Without it every locale-aware comparison failed, `TStringList.IndexOf` included (`trials/T2.md`). The table adds about 0.6 MB to the module. Native flavours do the same, so text behaves identically everywhere.

---

## 3. Host interface

One interface, two hosts: the browser (imports implemented in TypeScript) and SDL2 (the same procedures implemented in Pascal). Declared in `src/web/KM_HostAPI.pas`.

### 3.1 Rules

1. All calls happen on one thread. The host never calls an export while another export or an import is running.
2. Text crosses as pointer and byte length, UTF-8.
3. The game does not keep pointers the host passed after the export returns. The host copies data out of module memory before an import returns.
4. To pass a buffer in, the host calls `kmr_alloc`, writes, calls the export, then `kmr_free`.
5. The host re-creates its views of module memory whenever the memory buffer has changed.
6. No import blocks, and none returns a value that needs a round trip to the page's main thread. Anything that needs an answer delivers it later through an export.
7. Every export body is wrapped: an exception that would escape is reported through `sys_crash` and sets a flag that stops the frame driver.
8. Every export is declared in the library's own source file. Functions that live in a unit are silently left out of the export list (T1a), so the project file holds one thin wrapper per export.

### 3.2 Exports (host calls game)

```pascal
// lifecycle
procedure kmr_init(aWidth, aHeight: Integer);
procedure kmr_frame(aNowMs: Double; aVisible: LongBool);
procedure kmr_frame_ahead(aSlotMs, aNowMs: Double); // section 4, pictures drawn before their time
procedure kmr_resize(aWidth, aHeight: Integer);
procedure kmr_focus(aActive: LongBool);
procedure kmr_shutdown;                       // flush settings and saves

// input (section 10)
procedure kmr_key_down(aVK, aShift: Integer; aIsFirst: LongBool);
procedure kmr_key_up(aVK, aShift: Integer);
procedure kmr_char(aCodepoint: Cardinal);
procedure kmr_mouse_down(aButton, aShift, aX, aY: Integer);
procedure kmr_mouse_up(aButton, aShift, aX, aY: Integer);
procedure kmr_mouse_move(aShift, aX, aY: Integer);
procedure kmr_mouse_wheel(aShift, aSteps, aX, aY: Integer);
procedure kmr_fingers(aOn: LongBool);          // the screen is for fingers: missions are laid out for them (10, P6.16)
procedure kmr_finger(aPhase, aId, aX, aY: Integer; aNowMs: Double);   // down, move, up, taken away by the browser, or the time until which all is told (10, P6.16)
procedure kmr_paste(aText: PAnsiChar; aLen: Integer);

// completions
procedure kmr_dialog_result(aDialog, aAnswer: Integer);
function kmr_files_imported(aFolder: Integer; aName: PAnsiChar; aLen: Integer): LongBool; // what came into a folder of the game last; its list selects it, and is open (6.5)
procedure kmr_music_ended(aChannel: Integer);
procedure kmr_fullscreen(aActive: LongBool);   // the page entered or left full screen by itself (P5.8)
procedure kmr_files_ready;                     // the packs that come after the start are all here (7.2, P8.2)
procedure kmr_shown(aSlotMs: Double);          // the display has the picture drawn for then (4, P6.13)
function  kmr_save_settings(aHidden: LongBool): LongBool;   // writes the settings if they have changed (6.3, P6.7)

// beside the game
function  kmr_compress(aData: Pointer; aSize: Integer; aOutSize: PInteger): Pointer;   // in a second instance of the module, whose game never starts (6.3, P6.4)
procedure kmr_point_compressed(aNumber: Integer; aData: Pointer; aSize: Integer);   // the answer to sys_compress_point; without data it failed (6.3, P6.4)
function  kmr_scene(aSteps: PAnsiChar; aLen: Integer): LongBool;   // scene steps for the page's speed test (11, T7f)

// memory
function  kmr_alloc(aSize: Integer): Pointer;
procedure kmr_free(aPtr: Pointer);
```

These map one to one onto the existing entry points of `TKMGameApp` (`KeyDown`, `KeyUp`, `KeyPress`, `MouseDown`, `MouseMove`, `MouseUp`, `MouseWheel`, `Resize`: `src/KM_GameApp.pas`), which is what `src/forms/KM_FormMain.pas:619-706` forwards to today.

### 3.3 Imports (game calls host)

| Module | Calls |
|---|---|
| `wasi_snapshot_preview1` | The 28 calls the runtime imports (T1): `args_get`, `args_sizes_get`, `clock_time_get`, `environ_get`, `environ_sizes_get`, `fd_close`, `fd_fdstat_get`, `fd_filestat_get`, `fd_filestat_set_size`, `fd_filestat_set_times`, `fd_prestat_dir_name`, `fd_prestat_get`, `fd_read`, `fd_readdir`, `fd_seek`, `fd_tell`, `fd_write`, `path_create_directory`, `path_filestat_get`, `path_filestat_set_times`, `path_open`, `path_readlink`, `path_remove_directory`, `path_rename`, `path_unlink_file`, `poll_oneoff`, `proc_exit`, `random_get`. Implemented in `web/wasi/`. |
| `gl` | The WebGL2 calls the layer needs, one import each, with objects named by small integer handles the host issues: shader and program setup; buffers and vertex arrays; `texImage2D`, `texSubImage2D`, `texParameteri`, `bindTexture`, `activeTexture`, `deleteTexture`; framebuffers and renderbuffers; `enable`, `disable`, `blendFunc`, `depthFunc`, `stencilFunc`, `stencilOp`, `colorMask`, `scissor`, `viewport`, `clear` and its companions; `drawArrays`, `drawElements`; `readPixels`; `getParameter` for limits and strings |
| `audio` | Section 8 |
| `net` | Section 9 |
| `sys` | Below |

```pascal
procedure sys_log(aLevel: Integer; aText: PAnsiChar; aLen: Integer);
procedure sys_loading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer);
procedure sys_set_title(aText: PAnsiChar; aLen: Integer);
procedure sys_present;                                // end of a drawn frame: a buffer swap natively; nothing in the browser
procedure sys_vsync(aEnable: LongBool);               // the game's vertical sync setting
procedure sys_cursor_define(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer);
procedure sys_cursor_set(aId: Integer);
procedure sys_notice(aKind: Integer; aText: PAnsiChar; aLen: Integer);                    // never blocks
procedure sys_question(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer);     // answer: kmr_dialog_result
procedure sys_open_url(aUrl: PAnsiChar; aLen: Integer);
procedure sys_open_document(aPath: PAnsiChar; aLen: Integer);   // one of the game's files, in a tab of its own (P6.8)
procedure sys_clipboard_write(aText: PAnsiChar; aLen: Integer);
procedure sys_fullscreen(aEnable: LongBool);
procedure sys_view(aKind: Integer; aTyping: LongBool);   // the menu, a mission, a page over it, the editor; and whether a name is being typed (10, P6.16)
procedure sys_vibrate(aMs: Integer);           // a finger that is held has taken hold of something (10, P6.16)
procedure sys_persist_flush;
procedure sys_offer_download(aPath: PAnsiChar; aLen: Integer);                           // the folder of one save or map, or '' for all of the player's (6.5)
procedure sys_request_import;                                                            // host asks for files, checks and stores them, calls kmr_files_imported
function  sys_is_own(aPath: PAnsiChar; aLen: Integer): LongBool;                          // whether a file or folder of the game is one the player brought in (6.5)
procedure sys_request_remove(aPath: PAnsiChar; aLen: Integer);                           // host asks whether to take it out, does so, calls kmr_files_imported without a name
function  sys_to_come(aPath: PAnsiChar; aLen: Integer): Integer;                         // while a server waits for the game's word: how many KB of the file's pack are still on their way, which then comes soon (7.2)
function  sys_tz_offset_minutes: Integer;
procedure sys_crash(aText: PAnsiChar; aLen: Integer);
procedure sys_raised;                                // added in P6.10: an exception is being raised, the host notes where
procedure sys_leave_warning(aEnable: LongBool);       // added in P5.8: a game in progress would be lost
procedure sys_compress_later(aPath: PAnsiChar; aLen: Integer; aTail: Cardinal);   // added in P6.4: a save whose end is not compressed yet (6.3)
procedure sys_compress_point(aNumber: Integer; aData: Pointer; aSize: Integer);   // added in P6.4: a replay's save point to compress (6.3)
procedure sys_point_in_file(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aPlace: Cardinal);   // added in P6.4: that point is in this file too, not compressed
procedure sys_step_begin;                             // added with the short speed test (T7f): a frame's game ticks, for the page's counters
procedure sys_step_end(aTicks: Integer);
```

As built in P5.8 (`src/web/KM_HostAPI.pas`; `KM_HostSDL` under the SDL host):
- **Questions.** `sys_question` and `kmr_dialog_result` serve `AskQuestion` in the Dialogs stand-in. It is the asynchronous form of `MessageDlg`: the answer reaches a callback later, and without a host the safest button answers at once. The game has one question whose answer matters, a replay failing its consistency check (`KM_Game.ReplayInconsistency`). The web build asks it this way and stays paused until the answer comes. The desktop's `case` moved into `ReplayInconsistencyAnswer`, which both builds use. The page shows a dialog over the game with English button labels and holds back input until it is answered. The SDL host answers with the safest button before the next frame.
- **Loading.** `sys_loading` carries the game's loading texts (`TKMGameApp`'s `aOnLoadingStep`/`aOnLoadingText`, which the desktop's FormLoading shows). The page shows them as its status line while `kmr_init` runs.
- **Full screen.** The options' full-screen box applies through `ReinitRender`, which calls `sys_fullscreen` with the setting. `KM_Resolutions` gives the web build one entry, the screen, so the box is offered. The page enters full screen as soon as the browser allows it, at the latest on the next click or key, which also covers a setting saved from an earlier visit. Every change of the browser's state comes back through `kmr_fullscreen`, so leaving with Esc unticks the box.
- **Leaving.** `sys_leave_warning` follows the desktop's `CloseQuery` condition (a game that is not a replay), checked after each frame. While it holds, the page asks the browser to confirm before closing.
- **Time zone.** There is no `sys_tz_offset_minutes`. The worker passes `TZ` (`web/worker/tz.ts`), which the runtime reads for its conversions (`tzenv.inc`). `KM_WebApp.kmr_init` sets `WasiUtil.UTCTimeOffset` from the same zone, since the runtime's `Now` adds that variable to UTC and nothing else sets it. The rule is built in the runtime's own reading: daylight time is a stretch within one calendar year, and both change times are in standard time. Checked against the browser's own local times a minute and an hour either side of each change, for 15 zones with both hemispheres and half- and quarter-hour offsets. Offsets east of +12:59 cannot be held (`ParseOffset` folds them into −12..+11) and move back by whole hours; a toolchain patch would lift this.
- **Not wired:** `sys_persist_flush`, which the write-back of 6.3 has not needed.

---

## 4. Frame loop

`TKMMain.DoIdle` (`src/KM_Main.pas:561-622`) does one of two things per call: a game tick if one is due, otherwise a UI update and a render. It is called continuously. The browser calls once per display frame, so the web variant does more per call but keeps the same schedule arithmetic (`CalculateSchedule`: after a tick the schedule jumps forward by whole intervals, so a backlog is dropped, never replayed).

Per `kmr_frame(nowMs, visible)`:

1. Fire due `TTimer` stand-ins.
2. **A tick**, if one is due, or the automatic save that the last tick asked for. As built, one tick per call, as `DoIdle` has it. The schedule then moves on by whole intervals. In the browser a single player's automatic save is made in the frame after its tick (`TKMGame.AutoSave`, `DoDueAutosave`; T7f), so that a long tick and a long save do not add up in one frame. In multiplayer it stays in the tick, because every player saves at the same moment of the game and the files must be the same.
3. **UI state.** `UpdateState` if 100 ms have passed.
4. **Background jobs.** `TKMInlineThread.RunPending`, which runs the jobs the desktop runs on threads (the scans of maps, saves and campaigns; section 1.4). Natively, their results reach the main thread through `CheckSynchronize` in the message loop.
5. **Idle state and render**, on the render schedule (the game's own frame-rate cap), as the desktop's `DoRender` (`src/KM_Main.pas:523`): `UpdateStateIdle` with the time since the last slot, then `Render` if `visible`. `UpdateStateIdle` moves scrolling and zoom by the time it is given, so it runs once per slot however often the host calls; when hidden the slots still run, because networking is pumped there, and only the drawing is skipped. (P3 found the first version, which ran it on every call with the time since the last render, scrolling up to 16 times too fast under a host that calls every millisecond; a 120 Hz display with a 60 FPS cap would have doubled it.)

**Render slots in the browser** (T7f). The schedule of step 5 goes by the clock in the native builds. In the browser it goes by the display's frames, whose times `requestAnimationFrame` hands over and `kmr_frame` passes on: a frame is drawn when at least 55 % of the cap's interval lie between it and the last one drawn. With the 60 FPS cap that is every frame up to 110 Hz, every second one at 120, 144 and 165 Hz, and every third at 240 Hz. By the clock, the frame after each long tick came too soon after the end of that tick's work and was left out, ten to fifteen times a second.

The driver in the worker calls `kmr_frame` from `requestAnimationFrame` while the page is visible and from a 20 ms timer while it is hidden. Confirmed in T7a: hidden for ten minutes with the heaviest save running, Chromium made 41 to 42 calls a second and Firefox 39 to 40. Whether the next animation frame is asked for before or after a frame's work makes no difference in either browser (`tests/web/t7/raf.mjs`).

**Pictures drawn before their time** (P6.13; built 2026-12-25). A step that takes longer than the display shows a picture holds up the next one. On a phone that is the rule on maps with heavy scripts, because it lowers its processor's clock while the game mostly waits (T7f). The game therefore draws two pictures ahead on such maps, and the page shows them one by one while a step runs. In the big battle on the owner's phone that gives 59.9 frames a second instead of 51 to 55 (T7f):

- The worker calls `kmr_frame_ahead(slotMs, nowMs)` with the moment the display will show the picture. The game's clock (`TimeGet`) stands at that moment for the whole frame, so units, scrolling and pulsing things are drawn where they will be then, and a step that is due by then is played. Between frames the clock does not go back behind the last picture. Nothing in a step reads the clock, so the game's results are the same: two maps played this way in Chromium, five times as fast as normal and saved four times on the way, replay in the desktop build to the same seed at every save and the same last state, line by line (`tests/web/t7/same.mjs --ahead 2`, 2026-12-25).
- `web/worker/ahead.ts` says which picture is next: always the slot after the last one, and never more than were asked for. After a long stop it goes on with the present instead of catching up.
- The picture leaves the worker's canvas as an `ImageBitmap` (`transferToImageBitmap`, no copy in Chromium), and the page shows it in its animation frame, on a canvas over the game's (`web/shell/pictures.ts`). The page's own thread has nothing else to do, so it is on time.
- The price is delay: what the player does is seen 33 ms later. Memory: about 8 MB for each picture at 1920 × 1080. So it is on only where it helps, and the game finds that out by itself, on each device and at each moment of a game (`Need` in `web/worker/ahead.ts`). It looks at each second of play. It begins after two seconds in a row in which at least three steps were too long to fit into a picture with the drawing, or in which a picture was left out after at least three of them for whatever other reason, if the display shows its pictures in time when no step is in the way (otherwise the graphics card is the slow part, and drawing ahead makes it worse) and a tenth of the time is left. It ends after five seconds without such steps, as in a pause or in the menu, or when seconds in which fewer pictures were shown than without it outnumber the others by four; it then waits half a minute before the next try, and longer each time. The first second, in which the page gets its canvas ready, does not count. (Until the PC's test of 25 December two bad seconds were enough: on the owner's laptop a few pictures came late as it began, and it stayed off for half a minute; T7f.) No map is named, and an ordinary mission never gets there.
- **On any display** (`framesEach`, the same rule as for the render slots above): the page shows a picture for every frame, every second or every third one. Where the page missed its turn, the next picture still comes in its own, because it was drawn for that moment. Checked on pretended displays of 60, 90, 120 and 144 Hz (`tests/web/t7/refresh.mjs`).
- **The change is not seen.** The game draws on its own canvas until the page says that it is ready, and the page keeps the last picture it had there, because the canvas is empty as soon as a picture is taken from it. At the end the game draws the first picture that the page does not have on its own canvas, and the page uncovers it when that one is due. `tests/web/t7/switch.mjs` looks at every picture around sixteen changes: none is empty, none older than the one before.
- **A click means the place the player sees.** The view may have moved on in the pictures drawn since. The page says which picture is on the display (`kmr_shown`), and the game finds the pointer's place on the map with that picture's view (`TKMViewport.SeenPosition`). `tests/web/t7/ahead.mjs` takes the picture on the display while the view moves and compares it with the view the game went by.
- Not in Firefox: it hands over 25 pictures a second where Chromium manages 60, and with steps of 28 ms it shows 59 as it is, where Chromium shows 51 (2026-12-25, without a graphics card).

**Why not otherwise.** Playing the step on a second thread beside the drawing cannot work: the drawing reads the very state that the step changes, so the game would need two copies of it. Playing it early on the same thread only moves the wait. Spreading a step over several pictures would work for scripts, which take nine tenths of a heavy step: the interpreter can stop between two instructions. But the player's commands and saves would have to wait while a step is half done, and it helps against no other cause of a long step. It is the fallback.

`Set8087CW` and the related assertion do nothing in the web build.

---

## 5. GL compatibility layer

Implements the OpenGL 1.x calls the game makes (inventory: `PLAN.md` Appendix B) using only OpenGL ES 3.0 features. Written in Pascal, exposed as the stand-in `dglOpenGL`. Two back ends behind one small interface: native OpenGL 3.3 core for the SDL host, and the `gl` imports for the browser.

### 5.1 What the game's drawing looks like

- A sprite with a team colour is two quads from two different textures: the picture, then an alpha mask drawn in the player's colour (`src/render/KM_RenderPool.pas:1195-1238`). Sprites are submitted in depth order, so atlases alternate constantly.
- UI text is runs of quads from a font atlas, with colour changes mid-run (`src/render/KM_RenderUI.pas:721-925`).
- Terrain is about six passes, each a single `glDrawElements` over a vertex buffer when all tiles share one atlas (`src/render/KM_RenderTerrain.pas:583-1090`), with different blend functions per pass.

Consequence: a batch that ends on every texture change would mean two draw calls per unit. **Batches therefore carry several textures.**

### 5.2 Batcher

- **Vertex.** Position (4 × float32, already in clip space; w is kept so the debug-only 3D view, `RENDER_3D`, stays correct), texture coordinate (2 × float32), colour (4 × uint8), texture slot (uint8), flags (uint8: alpha-only texture). 32 bytes with padding.
- **Coordinates.** Immediate-mode vertices are multiplied by the current model-view and projection matrices on the processor at submit time. Matrix changes therefore never end a batch, and lines can be widened in screen space with no shader work. Each row of the product is computed as Mesa's vertex stage computes it: the first product, then each further term as a fused multiply-add (emulated in double precision, which is exact for the product of two singles), terms with a zero coefficient skipped. Where texel edges fall exactly on pixel centres (a 32-texel tile drawn 40 pixels wide puts one there every fifth column), the last bit decides which texel a pixel shows; with plain multiply-and-add the terrain layers differed from the legacy renderer in streaks, with this order they match it to the pixel (T6).
- **Texture slots.** Eight per batch. Slot 0 is a 1×1 white texture, used when no texture is bound. A texture not yet in the batch takes the next free slot.
- **Primitives.** Everything becomes triangles: quads and quad strips split in two; fans and polygons fanned from the first vertex; lines, line strips and loops expanded to quads of the current width (at least 1 pixel) in window space, widened along the minor axis as OpenGL widens aliased lines (an x-major line grows up and down), and half-open along the major axis in the direction drawn, as OpenGL's diamond-exit rule draws a line's first pixel and not its last (a line drawn towards lower coordinates is moved by 1/256 of a pixel, given a rasterizer that counts left and bottom edges as inside, as Mesa's does; whether browsers' GPUs agree is for T7); points to squares. Stippled lines are cut into dashes at submit (pattern bit = 2 pixels, matching the factor of 2 the game always passes).
- **A batch ends when:** a ninth texture is needed; blend function, depth, stencil, colour-mask, scissor or alpha-test state differs from the batch's; the vertex-array path is used; a texture in the batch is changed or deleted; the screen is cleared or the viewport changes; pixels are read or the framebuffer changes; the frame ends (`glFinish`, which the game calls once per frame); the buffer is full (98,304 vertices).
- **State is compared lazily.** `glEnable`, `glBlendFunc` and the rest only update a shadow copy. The comparison happens when the next vertex arrives, so state that is changed and changed back costs nothing.
- **Cheap for many sprites** (P6.13, after the PC's test; T7f). With the whole map in view a picture has thousands of sprites, and each took the general way of `glBegin`, a matrix product for each corner and a comparison of the state. `GLLayerSprite` and `GLLayerQuads` take a whole sprite or a list of quads at once; the combined matrix is made anew only when one of the two has changed, and one that only moves and scales is applied as such, with the same arithmetic to the last bit; the state is compared only after something has set it. The game's side has changed with it (`KM_RenderPool`, `KM_RenderTerrain`): trees and stones are gathered and sorted once a tick, not once a picture; what is drawn in which layer of the ground is known by tile; and vertex buffers are filled and sent only where a tile has changed. Together a picture of the whole map takes a fifth of the time, with the same pixels (`tests/web/t7/drawing.mjs`, which compares two sites).

### 5.3 Shader

One program for immediate-mode geometry.

- Vertex stage passes position through and forwards colour, coordinate, slot and flags.
- Fragment stage samples the texture for the vertex's slot (an if-chain over eight samplers), then:
  - normal texture: `colour = texel × vertexColour`;
  - alpha-only texture: `colour = (vertexColour.rgb, vertexColour.a × texel.r)`, which is what fixed-function OpenGL does with `GL_ALPHA` textures and is how team colours work;
  - if alpha test is on and `colour.a` is not above the threshold, discard.

The vertex-array path (terrain) uses a second program that differs only in taking the combined matrix as a uniform.

### 5.4 State the layer keeps

- Model-view stack (depth 32) and projection stack (depth 2); `glTranslatef`, `glRotatef`, `glScalef`, `glLoadIdentity`, `glOrtho`.
- Current colour and texture coordinate. `glTexCoord1f` sets the second coordinate to 0, as OpenGL does; the one-row gradient textures it is used with are sampled nearest, so any second coordinate reads the same row.
- Shadow of enables, blend function, depth function, stencil function and operation, colour mask, line width, point size, stipple pattern, alpha threshold.
- Attribute stack for `glPushAttrib`/`glPopAttrib`, covering exactly the four groups the game saves: line, point, depth buffer, colour buffer.
- **Clip planes.** The game uses planes 0 to 3 only as left, right, top and bottom limits for UI controls (`src/render/KM_RenderUI.pas:84-110`). Each `glClipPlane` is converted through the current matrices to a window-space limit; the four limits form a scissor rectangle. If the current matrix contains a rotation the layer logs an error; a per-fragment fallback is added only if that ever fires.

### 5.5 Textures

| Game format (`src/render/KM_RenderTypes.pas:8-11`) | Upload |
|---|---|
| `tfRGBA8` | `RGBA8` from the RGBA data as is |
| `tfRGB5A1` | `RGB5_A1` from the same RGBA bytes |
| `tfAlpha8` (team-colour and construction masks) | One channel extracted on the processor, uploaded as `R8`, texture flagged alpha-only |

Wrap mode `GL_CLAMP` becomes clamp-to-edge. Filters pass through. Texture names are integers issued by the layer.

### 5.6 Passed through, stubbed, ignored

- **Passed through:** stencil (the context is created with a stencil buffer), colour mask, depth, viewport, clear, framebuffer objects, `glReadPixels` (read as RGBA, channels swapped for callers that ask for BGRA).
- **Stubbed:** timer queries (`src/render/KM_RenderQuery.pas`), bitmap-font debug text.
- **Ignored:** `glPolygonMode`, `glShadeModel`, `glHint`, `glTexEnvi`, lighting and colour-material switches. The defaults already match.
- `glGetString` reports a version high enough that `TKMRender.IsOldGLVersion` is False.

### 5.7 Counters

Per frame (`GLLayerLastFrame`, from one `glFinish` to the next): draw calls, batches ended by each cause, vertices, bytes uploaded, texture uploads, and the time spent inside the back end's draw, upload, clear and flush calls. The scene harness prints them for the frame it captures. The layer's own processor time is measured by difference rather than counted per call, since 80,000 primitives a frame would make the clock reads cost more than the layer: the harness draws the frame five times as it is and five times with the layer dry (`GLLayerSetDry`: vertex, draw, clear and buffer calls return at once, so what remains is the game's own drawing code), and the layer's time is the first less the back end's time less the second. In the browser, `?stats` shows the frame rate and reports the draw calls of a visit (section 11).

---

## 6. Virtual file system

The game uses the ordinary file API. On `wasip1` those calls reach the host as WASI calls, which the host answers from this file system. Natively (SDL and headless) the real file system is used.

### 6.1 Layout

| Path | Contents | Layer |
|---|---|---|
| `/kmr/` | `ExeDir`: `data`, `Maps`, `MapsMP`, `Campaigns`, `Tutorials`, `Music` | Read-only base from asset packs, with a writable overlay on top |
| `/kmr/Saves`, `SavesMP`, `SavesCMP`, `MapsDL`, `Logs`, `Export`, `My Games` | Created by the game; `My Games/KaM Remake/` holds the settings file | Overlay only |

The host passes `/kmr/kmr.wasm` as the program name, which makes `ExeDir` `/kmr/`. Settings follow from that: the non-Delphi branch of `CreateAndGetDocumentsSavePath` uses `GetUserDir` (`src/utils/io/KM_FileIO.pas:541-560`), and on this target `GetUserDir` returns the program's directory whatever `HOME` says (T1). `GetTempDir` returns an empty string and is not used.

### 6.2 Semantics

- **Union.** Reads check the overlay, then the base. Writes always go to the overlay, including writes under `Maps` (the map editor, and the `.mi` cache files the map scanner writes beside each map: `src/mission/KM_Maps.pas:386, 461`). Deleting a base file records a whiteout. As built (P5.5): base and overlay share one tree. The files present when the packs have been unpacked are the base, and every path the game changes afterwards is recorded for write-back (6.3), so reads and writes behave as described.
- **Names.** Lookup is case-insensitive and treats `\` as `/`. The spelling used at creation is kept for listings. Masks given to `FindFirst` are matched by the runtime, not by the file system, so their case-insensitivity comes from toolchain patch 0003.
- **Sleep** (`poll_oneoff`) returns immediately.
- **Time** is UTC; the game adds `sys_tz_offset_minutes` where it shows local times. As built (P5.8): the player's zone reaches the runtime as `TZ` plus `WasiUtil.UTCTimeOffset`, so `Now` and the conversions give local time (3.3).

### 6.3 Persistence

As built in P5.5 (`web/wasi/persist.ts`, `web/worker/idb.ts`):

- IndexedDB database `kmr-fs`. Store `files`: key = lower-cased absolute path; value = the path as spelled, then either the bytes and the modification time in milliseconds, or a whiteout flag (a base file the game deleted or renamed away). Store `meta`: the format version.
- At start, after the packs are unpacked and before the module is instantiated, every record is applied over the base.
- Every change made through the WASI layer records its path: writes, truncation, creation, times, deletions and renames (a renamed folder records every file in it, under the old path and the new). Two seconds after the first recorded change, each recorded path is written back: the whole file if it exists, a whiteout if it was a base file, and otherwise its record is removed. Write-back also happens at once when the page is hidden, when the game quits and after a crash. The timer runs from the first change rather than from a file's close, because the log is opened, appended and closed for each line. `sys_persist_flush` is not wired, because nothing has needed it.
- **Nothing is dropped when a write fails.** A write-back goes to the store in parts of about 8 MB, the files of one folder together and removals last. Each part is copied when its turn comes, with pictures in between: late in a long game an automatic save renames the four before it, each with all save points, up to 90 MB.
- **Large parts are stored by a worker of their own** (P6.4; `web/worker/store.ts`, `store-worker.ts`). The browser takes a file over for its storage in the thread that asks for it, and three quarters of a part's time went there: 60 to 130 ms for 15 MB on the busy build host. The game's thread now only copies a part and hands the copy over. Parts under 1 MB, everything once the page is hidden, and everything if that worker does not start or stops, are stored from the game's thread as before. What the store did not take counts as changed again and is tried again, after half a minute at the latest. Firefox makes this necessary: on a busy machine it now and then ends a worker's transaction while the worker is still adding to it (72 files of 77 MB: five times in six, after 110 to 180 ms; `TransactionInactiveError`, 2026-12-25). What had been added was stored, and the rest was lost with one notice. Such a transaction is now done again at once (`whole` in `web/worker/idb.ts`): nine runs of nine kept everything.
- `Logs`: at start only the five newest files directly in it are restored; the rest are removed from the store. The game's own clean-up of old logs deletes through the WASI layer as usual.
- **Saved games are compressed after they are written** (P6.4; `web/worker/compress.ts`). Compressing takes nine tenths of a save's time, a third of a second and more in a long game. So the game writes the file's last part, the body, uncompressed, which the format allows and which makes a valid save at once. `sys_compress_later` names the place where it begins. A second worker holds a second instance of the module, whose game never starts, and compresses the body with the game's own code (`kmr_compress`). The result goes into the file, which is then byte for byte what the game would have written. A file that was renamed meanwhile, as each automatic save is, is still found; one that was deleted or written again is left alone. If the second worker fails, the save stays larger and valid.
  - Not the browser's `CompressionStream`, which PLAN.md D6 had foreseen: browsers compress to other bytes than the game's zlib, and players of a multiplayer game compare checksums of their whole save files (`src/res/KM_Saves.pas`).
  - The save made on returning to the lobby (`RETURN_TO_LOBBY_SAVE`) is still compressed at once, because there the players' files are compared straight away.
- **The replay's save points are compressed after they are made** (P6.4; `src/game/KM_GameSavePoints.pas`). The game makes one every fifteen minutes, at the same tick as on the desktop, and keeps it as it is, with a zero byte before it. Compressed data never begins with one, so a point is valid in either form, in memory and in the `.spt` file. `sys_compress_point` hands a copy to the second worker, and `kmr_point_compressed` brings the result, which takes the place of the point in the game's memory.
  - The automatic save comes one tick later and writes all points into its `.spt`, the newest usually still uncompressed. `sys_point_in_file` names the place, and the result is put into the file too: by then the same bytes as before.
  - If the page is closed in between, the file is larger and valid. The game compresses such points when it loads the file. If the second worker fails, the game compresses them itself, as it did before.
  - Moving the making of the point as well, to a frame of its own, is not possible: an order given in between would be in the point and come once more in the replay after it.
- **When browsers delete it** (MDN, "Storage quotas and eviction criteria", read 2026-12-24). A site's data is deleted as a whole or not at all. Chrome, Edge and Firefox delete only when the disk runs low or the browser's total is used up, the site used longest ago first, and never a site with persistent storage. Safari, with its tracking prevention on, also deletes what scripts stored by a site without a click or tap in the last seven days of browser use. A site may store up to 60% of the disk in Chrome, Edge and Safari 17 and later, and in Firefox the smaller of 10 GiB and 10% of the disk.
- Persistent storage: the page asks once, on the first input, where the browser offers it, which is secure contexts only (HTTPS or localhost, not plain HTTP over the private network). In a fresh profile Chromium refuses, since it grants by engagement, and Firefox asks the player. The game is not told the answer yet, so its menu cannot warn the player yet.
- **Settings** (P6.7) are written by the game when they have changed, 0.7 s after the last click or key in the menus and when the page is hidden (`kmr_save_settings`), and stored at once. The desktop writes them when its window closes; a tab is closed without a word.
- If IndexedDB cannot be opened, the game runs with its files in memory only, and the page tells the player that nothing will be kept.
- One tab at a time is assumed: two tabs of the game would each write their own changes over the other's.

### 6.4 On-demand files

Entries marked lazy in the manifest (section 7) appear in directory listings with their size, and are fetched with a synchronous request the first time they are opened (T7e: a synchronous request from a worker works in Chromium, Firefox and WebKit, 2026-12-21: a 555 KB file in about 20 ms from a local server). As built (P5.6): `MemFS.addLazy` lists the file, `path_open` fetches it (`web/worker/assets.ts`, `lazyFetcher`, XMLHttpRequest) and checks its hash before the game reads it, and the bytes are kept in `kmr-assets`, so later visits have them from the start. A file that cannot be fetched fails to open (`EIO`). It is never taken for a deleted one. The mission files of maps and campaigns (`.dat`, `.map`, `.txt`, `.libx`, scripts) are **not** lazy: the map scanner checksums them for every multiplayer map (`src/mission/KM_Maps.pas:375-421`), which would fetch them all anyway. They are 31 MB gzip in the base release. Everything else in map and campaign folders is lazy: briefing audio, videos, script sounds, PDF manuals and data files that scripts load, 305 MB gzip (T0, 2026-12-02). So are speech and the menu videos. Opening a sound has the other sounds of its folder fetched in the background (P6.2, 8.1).

**Files of packs that come later** (P8.2; `web/worker/later.ts`). Most packs arrive while the game runs (7.2). Their files are listed from the beginning with their sizes, so the map lists are complete at once. When the game opens one whose pack is not here, the pack is fetched on the spot by a synchronous request, and the game stands still until it is there. The page shows what it waits for and how much is missing. Once a pack is here, its files stay in the browser's storage, on the disk. Opening one reads it into memory, and closing it gives the memory back (`MemFS.materialize`, `MemFS.closed`). A file that cannot be fetched fails to open, as an on-demand file does, and the page says that not everything could be downloaded.

### 6.5 Export and import

As built in P6.6, and in P6.17 for campaigns, music and graphics. Saves, replays and maps leave the browser as files and come in as files. That is how they move between browsers, devices and web addresses, which each have a storage of their own, and between the browser and the desktop game.

| Part | Does |
|---|---|
| `src/web/KM_WebFiles.pas` | `TKMFileButtons`: "Save to a file" and "Open from a file" on the pages for loading, replays, single maps and the map editor, under `KMR_BROWSER`; on the load page also "Save all to a file", on the campaigns' page also "Remove". `TKMOwnFiles`: the list "Music and graphics" in the main menu's options |
| `web/worker/transfer.ts`, `zip.ts` | In the game's worker, which has the files: reads what the player offers, checks it, stores it, and packs what goes out |
| `web/shell/files.ts` | On the page: opens the browser's file window, asks before anything is replaced, says what went wrong, hands files to the browser's downloads |

**One press for each.** The owner found the page's windows and explanations of the first version too many (2026-12-25). Saving hands the file to the browser, without a word. Opening shows the browser's own file window, and then the save or map is in the list, selected. The page speaks only when something would be replaced or went wrong, in one sentence with one or two buttons; when what came in is in none of the lists on the screen it says where it is; and when the work takes longer than 0.7 s it shows "Opening..." or "Saving...". A browser opens its file window only within a few seconds of the player's press. The press goes to the game first, and back; should that have taken too long, the page asks for a second press.

- **The file** is an ordinary zip whose paths are those of the game's folder (`Saves/My game/My game.sav`). Unpacked into the desktop game's folder, it is in its place there. One save or map gives one file; "Save all to a file" takes all saves and maps the player made or changed, the campaigns' progress, and the campaigns, music and graphics the player brought in, but not the game's own maps, settings, logs or `basesave`.
- **In** come such zips, the desktop game's files as they are, chosen or dropped on the page, and folders dropped on it. A save needs its `.sav`, `.bas` and `.rpl`; a map its `.dat` and `.map`. The folder follows from the path in the file where that names one, else `Saves` (`SavesMP` with a `.sloc`) or `Maps`.
- **Files may be a stranger's.** Each is read as the thing it claims to be before anything is stored:
  - Names follow the game's own rule for file names, Windows' rules, and allow no control or invisible characters. A zip with a path that leads out of it, or an absolute one, is refused as a whole. Whatever a zip says, a thing goes only into the one folder for its kind.
  - Only the file types a save or map has are taken. A file may have 64 MB, all together 256 MB and 1000 things; unpacking stops at the size the zip states.
  - A save's header is read as the game reads it, with the number of players checked, which the game itself does not do. A map may be 256 × 256 at the most, the game's limit. Progress may contain only the elements and attributes the game writes.
  - A map's script is taken as it is, as on the desktop. The game's interpreter runs it, and none of the calls it offers writes a file.
- **Version.** The game opens only saves of its own version (`GAME_REVISION`), so another version's save is refused at once, with both versions named.
- **Nothing is replaced unasked.** For something of the same name but other content the page asks once: keep both, or replace; for a save it says which is newer. Progress in a campaign is there only once: keep mine, or replace, with the mission each is at. Esc leaves it out. The very same content is not stored twice, but selected in the list all the same. The game's own maps are never replaced; a map of that name comes in as "(2)". An automatic save comes in under another name, since the game would soon overwrite it.
- **Afterwards** the worker writes back at once (6.3) and calls `kmr_files_imported` for each folder that got something. The open list is read again and selects it, and the call returns whether it did. While a game runs, only the settings change.
- **Campaigns.** A folder with an `info.cmp`, and all that is in it. Its three letters name it to the game, so there can be only one with them: another of the player's own asks "Keep mine" or "Replace", and one of the game's own is refused. Its list of missions is read with every count checked, as the game takes the numbers as they are, and each mission must have its `.dat` and `.map`. The game reads its campaigns again when their page is next open.
- **Music.** The kinds of files the game's own player takes (`.mp3`, `.mp2`, `.mp1`, `.ogg`, `.wav`), known by their beginnings. They join the game's tracks at once (`TKMMusicLib.Rescan`); the one that plays goes on.
- **Graphics** go where the desktop game has them, into `Modding graphics`: PNG files named after the list and the number of the picture they replace (`5_4.png`), with their masks (`a`, `m`) and offsets (`.txt`), or a name alone to leave a picture out. Those of one zip or folder stay together and are one entry. Free Pascal lacked the search for them (`TKMSpritePack.OverloadRXDataFromFolder` was for Delphi alone). A picture must be a whole PNG of at most 2048 × 2048; one the game still cannot read is left out and logged. The game takes them up when it starts, so the page loads itself again; not while a game is in progress.
- **Out again.** Only what the player brought in has "Remove", which asks once, as it may be the only copy.
- **Full screen.** The browser's file window may end it. That is not taken for the player's wish: the page enters it again with the next input.

---

## 7. Asset packs

### 7.1 Manifest

```json
{
  "format": 1,
  "gameRevision": "r16437",
  "packs": [
    { "id": "core", "sha256": "…", "size": 0,
      "files": [ { "path": "data/defines/unit.dat", "offset": 0, "size": 0, "sha256": "…" } ] }
  ],
  "lazy": [ { "path": "data/sfx/speech.eng/…", "size": 0, "sha256": "…" } ]
}
```

A pack is the listed files concatenated. Packs and lazy files are stored and fetched by hash.

As built (P5.6, P8.2, `web/tools/pack.ts`): the site holds `manifest.json` and `assets/<sha256>` for every pack and on-demand file, with a `.gz` and a `.br` copy beside each one that shrinks by a tenth or more. The manifest for the whole release is 1.5 MB, 450 KB gzip. Since P8.2 a pack may have these fields as well:

- `sent`: its size on the way to the browser, where compression makes it smaller;
- `later`: `true` for a pack that is fetched after the start, `"asked"` for one that is fetched only when the game opens a file of it;
- on a file, `part`: it is only a piece of a file, with the place where it begins and the size of the whole. The fonts are cut this way: the game reads the first fifteenth of a font unless it needs Asian letters.

`earlier.json` lists the packs the site had before, so that the page can make new packs from those a player has (7.3).

### 7.2 Groups

| Pack | Contents | Needed for | gzip, r16397 |
|---|---|---|---|
| `core` | `data/defines`, `data/text`, `data/gfx` without `video`, `data/cursors`, `Sounds`, `GUIMain.rxx`, `GUI_a.rxx` | Main menu | 19 MB |
| `game` | `Houses_a.rxx`, `Trees_a.rxx`, `Units_a.rxx`, `Tileset.rxx`, `data/sfx/sounds.dat` | Starting any mission | 9 MB |
| `maps` | Mission files of `Maps`, `MapsMP`, `Tutorials` and `Campaigns` (§6.4), campaign `info.cmp` and `images.rxx`, with `.mi` cache files generated at pack time | Map lists | 32 MB, plus 18 MB of campaign sprite packs |
| lazy | Speech per locale; everything else in map and campaign folders; `data/gfx/video`; the four plain `.rxx` packs used with alpha shadows off | On use | 70 + 305 + 4 + 9 MB |
| music | Not packed; streamed by path | On use | 87 MB |
| not shipped | The release's prebuilt `.rxa` atlases (203 MB, incompressible; the game makes them itself, §7.4), program files | | |

Sizes and the reasoning are in `trials/T0.md` ("KaM Remake release r16397").

As built. P5.6 made five packs of these groups, and the menu waited for all of them, 81 MB. Since P8.2 there are 38, in the order they are fetched (`exedir-kmr`, the r16397 release with the repository's `data/`; `trials/downloads.md` has the measurements):

| Pack | Packs | Files | Size | Sent (gzip) | Fetched |
|---|---|---|---|---|---|
| `text`: texts and definitions | 1 | 34 | 6.2 MB | 0.7 MB | Before the menu |
| `fonts`: the part the game reads | 1 | 8 | 1.0 MB | 0.6 MB | Before the menu |
| `menu`: `GUIMain.rxx`, `GUI_a.rxx`, `Tileset.rxx`, `sounds.dat`, `Sounds/UI`, cursors | 1 | 33 | 5.3 MB | 4.7 MB | Before the menu |
| `campaigns`: names and texts of all campaigns | 1 | 1,664 | 1.6 MB | 0.7 MB | Before the menu |
| `units`: `Houses_a.rxx`, `Trees_a.rxx`, `Units_a.rxx` | 1 | 3 | 8.7 MB | 8.7 MB | While the game runs, or when it needs them |
| `tutorials` | 1 | 53 | 0.4 MB | 0.1 MB | The same |
| `campaign/<name>`: missions and pictures; the two original campaigns come here, the others after `sounds` | 11 | 542 | 60.2 MB | 27.7 MB | The same |
| `maps`: `Maps` | 1 | 454 | 25.8 MB | 3.9 MB | The same |
| `sounds`: `Sounds` without `UI` | 1 | 9 | 3.8 MB | 3.3 MB | The same |
| `maps-mp/00` to `11`: `MapsMP`, spread by name | 12 | 1,494 | 78.6 MB | 18.5 MB | The same |
| `fonts-rest`: the rest of each font, one pack each, and one with the unused `.fnt` | 7 | 36 | 12.9 MB | 12.4 MB | When the game asks for Asian letters |
| on-demand | | 5,498 | 491.6 MB | 378.7 MB | File by file on use |

- **Why so many.** An update brings only the packs that changed: one text 1.2 MB, one map 2.1 MB, list included. With five packs it was 20 MB for either.
- `.tiles` files, which map scripts load (`src/scripting/KM_ScriptingActions.pas:4021`), are on-demand like other non-mission files.
- No `.mi` files are generated at pack time. The game writes the 264 `.mi` files itself (151 KB), and they are kept from then on (6.3). It can do so only when all maps are here, which the page tells it (`kmr_files_ready`). In the browser it then looks through them for 4 ms of each of the menu's frames (`TKMMain.CacheMaps`); all at once, the menu stood still for two seconds.
- **The packs that come while the game runs have a thread of their own** (`web/worker/download.ts`, `download-worker.ts`; 2026-12-25). It fetches, unpacks and checks them, and the game's thread gets pieces of half a megabyte and, at the end, a blob to store. Before, the game's thread did all that, and browsers hand over what has arrived before they ask for the next picture: on a first visit over 50 Mbit/s, eight waits of 55 to 89 ms in the first 15 seconds of a mission. Now there is one at most.
- First visit: 9.3 MB until the menu, without music (packs 6.65 MB, module 2.1 MB, manifest 0.45 MB), then 62.3 MB while the game runs. With brotli 8.0 and 53 MB.

### 7.3 Sources

- **URL.** Packs fetched from the asset host, cached in IndexedDB database `kmr-assets` keyed by hash. As built (P5.6, `web/worker/assets.ts`, `web/worker/idb.ts`):
  - Object store `blobs` holds packs and fetched on-demand files as blobs, keyed by SHA-256.
  - The manifest is revalidated on every visit (`no-cache`, ETag). So are the page's code and the module. The ETag comes from a file's contents, so a site put up again with the same files costs nothing.
  - **Compression.** The server sends the `.br` copy to browsers that take it, which they do over HTTPS and from localhost only, and otherwise the `.gz` one. The browser unpacks while the answer arrives.
  - Packs bypass the browser's HTTP cache (`no-store`), because this cache keeps them. Each fetched file's hash is checked before it is used or kept: with `crypto.subtle` in secure contexts, otherwise with `web/wasi/sha256.ts`. A damaged pack stops the start with a message asking for a reload; a later one is fetched again, and left out for this visit after the third time.
  - **Later packs** come one at a time (`web/worker/later.ts`). A download that broke off goes on from where it was (`Range`, answered with 206), unless the whole pack compressed is less than what is missing. Packs that compression does not shrink come in pieces of 1 MB from the start, because Chromium keeps loading what the page has called off while the game holds the thread up. All packs are loaded into one shared buffer, because browsers clear thrown-away buffers late. Without a connection the page tries again, less and less often, up to once a minute.
  - **In a room with others** the game does not stand still for a pack, as the server gives up who is silent for 20 seconds (T8.md, finding 11). Maps join the list as they come, a sound that is not here is not heard, and the button to begin, or to be ready, waits for the pictures every game loads and says how many MB are missing.
  - **After an update** new packs are put together from the ones in the cache wherever their files are in those. What is in which pack is written down in the cache (`packs`), and `earlier.json` says it for players who come from a site that did not do so. A player of the site with five packs fetches 3.5 MB, not 72.
  - After a successful load, entries the manifest no longer names are deleted.
  - Without IndexedDB the cache lives in memory, so every visit fetches everything.
  - Measured with the development server (`FLOW=revisit`): a repeat visit transfers no bodies at all, every file answering 304, and has the 195 MB of packs from the cache in 1.2 s (Chromium) and 2.3 s (Firefox).
  - On reload, Chromium with SwiftShader takes 3.9 s to create the WebGL2 context, against 15 ms on a first visit. Firefox takes 140 ms. This is attributed to the software renderer. In T7g a reload took 1.9 s in Chromium for it and 0.1 s in Firefox, and a first visit less than 0.1 s, again without a graphics card. The time on real hardware is in every report a visit sends (section 11, `start`).
  - Firefox, reloading while a game runs, now and then fails to load one of the page's own files, or stops halfway through the worker's without an error (about one reload in ten on the busy build host, 2026-12-25; the server is never asked for the file, and more memory changes nothing). It passes within seconds. The page therefore loads itself again, up to three times, when one of its files fails or the worker has said nothing for eight seconds; after that it says that the game could not be loaded, with a button to reload (`again` in `web/shell/index.html`). Checked by `tests/web/t7/leave.mjs`: 13 rounds of 13 started in Firefox, two of them by a second or third try.
- **Local import.** The player selects their KaM Remake installation folder. The page hashes each file the manifest names (paths matched case-insensitively), reports anything missing or different, and stores the files in `kmr-assets`. From then on both sources look identical to the file system. As built (P5.7, `web/worker/own.ts`, `web/shell/own.ts`), reached with `?own` in the address:
  - **What is chosen.** The installation's folder, by the browser's folder window or dragged onto the page, or one `.zip` file of it. The game may lie deeper inside, and there may be more than one: the one that fits best is taken. The original Knights and Merchants, the folder `data` alone, the installer and other files are refused, each with its reason.
  - **What the folder need not have.** 30 of the game's files are texts that this repository tracks and may be newer than the release; at present two are (`data/defines/tiles.json`, `data/text/text.cze.libx`). The site gives these itself, 1.1 MB, in `open/<hash>`, listed in `own.json` with the release the rest is from (`web/tools/open.ts`). None is a file of the original game. Nothing is fetched from `assets/`, which need not exist.
  - **What is missing or different.** Without any file of the packs every game needs (`isNeeded` in `web/worker/own.ts`) the game does not start; the page says in one sentence what is wrong: another version, or the first file that is missing. A map or campaign that is not whole is left out, as are single on-demand files; the page names the first of them before the game starts, and says nothing when all is there.
  - **Storage.** The packs are put together in the page and kept under the hashes they have on the site, so an ordinary visit finds them too. On-demand files are kept in bundles of up to 150 files or 8 MB, since one write for each of the 5,492 took most of the import. The entry `own` records what there is and where; it is written last, so an interrupted import starts over.
  - **Later visits** ask for nothing. When the site has changed, new packs are made from the old ones and the site's own files, and the folder is asked for only if that is not enough. `?own=again` asks for it anyway.
  - **If the browser refuses to keep the files,** the game runs for this visit from the chosen files, and the page says so.
  - A page outside a secure context (plain `http`, as in a home network) has no `crypto.subtle`; hashing then takes our own code, which is slower.
  - **Measured** on the build host with the whole release, 10,000 files and 700 MB, from choosing the folder to the report (2026-12-25): Chromium 18 s at a plain address and 11 s at a secure one, Firefox 33 s at a plain one. From a .zip file of 770 MB: 48 s and 45 s. The next visit has the game in 4 to 5 s.
  - **On phones.** The folder has to be on the phone first, and the release is a Windows installer, which a phone cannot unpack. So a PC is needed once in any case, and what matters is how the files get into the browser:

    | | Folder | .zip file |
    |---|---|---|
    | Chrome on Android | from version 132 | yes |
    | Firefox on Android | from version 142 | yes |
    | Samsung Internet | from version 29 | yes |
    | Safari on iPhone and iPad | from version 18.4, on paper | on paper; the game itself starts in Safari's engine here, on an iPhone it has not been tried (T8.md, finding 9) |

    The versions are from the browsers' documentation. Tried here, with touch and a phone's screen sizes, was the .zip file in Chromium and Firefox on the build host; no real phone yet. **Proposal for a phone player:** on the PC, make one .zip file of the installed folder, copy it to the phone and choose it on the page, once. The page offers that first on a touch screen and says so. The phone needs about 1.5 GB free while importing, and may delete the .zip file afterwards.

The manifest holds paths, sizes and hashes only, so the site can publish it without publishing the files.

### 7.4 Atlases

The game lays its sprites out in atlases at every start, from the `_a.rxx` packs. The release brings the finished atlases as `.rxa` files, but they are 203 MB and do not compress, against 9 MB of packs, so they are not in the site (T0, 2026-12-02).

**Nothing is stored** (P6.5, 2026-12-26). The plan was to write the finished atlases into the player's storage on the first run and to load them afterwards. A stored atlas saves the layout and the copying, but it has to be unpacked and sent to the graphics card just the same, and it holds more than the pack does. The measurements showed that most of the work was not needed at all, on a first visit either:

- **The layout** compared every sprite with every other one to sort them by size, and looked through full corners of an atlas again and again. Now each size gets its place at once, and each part of an atlas knows the widest and the highest place still free in it (`KM_BinPacking.pas`). The rule by which sprites are placed is the same; only sprites of equal size may come in another order.
- **Copying** goes row by row, not pixel by pixel (`TKMSpritePack.PrepareAtlases`).
- **Unpacking** ended in a checksum over everything that came out, nearly half of its time. The page has checked these files by their hash when they came, so the browser version leaves it out for sprites and fonts (`NewResourceDecompression`). Saves, replays and what comes over the network keep it.

On the build host, both versions one after the other under the same load: a mission's sprites take 1.0 s instead of 1.8, the game's own part of the start 0.61 s instead of 0.95 (`tests/web/t7/starting.mjs`).

### 7.5 Without a connection

Who has been there once can start the game, play what the device has and save, without a connection (P6.15). The packs are in the browser's storage already (6.4), so what lacks is the page itself.

- **The shell** is all the page needs to start: its scripts, `kmr.wasm` and `manifest.json`, about 10 MB. `web/tools/shell.ts` lists its files and their hashes in `shell.json`, as the last step of every change to a site. The service worker (`web/shell/sw.ts`) keeps one whole shell of one version in the browser's cache storage. The page registers it once the game runs, and lets it look for a new version at every start.
- **With a connection nothing changes.** The page always asks the site first, so an update arrives at once, and the packs are fetched as before. The browser's copy is used when the site does not answer, or not within six seconds, or says that it is out of order (a status from 500 on).
- **Never two versions at once.** A page that began with the kept shell gets everything of it, its workers' scripts too. A new version is fetched beside the old one and takes its place when it is complete and every hash is right.
- **A password in front of the site.** Only the browser itself can ask for it, not a service worker. Any answer but a good one or an outage therefore makes the service worker take itself out and load the page once more, which is then between the site and the browser. The page puts the service worker back when the game runs.
- **What is not there:** music, speech, the campaigns' voices, films, and the media of multiplayer maps are fetched when the game first wants them (6.4). Speech, voices and map media are kept from then on; music and films only as long as the browser's ordinary cache has them. Without a connection the game goes on without what is not there. All of it together is up to 480 MB, so nobody gets it unasked.
- **Secure addresses only.** Browsers have service workers for HTTPS and for the machine itself, not for a plain HTTP address in the home network.

---

## 8. Audio

### 8.1 Effects

`KM_Sound` keeps its logic: a pool of 32 slots, each with one OpenAL buffer and source (`src/media/KM_Sound.pas:12, 31, 257-258`). The stand-in `OpenAL` unit implements the 21 functions over these imports:

```pascal
procedure audio_buffer_pcm(aBuffer, aFormat, aFrequency: Integer; aData: Pointer; aSize: Integer);
procedure audio_buffer_encoded(aBuffer: Integer; aData: Pointer; aSize: Integer);   // OGG bytes; the host decodes
procedure audio_source_play(aSource, aBuffer: Integer; aGain, aX, aY, aZ, aRefDist, aMaxDist, aRolloff: Single; aLooping: LongBool);
procedure audio_source_stop(aSource: Integer);
procedure audio_source_gain(aSource: Integer; aGain: Single);
procedure audio_source_position(aSource: Integer; aX, aY, aZ: Single);
procedure audio_listener(aX, aY, aZ: Single);
```

- **State without asking the host.** The only state query is "is this source still playing" (`src/media/KM_Sound.pas:525`). The stand-in answers from its own record of start time, duration and looping.
- **Duration of OGG sounds** is read in Pascal from the Ogg container (last page's sample position ÷ sample rate), so it is known at once.
- **Distance.** The game sets `AL_LINEAR_DISTANCE_CLAMPED` with reference distance 4, a maximum distance and rolloff 1 (`src/media/KM_Sound.pas:246, 669-671`). Web Audio's panner has the same model: `distanceModel = 'linear'` with the same three parameters.
- The host creates the audio context on the first click or key press. Until then, play commands are dropped.

As built (P6.1; `src/web/shim/openal.pas`, `web/shell/audio.ts`):
- **Calls.** `audio_source_play` also carries `aRelative`: a source that follows the listener plays without a panner.
- **Samples cross once.** `KM_Sound` uploads a sound's samples on every play. The stand-in knows them again by an FNV-1a hash of their bytes, size, rate and format, and the page keeps each sound it was sent.
- **Delay.** A play is posted at once with the commands before it, the rest at the end of the worker's task. The first version batched everything per task: the click that starts a mission played its sound only after the mission had loaded, up to 2.1 s late. Each play carries its moment in time both threads share, and the page measures the delay (`kmrAudio.engine.stats()`). In Chromium with music playing: 3–5 ms on average, 16 ms at most; without music, 0.1 ms.
- **Audio context** at 44.1 kHz (8.2), created on the player's first input; on touch, the release starts it. It has 30 ms ready (`latencyHint: 0.03`). At first it was the least the browser offers, 10 ms, and the sound crackled all the time on the owner's laptop (Linux, Chrome; T7f). That the small buffer was the cause is likely, not shown (8.4).
- **One stream to the device** (2026-12-27), on everything but phones and tablets. Chrome closes the stream of a page that has been silent for half a minute and opens another at the next sound, and the sound chip goes to sleep in between. A constant of 0.00001, 100 dB below full scale, keeps it open from the first input on (`AudioEngine.steady`). A film's sound goes through the same stream (8.3). On a phone the stream still closes, for the battery.
- **The mix** of sounds and music goes through one curve before it leaves (`bent`). Up to four fifths of full scale it changes nothing; above that it bends towards full scale, so that many loud sounds at once are not cut off, which would crackle too. In the big battle the mix reaches 0.6 at the volumes a new player has, so it matters only with the volumes turned up. A `DynamicsCompressorNode` would do as well, but leaves a different loudness in Chromium and Firefox (`tests/web/t7/limiter.mjs`).
- **Checked offline** in Chromium and Firefox (`tests/web/flows/audio-probe.js`, an `OfflineAudioContext` through the page's own engine):
  - with the game's listener 24 above the map, every placed sound's level equals OpenAL's linear clamped gain to three decimals, out to the 32-tile maximum;
  - east pans right, west left, straight below is centred;
  - 32 sources at once give 32 times the level of one, up to where the mix bends;
  - gain changes, stops and loops behave.
- **Checked live** in Chromium, and with P6.2 in Firefox too: its audio context needs a sound server, which the test image now has.

As built (P6.2; the same files, and `web/worker/assets.ts`):
- **OGG sounds** cross once, as their file. `KM_Sound` keeps `NO_OGG_SOUND` and has a `KMR_WEB` block that calls two things of the stand-in: `alutLoadOGGFile`, which returns the file, its sample rate and its length in samples, and `alBufferData` with OpenAL's own format number for a whole Vorbis file (`AL_FORMAT_VORBIS_EXT`).
- **Length.** For all 69 OGG files of the release it equals ffprobe's to the sample, and what Chromium, Firefox and WebKit decode to within half a millisecond.
- **Decoding** (`decodeAudioData`) starts at a sound's first play, so that play is later by the time it takes: up to 0.24 s for the map played in the test container, about a second at most for any file of the release (the longest lasts 131 s). Stops, gain and position changes reach a play that is waiting. A browser that cannot decode a file plays nothing and says so once in the console.
- **Loudness as OpenAL has it** (`levelOf`), measured against OpenAL Soft and read in its source:
  - a stereo sound has neither distance nor direction, wherever it is placed; most of the release's OGG files are stereo;
  - gain times distance is held at 1 (`AL_MAX_GAIN`). Scripts ask for gains up to 4 so that a placed sound carries;
  - a mono sound that follows the listener (clicks, voices) plays at √½ on each side, as one straight ahead. P6.1 played these 3 dB too loud against the sounds of the map.

  The distance is therefore computed by the page, and the panner gives the direction alone.
- **Sounds on demand.** Speech and map sounds are fetched when the game opens them (6.4), which holds the game up for the fetch. The first one opened in a folder has the others of that folder fetched in the background, so this happens once for a unit type or a map, not at every new word. Music is left out.
- **WAV files of unknown length.** A program that writes WAV to a pipe puts $FFFFFFFF as the length of the samples. P6.1's reader never came back from such a file; it now takes what the file holds. No file of the release is like that.
- **Checked by listening.** The browser image runs PulseAudio with a silent device; `check.mjs` records what a browser plays and `listen.mjs` finds tones and known files in it (`FLOW=sound-map`, `voices`, `release-map`; WORK.md P6.2).

### 8.2 Music

The stand-in `Bass` unit implements the 11 functions over:

```pascal
procedure music_play(aChannel: Integer; aPath: PAnsiChar; aLen: Integer; aGain: Single);   // 0 = track, 1 = briefing or other
procedure music_stop(aChannel: Integer);
procedure music_pause(aChannel: Integer);
procedure music_resume(aChannel: Integer);
procedure music_fade(aChannel: Integer; aTargetGain: Single; aMilliseconds: Integer);
```

The host plays through an audio element per channel, streaming from the asset source. End of track arrives as `kmr_music_ended`. Track discovery (`ScanTracks`, `src/media/KM_Music.pas:292-302`) uses `FindFirst` over `/kmr/Music/`, which the file system answers from the manifest without fetching anything.

As built (P6.3; `src/web/shim/bass.pas`, `web/shell/music.ts`, `mp2.ts`, `mp2-worker.ts`):
- **No audio elements.** The game's tracks are MP2 (MPEG-1 Layer II, 192 kbit/s). Neither Chromium nor Firefox decodes MP2: Web Audio refuses it and media elements answer "no" (probed 2026-12-22). They do take MP3, Ogg Vorbis and Opus.
- **Decoded in the page,** so that the files stay as the game has them and the local-import source (7.3) plays them too. The decoder is JSMpeg's (MIT; based on kjmp2), with its dequantisation replaced by the standard's.
  - kjmp2's fixed-point form spaces N levels as N + 1 and drops the factor C, which made the music half as loud and the high subbands quieter still.
  - Against ffmpeg on a whole game track: SNR 64.8 dB, gain 1.00002, no delay, and all of the difference in the 70 frames where ffmpeg clips the track's peaks at 1.0. On a test tone file without clipping: 86.8 dB.
  - The window and matrixing are checked against the standard's structure (`tests/web/mp2.test.ts`).
- **Chunks.** A decode worker sends one-second chunks, twenty seconds ahead; the page gives each to the browser at once, back to back into one gain node per stream. From there on they play without the page's thread, which can stand still for seconds. Until 2026-12-27 it was two seconds, and a thread that stood still for longer left a hole (8.4). At the music's own 44.1 kHz the chunks join sample-exactly (`tests/web/flows/music-probe.js`, both browsers). Should a browser mix at another rate, Chrome played one wrong sample at every join, 35 dB below full scale; since 2026-12-27 each chunk begins with the last sample of the one before, and nothing is left of that (`tests/web/t7/seams.mjs`). Each chunk's end also drives the decoding on, since a hidden page's timers slow down but its audio does not.
- **Other formats** a player drops into `Music/`, and briefing voice-overs (`.mp3`), go to the browser's own decoder whole.
- **Calls.** Streams are BASS handles, not channels; `music_gain` is added. Pause keeps the unplayed part of the queued chunks for resume. Volume, slides and state are kept in the stand-in (`BASS_ChannelIsActive`, `BASS_ChannelGetAttribute`).
- **Files.** The pack tool lists `Music/` as on-demand files (89 MB). The worker hands the page the asset's address, fetched in the background, or the bytes when the file is in memory.
- **`KM_Music` names the file** with `PChar(FileName)`. Without `UNICODE`, as in every Free Pascal build, that reads the UTF-16 name as bytes. It now passes UTF-8 there, two lines, which fixes the native Free Pascal builds too.
- **Checked in Chromium** (`FLOW=music`, `FLOW=briefing`, trace of the music commands):
  - the menu track waits for the first click, then plays, fading in over 500 ms;
  - a track's end (`kmrAudio.music.skip()`) moves the game to the next;
  - a campaign briefing fades the music out over 2 s, pauses it, and plays the voice-over; after it the music resumes and fades in;
  - the mission's music plays on.
- **No jumps, no holes that crack** (2026-12-27). If nothing follows a chunk in time, the music fades out over its last 30 ms, and in again when it goes on. Pausing, stopping and changes of volume take 5 to 30 ms as well, and so does the end of a sound that is cut off (8.1). Nothing is ever played twice: a chunk is one buffer source, which plays once.
- **The next track** is fetched ten seconds into the present one (`music_next`, from `TKMMusicLib.TellNext`), but not before the packs are here that every mission needs: on a slow line it took a third of it from them. Before, a track's end was followed by the silence of a download, on a slow line several seconds.

---

### 8.3 Films

The original game's short films, at the places where the desktop version plays them: two when the game starts, logo and introduction when a campaign is opened for the first time, and one at a mission's victory or defeat.

- **The game chooses, the page plays.** `src/web/KM_Video.web.inc` is the browser's version of `KM_Video`. It finds the file as the desktop does, the player's language first, and calls `sys_film_play`. The page (`web/shell/film.ts`) lays a `<video>` over the canvas and answers with `kmr_film_ended`. Input goes to the game as always: a press, a letter, Space, Enter or Escape skips the film, P pauses it, the arrows go a second back or forward. A press during the opening leads straight to the menu.
- **A film never holds up the game.** If it cannot be fetched or played, it is over at once. If it does not come, or stands still, it is over after four seconds, and so are those that were to follow it.
- **Fetched when it is played,** as an on-demand file (6.4). The browser streams it. The start of the game waits for none.
- **The opening comes by itself once.** A page is opened far more often than a program is started. After that the game's own setting for it is off, and who turns it on has the opening at every start. A visit that is measured (`?stats`, `?bench`) has none.
- **Sound.** Browsers let no page be heard before the first press or key, unless the player comes often. The opening is then silent.
- **On at first,** unlike on the desktop. The settings have the desktop's switches for films, on a site that has any.
- **The files.** The release has them as H.264, MPEG-4 and MP3 in AVI and MP4, which not every browser plays. `tools/films.sh` makes WebM of them, VP9 and Opus, and a file for each language where one film holds several. `tools/web.sh films` puts them into a site. They are the original game's and are not in the repository. A site without them never mentions films.

- **The sound** goes through the page's one audio context where that is held open (8.1), so that a film opens no second stream to the device. Elsewhere, and before the first input, the video element plays it.

### 8.4 When the sound breaks

After the first round between two players (2026-12-27) the owner's laptop had crackled, gone silent for seconds and repeated three seconds of music. The same laptop had been clean the day before, with the same `audio.ts` and `music.ts`. What can cause which, recorded from the sound device (`tests/web/t7/engine.mjs`, `follow.mjs`):

| What stands still | Heard | The browser's count of gaps | The sound's clock |
|---|---|---|---|
| The page's thread, less than the music's supply | nothing; new effects come late | 0 | goes on |
| The page's thread, longer than the supply | silence until it is back | 0 | goes on |
| The page's process | silence | counts | goes on |
| The browser's sound process | silence | 0 | stands still |
| The computer's sound server | silence | 0 | stands still |
| PipeWire only: another program in its chain | silence for every program | 0 | goes on |
| PipeWire only: processors that are too busy | pieces of 21 ms missing, which is crackling | 0 | goes on |
| PipeWire only: a second program that asks for 128 samples at a time, processors too busy | constant crackling, 1,301 holes in 18 s; as many with 100 ms ready in the page | 0 | falls behind, 5 s in 23 |

- **The page itself does not repeat music.** That was tried as if it were wrong. In a world of the test's own, with clocks that stand still, answers that come late, pauses, changes of track and a browser that stops the sound, the player of the round was heard for 627 minutes and today's for 1,134 (`tests/web/music-order.test.ts`): no part of a track came twice. Neither did it in Chrome with the same troubles, where every start of a chunk was written down (`engine.mjs`). One track of the game repeats itself: "Middle Ages Horn" plays one phrase of 3.7 seconds over and over in its first 24 seconds. The owner says that it was not that. A sound card plays its own buffer round and round when nobody refills it, and these containers have no sound card.
- **What it was** (shown by the laptop's own log and by its owner, for whom the game is clean without it): a noise filter for the microphone, DeepFilterNet, inside PipeWire. It works in the one thread that also feeds the speakers, and lets that thread sleep until its neural network has answered. When the network is slow the speakers get nothing in time, and after a second of delay the filter ends PipeWire with it. With such a filter here, made slow: 7 holes in 5 s, the sound's clock standing still, then no PipeWire any more, with the same message as in the laptop's log. With 100 ms ready in the page instead of 30 there were 5 holes and the same end, so a larger buffer is no cure. `node.passive = true` in the filter's `capture.props` lets it rest while nobody records.
- **The sound comes back by itself** (2026-12-27, `AudioEngine.mend`). When the computer's sound system goes away, Chrome sends the context an `error`, suspends it and leaves it so. Three things about Chrome 156, all recorded here (PipeWire ended and started again under the page):
  - A `resume` while there is no sound system fails, and every `resume` after that does nothing. The page used to ask at every click, so one click in those seconds made the game silent for good.
  - `suspend` and then `resume` tries it anew each time. The page does so every second, and the music goes on where it stopped, about a second after the system is back.
  - It has to be the same context. One that is made after such an outage says that it runs, and nobody hears it, in a page loaded again as well, although films play. Only another start of the browser is likely to help there, so the page never makes a second context while it plays.
  - It begins only with that event. Tried in the real game with everything written down that the page asks of its context: before the first press, behind another tab, during a film and on a computer without sound it asks for nothing. Firefox 159 recovers by itself, and WebKit on Linux says nothing and stays silent.
  - Safari on an iPhone calls a context "interrupted" after a call or behind the lock. The next press resumes that as it does a suspended one. From its bug lists, not tried on a device.
  - A film whose sound goes through the context (8.3) plays on meanwhile. One with a stream of its own is over in Chrome when the system goes, and the game goes on; in Firefox it plays on in silence.
- **What the page can do** besides that is to need nobody: twenty seconds of music are with the browser, effects that come more than half a second late are left out instead of all at once, and every break fades. Against a sound server that stands still a page can do nothing.
- **The game counts for itself** (`web/shell/soundlog.ts`, `web/worker/pace.ts`), in games with others and in missions longer than five minutes, at a server that keeps reports (`GET report` answers 204). For every ten seconds: how long the sound's clock stood still, the browser's gaps, how late the page's thread was, what came late or was left out, holes and jumps in the mix, the game's frames and steps, and how busy the processors were by the browser's word. Beside that, notes with the time: a hidden window, a new track, a long task. It is sent every minute, and nothing of it is shown.
- **The sound test**, `?bench=sound` (`web/shell/soundtest.ts`), is for a player whose sound breaks where ours does not. One press starts it. The heavy saved game plays its battle and its music, the view moves, and the game stands still now and then as it does while it waits for another player. The short one takes about two and a half minutes: three ways to play the sound come twice each, in an order that changes and is not shown: as it was before 2026-12-27, as it is, and as it is with 100 ms ready for the device instead of 30. The long one takes twenty, ten as it was and ten as it is, for a fault that needs its time. The player presses "Bad sound" whenever it is. The presses, the counters above, and at each press the last five seconds of what the page gave to the browser go to the test server: if those are clean while the player hears crackling, the fault is behind the page. The page shows which way was bad how often. It has no connection and no second player.
- **A container with a limit on processors crackles by itself.** When the quota is used up, everything in it stands still until the next tenth of a second, and one buffer is missing each time: 990 holes of 31.9 ms in 155 s. In a multiplayer round of 16 minutes it was three or four buffers, and none without a quota. Recordings need a few fixed processors (`--cpuset-cpus`) and a limit (`--cpus`) above their number.

## 9. Networking

As built in P7.1 to P7.6. A site offers multiplayer only if it says that it has a relay (`"relay": true` in its `manifest.json`, put there by `tools/web.sh relay`). Without that word the button is hidden, as it was before.

### 9.1 Client transport

`src/web/net/KM_NetClientLNet.pas` takes the place of the desktop's unit of the same name, with the same class and the same public members, so nothing above the transport changes. The host's side is `web/worker/net.ts`; the calls between them are in `src/web/net/KM_HostNet.pas`:

```pascal
function  net_available: LongBool;                                       // the site has a relay
function  net_open(aHost: PAnsiChar; aLen, aPort: Integer): Integer;     // a connection's number
function  net_state(aId: Integer): Integer;                              // connecting, open, closed, or why there is none
procedure net_send(aId: Integer; aData: Pointer; aSize: Integer);
function  net_unsent(aId: Integer): Integer;
function  net_read(aId: Integer; aData: Pointer; aMax: Integer): Integer;
procedure net_close(aId: Integer);
function  net_get(aUrl: PAnsiChar; aLen: Integer; aIsUTF8: LongBool): Integer; // a page of the master server
function  net_got(aId: Integer): Integer;                                // its size, "not yet" or "failed"
procedure net_take(aId: Integer; aData: Pointer);
```

The game asks for what has arrived, from `UpdateStateIdle`, in the order it came. That is where the LNet transport delivers as well, and nothing calls into the game while it is at work. The framing above (`src/net/KM_NetClient.pas`) reassembles packets from a stream of bytes, so the borders of WebSocket messages mean nothing.

### 9.2 Relay

`services/relay` (Go). It is reached at `relay/` beside the site, through the site's own server, so it needs no address and no certificate of its own.

- `play?pass=<pass>&host=<name>&port=<n>`, binary messages. The site's server checks the pass and hands the connection on to the relay (`/connect` there); the page has asked for it at `relay/pass` right before. A pass is good for one connection within a minute. Safari sends no password with a WebSocket, so a proxy that asks for one has to leave `/play` open, and this is what guards it (`services/relay/README.md`, "The way in"). It is the same in every browser. The relay opens a TCP connection with `TCP_NODELAY` and copies bytes both ways. It sends the one text message `connected` once the server has answered; before that the game counts as connecting.
- Close codes: 4001 not a server it leads to, 4002 the server does not answer, 4003 too many connections; 1000 when the server closes.
- **Allow-list:** the servers it was started with. Only if it was started with a master server as well: that one's list, refreshed every 30 seconds, the listed port alone, and never an address of a private network, whatever a name on the list leads to.
- Limits for each player's address: connections at once, and bytes per second.
- The page contacts nothing but these paths of its own site, whatever address the game asks for.
- While there is a connection to a server the page holds a lock (`navigator.locks`), so that Chrome does not freeze its tab to save power and leave the others waiting (T8.md, finding 2).
- A connection on which nothing has come for 15 seconds is given up, and the game makes another (`silence` in `web/worker/net.ts`). The game's server says something every second. An iPhone may have a connection after its lock that says it is open and is dead. Only time in which the game was asking counts, one second at most for each time, so a page that was stopped or was loading does not lose a good connection.

### 9.3 Master server

The list of servers is asked for at the relay, too:

| Path on relay | Without a master server | With one | Kept for |
|---|---|---|---|
| `master/serverquery.php` | the relay's own servers | those and the master server's | 5 seconds |
| `master/announcements.php` | a text file, or nothing | the master server's | 5 minutes |
| `master/maps.php` | nothing happens | passed on | |

`serveradd.php` does not exist here: nothing announces a server.

### 9.4 The server

`services/gameserver` is the game's own dedicated server for Linux, unchanged. `tools/multiplayer.sh` starts it with the relay in a Docker network that leads nowhere else: neither can reach the network of the house or the internet, and neither can be reached but through the site's server.

The server knows players by their address, and all browsers come from the relay's. So the relay tells our own server whose connection it is, by a mark that says nothing else, and a ban from a room goes by that (`services/relay/README.md`, "Whom a ban meets").

### 9.5 Not in the web build

- The search for servers in the local network: the poller has a scanner that finds nothing.
- Starting a server inside the game, and typing in a server's address: the two buttons are hidden, as a page can be no server and the relay leads to listed ones only.

---

## 10. Input

Captured on the page's main thread and forwarded to the worker in order.

- **Coordinates.** The canvas fills the window, and its backing size equals its size in CSS pixels. The game's UI does not scale, and on a dense display device pixels would make it unreadably small. The browser scales the canvas up, as Windows does for the native game. Where the window is smaller than the 1024 x 768 the interface needs, as on a phone, the backing size is the smallest of the window's shape that holds 1024 x 768, the browser scales it down to the window, and pointer positions are scaled to match.
- **Buttons.** 0 → left, 1 → middle, 2 → right. The context menu is suppressed. Pointer capture is taken on press so the release arrives even outside the canvas.
- **Shift state.** Built on every event from the modifier keys and the pressed-buttons mask.
- **Wheel.** Deltas are normalised to pixels and accumulated; one step per 100 pixels; sign flipped so that wheel-up is positive, as on Windows.
- **Keys.** `KeyboardEvent.code` maps to a Windows virtual-key code by physical position (letters, digits, function keys, arrows, numeric pad, punctuation). `aIsFirst` is the inverse of the event's repeat flag.
- **Text.** `kmr_char` is sent on key-down when the event's `key` is a single character and neither Ctrl nor Meta is held. It takes a code point; the game receives UTF-16 units (`KeyPress(WideChar)`, which is `Char` in the Windows build), a character beyond the basic plane as two calls, as Windows sends it.
- **Paste.** `kmr_paste` sets the text the game's own paste (Ctrl+V in `KM_ControlsEdit` and `KM_ControlsMemo`) inserts; it does not echo back to the system clipboard. The host calls it just before it forwards the Ctrl+V: the page holds the key until the paste event brings the text; the SDL host reads the system clipboard on Ctrl+V. Text the game copies goes to `sys_clipboard_write`. Only a paste that a Ctrl+V started reaches the game: on Linux a middle click pastes the primary selection, which would otherwise leave Ctrl+V held.
- **Pointer position.** Every pointer event also sets the position the game reads outside its handlers (edge scrolling, `GetCursorPos`). Until the first one it is the centre of the screen, where it scrolls nothing.
- **Focus.** When the canvas loses focus or the page is hidden, the shell sends key-up for every held key and button-up for every held button, then `kmr_focus(False)`.
- **Touch** (`web/shell/touch.ts`, basic touch of PLAN section 1), outside a mission and on a device whose main pointer is a mouse. Gestures become the mouse input the game already takes: a tap is a left click; a press held 500 ms is a right click; one finger dragged is a left-button drag; two fingers dragged are a middle-button drag at their midpoint, which is the game's own drag-scroll; pinching sends a wheel step for each 15% change in finger distance, restarting the drag-scroll around it, as the drag keeps the map under its starting point at the zoom it began with. A third finger is ignored. A finger lifted within 8 pixels of a screen edge leaves the pointer 8 pixels inside, as the game scrolls while the pointer rests at an edge. Touches do not move the focus, so the on-screen keyboard stays up while the player taps the game. The first touch shows two buttons: the keyboard, a hidden text field whose characters reach the game as `kmr_char` and whose Backspace and Enter as keys; and full screen. A phone's keyboard hands over the whole word with every letter and may change it afterwards, so the game is told what became different in the field (`tests/web/t7/typing.mjs`). In a mission the keyboard goes when there is nothing left to type into. The keyboard overlays the page rather than resizing it (`interactive-widget=overlays-content`).
- **Fingers in a mission** (P6.16; `src/web/KM_WebFingers.pas`, `src/web/KM_InterfaceGamePlay.fingers.web.inc`). On a device whose main pointer is a finger (`pointer: coarse`), the page asks for a screen for fingers (`kmr_fingers`), and in a mission every touch goes to the game as it is (`kmr_finger`: down, move, up, or taken away by the browser) with the time it happened at, so a slow picture does not turn a tap into something else. A mouse or keyboard on the same device goes the way it always does, and what it does is unchanged. Menus, results and the map editor keep the touch of the point above.

  Four rules:
  1. One finger that moves on the map moves the map, unless it holds something.
  2. Two fingers always move and zoom the map and do nothing else. What the first one had begun is called off; a stroke shorter than 300 ms is undone.
  3. What builds or takes away waits for the button with the tick.
  4. What commands soldiers happens at once.

  | With a finger | What happens |
  |---|---|
  | A house is chosen in the panel | Its plan stands in the middle of the free map. Tapping or pulling moves it; while it is pulled it stands 46 pixels above the finger, and taken from there it does not jump. At the edge the map moves along. When the map moves the plan stays in view. The tick is grey where the game does not allow the house. It builds one house and puts the tool down, as a click without Shift does |
  | Road, field, vineyard | Strokes draw a draft in the game's own marks. A stroke that begins on a drawn piece takes pieces back, one that begins on a planned piece marks it to be taken back. The tick lays what the game allows at that moment, one piece with each picture. The tool stays on until it is dropped with nothing drawn, or its button is pressed again |
  | Taking plans back | The same: mark, then the tick. A house asks in its own page, as always |
  | A tap on the map | What lies under it, or the nearest within 24 pixels: soldiers before citizens before houses. With soldiers chosen, a tap on an enemy attacks and a tap elsewhere sends them |
  | Held for 350 ms, then pulled, with soldiers chosen | The direction they will face, in the game's rose, three times as large. A second finger calls it off |
  | The arrow at the lower right | Drops what waits there: first what is drawn, then the tool, then what is chosen (soldiers, a citizen, a house). Nobody is told anything, and an order that is about to go out does not. The mouse has no such button: with it, one of the four pages lets go, or another choice. A tap within 10 pixels of a button on the map does nothing |
  | Held with a barracks or town hall chosen | The flag of its gathering place, above the finger |
  | A control of the panel | The left button; held for 500 ms the right one, where the control has a meaning for it. A finger that began on a control does nothing to the map when it slides off it. Held, the button that splits a group takes one soldier from it, as Ctrl does with the mouse |
  | A number at the right edge | What the keys 1 to 0 do. Each one in use shows the picture of what it remembers: a tap chooses it, two taps go there. While something is chosen that no number knows, one free number stands below them, and a tap on it remembers. Held, a number remembers what is chosen instead, or forgets if nothing is |
  | The picture with the small arrow | The next house, citizen or group of the kind that is chosen, as its key does; only while there is another |

  How long a finger has been down, and whether a tap stays the only one, the game never tells by its own clock: that may be ahead of what it has heard. When the page stood still for more than a third of a second just after a finger had come down, one that had long moved seemed to be held, and the chosen soldiers were turned round where the map should have moved (shown 2026-12-28, six times of six, by `fingers.mjs`, part `stall`). So while a finger is down, and a second longer, the page tells with each of its own pictures until when all is told: that is three pictures ago, as the browser hands on in turns what waited while the page stood still. Moves that the browser has joined into one over more than 50 ms the page passes on one by one, each with its own time.

  An order by a tap waits 250 ms of that time: a second tap at the same place or a second finger within that time makes it none. After something was chosen or confirmed, a second tap at the same place does nothing for 400 ms. A plan or a draft belongs to its tool: another tool, another page or something chosen on the map ends it, nothing of it is built and it does not come back. A message leaves it as it is; in a pause it stays and the tick is grey.

  **Layout.** In a mission the page gives the game the window's own size in CSS pixels, at least 576 high beside the side panel, and draws up to 2.4 million pixels (a whole number for each of the game's). Below 560 wide or 480 high the panel does not stay: a strip of the game's boards below the map, or beside it on a screen on its side, holds the four pages, pause and speed (in a game with others, which has neither, a button for signals in their place: it stays pressed until the next tap on the map or the small map gives the signal, and a second tap on it lets go), and the panel comes over the map when it is needed. The chat and the list of players of a multiplayer game are no wider than the screen and stand at its top, as the phone's keyboard covers the lower half. The menus keep their own pages there but for one thing: in a multiplayer room the chat is above and the players below it, and the windows for a room's password are higher up, for the same reason (`LayoutForFingers` in `KM_GUIMenuLobby.pas`). The buttons the game lacked are its own stone buttons; the tick and the signs for pause and going on are drawn like the signs of the side panel (`src/web/KM_WebControls.pas`). The results after a mission, a page for 1024 x 768, are laid out anew on a smaller screen (`src/web/KM_GUIGameResultsSP.fingers.web.inc`): the figures beside the charts, or in turns with them where it is narrow. So is the page with all the figures behind them, which is also the one after a game with others (`src/web/KM_GUIGameResultsMP.fingers.web.inc`): the eleven kinds of figures in blocks of three or six, a button for those that have no room, and each chart below its list where it is narrow, beside it where it is wide. A finger pulls a list up and down there and in a mission.
- **Trace.** With `?trace` in the address, the page logs every event it sends the game to the console.
- **Browser shortcuts** (T7b). Default handling is prevented for every key while the canvas has focus, except for `isBrowserKey` in `web/shell/keys.ts`: F11, F12, Ctrl+R or Cmd+R, and Ctrl+F5. F5 alone goes to the game, which uses it. The keys that browsers never hand to a page in a normal window are Ctrl+N, T, W and Tab. The game binds none of them, but Ctrl+W closes the window, after the question about the running game.
- **A phone's screen stays on** (`web/shell/screen.ts`) while a mission or a replay is open and as long as the game is connected to others, a room included. It comes back when the player returns from another app. In the menu, in the results and when the game has stood still for three minutes the phone's own setting counts. Browsers have this (`navigator.wakeLock`) at a secure address only: at any other the phone goes to sleep as before.
- **Safari on an iPhone or iPad** (T8.md, finding 9). A finger that comes in from the side goes back to the page before, so the game keeps touches that begin within 30 pixels of the sides. The hidden text field for the keyboard is at the top there, as Safari moves the page up until the field can be seen. An iPhone has no full screen for a page, and so no button for it.
- **A browser that is too old** is told so in place of "Starting": one without `transferControlToOffscreen` or without the exceptions of WebAssembly that the program is built with (`tooOld` in `web/shell/index.html`; the versions are in PLAN.md, D5). On an iPhone the version needed is named, since there it is the system's.
- **On the home screen** (P8.3, `web/shell/app.webmanifest`). "Add to Home Screen" on a phone, or "Install" in a browser on a PC, gives the game an icon and a window without the browser's bars. On an iPhone that is the only way to the whole screen. Started like that on Android the page has no button for full screen. The browser's own words are all there is; the game does not ask anybody to install it. A secure address is needed, except on an iPhone. The manifest is asked for with the password a site may have in front of it, which browsers otherwise leave out.

  **The saves.** On Android and on a PC the app is the same browser with another window: the same saves, and nothing is downloaded again. On an iPhone it has a storage of its own: the game is downloaded once more, and the saves made in Safari are not there. They get there by a file ("Save all to a file" in Safari, then opened in the app). What is saved in the app stays in the app.
- **Escape in full screen.** Browsers leave full screen on Escape and do not pass the key on. In Chromium, on a secure address, the page therefore locks it (`navigator.keyboard.lock(['Escape'])`) while in full screen: a press goes to the game, and holding it leaves full screen. Firefox has no keyboard lock and Vivaldi 8.3 refuses it, so there Escape leaves full screen and a second press reaches the game.

---

## 11. Diagnostics

- **Log.** `gLog` writes to `/kmr/Logs` as today. Development builds mirror each line to `sys_log`.
- **Crash** (P6.10, `web/worker/crash.ts`). The export wrapper (3.1 rule 7) sends the exception's class and message. Where it was raised is gone by then, so the module tells the host each time one is raised (`sys_raised`, from the runtime's `RaiseProc`), and the host keeps the last three places. A fault, such as a division by zero, reaches the host as an error of its own with its stack trace (12). Either way the game stops, and the page says "The game stopped with an error." with two buttons: "Save report" and "Reload". The report is a text file made when the button is pressed: the error, the traces with the Pascal functions named from `kmr.symbols`, fetched only then (1.5), version and browser, and the last 200 lines of the game's log. It is sent nowhere.
- **Counters.** As built in T7 (`web/worker/stats.ts`, `web/shell/stats.ts`), loaded only when the address asks for them:
  - `?stats` shows a line at the bottom right with the frames of the last second and the longest time between two of them. It also sends a report of the visit to the server the page came from, after three seconds, every fifteen seconds and when the page is hidden: frame times and work per frame, automatic saves, draw calls, game and texture memory, the steps of the start with their times, hidden stretches, and the browser, screen and graphics card. The project's test server keeps the reports (`tools/web.sh reports <dir>`). Any other server refuses the first one, and the page stops sending.
  - `?bench` is the speed test: it loads the heavy saved game that `tools/web.sh bench` puts on a test site, shows it six ways in about a minute and a half, measures each and sends the result. The first part is the first seconds after loading, until all sounds of the battle have come; the others begin then.
  - `?bench=sound` is a test for the ear (8.4).
  - Both tell what became of the sound (`web/shell/meter.ts`): how loud the mix got, how many samples were beyond full scale, and, in Chrome from 146 on, how often the device had to wait for samples and for how long. In the test's part in the window's own size, three silent contexts set up in other ways run beside the game's, so that one run tells which of them the browser keeps supplied.
  - For each second: pictures shown, the longest wait, and how many of the pictures were drawn ahead. For the longest waits: the game's work before it and, for pictures drawn ahead, the page's own longest wait for a frame.
  - Not counted yet: network bytes, for P7.
- **Debugger.** Development builds carry DWARF for Chrome's WebAssembly debugging extension **(confirm: T1)**. Anything that can be reproduced natively is debugged in an SDL or headless build instead.

---

## 12. Behaviour that differs from the native game

Measured in T1 (`trials/T1.md` has the full table). These are properties of the target, not defects to fix, and code has to allow for them.

- **Faults are not exceptions.** Integer division by zero and a call to an abstract method trap: the export ends and Pascal code cannot catch it. Reading through a nil pointer does not fault at all; it reads address 0. Anything that relied on catching such a fault needs an explicit check. The known case is PascalScript's interpreter, which handles a script's division by zero by catching the exception (P2.7).
- **A trap ends the current export, not the module.** The export wrapper of 3.1 rule 7 cannot see it; the host does, as a runtime error. The host treats any trap as a crash: it reports it and stops the frame driver.
- **Threads never start.** Creating a thread raises nothing and its `Execute` never runs. The game's background jobs therefore run on the main thread (sections 1.4 and 4).
- **`Extended` is 64-bit**, as in 64-bit Delphi and unlike 32-bit Delphi and x86-64 Linux.
- **A single player's automatic save is made one frame after its tick** (section 4), before the next tick. The state saved is the same.
- **Files may still be on their way** (P8.2, `KMR_BROWSER` only). A campaign's pictures are loaded when it is first shown, not at the start (`TKMCampaign.GetBackGroundPic`), and stay on the graphics card only then. The credits load the one font they need in full (`TKMResFonts.LoadFull`), where the desktop loads all. If the sprites of a mission cannot be downloaded, the game shows its own error page and goes on (`TKMGameApp.LoadGameAssets`). Campaigns are then shown without a picture, and the credits without Asian letters.
- **Mono OGG sounds have their true length.** The desktop game takes every OGG for stereo (`KM_Sound`, `ov_pcm_total * 4`), so it counts a mono one as playing for twice its length, the second half silent. The web build reads the length from the file.

### 12.1 What single player lacks against the desktop game

As of the acceptance of P6.12 (2026-12-26). The missions, the opponents, scripts, saves, replays and the map editor are the desktop's own code and are not in this list.

**Left out, and it can be seen or heard**

- **The smoother animations.** The desktop has an option, off at first, that shows drawn steps between the steps of a movement. Its pictures are 213 MB. Movement over the ground is as smooth as on the desktop.

**Not possible, or only in another way**

- **Saves of the official release** (r16397) do not open. Nor do they on the desktop with this version of the game: a save belongs to its version. Its maps do.
- **Names in Chinese, Japanese or Korean** cannot be typed, as the game takes single keys and not what an input method composes. They are shown.
- **A map's script and texts** are edited outside: the map saved to a file, changed, and opened again. On the desktop they lie in the folder.
- **Without a connection** speech is missing until it has been heard once with one, and music and films may be missing even then (7.5).
- **One window at a time.** Two of them would write to the same storage.
- **Some keys belong to the browser:** Ctrl+N, T, W and Tab, which the game does not use, and in Firefox and Vivaldi Escape in full screen.
- **Mouse gestures take the turning of troops.** Vivaldi has them on by default, and they begin with the right button held and moved, as turning troops does. The page gets the press and about four pixels of movement, and once a gesture is recognized not even the release (tried with Vivaldi 8.3, 2026-12-27). Preventing the press, capturing the pointer and full screen change nothing. Locking the pointer while the button is held does, but the browser then writes a notice over the game and hides the pointer. So the page leaves it: the player turns the gestures off in the browser. A plain right click is not affected, nor are the middle button and any of the game's keys.

**Weaker than on the desktop**

- **What is saved lies in the browser,** which may delete it when space runs short, or with the browsing data. Saving to a file is the way to be sure.
- **The first time a kind of unit speaks,** the game waits for the sound to arrive.
- **If the browser takes the graphics away,** after a driver's fault for example, the game ends and has to be loaded again from its last save.
- **On a phone** the menu, the results and the map editor are the desktop's, made smaller. A mission has controls of its own (10, P6.16).

**Not known**

- **Safari,** on a Mac or an iPhone: never tried on a device. Its engine plays the game here in a stand-in, alone and with others (T8.md, finding 9).
- **Edge and Firefox on the owner's Windows PC** with the speed test. Both pass the checks on the build host (trials/browsers.md).
