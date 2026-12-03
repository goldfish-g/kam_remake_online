unit Forms;
{ Stand-in for the LCL's Forms (Docs/WebPort/DESIGN.md 2): the global Application and Screen
  objects and the types the game takes from the unit. Screen and window values are fed by
  the platform layer (src/web); until then they describe one 1024x768 screen. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, Types, Controls;

type
  TWindowState = (wsNormal, wsMinimized, wsMaximized, wsFullScreen);
  TFormBorderStyle = (bsNone, bsSingle, bsSizeable, bsDialog, bsToolWindow, bsSizeToolWin);
  // Same order as Delphi's VCL: settings files may store it as a number
  TPosition = (poDesigned, poDefault, poDefaultPosOnly, poDefaultSizeOnly, poScreenCenter,
               poDesktopCenter, poMainFormCenter, poOwnerFormCenter, poWorkAreaCenter);
  TIdleEvent = procedure(Sender: TObject; var Done: Boolean) of object;

  // Called TMonitor in the LCL. Renamed here: that name would hide System.TMonitor,
  // which the game uses for locking.
  TKMScreenMonitor = class
  public
    Left, Top, Width, Height: Integer;
  end;

  TScreen = class
  private
    fMonitors: array of TKMScreenMonitor;
    fCursor: TCursor;
    fCursors: array [-32..255] of THandle;
    function GetMonitor(aIndex: Integer): TKMScreenMonitor;
    function GetMonitorCount: Integer;
    function GetWidth: Integer;
    function GetHeight: Integer;
    function GetCursors(aIndex: Integer): THandle;
    procedure SetCursors(aIndex: Integer; aValue: THandle);
  public
    constructor Create;
    destructor Destroy; override;
    procedure SetSize(aWidth, aHeight: Integer);
    property Monitors[aIndex: Integer]: TKMScreenMonitor read GetMonitor;
    property MonitorCount: Integer read GetMonitorCount;
    property Width: Integer read GetWidth;
    property Height: Integer read GetHeight;
    property Cursor: TCursor read fCursor write fCursor;
    property Cursors[aIndex: Integer]: THandle read GetCursors write SetCursors;
  end;

  TApplication = class
  private
    fActive: Boolean;
  public
    Handle: THandle;
    OnActivate, OnDeactivate, OnRestore: TNotifyEvent;
    OnIdle: TIdleEvent;
    constructor Create;
    function MessageBox(aText, aCaption: PChar; aFlags: Longint): Integer;
    procedure ProcessMessages;
    procedure Minimize;
    property Active: Boolean read fActive write fActive;
  end;

var
  Application: TApplication;
  Screen: TScreen;

implementation

uses
  SysUtils, LCLType, Dialogs;


{ TScreen }
constructor TScreen.Create;
begin
  inherited;
  SetSize(1024, 768);
end;


destructor TScreen.Destroy;
var
  I: Integer;
begin
  for I := 0 to High(fMonitors) do
    fMonitors[I].Free;
  inherited;
end;


procedure TScreen.SetSize(aWidth, aHeight: Integer);
begin
  if Length(fMonitors) = 0 then
  begin
    SetLength(fMonitors, 1);
    fMonitors[0] := TKMScreenMonitor.Create;
  end;
  fMonitors[0].Width := aWidth;
  fMonitors[0].Height := aHeight;
end;


function TScreen.GetMonitor(aIndex: Integer): TKMScreenMonitor;
begin
  Result := fMonitors[aIndex];
end;


function TScreen.GetMonitorCount: Integer;
begin
  Result := Length(fMonitors);
end;


function TScreen.GetWidth: Integer;
begin
  Result := fMonitors[0].Width;
end;


function TScreen.GetHeight: Integer;
begin
  Result := fMonitors[0].Height;
end;


function TScreen.GetCursors(aIndex: Integer): THandle;
begin
  Result := fCursors[aIndex];
end;


procedure TScreen.SetCursors(aIndex: Integer; aValue: THandle);
begin
  fCursors[aIndex] := aValue;
end;


{ TApplication }
constructor TApplication.Create;
begin
  inherited;
  fActive := True;
end;


// Text-only answer through the same path as MessageDlg
function TApplication.MessageBox(aText, aCaption: PChar; aFlags: Longint): Integer;
var
  buttons: TMsgDlgButtons;
begin
  if aFlags and $0F = MB_YESNO then
    buttons := [mbYes, mbNo]
  else
    buttons := [mbOK];
  case MessageDlg(string(aText), mtInformation, buttons, 0) of
    mrYes: Result := IDYES;
    mrNo:  Result := IDNO;
  else
    Result := IDOK;
  end;
end;


procedure TApplication.ProcessMessages;
begin
  // Nothing to pump: the host drives the game frame by frame
end;


procedure TApplication.Minimize;
begin
end;


initialization
  Application := TApplication.Create;
  Screen := TScreen.Create;

finalization
  FreeAndNil(Screen);
  FreeAndNil(Application);

end.
