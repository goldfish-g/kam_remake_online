{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c5_tproc_compat;
{ T1c: the same use of TProc and TFunc, with the types declared by our own unit. }
{$mode delphi}{$H+}
{$modeswitch anonymousfunctions}
{$modeswitch functionreferences}

uses
  SysUtils, smoke_delphicompat, smoke_common;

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
  Check('c.tproc.own-declarations', (N = 114) and (F(21) = 42), IntToStr(N));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('c.tproc-compat', TestTProc);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
