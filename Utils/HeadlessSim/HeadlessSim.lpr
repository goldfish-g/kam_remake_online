program HeadlessSim;
{ Runs the game simulation with no window, no rendering and no sound, and writes a check
  log: every N ticks the tick number, the random-number seed and a CRC of the full save
  state. Two builds that compute the same game write the same log.

  Work package P1.10 of Docs/WebPort/WORK.md. Modelled on Utils/Runner/Unit_Runner.pas.

  Usage:
    HeadlessSim --data <game folder> (--map <mission .dat> | --save <save name> | --replay <.sav path> | --sav <.sav path>)
                [--loc N] [--ai none|classic|advanced] [--difficulty <level>] [--campaign] [--seed N] [--ticks N] [--log-every N]
                [--out <file>] [--log <file>] [--dump <prefix> [--dump-tick N]] [--save-at N] [--scan]

  --data       folder holding data/, Maps/ and so on (the game's ExeDir); default: current folder
  --map        start this single-player mission
  --loc        for --map: the location the (idle) human player takes; default: the map's own choice
  --ai         for --map: which AI the other locations get, as the single-map menu offers. A
               multiplayer map with --ai advanced is an AI skirmish. Default: none, which leaves
               only the locations the map reserves for AI
  --difficulty for --map: easy3, easy2, easy1, normal, hard1, hard2 or hard3. Default: what the
               single-map menu picks, Normal if the map offers it, else the first level it offers;
               none for a map without levels. Scripts may rely on a level being set
  --campaign   for --map: start it as the mission of the campaign it belongs to, one in <data>/Campaigns, as
               the campaign's page does. Without it the scripts all missions of the campaign share are not found
  --save       load this single-player save, by name, from <data>/Saves
  --replay     play back the replay that belongs to this .sav file
  --sav        load this save, of any kind (a multiplayer save too), and play on from it as a replay
               with the .rpl beside it, as the game's own replay viewer does (NewGameSaveAndReplay)
  --trap-errors  turn a runtime error (range check, overflow, access violation...) into a crash with
               a call stack. On WebAssembly an exception carries no stack trace, but a trap does: Node
               prints the WebAssembly call stack, with function names
  --seed       random seed for a --map game (default 4, as Utils/Runner uses); saves and replays keep
               their own. A fixed seed is what makes two runs comparable.
  --ticks      how many ticks to run (default 600, one minute of game time)
  --log-every  write a check line every N ticks (default 100)
  --out        write the check log to this file instead of standard output
  --log        write the game's own log to this file
  --dump       at tick --dump-tick (default 0) write the save stream the check log's CRC is taken
               over to <prefix>.bin, and the same as text with section names to <prefix>.txt;
               diffing two builds' dumps shows where they differ
  --save-at    after tick N, save the game as "HeadlessSim" in <data>/Saves, as the game's own save does;
               --save HeadlessSim then continues from there. A saved and reloaded game must go on
               as if never interrupted, which the check logs of the two runs show
  --scan       before the game starts, scan the map and save folders as the menus do and report
               how many were found (work package P1.7: the scanners run without threads). Writes
               the maps' .mi cache files into the game folder, as the game does
  --timing     write how long each tick took, in microseconds, to this file (lines: tick, time), and
               print a summary on standard error: set-up and game load times, mean, median, 95th and
               99th percentile and longest tick, and the heap's peak size (trial T3). Writing check
               lines and dumps is not counted
  --view-ms    every N milliseconds of wall-clock time, write a picture of the game to standard output,
               for a page to show while the game runs (tests/bench/web): one line
                 #view <tick> <width> <height> <ticks since last> <their mean usec> <their max usec> <base64 RGB>
               with the minimap as the game draws it. A replay shows the whole map, as the replay
               viewer can; other games show what the human player sees. Drawing only reads the game }
{$I KaM_Remake.inc}

uses
  {$IFDEF LINUX}cthreads,{$ENDIF} // native Linux builds need the thread manager for critical sections
  KM_WebInit, // must stay first after cthreads: sets up string conversion before other units initialise
  SysUtils, Classes, TypInfo, Math, Generics.Collections,
  {$IFDEF CPUWASM32}WasiAPI,{$ELSE}Linux, UnixType,{$ENDIF}
  KM_Defaults, KM_CommonUtils, KM_CommonClasses, KM_Log,
  KM_GameApp, KM_GameAppSettings, KM_GameSettings, KM_GameTypes, KM_MapTypes, KM_Campaigns,
  KM_Game, KM_WebThreads, KM_Maps, KM_MapInfo, KM_Saves,
  KM_GameParams, KM_HandsCollection, KM_MinimapGame,
  KM_Resource, KM_ResSprites, KM_ResTypes, KM_ResTilesetTypes, KM_CommonTypes;

type
  // The game's minimap updates only when something is rendered; this draws it regardless
  TKMViewMinimap = class(TKMMinimapGame)
  public
    procedure Draw;
  end;

var
  gArgData, gArgMap, gArgSave, gArgReplay, gArgOut, gArgLog, gArgDump: string;
  gArgSavPath: string = '';
  gArgTrapErrors: Boolean = False;
  gTrapZero: Integer = 0;
  gArgLoc: Integer = -1;
  gArgAI: TKMAIType = aitNone;
  gArgDumpTick: Integer = 0;
  gArgSeed: Integer = 4;
  gArgTicks: Integer = 600;
  gArgLogEvery: Integer = 100;
  gArgScan: Boolean = False;
  gArgCampaign: Boolean = False;
  gArgSaveAt: Integer = -1;
  gArgDifficulty: string = '';
  gArgTiming: string = '';
  gSetUpUsec, gLoadUsec: Int64;
  gArgViewMs: Integer = 0;
  gView: TKMViewMinimap;
  gViewLastUsec, gViewSum, gViewMax: Int64;
  gViewTicks: Integer;
  gOut: TextFile;


procedure TKMViewMinimap.Draw;
begin
  DoUpdate(True);
end;


// A monotonic clock in microseconds. The game's own TimeGetUsec goes through Now under Free Pascal.
function NowUsec: Int64;
{$IFDEF CPUWASM32}
var
  ns: __wasi_timestamp_t;
begin
  __wasi_clock_time_get(__WASI_CLOCKID_MONOTONIC, 1000, @ns);
  Result := Int64(ns div 1000);
end;
{$ELSE}
var
  ts: timespec;
begin
  clock_gettime(CLOCK_MONOTONIC, @ts);
  Result := Int64(ts.tv_sec) * 1000000 + ts.tv_nsec div 1000;
end;
{$ENDIF}


// --trap-errors: integer division by zero traps on WebAssembly, and a trap shows its call stack
procedure TrapOnRuntimeError(ErrNo: Longint; Address: CodePointer; Frame: Pointer);
begin
  WriteLn(StdErr, 'HeadlessSim: runtime error ', ErrNo, '; trapping for a call stack');
  gTrapZero := 1 div gTrapZero;
end;


procedure Fail(const aMessage: string);
begin
  WriteLn(StdErr, 'HeadlessSim: ', aMessage);
  Halt(2);
end;


procedure ParseArguments;
var
  I: Integer;
  aiName: string;

  function Next: string;
  begin
    Inc(I);
    if I > ParamCount then
      Fail('missing value after ' + ParamStr(I - 1));
    Result := ParamStr(I);
  end;

begin
  gArgData := IncludeTrailingPathDelimiter(GetCurrentDir);
  I := 0;
  while I < ParamCount do
  begin
    Inc(I);
    if ParamStr(I) = '--data' then           gArgData := IncludeTrailingPathDelimiter(Next)
    else if ParamStr(I) = '--map' then       gArgMap := Next
    else if ParamStr(I) = '--save' then      gArgSave := Next
    else if ParamStr(I) = '--replay' then    gArgReplay := Next
    else if ParamStr(I) = '--sav' then       gArgSavPath := Next
    else if ParamStr(I) = '--trap-errors' then gArgTrapErrors := True
    else if ParamStr(I) = '--loc' then       gArgLoc := StrToInt(Next)
    else if ParamStr(I) = '--campaign' then  gArgCampaign := True
    else if ParamStr(I) = '--ai' then
    begin
      aiName := Next;
      if aiName = 'none' then          gArgAI := aitNone
      else if aiName = 'classic' then  gArgAI := aitClassic
      else if aiName = 'advanced' then gArgAI := aitAdvanced
      else Fail('--ai must be none, classic or advanced');
    end
    else if ParamStr(I) = '--seed' then      gArgSeed := StrToInt(Next)
    else if ParamStr(I) = '--ticks' then     gArgTicks := StrToInt(Next)
    else if ParamStr(I) = '--log-every' then gArgLogEvery := StrToInt(Next)
    else if ParamStr(I) = '--out' then       gArgOut := Next
    else if ParamStr(I) = '--log' then       gArgLog := Next
    else if ParamStr(I) = '--dump' then      gArgDump := Next
    else if ParamStr(I) = '--dump-tick' then gArgDumpTick := StrToInt(Next)
    else if ParamStr(I) = '--scan' then      gArgScan := True
    else if ParamStr(I) = '--save-at' then   gArgSaveAt := StrToInt(Next)
    else if ParamStr(I) = '--difficulty' then gArgDifficulty := Next
    else if ParamStr(I) = '--timing' then    gArgTiming := Next
    else if ParamStr(I) = '--view-ms' then   gArgViewMs := StrToInt(Next)
    else
      Fail('unknown argument ' + ParamStr(I));
  end;
  if Ord(gArgMap <> '') + Ord(gArgSave <> '') + Ord(gArgReplay <> '') + Ord(gArgSavPath <> '') <> 1 then
    Fail('give exactly one of --map, --save, --replay, --sav');
  if gArgLogEvery < 1 then
    Fail('--log-every must be at least 1');
  if gArgSeed < 1 then
    Fail('--seed must be at least 1');
  if (gArgMap = '') and ((gArgLoc <> -1) or (gArgAI <> aitNone) or (gArgDifficulty <> '') or gArgCampaign) then
    Fail('--loc, --ai, --difficulty and --campaign only apply to --map');
  // The original game's data files are not in the repository; they come with a KaM Remake install
  if not FileExists(gArgData + 'data' + PathDelim + 'defines' + PathDelim + 'unit.dat') then
    Fail('no game data in ' + gArgData + ' (data' + PathDelim + 'defines' + PathDelim + 'unit.dat is missing). ' +
         '--data must point at a KaM Remake install.');
  // Without the terrain tiles a map with terrain layers fails natively, and on WebAssembly, where
  // reading through nil does not fault, plays on with passability computed from zeroes: a wrong
  // game with no error (trial T4)
  if not FileExists(gArgData + 'data' + PathDelim + 'Sprites' + PathDelim + 'Tileset.rxx') then
    Fail('data' + PathDelim + 'Sprites' + PathDelim + 'Tileset.rxx is missing in ' + gArgData + '; the simulation needs the terrain tiles');
end;


procedure SetUp;
begin
  // As in Utils/Runner/Unit_Runner.pas
  SKIP_RENDER := True;
  SKIP_SOUND := True;
  SKIP_LOADING_CURSOR := True;
  SKIP_SETTINGS_SAVE := True;
  // Terrain layers name their tiles by sprite number, and the table that tells the simulation
  // which terrain kind such a tile is (TKMResSprites.GetGenTerrainInfo) is built from the tile
  // sprites. Without them a map with layers failed to load natively, and on WebAssembly, where
  // reading through nil does not fault, its passability was computed from zeroes. As Utils/Runner.
  DO_NOT_SKIP_LOAD_TILESET := True;
  // Otherwise each update plays as many extra ticks as the game is behind the wall clock, so the
  // tick a check line lands on depends on how fast the host is (a slow start costs a tick)
  DBG_SIMPLE_TICK_RATE := True;
  ExeDir := gArgData;
  // Single-player games take their seed from the unseeded system Random here (gMain, which calls
  // Randomize, does not exist), and its first value differs between targets. The game's debug
  // override fixes it. Only for maps: it would also replace the seed a save carries.
  if gArgMap <> '' then
    CUSTOM_SEED_VALUE := gArgSeed;

  if gArgLog <> '' then
    gLog := TKMLog.Create(gArgLog);

  gGameAppSettings := TKMGameAppSettings.Create(1024, 768);
  gGameApp := TKMGameApp.Create(nil, 1024, 768, False, nil, nil, nil, True);
  gGameSettings.Autosave := False;
  gGameSettings.SaveCheckpoints := False;
  gGameApp.PreloadGameResources;

  // Work package P1.7: the scanners the main menu started (campaigns) run here, where the
  // desktop's message loop would process their Synchronize calls
  TKMInlineThread.RunPending;
  WriteLn(StdErr, 'HeadlessSim: background jobs run on the main thread: ', TKMInlineThread.RunCount,
                  '; campaigns found: ', gGameApp.Campaigns.Count);
end;


// The scans the single-player, multiplayer and load menus start
procedure ScanFolders;
var
  maps: TKMapsCollection;
  saves: TKMSavesCollection;
begin
  maps := TKMapsCollection.Create([mkSP, mkMP, mkDL]);
  saves := TKMSavesCollection.Create;
  try
    maps.Refresh(nil);
    saves.Refresh(nil, False);
    TKMInlineThread.RunPending;
    WriteLn(StdErr, 'HeadlessSim: scan found ', maps.Count, ' maps and ', saves.Count, ' saves');
  finally
    saves.Free;
    maps.Free;
  end;
end;


// As the single-map menu (KM_GUIMenuSingleMap): Normal if the map offers it, else its first level
function MapDifficulty: TKMMissionDifficulty;
var
  txt: TKMMapTxtInfo;
  MD: TKMMissionDifficulty;
begin
  Result := mdNone;
  if gArgDifficulty <> '' then
  begin
    for MD := MISSION_DIFFICULTY_MIN to MISSION_DIFFICULTY_MAX do
      if SameText('md' + gArgDifficulty, GetEnumName(TypeInfo(TKMMissionDifficulty), Ord(MD))) then
        Exit(MD);
    Fail('--difficulty must be easy3, easy2, easy1, normal, hard1, hard2 or hard3');
  end;
  txt := TKMMapTxtInfo.Create;
  try
    txt.LoadTXTInfo(ChangeFileExt(ExpandFileName(gArgMap), '.txt'));
    if txt.HasDifficultyLevels then
      if mdNormal in txt.DifficultyLevels then
        Result := mdNormal
      else
        for MD := MISSION_DIFFICULTY_MIN to MISSION_DIFFICULTY_MAX do
          if MD in txt.DifficultyLevels then
            Exit(MD);
  finally
    txt.Free;
  end;
end;


procedure ReportThreads;
{$IFDEF LINUX}
var
  sr: TSearchRec;
  count: Integer;
  names, name: string;
  f: TextFile;
{$ENDIF}
begin
  // Work package P1.7: the web build must not start threads. Natively we can count them, and
  // name them: the game names its threads for debugging, which Linux shows in comm.
  {$IFDEF LINUX}
  count := 0;
  names := '';
  if FindFirst('/proc/self/task/*', faDirectory, sr) = 0 then
  begin
    repeat
      if (sr.Name <> '.') and (sr.Name <> '..') then
      begin
        Inc(count);
        name := '?';
        AssignFile(f, '/proc/self/task/' + sr.Name + '/comm');
        {$I-} Reset(f); {$I+}
        if IOResult = 0 then
        begin
          ReadLn(f, name);
          CloseFile(f);
        end;
        names := names + ' ' + name;
      end;
    until FindNext(sr) <> 0;
    FindClose(sr);
  end;
  WriteLn(StdErr, 'HeadlessSim: threads in this process: ', count, ' (1 means none were started):', names);
  {$ENDIF}
end;


procedure TearDown;
begin
  gGameApp.StopGame(grSilent);
  FreeAndNil(gGameApp);
  FreeAndNil(gGameAppSettings);
  FreeAndNil(gLog);
end;


procedure WriteCheck(aTick: Cardinal);
begin
  WriteLn(gOut, aTick, #9, GetKaMSeed, #9, gGame.GetCurrectTickSaveCRC);
end;


// The same stream GetCurrectTickSaveCRC is taken over, once as bytes and once as text
procedure WriteDump(aTick: Cardinal);
var
  stream: TKMemoryStream;
begin
  if (gArgDump = '') or (aTick <> Cardinal(gArgDumpTick)) then Exit;

  stream := TKMemoryStreamBinary.Create;
  try
    gGame.SaveGameToStream(0, stream);
    stream.SaveToFile(gArgDump + '.bin');
  finally
    stream.Free;
  end;

  stream := TKMemoryStreamText.Create;
  try
    gGame.SaveGameToStream(0, stream);
    stream.SaveToFile(gArgDump + '.txt');
  finally
    stream.Free;
  end;
end;


function Base64(const aBytes: TBytes): AnsiString;
const
  ALPHABET: AnsiString = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
var
  I, O, N, V: Integer;
begin
  N := Length(aBytes);
  SetLength(Result, ((N + 2) div 3) * 4);
  I := 0;
  O := 1;
  while I < N do
  begin
    V := aBytes[I] shl 16;
    if I + 1 < N then V := V or (aBytes[I + 1] shl 8);
    if I + 2 < N then V := V or aBytes[I + 2];
    Result[O] := ALPHABET[(V shr 18) and 63 + 1];
    Result[O + 1] := ALPHABET[(V shr 12) and 63 + 1];
    if I + 1 < N then Result[O + 2] := ALPHABET[(V shr 6) and 63 + 1] else Result[O + 2] := '=';
    if I + 2 < N then Result[O + 3] := ALPHABET[V and 63 + 1] else Result[O + 3] := '=';
    Inc(I, 3);
    Inc(O, 4);
  end;
end;


// The minimap paints terrain in each tile's average colour, which the game computes only when it
// renders (KM_Resource). Only the minimaps use these colours.
procedure LoadTileColors;
var
  pack: TKMSpritePack;
  colors: TKMColor3bArray;
begin
  pack := TKMSpritePack.Create(rxTiles, True);
  try
    pack.LoadFromRXXFile(ExeDir + 'data' + PathDelim + 'Sprites' + PathDelim + RX_INFO[rxTiles].FileName + '.rxx');
    colors := pack.GetAverageSpriteColors(TILES_CNT);
    if Length(colors) = TILES_CNT then
      gRes.Tileset.SetTileColors(colors);
  finally
    pack.Free;
  end;
end;


// The --view-ms line: the minimap and the tick times since the previous one
procedure WriteView(aTick: Cardinal);
var
  I, N: Integer;
  rgb: TBytes;
  col: Cardinal;
begin
  if gView = nil then
  begin
    LoadTileColors;
    gView := TKMViewMinimap.Create(False);
    gView.LoadFromTerrain;
    // The replay viewer's "show everything" (it only selects what the spectator sees)
    if gGameParams.IsReplay then
      gMySpectator.FOWIndex := -1;
  end;
  gView.Draw;
  N := gView.MapX * gView.MapY;
  SetLength(rgb, N * 3);
  for I := 0 to N - 1 do
  begin
    col := gView.Base[I];
    rgb[I * 3] := col and $FF;
    rgb[I * 3 + 1] := (col shr 8) and $FF;
    rgb[I * 3 + 2] := (col shr 16) and $FF;
  end;
  Flush(gOut); // check lines may go to standard output too; keep them whole
  WriteLn(Output, '#view ', aTick, ' ', gView.MapX, ' ', gView.MapY, ' ', gViewTicks, ' ',
    gViewSum div Max(gViewTicks, 1), ' ', gViewMax, ' ', Base64(rgb));
  Flush(Output);
  gViewTicks := 0;
  gViewSum := 0;
  gViewMax := 0;
  gViewLastUsec := NowUsec;
end;


// Writes the per-tick times and prints their summary
procedure WriteTiming(const aTicks: array of Int64; aFirstTick: Cardinal);
var
  F: TextFile;
  sorted: TArray<Int64>;
  I, longest: Integer;
  sum: Int64;

  function Ms(aUsec: Double): string;
  begin
    Result := FormatFloat('0.000', aUsec / 1000);
  end;

  function Pct(aP: Double): Int64;
  begin
    Result := sorted[Min(High(sorted), Trunc(aP * Length(sorted)))];
  end;

begin
  if (gArgTiming = '') or (Length(aTicks) = 0) then Exit;

  AssignFile(F, gArgTiming);
  Rewrite(F);
  WriteLn(F, '# tick', #9, 'usec');
  sum := 0;
  longest := 0;
  SetLength(sorted, Length(aTicks));
  for I := 0 to High(aTicks) do
  begin
    WriteLn(F, aFirstTick + Cardinal(I) + 1, #9, aTicks[I]);
    Inc(sum, aTicks[I]);
    if aTicks[I] > aTicks[longest] then
      longest := I;
    sorted[I] := aTicks[I];
  end;
  CloseFile(F);
  TArrayHelper<Int64>.Sort(sorted);

  WriteLn(StdErr, 'HeadlessSim: timing: set-up ', Ms(gSetUpUsec), ' ms, game load ', Ms(gLoadUsec), ' ms, ',
    Length(aTicks), ' ticks: mean ', Ms(sum / Length(aTicks)), ' ms, median ', Ms(Pct(0.5)),
    ', p95 ', Ms(Pct(0.95)), ', p99 ', Ms(Pct(0.99)), ', longest ', Ms(aTicks[longest]),
    ' at tick ', aFirstTick + Cardinal(longest) + 1, '; heap peak ', GetFPCHeapStatus.MaxHeapSize div 1048576, ' MiB');
end;


// The mission of --map as its campaign's page starts it
procedure NewCampaignMission;
var
  I, K: Integer;
  campaign: TKMCampaign;
begin
  for I := 0 to gGameApp.Campaigns.Count - 1 do
  begin
    campaign := gGameApp.Campaigns[I];
    for K := 0 to campaign.Spec.MissionsCount - 1 do
      if SameText(ExpandFileName(campaign.GetMissionFile(K)), ExpandFileName(gArgMap)) then // as on Windows
      begin
        gGameApp.NewGameCampaignMap(campaign.Spec.IdStr, K, MapDifficulty);
        Exit;
      end;
  end;
  Fail('--campaign: no campaign in the game folder has this mission');
end;


procedure Run;
var
  I: Integer;
  t, dt: Int64;
  ticks: array of Int64;
  firstTick: Cardinal;
begin
  t := NowUsec;
  if gArgCampaign then
    NewCampaignMission
  else if gArgMap <> '' then
    gGameApp.NewGameSingleMap(ExpandFileName(gArgMap), 'HeadlessSim', gArgLoc, NO_OVERWRITE_COLOR, MapDifficulty, gArgAI)
  else if gArgSave <> '' then
    gGameApp.NewGameSingleSave(gArgSave)
  else if gArgSavPath <> '' then
    gGameApp.NewGameSaveAndReplay(ExpandFileName(gArgSavPath), ChangeFileExt(ExpandFileName(gArgSavPath), '.rpl'))
  else
    gGameApp.NewGameReplay(ExpandFileName(gArgReplay));

  gLoadUsec := NowUsec - t;
  if gGame = nil then
    Fail('the game did not start; see the game log (--log)');
  // A save keeps the speed it was made at, and above x5 each update plays several ticks, so a check
  // line could only land every few ticks (Docs/WebPort/trials/T5.md). Speed does not affect the game.
  gGame.SetSpeedActual(GAME_SPEED_NORMAL);
  // Lay the interface out as a 1024 x 768 window would. Without a renderer nothing sizes it, so its
  // controls stay 0 wide, and a script that word-wraps its overlay text made the wrap insert line
  // breaks without end (trial T4). The interface does not touch the game state
  gGameApp.Resize(1024, 768);

  WriteLn(gOut, '# tick', #9, 'seed', #9, 'save-crc');
  WriteCheck(gGame.Params.Tick);
  WriteDump(gGame.Params.Tick);
  firstTick := gGame.Params.Tick;
  if gArgTiming <> '' then
    SetLength(ticks, gArgTicks);
  if gArgViewMs > 0 then
    WriteView(gGame.Params.Tick);
  for I := 1 to gArgTicks do
  begin
    t := NowUsec;
    gGameApp.DoGameTick;
    TKMInlineThread.RunPending; // as the web frame loop does
    dt := NowUsec - t;
    if gArgTiming <> '' then
      ticks[I - 1] := dt;
    if gGame = nil then
      Fail('the game stopped at tick ' + IntToStr(I));
    if gArgViewMs > 0 then
    begin
      Inc(gViewTicks);
      Inc(gViewSum, dt);
      gViewMax := Max(gViewMax, dt);
      if NowUsec - gViewLastUsec >= Int64(gArgViewMs) * 1000 then
        WriteView(gGame.Params.Tick);
    end;
    // A finished mission pauses the game; carry on, as the Runner does
    if gGame.IsPaused then
      gGame.Hold(False, grWin);
    if gGame.Params.Tick mod Cardinal(gArgLogEvery) = 0 then
      WriteCheck(gGame.Params.Tick);
    WriteDump(gGame.Params.Tick);
    if gGame.Params.Tick = Cardinal(gArgSaveAt) then
      gGame.Save('HeadlessSim');
  end;
  WriteTiming(ticks, firstTick);
end;


begin
  ParseArguments;
  if gArgOut <> '' then
  begin
    AssignFile(gOut, gArgOut);
    Rewrite(gOut);
  end
  else
  begin
    AssignFile(gOut, '');
    Rewrite(gOut);
  end;

  if gArgTrapErrors then
    ErrorProc := @TrapOnRuntimeError;
  gSetUpUsec := NowUsec;
  SetUp;
  gSetUpUsec := NowUsec - gSetUpUsec;
  try
    if gArgScan then
      ScanFolders;
    Run;
  finally
    ReportThreads;
    TearDown;
    CloseFile(gOut);
  end;
end.
