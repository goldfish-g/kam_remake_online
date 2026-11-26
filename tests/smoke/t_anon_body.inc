type
  TRefProc = reference to procedure;
  TRefFunc = reference to function(a: Integer): Integer;

function MakeAdder(n: Integer): TRefFunc;
begin
  Result := function(a: Integer): Integer
    begin
      Result := a + n;
    end;
end;

procedure CallTwice(const aProc: TRefProc);
begin
  aProc();
  aProc();
end;

procedure TestAnon;
var
  X: Integer;
  P: TRefProc;
  F, G: TRefFunc;
begin
  X := 0;
  P := procedure
    begin
      Inc(X, 5);
    end;
  P();
  CallTwice(P);
  Check('c.anon.captures-variable-by-reference', X = 15, IntToStr(X));
  F := MakeAdder(7);
  G := MakeAdder(100);
  Check('c.anon.closure-outlives-its-frame', (F(3) = 10) and (G(3) = 103));
  // Passed inline as an argument, the way the game calls TThread.Synchronize
  CallTwice(procedure
    begin
      Inc(X);
    end);
  Check('c.anon.inline-argument', X = 17, IntToStr(X));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('c.anon', TestAnon);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
