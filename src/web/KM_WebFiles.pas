unit KM_WebFiles;
{ The buttons by which saves, replays and maps leave the browser and come in again
  (Docs/WebPort/DESIGN.md 6.5; work package P6.6). The game's lists of them show two: one saves the
  selected entry to a file, the other has the page ask for files. What the files may be, and where
  they go, the page checks (web/worker/transfer.ts); afterwards it calls kmr_files_imported, and the
  list that is open shows what came in.

  Used where KMR_BROWSER is defined; the desktop has its folders. }
{$I KaM_Remake.inc}
interface
uses
  Classes,
  KM_ControlsBase, KM_Controls;

type
  TKMFileButtons = class(TKMPanel)
  private
    fKind: Integer;
    fFolder: string;
    Button_Export: TKMButton;
    Button_Import: TKMButton;
    procedure ExportClick(Sender: TObject);
    procedure ImportClick(Sender: TObject);
  public
    // aKind: a KMR_FILES_ constant. The two buttons share aWidth; with aNote a line below them says
    // where these things are kept
    constructor Create(aParent: TKMPanel; aLeft, aTop, aWidth, aKind: Integer; aNote: Boolean);
    // The folder of the entry selected in the list, or '' for none
    procedure Select(const aFolder: string);
  end;

implementation
uses
  KM_HostAPI, KM_RenderUI, KM_ResFonts;

const
  GAP = 10;
  BUTTON_H = 30;


constructor TKMFileButtons.Create(aParent: TKMPanel; aLeft, aTop, aWidth, aKind: Integer; aNote: Boolean);
const
  NOTE_H = 32;
var
  w: Integer;
  note: TKMLabel;
begin
  inherited Create(aParent, aLeft, aTop, aWidth, BUTTON_H + Ord(aNote) * NOTE_H);
  Anchors := [anLeft, anBottom];
  fKind := aKind;

  w := (aWidth - GAP) div 2;
  Button_Export := TKMButton.Create(Self, 0, 0, w, BUTTON_H, 'Save to a file', bsMenu);
  Button_Export.OnClick := ExportClick;
  Button_Export.Disable;
  Button_Import := TKMButton.Create(Self, w + GAP, 0, w, BUTTON_H, 'Open from a file...', bsMenu);
  Button_Import.OnClick := ImportClick;

  if aNote then
  begin
    note := TKMLabel.Create(Self, 0, BUTTON_H + 5, aWidth, NOTE_H - 5,
                            'Kept in this browser, for this web address only.|To play on elsewhere, take it along as a file.', fntGrey, taCenter);
    note.Hitable := False;
  end;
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


procedure TKMFileButtons.ImportClick(Sender: TObject);
begin
  sys_request_import(fKind);
end;


end.
