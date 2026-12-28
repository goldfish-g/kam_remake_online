{ Web build of KM_Main (Docs/WebPort/DESIGN.md 1.4, 3 and 4; work packages P1.6 and P3.3).

  The desktop KM_Main owns the Windows forms and the idle loop. In the web build the host owns
  the window and drives the game frame by frame (kmr_frame, KM_WebApp), so this unit keeps every
  public member other units call, with the same signatures, replaces the form with a stand-in
  holding only what game code touches (gMain.FormMain.*), and adds:
  - Start(aWidth, aHeight): the start-up of the desktop Start and ReinitRender, without forms,
    splash screen, monitors or full-screen switching, which belong to the host;
  - Frame: one host frame of DESIGN.md 4;
  - StopRequested: set when the game asks to quit, for the host to end its loop.

  Tools such as HeadlessSim and the Runner never create gMain; everything here is only reached
  through the host interface. }

interface
uses
  Classes, Types,
  KM_Defaults, KM_GameTypes, KM_Maps, KM_MapInfo, KM_MapsScanner,
  KM_MainSettings, KM_Resolutions,
  KM_WindowParams, KM_RenderControl,
  KM_GameAppSettings;

type
  // What game code uses of the desktop TFormMain
  TKMWebFormMain = class
  public
    RenderArea: TKMRenderControl;
    SuppressAltForMenu: Boolean;
    constructor Create;
    destructor Destroy; override;
    procedure ControlsReset;
    procedure GameStarted(aGameMode: TKMGameMode);
    procedure GameEnded(aGameMode: TKMGameMode);
    procedure SetExportGameStats(aEnabled: Boolean);
    procedure SetMySpecHandIndex(aHandID: TKMHandID);
    procedure SetEntitySelected(aEntityUID: Integer; aEntity2UID: Integer);
    procedure Defocus;
  end;

  TKMMain = class
  private
    fFormMain: TKMWebFormMain;
    fGameTickInterval: Cardinal;
    fResolutions: TKMResolutions;
    fFPSString: String;
    fStopRequested: Boolean;
    {$IFDEF KMR_BROWSER}
    fMapsToCache: TStringList; // names of maps, each with its kind (FilesReady)
    {$ELSE}
    fMapCacheUpdater: TTMapsCacheUpdater;
    {$ENDIF}

    // Frame loop (DESIGN.md 4), in the game's own milliseconds (TimeGet)
    fTickSchedule: Cardinal;
    fUpdateStateSchedule: Cardinal;
    fRenderSchedule: Cardinal;
    {$IFDEF KMR_BROWSER}
    fLastSlotMs: Double; // the display frame of the last render slot (Frame)
    {$ENDIF}
    fLastRenderTime: Cardinal;
    fFrameCount: Cardinal;
    fFrameTimes: Cardinal;

    // Loading steps for the host's loading screen (sys_loading), as the desktop's FormLoading
    fLoadingStep: Integer;

    procedure UpdateFPS(aFrameTime: Cardinal);
    function GetRenderInterval: Cardinal;
    procedure LoadingStep;
    procedure LoadingText(const aData: UnicodeString);
    {$IFDEF KMR_BROWSER}
    procedure CacheMaps;
    {$ENDIF}
  public
    constructor Create;
    destructor Destroy; override;
    function Start: Boolean; overload;
    function Start(aWidth, aHeight: Integer): Boolean; overload;
    procedure Frame(aNowMs: Double; aVisible: Boolean);
    {$IFDEF KMR_BROWSER}
    procedure FilesReady;
    {$ENDIF}
    procedure CloseQuery(var aCanClose: Boolean);
    procedure Stop(Sender: TObject);
    property StopRequested: Boolean read fStopRequested;
    procedure UpdateWindowParams(const aWindowParams: TKMWindowParamsRecord);
    procedure Move(const aWindowParams: TKMWindowParamsRecord);
    procedure ForceResize;
    procedure Resize(aWidth, aHeight: Integer); overload;
    procedure Resize(aWidth, aHeight: Integer; const aWindowParams: TKMWindowParamsRecord); overload;
    procedure Render;
    procedure ShowAbout;
    property FormMain: TKMWebFormMain read fFormMain;
    procedure ApplyCursorRestriction;
    function GetScreenBounds(out aBounds: TRect): Boolean;
    function IsFormActive: Boolean;
    function ClientRect(aPixelsCntToReduce: Integer = 0): TRect;
    function ClientToScreen(aPoint: TPoint): TPoint;
    function ReinitRender(aReturnToOptions: Boolean): Boolean;
    property FPSString: String read fFPSString;
    function IsDebugChangeAllowed: Boolean;
    function LockMutex: Boolean;
    procedure UnlockMutex;
    procedure HandleStatusBarText(aPanelIndex: TKMStatusBarPanel; aText: string);
    procedure SetGameTickInterval(aInterval: Cardinal);
    property GameTickInterval: Cardinal read fGameTickInterval;
    property Resolutions: TKMResolutions read fResolutions;
  end;

var
  gMain: TKMMain;

implementation
uses
  SysUtils, Math, StrUtils,
  Forms, ExtCtrls,
  KM_GameApp, {$IFDEF KMR_BROWSER}KM_Game, {$ENDIF}KM_Log, KM_CommonUtils, KM_System, KM_Video, KM_WebThreads, KM_KeysSettings, KM_MapTypes
  {$IFDEF KMR_BROWSER}, KM_GameSettings{$ENDIF}
  {$IFNDEF KMR_HEADLESS}, KM_HostAPI{$ENDIF};

const
  UI_UPDATE_INTERVAL = 100;
  FPS_INTERVAL = 1000;
  {$IFDEF KMR_BROWSER}
  CACHE_MAPS_MS = 4; // of a frame, see CacheMaps
  {$ENDIF}


// As the desktop unit: the millisecond clock wraps
{$OVERFLOWCHECKS OFF}
function AddWithOverflow(A, B: Cardinal): Cardinal; inline;
begin
  Result := A + B;
end;
{$OVERFLOWCHECKS ON}


{ TKMWebFormMain }
constructor TKMWebFormMain.Create;
begin
  inherited;
  RenderArea := TKMRenderControl.Create;
end;


destructor TKMWebFormMain.Destroy;
begin
  RenderArea.Free;
  inherited;
end;


// The desktop form's debug panels have no web counterpart
procedure TKMWebFormMain.ControlsReset; begin end;
procedure TKMWebFormMain.GameStarted(aGameMode: TKMGameMode); begin end;
procedure TKMWebFormMain.GameEnded(aGameMode: TKMGameMode); begin end;
procedure TKMWebFormMain.SetExportGameStats(aEnabled: Boolean); begin end;
procedure TKMWebFormMain.SetMySpecHandIndex(aHandID: TKMHandID); begin end;
procedure TKMWebFormMain.SetEntitySelected(aEntityUID: Integer; aEntity2UID: Integer); begin end;
procedure TKMWebFormMain.Defocus; begin end;


{ TKMMain }
constructor TKMMain.Create;
begin
  inherited;
  fGameTickInterval := 100;
  fFormMain := TKMWebFormMain.Create;
  fResolutions := TKMResolutions.Create;
  {$IFDEF KMR_BROWSER}
  fMapsToCache := TStringList.Create;
  {$ENDIF}
end;


// The teardown of the desktop's Stop, in its order. Here it runs from kmr_shutdown, after the
// host left its loop: Stop itself is called by the game from inside a frame (menu, Exit)
destructor TKMMain.Destroy;
begin
  try
    if gLog <> nil then
      gLog.AddTime('Stopping game application...');
    FreeAndNil(gSystem);
    FreeAndNil(fResolutions);
    {$IFNDEF KMR_BROWSER}
    if fMapCacheUpdater <> nil then
      fMapCacheUpdater.Stop;
    {$ENDIF}
    // Key settings are saved while gGameApp's resources still exist
    if (gKeySettings <> nil) and (gGameApp <> nil) then
      gKeySettings.SaveToXML;
    FreeAndNil(gGameApp);
    // After the game app, which may use the game settings while it is destroyed
    FreeAndNil(gGameAppSettings);
    FreeAndNil(gLog);
    FreeAndNil(gVideoPlayer);
  except
    on E: Exception do
      if gLog <> nil then
        gLog.AddTime('Exception while closing game app: ' + E.Message);
  end;
  fFormMain.Free;
  {$IFDEF KMR_BROWSER}
  fMapsToCache.Free;
  {$ENDIF}
  inherited;
end;


// The desktop entry point; the web host calls the overload with the canvas size
function TKMMain.Start: Boolean;
begin
  Result := Start(Screen.Width, Screen.Height);
end;


// The desktop Start and ReinitRender without forms, splash screen, monitors and full-screen
// switching: the host owns the window, and has made its OpenGL context current already
function TKMMain.Start(aWidth, aHeight: Integer): Boolean;
var
  logsPath: UnicodeString;
  time: Cardinal;
begin
  Result := True;
  time := TimeGet;

  ExeDir := ExtractFilePath(ParamStr(0));
  // Random is only used where order does not matter, e.g. shuffling music tracks
  Randomize;

  if not DBG_SKIP_WRITING_TO_DISK then
  begin
    logsPath := ExeDir + 'Logs' + PathDelim + 'KaM_' + FormatDateTime('yyyy-mm-dd_hh-nn-ss-zzz', Now) + '.log';
    CreateDir(ExeDir + 'Logs' + PathDelim);
    gLog := TKMLog.Create(logsPath);
    gLog.DeleteOldLogs(LOGS_DELETE_WHEN_OLDER_THAN);
  end;
  gLog.AddTime('Game Load started');

  gGameAppSettings := TKMGameAppSettings.Create(Screen.Width, Screen.Height);
  {$IFNDEF KMR_HEADLESS}
  // Full screen as the player left it: the host enters it once the browser lets it
  if gMainSettings.FullScreen then
    sys_fullscreen(True);
  {$ENDIF}
  gVideoPlayer := TKMVideoPlayer.Create({$IFDEF KMR_BROWSER}True{$ELSE}False{$ENDIF});
  {$IFNDEF KMR_HEADLESS}
  HostSetTitle('KaM Remake - ' + UnicodeString(GAME_VERSION));
  {$ENDIF}

  fFormMain.RenderArea.SetSize(aWidth, aHeight);
  gGameApp := TKMGameApp.Create(fFormMain.RenderArea, aWidth, aHeight, gMainSettings.VSync,
                                LoadingStep, LoadingText, HandleStatusBarText);
  gGameApp.AfterConstruction(False);
  // Preload game resources while in the menu, so the first game starts sooner
  gGameApp.PreloadGameResources;

  gSystem := TKMSystem.Create(0);

  {$IFNDEF KMR_BROWSER}
  // Update map cache files (*.mi), as the desktop does; the job runs from the frame loop.
  // In the browser most maps are still to arrive (CacheMaps)
  fMapCacheUpdater := TTMapsCacheUpdater.Create([mkSP, mkMP, mkDL]);
  {$ENDIF}

  Resize(aWidth, aHeight);

  fTickSchedule := TimeGet;
  fUpdateStateSchedule := fTickSchedule;
  fRenderSchedule := fTickSchedule;
  fLastRenderTime := fTickSchedule;

  gLog.AddTime('Game Load Done in ' + IntToStr(TimeSince(time)));

  {$IFDEF KMR_BROWSER}
  // The opening, as the desktop's TFormMain has it. A page is opened far more often than a program is
  // started, so the films come by themselves only once; who wants them each time says so in the settings
  if (GetEnvironmentVariable('KMR_OPENING') <> '') and gGameSettings.Video.PlayOnStartup then
  begin
    gVideoPlayer.AddVideo(CAMPAIGNS_FOLDER_NAME + PathDelim + 'The Peasants Rebellion' + PathDelim + 'Logo', vfkStarting);
    gVideoPlayer.AddVideo('KaM', vfkStarting);
    if gVideoPlayer.IsActive and not gGameSettings.Video.OpeningShown then
      gGameSettings.Video.PlayOnStartup := False;
    gGameSettings.Video.OpeningShown := True;
    gVideoPlayer.Play;
  end;
  {$ENDIF}
end;


// After an interval has passed, the schedule moves on by whole intervals: a backlog is
// dropped, never replayed (as the desktop's DoIdle)
function CalculateSchedule(aLastTime, aElapsed, aInterval: Cardinal): Cardinal;
begin
  Result := AddWithOverflow(aLastTime, (aElapsed div aInterval) * aInterval);
end;


function TKMMain.GetRenderInterval: Cardinal;
begin
  Result := 0;
  if CAP_MAX_FPS and (gMainSettings <> nil) then
    Result := 1000 div gMainSettings.FPSCap;
end;


procedure TKMMain.LoadingStep;
begin
  Inc(fLoadingStep);
end;


// The page shows it while kmr_init runs: messages from the worker reach the page as they are sent
procedure TKMMain.LoadingText(const aData: UnicodeString);
begin
  {$IFNDEF KMR_HEADLESS}
  HostLoading(fLoadingStep, 0, aData);
  {$ENDIF}
end;


procedure TKMMain.UpdateFPS(aFrameTime: Cardinal);
var
  fps: Single;
begin
  Inc(fFrameTimes, aFrameTime);
  Inc(fFrameCount);
  if fFrameTimes >= FPS_INTERVAL then
  begin
    fps := 1000 / (fFrameTimes / fFrameCount);
    gGameApp.SendFPSMeasurement(Round(fps));
    fFPSString := Format('%.1f FPS', [fps]);
    fFrameTimes := 0;
    fFrameCount := 0;
  end;
end;


{$IFDEF KMR_BROWSER}
// The page has all of the game's files (kmr_files_ready). Now every map can get its cache file (*.mi),
// which the desktop's TTMapsCacheUpdater sees to in a thread
procedure TKMMain.FilesReady;
var
  MK: TKMMapKind;
  searchRec: TSearchRec;
begin
  for MK in [mkSP, mkMP, mkDL] do
    if FindFirst(ExeDir + MAP_FOLDER_NAME[MK] + PathDelim + '*', faDirectory, searchRec) = 0 then
    try
      repeat
        if (searchRec.Name <> '.') and (searchRec.Name <> '..')
        and FileExists(TKMapsCollection.FullPath(searchRec.Name, '.dat', MK))
        and FileExists(TKMapsCollection.FullPath(searchRec.Name, '.map', MK)) then
          fMapsToCache.AddObject(searchRec.Name, TObject(PtrUInt(Ord(MK))));
      until FindNext(searchRec) <> 0;
    finally
      FindClose(searchRec);
    end;
end;


// One map after another, for a few milliseconds of a frame: all of them take a second and more, which
// the menu would stand still for
procedure TKMMain.CacheMaps;
var
  from: Cardinal;
  last: Integer;
begin
  from := TimeGet;
  while (fMapsToCache.Count > 0) and (TimeSince(from) < CACHE_MAPS_MS) do
  begin
    last := fMapsToCache.Count - 1;
    try
      // Creating the TKMMapInfo updates the cache file
      TKMMapInfo.Create(fMapsToCache[last], False, TKMMapKind(PtrUInt(fMapsToCache.Objects[last]))).Free;
    except
      on E: Exception do
        gLog.AddTime('Error loading map "%s"', [fMapsToCache[last]]);
    end;
    fMapsToCache.Delete(last);
  end;
end;
{$ENDIF}


// One host frame (DESIGN.md 4). The desktop's DoIdle runs continuously and does either a tick or
// a UI update and render; a host calls once per display frame, so each call does both, with
// the same schedule arithmetic. A due tick goes through TKMGame.UpdateGame, which itself plays
// the ticks the game is behind (up to MAX_TICKS_PER_GAME_UPDATE), as on the desktop.
procedure TKMMain.Frame(aNowMs: Double; aVisible: Boolean);
var
  elapsed, renderInterval, frameTime: Cardinal;
  {$IFDEF KMR_BROWSER}tick: Cardinal;{$ENDIF}
begin
  if fStopRequested or (gGameApp = nil) then Exit;

  // 1. Timers (the TTimer stand-ins count in GetTickCount64 milliseconds)
  FireDueTimers(Cardinal(GetTickCount64));

  // 2. A tick, if one is due; or the automatic save the last one asked for (TKMGame.AutoSave)
  elapsed := TimeSince(fTickSchedule);
  if {$IFDEF KMR_BROWSER}not gGame.DoDueAutosave and{$ENDIF} (elapsed >= fGameTickInterval) then
  begin
    {$IFDEF KMR_BROWSER}
    if gGame <> nil then
    begin
      tick := gGame.Params.Tick;
      sys_step_begin;
    end;
    {$ENDIF}
    gGameApp.DoGameTick;
    {$IFDEF KMR_BROWSER}
    if gGame <> nil then
      sys_step_end(gGame.Params.Tick - tick);
    {$ENDIF}
    fTickSchedule := CalculateSchedule(fTickSchedule, elapsed, fGameTickInterval);
  end;
  if fStopRequested or (gGameApp = nil) then Exit;

  // 3. UI state
  elapsed := TimeSince(fUpdateStateSchedule);
  if elapsed >= UI_UPDATE_INTERVAL then
  begin
    gGameApp.UpdateState;
    fUpdateStateSchedule := CalculateSchedule(fUpdateStateSchedule, elapsed, UI_UPDATE_INTERVAL);
  end;

  // 4. The jobs the desktop runs on threads (map, save and campaign scans)
  {$IFDEF KMR_BROWSER}
  if gGame = nil then
    CacheMaps;
  {$ENDIF}
  TKMInlineThread.RunPending;

  // 5. Idle state and render, on the render schedule, as the desktop's DoRender: UpdateStateIdle
  //    gets the time since the last render slot and moves scrolling and zoom by it, so it runs
  //    once per slot however often the host calls. Hidden, the slots still run (networking is
  //    pumped there) and only the drawing is skipped.
  //    In the browser the slots are the display's own frames, whose times come with the call: a frame
  //    is drawn when 55 % of the limit's interval lie between it and the last one drawn, so every one
  //    up to 110 Hz and every second one at 120 Hz (framesEach in web/worker/ahead.ts). By the clock,
  //    the frame after a long tick came too soon after the end of that one's work and was left out, ten
  //    times a second (T7f)
  renderInterval := GetRenderInterval;
  {$IFDEF KMR_BROWSER}
  if Abs(aNowMs - fLastSlotMs) * 20 >= renderInterval * 11 then
  {$ELSE}
  elapsed := TimeSince(fRenderSchedule);
  if (renderInterval = 0) or (elapsed >= renderInterval) then
  {$ENDIF}
  begin
    frameTime := TimeSince(fLastRenderTime);
    fLastRenderTime := TimeGet;
    gGameApp.UpdateStateIdle(frameTime);
    if aVisible and not SKIP_RENDER then
    begin
      UpdateFPS(frameTime);
      gGameApp.Render;
    end;
    {$IFDEF KMR_BROWSER}
    fLastSlotMs := aNowMs;
    {$ELSE}
    if renderInterval > 0 then
      fRenderSchedule := CalculateSchedule(fRenderSchedule, elapsed, renderInterval);
    {$ENDIF}
  end;
end;


procedure TKMMain.CloseQuery(var aCanClose: Boolean);
begin
  aCanClose := True;
end;


// The game asks to quit (main menu, Exit): the host ends its loop and calls kmr_shutdown
procedure TKMMain.Stop(Sender: TObject);
begin
  fStopRequested := True;
end;


procedure TKMMain.UpdateWindowParams(const aWindowParams: TKMWindowParamsRecord); begin end;
procedure TKMMain.Move(const aWindowParams: TKMWindowParamsRecord); begin end;


procedure TKMMain.ForceResize;
begin
  Resize(fFormMain.RenderArea.Width, fFormMain.RenderArea.Height);
end;


procedure TKMMain.Resize(aWidth, aHeight: Integer);
begin
  if Self = nil then Exit; // Could be nil in Runner and HeadlessSim, as in the desktop unit

  fFormMain.RenderArea.SetSize(aWidth, aHeight);
  if gGameApp <> nil then
    gGameApp.Resize(aWidth, aHeight);
end;


procedure TKMMain.Resize(aWidth, aHeight: Integer; const aWindowParams: TKMWindowParamsRecord);
begin
  Resize(aWidth, aHeight);
end;


procedure TKMMain.Render;
begin
  if gGameApp <> nil then
    gGameApp.Render;
end;


procedure TKMMain.ShowAbout; begin end;
procedure TKMMain.ApplyCursorRestriction; begin end;


function TKMMain.GetScreenBounds(out aBounds: TRect): Boolean;
begin
  aBounds := Types.Rect(0, 0, Screen.Width, Screen.Height);
  Result := True;
end;


function TKMMain.IsFormActive: Boolean;
begin
  Result := Application.Active;
end;


function TKMMain.ClientRect(aPixelsCntToReduce: Integer = 0): TRect;
begin
  Result := Types.Rect(aPixelsCntToReduce, aPixelsCntToReduce,
                       fFormMain.RenderArea.Width - aPixelsCntToReduce, fFormMain.RenderArea.Height - aPixelsCntToReduce);
end;


// The canvas is the screen
function TKMMain.ClientToScreen(aPoint: TPoint): TPoint;
begin
  Result := aPoint;
end;


// The desktop re-creates the game app to switch full screen; the host switches the window
// instead (sys_fullscreen, DESIGN.md 3.3), so the render needs nothing. The options call this
// after changing gMainSettings.FullScreen (the resolution has nothing to choose: KM_Resolutions)
function TKMMain.ReinitRender(aReturnToOptions: Boolean): Boolean;
begin
  Result := True;
  {$IFNDEF KMR_HEADLESS}
  sys_fullscreen(gMainSettings.FullScreen);
  {$ENDIF}
end;


// As in the desktop build
function TKMMain.IsDebugChangeAllowed: Boolean;
begin
  Result := (gGameApp.Game = nil)
            or not gGameApp.Game.Params.IsMultiPlayerOrSpec
            or MULTIPLAYER_CHEATS;
end;


// One tab is one game; there is no second instance to keep out
function TKMMain.LockMutex: Boolean;
begin
  Result := True;
end;


procedure TKMMain.UnlockMutex; begin end;
procedure TKMMain.HandleStatusBarText(aPanelIndex: TKMStatusBarPanel; aText: string); begin end;


procedure TKMMain.SetGameTickInterval(aInterval: Cardinal);
begin
  if Self = nil then Exit; // Could be nil in Runner and HeadlessSim, as in the desktop unit

  fGameTickInterval := Max(aInterval, 1);
end;
