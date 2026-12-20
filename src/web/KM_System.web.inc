{ Web build of KM_System (Docs/WebPort/DESIGN.md 1.4 and 3.3; work package P3.6).
  Cursors are built from the same sprites with the same hotspots as in the desktop build,
  but handed to the platform layer as RGBA pixels instead of being turned into Windows
  icons: OnDefineCursor receives each image once, OnSetCursor each change. Alpha is all or
  nothing, as in the original. Window flashing has no web equivalent, as it already had
  none in the Lazarus build. }

interface

uses
  LCLType,
  KM_ResSprites, KM_ResTypes,
  KM_Defaults;

type
  TKMCursorDefineEvent = procedure(aId, aWidth, aHeight, aHotX, aHotY: Integer; const aPixels: array of Cardinal);
  TKMCursorSetEvent = procedure(aId: Integer);

  // System related features are encapsulated in this class
  TKMSystem = class
  private
    function GetCursor: TKMCursorImageType;
    procedure SetCursor(Value: TKMCursorImageType);
  public
    constructor Create(aFormMainHandle: HWND);

    property Cursor: TKMCursorImageType read GetCursor write SetCursor;

    procedure MakeCursors(aSprites: TKMSpritePack);

    procedure FlashingStart;
    procedure FlashingStop;
  end;


var
  gSystem: TKMSystem;

  // Set by the platform layer; pixels are RGBA bytes (red first)
  OnDefineCursor: TKMCursorDefineEvent;
  OnSetCursor: TKMCursorSetEvent;


implementation
uses
  SysUtils, Math,
  Forms;

const
  // Screen.Cursors[0] is used by System default cursor
  CURSOR_CNT_OFFSET = 1;


{ TKMSystem }
constructor TKMSystem.Create(aFormMainHandle: HWND);
begin
  inherited Create;
end;


function TKMSystem.GetCursor: TKMCursorImageType;
begin
  if InRange(Screen.Cursor - CURSOR_CNT_OFFSET, Ord(Low(TKMCursorImageType)), Ord(High(TKMCursorImageType))) then
    Result := TKMCursorImageType(Screen.Cursor - CURSOR_CNT_OFFSET)
  else
    Result := kmcDefault;
end;


procedure TKMSystem.SetCursor(Value: TKMCursorImageType);
begin
  if SKIP_LOADING_CURSOR then Exit;
  // The game sets the cursor on nearly every pointer move; the host hears only of changes
  if Screen.Cursor = Ord(Value) + CURSOR_CNT_OFFSET then Exit;
  Screen.Cursor := Ord(Value) + CURSOR_CNT_OFFSET;
  if Assigned(OnSetCursor) then
    OnSetCursor(Ord(Value) + CURSOR_CNT_OFFSET);
end;


procedure TKMSystem.MakeCursors(aSprites: TKMSpritePack);
const
  SF = 17; //Full width/height of a scroll cursor
  SH = 8; //Half width/height of a scroll cursor
  // Measured manually (same as the desktop build)
  CURSOR_OFFSET_X: array [TKMCursorImageType] of Integer = (0,0,20, 0, 0,-8, 9,0, 1,1,1,0,-1,-1,-1,0, SH,SF,SF,SF,SH, 0, 0,0, 0,0,0,27,0);
  CURSOR_OFFSET_Y: array [TKMCursorImageType] of Integer = (0,9,10,18,20,44,13,0,-1,0,1,1, 1, 0,-1,0, 0 ,0 ,SH,SF,SF,SF,SH,0,28,0,0,28,0);
var
  C: TKMCursorImageType;
  sx, sy, x, y, hotX, hotY: Integer;
  src: Cardinal;
  pixels: array of Cardinal;
  rxData: PRXData;
begin
  if SKIP_RENDER or not Assigned(OnDefineCursor) then Exit;

  rxData := @aSprites.RXData; // Store pointer to record instead of duplicating it

  for C := Low(TKMCursorImageType) to kmcPaintBucket do
  begin
    // Special case for invisible cursor
    if C = kmcInvisible then
    begin
      sx := 1; sy := 1;
      SetLength(pixels, 1);
      pixels[0] := 0;
      hotX := 0;
      hotY := 0;
    end
    else
    begin
      // Just skip missing cursor, do not crash the game
      if CURSOR_SPRITE_INDEX[C] >= Length(rxData.Size) then
        Continue;

      sx := rxData.Size[CURSOR_SPRITE_INDEX[C]].X;
      sy := rxData.Size[CURSOR_SPRITE_INDEX[C]].Y;
      SetLength(pixels, sx * sy);
      for y := 0 to sy - 1 do
      for x := 0 to sx - 1 do
      begin
        src := rxData.RGBA[CURSOR_SPRITE_INDEX[C], y*sx + x];
        if src and $FF000000 = 0 then
          pixels[y*sx + x] := src and $FFFFFF
        else
          pixels[y*sx + x] := src or $FF000000;
      end;
      //Load hotspot offsets from RX file, adding the manual offsets (normally 0)
      hotX := Max(-rxData.Pivot[CURSOR_SPRITE_INDEX[C]].x + CURSOR_OFFSET_X[C], 0);
      hotY := Max(-rxData.Pivot[CURSOR_SPRITE_INDEX[C]].y + CURSOR_OFFSET_Y[C], 0);
    end;

    OnDefineCursor(Byte(C) + CURSOR_CNT_OFFSET, sx, sy, hotX, hotY, pixels);
  end;
end;


procedure TKMSystem.FlashingStart;
begin
end;


procedure TKMSystem.FlashingStop;
begin
end;

