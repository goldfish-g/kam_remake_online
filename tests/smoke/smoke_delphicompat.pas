unit smoke_delphicompat;
{ The procedure-reference types Delphi declares in SysUtils and Free Pascal trunk does
  not (T1 finding). The port's KM_DelphiCompat unit will carry the same declarations. }
{$mode delphi}{$H+}
{$modeswitch functionreferences}

interface

type
  TProc = reference to procedure;
  TProc<T> = reference to procedure(Arg1: T);
  TProc<T1, T2> = reference to procedure(Arg1: T1; Arg2: T2);
  TProc<T1, T2, T3> = reference to procedure(Arg1: T1; Arg2: T2; Arg3: T3);
  TFunc<TResult> = reference to function: TResult;
  TFunc<T, TResult> = reference to function(Arg1: T): TResult;
  TFunc<T1, T2, TResult> = reference to function(Arg1: T1; Arg2: T2): TResult;
  TPredicate<T> = reference to function(Arg1: T): Boolean;

implementation

end.
