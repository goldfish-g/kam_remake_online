{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_netenc;
{ T1c: TNetEncoding from the Delphi-compatibility package (1 site). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.NetEncoding, smoke_common;

procedure TestIt;
begin
  Check('x.netencoding.base64', TNetEncoding.Base64.Encode('abc') = 'YWJj', TNetEncoding.Base64.Encode('abc'));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.netenc', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
