unit Clipbrd;
{ Stand-in for the LCL's Clipbrd (Docs/WebPort/DESIGN.md 2).
  Used by: KM_ControlsEdit and KM_ControlsMemo (text), KM_TerrainSelection (map-editor
  copy and paste, in a custom format).
  The clipboard lives in memory. The platform layer mirrors text to the system clipboard
  through OnTextChanged and puts pasted text in with AsText. }
{$MODE Delphi}{$H+}

interface

uses
  Classes;

type
  TClipboardFormat = PtrUInt;

  TClipboard = class
  private
    fText: UnicodeString;
    fFormats: array of record Id: TClipboardFormat; Data: TMemoryStream; end;
    function IndexOf(aFormat: TClipboardFormat): Integer;
    procedure SetText(const aValue: UnicodeString);
  public
    OnTextChanged: TNotifyEvent;
    destructor Destroy; override;
    function HasFormat(aFormat: TClipboardFormat): Boolean;
    function SetFormat(aFormat: TClipboardFormat; aStream: TStream): Boolean;
    function GetFormat(aFormat: TClipboardFormat; aStream: TStream): Boolean;
    // Text from the system clipboard, which the platform layer passes in before a paste
    // (kmr_paste); unlike AsText it is not mirrored back
    procedure Receive(const aText: UnicodeString);
    property AsText: UnicodeString read fText write SetText;
  end;

function Clipboard: TClipboard;

implementation

var
  gClipboard: TClipboard;


function Clipboard: TClipboard;
begin
  if gClipboard = nil then
    gClipboard := TClipboard.Create;
  Result := gClipboard;
end;


destructor TClipboard.Destroy;
var
  I: Integer;
begin
  for I := 0 to High(fFormats) do
    fFormats[I].Data.Free;
  inherited;
end;


procedure TClipboard.SetText(const aValue: UnicodeString);
begin
  fText := aValue;
  if Assigned(OnTextChanged) then
    OnTextChanged(Self);
end;


procedure TClipboard.Receive(const aText: UnicodeString);
begin
  fText := aText;
end;


function TClipboard.IndexOf(aFormat: TClipboardFormat): Integer;
begin
  for Result := 0 to High(fFormats) do
    if fFormats[Result].Id = aFormat then
      Exit;
  Result := -1;
end;


function TClipboard.HasFormat(aFormat: TClipboardFormat): Boolean;
begin
  Result := IndexOf(aFormat) >= 0;
end;


function TClipboard.SetFormat(aFormat: TClipboardFormat; aStream: TStream): Boolean;
var
  I: Integer;
begin
  I := IndexOf(aFormat);
  if I < 0 then
  begin
    I := Length(fFormats);
    SetLength(fFormats, I + 1);
    fFormats[I].Id := aFormat;
    fFormats[I].Data := TMemoryStream.Create;
  end;
  fFormats[I].Data.Clear;
  aStream.Position := 0;
  fFormats[I].Data.CopyFrom(aStream, aStream.Size);
  Result := True;
end;


function TClipboard.GetFormat(aFormat: TClipboardFormat; aStream: TStream): Boolean;
var
  I: Integer;
begin
  I := IndexOf(aFormat);
  Result := I >= 0;
  if Result then
  begin
    fFormats[I].Data.Position := 0;
    aStream.CopyFrom(fFormats[I].Data, fFormats[I].Data.Size);
  end;
end;


finalization
  gClipboard.Free;

end.
