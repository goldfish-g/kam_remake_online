unit Controls;
{ Stand-in for the LCL's Controls (Docs/WebPort/DESIGN.md 2): the types the game takes from
  it. Values match the LCL. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, Types;

type
  TMouseButton = (mbLeft, mbRight, mbMiddle, mbExtra1, mbExtra2);
  TCursor = -32768..32767;
  TModalResult = Low(Integer)..High(Integer);

  // The LCL's global Mouse object; the position is fed by the platform layer
  TMouse = class
  private
    fCursorPos: TPoint;
  public
    property CursorPos: TPoint read fCursorPos write fCursorPos;
  end;

const
  crDefault = TCursor(0);    crNone = TCursor(-1);       crArrow = TCursor(-2);
  crCross = TCursor(-3);     crIBeam = TCursor(-4);      crHourGlass = TCursor(-11);
  crHandPoint = TCursor(-21);

  mrNone = 0; mrOK = 1; mrCancel = 2; mrAbort = 3; mrRetry = 4; mrIgnore = 5;
  mrYes = 6; mrNo = 7; mrAll = 8; mrNoToAll = 9; mrYesToAll = 10; mrClose = 11;

var
  Mouse: TMouse;

implementation

initialization
  Mouse := TMouse.Create;

finalization
  Mouse.Free;

end.
