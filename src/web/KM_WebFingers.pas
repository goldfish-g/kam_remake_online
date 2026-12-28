unit KM_WebFingers;
{ Fingers on the screen in a mission (Docs/WebPort/DESIGN.md 10). On the side panel and all other
  controls a finger is the left mouse button, and the right one when it is held. On the map it is told
  apart here what the fingers do: a tap, holding, pulling with one, moving and spreading two. What that
  means in the game is up to KM_InterfaceGamePlay. A mouse goes another way and is not touched by this. }
{$I KaM_Remake.inc}
interface
uses
  KM_ControlsList, KM_InterfaceGamePlay;

type
  TKMFingerMouse = procedure (aDown, aUp, aRight: Boolean; X, Y: Integer);

  TKMFingers = class
  private type
    TKMFinger = record
      Id, X, Y, X0, Y0: Integer;
      At: Double;
    end;
    TKMGesture = (
      fgNone,
      fgControl,   // on a control: the mouse's buttons
      fgList,      // pulls a list up or down
      fgWaits,     // on the map, still a tap
      fgHolds,     // held, and what the game made of it goes on
      fgPulls,
      fgView,      // two fingers have the map
      fgOver);     // done; nothing more until all fingers are lifted
  private
    fFingers: array [0..1] of TKMFinger;
    fCount: Integer;
    fGesture: TKMGesture;
    fAsked: Boolean; // whether holding means something here
    fQuiet: Boolean; // tapped twice at the same place: no tap, but it may still move the map
    fLate: Boolean;  // the button is pressed only when the finger pulls or is lifted
    fList: TKMColumnBox; // what the finger landed on, if it is one
    fListTop: Integer;   // its first line then
    fOnMouse: TKMFingerMouse;
    function Play: TKMGamePlayInterface;
    procedure View(aStart: Boolean);
    procedure OnControl(aUp: Boolean; X, Y: Integer);
    procedure At(aNow: Double);
  public
    constructor Create(aOnMouse: TKMFingerMouse);
    procedure Down(aId, X, Y: Integer; aNow: Double);
    procedure Move(aId, X, Y: Integer; aNow: Double);
    procedure Up(aId: Integer; aCancelled: Boolean; aNow: Double);
    procedure Told(aNow: Double);
    procedure Frame(aNow: Double);
    procedure Forget;
  end;


implementation
uses
  Classes, Controls, Math, KM_HostAPI, KM_WebControls, KM_GameApp, KM_Cursor, KM_Controls, KM_ControlsMinimapView;

const
  SLOP = 10;              // how far a finger may wander and still tap or hold
  HOLD_ON_MAP = 350;      // milliseconds
  HOLD_ON_CONTROL = 500;


constructor TKMFingers.Create(aOnMouse: TKMFingerMouse);
begin
  inherited Create;
  fOnMouse := aOnMouse;
end;


function TKMFingers.Play: TKMGamePlayInterface;
begin
  if (gGameApp <> nil) and (gGameApp.Game <> nil) then
    Result := gGameApp.Game.GamePlayInterface
  else
    Result := nil;
end;


// Where the fingers are and how far apart
procedure TKMFingers.View(aStart: Boolean);
const
  PHASE: array [Boolean] of TKMFingerPhase = (fpMove, fpStart);
begin
  if Play = nil then Exit;
  if fCount = 2 then
    Play.FingersView(PHASE[aStart], (fFingers[0].X + fFingers[1].X) / 2, (fFingers[0].Y + fFingers[1].Y) / 2,
                     Max(Hypot(fFingers[0].X - fFingers[1].X, fFingers[0].Y - fFingers[1].Y), 20))
  else
    Play.FingersView(PHASE[aStart], fFingers[0].X, fFingers[0].Y, 1);
end;


// A finger that began on a control never means the map, wherever it goes: with a mouse the game would click
// there, or take plans back on the way
procedure TKMFingers.OnControl(aUp: Boolean; X, Y: Integer);
begin
  if not Play.IsMap(Play.MyControls.HitControl(X, Y, True)) then
    fOnMouse(False, aUp, False, X, Y)
  else
  begin
    Play.MyControls.MouseMove(X, Y, [ssLeft]);
    if aUp then
      Play.MyControls.MouseUp(X, Y, [ssLeft], mbLeft);
  end;
end;


// Everything that happens has its own time, however late the game gets to it. A finger that has been held
// for long enough by then holds, also when no picture was drawn meanwhile. The game's own clock does not count:
// after a slow picture it is ahead of what is known of the fingers, and one that has long moved seemed to be held
procedure TKMFingers.At(aNow: Double);
begin
  if Play = nil then Exit;
  Play.FingersNow := Max(Play.FingersNow, aNow);
  if (fCount <> 1) or fAsked or (fGesture <> fgWaits) or (aNow - fFingers[0].At <= HOLD_ON_MAP) then Exit;
  fAsked := True;
  if Play.FingerHold(fpStart, fFingers[0].X0, fFingers[0].Y0) then
  begin
    fGesture := fgHolds;
    sys_vibrate(15);
  end;
end;


procedure TKMFingers.Down(aId, X, Y: Integer; aNow: Double);
var
  over: TKMControl;
begin
  At(aNow);
  if fCount = 2 then Exit; // a third finger does nothing

  fFingers[fCount].Id := aId;
  fFingers[fCount].X := X;
  fFingers[fCount].Y := Y;
  fFingers[fCount].X0 := X;
  fFingers[fCount].Y0 := Y;
  fFingers[fCount].At := aNow;
  Inc(fCount);

  if fCount = 1 then
  begin
    if Play = nil then
    begin
      fGesture := fgOver;
      Exit;
    end;
    gCursor.Fingers := True;
    fAsked := False;
    fLate := False;
    // Greyed ones too: what is under them is not meant
    over := Play.MyControls.HitControl(X, Y, True);
    Play.FingerLands(Play.IsMap(over), X, Y);
    fQuiet := Play.IsQuietAt(X, Y);
    if Play.IsMap(over) then
      fGesture := fgWaits
    else
    // Tapped twice, the second one is not for a control that is here since the first
    if fQuiet or not over.Enabled then
      fGesture := fgOver
    else
    begin
      fGesture := fgControl;
      // The small map goes where it is pressed, which it must not when the finger means the right button. A list
      // may be pulled
      fList := nil;
      if over is TKMColumnBox then
      begin
        fList := TKMColumnBox(over);
        fListTop := fList.TopIndex;
      end;
      fLate := (over is TKMMinimapView) or (fList <> nil);
      fOnMouse(not fLate, False, False, X, Y);
    end;
    Exit;
  end;

  if Play = nil then Exit;
  // A second finger: whatever the first had begun on the map is off, and both have the map
  case fGesture of
    fgHolds:  begin
                Play.FingerHold(fpCancel, X, Y);
                fGesture := fgOver;
                Exit;
              end;
    fgPulls:  Play.FingerPull(fpCancel, fFingers[0].X, fFingers[0].Y);
    fgWaits:  ;
  else
    Exit;
  end;
  fGesture := fgView;
  View(True);
end;


procedure TKMFingers.Move(aId, X, Y: Integer; aNow: Double);
var
  I: Integer;
begin
  At(aNow);
  for I := 0 to fCount - 1 do
    if fFingers[I].Id = aId then
    begin
      fFingers[I].X := X;
      fFingers[I].Y := Y;
      if Play = nil then Exit;

      if (fGesture = fgView) then
        View(False);
      if I <> 0 then Exit;

      case fGesture of
        fgControl:  begin
                      if fLate and (Hypot(X - fFingers[0].X0, Y - fFingers[0].Y0) > SLOP) then
                      begin
                        if fList <> nil then
                        begin
                          fGesture := fgList;
                          Exit;
                        end;
                        fLate := False;
                        fOnMouse(True, False, False, fFingers[0].X0, fFingers[0].Y0);
                      end;
                      if not fLate then
                        OnControl(False, X, Y);
                    end;
        fgList:     fList.TopIndex := fListTop - Round((Y - fFingers[0].Y0) / fList.ItemHeight);
        fgHolds:    Play.FingerHold(fpMove, X, Y);
        fgPulls:    Play.FingerPull(fpMove, X, Y);
        fgWaits:    if Hypot(X - fFingers[0].X0, Y - fFingers[0].Y0) > SLOP then
                    begin
                      fGesture := fgPulls;
                      Play.FingerPull(fpStart, fFingers[0].X0, fFingers[0].Y0);
                      Play.FingerPull(fpMove, X, Y);
                    end;
      end;
      Exit;
    end;
end;


procedure TKMFingers.Up(aId: Integer; aCancelled: Boolean; aNow: Double);
const
  PHASE: array [Boolean] of TKMFingerPhase = (fpEnd, fpCancel);
var
  I: Integer;
  finger: TKMFinger;
begin
  At(aNow);
  I := 0;
  while (I < fCount) and (fFingers[I].Id <> aId) do
    Inc(I);
  if I = fCount then Exit;

  finger := fFingers[I];
  if I = 0 then
    fFingers[0] := fFingers[1];
  Dec(fCount);

  if Play <> nil then
    case fGesture of
      fgControl:  if I = 0 then
                  begin
                    // Off the control nothing is pressed: the browser has taken the finger away
                    if fLate and not aCancelled then
                      fOnMouse(True, False, False, finger.X, finger.Y);
                    if not fLate or not aCancelled then
                      OnControl(True, IfThen(aCancelled, -1, finger.X), IfThen(aCancelled, -1, finger.Y));
                    fGesture := fgOver;
                  end;
      fgList:     if I = 0 then
                    fGesture := fgOver;
      fgWaits:    begin
                    fGesture := fgOver;
                    if not aCancelled and not fQuiet then
                      Play.FingerTap(finger.X0, finger.Y0);
                  end;
      fgHolds:    begin
                    fGesture := fgOver;
                    Play.FingerHold(PHASE[aCancelled], finger.X, finger.Y);
                  end;
      fgPulls:    begin
                    fGesture := fgOver;
                    Play.FingerPull(PHASE[aCancelled], finger.X, finger.Y);
                  end;
      fgView:     if fCount = 1 then
                    View(True); // the other one goes on moving the map
    end;

  if fCount = 0 then
  begin
    fGesture := fgNone;
    // No pointer is left behind: nothing stays lit under it
    if Play <> nil then
      Play.FingersGone;
  end;
end;


// The page tells the time while a finger is down and for a moment after: until then all is known that they did
procedure TKMFingers.Told(aNow: Double);
var
  held: TKMControl;
begin
  if Play = nil then Exit;

  At(aNow);

  if (fCount = 1) and not fAsked and (fGesture = fgControl) and (aNow - fFingers[0].At > HOLD_ON_CONTROL) then
  begin
    fAsked := True;
    held := Play.MyControls.HitControl(fFingers[0].X0, fFingers[0].Y0);
    if (held <> nil) and (Hypot(fFingers[0].X - fFingers[0].X0, fFingers[0].Y - fFingers[0].Y0) <= SLOP)
    and (Assigned(held.OnClickShift) or Assigned(held.OnClickRight))
    // Those that count on while they are held do so, as with the mouse
    and not Assigned(held.OnClickHold) then
    begin
      Play.MyControls.CtrlDown := nil;
      fGesture := fgOver;
      sys_vibrate(15);
      fOnMouse(True, True, True, fFingers[0].X0, fFingers[0].Y0);
    end;
  end;
end;


procedure TKMFingers.Frame(aNow: Double);
begin
  if Play <> nil then
    Play.FingersFrame(aNow);
end;


// The page was left: the fingers are lifted elsewhere
procedure TKMFingers.Forget;
begin
  while fCount > 0 do
    Up(fFingers[0].Id, True, 0);
end;


end.
