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
  KM_ControlsBase, KM_Controls;

type
  TKMFileButtons = class(TKMPanel)
  private
    fFolder: string;
    Button_Export: TKMButton;
    procedure ExportClick(Sender: TObject);
    procedure ExportAllClick(Sender: TObject);
    procedure ImportClick(Sender: TObject);
  public
    // The two buttons share aWidth; with aAll a third below them saves everything of the player's
    constructor Create(aParent: TKMPanel; aLeft, aTop, aWidth: Integer; aAll: Boolean = False);
    // The folder of the entry selected in the list, or '' for none
    procedure Select(const aFolder: string);
  end;

implementation
uses
  KM_HostAPI, KM_RenderUI;

const
  GAP = 10;
  BUTTON_H = 30;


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
  AddButton(w + GAP, 0, w, 'Open from a file', ImportClick);
  if aAll then
    AddButton(0, BUTTON_H + GAP, aWidth, 'Save all to a file', ExportAllClick);
end;


procedure TKMFileButtons.Select(const aFolder: string);
begin
  fFolder := aFolder;
  Button_Export.Enabled := fFolder <> '';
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


end.
