{ Part of KM_GUIGameResultsMP for the browser: the results of a game with others, and all the figures of a
  mission, on a phone (Docs/WebPort/DESIGN.md 10). The page is drawn for 1024 x 768. Here the same things are
  put where they are read and hit on a smaller screen: the figures in as many blocks as fit, one after another
  if there are more, and the charts below their lists where it is narrow, beside them where it is wide. }

procedure TKMGameResultsMP.RememberPage;

  procedure Keep(aPanel: TKMPanel);
  var
    I: Integer;
  begin
    for I := 0 to aPanel.ChildCount - 1 do
    begin
      SetLength(fPage, Length(fPage) + 1);
      with fPage[High(fPage)] do
      begin
        Control := aPanel.Childs[I];
        Left := Control.Left;
        Top := Control.Top;
        Width := Control.Width;
        Height := Control.Height;
        if Control is TKMButtonFlat then
          TexOffsetX := TKMButtonFlat(Control).TexOffsetX;
      end;
      if aPanel.Childs[I] is TKMPanel then
        Keep(TKMPanel(aPanel.Childs[I]));
    end;
  end;

  // Of a panel with bars: the names of its columns, which are the labels that wrap
  procedure FindHeads(aPanel: TKMPanel);
  var
    I: Integer;
  begin
    for I := 0 to aPanel.ChildCount - 1 do
      if (aPanel.Childs[I] is TKMLabel) and TKMLabel(aPanel.Childs[I]).WordWrap then
      begin
        SetLength(fHeads, Length(fHeads) + 1);
        fHeads[High(fHeads)] := TKMLabel(aPanel.Childs[I]);
      end;
  end;

var
  I: Integer;
begin
  Keep(Panel_ResultsMP);
  FindHeads(Panel_BarsUpper);
  FindHeads(Panel_BarsLower);
  Assert(Length(fHeads) = STAT_CATEGORY_CNT + 1);
  // The two sections have the players' names each; four blocks need them twice more
  for I := 0 to MAX_HANDS - 1 do
  begin
    fNames[0, I] := Label_ResultsPlayerName1[I];
    fNames[1, I] := Label_ResultsPlayerName2[I];
    fNames[2, I] := TKMLabel.Create(Panel_BarsUpper, 0, 0, 150, 20, '', fntMetal, taLeft);
    fNames[2, I].Hide;
    fNames[3, I] := TKMLabel.Create(Panel_BarsUpper, 0, 0, 150, 20, '', fntMetal, taLeft);
    fNames[3, I].Hide;
  end;
end;


procedure PutAt(aControl: TKMControl; aLeft, aTop, aWidth, aHeight: Integer);
begin
  aControl.Left := aLeft;
  aControl.Top := aTop;
  aControl.Width := aWidth;
  aControl.Height := aHeight;
end;


// The page as it is drawn when aWidth is 0
procedure TKMGameResultsMP.Fit(aWidth, aHeight: Integer);
const
  EDGE = 8;
  GAP = 4;
  ROW = 36;
  FOOT_HIGH = 40;
  SIDE = 176;     // the lists, and what kind of chart
  LIST_HIGH = 150; // the same above a chart
  LINE = 28;      // one kind of chart to choose
var
  wide: Boolean;
  atTop, across, room, columns, cell, count, foot, I: Integer;
  ST: TKMStatType;
  W: TKMWareType;
  cKind: TKMChartArmyKind;
  wType: TKMChartWarriorType;

  // The picture stays at the left end of its button
  procedure PutFlat(aButton: TKMButtonFlat);
  begin
    PutAt(aButton, EDGE + (count mod columns) * (cell + GAP), atTop + (count div columns) * (ROW + GAP), cell, ROW);
    aButton.TexOffsetX := 15 - cell div 2;
    Inc(count);
  end;

  procedure PutFoot(aButton: TKMButton);
  begin
    if not aButton.Visible then Exit;
    PutAt(aButton, EDGE + (count mod columns) * (cell + GAP), foot + (count div columns) * (FOOT_HIGH + GAP), cell, FOOT_HIGH);
    Inc(count);
  end;

  // What kind of chart: its board, its title and the choice, in this order
  procedure PutKind(aPanel: TKMPanel; aRadio: TKMRadioGroup; aLines: Integer);
  begin
    if wide then
      PutAt(aPanel, 0, 0, SIDE, 34 + aLines * LINE)
    else
      PutAt(aPanel, across - SIDE, 0, SIDE, LIST_HIGH);
    PutAt(aPanel.Childs[0], 0, 0, SIDE, aPanel.Height);
    PutAt(aPanel.Childs[1], 5, 8, SIDE - 10, 20);
    PutAt(aRadio, 8, 36, SIDE - 12, aLines * LINE);
  end;

  procedure PutList(aList: TKMColumnBox; aKind: TKMPanel; aItemHeight: Integer);
  begin
    if wide then
      PutAt(aList, 0, aKind.Height + GAP, SIDE, room - aKind.Height - GAP)
    else
      PutAt(aList, 0, 0, across - SIDE - GAP, LIST_HIGH);
    aList.ItemHeight := aItemHeight;
    aList.TopIndex := aList.TopIndex; // with rows of another height it may be too far down
  end;

  procedure PutChart(aChart: TKMChart);
  var
    J, lines: Integer;
  begin
    if wide then
      PutAt(aChart, SIDE, 0, across - SIDE, room)
    else
      PutAt(aChart, 0, LIST_HIGH + GAP, across, room - LIST_HIGH - GAP);
    aChart.LegendWidth := IfThen(aChart.Width < 600, 124, 150);
    // All of its lines have a name beside it, and those of teams their players' names below
    lines := aChart.LineCount;
    for J := 0 to aChart.LineCount - 1 do
      Inc(lines, Length(aChart.Lines[J].TitleDetailed));
    aChart.ItemHeight := EnsureRange((aChart.Height - 56) div Max(lines, 1), 12, 20);
  end;

  procedure PutNoData(aLabel: TKMLabel);
  begin
    aLabel.Left := (across - aLabel.Width) div 2;
    aLabel.Top := room div 2;
  end;

begin
  fFitted := aWidth <> 0;
  if not fFitted then
  begin
    Label_ResultsMP.WordWrap := False;
    for I := 0 to High(fPage) do
      with fPage[I] do
      begin
        PutAt(Control, Left, Top, Width, Height);
        if Control is TKMButtonFlat then
          TKMButtonFlat(Control).TexOffsetX := TexOffsetX
        else
        if Control is TKMChart then
        begin
          TKMChart(Control).LegendWidth := SUBMENU_RIGHT_WIDTH;
          TKMChart(Control).ItemHeight := 20;
        end;
      end;
    if not Button_Back.Visible then
      Button_BackToGame.Left := Button_Back.Left;
    Columnbox_Army.ItemHeight := Min(Columnbox_Army.Height div 13, 33);
    Columnbox_Wares.ItemHeight := Min(Columnbox_Wares.Height div 15, 20);
    Columnbox_WaresGDP.ItemHeight := Columnbox_Wares.ItemHeight;
    for I := 0 to High(fHeads) do
      fHeads[I].Visible := True;
    for I := 0 to MAX_HANDS - 1 do
    begin
      fNames[2, I].Hide;
      fNames[3, I].Hide;
    end;
    if fListToShow[fStatType] <> nil then
      BarsUpdate(fStatType);
    Exit;
  end;

  wide := aWidth >= 640;
  across := aWidth - 2 * EDGE;

  // Its name
  Label_ResultsMP.WordWrap := not wide;
  PutAt(Label_ResultsMP, EDGE, IfThen(aHeight < 560, 6, 14), across, 20);
  atTop := Label_ResultsMP.Top + Label_ResultsMP.TextSize.Y + 8;

  // What there is to see, and of whom
  columns := IfThen(aWidth >= 780, 6, IfThen(wide, 3, 2));
  cell := (across - (columns - 1) * GAP) div columns;
  count := 0;
  PutFlat(Button_Bars);
  PutFlat(Button_Army);
  PutFlat(Button_Economy);
  PutFlat(Button_Wares);
  PutFlat(Button_Players);
  PutFlat(Button_Teams);
  atTop := atTop + ((count + columns - 1) div columns) * (ROW + GAP) + 6;

  // Where to go from here
  count := Ord(Button_Back.Visible) + Ord(Button_BackToGame.Visible);
  columns := IfThen(wide, Max(count, 1), 1);
  cell := (across - (columns - 1) * GAP) div columns;
  foot := aHeight - GAP - ((count + columns - 1) div columns) * (FOOT_HIGH + GAP);
  count := 0;
  PutFoot(Button_Back);
  PutFoot(Button_BackToGame);
  room := foot - 6 - atTop;

  PutAt(Panel_Bars, EDGE, atTop, across, room);
  PutAt(Panel_BarsUpper, 0, 0, across, room);
  PutAt(Panel_BarsLower, 0, 0, across, room);

  PutAt(Panel_ChartsEconomy, EDGE, atTop, across, room);
  PutKind(Panel_ChartEconomy_Type, Radio_ChartEconomyType, 2);
  PutChart(Chart_Players_Citizens);
  PutChart(Chart_Players_Houses);
  PutChart(Chart_Teams_Citizens);
  PutChart(Chart_Teams_Houses);
  PutNoData(Label_NoEconomyData);

  PutAt(Panel_ChartsWares, EDGE, atTop, across, room);
  PutKind(Panel_ChartWare_Type, Radio_ChartWareType, 2);
  PutList(Columnbox_Wares, Panel_ChartWare_Type, 30);
  PutList(Columnbox_WaresGDP, Panel_ChartWare_Type, 30);
  PutNoData(Label_NoWareData);

  PutAt(Panel_ChartsArmy, EDGE, atTop, across, room);
  PutKind(Panel_ChartArmy_Type, Radio_ChartArmyType, 4);
  PutList(Columnbox_Army, Panel_ChartArmy_Type, 33);
  PutNoData(Label_NoArmyData);

  for ST := Low(TKMStatType) to High(TKMStatType) do
  begin
    for W := Low(TKMWareType) to High(TKMWareType) do
      PutChart(Charts_Wares[ST, W]);
    for I := Low(GDPWares) to High(GDPWares) do
      PutChart(Charts_WaresGDP[ST, I]);
    for cKind := Low(TKMChartArmyKind) to High(TKMChartArmyKind) do
      for wType := Low(TKMChartWarriorType) to High(TKMChartWarriorType) do
        PutChart(Charts_Army[ST, cKind, wType].Chart);
  end;

  if fListToShow[fStatType] <> nil then
    BarsUpdate(fStatType);
end;


// The figures: six kinds beside each other or three, in blocks below each other. What has no room comes with the
// button in the corner
procedure TKMGameResultsMP.FitBars;
const
  BETWEEN = 8;
  WORD = 110; // the longest word of the columns' names in English
var
  columns, blocks, players, names, cell, headHigh, rowHigh, onPage, pages, blockHigh, atTop, block, I, K: Integer;
  here: Boolean;
begin
  players := fListToShow[fStatType].Count;
  columns := IfThen(Panel_Bars.Width >= 132 + 6 * (WORD - 10), 6, 3);
  blocks := STAT_CATEGORY_CNT div columns + 1;
  names := IfThen(columns = 6, 132, 92);
  cell := (Panel_Bars.Width - names) div columns;

  headHigh := 0;
  for K := 0 to STAT_CATEGORY_CNT do
  begin
    fHeads[K].Width := Max(cell + 2, WORD + 2);
    headHigh := Max(headHigh, fHeads[K].TextSize.Y);
  end;
  headHigh := Max(headHigh + 2, 36);
  rowHigh := 22;
  onPage := EnsureRange((Panel_Bars.Height + BETWEEN) div (headHigh + players * rowHigh + BETWEEN), 1, blocks);
  if players > 0 then
    rowHigh := EnsureRange((Panel_Bars.Height - headHigh) div players, 13, rowHigh);
  blockHigh := headHigh + players * rowHigh;
  blockHigh := blockHigh + EnsureRange((Panel_Bars.Height - onPage * blockHigh) div onPage, 0, 28);
  pages := (blocks + onPage - 1) div onPage;
  if fBarsAt >= pages then
    fBarsAt := 0;

  Panel_BarsUpper.DoSetVisible;
  Panel_BarsLower.DoSetVisible;
  for K := 0 to STAT_CATEGORY_CNT do
  begin
    block := K div columns;
    here := block div onPage = fBarsAt;
    atTop := (block mod onPage) * blockHigh;
    PutAt(fHeads[K], names + (K mod columns) * cell - 2 + (cell - fHeads[K].Width) div 2, atTop, fHeads[K].Width, headHigh);
    fHeads[K].Visible := here;
    for I := 0 to players - 1 do
    begin
      PutAt(Bar_Results[I, K], names + (K mod columns) * cell, atTop + headHigh + I * rowHigh, cell - 4, rowHigh - 1);
      Bar_Results[I, K].TextYOffset := -3;
      Bar_Results[I, K].Visible := here;
      PutAt(Image_ResultsRosette[I, K], Bar_Results[I, K].Left + 3, Bar_Results[I, K].Top + (rowHigh - 17) div 2, 16, 16);
      if not here then
        Image_ResultsRosette[I, K].Hide;
    end;
  end;
  for block := 0 to High(fNames) do
    for I := 0 to MAX_HANDS - 1 do
    begin
      fNames[block, I].Visible := (block < blocks) and (block div onPage = fBarsAt) and (I < players);
      if I >= players then Continue;
      fNames[block, I].Caption := fNamesToShow[fStatType, I];
      fNames[block, I].FontColor := FlagColorToTextColor(fColorsToShow[fStatType, I]);
      PutAt(fNames[block, I], 0, (block mod onPage) * blockHigh + headHigh + I * rowHigh + (rowHigh - 16) div 2, names - 4, 20);
    end;

  PutAt(Button_SwitchBars, 0, 0, names - 8, 32);
  Button_SwitchBars.Visible := pages > 1;
  Button_SwitchBars.Caption := IfThen(fBarsAt < pages - 1, '>>', '<<');
end;
