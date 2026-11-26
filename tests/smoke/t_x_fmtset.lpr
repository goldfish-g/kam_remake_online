{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_fmtset;
{ T1c: TFormatSettings.Create with a locale name (4 sites; upstream guards one for older compilers). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, Math, smoke_common;

procedure TestIt;
var FS: TFormatSettings;
begin
  FS := TFormatSettings.Create('en-US');
  Check('x.formatsettings.create-by-name', FS.DecimalSeparator = '.', 'separator [' + FS.DecimalSeparator + ']');
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.fmtset', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
