unit KM_GUIMenuMain;
{$I KaM_Remake.inc}
interface
uses
  Math, SysUtils,
  KM_Controls, KM_ControlsBase, KM_ControlsEdit,
  KM_Pics, KM_InterfaceDefaults, KM_InterfaceTypes;


type
  TKMMenuMain = class(TKMMenuPageCommon)
  private
    fOnPageChange: TKMMenuChangeEventText;
    procedure ButtonClick(Sender: TObject);
    {$IFDEF KMR_BROWSER}
    procedure SourceClick(Sender: TObject);
    {$ENDIF}
  protected
    Panel_MainMenu: TKMPanel;
    Panel_MMButtons: TKMPanel;
    Button_MM_SinglePlayer: TKMButton;
    Button_MM_MultiPlayer: TKMButton;
    Button_MM_MapEd: TKMButton;
    Button_MM_Replays: TKMButton;
    Button_MM_Options: TKMButton;
    Button_MM_Credits: TKMButton;
    Button_MM_Quit: TKMButton;
  public
    constructor Create(aParent: TKMPanel; aOnPageChange: TKMMenuChangeEventText);
    procedure Show;
  end;


implementation
uses
  {$IFDEF KMR_BROWSER} KM_HostAPI, KM_HostNet, {$ENDIF}
  KM_Main,
  KM_GameApp,
  KM_ResTexts, KM_ResFonts, KM_ResTypes,
  KM_RenderUI;


{ TKMMenuMain }
{$IFDEF KMR_BROWSER}
// Who plays over a network is offered the source of what runs (LICENSE.txt, 13). The page knows the address:
// the build has put its own revision into it
procedure TKMMenuMain.SourceClick(Sender: TObject);
begin
  HostOpenURL('source');
end;
{$ENDIF}


constructor TKMMenuMain.Create(aParent: TKMPanel; aOnPageChange: TKMMenuChangeEventText);
begin
  inherited Create(gpMainMenu);

  fOnPageChange := aOnPageChange;

  //Without anchors this page is centered on resize
  Panel_MainMenu := TKMPanel.Create(aParent, 0, 0, aParent.Width, aParent.Height);
  Panel_MainMenu.AnchorsCenter;
    TKMImage.Create(Panel_MainMenu, 300, 120, 423, 164, 4, rxGuiMain);
    TKMLabel.Create(Panel_MainMenu, 512, 300, 'Remake', fntMetal, taCenter);

    with TKMImage.Create(Panel_MainMenu,  50, 220, Round(218*1.3), Round(291*1.3), 5, rxGuiMain) do
      ImageStretch;
    with TKMImage.Create(Panel_MainMenu, 705, 220, Round(207*1.3), Round(295*1.3), 6, rxGuiMain) do
      ImageStretch;

    Panel_MMButtons := TKMPanel.Create(Panel_MainMenu, 337, 340, 350, 400);
      Button_MM_SinglePlayer := TKMButton.Create(Panel_MMButtons,0,  0,350,30,gResTexts[TX_MENU_SINGLEPLAYER],bsMenu);
      Button_MM_MultiPlayer  := TKMButton.Create(Panel_MMButtons,0, 40,350,30,gResTexts[TX_MENU_MULTIPLAYER],bsMenu);
      Button_MM_MapEd        := TKMButton.Create(Panel_MMButtons,0, 80,350,30,gResTexts[TX_MENU_MAP_EDITOR],bsMenu);
      Button_MM_Replays      := TKMButton.Create(Panel_MMButtons,0,120,350,30,gResTexts[TX_MENU_REPLAYS],bsMenu);
      Button_MM_Options      := TKMButton.Create(Panel_MMButtons,0,160,350,30,gResTexts[TX_MENU_OPTIONS],bsMenu);
      Button_MM_Credits      := TKMButton.Create(Panel_MMButtons,0,200,350,30,gResTexts[TX_MENU_CREDITS],bsMenu);
      Button_MM_Quit         := TKMButton.Create(Panel_MMButtons,0,290,350,30,gResTexts[TX_MENU_QUIT],bsMenu);
      Button_MM_SinglePlayer.OnClick := ButtonClick;
      Button_MM_MultiPlayer.OnClick  := ButtonClick;
      Button_MM_MapEd.OnClick        := ButtonClick;
      Button_MM_Replays.OnClick      := ButtonClick;
      Button_MM_Options.OnClick      := ButtonClick;
      Button_MM_Credits.OnClick      := ButtonClick;
      Button_MM_Quit.OnClick         := ButtonClick;

      {$IFDEF KMR_BROWSER}
      // A page cannot close its own tab, and there is multiplayer only where the site has a relay
      Button_MM_Quit.Hide;
      with TKMLabel.Create(Panel_MMButtons, 0, 290, 350, 30, '[$F8A070]Source code (AGPL)[]', fntMetal, taCenter) do
      begin
        TextVAlign := tvaMiddle;
        OnClick := SourceClick;
      end;
      if not net_available then
      begin
        Button_MM_MultiPlayer.Hide;
        Button_MM_MapEd.Top   := 40;
        Button_MM_Replays.Top := 80;
        Button_MM_Options.Top := 120;
        Button_MM_Credits.Top := 160;
      end;
      {$ENDIF}
end;


procedure TKMMenuMain.ButtonClick(Sender: TObject);
begin
  if Sender = Button_MM_SinglePlayer then
    fOnPageChange(gpSinglePlayer);

  if Sender = Button_MM_MultiPlayer then
  begin
    if gMain.LockMutex then
    begin
      if not gGameApp.CheckDATConsistency then
      begin
        fOnPageChange(gpError, gResTexts[TX_ERROR_MODS]);
        gMain.UnlockMutex;
      end
      else
        fOnPageChange(gpMultiplayer);
    end
    else
      fOnPageChange(gpError, gResTexts[TX_MULTIPLE_INSTANCES]);
  end;

  if Sender = Button_MM_MapEd then
    fOnPageChange(gpMapEditor);

  if Sender = Button_MM_Replays then
    fOnPageChange(gpReplays);

  if Sender = Button_MM_Options then
    fOnPageChange(gpOptions);

  if Sender = Button_MM_Credits then
    fOnPageChange(gpCredits);

  if Sender = Button_MM_Quit then
    gMain.Stop(Self);
end;


procedure TKMMenuMain.Show;
begin
  Panel_MainMenu.Show;
end;


end.
