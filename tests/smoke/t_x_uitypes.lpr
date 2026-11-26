{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_uitypes;
{ T1c: System.UITypes (9 sites). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.UITypes, smoke_common;

procedure TestIt;
var Dlg: TMsgDlgType;
begin
  Dlg := mtWarning;
  Check('x.uitypes', (Ord(Dlg) >= 0) and (mrYes <> mrNo));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.uitypes', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
