{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_hash;
{ T1c: System.Hash from the Delphi-compatibility package (4 sites). }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, System.Hash, smoke_common;

procedure TestIt;
begin
  Check('x.hash.md5', LowerCase(THashMD5.GetHashString('abc')) = '900150983cd24fb0d6963f7d28e17f72', THashMD5.GetHashString('abc'));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.hash', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
