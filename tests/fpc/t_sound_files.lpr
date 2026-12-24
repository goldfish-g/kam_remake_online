program t_sound_files;
{ What the OpenAL stand-in (src/web/shim/openal.pas) reads from sound files without decoding them
  (Docs/WebPort/WORK.md, work package P6.2). For every file named: its sample rate and its length
  in samples, a line each, to compare with a decoder's. Then the same files damaged: cut short at
  many lengths, and with bytes changed. Whatever they hold, the readers have to come back.

    PROGRAM=tests/fpc/t_sound_files.lpr KEEP=<dir> tools/build.sh headless-native
    <dir>/t_sound_files <file.ogg|file.wav> ... }
{$I KaM_Remake.inc}

uses
  {$IFDEF LINUX}cthreads,{$ENDIF}
  KM_WebInit, SysUtils, Classes, OpenAL;


procedure Load(const aFile: string; out aFormat: TALenum; out aSize, aRate, aSamples: TALsizei);
var
  data: TALvoid;
  loop: TALint;
begin
  aSamples := 0;
  if LowerCase(ExtractFileExt(aFile)) = '.ogg' then
    alutLoadOGGFile(aFile, aFormat, data, aSize, aRate, aSamples)
  else
  begin
    alutLoadWAVFile(aFile, aFormat, data, aSize, aRate, loop);
    case aFormat of
      AL_FORMAT_MONO8:                     aSamples := aSize;
      AL_FORMAT_MONO16, AL_FORMAT_STEREO8: aSamples := aSize div 2;
      AL_FORMAT_STEREO16:                  aSamples := aSize div 4;
    end;
  end;
  alutUnloadWAV(aFormat, data, aSize, aRate);
end;


procedure Damage(const aFile: string);
const
  CUTS = 200;
var
  source, copy: TMemoryStream;
  name: string;
  I, K: Integer;
  format: TALenum;
  size, rate, samples: TALsizei;
begin
  name := GetTempFileName('', 'kmr') + ExtractFileExt(aFile);
  source := TMemoryStream.Create;
  copy := TMemoryStream.Create;
  try
    source.LoadFromFile(aFile);
    for I := 0 to CUTS * 2 - 1 do
    begin
      copy.Clear;
      if I < CUTS then
      begin
        // The first hundred lengths one by one, through every header; then across the file
        if I < 100 then K := I else K := source.Size * (I - 100) div 100;
        if K > source.Size then K := source.Size;
        if K > 0 then copy.Write(source.Memory^, K);
      end
      else
      begin
        copy.Write(source.Memory^, source.Size);
        for K := 1 to 8 do
          PByte(copy.Memory)[Random(120)] := Random(256);
      end;
      copy.SaveToFile(name);
      Load(name, format, size, rate, samples);
      if rate = 0 then
        raise Exception.Create('a rate of 0, by which the game divides: ' + aFile);
    end;
  finally
    DeleteFile(name);
    copy.Free;
    source.Free;
  end;
end;


var
  I: Integer;
  format: TALenum;
  size, rate, samples: TALsizei;
begin
  RandSeed := 1;
  for I := 1 to ParamCount do
  begin
    Load(ParamStr(I), format, size, rate, samples);
    WriteLn(rate, #9, samples, #9, ParamStr(I));
  end;
  for I := 1 to ParamCount do
    Damage(ParamStr(I));
  WriteLn('PASS'#9'damaged files'#9, ParamCount * 400);
end.
