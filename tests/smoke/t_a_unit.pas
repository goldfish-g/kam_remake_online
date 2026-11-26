unit t_a_unit;
{$mode delphi}{$H+}

interface

var
  UnitInitValue: Integer = 0;
  UnitFinalized: Boolean = False;

implementation

initialization
  UnitInitValue := 42;

finalization
  UnitFinalized := True;

end.
