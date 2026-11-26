{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_regex;
{ T1c: TRegEx from the Delphi-compatibility package (5 sites). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.RegularExpressions, smoke_common;

procedure TestIt;
begin
  Check('x.regex.ismatch', TRegEx.IsMatch('abc123', '\d+') and not TRegEx.IsMatch('abc', '^\d+$'));
  Check('x.regex.replace', TRegEx.Replace('a1b22c', '\d+', '#') = 'a#b#c', TRegEx.Replace('a1b22c', '\d+', '#'));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.regex', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
