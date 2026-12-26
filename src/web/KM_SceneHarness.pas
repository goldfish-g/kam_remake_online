unit KM_SceneHarness;
{ Scene harness (Docs/WebPort/WORK.md P3.7; trial T6): puts the game into a chosen state and
  captures one frame, the same way every time, so that the pictures two builds draw (the legacy
  renderer and the GL compatibility layer) can be compared pixel by pixel. The scenes of T6 are in
  tests/scenes/scenes.tsv; tools/scenes.sh runs them. Captures are for the native SDL host only; the
  browser runs steps (RunSceneSteps) and then plays on, for its speed test (web/shell/bench.ts,
  trial T7 item f).

  A scene is a list of steps separated by ';'. Words are separated by spaces, and a word holding
  spaces goes in double quotes. Paths are relative to the game folder.
    page <TKMMenuPageType> [argument]     a main menu page: page gpOptions, page gpCampaign TSK
    campaign <id> <mission>               start a campaign mission; missions count from 1
    map <path.dat> [loc] [none|classic|advanced]
                                          start a single map, as HeadlessSim --map (seed 4)
    sav <path.sav>                        load a save and replay on from it, as HeadlessSim --sav;
                                          its replay ends where the save was made
    load <name>                           load a single-player save from Saves/, to play it on, as
                                          the menu does
    save <name>                           save the game, as the menu does
    points <n> [atonce]                   play n ticks, with a point for the replay to go back to at each
    point [atonce] [autosave]             the game makes such a point in its next tick, as it does every
                                          fifteen minutes; compressed in that tick (as before
                                          2026-12-26); and saves itself a tick later, as it does then too
    back <tick>                           in a replay: to the last point before this tick
    replay <path.sav>                     play the replay of this save from the game's start, as
                                          HeadlessSim --replay
    editor <path.dat>                     open a map in the map editor
    ticks <n>                             play until the game's tick counter has moved on by n
    end <n>                               play until the mission is won or lost, which has to come within n ticks
    win                                   the player's goals are reached; the game says so at its next tick
    pictures <n>                          draw the view n times, for measuring what that takes
    reveal                                show the player the whole map
    view <x> <y>                          centre the view on this tile
    hand <n>                              centre the view on player n's start (counting from 0)
    pan <dx> <dy>                         move the view by this many tiles
    zoom <z>                              zoom; the viewport keeps it within its limits
    layers [name,...]                     the visible layers (TKMGameVisibleLayer names)
    edlayers [name,...]                   the map editor's own layers (TKMMapEdVisibleLayers names)
    move <x> <y>                          move the pointer, through kmr_mouse_move
    click <x> <y> [right]                 click at this screen position, through kmr_mouse_*
    key <vk>                              press and release a key, through kmr_key_*
    idle <n>                              n rounds of UpdateState and UpdateStateIdle(100)
    pointer                               write into the log where on the map the pointer is, and the
                                          view it was found with
    fingers                               write into the log what the fingers have made of the game, as JSON
    fail <exception|fault>                the next frame ends the game with an error: one that Pascal
                                          raises, or a division by zero, which the processor does
    mapimage <size>                       the shot is the game's whole-map image (SaveGameWholeMapToImage,
                                          drawn into a framebuffer object), at most size pixels

  Nothing reads the clock: ticks are played one at a time as HeadlessSim plays them, drawing does
  not interpolate between ticks, idle rounds pass a fixed frame time, and while the frame is
  brought up to date and drawn, TimeGet stands still (KM_CommonUtils.TimeGetFrozen), so what pulses
  or blinks by the clock is drawn at the same phase. The frame is drawn twice,
  as TKMGameApp.PrintScreen does, while the host holds its buffer swap, and read with
  TKMRender.SaveBufferToFile before any swap: the order the browser has, where the page presents
  the canvas only after the frame's task. }
{$I KaM_Remake.inc}

interface

// Runs the steps against the started game, which then plays on in real time. On failure aError says
// which step failed and why
function RunSceneSteps(const aSteps: string; out aError: string): Boolean;

// Called with every frame; does nothing but what the steps "fail" and "point" asked for
procedure DoWhatWasAsked;

{$IFDEF KMR_HOST_SDL}
// Runs the steps against the started game, then writes the frame to aShotFile as PNG.
// On failure aError says which step failed and why.
function RunScene(const aSteps, aShotFile: string; out aError: string): Boolean;
{$ENDIF}

implementation
uses
  SysUtils, Classes, TypInfo,
  KM_Defaults, KM_CommonTypes, KM_CommonUtils, KM_Points, KM_GameTypes, KM_MapTypes, KM_InterfaceTypes,
  KM_GameApp, KM_Game, KM_GameSavePoints, KM_GameParams, KM_GameSettings, KM_Cursor, KM_HostAPI, KM_WebThreads, KM_HandsCollection,
  KM_HandSpectator, KM_MapEditor,
  {$IFDEF KMR_HOST_SDL}
  KM_Render, KM_IoGraphicUtils, KM_HostSDL,
  {$IFDEF KMR_GL_LAYER}KM_GLLayer,{$ENDIF}
  {$ENDIF}
  KM_WebApp;


type
  EScene = class(Exception);

var
  // mapimage: the shot is the game's whole-map export at this size, instead of the screen
  gMapImageSize: Integer = 0;
  gFailAs: string = '';
  gAutosaveAt: Cardinal = High(Cardinal); // point: the tick


// Splits a step into words; double quotes keep spaces in a word
function Words(const aStep: string): TStringArray;
var
  I: Integer;
  word: string;
  quoted, inWord: Boolean;

  procedure Flush;
  begin
    if inWord then
    begin
      SetLength(Result, Length(Result) + 1);
      Result[High(Result)] := word;
    end;
    word := '';
    inWord := False;
  end;

begin
  Result := nil;
  word := '';
  quoted := False;
  inWord := False;
  for I := 1 to Length(aStep) do
    if aStep[I] = '"' then
    begin
      quoted := not quoted;
      inWord := True;
    end
    else
    if (aStep[I] = ' ') and not quoted then
      Flush
    else
    begin
      word := word + aStep[I];
      inWord := True;
    end;
  if quoted then
    raise EScene.Create('unclosed quote');
  Flush;
end;


function Arg(const aWords: TStringArray; aIndex: Integer): string;
begin
  if aIndex > High(aWords) then
    raise EScene.CreateFmt('%s needs more arguments', [aWords[0]]);
  Result := aWords[aIndex];
end;


function IntArg(const aWords: TStringArray; aIndex: Integer): Integer;
begin
  if not TryStrToInt(Arg(aWords, aIndex), Result) then
    raise EScene.CreateFmt('%s: "%s" is not a whole number', [aWords[0], aWords[aIndex]]);
end;


function FloatArg(const aWords: TStringArray; aIndex: Integer): Single;
var
  fs: TFormatSettings;
begin
  fs := DefaultFormatSettings;
  fs.DecimalSeparator := '.';
  Result := StrToFloat(Arg(aWords, aIndex), fs);
end;


function GameFile(const aPath: string): string;
begin
  Result := ExeDir + StringReplace(aPath, '/', PathDelim, [rfReplaceAll]);
  if not FileExists(Result) then
    raise EScene.CreateFmt('no file %s', [Result]);
end;


procedure NeedGame(const aStep: string);
begin
  if gGame = nil then
    raise EScene.CreateFmt('%s needs a game; none was started, or it failed to load (see the game log)', [aStep]);
end;


// Plays until the game's tick counter has moved on by aCount. One update can play several ticks:
// a replay applies the speed changes it recorded, and above x5 an update plays more than one.
// aToEnd: only until the mission is won or lost, which has to come before aCount ticks are over; the
// player then has the question that follows on the screen
procedure PlayTicks(aCount: Integer; aToEnd: Boolean = False);
var
  target, last: Cardinal;
  stuck: Integer;
begin
  NeedGame('ticks');
  target := gGame.Params.Tick + Cardinal(aCount);
  last := gGame.Params.Tick;
  stuck := 0;
  while gGame.Params.Tick < target do
  begin
    gGameApp.DoGameTick;
    TKMInlineThread.RunPending;
    if gGame = nil then
      raise EScene.Create('the game stopped');
    if gGame.IsPaused then
    begin
      if aToEnd then
      begin
        HostLog(0, Format('the mission is over at tick %d', [gGame.Params.Tick]));
        Exit;
      end;
      // A finished mission pauses the game; play on, as HeadlessSim does
      gGame.Hold(False, grWin);
    end;
    if gGame.Params.Tick = last then
    begin
      Inc(stuck);
      if stuck > 1000 then
        raise EScene.CreateFmt('the game does not move on from tick %d', [last]);
    end
    else
      stuck := 0;
    last := gGame.Params.Tick;
  end;
  if aToEnd then
    raise EScene.CreateFmt('the mission is not over at tick %d', [last]);
end;


// Map games take a fixed seed (HeadlessSim's default); saves and replays carry their own
procedure StartedGame(const aStep: string);
begin
  NeedGame(aStep);
  // A save keeps the speed it was made at, and above x5 an update plays several ticks
  gGame.SetSpeedActual(GAME_SPEED_NORMAL);
end;


procedure SetLayers(const aNames: string);
var
  list: TStringList;
  layers: TKMMapVisibleLayerSet;
  I, value: Integer;
begin
  NeedGame('layers');
  layers := [];
  list := TStringList.Create;
  try
    list.CommaText := aNames;
    for I := 0 to list.Count - 1 do
    begin
      value := GetEnumValue(TypeInfo(TKMGameVisibleLayer), Trim(list[I]));
      if value < 0 then
        raise EScene.CreateFmt('layers: no layer %s', [list[I]]);
      Include(layers, TKMGameVisibleLayer(value));
    end;
  finally
    list.Free;
  end;
  gGameParams.VisibleLayers := layers;
end;


procedure SetEditorLayers(const aNames: string);
var
  list: TStringList;
  layers: TKMMapEdVisibleLayerSet;
  I, value: Integer;
begin
  NeedGame('edlayers');
  if gGame.MapEditor = nil then
    raise EScene.Create('edlayers: not in the map editor');
  layers := [];
  list := TStringList.Create;
  try
    list.CommaText := aNames;
    for I := 0 to list.Count - 1 do
    begin
      value := GetEnumValue(TypeInfo(TKMMapEdVisibleLayers), Trim(list[I]));
      if value < 0 then
        raise EScene.CreateFmt('edlayers: no layer %s', [list[I]]);
      Include(layers, TKMMapEdVisibleLayers(value));
    end;
  finally
    list.Free;
  end;
  gGame.MapEditor.VisibleLayers := layers;
end;


procedure RunStep(const aStep: string);
var
  w: TStringArray;
  cmd: string;
  value, I: Integer;
  ai: TKMAIType;
begin
  w := Words(aStep);
  if Length(w) = 0 then Exit;
  cmd := w[0];

  if cmd = 'page' then
  begin
    value := GetEnumValue(TypeInfo(TKMMenuPageType), Arg(w, 1));
    if value < 0 then
      raise EScene.CreateFmt('page: no page %s', [w[1]]);
    if gGame <> nil then
      raise EScene.Create('page: a game is running');
    if Length(w) > 2 then
      gGameApp.MainMenuInterface.PageChange(TKMMenuPageType(value), w[2])
    else
      gGameApp.MainMenuInterface.PageChange(TKMMenuPageType(value));
  end
  else
  if cmd = 'campaign' then
  begin
    CUSTOM_SEED_VALUE := 4;
    gGameApp.NewGameCampaignMap(Arg(w, 1), IntArg(w, 2) - 1);
    StartedGame(aStep);
  end
  else
  if cmd = 'map' then
  begin
    ai := aitNone;
    if Length(w) > 3 then
    begin
      value := GetEnumValue(TypeInfo(TKMAIType), 'ait' + w[3]);
      if value < 0 then
        raise EScene.CreateFmt('map: no AI kind %s', [w[3]]);
      ai := TKMAIType(value);
    end;
    CUSTOM_SEED_VALUE := 4;
    if Length(w) > 2 then
      gGameApp.NewGameSingleMap(GameFile(Arg(w, 1)), 'Scene', IntArg(w, 2), NO_OVERWRITE_COLOR, mdNone, ai)
    else
      gGameApp.NewGameSingleMap(GameFile(Arg(w, 1)), 'Scene', -1, NO_OVERWRITE_COLOR, mdNone, ai);
    StartedGame(aStep);
  end
  else
  if cmd = 'sav' then
  begin
    CUSTOM_SEED_VALUE := 0;
    gGameApp.NewGameSaveAndReplay(GameFile(Arg(w, 1)), ChangeFileExt(GameFile(Arg(w, 1)), '.rpl'));
    StartedGame(aStep);
  end
  else
  if cmd = 'load' then
  begin
    CUSTOM_SEED_VALUE := 0;
    gGameApp.NewGameSingleSave(Arg(w, 1));
    StartedGame(aStep);
  end
  else
  if cmd = 'replay' then
  begin
    CUSTOM_SEED_VALUE := 0;
    gGameApp.NewGameReplay(GameFile(Arg(w, 1)));
    StartedGame(aStep);
  end
  else
  if cmd = 'editor' then
  begin
    gGameApp.NewGameMapEditor(GameFile(Arg(w, 1)), False);
    NeedGame(aStep);
  end
  else
  if cmd = 'ticks' then
    PlayTicks(IntArg(w, 1))
  else
  if cmd = 'end' then
    PlayTicks(IntArg(w, 1), True)
  else
  if cmd = 'win' then
  begin
    NeedGame(cmd);
    gGame.PlayerVictory(gMySpectator.HandID);
  end
  else
  if cmd = 'pictures' then
  begin
    NeedGame(cmd);
    for I := 1 to IntArg(w, 1) do
      gGameApp.Render(True);
  end
  else
  if cmd = 'save' then
  begin
    NeedGame(cmd);
    gGame.Save(Arg(w, 1));
  end
  else
  {$IFDEF KMR_BROWSER}
  if cmd = 'points' then
  begin
    NeedGame(cmd);
    SAVE_POINTS_AT_ONCE := (Length(w) > 2) and (w[2] = 'atonce');
    for I := 1 to IntArg(w, 1) do
    begin
      PlayTicks(1);
      gGame.MakeSavePoint;
    end;
  end
  else
  if cmd = 'point' then
  begin
    NeedGame(cmd);
    MAKE_SAVEPT_BEFORE_TICK := gGame.Params.Tick + 2; // Made at the tick before
    SAVE_POINTS_AT_ONCE := False;
    for I := 1 to High(w) do
      if w[I] = 'atonce' then
        SAVE_POINTS_AT_ONCE := True
      else
      if w[I] = 'autosave' then
        gAutosaveAt := gGame.Params.Tick + 2
      else
        raise EScene.Create('unknown word');
  end
  else
  if cmd = 'back' then
  begin
    NeedGame(cmd);
    if not gGameApp.TryLoadSavePoint(gGame.SavePoints.GetPreviousAvailableTick(IntArg(w, 1))) then
      raise EScene.Create('no such point');
    HostLog(0, Format('back at tick %d', [gGame.Params.Tick]));
  end
  else
  {$ENDIF}
  if cmd = 'reveal' then
  begin
    NeedGame(cmd);
    gMySpectator.Hand.FogOfWar.RevealEverything;
  end
  else
  if cmd = 'view' then
  begin
    NeedGame(cmd);
    gGame.ActiveInterface.Viewport.Position := KMPointF(FloatArg(w, 1), FloatArg(w, 2));
  end
  else
  if cmd = 'hand' then
  begin
    NeedGame(cmd);
    value := IntArg(w, 1);
    if (value < 0) or (value >= gHands.Count) then
      raise EScene.CreateFmt('hand: no player %d', [value]);
    gGame.ActiveInterface.Viewport.Position := KMPointF(gHands[value].CenterScreen);
  end
  else
  if cmd = 'pan' then
  begin
    NeedGame(cmd);
    with gGame.ActiveInterface.Viewport do
      Position := KMPointF(Position.X + FloatArg(w, 1), Position.Y + FloatArg(w, 2));
  end
  else
  if cmd = 'zoom' then
  begin
    NeedGame(cmd);
    gGame.ActiveInterface.Viewport.Zoom := FloatArg(w, 1);
  end
  else
  if cmd = 'layers' then
  begin
    if Length(w) > 1 then
      SetLayers(w[1])
    else
      SetLayers('');
  end
  else
  if cmd = 'edlayers' then
  begin
    if Length(w) > 1 then
      SetEditorLayers(w[1])
    else
      SetEditorLayers('');
  end
  else
  if cmd = 'move' then
    kmr_mouse_move(0, IntArg(w, 1), IntArg(w, 2))
  else
  if cmd = 'click' then
  begin
    if (Length(w) > 3) and (w[3] = 'right') then
      value := KMR_BUTTON_RIGHT
    else
      value := KMR_BUTTON_LEFT;
    kmr_mouse_move(0, IntArg(w, 1), IntArg(w, 2));
    kmr_mouse_down(value, 0, IntArg(w, 1), IntArg(w, 2));
    kmr_mouse_up(value, 0, IntArg(w, 1), IntArg(w, 2));
  end
  else
  if cmd = 'key' then
  begin
    kmr_key_down(IntArg(w, 1), 0, True);
    kmr_key_up(IntArg(w, 1), 0);
  end
  else
  {$IFDEF KMR_BROWSER}
  if cmd = 'fingers' then
  begin
    NeedGame(cmd);
    HostLog(0, 'fingers ' + gGame.GamePlayInterface.FingersTell);
  end
  else
  {$ENDIF}
  if cmd = 'pointer' then
  begin
    NeedGame(cmd);
    with gGame.ActiveInterface.Viewport do
      HostLog(0, Format('pointer %.3f %.3f, seen %.3f %.3f, now %.3f %.3f', [gCursor.Float.X, gCursor.Float.Y,
        SeenPosition.X, SeenPosition.Y, Position.X, Position.Y]));
  end
  else
  if cmd = 'fail' then
    gFailAs := Arg(w, 1)
  else
  if cmd = 'mapimage' then
  begin
    NeedGame(cmd);
    gMapImageSize := IntArg(w, 1);
  end
  else
  if cmd = 'idle' then
    for I := 1 to IntArg(w, 1) do
    begin
      gGameApp.UpdateState;
      gGameApp.UpdateStateIdle(100);
      TKMInlineThread.RunPending;
    end
  else
    raise EScene.CreateFmt('no step %s', [cmd]);

  if not kmr_running then
    raise EScene.Create('the game crashed (see the host''s standard error)');
end;


{$IFDEF KMR_HOST_SDL}
// The game's whole-map export: it draws into a framebuffer object and reads that back. It names
// the file itself, after the date, under 'screenshots\'; that file is moved to the shot's place
procedure CaptureMapImage(const aShotFile: string);
var
  sr: TSearchRec;
  found: string;
begin
  TimeGetFrozenValue := 0;
  TimeGetFrozen := True;
  SDLHostHoldPresent(True);
  try
    gGameApp.SaveGameWholeMapToImage(itPng, gMapImageSize);
  finally
    SDLHostHoldPresent(False);
    TimeGetFrozen := False;
  end;
  // On Unix the backslash is not a separator to the file system, so the game makes an empty
  // folder screenshots and writes a file named screenshots\<name>.png beside it; Free Pascal's
  // search reports only the part after the backslash
  found := '';
  if FindFirst(ExeDir + 'screenshots*.png', faAnyFile, sr) = 0 then
  begin
    if FileExists(ExeDir + 'screenshots\' + sr.Name) then
      found := ExeDir + 'screenshots\' + sr.Name
    else
      found := ExeDir + sr.Name;
    FindClose(sr);
  end
  else
  if FindFirst(ExeDir + 'screenshots' + PathDelim + '*.png', faAnyFile, sr) = 0 then
  begin
    found := ExeDir + 'screenshots' + PathDelim + sr.Name;
    FindClose(sr);
  end;
  if found = '' then
    raise EScene.Create('mapimage: the game wrote no image');
  if not RenameFile(found, aShotFile) then
    raise EScene.CreateFmt('mapimage: cannot move %s to %s', [found, aShotFile]);
end;


{$IFDEF KMR_GL_LAYER}
// The layer's own processor time per frame (trial T6): the captured frame drawn a few times as it
// is, then with the layer dry, where vertex and draw calls return at once. Layer time is the
// first less the time inside the back end less the second, which is what the game's own drawing
// code costs
procedure MeasureLayer;
const
  FRAMES = 5;
var
  I: Integer;
  t, wet, dry, backend: Int64;
begin
  TimeGetFrozen := True;
  SDLHostHoldPresent(True);
  GLLayerSetTiming(True);
  try
    backend := 0;
    t := GLLayerClockUsec;
    for I := 1 to FRAMES do
    begin
      gGameApp.Render(True);
      Inc(backend, GLLayerLastFrame.BackendUsec);
    end;
    wet := GLLayerClockUsec - t;
    GLLayerSetDry(True);
    try
      t := GLLayerClockUsec;
      for I := 1 to FRAMES do
        gGameApp.Render(True);
      dry := GLLayerClockUsec - t;
    finally
      GLLayerSetDry(False);
    end;
  finally
    GLLayerSetTiming(False);
    SDLHostHoldPresent(False);
    TimeGetFrozen := False;
  end;
  WriteLn(StdErr, Format('GL layer, time per frame: layer %d us (frame %d us, back end %d us, frame drawn dry %d us)',
    [(wet - backend - dry) div FRAMES, wet div FRAMES, backend div FRAMES, dry div FRAMES]));
end;
{$ENDIF}


procedure Capture(const aShotFile: string);
var
  w, h: Integer;
  pixels: TKMCardinalArray;
begin
  // The interface's clock stands still from here: what pulses or blinks by TimeGet (alerts on
  // the minimap, flashing text) is drawn at the same phase every time
  TimeGetFrozenValue := 0;
  TimeGetFrozen := True;
  SDLHostHoldPresent(True);
  try
    // State the interface derives from the game (minimap, panels) is brought up to date first,
    // with the frame time the idle rounds use
    gGameApp.UpdateState;
    gGameApp.UpdateStateIdle(100);

    gGameApp.Render(True);
    gGameApp.Render(True);
    gRender.ReadRenderedToScreenPixels(w, h, pixels);
  finally
    SDLHostHoldPresent(False);
    TimeGetFrozen := False;
  end;
  SavePixelDataToFile(aShotFile, itPng, w, h, pixels);
  {$IFDEF KMR_GL_LAYER}
  // The counters of the captured frame (DESIGN.md 5.7), which trial T6 reads
  WriteLn(StdErr, 'GL layer, captured frame: ', GLLayerStatsText(GLLayerLastFrame));
  MeasureLayer;
  {$ENDIF}
end;


{$ENDIF}


procedure DoWhatWasAsked;
var
  how: string;
  zero: Integer;
begin
  if (gGame <> nil) and (gGame.Params.Tick >= gAutosaveAt) then
  begin
    gAutosaveAt := High(Cardinal);
    gGame.AutoSave(UTCNow);
  end;
  if gFailAs = '' then Exit;
  how := gFailAs;
  gFailAs := '';
  if how = 'exception' then
    raise EScene.Create('asked to fail');
  zero := Length(how) - Length(Trim(how));
  HostLog(0, IntToStr(Length(how) div zero));
end;


function RunSceneSteps(const aSteps: string; out aError: string): Boolean;
var
  step: string;
begin
  aError := '';
  step := '';
  // The steps play their ticks one per update; afterwards the game goes by the clock again
  DBG_SIMPLE_TICK_RATE := True;
  SKIP_SETTINGS_SAVE := True;
  try
    for step in aSteps.Split([';']) do
      RunStep(Trim(step));
  except
    on E: Exception do
      aError := Format('step "%s": %s: %s', [Trim(step), E.ClassName, E.Message]);
  end;
  DBG_SIMPLE_TICK_RATE := False;
  Result := aError = '';
end;


{$IFDEF KMR_HOST_SDL}
function RunScene(const aSteps, aShotFile: string; out aError: string): Boolean;
var
  steps: TStringArray;
  I: Integer;
  step: string;
begin
  aError := '';
  step := '';
  // As HeadlessSim: one tick per update whatever the wall clock says; no autosaves; the settings
  // file is left as it was
  DBG_SIMPLE_TICK_RATE := True;
  SKIP_SETTINGS_SAVE := True;
  gGameSettings.Autosave := False;
  gGameSettings.SaveCheckpoints := False;
  gGameSettings.GFX.InterpolatedRender := False;

  steps := aSteps.Split([';']);
  try
    for I := 0 to High(steps) do
    begin
      step := Trim(steps[I]);
      RunStep(step);
    end;
    step := 'capture';
    if gMapImageSize > 0 then
      CaptureMapImage(aShotFile)
    else
      Capture(aShotFile);
  except
    on E: Exception do
      aError := Format('step "%s": %s: %s', [step, E.ClassName, E.Message]);
  end;
  Result := aError = '';
end;
{$ENDIF}

end.
