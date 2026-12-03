# T2 appendix: audit of Delphi-only code blocks (work package P1.4)

Scope: the 47 game units that `headless-wasm` compiles and that contain Delphi-only conditionals, minus the units the web build replaces whole (`KM_Main`, `KM_System`, `KM_RenderControl`, `KromOGLUtils`, `KM_IoPNG`, `KM_DevPerfLog`, `KM_WorkerThread`). Read on 2026-11-26 against the working tree of that day, Free Pascal edits included. Line numbers are from before the fixes listed under "Status" below.
Build symbols assumed: FPC, KMR_WEB, KMR_HEADLESS, UNIX (also forced by `KaM_Remake.inc` under KMR_WEB), NO_ASYNC_LOAD,
DBG_SKIP_SECURE_AUTH, NO_OGG_SOUND, `MODE Delphi`. `LOAD_GAME_RES_ASYNC` is off (NO_ASYNC_LOAD). Not defined: WDC,
WDC64, WDC12PLUS, MSWINDOWS, USE_MAD_EXCEPT, VIDEOS, USE_VIRTUAL_TREEVIEW, PARALLEL_RUNNER.

- 194 rows are the `{$IFDEF WDC}` / `Defined(WDC)` conditionals of the list. Rows marked **‡** are 5 more WDC-only
  forms found in the same files: two `{$IFNDEF FPC}` blocks and three `WDC64` tests.
- Line = line of the opening directive.
- Classing rule used: a block that only imports units or declares locals/hint directives is **dead** (its FPC
  sibling, if any, is named in the "FPC branch" column); behaviour is classed where the code runs. An FPC branch
  that exists but computes something different in normal use is classed **needs-equivalent** (said so in the note);
  one that differs only in an edge case stays **covered** with the difference in the note.
- SIM = could change simulation results or saved/replayed data. SIM\* = only through the campaign progress XML
  (`KM_Campaigns`), which stores unlocked missions and the campaign script-data blob.

## src/

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_GameApp.pas:5 | uses UITypes | `{$IFDEF FPC} Controls` | dead | - | |
| KM_GameApp.pas:752 | appends `E.StackTrace` to "Game creation Exception" log line (load save) | none | desktop-only | - | debug detail; FPC could add `BackTraceStrFunc(ExceptAddr)` if wanted |
| KM_GameApp.pas:796 | same, start mission | none | desktop-only | - | |
| KM_GameApp.pas:858 | same, third game-start path | none | desktop-only | - | |
| KM_GameApp.pas:890 | same, fourth game-start path | none | desktop-only | - | |
| KM_Log.pas:101 | uses IOUtils (TFile) | - | dead | - | |
| KM_Log.pas:243 | AppendText body: TFile.AppendAllText (UTF-8) with Writeln fallback | callers' own `{$IFDEF FPC}` Append/WriteLn | covered | - | AppendText is empty under FPC, but only WDC branches call it |
| KM_Log.pas:278 | InitLog: write header with TFile.WriteAllText | `{$IFDEF FPC}` AssignFile/Rewrite/WriteLn | covered | - | FPC text is in DefaultSystemCodePage (UTF-8, set by KM_WebInit) |
| KM_Log.pas:395 | AddLineTime: write line via AppendText | Append/WriteLn/CloseFile | covered | - | |
| KM_Log.pas:441 | AddLineNoTime: prefixed line | WriteLn | covered | - | prefix is 44 spaces on WDC, 38 on FPC (cosmetic) |
| KM_Log.pas:450 | AddLineNoTime: unprefixed line | WriteLn | covered | - | |

## src/common

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_CommonClasses.pas:407 | uses ZLib | `{$IFDEF FPC} zstream` | dead | SIM | selects the zlib for every compressed save, replay and savepoint. paszlib output can differ byte-wise from Delphi's zlib: still decompressible, but CRCs taken over compressed files (TKMSaveInfo.GetCRC, KM_Saves.pas:169) differ between builds |
| KM_CommonClasses.pas:589 | ToBase64: stream to Base64 (TBase64Encoding, no line breaks) | `{$IFDEF FPC}` comment only, returns '' | needs-equivalent | SIM | campaign script data is saved as '' (KM_Campaigns.pas:753/755) and lost between missions |
| KM_CommonClasses.pas:619 | locals for LoadFromBase64 | - | dead | - | |
| KM_CommonClasses.pas:625 | LoadFromBase64: Base64 to stream | comment only, stream stays empty | needs-equivalent | SIM | campaign progress load gets no script data; desktop progress files cannot carry it over (exception caught and logged at KM_Campaigns.pas:848) |
| KM_CommonClassesExt.pas:131 | GetSetToString: dereference set's CompType (PPTypeInfo on WDC) | FPC already has PTypeInfo | covered | - | log text only |
| KM_CommonClassesExt.pas:139 | GetEnumName per set element | same, IntToStr for tkInteger bases | covered | - | log/warning text (KM_ScriptingActions.pas:1368, KM_UnitActionWalkTo.pas:222) |
| KM_Defaults.pas:50 ‡ | `' [x64]'` version postfix on WDC64 | none | desktop-only | - | label only; saves compare GAME_REVISION, not the postfix |
| KM_Defaults.pas:110 | declares `CACHE_DELIVERY_BIDS: Boolean = True` | `Defined(KM_DELIVERY_CACHE)`, set at :109 for FPC >= 3.3.1 | covered | SIM | needs trunk; under FPC < 3.3.1 the flag and the delivery cache (USE_HASH) both vanish |

## src/game

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_Game.pas:325 | uses System.Types | - | dead | - | |
| KM_Game.pas:328 | uses UITypes | - (Dialogs/Controls) | dead | - | |
| KM_Game.pas:1396 | local for the AutoSave closure | - | dead | - | |
| KM_Game.pas:1404 | AutoSave: queue DoAutoSaveRename on the autosave worker | `{$ELSE}` DoAutoSaveRename synchronously | covered | SIM | same order in the web build, where QueueWork runs inline (P1.7) |
| KM_Game.pas:2291 | stack trace in minimap-save error log | none | desktop-only | - | |
| KM_Game.pas:2406 | copy replay's .bas into the new save via worker (KMCopyFileAsync) | `{$ELSE}` KMCopyFile synchronously | covered | SIM | replay base save. In a threaded FPC build the sync copy could run before the queued "Prepare save dir" empties the folder (KM_Game.pas:2243); not in the web build (inline queue) |
| KM_Game.pas:2414 | PARALLEL_RUNNER variant of the basesave copy | `{$ELSE}` passes 4 args to the 3-arg KMCopyFile (would not compile) | desktop-only | - | PARALLEL_RUNNER is a desktop test runner |
| KM_Game.pas:2420 | copy basesave into the new save via worker | `{$ELSE}` KMCopyFile | covered | SIM | as :2406 |
| KM_Game.pas:3294 | stack trace in per-tick exception log | none | desktop-only | - | |
| KM_GameSavePoints.pas:105 | destructor waits for async savepoint threads | none needed | dead | - | FPC branches save synchronously; fAsyncThreadsCnt never rises |
| KM_GameSavePoints.pas:217 | NewSavePointAndFree: compress and add on worker | `{$ELSE}` NewSavePoint + Free | covered | SIM | |
| KM_GameSavePoints.pas:294 ‡ | `{$IFNDEF FPC}` sort savepoint ticks (TArray.Sort) before writing them | `{$ELSE}` `SortCustom(keyArray, ...)` | needs-equivalent | SIM | FPC branch is broken: a dynamic array passed to the untyped `var aArr` gives the address of the `keyArray` variable, so QuickSort permutes the pointer slot and the stack after it, not the keys. With 2+ savepoints: stack corruption, and keys written in TDictionary order |
| KM_GameSavePoints.pas:324 | SaveToFileAsync on worker | `{$ELSE}` synchronous | covered | SIM | |

## src/gui/pages_menu

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_GUIMenuCredits.pas:6 | uses ShellAPI, Windows | `{$IFDEF FPC} LCLIntf` | dead | - | |
| KM_GUIMenuCredits.pas:99 | GoToURL via ShellExecute | OpenURL (shim, calls OnOpenURL) | covered | - | |
| KM_GUIMenuLoad.pas:266 | stack trace in "Game load Exception" log | none | desktop-only | - | |
| KM_GUIMenuLobby.pas:2929 | stack trace in lobby save-load exception log | none | desktop-only | - | |
| KM_GUIMenuReplays.pas:503 | stack trace in "Replay load Exception" log | none | desktop-only | - | |

## src/hands

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_HandLogistics.pas:2662 | `if not CACHE_DELIVERY_BIDS then Exit` in TKMDeliveryRouteCache.Add(key) | none | dead | SIM | CACHE_DELIVERY_BIDS is never assigned (always True), so skipping the guard changes nothing. To keep a debug toggle in step, use `{$IF Defined(WDC) or Defined(KM_DELIVERY_CACHE)}` |
| KM_HandLogistics.pas:2678 | same guard in Add(FromP, ToP) | none | dead | SIM | same |
| KM_HandLogistics.pas:2897 | same guard in TKMDeliveryRouteEvaluator.Save | none | dead | SIM | same; cache is written to saves on both builds under USE_HASH |
| KM_HandLogistics.pas:2948 | same guard in Load | none | dead | SIM | same |

## src/media

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_Sound.pas:122 | uses UITypes | - (Dialogs) | dead | - | |
| KM_Video.pas:8 | uses UITypes | `{$IFDEF FPC} Controls` | dead | - | |

## src/net

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_NetClient.pas:6 | uses KM_NetClientOverbyte | KM_NetClientLNet (stand-in in src/web/net) | dead | - | |
| KM_NetClient.pas:25 | TKMNetClientImplementation = Overbyte class | LNet class | covered | - | browser transport is outside this audit |
| KM_NetFileTransfer.pas:7 | uses ZLib | zstream | dead | - | |
| KM_NetServer.pas:6 | uses KM_NetServerOverbyte | KM_NetServerLNet | dead | - | |
| KM_NetServer.pas:11 | uses KM_ConsoleTimer / ExtCtrls | `{$ELSE}` FPTimer (+cthreads) | dead | - | |
| KM_NetServer.pas:92 | fServer: Overbyte | LNet | covered | - | |
| KM_NetServer.pas:95 | fTimer: TKMConsoleTimer / TTimer | `{$ELSE}` TFPTimer | covered | - | |
| KM_NetServer.pas:307 | create Overbyte server | LNet | covered | - | |
| KM_NetServer.pas:312 | create and enable timer | `{$ELSE}` TFPTimer + StartTimer | covered | - | |
| KM_NetServerLocator.pas:107 | `COMPILER = 'WDC'` in server announce | `'FPC'` | covered | - | |
| KM_NetUDP.pas:6 | uses KM_NetUDPOverbyte | KM_NetUDPLNet | dead | - | |
| KM_NetUDP.pas:16 | fUDP field | LNet | covered | - | |
| KM_NetUDP.pas:60 | create fUDP | LNet | covered | - | |

## src/net/http

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_HTTPClient.pas:6 | uses KM_HTTPClientOverbyte | KM_HTTPClientLNet | dead | - | |
| KM_HTTPClient.pas:13 | fClient field | LNet | covered | - | |
| KM_HTTPClient.pas:38 | create fClient | LNet | covered | - | |

## src/perflog

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_DevPerfLogStack.pas:6 | uses Generics.Collections | identical FPC import | dead | - | |
| KM_DevPerfLogStack.pas:213 ‡ | `{$IF NOT (WDC64 or Unix)}` add section time to list as TObject | none (UNIX defined) | desktop-only | - | perf-log display |
| KM_DevPerfLogStack.pas:218 ‡ | same for `[Total]` | none | desktop-only | - | |

## src/render

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_Render.pas:5 | uses Windows | `{$IFDEF Unix}` LCLIntf, LCLType, OpenGLContext | dead | - | |
| KM_Render.pas:331 | locals | - | dead | - | |
| KM_Render.pas:336 | SaveBufferToFile: glReadPixels from screen/FBO, flip rows | none (returns nothing) | desktop-only | - | screenshots, whole-map image (KM_GameApp.pas:1309/1360) |
| KM_RenderUI.pas:5 | uses Generics.Collections | identical FPC import | dead | - | |
| KM_RenderUI.pas:31 | class vars fClipXStack/fClipYStack: TStack\<TKMRangeInt\> | none | needs-equivalent | - | part of the clip-stack fix |
| KM_RenderUI.pas:117 | SetupClipX: intersect with enclosing clip, push | `{$ELSE}` ApplyClipX only | needs-equivalent | - | nested clip regions are not intersected |
| KM_RenderUI.pas:135 | SetupClipY: same | `{$ELSE}` ApplyClipY only | needs-equivalent | - | |
| KM_RenderUI.pas:161 | ReleaseClipX: pop, restore enclosing clip | falls through to ReleaseX | needs-equivalent | - | an inner release switches clipping off for the rest of the outer control |
| KM_RenderUI.pas:189 | ReleaseClipY: same | falls through to ReleaseY | needs-equivalent | - | |
| KM_RenderUI.pas:1060 | initialization creates both stacks | none | needs-equivalent | - | |
| KM_RenderUI.pas:1070 | finalization frees both stacks | none | needs-equivalent | - | |

## src/res

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_ResFonts.pas:162 | uses ZLib | zstream | dead | - | |
| KM_ResFonts.pas:416 | locals | - | dead | - | |
| KM_ResFonts.pas:429 | ExportAtlasBmp: fill TBitmap scanlines from font atlas | none ("todo: Add Lazarus analog") | desktop-only | - | font export to Export\Fonts |
| KM_ResLocales.pas:128 | load locales list with TStringList.LoadFromFile (BOM-aware) | `ReadTextU(aFile, 1252)` | covered | - | |
| KM_ResSprites.pas:13 | uses ZLib | zstream | dead | - | |
| KM_ResSprites.pas:242 | uses IOUtils, StrUtils | - | dead | - | used only by the WDC overload code below |
| KM_ResSprites.pas:938 | locals | - | dead | - | |
| KM_ResSprites.pas:944 | CollectSpriteFilesToOverloadInFolder: recursive TDirectory.GetFiles of `<rt+1>_<digits>.png`, skipping OVERLOAD_SKIP_MASK | none (empty list) | needs-equivalent | - | deferrable: mod sprites only, from `Sprites\` and `Modding graphics\` (repo's `Modding graphics` holds only Readme.txt) |
| KM_ResSprites.pas:1006 | OverloadGeneratedFromFolder: append folder PNGs, MakeGFX | none | needs-equivalent | - | deferrable, as :944 |
| KM_ResSprites.pas:1024 | nested AppendFolder (add PNGs, soften shadows, unit object sizes) and DeleteExtra (extension-less `<rt>_<n>` files remove sprites) | none | needs-equivalent | - | deferrable; unit object size is the selection hitbox, not simulation |
| KM_ResSprites.pas:1101 | calls AppendFolder, DeleteExtra | none | needs-equivalent | - | deferrable |
| KM_ResTexts.pas:49 | declares GetTextsArgs | - | dead | - | no caller uses the two-index `Texts[]` |
| KM_ResTexts.pas:71 | default property `Texts[aIndex, aArgs]` | - | dead | - | |
| KM_ResTexts.pas:173 | unescape `\n` to EolW and `\\` to `\` in libx lines | same via UTF-8 round trip | covered | - | |
| KM_ResTexts.pas:294 | GetTextsArgs body (Format) | - | dead | - | |
| KM_ResTileset.pas:102 | uses JsonDataObjects | fpjson, jsonparser | dead | - | |
| KM_ResTileset.pas:665 | locals and helpers of SaveToJson | - | dead | - | |
| KM_ResTileset.pas:687 | SaveToJson: serialise all tiles to tiles.json or, compact, into the stream whose Adler32 becomes fCRC | none: stream stays empty, so fCRC = Adler32 of nothing | needs-equivalent | SIM | fCRC is part of gRes.GetDATCRC (KM_Resource.pas:145): written into every save/replay header (KM_GameInfo.pas:189), checked on load (KM_Saves.pas:207 marks desktop saves "unsupported mods"), sent to MP peers (KM_Networking.pas:1477), and compared with DEFINES_CRC (KM_GameApp.pas:1382, so the Multiplayer button shows TX_ERROR_MODS) |
| KM_Saves.pas:254 | stack trace in MP-save minimap load error log | none | desktop-only | - | |

## src/scripting

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_ScriptPreProcessor.pas:303 | stack trace in directive error detail | none | desktop-only | - | |
| KM_ScriptPreProcessor.pas:378 | same, second directive path | none | desktop-only | - | |
| KM_ScriptPreProcessorGame.pas:71 | same, game directive | none | desktop-only | - | |
| KM_ScriptPreProcessorGame.pas:110 | same, game command | none | desktop-only | - | |
| KM_Scripting.pas:130 | uses System.Hash | Generics.Defaults (Unix) / Hash | dead | - | |
| KM_Scripting.pas:2085 ‡ | `{$IFNDEF FPC}` MakePSTypeHash: `THashBobJenkins.GetHashValue(s)` = lookup3 over the UTF-16 bytes | `{$ELSE}` `BobJenkinsHash(s, Length(s), 0)` | needs-equivalent | SIM | FPC branch is wrong twice: `BobJenkinsHash(const AData; ...)` is untyped, so it hashes the string variable (a heap pointer) and the stack after it, not the characters; and it counts 1 byte per char where Delphi hashes 2. The hash guards campaign script data (written :2104, checked :1956), so carried-over data is rejected with "declaration differs" |
| KM_ScriptingEvents.pas:153 | uses System.RegularExpressions | RegExpr | dead | - | |
| KM_ScriptingEvents.pas:434 | local `RegEx: TRegEx` | `TRegExpr` | dead | - | |
| KM_ScriptingEvents.pas:449 | build case-insensitive regex for a console-command procedure header | TRegExpr + ModifierI | covered | SIM | decides whether script console commands load. FPC never frees the TRegExpr (leak per command per script load) |
| KM_ScriptingEvents.pas:458 | match each script line | `RegEx.Exec` | covered | SIM | |

## src/settings

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_GameSettings.pas:7 | uses UITypes | `{$IFDEF FPC} Forms` | dead | - | |
| KM_GameSettings.pas:603 | `nGameSettings.Clear` before writing settings | none | needs-equivalent | - | TKMXmlNode.Clear exists under FPC now (KM_IoXML.pas:100). Without it, nodes and attributes of removed settings stay in the file; writes use AddOrFindChild, so no duplicates |
| KM_KeysSettings.pas:79 | `nHotkeys.Clear` before writing hotkeys | none | needs-equivalent | - | same |
| KM_ServerSettings.pas:7 | uses UITypes | `{$IFDEF FPC} Forms` | dead | - | |
| KM_ServerSettings.pas:148 | read server ini as UTF-8 (TMemIniFile + TEncoding.UTF8) | none: raw bytes | desktop-only | - | hosting a server is not a browser feature; FPC TMemIniFile also takes an encoding if ever needed |
| KM_ServerSettings.pas:203 | write server ini as UTF-8 | none (WelcomeMessage is UTF8Encode'd at :206) | desktop-only | - | |
| KM_WindowParams.pas:5 | uses UITypes | - | dead | - | |

## src/terrain

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_TerrainSelection.pas:110 | RegisterClipboardFormat for map-editor copy data | none: CF_MAPDATA stays 0 | desktop-only | - | web Clipbrd shim keeps formats in memory by id, so id 0 works within a session; a native Lazarus build would need ClipBrd.RegisterClipboardFormat |
| KM_TerrainSelection.pas:407 | locals | - | dead | - | |
| KM_TerrainSelection.pas:445 | copy selection to clipboard via GlobalAlloc | `Clipboard.SetFormat` | covered | - | |
| KM_TerrainSelection.pas:464 | locals | - | dead | - | |
| KM_TerrainSelection.pas:471 | paste: read clipboard handle | `Clipboard.GetFormat` | covered | - | |

## src/utils

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_CommonShellUtils.pas:17 | uses ShellApi, PsAPI | `LCLIntF` (Unix) | dead | - | |
| KM_CommonShellUtils.pas:30 | ShellOpenFile via ShellExecute | OpenDocument | covered | - | |
| KM_CommonShellUtils.pas:41 | local | - | dead | - | |
| KM_CommonShellUtils.pas:48 | ShellOpenFolder (explorer `/select`) | OpenDocument (ignores aSelectFile) | covered | - | |
| KM_CommonUtils.pas:123 | declares KMSwapFloat(Extended) | - | dead | - | Extended = Double on wasm, would duplicate the Double overload |
| KM_CommonUtils.pas:168 | declares StrSplit | - | dead | - | no callers |
| KM_CommonUtils.pas:332 | KMSwapFloat(Extended) body | - | dead | - | all callers pass Single (KM_CityPlanner.pas:1784/3255, KM_NavMesh.pas:365) |
| KM_CommonUtils.pas:498 | TimeGetUsec via QueryPerformanceCounter | `{$IFDEF FPC}` from Now (ms resolution) | covered | - | only debug timers (DEBUG_* in AI/navmesh) and perf logs use it |
| KM_CommonUtils.pas:544 | UTCToLocal via TTimeZone | FPC offset code | covered | - | save-list timestamps (KM_GameInfo.pas:312) |
| KM_CommonUtils.pas:739 | locals for madExcept trace | - | dead | - | |
| KM_CommonUtils.pas:749 | GetStackTrace via madExcept | none (returns '') | desktop-only | - | |
| KM_CommonUtils.pas:1867 | StrSplit and StrSplitA via SplitString | FPC StrSplitA (:1895) via Pos | covered | SIM | differs on empty input: SplitString returns 0 items, FPC 1 empty item, so Actions.MapTilesArraySetF (KM_ScriptingActions.pas:4023) on an empty .tiles file returns False in web, True on desktop. SplitString splits on any char of aDelimiters, FPC on the whole string (callers pass one char) |
| KM_CommonUtils.pas:2074 | gFormatSettingsDotSeparator := TFormatSettings.Create | DefaultFormatSettings | covered | SIM | parses script-directive price multipliers (KM_ScriptPreProcessor.pas:337) and console float params; only DecimalSeparator matters to TryStrToFloat |
| KM_Utils.pas:6 | uses IOUtils | `FileUtil` | dead | - | |
| KM_UtilsExt.pas:33 | `//  {$IFDEF WDC} IOUtils {$ENDIF};` | - | dead | - | inside a line comment |
| KromUtils.pas:62 | declares SwapInt(NativeUInt) for Delphi < 12 | - | dead | - | no FPC caller needs it (build compiles) |
| KromUtils.pas:476 | its body | - | dead | - | |

## src/utils/io

| file:line | what the block does | FPC branch | class | SIM | note |
|---|---|---|---|---|---|
| KM_FileIO.pas:8 | uses System.IOUtils | - | dead | - | |
| KM_FileIO.pas:12 | uses KM_WorkerThread | - | dead | - | |
| KM_FileIO.pas:27 | `//{$IF DEFINED(WDC) OR ...}` | - | dead | - | commented out |
| KM_FileIO.pas:28 | declares KMCopyFileAsync | - | dead | - | callers have `{$ELSE}` |
| KM_FileIO.pas:104 | locals of ReadTextU | - | dead | - | |
| KM_FileIO.pas:115 | ReadTextU: TStringList with code-page default, any BOM honoured | strip UTF-8 BOM, else ConvertEncoding(`cp<N>` to UTF-8) | covered | - | FPC knows only the UTF-8 BOM (a UTF-16 file would be misread); used for libx texts and locales |
| KM_FileIO.pas:162 | KMCopyFile via TFile.Copy (raises if dest exists) | CopyFile (shim; overwrites, keeps time) | covered | SIM | copies replay base saves (KM_Game.pas:2409/2423); FPC overwrites where Delphi raises |
| KM_FileIO.pas:176 | KMCopyFile with overwrite (dest deleted first) | CopyFile | covered | SIM | |
| KM_FileIO.pas:182 | KMCopyFileAsync: copy on worker thread | callers' `{$ELSE}` KMCopyFile | covered | SIM | |
| KM_FileIO.pas:185 | nested `{$IFDEF WDC}..{$ELSE}` inside the WDC-only routine | - | dead | - | the `{$ELSE}` can never compile |
| KM_FileIO.pas:246 | locals | - | dead | - | |
| KM_FileIO.pas:254 | DeleteDefault: delete files, then TDirectory.Delete recursive | DeleteDirectory(aPath, False) | covered | - | |
| KM_FileIO.pas:319 | locals | - | dead | - | |
| KM_FileIO.pas:330 | KMDeleteFolderContent: delete top-level files only | delete folder, then ForceDirectories | covered | - | FPC also removes subfolders; save and map folders normally have none |
| KM_FileIO.pas:359 | KMRenameFolder via TDirectory.Move | RenameFile | covered | - | |
| KM_FileIO.pas:371 | KMRenamePath (file) via TFile.Move | RenameFile | covered | - | |
| KM_FileIO.pas:484 | WriteText via TStringList.SaveToFile(encoding) | none | dead | - | no callers |
| KM_FileIO.pas:516 | locals | - | dead | - | |
| KM_FileIO.pas:522 | IsDirectoryWriteable via CreateFile(DELETE_ON_CLOSE) | `{$ELSE}` True | desktop-only | - | picks a writable settings folder on Windows |
| KM_FileIO.pas:547 | documents path via TPath.GetDocumentsPath | `{$ELSE}` GetUserDir | covered | - | |
| KM_FileIO.pas:563 | CheckFileAccess (Windows ACL query) and FILE_* constants | none | desktop-only | - | |
| KM_FileIO.pas:626 | CheckFolderPermission via CheckFileAccess | all True | desktop-only | - | only caller is KM_Main (replaced in web) |
| KM_IoGraphicUtils.pas:7 | uses Graphics, JPEG, PNGImage | - | dead | - | |
| KM_IoGraphicUtils.pas:15 | uses Dialogs, KM_Log | - | dead | - | |
| KM_IoGraphicUtils.pas:20 | locals | - | dead | - | |
| KM_IoGraphicUtils.pas:28 | SavePixelDataToFile: write pixels as JPEG/PNG/BMP | none | desktop-only | - | screenshots, whole-map image |
| KM_IoJSON.pas:5 | uses JsonDataObjects | fpjson, jsonparser | dead | - | |
| KM_IoJSON.pas:137 | LoadFromFile via TJsonObject.ParseFromFile | TJSONParser (joStrict) | covered | SIM | reads tiles.json: walkability, resources, terrain kinds. All getters below are inputs of the tileset CRC, so the CRC trial (needs-equivalent 1) checks them |
| KM_IoJSON.pas:200 | Contains | Find | covered | SIM | |
| KM_IoJSON.pas:211 | A[Name] (creates if missing) | Arrays[Name] (raises if missing) | covered | SIM | the only optional array (`AnimLayers`) is guarded by Contains (KM_ResTileset.pas:812) |
| KM_IoJSON.pas:222 | B[Name] (False if missing) | Get(Name, False) | covered | SIM | |
| KM_IoJSON.pas:233 | I[Name] (0 if missing) | Get(Name, 0) | covered | SIM | |
| KM_IoJSON.pas:244 | O[Name] (creates if missing) | Objects[Name] (raises) | covered | - | unused by game code |
| KM_IoJSON.pas:255 | S[Name] | Get(Name, '') | covered | - | unused by game code |
| KM_IoJSON.pas:296 | SaveToFile via JsonDataObjects | none | dead | - | no caller (tileset writes through the raw JsonDataObjects object) |
| KM_IoJSON.pas:304 | SaveToStream via JsonDataObjects | none | dead | - | no caller |
| KM_IoJSON.pas:321 | array Count | Count | covered | SIM | |
| KM_IoJSON.pas:332 | A[Index] | Arrays[Index] | covered | - | unused |
| KM_IoJSON.pas:343 | B[Index] | Booleans[Index] | covered | - | unused |
| KM_IoJSON.pas:354 | I[Index] | Integers[Index] | covered | SIM | tile animation frames |
| KM_IoJSON.pas:365 | O[Index] | Objects[Index] | covered | SIM | every tile object |
| KM_IoJSON.pas:376 | S[Index] | Strings[Index] | covered | SIM | corner terrain kinds |
| KM_IoXML.pas:7 | uses Xml.VerySimple | laz2_DOM/XMLRead/XMLWrite (shims over FCL DOM) | dead | - | |
| KM_IoXML.pas:18 | `TKMXmlDomDocument = TXmlVerySimple` | `TXMLDocument` | covered | - | |
| KM_IoXML.pas:32 | declares ToSimpleVariant | - | dead | - | |
| KM_IoXML.pas:80 | TKMXmlNode descends from VerySimple's TXmlNode | descends from TDOMElement (nodes typecast) | covered | - | typecast is safe only while TKMXmlNode adds no fields or virtuals (comment at :283) |
| KM_IoXML.pas:94 | `reintroduce` on AddChild | - | dead | - | hint suppression |
| KM_IoXML.pas:97 | `reintroduce` on HasAttribute | - | dead | - | |
| KM_IoXML.pas:98 | `reintroduce` on HasChild | - | dead | - | |
| KM_IoXML.pas:120 | FDateFormat := TFormatSettings.Create('dd/mm/yyyy') (falls back to user locale) | DefaultFormatSettings | covered | - | XML dates are locale-dependent on both builds; dates written by one build may not parse in the other |
| KM_IoXML.pas:140 | create root element | CreateElement + AppendChild | covered | - | |
| KM_IoXML.pas:165 | version, UTF-8, no BOM, auto-indent | XMLVersion only (WriteXMLFile writes UTF-8, indented) | covered | - | |
| KM_IoXML.pas:178 | LoadFromFile if it exists | ReadXMLFile into a new document | covered | SIM\* | FPC parser is strict: a malformed file raises |
| KM_IoXML.pas:199 | find root among children, add if missing | DocumentElement check, replaced if the name differs | covered | SIM\* | |
| KM_IoXML.pas:229 | SaveToFile | WriteXMLFile | covered | SIM\* | |
| KM_IoXML.pas:244 | GetText | WriteXMLFile to TStringStream | covered | - | |
| KM_IoXML.pas:265 | SetText | ReadXMLFile from TStringStream | covered | - | |
| KM_IoXML.pas:287 | AddChild | CreateElement + AppendChild | covered | - | |
| KM_IoXML.pas:299 | FindNode | inherited FindNode | covered | - | |
| KM_IoXML.pas:320 | HasAttribute | identical inherited call | covered | - | |
| KM_IoXML.pas:331 | HasChild | FindNode <> nil | covered | - | |
| KM_IoXML.pas:341 | locals | - | dead | - | |
| KM_IoXML.pas:346 | GetAttrib: value as string | GetAttribute ('' if missing) | covered | SIM\* | |
| KM_IoXML.pas:359 | SetAttrib | SetAttribute(name, string) | covered | SIM\* | |
| KM_IoXML.pas:375 | ChildsCount | counts element children only | covered | - | VerySimple also counts comment/text nodes; KaM files have none in practice |
| KM_IoXML.pas:398 | Childs[index] | walks element children | covered | - | |
| KM_IoXML.pas:443 | ToSimpleVariant body | - | dead | - | |
| KM_IoXML.pas:556 | Single to `'0.0000'` with `.` decimal | DefaultFormatSettings + `.` | covered | - | |

## Status of the findings (2026-11-26)

| Finding | Status |
|---|---|
| 1. Tileset JSON (`KM_ResTileset`) | Fixed: a Free Pascal writer of the compact form. Its output without `aCompact` equals the repository's `tiles.json` without whitespace, byte for byte (`tests/fpc/t_fpc_fixes.lpr`). The full check, `GetDATCRC = DEFINES_CRC`, needs the game data (P1.12). |
| 2. Script type hash (`KM_Scripting`) | Fixed as suggested: `BobJenkinsHash` over the UTF-16 text. Free Pascal's `BobJenkinsHash` and `THashBobJenkins` both reproduce the lookup3 reference values. Loading a desktop campaign file waits for P1.12. |
| 3. Save-point, AI and script-sound key sort | Fixed in all three files with `TArrayHelper<T>.Sort`. Checked by saving with game data (P1.11). |
| 4. Base64 (`KM_CommonClasses`) | Fixed: the Delphi code runs under both compilers. Passes the RFC 4648 vectors both ways. |
| 5. UI clip stack (`KM_RenderUI`) | Ticketed to P4 (GL layer), where clipping can be seen |
| 6. Settings `node.Clear` | Ticketed to P6 (single-player completeness) |
| 7. Mod sprites (`KM_ResSprites`) | Ticketed to P6, only if the web build serves mod folders |
| Covered-but-different: `StrSplitA` (SIM) | Fixed: the Free Pascal version follows Delphi's `SplitString` (delimiter characters, empty input gives no items); six cases checked |
| Covered-but-different: file operations, JSON getters, regex object | Ticketed to P2.2 (virtual file system semantics) and P6 |
| Outside the list: `Extended` in simulation code and in streams | Already planned: `headless-ref` (P2.4) compares against 64-bit `Extended`; P1.12 converts 10-byte values found in files |
| `KM_CommonClasses` zlib note: Free Pascal's paszlib may compress differently from Delphi's zlib, so CRCs taken over compressed files differ | Open: matters only where a CRC of a compressed file is compared across builds (T5) |

## needs-equivalent

Must-have (SIM, or cross-build compatibility of saves):

1. **KM_ResTileset.pas:687 (SIM).** Write the compact branch for FPC so the CRC stream holds the same bytes
   JsonDataObjects writes with `Compact=True`, UTF-8, no BOM: `{"Tiles":[{"ID":0,"Walkable":true,...}]}`, no
   whitespace, keys in the Delphi order of lines 704-744, every scalar key present (aCompact forces
   AddTileBAttr/AddTileIAttr), `CornersTerKinds` as GetEnumName strings, and `AnimLayers`/`Anims` keys created only
   inside their loops (absent when the loop is empty). Build it by hand into the TKMemoryStream (SysUtils +
   TypInfo.GetEnumName); fpjson's AsJSON/FormatJSON insert spaces and would not match. The file-writing branch
   (`aSaveStream = nil`) can stay desktop-only. Trial: with official data, `gRes.GetDATCRC = DEFINES_CRC`
   ($28810991, KM_GameApp.pas:1380); this also proves the FPC JSON getters and the house/unit/map-element CRCs.
   Fallback if the bytes cannot be matched: tileset CRC := DEFINES_CRC xor Houses.CRC xor Units.CRC xor
   MapElements.CRC when tiles.json's own Adler32 equals the shipped file's (valid only once the other three match).
2. **KM_Scripting.pas:2085 ‡ (SIM).** Replace the FPC branch with
   `u := UnicodeString(s); Result := BobJenkinsHash(PUnicodeChar(u)^, Length(u) * SizeOf(UnicodeChar), 0);`
   (rtl-generics `Generics.Defaults.BobJenkinsHash` = `DelphiHashLittle`), or vcl-compat
   `THashBobJenkins.GetHashValue(UnicodeString(s))`; passing the AnsiString `s` directly would select its
   RawByteString overload and hash 1 byte per char. Trial: hash a fixed string such as `'13|5'` and compare with the
   lookup3 `hashlittle` reference over its UTF-16LE bytes (initval 0); load a desktop campaign progress file and
   check no "declaration differs" error.
3. **KM_GameSavePoints.pas:294 ‡ (SIM).** Use `TArrayHelper<Cardinal>.Sort(keyArray)` (rtl-generics
   Generics.Collections, as already done at KM_HandLogistics.pas:2914), or
   `if Length(keyArray) > 1 then SortCustom(keyArray[0], 0, High(keyArray), SizeOf(Cardinal), CompareKeys)`.
   The same broken call sits outside the list at KM_AIGeneral.pas:154 (`{$IFNDEF FPC}`, written into every save
   with AI) and KM_ScriptSound.pas:340 (`{$IFDEF FPC}`). Trial: save with 2+ savepoints and 2+ AI equip orders;
   keys come out ascending and the save reloads.
4. **KM_CommonClasses.pas:589 and :625 (SIM).** Drop the IFDEFs: vcl-compat `System.NetEncoding` (already in the
   uses clause at :405 for both compilers) has `TBase64Encoding.Create(0)` (CharsPerLine <= 0 means no line breaks,
   padding on), `EncodeBytesToString(Pointer, Size)` and `DecodeStringToBytes(RawByteString)`. Fallback: FCL unit
   `base64` (`EncodeStringBase64` / `DecodeStringBase64`). Trial: bytes `00 01 02 FF` give `AAEC/w==`; a desktop
   campaign progress file's `scriptData` round-trips.

Not SIM:

5. **KM_RenderUI.pas:31, 117, 135, 161, 189, 1060, 1070.** Remove the IFDEFs: FPC's Generics.Collections (already
   imported under FPC at :8) has `TStack<T>` with Push/Pop/Peek/Count, and `class var` works in Delphi mode. Without
   it nested scroll panels and lists draw outside their parents. (glClipPlane itself needs a WebGL mapping, e.g.
   scissor; that is renderer work, not this block.)
6. **KM_GameSettings.pas:603, KM_KeysSettings.pas:79.** Remove the IFDEFs; `TKMXmlNode.Clear` exists under FPC
   (KM_IoXML.pas:100).
7. **KM_ResSprites.pas:944, 1006, 1024, 1101 (deferrable, mods only).** Needed only if the web build serves
   `Sprites\` or `Modding graphics\`. Either enable them with vcl-compat `System.IOUtils.TDirectory.GetFiles(path,
   mask, TSearchOption.soAllDirectories, predicate)` (anonymous functions need `{$modeswitch anonymousfunctions}`
   and `functionreferences`; check vcl-compat's TFilterPredicate type), or write one FindFirst/FindNext recursive
   collector for both: mask `<rt+1>_*.png` (DeleteExtra: `<rt+1>_*`), digits-only id check, skip paths containing
   OVERLOAD_SKIP_MASK.

Covered, but the FPC branch differs (fix when convenient):

- KM_CommonUtils.pas:1867 (SIM): FPC StrSplitA should return an empty array for `aStr = ''`.
- KM_ScriptingEvents.pas:449: free the TRegExpr after each command.
- KM_FileIO.pas:162: FPC overwrites an existing destination where TFile.Copy raises.
- KM_FileIO.pas:330: FPC also deletes subfolders.
- KM_FileIO.pas:115: FPC reads only UTF-8 BOMs.
- KM_Game.pas:2406/2420: synchronous copy vs queued folder cleanup is ordered only because the web queue runs inline.
- KM_IoJSON.pas:211/244: FPC raises on a missing array/object where Delphi creates one.

Outside the list, seen while checking: `Extended` in simulation code (KM_CommonClasses.pas:1043 and
KM_CommonClassesExt.pas:215, weighted random) is 80-bit x87 on Win32 Delphi and Double on wasm, and
`TKMemoryStream.Write(Extended)` writes SizeOf(Extended) bytes (10 vs 8). That needs its own floating-point audit.

## Totals

| class | 194 listed | ‡ extra | all 199 |
|---|---|---|---|
| covered | 77 | 0 | 77 |
| dead | 76 | 0 | 76 |
| desktop-only | 25 | 3 | 28 |
| needs-equivalent | 16 | 2 | 18 |

needs-equivalent breakdown (18 rows): 5 SIM (ResTileset 687, CommonClasses 589 and 625, GameSavePoints 294 ‡,
Scripting 2085 ‡), 7 RenderUI clip-stack, 2 settings Clear, 4 deferrable mod-sprite.
