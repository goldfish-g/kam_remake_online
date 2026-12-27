unit KM_WebControls;
{ What the game's interface has for fingers only: a stone button with a sign the game's pictures lack, cut
  into it as those of the side panel are, and whether the screen is laid out for fingers at all
  (Docs/WebPort/DESIGN.md 10). }
{$I KaM_Remake.inc}
interface
uses
  KM_ControlsBase;

type
  TKMFingerPhase = (fpStart, fpMove, fpEnd, fpCancel);
  TKMFingerSign = (fsTick, fsPause, fsGoOn, fsNoSign);

  TKMSignButton = class(TKMButton)
  public
    Sign: TKMFingerSign;
    Small: Boolean; // the sign stands in the corner, beside the button's picture
    Number: string; // in the other corner
    Held: Boolean; // it stays pressed
    procedure Paint; override;
  end;

var
  // The page has asked for a screen that fingers can use (kmr_fingers)
  gFingerScreen: Boolean = False;


implementation
uses
  Math, KromOGLUtils, dglOpenGL, KM_Controls, KM_ControlsTypes, KM_Render, KM_RenderUI, KM_ResFonts;

const
  SIGN_W = 26;
  SIGN_H = 22;

type
  TKMSignShade = (ssNone, ssShadow, ssDark, ssPlain, ssLight);
  TKMSignPicture = array [0..SIGN_H, 0..SIGN_W] of TKMSignShade;

const
  // As on the game's own signs, pictures 439 to 443
  SHADES: array [TKMSignShade] of array [0..3] of Byte = (
    (0, 0, 0, 0), (44, 38, 28, 215), (168, 160, 140, 255), (226, 222, 210, 255), (255, 255, 252, 255));

var
  gSigns: array [TKMFingerSign] of TKMSignPicture;
  gSignsMade: Boolean = False;


function Covers(aSign: TKMFingerSign; X, Y: Integer): Boolean;

  // How far a pixel is from a stroke, which gets broader towards its end
  function OnStroke(aX1, aY1, aX2, aY2, aFrom, aTo: Single): Boolean;
  var
    t: Single;
  begin
    t := EnsureRange(((X - aX1) * (aX2 - aX1) + (Y - aY1) * (aY2 - aY1)) / (Sqr(aX2 - aX1) + Sqr(aY2 - aY1)), 0, 1);
    Result := Sqrt(Sqr(X - aX1 - t * (aX2 - aX1)) + Sqr(Y - aY1 - t * (aY2 - aY1))) <= aFrom + t * (aTo - aFrom);
  end;

begin
  case aSign of
    fsTick:   Result := OnStroke(4, 11, 10, 17, 2.0, 2.9) or OnStroke(10, 17, 22, 3, 2.9, 2.2);
    fsPause:  Result := InRange(Y, 2, 18) and (InRange(X, 5, 10) or InRange(X, 15, 20));
    fsGoOn:   Result := InRange(X, 7, 21) and (Abs(Y - 10) * 14 <= (21 - X) * 9);
  else
    Result := False;
  end;
end;


procedure MakeSigns;
var
  sign: TKMFingerSign;
  X, Y: Integer;
begin
  for sign := Low(TKMFingerSign) to High(TKMFingerSign) do
    for Y := 0 to SIGN_H do
      for X := 0 to SIGN_W do
        if Covers(sign, X, Y) then
        begin
          if not Covers(sign, X - 1, Y) or not Covers(sign, X, Y - 1) then
            gSigns[sign, Y, X] := ssLight
          else
          if not Covers(sign, X + 1, Y) or not Covers(sign, X, Y + 1) then
            gSigns[sign, Y, X] := ssDark
          else
            gSigns[sign, Y, X] := ssPlain;
        end
        else
        if Covers(sign, X - 1, Y - 1) then
          gSigns[sign, Y, X] := ssShadow
        else
          gSigns[sign, Y, X] := ssNone;
  gSignsMade := True;
end;


{ TKMSignButton }
procedure TKMSignButton.Paint;
var
  X, Y, from, dim: Integer;
  atX, atY, size: Single;
  shade: TKMSignShade;
  was: TKMControlStateSet;
begin
  was := State;
  if Held then
    State := State + [csOver, csDown];
  inherited;
  State := was;
  if Number <> '' then
    TKMRenderUI.WriteText(AbsLeft + 4, AbsTop + 2, 20, Number, fntOutline, taLeft);
  if Sign = fsNoSign then Exit;
  if not gSignsMade then
    MakeSigns;

  // As much of the button as the game's own signs take
  size := Width / 36;
  atX := AbsLeft + (Width - SIGN_W * size) / 2;
  atY := AbsTop + (Height - SIGN_H * size) / 2 + size;
  if Small then
  begin
    size := size * 0.55;
    atX := AbsLeft + Width - 4 - SIGN_W * size;
    atY := AbsTop + Height - 3 - SIGN_H * size;
  end;
  if (csOver in State) and (csDown in State) then
  begin
    atX := atX + 1;
    atY := atY + 1;
  end;
  dim := IfThen(Enabled, 1, 2);

  TKMRender.BindTexture(0);
  glBegin(GL_QUADS);
    for Y := 0 to SIGN_H do
    begin
      X := 0;
      while X <= SIGN_W do
      begin
        shade := gSigns[Sign, Y, X];
        from := X;
        while (X <= SIGN_W) and (gSigns[Sign, Y, X] = shade) do
          Inc(X);
        if shade = ssNone then Continue;
        glColor4ub(SHADES[shade, 0] div dim, SHADES[shade, 1] div dim, SHADES[shade, 2] div dim, SHADES[shade, 3]);
        glkRect(atX + from * size, atY + Y * size, atX + X * size, atY + (Y + 1) * size);
      end;
    end;
  glEnd;
end;


end.
