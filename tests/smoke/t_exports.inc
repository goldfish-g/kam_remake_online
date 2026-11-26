{$IFDEF CPUWASM32}
// T1 finding: on this target an "exports" clause only exports functions declared in
// the library's own source file. Functions that live in a unit are left out without
// any message. So every library declares these two itself and forwards to the unit.
function smoke_count: LongInt;
begin
  Result := smoke_common.smoke_count;
end;

procedure smoke_run(aIndex: LongInt);
begin
  smoke_common.smoke_run(aIndex);
end;
{$ENDIF}

