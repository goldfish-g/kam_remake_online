unit FileUtil;
{ Stand-in for LazUtils' FileUtil (Docs/WebPort/DESIGN.md 2).
  Used by: KM_FileIO (CopyFile, DeleteDirectory), KM_Utils. }
{$MODE Delphi}{$H+}

interface

function CopyFile(const SrcFilename, DestFilename: string; PreserveTime: Boolean; ExceptionOnError: Boolean = False): Boolean;
function DeleteDirectory(const DirectoryName: string; OnlyChildren: Boolean): Boolean;

implementation

uses
  SysUtils, Classes;


function CopyFile(const SrcFilename, DestFilename: string; PreserveTime: Boolean; ExceptionOnError: Boolean = False): Boolean;
var
  src, dst: TFileStream;
  age: Int64;
begin
  Result := False;
  try
    src := TFileStream.Create(SrcFilename, fmOpenRead or fmShareDenyWrite);
    try
      dst := TFileStream.Create(DestFilename, fmCreate);
      try
        if src.Size > 0 then
          dst.CopyFrom(src, src.Size);
      finally
        dst.Free;
      end;
    finally
      src.Free;
    end;
    if PreserveTime then
    begin
      age := FileAge(SrcFilename);
      if age <> -1 then
        FileSetDate(DestFilename, age);
    end;
    Result := True;
  except
    if ExceptionOnError then
      raise;
  end;
end;


// Deletes the folder and everything in it, or only its contents
function DeleteDirectory(const DirectoryName: string; OnlyChildren: Boolean): Boolean;
var
  dir: string;
  sr: TSearchRec;
begin
  Result := False;
  dir := IncludeTrailingPathDelimiter(DirectoryName);
  if FindFirst(dir + '*', faAnyFile, sr) = 0 then
  try
    repeat
      if (sr.Name = '.') or (sr.Name = '..') then
        Continue;
      if sr.Attr and faDirectory <> 0 then
      begin
        if not DeleteDirectory(dir + sr.Name, False) then
          Exit;
      end
      else
        if not DeleteFile(dir + sr.Name) then
          Exit;
    until FindNext(sr) <> 0;
  finally
    FindClose(sr);
  end;
  if OnlyChildren then
    Result := True
  else
    Result := RemoveDir(DirectoryName);
end;

end.
