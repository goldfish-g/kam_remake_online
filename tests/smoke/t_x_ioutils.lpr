{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_ioutils;
{ T1c: TPath, TDirectory and TFile from the Delphi-compatibility package (27 sites in the game). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.IOUtils, smoke_common;

procedure TestIt;
var Dir: AnsiString;
begin
  Check('x.ioutils.tpath-combine', TPath.Combine('a', 'b') = 'a' + PathDelim + 'b', TPath.Combine('a', 'b'));
  Check('x.ioutils.tpath-parts', (TPath.GetExtension('map.dat') = '.dat') and (TPath.GetFileNameWithoutExtension('x' + PathDelim + 'map.dat') = 'map'));
  Dir := IncludeTrailingPathDelimiter(GetTempDir) + 'kmr-ioutils';
  TDirectory.CreateDirectory(Dir);
  TFile.WriteAllText(Dir + PathDelim + 'a.txt', 'abc');
  Check('x.ioutils.tfile', TFile.Exists(Dir + PathDelim + 'a.txt') and (TFile.ReadAllText(Dir + PathDelim + 'a.txt') = 'abc'));
  Check('x.ioutils.tdirectory', TDirectory.Exists(Dir) and (Length(TDirectory.GetFiles(Dir)) = 1));
  TFile.Delete(Dir + PathDelim + 'a.txt');
  TDirectory.Delete(Dir);
  Check('x.ioutils.cleanup', not TDirectory.Exists(Dir));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.ioutils', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
