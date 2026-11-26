{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_diag;
{ T1c: TStopwatch from the Delphi-compatibility package (2 sites). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.Diagnostics, smoke_common;

procedure TestIt;
var SW: TStopwatch;
begin
  SW := TStopwatch.StartNew;
  Sleep(1);
  SW.Stop;
  Check('x.diagnostics.stopwatch', SW.ElapsedMilliseconds >= 0, IntToStr(SW.ElapsedMilliseconds) + ' ms');
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.diag', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
