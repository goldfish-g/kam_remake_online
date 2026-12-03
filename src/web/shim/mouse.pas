unit Mouse;
{ Stand-in for the unit KM_Viewport's Unix branch reads the pointer with (Docs/WebPort/DESIGN.md
  2). Under Lazarus that resolved to Free Pascal's text-console mouse unit; here it answers from
  the pointer position the platform layer feeds into Controls.Mouse (DESIGN.md 10).
  Used by: KM_Viewport, for edge scrolling. }
{$MODE Delphi}{$H+}

interface

function GetMouseX: Word;
function GetMouseY: Word;

implementation

uses
  Controls;

function GetMouseX: Word;
begin
  Result := Word(Controls.Mouse.CursorPos.X);
end;

function GetMouseY: Word;
begin
  Result := Word(Controls.Mouse.CursorPos.Y);
end;

end.
