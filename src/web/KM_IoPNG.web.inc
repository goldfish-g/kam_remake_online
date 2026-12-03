{ Web build of KM_IoPNG (Docs/WebPort/DESIGN.md 1.4; work package P1.8).
  Uses Free Pascal's own image package instead of BGRABitmap, which the web build does not
  carry; trial T1 checked it on WebAssembly. Pixel layout as in the other branches: red in
  the low byte, alpha in the high byte. Saved files keep their alpha channel, as in the
  Delphi build (the Lazarus branch saved everything opaque). }

interface

uses
  KM_CommonTypes;

  procedure SaveToPng(aWidth, aHeight: Word; const aPixelData: TKMCardinalArray; const aFilename: UnicodeString);
  procedure LoadFromPng(const aFile: UnicodeString; var aWidth, aHeight: Word; var aPixelData: TKMCardinalArray);

implementation

uses
  SysUtils, FPImage, FPReadPNG, FPWritePNG;


procedure SaveToPng(aWidth, aHeight: Word; const aPixelData: TKMCardinalArray; const aFilename: UnicodeString);
var
  img: TFPMemoryImage;
  writer: TFPWriterPNG;
  I, K: Integer;
  T: Cardinal;
  c: TFPColor;
begin
  ForceDirectories(ExtractFilePath(aFilename));

  img := TFPMemoryImage.Create(aWidth, aHeight);
  writer := TFPWriterPNG.Create;
  try
    for I := 0 to aHeight - 1 do
    for K := 0 to aWidth - 1 do
    begin
      T := aPixelData[I * aWidth + K];
      // 8-bit channel v becomes 16-bit v * 257, exactly reversible
      c.Red   := (T         and $FF) * 257;
      c.Green := (T shr 8   and $FF) * 257;
      c.Blue  := (T shr 16  and $FF) * 257;
      c.Alpha := (T shr 24  and $FF) * 257;
      img.Colors[K, I] := c;
    end;

    writer.UseAlpha := True;
    writer.WordSized := False;
    img.SaveToFile(aFilename, writer);
  finally
    writer.Free;
    img.Free;
  end;
end;


procedure LoadFromPng(const aFile: UnicodeString; var aWidth, aHeight: Word; var aPixelData: TKMCardinalArray);
var
  img: TFPMemoryImage;
  reader: TFPReaderPNG;
  I, K: Integer;
  c: TFPColor;
begin
  img := TFPMemoryImage.Create(0, 0);
  reader := TFPReaderPNG.Create;
  try
    img.LoadFromFile(aFile, reader);

    aWidth := img.Width;
    aHeight := img.Height;
    SetLength(aPixelData, img.Width * img.Height);

    for K := 0 to img.Height - 1 do
    for I := 0 to img.Width - 1 do
    begin
      c := img.Colors[I, K];
      aPixelData[K * img.Width + I] := Cardinal(c.Red shr 8) or (Cardinal(c.Green shr 8) shl 8)
                                    or (Cardinal(c.Blue shr 8) shl 16) or (Cardinal(c.Alpha shr 8) shl 24);
    end;
  finally
    reader.Free;
    img.Free;
  end;
end;

