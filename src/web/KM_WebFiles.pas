unit KM_WebFiles;
{ The buttons by which saves, replays and maps leave the browser and come in again
  (Docs/WebPort/DESIGN.md 6.5; work package P6.6). The game's lists of them show two: one saves the
  selected entry to a file, the other opens the browser's own file window. What the files may be, and
  where they go, the page checks (web/worker/transfer.ts); afterwards it calls kmr_files_imported, and
  the list that is open has what came in, selected.

  Used where KMR_BROWSER is defined; the desktop has its folders. }
{$I KaM_Remake.inc}
interface
uses
  Classes,
  KM_ControlsBase, KM_Controls, KM_ControlsList;

type
  TKMFileButtons = class(TKMPanel)
  private
    fFolder: string;
    Button_Export: TKMButton;
    Button_Remove: TKMButton;
    procedure RemoveClick(Sender: TObject);
    procedure ExportClick(Sender: TObject);
    procedure ExportAllClick(Sender: TObject);
    procedure ImportClick(Sender: TObject);
  public
    // The two buttons share aWidth; with aAll a third below them saves everything of the player's
    constructor Create(aParent: TKMPanel; aLeft, aTop, aWidth: Integer; aAll: Boolean = False);
    // The same and one that takes the selected entry out again, for what the game cannot delete. They are for
    // the player's own entries alone
    constructor CreateWithRemove(aParent: TKMPanel; aLeft, aTop, aWidth: Integer);
    // The folder of the entry selected in the list, or '' for none
    procedure Select(const aFolder: string);
  end;

  // The player's own music and graphics, which the game has no list of: what there is, and in and out
  TKMOwnFiles = class(TKMPanel)
  private
    fPaths: TStringList;
    ListBox_Own: TKMListBox;
    Button_Remove: TKMButton;
    procedure ListChange(Sender: TObject);
    procedure ImportClick(Sender: TObject);
    procedure RemoveClick(Sender: TObject);
  public
    constructor Create(aParent: TKMPanel; aLeft, aTop, aWidth, aHeight: Integer);
    destructor Destroy; override;
    procedure Refresh;
  end;

implementation
uses
  SysUtils,
  KM_HostAPI, KM_RenderUI, KM_Defaults, KM_ResFonts;

const
  GAP = 10;
  BUTTON_H = 30;
  // Hardcoded, as the other texts of the port: the game's own are translated by others
  TX_OPEN = 'Open from a file';
  TX_REMOVE = 'Remove';


constructor TKMFileButtons.Create(aParent: TKMPanel; aLeft, aTop, aWidth: Integer; aAll: Boolean = False);
  function AddButton(aX, aY, aW: Integer; const aCaption: string; aOnClick: TNotifyEvent): TKMButton;
  begin
    Result := TKMButton.Create(Self, aX, aY, aW, BUTTON_H, aCaption, bsMenu);
    Result.OnClick := aOnClick;
  end;
var
  w: Integer;
begin
  inherited Create(aParent, aLeft, aTop, aWidth, BUTTON_H + Ord(aAll) * (GAP + BUTTON_H));
  Anchors := [anLeft, anBottom];

  w := (aWidth - GAP) div 2;
  Button_Export := AddButton(0, 0, w, 'Save to a file', ExportClick);
  Button_Export.Disable;
  AddButton(w + GAP, 0, w, TX_OPEN, ImportClick);
  if aAll then
    AddButton(0, BUTTON_H + GAP, aWidth, 'Save all to a file', ExportAllClick);
end;


constructor TKMFileButtons.CreateWithRemove(aParent: TKMPanel; aLeft, aTop, aWidth: Integer);
var
  w: Integer;
begin
  w := (aWidth - 2 * GAP) div 3;
  Create(aParent, aLeft, aTop, 2 * w + GAP);
  Width := aWidth;
  Button_Remove := TKMButton.Create(Self, 2 * (w + GAP), 0, w, BUTTON_H, TX_REMOVE, bsMenu);
  Button_Remove.OnClick := RemoveClick;
  Button_Remove.Disable;
end;


procedure TKMFileButtons.Select(const aFolder: string);
begin
  fFolder := aFolder;
  if (Button_Remove <> nil) and (fFolder <> '') and not HostIsOwn(fFolder) then
    fFolder := '';
  Button_Export.Enabled := fFolder <> '';
  if Button_Remove <> nil then
    Button_Remove.Enabled := fFolder <> '';
end;


procedure TKMFileButtons.RemoveClick(Sender: TObject);
begin
  HostRequestRemove(fFolder);
end;


procedure TKMFileButtons.ExportClick(Sender: TObject);
begin
  HostOfferDownload(fFolder);
end;


procedure TKMFileButtons.ExportAllClick(Sender: TObject);
begin
  HostOfferDownload('');
end;


procedure TKMFileButtons.ImportClick(Sender: TObject);
begin
  sys_request_import;
end;


{ TKMOwnFiles }
constructor TKMOwnFiles.Create(aParent: TKMPanel; aLeft, aTop, aWidth, aHeight: Integer);
const
  PAD = 10;
  TITLE_H = 20;
var
  w: Integer;
  button: TKMButton;
begin
  inherited Create(aParent, aLeft, aTop, aWidth, aHeight);

  fPaths := TStringList.Create;

  TKMLabel.Create(Self, 6, 0, aWidth - PAD, TITLE_H, 'Music and graphics:', fntOutline, taLeft);
  TKMBevel.Create(Self, 0, TITLE_H, aWidth, aHeight - TITLE_H);
  ListBox_Own := TKMListBox.Create(Self, PAD, TITLE_H + PAD, aWidth - 2 * PAD, aHeight - TITLE_H - 3 * PAD - BUTTON_H, fntMetal, bsMenu);
  ListBox_Own.OnChange := ListChange;

  w := (aWidth - 3 * PAD) div 3;
  button := TKMButton.Create(Self, PAD, aHeight - PAD - BUTTON_H, 2 * w, BUTTON_H, TX_OPEN, bsMenu);
  button.OnClick := ImportClick;
  Button_Remove := TKMButton.Create(Self, 2 * PAD + 2 * w, aHeight - PAD - BUTTON_H, w, BUTTON_H, TX_REMOVE, bsMenu);
  Button_Remove.OnClick := RemoveClick;
end;


destructor TKMOwnFiles.Destroy;
begin
  fPaths.Free;

  inherited;
end;


procedure TKMOwnFiles.Refresh;

  procedure AddFrom(const aFolder: string; aFolders: Boolean);
  var
    searchRec: TSearchRec;
    path: string;
  begin
    if FindFirst(ExeDir + aFolder + PathDelim + '*', faAnyFile, searchRec) <> 0 then Exit;
    try
      repeat
        path := ExeDir + aFolder + PathDelim + searchRec.Name;
        if (searchRec.Name <> '.') and (searchRec.Name <> '..')
          and ((searchRec.Attr and faDirectory <> 0) = aFolders) and HostIsOwn(path) then
        begin
          fPaths.Add(path);
          ListBox_Own.Add(searchRec.Name);
        end;
      until FindNext(searchRec) <> 0;
    finally
      FindClose(searchRec);
    end;
  end;

begin
  fPaths.Clear;
  ListBox_Own.Clear;
  AddFrom('Music', False);
  AddFrom('Modding graphics', True);
  ListBox_Own.ItemIndex := -1;
  ListChange(nil);
end;


procedure TKMOwnFiles.ListChange(Sender: TObject);
begin
  Button_Remove.Enabled := ListBox_Own.ItemIndex <> -1;
end;


procedure TKMOwnFiles.ImportClick(Sender: TObject);
begin
  sys_request_import;
end;


procedure TKMOwnFiles.RemoveClick(Sender: TObject);
begin
  if ListBox_Own.ItemIndex <> -1 then
    HostRequestRemove(fPaths[ListBox_Own.ItemIndex]);
end;


end.
