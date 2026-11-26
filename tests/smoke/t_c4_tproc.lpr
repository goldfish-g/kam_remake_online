{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c4_tproc;
{ T1c: does SysUtils supply TProc, TProc<T> and TFunc<T,R>, which the game uses at 33 sites? }
{$mode delphi}{$H+}
{$modeswitch anonymousfunctions}
{$modeswitch functionreferences}

uses
  SysUtils, smoke_common;

procedure TestTProc;
var
  N: Integer;
  P: TProc;
  P1: TProc<Integer>;
  P2: TProc<Integer, AnsiString>;
  F: TFunc<Integer, Integer>;
begin
  N := 0;
  P := procedure begin Inc(N); end;
  P1 := procedure(a: Integer) begin Inc(N, a); end;
  P2 := procedure(a: Integer; s: AnsiString) begin Inc(N, a + Length(s)); end;
  F := function(a: Integer): Integer begin Result := a * 2; end;
  P();
  P1(10);
  P2(100, 'abc');
  Check('c.tproc.sysutils-types', (N = 114) and (F(21) = 42), IntToStr(N));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('c.tproc', TestTProc);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
