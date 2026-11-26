{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_f_files;
{ T1f: the ordinary file API over the WASI layer and its virtual file system (decision D10).
  The host creates these before the tests run:
    /kmr/data/Defines/Unit.DAT        8 bytes 'UNITDATA'
    /kmr/Maps/Alpha/Alpha.dat         'alpha'
    /kmr/Maps/Beta/beta.DAT           'beta'
    /kmr/Maps/readme.txt              'readme'
  Natively the program builds the same tree under a temporary directory, where names
  are case-sensitive, so the case-insensitive checks are expected to differ there. }
{$mode delphi}{$H+}
{$I-}

uses
  SysUtils, Classes, smoke_common;

var
  Root: AnsiString; // ends with a path delimiter

procedure WriteText(const aPath, aText: AnsiString);
var FS: TFileStream;
begin
  ForceDirectories(ExtractFilePath(aPath));
  FS := TFileStream.Create(aPath, fmCreate);
  try
    if aText <> '' then FS.WriteBuffer(aText[1], Length(aText));
  finally
    FS.Free;
  end;
end;

function ReadText(const aPath: AnsiString): AnsiString;
var FS: TFileStream;
begin
  FS := TFileStream.Create(aPath, fmOpenRead or fmShareDenyNone);
  try
    SetLength(Result, FS.Size);
    if FS.Size > 0 then FS.ReadBuffer(Result[1], FS.Size);
  finally
    FS.Free;
  end;
end;

procedure TestEnvironment;
begin
  Info('f.env.paramstr0', ParamStr(0));
  Info('f.env.current-dir', GetCurrentDir);
  Info('f.env.home', GetEnvironmentVariable('HOME'));
  Info('f.env.user-dir', GetUserDir);
  Info('f.env.temp-dir', GetTempDir);
end;

procedure TestExists;
begin
  Check('f.exists.exact-name', FileExists(Root + 'data' + PathDelim + 'Defines' + PathDelim + 'Unit.DAT'));
  Check('f.exists.other-case', FileExists(Root + 'data' + PathDelim + 'defines' + PathDelim + 'unit.dat'));
  Check('f.exists.backslashes', FileExists(Root + 'data\defines\unit.dat'));
  Check('f.exists.missing-is-false', not FileExists(Root + 'data' + PathDelim + 'nothing.dat'));
  Check('f.exists.directory', DirectoryExists(Root + 'Maps') and DirectoryExists(Root + 'maps' + PathDelim + 'ALPHA'));
  Check('f.exists.file-is-not-directory', not DirectoryExists(Root + 'Maps' + PathDelim + 'readme.txt'));
end;

procedure TestRead;
begin
  Check('f.read.tfilestream', ReadText(Root + 'data' + PathDelim + 'Defines' + PathDelim + 'Unit.DAT') = 'UNITDATA');
  Check('f.read.other-case', ReadText(Root + 'DATA' + PathDelim + 'defines' + PathDelim + 'UNIT.dat') = 'UNITDATA');
end;

procedure TestMissingRaises;
begin
  try
    ReadText(Root + 'no' + PathDelim + 'such.file');
    Check('f.read.missing-file-raises', False, 'no exception');
  except
    on E: EFOpenError do Check('f.read.missing-file-raises', True);
    on E: Exception do Check('f.read.missing-file-raises', False, E.ClassName);
  end;
end;

procedure TestWrite;
var
  FS: TFileStream;
  P: AnsiString;
  B: array [0..3] of AnsiChar;
begin
  P := Root + 'Saves' + PathDelim + 'slot1' + PathDelim + 'game.sav';
  Check('f.write.forcedirectories', ForceDirectories(ExtractFilePath(P)) and DirectoryExists(Root + 'Saves' + PathDelim + 'slot1'));
  WriteText(P, 'hello world');
  Check('f.write.then-read', ReadText(P) = 'hello world');

  FS := TFileStream.Create(P, fmOpenReadWrite);
  try
    Check('f.write.size', FS.Size = 11, IntToStr(FS.Size));
    FS.Seek(6, soFromBeginning);
    FS.ReadBuffer(B, 4);
    Check('f.write.seek-read', (B[0] = 'w') and (B[3] = 'l'));
    FS.Seek(0, soFromEnd);
    FS.WriteBuffer(AnsiString('!!')[1], 2);
    FS.Position := 0;
    FS.WriteBuffer(AnsiString('J')[1], 1);
  finally
    FS.Free;
  end;
  Check('f.write.append-and-overwrite', ReadText(P) = 'Jello world!!', ReadText(P));

  WriteText(P, 'short');
  Check('f.write.create-truncates', ReadText(P) = 'short');
  Info('f.write.fileage-valid', BoolToStr(FileAge(P) > 0, True));
end;

procedure TestFind;
var
  SR: TSearchRec;
  Dirs, Files: TStringList;
begin
  Dirs := TStringList.Create;
  Files := TStringList.Create;
  try
    if FindFirst(Root + 'Maps' + PathDelim + '*', faAnyFile, SR) = 0 then
    begin
      repeat
        if (SR.Name <> '.') and (SR.Name <> '..') then
          if SR.Attr and faDirectory <> 0 then Dirs.Add(SR.Name) else Files.Add(SR.Name);
      until FindNext(SR) <> 0;
      FindClose(SR);
    end;
    Dirs.Sort;
    Check('f.find.directories', Dirs.CommaText = 'Alpha,Beta', Dirs.CommaText);
    Check('f.find.files', Files.CommaText = 'readme.txt', Files.CommaText);

    Files.Clear;
    if FindFirst(Root + 'Maps' + PathDelim + 'Beta' + PathDelim + '*.dat', faAnyFile - faDirectory, SR) = 0 then
    begin
      repeat
        Files.Add(SR.Name + ':' + IntToStr(SR.Size));
      until FindNext(SR) <> 0;
      FindClose(SR);
    end;
    // The game looks for '*.dat' and maps in the wild are named '.DAT' as often as not
    Check('f.find.mask-ignores-case', Files.CommaText = 'beta.DAT:4', Files.CommaText);
  finally
    Files.Free;
    Dirs.Free;
  end;
end;

procedure TestRenameDelete;
var A, B: AnsiString;
begin
  A := Root + 'Saves' + PathDelim + 'a.tmp';
  B := Root + 'Saves' + PathDelim + 'b.tmp';
  WriteText(A, 'x');
  Check('f.rename', RenameFile(A, B) and FileExists(B) and not FileExists(A));
  Check('f.delete', DeleteFile(B) and not FileExists(B));
  Check('f.delete.missing-is-false', not DeleteFile(B), 'second DeleteFile returned True; FileExists=' + BoolToStr(FileExists(B), True));
  ForceDirectories(Root + 'Saves' + PathDelim + 'empty');
  Check('f.removedir', RemoveDir(Root + 'Saves' + PathDelim + 'empty') and not DirectoryExists(Root + 'Saves' + PathDelim + 'empty'));
  Check('f.removedir.not-empty-is-false', not RemoveDir(Root + 'Maps'), 'RemoveDir returned True; directory still exists=' + BoolToStr(DirectoryExists(Root + 'Maps'), True));
end;

procedure TestStringList;
var SL: TStringList;
begin
  SL := TStringList.Create;
  try
    SL.Add('line one');
    SL.Add('line two');
    SL.SaveToFile(Root + 'Saves' + PathDelim + 'list.txt');
    SL.Clear;
    SL.LoadFromFile(Root + 'Saves' + PathDelim + 'list.txt');
    Check('f.stringlist.save-load', (SL.Count = 2) and (SL[1] = 'line two'));
  finally
    SL.Free;
  end;
end;

procedure TestOldStyle;
var
  F: file;
  T: TextFile;
  Buf: array [0..7] of Byte;
  I, N: Integer;
  S: AnsiString;
begin
  for I := 0 to 7 do Buf[I] := I + 1;
  AssignFile(F, Root + 'Saves' + PathDelim + 'old.bin');
  Rewrite(F, 1);
  BlockWrite(F, Buf, 8);
  CloseFile(F);
  FillChar(Buf, 8, 0);
  Reset(F, 1);
  N := FileSize(F);
  BlockRead(F, Buf, 8);
  CloseFile(F);
  Check('f.oldstyle.untyped-file', (IOResult = 0) and (N = 8) and (Buf[0] = 1) and (Buf[7] = 8), IntToStr(N));

  AssignFile(T, Root + 'Saves' + PathDelim + 'old.txt');
  Rewrite(T);
  WriteLn(T, 'first');
  WriteLn(T, 42);
  CloseFile(T);
  Reset(T);
  ReadLn(T, S);
  ReadLn(T, N);
  CloseFile(T);
  Check('f.oldstyle.text-file', (IOResult = 0) and (S = 'first') and (N = 42));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  {$IFDEF CPUWASM32}
  Root := '/kmr/';
  {$ELSE}
  Root := IncludeTrailingPathDelimiter(GetTempDir) + 'kmr-smoke-' + IntToStr(GetProcessID) + PathDelim;
  WriteText(Root + 'data' + PathDelim + 'Defines' + PathDelim + 'Unit.DAT', 'UNITDATA');
  WriteText(Root + 'Maps' + PathDelim + 'Alpha' + PathDelim + 'Alpha.dat', 'alpha');
  WriteText(Root + 'Maps' + PathDelim + 'Beta' + PathDelim + 'beta.DAT', 'beta');
  WriteText(Root + 'Maps' + PathDelim + 'readme.txt', 'readme');
  {$ENDIF}
  RegisterTest('f.environment', TestEnvironment);
  RegisterTest('f.exists', TestExists);
  RegisterTest('f.read', TestRead);
  RegisterTest('f.missing', TestMissingRaises);
  RegisterTest('f.write', TestWrite);
  RegisterTest('f.find', TestFind);
  RegisterTest('f.rename-delete', TestRenameDelete);
  RegisterTest('f.stringlist', TestStringList);
  RegisterTest('f.oldstyle', TestOldStyle);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
