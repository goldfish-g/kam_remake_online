{ Part of KM_GUIGameResultsSP for the browser: the results on a phone (Docs/WebPort/DESIGN.md 10). The
  page is drawn for 1024 x 768. Here the same things are put where they are read and hit on a smaller
  screen: beside each other where it is wide, and in turns, figures or a chart, where it is narrow. }

procedure TKMGameResultsSP.RememberPage;

  procedure Keep(aControl: TKMControl);
  begin
    SetLength(fPage, Length(fPage) + 1);
    with fPage[High(fPage)] do
    begin
      Control := aControl;
      Left := aControl.Left;
      Top := aControl.Top;
      Width := aControl.Width;
      Height := aControl.Height;
    end;
  end;

begin
  Button_Figures := TKMButtonFlat.Create(Panel_StatsCharts, 0, 0, 208, 20, 441, rxGui);
  Button_Figures.Caption := gResTexts[TX_MENU_TAB_STATISTICS];
  Button_Figures.TexOffsetY := 7;
  Button_Figures.CapOffsetY := -11;
  Button_Figures.OnClick := GraphToggle;
  Button_Figures.Hide;

  Keep(Label_Results);
  Keep(Panel_Stats);
  Keep(Panel_StatsCharts);
  Keep(Button_ResultsArmy);
  Keep(Button_ResultsCitizens);
  Keep(Button_ResultsHouses);
  Keep(Button_ResultsWares);
  Keep(Button_MoreStats);
  Keep(Chart_Army);
  Keep(Chart_Citizens);
  Keep(Chart_Houses);
  Keep(Chart_Wares);
  Keep(Button_ContinueCampaign);
  Keep(Button_Restart);
  Keep(Button_Back);
end;


// The page as it is drawn when aWidth is 0
procedure TKMGameResultsSP.Fit(aWidth, aHeight: Integer);
const
  FIGURES_HIGH = 374;  // the figures without the edge of their board
  ROW = 36;
  FOOT_HIGH = 40;
  GAP = 4;
var
  wide, low: Boolean;
  atLeft, atTop, across, columns, cell, count, foot, I: Integer;

  procedure Put(aControl: TKMControl; aLeft, aTop, aToWidth, aToHeight: Integer);
  begin
    aControl.Left := aLeft;
    aControl.Top := aTop;
    aControl.Width := aToWidth;
    aControl.Height := aToHeight;
  end;

  // The picture stays at the left end of its button, 13 pixels in
  procedure PutFlat(aButton: TKMButtonFlat);
  begin
    Put(aButton, (count mod columns) * (cell + GAP), (count div columns) * (ROW + GAP), cell, ROW);
    aButton.TexOffsetX := 15 - cell div 2;
    Inc(count);
  end;

  procedure PutChart(aChart: TKMChart);
  begin
    Put(aChart, 0, atTop, across, foot - Panel_StatsCharts.Top - atTop - 8);
    aChart.LegendWidth := IfThen(across < 600, 120, 150);
    // All of its lines have a name beside it
    aChart.ItemHeight := EnsureRange((aChart.Height - 26) div Max(aChart.LineCount, 1), 12, 20);
  end;

  procedure PutFoot(aButton: TKMButton);
  begin
    if not aButton.Visible then Exit;
    Put(aButton, atLeft + (count mod columns) * (cell + GAP), foot + (count div columns) * (FOOT_HIGH + GAP), cell, FOOT_HIGH);
    Inc(count);
  end;

begin
  if aWidth = 0 then
  begin
    fNarrow := False;
    for I := 0 to High(fPage) do
      with fPage[I] do
        Put(Control, Left, Top, Width, Height);
    Label_Results.WordWrap := False;
    Button_ResultsArmy.TexOffsetX := -91;
    Button_ResultsCitizens.TexOffsetX := -92;
    Button_ResultsHouses.TexOffsetX := -93;
    Button_ResultsWares.TexOffsetX := -93;
    Button_MoreStats.TexOffsetX := -Button_MoreStats.Width div 2 + 14;
    Button_Figures.Hide;
    GraphToggle(Button_ResultsArmy);
    Exit;
  end;

  wide := aWidth >= 760;
  low := aHeight < 560;
  atLeft := IfThen(wide, 402, 8);
  across := aWidth - atLeft - 8;

  // Its name
  Label_Results.WordWrap := not wide;
  if low then
    Put(Label_Results, atLeft, 8, across, 20)
  else
    Put(Label_Results, 8, 14, aWidth - 16, 20);
  Panel_StatsCharts.Left := atLeft;
  Panel_StatsCharts.Top := IfThen(low, 34, IfThen(wide, 46, 54));
  Panel_StatsCharts.Width := across;
  Panel_StatsCharts.Height := aHeight - Panel_StatsCharts.Top;

  // What there is to see
  columns := IfThen(low, 3, 2);
  cell := (across - (columns - 1) * GAP) div columns;
  count := 0;
  Button_Figures.Visible := not wide;
  if not wide then
    PutFlat(Button_Figures);
  PutFlat(Button_ResultsArmy);
  PutFlat(Button_ResultsCitizens);
  PutFlat(Button_ResultsHouses);
  PutFlat(Button_ResultsWares);
  PutFlat(Button_MoreStats);
  atTop := ((count + columns - 1) div columns) * (ROW + GAP) + 6;

  // The figures
  Panel_Stats.Left := IfThen(wide, 20, (aWidth - 360) div 2);
  if low then
    Panel_Stats.Top := (aHeight - FIGURES_HIGH) div 2
  else
    Panel_Stats.Top := IfThen(wide, 56, Panel_StatsCharts.Top + atTop + 10);

  // Where to go from here: below each other where there is room, the figures being the tallest
  count := Ord(Button_ContinueCampaign.Visible) + Ord(Button_Restart.Visible) + Ord(Button_Back.Visible);
  columns := 1;
  if wide then
    columns := count
  else
  if Panel_Stats.Top + FIGURES_HIGH + 15 + count * (FOOT_HIGH + GAP) + 4 > aHeight then
    columns := 2;
  if wide and not low then
  begin
    atLeft := 8;
    across := aWidth - 16;
  end;
  cell := (across - (columns - 1) * GAP) div columns;
  foot := aHeight - 4 - ((count + columns - 1) div columns) * (FOOT_HIGH + GAP);
  count := 0;
  PutFoot(Button_ContinueCampaign);
  PutFoot(Button_Restart);
  PutFoot(Button_Back);

  across := Panel_StatsCharts.Width;
  PutChart(Chart_Army);
  PutChart(Chart_Citizens);
  PutChart(Chart_Houses);
  PutChart(Chart_Wares);

  if fNarrow <> not wide then
  begin
    fNarrow := not wide;
    if fNarrow then
      GraphToggle(Button_Figures)
    else
      GraphToggle(Button_ResultsArmy);
  end;
end;
