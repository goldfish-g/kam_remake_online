{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_e_libs;
{ T1e: zlib and PNG through Free Pascal's own packages. The game inflates every sprite
  pack and save with zlib, and reads PNG for fonts and custom sprites. }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, ZStream, FPImage, FPReadPNG, FPWritePNG, smoke_common;

const
  SIZE_MB = 50;

procedure TestZlib;
var
  Src, Back: PByte;
  Packed_: TMemoryStream;
  C: TCompressionStream;
  D: TDecompressionStream;
  I, Size, Got, Chunk: Integer;
  Seed: Cardinal;
  T0, T1, T2: Double;
begin
  Size := SIZE_MB * 1024 * 1024;
  GetMem(Src, Size);
  GetMem(Back, Size);
  Packed_ := TMemoryStream.Create;
  try
    // Compressible but not trivial: runs of pseudo-random bytes
    Seed := 12345;
    for I := 0 to Size - 1 do
    begin
      if I and 63 = 0 then Seed := Seed * 1103515245 + 12345;
      PByte(NativeUInt(Src) + NativeUInt(I))^ := Byte(Seed shr 16) xor Byte(I shr 6);
    end;

    T0 := HostNowMs;
    C := TCompressionStream.Create(clDefault, Packed_);
    try
      C.WriteBuffer(Src^, Size);
    finally
      C.Free;
    end;
    T1 := HostNowMs;

    Packed_.Position := 0;
    D := TDecompressionStream.Create(Packed_);
    try
      Got := 0;
      repeat
        Chunk := D.Read(PByte(NativeUInt(Back) + NativeUInt(Got))^, Size - Got);
        Inc(Got, Chunk);
      until (Chunk <= 0) or (Got >= Size);
    finally
      D.Free;
    end;
    T2 := HostNowMs;

    Check('e.zlib.roundtrip-' + IntToStr(SIZE_MB) + 'MB', (Got = Size) and CompareMem(Src, Back, Size),
      Format('packed to %d bytes', [Packed_.Size]));
    Info('e.zlib.deflate-ms', IntToStr(Round(T1 - T0)));
    Info('e.zlib.inflate-ms', IntToStr(Round(T2 - T1)));
  finally
    Packed_.Free;
    FreeMem(Back);
    FreeMem(Src);
  end;
end;

procedure TestPng;
var
  Img, Img2: TFPMemoryImage;
  W: TFPWriterPNG;
  R: TFPReaderPNG;
  MS: TMemoryStream;
  X, Y: Integer;
  Col: TFPColor;
  Same: Boolean;
begin
  Img := TFPMemoryImage.Create(64, 48);
  Img2 := TFPMemoryImage.Create(0, 0);
  W := TFPWriterPNG.Create;
  R := TFPReaderPNG.Create;
  MS := TMemoryStream.Create;
  try
    for Y := 0 to 47 do
      for X := 0 to 63 do
      begin
        Col.Red := X * 1024;
        Col.Green := Y * 1024;
        Col.Blue := (X xor Y) * 1024;
        Col.Alpha := $FFFF - X * 512;
        Img.Colors[X, Y] := Col;
      end;
    W.UseAlpha := True;
    W.WordSized := False;
    Img.SaveToStream(MS, W);
    MS.Position := 0;
    Img2.LoadFromStream(MS, R);
    Same := (Img2.Width = 64) and (Img2.Height = 48);
    if Same then
      for Y := 0 to 47 do
        for X := 0 to 63 do
          if (Img2.Colors[X, Y].Red shr 8 <> Img.Colors[X, Y].Red shr 8) or
             (Img2.Colors[X, Y].Alpha shr 8 <> Img.Colors[X, Y].Alpha shr 8) then
            Same := False;
    Check('e.png.write-then-read', Same, Format('%d bytes, %dx%d', [MS.Size, Img2.Width, Img2.Height]));
  finally
    MS.Free;
    R.Free;
    W.Free;
    Img2.Free;
    Img.Free;
  end;
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('e.zlib', TestZlib);
  RegisterTest('e.png', TestPng);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
