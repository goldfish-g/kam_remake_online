{ Web build of KM_Main (Docs/WebPort/DESIGN.md 1.4, 3 and 4; work packages P1.6 and P3.3).

  The desktop KM_Main owns the Windows forms and the idle loop. In the web build the host
  owns the window and drives the game frame by frame, so this unit keeps every public member
  other units call, with the same signatures, and replaces the form with a stand-in holding
  only what game code touches (gMain.FormMain.*).

  This is the headless cut: members do the least that is still correct. The frame loop,
  resizing and focus arrive with the host interface (P3.3). }

interface
uses
  Classes, Types,
  KM_Defaults, KM_GameTypes, KM_Maps,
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
  public
    constructor Create;
    destructor Destroy; override;
    function Start: Boolean;
    procedure CloseQuery(var aCanClose: Boolean);
    procedure Stop(Sender: TObject);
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
  SysUtils,
  Forms,
  KM_GameApp;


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
end;


destructor TKMMain.Destroy;
begin
  fResolutions.Free;
  fFormMain.Free;
  inherited;
end;


function TKMMain.Start: Boolean;
begin
  Result := True;
end;


procedure TKMMain.CloseQuery(var aCanClose: Boolean);
begin
  aCanClose := True;
end;


procedure TKMMain.Stop(Sender: TObject); begin end;
procedure TKMMain.UpdateWindowParams(const aWindowParams: TKMWindowParamsRecord); begin end;
procedure TKMMain.Move(const aWindowParams: TKMWindowParamsRecord); begin end;
procedure TKMMain.ForceResize; begin end;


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


function TKMMain.ReinitRender(aReturnToOptions: Boolean): Boolean;
begin
  Result := True;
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

  fGameTickInterval := aInterval;
end;

