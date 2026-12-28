{ Part of KM_InterfaceGamePlay for the browser: what fingers do in a mission (Docs/WebPort/DESIGN.md 10).

  The rules: a finger that moves on the map moves the map, unless it holds something; two fingers always
  move and zoom the map and do nothing else; what builds or takes away waits for the button with the tick;
  what commands soldiers happens at once. The game's own rules decide what is possible: orders go through
  MouseDown and MouseUp as from a mouse, plans through the same questions and the same commands. }

const
  STRIP = 48;            // the row of buttons of a small screen
  SMALL_WIDTH = 560;     // below this the side panel does not stay on the screen
  SMALL_HEIGHT = 480;
  LIFTED = 46;           // a plan that is held stands this far above the finger
  NEAR_STEPS = 3;        // how far beside a soldier, a citizen or a house a tap still means them
  NEAR_STEP = 8;
  SAME_PLACE = 32;
  BESIDE = 10;           // a tap this near to a button on the map was meant for the button
  QUIET = 400;           // milliseconds after a choice in which a tap at the same place gives no order
  WAIT = 250;            // an order waits for this long: a second tap or a zoom may follow, and then it is none
  WAIT_FRAMES = 3;       // and for as many pictures: what the fingers did during a slow one is heard first
  STROKE_UNDONE = 300;   // a stroke this short was the beginning of a zoom
  SCROLL_ZONE = 28;
  SCROLL_SPEED = 0.4;   // pixels in a millisecond


// Whether a finger here is on the map. The shade of a pause covers it, but the player may look around
function TKMGamePlayInterface.IsMap(aControl: TKMControl): Boolean;
begin
  Result := (aControl = nil) or (aControl = Panel_Pause) or (aControl.Parent = Panel_Pause);
end;


procedure TKMGamePlayInterface.Create_Fingers;
var
  T: TKMTabButtons;
  I: Integer;
begin
  if not gFingerScreen then Exit;

  Panel_Strip := TKMPanel.Create(Panel_Main, 0, 0, STRIP, STRIP);
    // The boards of the side panel without its ornament
    for I := High(Image_Strip) downto Low(Image_Strip) do
    begin
      Image_Strip[I] := TKMImage.Create(Panel_Strip, 0, 0, 224, 400, 404);
      Image_Strip[I].Hitable := True;
    end;
    for T := tbBuild to tbMenu do
    begin
      Button_Strip[T] := TKMButton.Create(Panel_Strip, 0, 0, 44, 38, 439 + Byte(T), rxGui, bsGame);
      Button_Strip[T].OnClick := StripClick;
    end;

  Button_FingerPause := TKMSignButton.Create(Panel_Main, 0, 0, 44, 38, '', bsGame);
  Button_FingerPause.Sign := fsPause;
  Button_FingerPause.OnClick := FingerPauseClick;
  Button_FingerSpeed := TKMButton.Create(Panel_Main, 0, 0, 44, 38, 'x1', bsGame);
  Button_FingerSpeed.TextVAlign := tvaMiddle;
  Button_FingerSpeed.Font := fntOutline;
  Button_FingerSpeed.OnClick := FingerSpeedClick;

  // Where the pause button is in a game of one's own: with others there is no pause
  Button_FingerSignal := TKMSignButton.Create(Panel_Main, 0, 0, 44, 38, 54, rxGui, bsGame);
  Button_FingerSignal.Sign := fsNoSign;
  Button_FingerSignal.OnClick := FingerSignalClick;
  Button_FingerSignal.Hide;

  Button_FingerArmy := TKMButton.Create(Panel_Main, 0, 0, 48, 42, 0, rxGui, bsGame);
  Button_FingerArmy.OnClick := FingerArmyClick;
  Button_FingerArmy.Hide;

  // The next house, citizen or group of the kind that is chosen
  Button_FingerNext := TKMSignButton.Create(Panel_Main, 0, 0, 48, 42, 0, rxGui, bsGame);
  Button_FingerNext.Sign := fsGoOn;
  Button_FingerNext.Small := True;
  Button_FingerNext.OnClick := FingerNextClick;
  Button_FingerNext.Hide;

  // What the keys 1 to 0 remember
  for I := Low(Button_FingerKept) to High(Button_FingerKept) do
  begin
    Button_FingerKept[I] := TKMSignButton.Create(Panel_Main, 0, 0, 44, 38, 0, rxGui, bsGame);
    Button_FingerKept[I].Sign := fsNoSign;
    Button_FingerKept[I].Number := IntToStr((I + 1) mod 10);
    Button_FingerKept[I].Tag := I;
    Button_FingerKept[I].OnClick := FingerKeptClick;
    Button_FingerKept[I].OnClickRight := FingerKeptHeld;
    Button_FingerKept[I].Hide;
  end;

  // As the button in the side panel that goes back
  Button_FingerDrop := TKMButton.Create(Panel_Main, 0, 0, 56, 48, 443, rxGui, bsGame);
  Button_FingerDrop.OnClick := FingerDropClick;
  Button_FingerDrop.Hide;
  Button_FingerDone := TKMSignButton.Create(Panel_Main, 0, 0, 56, 48, '', bsGame);
  Button_FingerDone.Sign := fsTick;
  Button_FingerDone.OnClick := FingerDoneClick;
  Button_FingerDone.Hide;

  Image_FingerFlag := TKMImage.Create(Panel_Main, 0, 0, 0, 0, 249);
  Image_FingerFlag.Hitable := False;
  Image_FingerFlag.Hide;
end;


// The game gets the screen less the row of buttons, which is below it on an upright screen and beside it
// on one that is turned
procedure TKMGamePlayInterface.FitFingers(var X, Y: Word);
begin
  if not gFingerScreen then Exit;
  fSmall := (X < SMALL_WIDTH) or (Y < SMALL_HEIGHT);
  fTurned := X > Y;
  // The results have the whole screen
  if not fSmall or StatsOpened then Exit;
  if fTurned then
    Dec(X, STRIP)
  else
    Dec(Y, STRIP);
end;


function TKMGamePlayInterface.ResultsForFingers: Boolean;
begin
  Result := gFingerScreen and StatsOpened;
end;


// The results are a page for 1024 x 768. A smaller screen for fingers has them laid out anew
procedure TKMGamePlayInterface.FitResults;
var
  fit: Boolean;
begin
  if not gFingerScreen then Exit;
  fit := StatsOpened and ((Panel_Main.Width < MENU_DESIGN_X) or (Panel_Main.Height < MENU_DESIGN_Y));
  if not fit and not fResultsFit then Exit;
  fResultsFit := fit;
  Panel_Stats.Width := IfThen(fit, Panel_Main.Width, MENU_DESIGN_X);
  Panel_Stats.Height := IfThen(fit, Panel_Main.Height, Min(Panel_Main.Height, MENU_DESIGN_Y));
  Panel_Stats.Left := (Panel_Main.Width - Panel_Stats.Width) div 2;
  Panel_Stats.Top := (Panel_Main.Height - Panel_Stats.Height) div 2;
  Panel_Stats_Background.Left := -Panel_Stats.Left;
  Panel_Stats_Background.Top := -Panel_Stats.Top;
  Panel_Stats_Background.Width := Panel_Main.Width;
  Panel_Stats_Background.Height := Panel_Main.Height;
  if not fit or fGuiGameResultsSP.Visible then
    fGuiGameResultsSP.Fit(IfThen(fit, Panel_Main.Width, 0), Panel_Main.Height);
  if not fit or fGuiGameResultsMP.Visible then
    fGuiGameResultsMP.Fit(IfThen(fit, Panel_Main.Width, 0), Panel_Main.Height);
end;


procedure TKMGamePlayInterface.LayoutFingers;
var
  I, atLeft, step, first: Integer;
  T: TKMTabButtons;

  procedure InStrip(aButton: TKMControl; aIndex: Integer);
  begin
    if fTurned then
    begin
      aButton.Left := Panel_Strip.Left + (STRIP - aButton.Width) div 2;
      aButton.Top := first + aIndex * step;
    end
    else
    begin
      aButton.Left := first + aIndex * step;
      aButton.Top := Panel_Strip.Top + (STRIP - aButton.Height) div 2 + 1;
    end;
    // Those of the strip are placed in it
    if aButton.Parent = Panel_Strip then
    begin
      aButton.Left := aButton.Left - Panel_Strip.Left;
      aButton.Top := aButton.Top - Panel_Strip.Top;
    end;
  end;

  // Others are waited for: its two texts are wider than an upright phone and are broken there
  procedure FitWaiting(aNarrow: Boolean);

    procedure Put(aLabel: TKMLabel; aTop: Integer);
    begin
      // Never broken while it has no width
      if not aNarrow then
        aLabel.WordWrap := False;
      aLabel.Width := IfThen(aNarrow, Panel_Main.Width - 16, 0);
      aLabel.WordWrap := aNarrow;
      aLabel.Left := (Panel_NetWaitMsg.Width - aLabel.Width) div 2;
      aLabel.Top := aTop;
    end;

  begin
    Put(Label_NetWait, IfThen(aNarrow, 66, 77));
    Put(Label_NetDropPlayersDelay, IfThen(aNarrow, 106, 115));
    Panel_NetWaitButtons.Top := IfThen(aNarrow, 150, 140);
    Panel_NetWaitConfirm.Top := IfThen(aNarrow, 190, 180);
  end;

begin
  if not gFingerScreen or (Panel_Strip = nil) then Exit;

  FitWaiting(Panel_Main.Width < 600);
  atLeft := GetToolbarWidth;
  Image_Chat.Left := atLeft;
  Label_ChatUnread.Left := atLeft;
  Image_MPAllies.Left := atLeft;
  Image_MessageLog.Left := atLeft;
  for I := 0 to MAX_VISIBLE_MSGS do
    Image_Message[I].Left := atLeft;
  Panel_MessageLog.Left := atLeft;
  LayoutMessage;
  // The phone's keyboard comes over the lower half of the screen, so the chat is above, clear of the buttons there. So is the
  // list of players, which the signs at the left would cover otherwise
  step := IfThen(fSmall and fTurned, 0, 54);
  fGuiGameChat.Fit(atLeft, step, Min(600, Panel_Main.Width - atLeft),
                   IfThen(step = 0, 168, EnsureRange(Panel_Main.Height * 44 div 100 + 22 - step, 168, 236)));
  fGuiGameAllies.Fit(atLeft, step, Panel_Main.Width - atLeft, Panel_Main.Height - step);

  Panel_Strip.Visible := fSmall;
  if fSmall then
  begin
    if fTurned then
    begin
      Panel_Strip.Left := Panel_Main.Width;
      Panel_Strip.Top := 0;
      Panel_Strip.Width := STRIP;
      Panel_Strip.Height := Panel_Main.Height;
      step := Min(Panel_Main.Height div 6, 60);
      first := (Panel_Main.Height - 6 * step) div 2 + (step - 38) div 2;
    end
    else
    begin
      Panel_Strip.Left := 0;
      Panel_Strip.Top := Panel_Main.Height;
      Panel_Strip.Width := Panel_Main.Width;
      Panel_Strip.Height := STRIP;
      step := Min(Panel_Main.Width div 6, 72);
      first := (Panel_Main.Width - 6 * step) div 2 + (step - 44) div 2;
    end;
    for I := Low(Image_Strip) to High(Image_Strip) do
    begin
      // From right to left, so that boards lie on the ornament; the last one stands past the edge
      Image_Strip[I].Left := I * 190;
      Image_Strip[I].Visible := (I = 0) or (I * 190 < Panel_Strip.Width);
    end;
    for T := tbBuild to tbMenu do
      InStrip(Button_Strip[T], Byte(T));
    InStrip(Button_FingerPause, 4);
    InStrip(Button_FingerSpeed, 5);
    InStrip(Button_FingerSignal, 4);
  end
  else
  begin
    Button_FingerPause.Left := atLeft + 8;
    Button_FingerPause.Top := 8;
    Button_FingerSpeed.Left := atLeft + 60;
    Button_FingerSpeed.Top := 8;
    Button_FingerSignal.Left := Button_FingerPause.Left;
    Button_FingerSignal.Top := Button_FingerPause.Top;
  end;

  // Not side by side: the one is not hit for the other
  Button_FingerDone.Left := Panel_Main.Width - 56 - 12;
  Button_FingerDone.Top := Panel_Main.Height - 48 - 12;
  Button_FingerDrop.Left := Button_FingerDone.Left - 56 - 52;
  Button_FingerDrop.Top := Button_FingerDone.Top;
  Button_FingerArmy.Left := 36;
  Button_FingerArmy.Top := Panel_Main.Height - 42 - 8;

  ShowSidePanel(fPanelOpen);
end;


// A message is as wide as the game's own unless the screen is narrower
procedure TKMGamePlayInterface.LayoutMessage;
const
  HIGH_SMALL = 236;
begin
  Panel_Message.Left := GetToolbarWidth;
  if not fSmall then Exit;
  Panel_Message.Width := Min(600, Panel_Main.Width);
  Panel_Message.Height := HIGH_SMALL;
  Panel_Message.Top := Panel_Main.Height - HIGH_SMALL;
  with Panel_Message.Childs[0] as TKMImage do
  begin
    Width := Panel_Message.Width;
    Height := 300;
    ImageStretch;
  end;
  Label_MessageText.Left := 32;
  Label_MessageText.Top := 44;
  Label_MessageText.Width := Panel_Message.Width - 64;
  Image_MessageClose.Left := Panel_Message.Width - 52;
  Image_MessageClose.Top := 10;
  Button_MessageGoTo.Left := 32;
  Button_MessageGoTo.Top := HIGH_SMALL - 46;
  Button_MessageGoTo.Height := 36;
  Button_MessageDelete.Left := Panel_Message.Width - 32 - 100;
  Button_MessageDelete.Top := HIGH_SMALL - 46;
  Button_MessageDelete.Height := 36;
end;


// On a small screen the side panel comes over the map when it is needed
procedure TKMGamePlayInterface.ShowSidePanel(aShow: Boolean);
var
  all: Boolean;
begin
  fPanelOpen := aShow;
  if not fSmall then
  begin
    if fPanelLess then
    begin
      fPanelLess := False;
      Sidebar_Top.Show;
      MinimapView.Show;
      Panel_Controls.Left := 0;
      Sidebar_Middle.Visible := Panel_Main.Height >= 750;
      Sidebar_Top.Left := 0;
      MinimapView.Left := 10;
    end;
    Exit;
  end;

  fPanelLess := True;
  // Out of sight, not hidden: a control that is shown shows what it is in, and the pages do that all the time
  Panel_Controls.Left := IfThen(aShow, 0, -1000);
  // Without room for one above the other the small map stands beside
  all := Panel_Main.Height >= 560;
  Sidebar_Top.Visible := aShow;
  MinimapView.Visible := aShow;
  Sidebar_Middle.Visible := aShow and (Panel_Main.Height >= 750);
  Sidebar_Top.Left := IfThen(all, 0, 224);
  MinimapView.Left := IfThen(all, 10, 234);
  if not all then
  begin
    Panel_Controls.Top := 0;
    Panel_Controls.Height := Panel_Main.Height;
  end;
end;


procedure TKMGamePlayInterface.StripClick(Sender: TObject);
var
  T: TKMTabButtons;
begin
  for T := tbBuild to tbMenu do
    if Sender = Button_Strip[T] then
    begin
      if fPanelOpen and (fOpenedMenu = T) then
      begin
        ShowSidePanel(False);
        Exit;
      end;
      // The page may be there from before, with a tool that is on
      if (T = tbBuild) and (gCursor.Mode <> cmNone) then
        fGuiGameBuild.NoTool;
      if Button_Main[T].Enabled then
      begin
        SwitchPage(Button_Main[T]);
        ShowSidePanel(True);
      end;
      Exit;
    end;
end;


procedure TKMGamePlayInterface.FingerPauseClick(Sender: TObject);
begin
  HandlePauseKey(gResKeys[kfPause]);
end;


// The next tap on the map, or on the small one, shows the place to the others
procedure TKMGamePlayInterface.FingerSignalClick(Sender: TObject);
begin
  if fPlacingBeacon then
    Beacon_Cancel
  else
  begin
    gCursor.Draft := nil;
    if gCursor.Mode <> cmNone then
      fGuiGameBuild.NoTool;
    HandleMiscKeys(gResKeys[kfBeacon]);
  end;
end;


procedure TKMGamePlayInterface.FingerSpeedClick(Sender: TObject);
const
  KEYS: array [0..3] of TKMKeyFunction = (kfSpeedup2, kfSpeedup3, kfSpeedup4, kfSpeedup1);
var
  now: Single;
  I: Integer;
begin
  // Each press the next of the game's speeds, and from the last one back
  now := gGame.SpeedActual;
  if now < gGameSettings.SpeedMedium then I := 0 else
  if now < gGameSettings.SpeedFast then I := 1 else
  if now < gGameSettings.SpeedVeryFast then I := 2 else
    I := 3;
  HandleSpeedUpKeys(gResKeys[KEYS[I]]);
end;


procedure TKMGamePlayInterface.FingerArmyClick(Sender: TObject);
begin
  ShowSidePanel(not fPanelOpen);
end;


// On a small screen the page of what was chosen by a button opens; soldiers are seen
procedure TKMGamePlayInterface.ShowChosen;
begin
  if fSmall then
    ShowSidePanel((gMySpectator.Selected <> nil) and not (gMySpectator.Selected is TKMUnitGroup));
end;


procedure TKMGamePlayInterface.FingerNextClick(Sender: TObject);
begin
  SelectNextGameObjWSameType;
  ShowChosen;
end;


// What lives of what was remembered
function TKMGamePlayInterface.KeptObject(aId: Integer): TKMHandEntity;
begin
  Result := nil;
  if fSelection[aId] = -1 then Exit;
  Result := gHands.GetUnitByUID(fSelection[aId]);
  if (Result <> nil) and TKMUnit(Result).IsDeadOrDying then Exit(nil);
  if Result <> nil then Exit;
  Result := gHands.GetHouseByUID(fSelection[aId]);
  if (Result <> nil) and TKMHouse(Result).IsDestroyed then Exit(nil);
  if Result <> nil then Exit;
  Result := gHands.GetGroupByUID(fSelection[aId]);
  if (Result <> nil) and TKMUnitGroup(Result).IsDead then Result := nil;
end;


function TKMGamePlayInterface.KeptIcon(aObject: TObject): Word;
begin
  if aObject is TKMUnitGroup then
    Result := gRes.Units[TKMUnitGroup(aObject).UnitType].GUIIcon
  else
  if aObject is TKMUnit then
    Result := gRes.Units[TKMUnit(aObject).UnitType].GUIIcon
  else
  if aObject is TKMHouse then
    Result := gRes.Houses[TKMHouse(aObject).HouseType].GUIIcon
  else
    Result := 0;
end;


// As the key does: once it is chosen, twice it is gone to. The free one remembers what is chosen
procedure TKMGamePlayInterface.FingerKeptClick(Sender: TObject);
var
  id: Integer;
begin
  id := TKMSignButton(Sender).Tag;
  if KeptObject(id) = nil then
    Selection_Assign(id, gMySpectator.Selected)
  else
  begin
    Selection_Select(id);
    ShowChosen;
  end;
end;


// Held it remembers what is chosen instead; with nothing chosen it forgets
procedure TKMGamePlayInterface.FingerKeptHeld(Sender: TObject; const aX, aY: Integer);
begin
  Selection_Assign(TKMSignButton(Sender).Tag, gMySpectator.Selected);
end;


// Those that remember something, and a free one while something is chosen that none of them knows
procedure TKMGamePlayInterface.LayoutKept(aTool, aAsked: Boolean);
var
  I, N, rows, free: Integer;
  kept: TKMHandEntity;
  known, show: Boolean;
begin
  show := (fUIMode in [umSP, umMP]) and not aAsked and gCursor.Fingers and not HasLostMPGame;
  known := (gMySpectator.Selected = nil) or not gMySpectator.IsSelectedMyObj;
  free := -1;
  for I := Low(Button_FingerKept) to High(Button_FingerKept) do
  begin
    kept := KeptObject(I);
    if kept = nil then
    begin
      if free = -1 then free := I;
    end
    else
      known := known or (kept = gMySpectator.Selected);
    Button_FingerKept[I].Visible := show and (kept <> nil);
    Button_FingerKept[I].TexID := KeptIcon(kept);
  end;
  if show and not known and not aTool and (free <> -1) then
    Button_FingerKept[free].Show;

  // Down the right edge, from the top
  rows := Max((Button_FingerDone.Top - 8) div 42, 1);
  N := 0;
  for I := Low(Button_FingerKept) to High(Button_FingerKept) do
    if Button_FingerKept[I].Visible then
    begin
      Button_FingerKept[I].Left := Panel_Main.Width - 44 - 8 - (N div rows) * 48;
      Button_FingerKept[I].Top := 8 + (N mod rows) * 42;
      Inc(N);
    end;

  show := show and not aTool and (gMySpectator.Selected <> nil) and gMySpectator.IsSelectedMyObj;
  if show then
  begin
    if gMySpectator.Selected is TKMUnitGroup then
      show := gHands.GetNextGroupWSameType(TKMUnitGroup(gMySpectator.Selected)) <> nil
    else
    if gMySpectator.Selected is TKMUnit then
      show := gHands.GetNextUnitWSameType(TKMUnit(gMySpectator.Selected)) <> nil
    else
    if gMySpectator.Selected is TKMHouse then
      show := gHands.GetNextHouseWSameType(TKMHouse(gMySpectator.Selected)) <> nil
    else
      show := False;
  end;
  Button_FingerNext.Visible := show;
  Button_FingerNext.TexID := KeptIcon(gMySpectator.Selected);
  Button_FingerNext.Left := Max(GetToolbarWidth, IfThen(fSmall and fPanelOpen, 224, 0)) + 36 + IfThen(Button_FingerArmy.Visible, 56, 0);
  Button_FingerNext.Top := Button_FingerArmy.Top;
  // Beside the open panel of a small screen there is no room for it but above the button that lets go
  if Button_FingerNext.Left + 48 + 12 > Button_FingerDrop.Left then
    Button_FingerNext.Top := Button_FingerDrop.Top - 42 - 16;
end;


// Not where building is held up: the game stands still, or a film of the mission's is running
function TKMGamePlayInterface.FingersBlocked: Boolean;
begin
  Result := (gGame.IsPaused and (fUIMode in [umSP, umMP]) and not DBG_LIVE_GAME_ON_PAUSE)
            or gMySpectator.Hand.InCinematic;
end;


// The part of the map's view that nothing covers
function TKMGamePlayInterface.FreeView: TKMRect;
begin
  Result.Left := Max(GetToolbarWidth, IfThen(fSmall and fPanelOpen, 224, 0)) + 6;
  Result.Top := IfThen(fSmall, 6, 50);
  Result.Right := Panel_Main.Width - 6;
  Result.Bottom := Button_FingerDone.Top - 6;
end;


function TKMGamePlayInterface.ScreenToMap(X, Y: Single): TKMPointF;
begin
  Result.X := fViewport.Position.X + (X - fViewport.ViewRect.Right / 2 - GetToolbarWidth / 2) / CELL_SIZE_PX / fViewport.Zoom;
  Result.Y := fViewport.Position.Y + (Y - fViewport.ViewRect.Bottom / 2) / CELL_SIZE_PX / fViewport.Zoom;
end;


function TKMGamePlayInterface.ScreenToCell(X, Y: Single): TKMPoint;
var
  P: TKMPointF;
begin
  P := ScreenToMap(X, Y);
  P.Y := gTerrain.ConvertCursorToMapCoord(P.X, P.Y);
  Result.X := EnsureRange(Round(P.X + 0.5), 1, gTerrain.MapX - 1);
  Result.Y := EnsureRange(Round(P.Y + 0.5), 1, gTerrain.MapY - 1);
end;


// Where a house planned here would be on the screen: its four by four tiles, the entrance in the lowest row
function TKMGamePlayInterface.PlanOnScreen(const aLoc: TKMPoint): TKMRect;
var
  P: TKMPointF;
  A: TKMPoint;
  tile, offset: Integer;
begin
  P.X := aLoc.X - 0.5;
  P.Y := aLoc.Y - 0.5;
  A := fViewport.MapToScreen(gTerrain.FlatToHeight(P));
  tile := Round(CELL_SIZE_PX * fViewport.Zoom);
  offset := gRes.Houses[TKMHouseType(gCursor.Tag1)].EntranceOffsetX;
  Result.Left := A.X - tile div 2 - (2 + offset) * tile;
  Result.Right := Result.Left + 4 * tile;
  Result.Bottom := A.Y + tile div 2;
  Result.Top := Result.Bottom - 4 * tile;
end;


// How far a plan reaches past the free view
function TKMGamePlayInterface.PlanBeyond(const aPlan: TKMRect): TKMPoint;
var
  free: TKMRect;
begin
  free := FreeView;
  Result := KMPOINT_ZERO;
  if aPlan.Right > free.Right then Result.X := aPlan.Right - free.Right;
  if aPlan.Left - Result.X < free.Left then Result.X := aPlan.Left - free.Left;
  if aPlan.Bottom > free.Bottom then Result.Y := aPlan.Bottom - free.Bottom;
  if aPlan.Top - Result.Y < free.Top then Result.Y := aPlan.Top - free.Top;
  // The entrance is worth more than the roof
  if (aPlan.Bottom - Result.Y) > free.Bottom then Result.Y := aPlan.Bottom - free.Bottom;
end;


// A plan does not stay behind when the map is moved: what is confirmed is always seen
procedure TKMGamePlayInterface.KeepPlanInView;
var
  R, free: TKMRect;
  beyond: TKMPoint;
  tile: Single;

  function Tiles(aPixels: Integer): Integer;
  begin
    Result := Ceil(Abs(aPixels) / tile) * Sign(aPixels);
  end;

begin
  R := PlanOnScreen(fPlan);
  beyond := PlanBeyond(R);
  if (beyond.X = 0) and (beyond.Y = 0) then Exit;
  tile := CELL_SIZE_PX * fViewport.Zoom;
  free := FreeView;
  // Where it hardly fits it does not go back and forth: its entrance is what is kept in view
  fPlan.X := EnsureRange(fPlan.X + Min(-Tiles(beyond.X), Max(Trunc((free.Right - R.Right) / tile), 0)), 1, gTerrain.MapX - 1);
  fPlan.Y := EnsureRange(fPlan.Y + Min(-Tiles(beyond.Y), Max(Trunc((free.Bottom - R.Bottom) / tile), 0)), 1, gTerrain.MapY - 1);
end;


function TKMGamePlayInterface.PlanIsAllowed: Boolean;
begin
  Result := (gMySpectator.Hand.FogOfWar.CheckTileRevelation(fPlan.X, fPlan.Y) > 0)
            and gMySpectator.Hand.CanAddHousePlan(fPlan, TKMHouseType(gCursor.Tag1));
end;


function TKMGamePlayInterface.DraftType: TKMFieldType;
begin
  case gCursor.Mode of
    cmRoad:  Result := ftRoad;
    cmField: Result := ftCorn;
    cmWine:  Result := ftWine;
  else
    Result := ftNone;
  end;
end;


function TKMGamePlayInterface.DraftFind(const aLoc: TKMPoint): Integer;
begin
  for Result := 0 to High(gCursor.Draft) do
    if KMSamePoint(gCursor.Draft[Result].Loc, aLoc) then Exit;
  Result := -1;
end;


// What a stroke does is decided by the tile it begins on, as with the mouse: on a piece it takes pieces
// back, elsewhere it lays them
procedure TKMGamePlayInterface.StrokeBegins(const aLoc: TKMPoint);
begin
  fStrokeBefore := Copy(gCursor.Draft);
  fStrokeAt := fFingersNow;
  fStrokeLast := aLoc;
  if DraftFind(aLoc) <> -1 then
    fStroke := skUndraw
  else
  if (gCursor.Mode <> cmErase) and gMySpectator.Hand.CanRemFakeFieldPlan(aLoc, DraftType) then
    fStroke := skTakeBack
  else
    fStroke := skDraw;
  StrokeTile(aLoc);
end;


procedure TKMGamePlayInterface.StrokeTile(const aLoc: TKMPoint);
var
  I: Integer;
  add, back: Boolean;
begin
  I := DraftFind(aLoc);
  if fStroke = skUndraw then
  begin
    if I <> -1 then
      Delete(gCursor.Draft, I, 1);
    Exit;
  end;
  if (I <> -1) or (gMySpectator.Hand.FogOfWar.CheckTileRevelation(aLoc.X, aLoc.Y) = 0) then Exit;

  back := (gCursor.Mode = cmErase) or (fStroke = skTakeBack);
  if gCursor.Mode = cmErase then
    add := gMySpectator.Hand.Constructions.HousePlanList.HasPlan(aLoc)
           or (gMySpectator.Hand.Constructions.FieldworksList.HasFakeField(aLoc) <> ftNone)
  else
  if back then
    add := gMySpectator.Hand.CanRemFakeFieldPlan(aLoc, DraftType)
  else
    add := gMySpectator.Hand.CanAddFakeFieldPlan(aLoc, DraftType);
  if not add then Exit;

  SetLength(gCursor.Draft, Length(gCursor.Draft) + 1);
  gCursor.Draft[High(gCursor.Draft)].Loc := aLoc;
  gCursor.Draft[High(gCursor.Draft)].Back := back;
end;


// A finger is quicker than the pictures: the tiles between are drawn too, side by side, as people walk
procedure TKMGamePlayInterface.StrokeGoesTo(const aLoc: TKMPoint);
var
  dx, dy: Integer;
begin
  while not KMSamePoint(fStrokeLast, aLoc) do
  begin
    dx := aLoc.X - fStrokeLast.X;
    dy := aLoc.Y - fStrokeLast.Y;
    if Abs(dx) >= Abs(dy) then
      Inc(fStrokeLast.X, Sign(dx))
    else
      Inc(fStrokeLast.Y, Sign(dy));
    StrokeTile(fStrokeLast);
  end;
end;


// Confirmed pieces are laid one with each picture, in the order they were drawn: what the game no longer
// allows by then is left out
procedure TKMGamePlayInterface.LayNext;
var
  P: TKMPoint;
  done: Boolean;
begin
  if FingersBlocked then Exit;
  done := False;
  while (fLay <> nil) and not done do
  begin
    P := fLay[0].Loc;
    if fLay[0].Kind = ftNone then
    begin
      if gMySpectator.Hand.Constructions.HousePlanList.HasPlan(P) then
      begin
        gGame.GameInputProcess.CmdBuild(gicBuildRemoveHousePlan, P);
        done := True;
      end
      else
      if gMySpectator.Hand.Constructions.FieldworksList.HasFakeField(P) <> ftNone then
      begin
        gGame.GameInputProcess.CmdBuild(gicBuildRemoveFieldPlan, P);
        done := True;
      end;
    end
    else
    if (fLay[0].Back and gMySpectator.Hand.CanRemFakeFieldPlan(P, fLay[0].Kind))
    or (not fLay[0].Back and gMySpectator.Hand.CanAddFakeFieldPlan(P, fLay[0].Kind)) then
    begin
      gGame.GameInputProcess.CmdBuild(gicBuildToggleFieldPlan, P, fLay[0].Kind);
      done := True;
    end;
    Delete(fLay, 0, 1);
  end;
end;


procedure TKMGamePlayInterface.FingerDoneClick(Sender: TObject);
var
  I, from: Integer;
begin
  if FingersBlocked then Exit;
  // The button is gone after this: a second tap would land on the map
  BeQuietAt(Button_FingerDone.Left + Button_FingerDone.Width div 2, Button_FingerDone.Top + Button_FingerDone.Height div 2);

  if gCursor.Mode = cmHouses then
  begin
    if not PlanIsAllowed then Exit;
    gGame.GameInputProcess.CmdBuild(gicBuildHousePlan, fPlan, TKMHouseType(gCursor.Tag1));
    // The tool ends, as it does with the mouse when Shift is not held
    if not gMySpectator.Hand.NeedToChooseFirstStorehouseInGame then
      fGuiGameBuild.NoTool;
    Exit;
  end;

  from := Length(fLay);
  SetLength(fLay, from + Length(gCursor.Draft));
  for I := 0 to High(gCursor.Draft) do
  begin
    fLay[from + I].Loc := gCursor.Draft[I].Loc;
    fLay[from + I].Back := gCursor.Draft[I].Back;
    fLay[from + I].Kind := DraftType;
  end;
  gCursor.Draft := nil;
end;


// What is drawn goes first, then the tool, then what is chosen
procedure TKMGamePlayInterface.FingerDropClick(Sender: TObject);
begin
  BeQuietAt(Button_FingerDrop.Left + Button_FingerDrop.Width div 2, Button_FingerDrop.Top + Button_FingerDrop.Height div 2);
  if gCursor.Draft <> nil then
    gCursor.Draft := nil
  else
  if gCursor.Mode <> cmNone then
    fGuiGameBuild.NoTool
  else
    LetGo;
end;


// As one of the four pages does it when it opens: nothing is chosen any more, and nobody is told anything
procedure TKMGamePlayInterface.LetGo;
begin
  fOrderAt := 0;
  gMySpectator.Selected := nil;
  SwitchPage(nil);
  ShowSidePanel(False);
end;


function TKMGamePlayInterface.BesideButton(X, Y: Integer): Boolean;

  function By(aButton: TKMControl): Boolean;
  begin
    Result := aButton.Visible
              and InRange(X, aButton.AbsLeft - BESIDE, aButton.AbsRight + BESIDE)
              and InRange(Y, aButton.AbsTop - BESIDE, aButton.AbsBottom + BESIDE);
  end;

var
  I: Integer;
begin
  Result := By(Button_FingerDone) or By(Button_FingerDrop) or By(Button_FingerArmy) or By(Button_FingerNext)
            or By(Button_FingerPause) or By(Button_FingerSpeed) or By(Button_FingerSignal);
  for I := Low(Button_FingerKept) to High(Button_FingerKept) do
    Result := Result or By(Button_FingerKept[I]);
end;


procedure TKMGamePlayInterface.BeQuietAt(X, Y: Integer);
begin
  fQuietUntil := fFingersNow + QUIET;
  fQuietX := X;
  fQuietY := Y;
end;


function TKMGamePlayInterface.IsQuietAt(X, Y: Integer): Boolean;
begin
  Result := (fFingersNow < fQuietUntil) and (Hypot(X - fQuietX, Y - fQuietY) < SAME_PLACE);
end;


// The mouse's button at a place on the map. The game does with it what it always does
procedure TKMGamePlayInterface.FingerClick(aButton: TMouseButton; X, Y: Integer);
var
  handled: Boolean;
begin
  handled := False;
  MouseMove([], X, Y, handled);
  if fMyControls.CtrlOver <> nil then Exit;
  if aButton = mbLeft then
  begin
    MouseDown(mbLeft, [ssLeft], X, Y);
    MouseUp(mbLeft, [ssLeft], X, Y);
  end
  else
  begin
    MouseDown(mbRight, [ssRight], X, Y);
    MouseUp(mbRight, [ssRight], X, Y);
  end;
end;


// The player's soldiers are chosen and take orders
function TKMGamePlayInterface.HasArmy: Boolean;
begin
  Result := (gMySpectator.Selected is TKMUnitGroup)
            and gMySpectator.IsSelectedMyObj
            and (fUIMode in [umSP, umMP])
            and not HasLostMPGame
            and TKMUnitGroup(gMySpectator.Selected).CanTakePlayerOrders;
end;


function TKMGamePlayInterface.HasFlag: Boolean;
begin
  Result := (gMySpectator.Selected is TKMHouseWFlagPoint)
            and gMySpectator.IsSelectedMyObj
            and (fUIMode in [umSP, umMP])
            and not HasLostMPGame;
end;


// Whom or what a fingertip means: what lies right under it, or else the nearest beside it, soldiers before
// citizens before houses. aX, aY is where the mouse would have to be
function TKMGamePlayInterface.FingerFinds(X, Y: Integer; out aX, aY: Integer): TKMHandEntity;
const
  NOBODY = 1000;
  AROUND: array [0..7] of array [0..1] of Single = (
    (0, -1), (1, 0), (0, 1), (-1, 0), (0.7, -0.7), (0.7, 0.7), (-0.7, 0.7), (-0.7, -0.7));

  function Rank(aEntity: TKMHandEntity): Integer;
  var
    enemy, joins: Boolean;
  begin
    Result := NOBODY;
    if (aEntity = nil) or (aEntity.Owner = -1) then Exit;

    if fGuiGameUnit.JoiningGroups and (gMySpectator.Selected is TKMUnitGroup) then
    begin
      joins := (aEntity is TKMUnitWarrior) and (aEntity.Owner = gMySpectator.HandID)
               and not TKMUnitGroup(gMySpectator.Selected).HasMember(TKMUnitWarrior(aEntity))
               and (UNIT_TO_GROUP_TYPE[TKMUnitWarrior(aEntity).UnitType] = TKMUnitGroup(gMySpectator.Selected).GroupType);
      if joins then
        Result := 0;
      Exit;
    end;

    enemy := HasArmy and (gMySpectator.Hand.Alliances[aEntity.Owner] = atEnemy);
    if not enemy and (aEntity.Owner <> gMySpectator.HandID)
    and not (aEntity.AllowAllyToSelect and (gMySpectator.Hand.Alliances[aEntity.Owner] = atAlly))
    and not (fUIMode in [umReplay, umSpectate]) then Exit;

    if aEntity is TKMUnitWarrior then Result := 0 else
    if aEntity is TKMUnit then Result := 100 else
    if aEntity is TKMHouse then Result := 200;
  end;

  function At(aAtX, aAtY: Integer): TKMHandEntity;
  begin
    UpdateGameCursor(aAtX, aAtY, []);
    Result := gMySpectator.HitTestCursor;
  end;

var
  I, K, best, r, atX, atY: Integer;
  entity: TKMHandEntity;
begin
  aX := X;
  aY := Y;
  Result := At(X, Y);
  if Rank(Result) < NOBODY then Exit;

  Result := nil;
  best := NOBODY;
  for I := 1 to NEAR_STEPS do
    for K := Low(AROUND) to High(AROUND) do
    begin
      atX := X + Round(AROUND[K, 0] * I * NEAR_STEP);
      atY := Y + Round(AROUND[K, 1] * I * NEAR_STEP);
      entity := At(atX, atY);
      r := Rank(entity) + I;
      if r < best then
      begin
        best := r;
        Result := entity;
        aX := atX;
        aY := atY;
      end;
    end;
end;


// Another finger comes down while an order is about to go out. On a button the order goes first, but the one
// that lets go of the soldiers calls it off; on the map it was the beginning of a zoom, or tapped twice, and
// is none
procedure TKMGamePlayInterface.FingerLands(aOnMap: Boolean; X, Y: Integer);
begin
  if fOrderAt = 0 then Exit;
  if not aOnMap then
  begin
    if fMyControls.HitControl(X, Y, True) = Button_FingerDrop then
      fOrderAt := 0
    else
      GiveOrder;
    Exit;
  end;
  fOrderAt := 0;
  if Hypot(X - fOrderX, Y - fOrderY) < SAME_PLACE then
    BeQuietAt(X, Y);
end;


procedure TKMGamePlayInterface.OrderSoon(X, Y: Integer);
begin
  fOrderAt := fFingersNow + WAIT;
  fOrderFrames := 0;
  fOrderX := X;
  fOrderY := Y;
end;


procedure TKMGamePlayInterface.GiveOrder;
begin
  fOrderAt := 0;
  if HasArmy and not FingersBlocked then
    FingerClick(mbRight, fOrderX, fOrderY);
end;


procedure TKMGamePlayInterface.FingerTap(X, Y: Integer);
var
  entity: TKMHandEntity;
  atX, atY, covered: Integer;
begin
  if FingersBlocked or IsQuietAt(X, Y) or BesideButton(X, Y) then Exit;

  case gCursor.Mode of
    cmHouses: begin
                fPlan := ScreenToCell(X, Y);
                KeepPlanInView;
                Exit;
              end;
    cmRoad, cmField, cmWine, cmErase:
              begin
                UpdateGameCursor(X, Y, []);
                // A house asks before it is torn down, in its own page
                if (gCursor.Mode = cmErase) and (gMySpectator.Hand.HousesHitTest(gCursor.Cell.X, gCursor.Cell.Y) <> nil) then
                begin
                  gCursor.Draft := nil;
                  FingerClick(mbLeft, X, Y);
                  ShowSidePanel(True);
                  BeQuietAt(X, Y);
                end
                else
                begin
                  atX := Length(gCursor.Draft);
                  StrokeBegins(gCursor.Cell);
                  if atX = Length(gCursor.Draft) then
                    gSoundPlayer.Play(sfxCantPlace, gCursor.Cell, False, 4);
                end;
                Exit;
              end;
    cmNone:   ;
  else
    Exit;
  end;

  if fPlacingBeacon then
  begin
    FingerClick(mbLeft, X, Y);
    Exit;
  end;

  entity := FingerFinds(X, Y, atX, atY);
  if entity <> nil then
  begin
    if not fGuiGameUnit.JoiningGroups and HasArmy and (gMySpectator.Hand.Alliances[entity.Owner] = atEnemy) then
      OrderSoon(atX, atY)
    else
    begin
      FingerClick(mbLeft, atX, atY);
      // Tapped twice: the soldiers do not walk to where they stand
      BeQuietAt(X, Y);
      if fSmall then
      begin
        ShowSidePanel(not (gMySpectator.Selected is TKMUnitGroup) and (gMySpectator.Selected <> nil));
        // What was tapped is not covered by the panel that comes with it, nor by the small map beside that
        covered := 224 + 40;
        if (Sidebar_Top.Left > 0) and (atY < Sidebar_Top.Height + 60) then
          covered := Sidebar_Top.Left + Sidebar_Top.Width + 40;
        if fPanelOpen and (atX < covered) then
          fViewport.Position := KMPointF(fViewport.Position.X - (covered + (Panel_Main.Width - covered) / 3 - atX) / CELL_SIZE_PX / fViewport.Zoom,
                                         fViewport.Position.Y);
      end;
    end;
    Exit;
  end;

  if fSmall and fPanelOpen then
    ShowSidePanel(False)
  else
    if fGuiGameUnit.JoiningGroups or not HasArmy then Exit;

  if HasArmy and not fGuiGameUnit.JoiningGroups then
    OrderSoon(X, Y);
end;


// Something is held. False if it means nothing here: then it is still a tap or the beginning of a pull
function TKMGamePlayInterface.FingerHold(aPhase: TKMFingerPhase; X, Y: Integer): Boolean;
var
  handled: Boolean;
  atX, atY: Integer;
  entity: TKMHandEntity;
begin
  Result := False;
  handled := False;
  case aPhase of
    fpStart:  begin
                fHeld := hhNothing;
                if FingersBlocked or (gCursor.Mode <> cmNone) or fPlacingBeacon or fGuiGameUnit.JoiningGroups
                or BesideButton(X, Y) then Exit;
                if HasArmy then
                begin
                  fHeld := hhOrder;
                  entity := FingerFinds(X, Y, atX, atY);
                  // On an enemy it attacks, anywhere else it is a goal, also beside one's own people
                  if (entity = nil) or (gMySpectator.Hand.Alliances[entity.Owner] <> atEnemy) then
                  begin
                    atX := X;
                    atY := Y;
                  end;
                  fHeldX := atX;
                  fHeldY := atY;
                  MouseMove([], atX, atY, handled);
                  MouseDown(mbRight, [ssRight], atX, atY);
                end
                else
                if HasFlag then
                begin
                  fHeld := hhFlag;
                  FlagOver(X, Y);
                end;
                Result := fHeld <> hhNothing;
              end;
    fpMove:   if fHeld = hhFlag then
                FlagOver(X, Y)
              else
              if (fHeld = hhOrder) and fSelectingTroopDirection then
                MouseMove([ssRight], X, Y, handled);
    fpEnd:    begin
                if fHeld = hhFlag then
                begin
                  Image_FingerFlag.Hide;
                  if not FingersBlocked then
                    FingerClick(mbRight, X, Y - LIFTED);
                end
                else
                if fHeld = hhOrder then
                begin
                  // Without a direction to choose the finger may have slipped off the enemy
                  if not fSelectingTroopDirection then
                    MouseMove([], fHeldX, fHeldY, handled);
                  MouseUp(mbRight, [ssRight], fHeldX, fHeldY);
                  BeQuietAt(fHeldX, fHeldY);
                end;
                fHeld := hhNothing;
              end;
    fpCancel: begin
                Image_FingerFlag.Hide;
                ReleaseDirectionSelector;
                fHeld := hhNothing;
              end;
  end;
end;


// The flag of the gathering place, its foot above the finger that carries it
procedure TKMGamePlayInterface.FlagOver(X, Y: Integer);
begin
  Image_FingerFlag.Left := X - 18;
  Image_FingerFlag.Top := Y - LIFTED - 68;
  Image_FingerFlag.Show;
end;


procedure TKMGamePlayInterface.FingerPull(aPhase: TKMFingerPhase; X, Y: Integer);
const
  GRIP = 18; // a plan may be taken this far beside it, and below it where the finger was that held it
var
  R: TKMRect;
begin
  case aPhase of
    fpStart:  begin
                fPull := puMap;
                if not FingersBlocked then
                case gCursor.Mode of
                  cmHouses: begin
                              R := PlanOnScreen(fPlan);
                              if InRange(X, R.Left - GRIP, R.Right + GRIP) and InRange(Y, R.Top - GRIP, R.Bottom + LIFTED + 2 * GRIP) then
                              begin
                                fPull := puPlan;
                                // It is lifted above the finger, but not carried away from where it is
                                fGripX := (R.Left + R.Right) div 2 - X;
                                fGripY := Min(R.Bottom - Y, -LIFTED);
                              end;
                            end;
                  cmRoad, cmField, cmWine, cmErase:
                            begin
                              fPull := puStroke;
                              StrokeBegins(ScreenToCell(X, Y));
                            end;
                end;
                if fPull = puMap then
                  FingersView(fpStart, X, Y, 1);
              end;
    fpMove:   case fPull of
                puMap:    FingersView(fpMove, X, Y, 1);
                puPlan:   PlanFollows(X, Y);
                puStroke: StrokeGoesTo(ScreenToCell(X, Y));
              end;
    fpEnd:    fPull := puNothing;
    fpCancel: begin
                // It was the first finger of a zoom
                if (fPull = puStroke) and (fFingersNow - fStrokeAt < STROKE_UNDONE) then
                  gCursor.Draft := fStrokeBefore;
                fPull := puNothing;
              end;
  end;
  fPullX := X;
  fPullY := Y;
end;


// The held plan goes with the finger; past the edge it does not go
procedure TKMGamePlayInterface.PlanFollows(X, Y: Integer);
var
  offset: Integer;
begin
  offset := gRes.Houses[TKMHouseType(gCursor.Tag1)].EntranceOffsetX;
  // From the middle of its lowest edge to the middle of the entrance
  fPlan := ScreenToCell(X + fGripX + offset * CELL_SIZE_PX * fViewport.Zoom + 0.5 * CELL_SIZE_PX * fViewport.Zoom,
                        Y + fGripY - 0.5 * CELL_SIZE_PX * fViewport.Zoom);
  KeepPlanInView;
end;


// The map moves along while something is held at its edge
procedure TKMGamePlayInterface.ScrollAtEdge(aMs: Single);
var
  goX, goY: Single;
  tile, offset: Integer;
  R, free: TKMRect;

  function Pull(aBefore, aAfter: Integer): Single;
  begin
    Result := 0;
    if aBefore > 0 then Result := -Min(aBefore / SCROLL_ZONE, 1);
    if aAfter > 0 then Result := Min(aAfter / SCROLL_ZONE, 1);
  end;

begin
  free := FreeView;
  if fPull = puPlan then
  begin
    // Where the finger would have it
    tile := Round(CELL_SIZE_PX * fViewport.Zoom);
    offset := gRes.Houses[TKMHouseType(gCursor.Tag1)].EntranceOffsetX;
    R.Left := fPullX + fGripX - 2 * tile;
    R.Right := R.Left + 4 * tile;
    R.Bottom := fPullY + fGripY;
    R.Top := R.Bottom - 4 * tile;
    if offset <> 0 then ; // the four by four tiles are the same for all houses
    goX := Pull(free.Left - R.Left, R.Right - free.Right);
    goY := Pull(free.Top - R.Top, R.Bottom - free.Bottom);
  end
  else
  begin
    goX := Pull(free.Left + SCROLL_ZONE - fPullX, fPullX - free.Right + SCROLL_ZONE);
    goY := Pull(SCROLL_ZONE - fPullY, fPullY - Panel_Main.Height + SCROLL_ZONE);
  end;
  if (goX = 0) and (goY = 0) then Exit;

  fViewport.Position := KMPointF(fViewport.Position.X + goX * aMs * SCROLL_SPEED / CELL_SIZE_PX / fViewport.Zoom,
                                 fViewport.Position.Y + goY * aMs * SCROLL_SPEED / CELL_SIZE_PX / fViewport.Zoom);
  if fPull = puPlan then
    PlanFollows(fPullX, fPullY)
  else
    StrokeGoesTo(ScreenToCell(fPullX, fPullY));
end;


// The map stays under the fingers: what was between them stays between them
procedure TKMGamePlayInterface.FingersView(aPhase: TKMFingerPhase; X, Y, aApart: Single);
var
  under: TKMPointF;
begin
  if ZoomChangeBlocked then Exit; // looking around is possible in a pause
  if aPhase = fpStart then
  begin
    fViewHeld := ScreenToMap(X, Y);
    fViewZoom := fViewport.Zoom;
    fViewApart := aApart;
    Exit;
  end;
  if fViewApart <= 0 then Exit;
  if aApart <> fViewApart then
    fViewport.Zoom := fViewZoom * aApart / fViewApart;
  under := ScreenToMap(X, Y);
  fViewport.Position := KMPointF(fViewport.Position.X + fViewHeld.X - under.X, fViewport.Position.Y + fViewHeld.Y - under.Y);
end;


procedure TKMGamePlayInterface.FingersGone;
begin
  fMyControls.MouseMove(-100, -100, []);
  ResetHint;
end;


// Before each picture
procedure TKMGamePlayInterface.FingersFrame(aNow: Double);
var
  ms: Single;
  tool, asked: Boolean;
  I: Integer;
  T: TKMTabButtons;
  R: TKMRect;
  results: TObject;
begin
  if Panel_Strip = nil then Exit;
  results := nil;
  if fGuiGameResultsSP.Visible then
    results := fGuiGameResultsSP;
  if fGuiGameResultsMP.Visible then
    results := fGuiGameResultsMP;
  if fResultsSeen <> results then
  begin
    fResultsSeen := results;
    Resize(gRender.ScreenX, gRender.ScreenY);
  end;
  ms := EnsureRange(aNow - fFrameAt, 0, 100);
  fFrameAt := aNow;

  // A plan or a draft belongs to the tool it was made with. Another tool, another page, or something chosen
  // on the map ends it, and nothing of it is built
  if (gCursor.Mode <> fTool) or ((fTool = cmHouses) and (gCursor.Tag1 <> fToolHouse)) or not gCursor.Fingers then
  begin
    gCursor.Draft := nil;
    fPull := puNothing;
    if fSmall and (gCursor.Mode <> cmNone) and gCursor.Fingers then
      ShowSidePanel(False);
    if (gCursor.Mode = cmHouses) and (fTool <> cmHouses) and gCursor.Fingers then
    begin
      R := FreeView;
      fTool := cmHouses;
      fPlan := ScreenToCell((R.Left + R.Right) / 2, (R.Top + R.Bottom) / 2 + 2 * CELL_SIZE_PX * fViewport.Zoom);
    end;
    fTool := gCursor.Mode;
    fToolHouse := gCursor.Tag1;
  end;

  if (fPull in [puPlan, puStroke]) and not FingersBlocked then
    ScrollAtEdge(ms);

  // A small screen's message stands where they are
  I := Panel_Main.Height - 48 - 12;
  if fSmall and Panel_Message.Visible then
    I := Panel_Message.Top - 48 - 6;
  Button_FingerDone.Top := I;
  Button_FingerDrop.Top := I;

  tool := gCursor.Fingers and (gCursor.Mode in [cmHouses, cmRoad, cmField, cmWine, cmErase]) and not gGameParams.IsReplayOrSpectate;
  if tool and (gCursor.Mode = cmHouses) then
  begin
    KeepPlanInView;
    gCursor.Cell := fPlan;
  end;
  Button_FingerDone.Visible := tool;
  asked := Panel_PlayMore.Visible or Panel_MPPlayMore.Visible or Panel_NetWait.Visible;
  // Joining two groups has a button of its own that calls it off
  if tool then
    Button_FingerDrop.Visible := not gMySpectator.Hand.NeedToChooseFirstStorehouseInGame
  else
    Button_FingerDrop.Visible := gCursor.Fingers and (gMySpectator.Selected <> nil) and not asked and not fGuiGameUnit.JoiningGroups;
  if tool then
    Button_FingerDone.Enabled := not FingersBlocked
                                 and (((gCursor.Mode = cmHouses) and PlanIsAllowed)
                                      or ((gCursor.Mode <> cmHouses) and (gCursor.Draft <> nil)));

  LayNext;

  Inc(fOrderFrames);
  if (fOrderAt > 0) and (aNow >= fOrderAt) and (fOrderFrames >= WAIT_FRAMES) then
    GiveOrder;

  // Buttons
  for T := tbBuild to tbMenu do
    Button_Strip[T].Enabled := Button_Main[T].Enabled and not asked;
  if fSmall and fPanelOpen and (fOpenedMenu = tbNone) and (gMySpectator.Selected = nil) then
    ShowSidePanel(False);
  Button_FingerArmy.Visible := fSmall and (gMySpectator.Selected is TKMUnitGroup) and not fPanelOpen and not tool;
  if Button_FingerArmy.Visible then
    Button_FingerArmy.TexID := gRes.Units[TKMUnitGroup(gMySpectator.Selected).UnitType].GUIIcon;
  // Above an open message
  I := Panel_Main.Height - 42 - 8;
  if fSmall and Panel_Message.Visible then
    I := Panel_Message.Top - 42 - 6;
  Button_FingerArmy.Top := I;
  LayoutKept(tool or fGuiGameUnit.JoiningGroups, asked);
  if gGame.IsPaused then
    Button_FingerPause.Sign := fsGoOn
  else
    Button_FingerPause.Sign := fsPause;
  Button_FingerPause.Visible := not asked and ((fUIMode = umSP) or ((fUIMode = umMP) and SpeedChangeAllowedInMP));
  Button_FingerSpeed.Visible := Button_FingerPause.Visible;
  Button_FingerSignal.Visible := not asked and (fUIMode in [umMP, umSpectate]) and not Button_FingerPause.Visible;
  Button_FingerSignal.Held := fPlacingBeacon;
  Button_FingerSignal.FlagColor := gMySpectator.Hand.FlagColor;
  Button_FingerSpeed.Caption := Label_ClockSpeedActual.Caption;
  if fUIMode = umSP then
  begin
    // The button says it
    Image_Clock.Hide;
    Label_ClockSpeedActual.Hide;
  end;
  Label_Pause2.Visible := not gCursor.Fingers;
  if gCursor.Fingers then
    ResetHint;
end;


// For the checks (KM_SceneHarness, step fingers): what the fingers have made of the game, as JSON, with places
// on the screen where there is something to touch
function TKMGamePlayInterface.FingersTell: string;
var
  I, atX: Integer;
  T: TKMTabButtons;
  R: TKMRect;
  free, P: TKMPoint;
  groups: string;
  G: TKMUnitGroup;

  procedure Add(const aName, aValue: string);
  begin
    Result := Result + ',"' + aName + '":' + aValue;
  end;

  function Pair(X, Y: Integer): string;
  begin
    Result := '[' + IntToStr(X) + ',' + IntToStr(Y) + ']';
  end;

  function Middle(aControl: TKMControl): string;
  begin
    if aControl.Visible then
      Result := Pair(aControl.AbsLeft + aControl.Width div 2, aControl.AbsTop + aControl.Height div 2)
    else
      Result := 'null';
  end;

  function OnScreen(const aAt: TKMPointF): TKMPoint;
  begin
    Result := fViewport.MapToScreen(gTerrain.FlatToHeight(KMPointF(aAt.X - 0.5, aAt.Y - 0.5)));
  end;

begin
  Result := '{"tick":' + IntToStr(gGameParams.Tick);
  Add('size', Pair(Panel_Main.Width, Panel_Main.Height));
  Add('view', Format('[%.3f,%.3f,%.3f]', [fViewport.Position.X, fViewport.Position.Y, fViewport.Zoom]));
  Add('small', IntToStr(Ord(fSmall)));
  Add('panel', IntToStr(Ord(not fSmall or fPanelOpen)));
  Add('controls', Pair(Panel_Controls.AbsLeft, Panel_Controls.AbsTop));
  Add('page', IntToStr(Ord(fOpenedMenu)));
  Add('paused', IntToStr(Ord(gGame.IsPaused)));
  Add('speed', Format('%.1f', [gGame.SpeedActual]));
  Add('tool', IntToStr(Ord(gCursor.Mode)));
  Add('plan', Pair(fPlan.X, fPlan.Y));
  if gCursor.Mode = cmHouses then
  begin
    R := PlanOnScreen(fPlan);
    Add('planAt', Format('[%d,%d,%d,%d]', [R.Left, R.Top, R.Right, R.Bottom]));
    // The nearest place where it would be allowed, as the finger would have to pull the plan
    for I := 0 to 4000 do
    begin
      free.X := fPlan.X + Round(Sqrt(I) / 4 * Cos(I * 2.4));
      free.Y := fPlan.Y + Round(Sqrt(I) / 4 * Sin(I * 2.4));
      if gTerrain.TileInMapCoords(free.X, free.Y)
      and gMySpectator.Hand.CanAddHousePlan(free, TKMHouseType(gCursor.Tag1)) then
      begin
        Add('room', Pair(free.X - fPlan.X, free.Y - fPlan.Y));
        Break;
      end;
    end;
  end;
  Add('draft', IntToStr(Length(gCursor.Draft)));
  Add('laying', IntToStr(Length(fLay)));
  atX := 0;
  with gMySpectator.Hand.Constructions do
  begin
    for I := 0 to HousePlanList.Count - 1 do
      Inc(atX, Ord(HousePlanList.Plans[I].HouseType <> htNone));
    Add('housePlans', IntToStr(atX));
    atX := 0;
    for I := 0 to FieldworksList.Count - 1 do
      Inc(atX, Ord(FieldworksList.Fields[I].FieldType <> ftNone));
    Add('fieldPlans', IntToStr(atX));
  end;
  atX := 0;
  for I := 0 to Alerts.Count - 1 do
    Inc(atX, Ord(Alerts[I].AlertType = atBeacon));
  Add('signals', IntToStr(atX));
  Add('said', IntToStr(Length(gGameApp.Chat.Messages)));
  // The rest is about what only a screen for fingers has
  if not gFingerScreen then Exit(Result + '}');
  Add('done', Middle(Button_FingerDone));
  Add('allowed', IntToStr(Ord(Button_FingerDone.Enabled)));
  Add('drop', Middle(Button_FingerDrop));
  Add('back', Middle(Button_Back));
  Add('pause', Middle(Button_FingerPause));
  Add('faster', Middle(Button_FingerSpeed));
  Add('signal', Middle(Button_FingerSignal));
  Add('signalling', IntToStr(Ord(fPlacingBeacon)));
  Add('chat', Middle(Image_Chat));
  Add('allies', Middle(Image_MPAllies));
  if fGuiGameChat.Visible then
    R := fGuiGameChat.PanelChatRect
  else
  if fGuiGameAllies.Visible then
    R := fGuiGameAllies.Place
  else
    R := KMRECT_ZERO;
  Add('window', Format('[%d,%d,%d,%d]', [R.Left, R.Top, R.Right, R.Bottom]));
  Add('army', Middle(Button_FingerArmy));
  for T := tbBuild to tbMenu do
    if fSmall then
      Add('tab' + IntToStr(Ord(T)), Middle(Button_Strip[T]))
    else
      Add('tab' + IntToStr(Ord(T)), Middle(Button_Main[T]));
  Add('next', Middle(Button_FingerNext));
  groups := '';
  for I := Low(Button_FingerKept) to High(Button_FingerKept) do
    if Button_FingerKept[I].Visible then
    begin
      if groups <> '' then groups := groups + ',';
      groups := groups + '[' + IntToStr(Button_FingerKept[I].AbsLeft + 22) + ',' + IntToStr(Button_FingerKept[I].AbsTop + 19) + ',' + IntToStr(Ord(KeptObject(I) <> nil)) + ']';
    end;
  Add('kept', '[' + groups + ']');
  Add('message', IntToStr(Ord(Panel_Message.Visible)));
  Add('scroll', Middle(Image_Message[0]));
  Add('close', Middle(Image_MessageClose));

  if gMySpectator.Selected = nil then
    Add('selected', '""')
  else
    Add('selected', '"' + gMySpectator.Selected.ClassName + '"');
  if gMySpectator.Selected is TKMUnitGroup then
  begin
    G := TKMUnitGroup(gMySpectator.Selected);
    Add('uid', IntToStr(G.UID));
    Add('order', Format('[%d,%d,%d,%d]', [Ord(G.Order), G.OrderLoc.Loc.X, G.OrderLoc.Loc.Y, Ord(G.OrderLoc.Dir)]));
  end;
  Add('choosing', IntToStr(Ord(fSelectingTroopDirection)));
  if gMySpectator.Selected is TKMHouseWFlagPoint then
    Add('flag', Pair(TKMHouseWFlagPoint(gMySpectator.Selected).FlagPoint.X, TKMHouseWFlagPoint(gMySpectator.Selected).FlagPoint.Y));
  groups := '';
  for I := 0 to gMySpectator.Hand.UnitGroups.Count - 1 do
    if not gMySpectator.Hand.UnitGroups[I].IsDead then
    begin
      P := OnScreen(gMySpectator.Hand.UnitGroups[I].FlagBearer.PositionF);
      if groups <> '' then groups := groups + ',';
      groups := groups + Pair(P.X, P.Y);
    end;
  Add('groups', '[' + groups + ']');
  groups := '';
  for I := 0 to gMySpectator.Hand.UnitGroups.Count - 1 do
    if not gMySpectator.Hand.UnitGroups[I].IsDead then
    begin
      if groups <> '' then groups := groups + ',';
      groups := groups + IntToStr(gMySpectator.Hand.UnitGroups[I].Count);
    end;
  Add('men', '[' + groups + ']');
  groups := '';
  for I := 0 to gMySpectator.Hand.UnitGroups.Count - 1 do
  begin
    G := gMySpectator.Hand.UnitGroups[I];
    if G.IsDead then Continue;
    if groups <> '' then groups := groups + ',';
    groups := groups + Format('[%d,%d,%d,%d]', [Ord(G.Order), G.OrderLoc.Loc.X, G.OrderLoc.Loc.Y, Ord(G.OrderLoc.Dir)]);
  end;
  Add('orders', '[' + groups + ']');
  groups := '';
  for I := 0 to gMySpectator.Hand.Units.Count - 1 do
    if not (gMySpectator.Hand.Units[I] is TKMUnitWarrior) and gMySpectator.Hand.Units[I].Visible and not gMySpectator.Hand.Units[I].IsDeadOrDying then
    begin
      P := OnScreen(gMySpectator.Hand.Units[I].PositionF);
      if groups <> '' then groups := groups + ',';
      groups := groups + Pair(P.X, P.Y);
    end;
  Add('people', '[' + groups + ']');
  groups := '';
  for atX := 0 to gHands.Count - 1 do
    if gMySpectator.Hand.Alliances[atX] = atEnemy then
      for I := 0 to gHands[atX].UnitGroups.Count - 1 do
        if not gHands[atX].UnitGroups[I].IsDead then
        begin
          P := OnScreen(gHands[atX].UnitGroups[I].FlagBearer.PositionF);
          if groups <> '' then groups := groups + ',';
          groups := groups + Pair(P.X, P.Y);
        end;
  Add('enemies', '[' + groups + ']');
  groups := '';
  for I := 0 to gMySpectator.Hand.Houses.Count - 1 do
    if not gMySpectator.Hand.Houses[I].IsDestroyed then
    begin
      P := OnScreen(KMPointF(gMySpectator.Hand.Houses[I].Entrance.X, gMySpectator.Hand.Houses[I].Entrance.Y - 1));
      if groups <> '' then groups := groups + ',';
      groups := groups + '[' + IntToStr(P.X) + ',' + IntToStr(P.Y) + ',"' + gRes.Houses[gMySpectator.Hand.Houses[I].HouseType].HouseName + '"]';
    end;
  Add('houses', '[' + groups + ']');
  Result := Result + '}';
end;
