{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_a_lib;
{ T1a: a library with exports stays alive between calls (decision D4). }
{$mode delphi}{$H+}

uses
  SysUtils, smoke_common, t_a_unit;

var
  gCalls: Integer = 0;
  gMainRan: Boolean = False;
  gKeep: AnsiString;

function add(a, b: LongInt): LongInt;
begin
  Inc(gCalls);
  gKeep := gKeep + 'x'; // heap state that must survive between calls
  Result := a + b;
end;

function call_count: LongInt;
begin
  Result := gCalls;
end;

function keep_length: LongInt;
begin
  Result := Length(gKeep);
end;

procedure TestInit;
begin
  Check('a.unit-initialization-ran', UnitInitValue = 42, IntToStr(UnitInitValue));
  Check('a.main-block-ran', gMainRan);
  Check('a.not-finalized', not UnitFinalized);
  Check('a.heap-after-init', Length(StringOfChar('x', 100000)) = 100000);
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run, add, call_count, keep_length;
{$ENDIF}

begin
  gMainRan := True;
  RegisterTest('a.init', TestInit);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
