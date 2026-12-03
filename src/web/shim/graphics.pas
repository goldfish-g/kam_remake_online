unit Graphics;
{ Stand-in for the LCL's Graphics (Docs/WebPort/DESIGN.md 2).
  Used by: debug and editor exports (KM_ResFonts, KM_ResFontsEdit, KM_ResSpritesEdit) and
  cursor building in KM_System.

  TBitmap is an in-memory 32-bit picture laid out as a Windows DIB (each pixel a Cardinal
  $AARRGGBB, blue in the lowest byte), so code that writes scan lines works unchanged.
  SaveToFile writes a 32-bit BMP. Drawing covers what the game uses: pixels, rectangles and
  fills. Text drawing needs the system's fonts, which a web page cannot rasterise into a
  bitmap this way, so text calls measure 0 and draw nothing; only the font-generation tool
  (KM_ResFontsEdit) uses them. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, Types;

type
  TColor = -$7FFFFFFF - 1..$7FFFFFFF;
  TPixelFormat = (pfDevice, pf1bit, pf4bit, pf8bit, pf15bit, pf16bit, pf24bit, pf32bit, pfCustom);
  TBitmapHandleType = (bmDIB, bmDDB);
  TBrushStyle = (bsSolid, bsClear, bsHorizontal, bsVertical, bsFDiagonal, bsBDiagonal, bsCross, bsDiagCross);
  TFontStyle = (fsBold, fsItalic, fsUnderline, fsStrikeOut);
  TFontStyles = set of TFontStyle;
  TFontQuality = (fqDefault, fqDraft, fqProof, fqNonAntialiased, fqAntialiased, fqCleartype, fqCleartypeNatural);

  TPen = class
  public
    Color: TColor;
    Width: Integer;
    constructor Create;
  end;

  TBrush = class
  public
    Color: TColor;
    Style: TBrushStyle;
    constructor Create;
  end;

  TFont = class
  public
    Name: string;
    Size: Integer;
    Color: TColor;
    Style: TFontStyles;
    Quality: TFontQuality;
  end;

  TBitmap = class;

  TCanvas = class
  private
    fOwner: TBitmap;
    fPen: TPen;
    fBrush: TBrush;
    fFont: TFont;
    function GetPixel(X, Y: Integer): TColor;
    procedure SetPixel(X, Y: Integer; aValue: TColor);
    function GetClipRect: TRect;
  public
    constructor Create(aOwner: TBitmap);
    destructor Destroy; override;
    procedure FillRect(const aRect: TRect);
    procedure Rectangle(X1, Y1, X2, Y2: Integer);
    function TextWidth(const aText: string): Integer;
    function TextHeight(const aText: string): Integer;
    procedure TextRect(const aRect: TRect; X, Y: Integer; const aText: string);
    property Pen: TPen read fPen;
    property Brush: TBrush read fBrush;
    property Font: TFont read fFont;
    property Pixels[X, Y: Integer]: TColor read GetPixel write SetPixel;
    property ClipRect: TRect read GetClipRect;
  end;

  TBitmap = class
  private
    fWidth, fHeight: Integer;
    fData: array of Cardinal;
    fCanvas: TCanvas;
    procedure SetWidth(aValue: Integer);
    procedure SetHeight(aValue: Integer);
    function GetScanLine(aRow: Integer): Pointer;
  public
    PixelFormat: TPixelFormat;
    HandleType: TBitmapHandleType;
    Handle: THandle;
    constructor Create;
    destructor Destroy; override;
    procedure SetSize(aWidth, aHeight: Integer);
    procedure SaveToFile(const aFileName: string);
    property Width: Integer read fWidth write SetWidth;
    property Height: Integer read fHeight write SetHeight;
    property ScanLine[aRow: Integer]: Pointer read GetScanLine;
    property Canvas: TCanvas read fCanvas;
  end;

const
  clBlack = TColor($000000);   clMaroon = TColor($000080); clGreen = TColor($008000);
  clOlive = TColor($008080);   clNavy = TColor($800000);   clPurple = TColor($800080);
  clTeal = TColor($808000);    clGray = TColor($808080);   clSilver = TColor($C0C0C0);
  clRed = TColor($0000FF);     clLime = TColor($00FF00);   clYellow = TColor($00FFFF);
  clBlue = TColor($FF0000);    clFuchsia = TColor($FF00FF); clAqua = TColor($FFFF00);
  clWhite = TColor($FFFFFF);
  clNone = TColor($1FFFFFFF);  clDefault = TColor($20000000);

implementation

uses
  SysUtils;


// TColor is $00BBGGRR; a DIB pixel is $AARRGGBB
function ColorToPixel(aColor: TColor): Cardinal;
begin
  Result := $FF000000 or ((Cardinal(aColor) and $FF) shl 16) or (Cardinal(aColor) and $FF00) or ((Cardinal(aColor) shr 16) and $FF);
end;


function PixelToColor(aPixel: Cardinal): TColor;
begin
  Result := TColor(((aPixel shr 16) and $FF) or (aPixel and $FF00) or ((aPixel and $FF) shl 16));
end;


{ TPen, TBrush }
constructor TPen.Create;
begin
  inherited;
  Color := clBlack;
  Width := 1;
end;


constructor TBrush.Create;
begin
  inherited;
  Color := clWhite;
  Style := bsSolid;
end;


{ TCanvas }
constructor TCanvas.Create(aOwner: TBitmap);
begin
  inherited Create;
  fOwner := aOwner;
  fPen := TPen.Create;
  fBrush := TBrush.Create;
  fFont := TFont.Create;
end;


destructor TCanvas.Destroy;
begin
  fFont.Free;
  fBrush.Free;
  fPen.Free;
  inherited;
end;


function TCanvas.GetPixel(X, Y: Integer): TColor;
begin
  if (X < 0) or (Y < 0) or (X >= fOwner.fWidth) or (Y >= fOwner.fHeight) then
    Exit(clNone);
  Result := PixelToColor(fOwner.fData[Y * fOwner.fWidth + X]);
end;


procedure TCanvas.SetPixel(X, Y: Integer; aValue: TColor);
begin
  if (X < 0) or (Y < 0) or (X >= fOwner.fWidth) or (Y >= fOwner.fHeight) then
    Exit;
  fOwner.fData[Y * fOwner.fWidth + X] := ColorToPixel(aValue);
end;


function TCanvas.GetClipRect: TRect;
begin
  Result := Types.Rect(0, 0, fOwner.fWidth, fOwner.fHeight);
end;


procedure TCanvas.FillRect(const aRect: TRect);
var
  X, Y: Integer;
begin
  if fBrush.Style = bsClear then Exit;
  for Y := aRect.Top to aRect.Bottom - 1 do
    for X := aRect.Left to aRect.Right - 1 do
      SetPixel(X, Y, fBrush.Color);
end;


// As in Windows: the outline is drawn inside X1..X2-1, Y1..Y2-1
procedure TCanvas.Rectangle(X1, Y1, X2, Y2: Integer);
var
  X, Y: Integer;
begin
  FillRect(Types.Rect(X1 + 1, Y1 + 1, X2 - 1, Y2 - 1));
  for X := X1 to X2 - 1 do
  begin
    SetPixel(X, Y1, fPen.Color);
    SetPixel(X, Y2 - 1, fPen.Color);
  end;
  for Y := Y1 to Y2 - 1 do
  begin
    SetPixel(X1, Y, fPen.Color);
    SetPixel(X2 - 1, Y, fPen.Color);
  end;
end;


function TCanvas.TextWidth(const aText: string): Integer;
begin
  Result := 0;
end;


function TCanvas.TextHeight(const aText: string): Integer;
begin
  Result := 0;
end;


procedure TCanvas.TextRect(const aRect: TRect; X, Y: Integer; const aText: string);
begin
end;


{ TBitmap }
constructor TBitmap.Create;
begin
  inherited;
  PixelFormat := pf32bit;
  HandleType := bmDIB;
  fCanvas := TCanvas.Create(Self);
end;


destructor TBitmap.Destroy;
begin
  fCanvas.Free;
  inherited;
end;


procedure TBitmap.SetSize(aWidth, aHeight: Integer);
begin
  fWidth := aWidth;
  fHeight := aHeight;
  SetLength(fData, fWidth * fHeight);
end;


procedure TBitmap.SetWidth(aValue: Integer);
begin
  SetSize(aValue, fHeight);
end;


procedure TBitmap.SetHeight(aValue: Integer);
begin
  SetSize(fWidth, aValue);
end;


function TBitmap.GetScanLine(aRow: Integer): Pointer;
begin
  Result := @fData[aRow * fWidth];
end;


// 32-bit BMP, bottom-up, as Windows writes it
procedure TBitmap.SaveToFile(const aFileName: string);
var
  fs: TFileStream;
  imageSize, Y: Integer;

  procedure W16(aValue: Word); begin fs.WriteBuffer(aValue, 2); end;
  procedure W32(aValue: Cardinal); begin fs.WriteBuffer(aValue, 4); end;

begin
  imageSize := fWidth * fHeight * 4;
  fs := TFileStream.Create(aFileName, fmCreate);
  try
    W16($4D42); W32(14 + 40 + imageSize); W32(0); W32(14 + 40);           // file header
    W32(40); W32(fWidth); W32(fHeight); W16(1); W16(32); W32(0);           // info header
    W32(imageSize); W32(2835); W32(2835); W32(0); W32(0);
    for Y := fHeight - 1 downto 0 do
      if fWidth > 0 then
        fs.WriteBuffer(fData[Y * fWidth], fWidth * 4);
  finally
    fs.Free;
  end;
end;

end.
