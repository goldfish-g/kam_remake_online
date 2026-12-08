program HeadlessSim;
{ Runs the game simulation with no window, no rendering and no sound, and writes a check
  log: every N ticks the tick number, the random-number seed and a CRC of the full save
  state. Two builds that compute the same game write the same log.

  Work package P1.10 of Docs/WebPort/WORK.md. Modelled on Utils/Runner/Unit_Runner.pas.

  Usage:
    HeadlessSim --data <game folder> (--map <mission .dat> | --save <save name> | --replay <.sav path>)
                [--loc N] [--ai none|classic|advanced] [--difficulty <level>] [--seed N] [--ticks N] [--log-every N]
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
  --save       load this single-player save, by name, from <data>/Saves
  --replay     play back the replay that belongs to this .sav file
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
               the maps' .mi cache files into the game folder, as the game does }
{$I KaM_Remake.inc}

uses
  {$IFDEF LINUX}cthreads,{$ENDIF} // native Linux builds need the thread manager for critical sections
  KM_WebInit, // must stay first after cthreads: sets up string conversion before other units initialise
  SysUtils, Classes, TypInfo,
  KM_Defaults, KM_CommonUtils, KM_CommonClasses, KM_Log,
  KM_GameApp, KM_GameAppSettings, KM_GameSettings, KM_GameTypes, KM_MapTypes,
  KM_Game, KM_WebThreads, KM_Maps, KM_Saves;

var
  gArgData, gArgMap, gArgSave, gArgReplay, gArgOut, gArgLog, gArgDump: string;
  gArgLoc: Integer = -1;
  gArgAI: TKMAIType = aitNone;
  gArgDumpTick: Integer = 0;
  gArgSeed: Integer = 4;
  gArgTicks: Integer = 600;
  gArgLogEvery: Integer = 100;
  gArgScan: Boolean = False;
  gArgSaveAt: Integer = -1;
  gArgDifficulty: string = '';
  gOut: TextFile;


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
    else if ParamStr(I) = '--loc' then       gArgLoc := StrToInt(Next)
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
    else
      Fail('unknown argument ' + ParamStr(I));
  end;
  if Ord(gArgMap <> '') + Ord(gArgSave <> '') + Ord(gArgReplay <> '') <> 1 then
    Fail('give exactly one of --map, --save, --replay');
  if gArgLogEvery < 1 then
    Fail('--log-every must be at least 1');
  if gArgSeed < 1 then
    Fail('--seed must be at least 1');
  if (gArgMap = '') and ((gArgLoc <> -1) or (gArgAI <> aitNone) or (gArgDifficulty <> '')) then
    Fail('--loc, --ai and --difficulty only apply to --map');
  // The original game's data files are not in the repository; they come with a KaM Remake install
  if not FileExists(gArgData + 'data' + PathDelim + 'defines' + PathDelim + 'unit.dat') then
    Fail('no game data in ' + gArgData + ' (data' + PathDelim + 'defines' + PathDelim + 'unit.dat is missing). ' +
         '--data must point at a KaM Remake install.');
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


procedure Run;
var
  I: Integer;
begin
  if gArgMap <> '' then
    gGameApp.NewGameSingleMap(ExpandFileName(gArgMap), 'HeadlessSim', gArgLoc, NO_OVERWRITE_COLOR, MapDifficulty, gArgAI)
  else if gArgSave <> '' then
    gGameApp.NewGameSingleSave(gArgSave)
  else
    gGameApp.NewGameReplay(ExpandFileName(gArgReplay));

  if gGame = nil then
    Fail('the game did not start; see the game log (--log)');
  // A save keeps the speed it was made at, and above x5 each update plays several ticks, so a check
  // line could only land every few ticks (Docs/WebPort/trials/T5.md). Speed does not affect the game.
  gGame.SetSpeedActual(GAME_SPEED_NORMAL);

  WriteLn(gOut, '# tick', #9, 'seed', #9, 'save-crc');
  WriteCheck(gGame.Params.Tick);
  WriteDump(gGame.Params.Tick);
  for I := 1 to gArgTicks do
  begin
    gGameApp.DoGameTick;
    TKMInlineThread.RunPending; // as the web frame loop does
    if gGame = nil then
      Fail('the game stopped at tick ' + IntToStr(I));
    // A finished mission pauses the game; carry on, as the Runner does
    if gGame.IsPaused then
      gGame.Hold(False, grWin);
    if gGame.Params.Tick mod Cardinal(gArgLogEvery) = 0 then
      WriteCheck(gGame.Params.Tick);
    WriteDump(gGame.Params.Tick);
    if gGame.Params.Tick = Cardinal(gArgSaveAt) then
      gGame.Save('HeadlessSim');
  end;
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

  SetUp;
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
