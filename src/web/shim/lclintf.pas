unit LCLIntf;
{ Stand-in for the LCL's LCLIntf (Docs/WebPort/DESIGN.md 2 and 10).
  Key state is fed by the platform layer (SetKeyDown) from the input events it forwards, so
  GetKeyState answers as Windows does: negative while the key is held. Opening links goes to
  OnOpenURL, opening documents to OnOpenDocument, which the platform layer sets. }
{$MODE Delphi}{$H+}

interface

uses
  Types, LCLType;

type
  TOpenURLHandler = function(const aURL: string): Boolean;

var
  OnOpenURL: TOpenURLHandler;
  OnOpenDocument: TOpenURLHandler;

function GetKeyState(nVirtKey: Integer): SmallInt;
procedure SetKeyDown(aVirtKey: Integer; aDown: Boolean);
procedure ReleaseAllKeys;
function GetTickCount: Cardinal;
function GetDoubleClickTime: Cardinal;
function OpenURL(const aURL: string): Boolean;
function OpenDocument(const aPath: string): Boolean;
function GetCursorPos(out aPoint: TPoint): Boolean;
function SetCursorPos(X, Y: Integer): Boolean;
function ClipCursor(aRect: PRect): Boolean;

implementation

uses
  SysUtils, Controls;

var
  gKeyDown: array [0..255] of Boolean;


function GetKeyState(nVirtKey: Integer): SmallInt;
begin
  Result := 0;
  if (nVirtKey >= Low(gKeyDown)) and (nVirtKey <= High(gKeyDown)) and gKeyDown[nVirtKey] then
    Result := SmallInt($FF80);
end;


procedure SetKeyDown(aVirtKey: Integer; aDown: Boolean);
begin
  if (aVirtKey >= Low(gKeyDown)) and (aVirtKey <= High(gKeyDown)) then
    gKeyDown[aVirtKey] := aDown;
end;


procedure ReleaseAllKeys;
begin
  FillChar(gKeyDown, SizeOf(gKeyDown), 0);
end;


function GetTickCount: Cardinal;
begin
  Result := Cardinal(GetTickCount64);
end;


function GetDoubleClickTime: Cardinal;
begin
  Result := 500; // the Windows default
end;


function OpenURL(const aURL: string): Boolean;
begin
  Result := Assigned(OnOpenURL) and OnOpenURL(aURL);
end;


function OpenDocument(const aPath: string): Boolean;
begin
  Result := Assigned(OnOpenDocument) and OnOpenDocument(aPath);
end;


function GetCursorPos(out aPoint: TPoint): Boolean;
begin
  aPoint := Mouse.CursorPos;
  Result := True;
end;


// A web page cannot move or confine the pointer (pointer lock aside)
function SetCursorPos(X, Y: Integer): Boolean;
begin
  Result := False;
end;


function ClipCursor(aRect: PRect): Boolean;
begin
  Result := False;
end;

end.
