{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_b_exc;
{ T1b: exceptions behave as the game expects, and what each exception mode costs (decision D5). }
{$mode delphi}{$H+}
{$ASSERTIONS ON}

uses
  SysUtils, Classes, Math, smoke_common;

type
  EMyError = class(Exception);
  EMyChild = class(EMyError);

  TBase = class
    procedure MustOverride; virtual; abstract;
  end;

  TOther = class
  end;

  TBoom = class
    constructor Create;
    destructor Destroy; override;
  end;

var
  gTrace: AnsiString;
  gAcc: LongInt = 0;
  gBoomDestroyed: Boolean = False;
  gZeroInt: LongInt = 0;
  gZeroFloat: Double = 0;

constructor TBoom.Create;
begin
  inherited Create;
  raise EMyError.Create('in constructor');
end;

destructor TBoom.Destroy;
begin
  gBoomDestroyed := True;
  inherited;
end;

procedure Level(n: Integer);
begin
  if n = 0 then
    raise EMyChild.Create('deep')
  else
    try
      Level(n - 1);
    finally
      gTrace := gTrace + IntToStr(n);
    end;
end;

procedure TestThroughFrames;
begin
  gTrace := '';
  try
    Level(5);
    Check('b.raise-through-frames', False, 'no exception arrived');
  except
    on E: EMyError do
      Check('b.raise-through-frames', (E is EMyChild) and (E.Message = 'deep') and (gTrace = '12345'), gTrace);
  end;
end;

procedure TestReraise;
var Seen: AnsiString;
begin
  Seen := '';
  try
    try
      raise EMyError.Create('first');
    except
      on E: EMyError do
      begin
        Seen := Seen + 'inner;';
        raise;
      end;
    end;
  except
    on E: Exception do
      Seen := Seen + 'outer:' + E.Message;
  end;
  Check('b.reraise', Seen = 'inner;outer:first', Seen);
end;

procedure TestClassMatch;
var Which: AnsiString;
begin
  Which := '';
  try
    StrToInt('not a number');
  except
    on E: EMyError do Which := 'EMyError';
    on E: EConvertError do Which := 'EConvertError';
    on E: Exception do Which := 'Exception';
  end;
  Check('b.runtime-exception-class', Which = 'EConvertError', Which);
end;

procedure TestConstructor;
var B: TBoom;
begin
  gBoomDestroyed := False;
  B := nil;
  try
    B := TBoom.Create;
    Check('b.exception-in-constructor', False, 'no exception');
  except
    on E: EMyError do
      Check('b.exception-in-constructor', gBoomDestroyed and (B = nil), 'destructor ran: ' + BoolToStr(gBoomDestroyed, True));
  end;
end;

procedure TestLoop;
var I, Caught: Integer;
begin
  Caught := 0;
  for I := 1 to 1000 do
    try
      if I mod 3 = 0 then raise EMyError.CreateFmt('n=%d', [I]);
    except
      on E: EMyError do Inc(Caught);
    end;
  Check('b.raise-in-loop', Caught = 333, IntToStr(Caught));
end;

procedure TestListError;
var L: TList;
begin
  L := TList.Create;
  try
    try
      L[5] := nil;
      Check('b.list-index-error', False, 'no exception');
    except
      on E: EListError do Check('b.list-index-error', True, E.Message);
    end;
  finally
    L.Free;
  end;
end;

procedure TestInvalidCast;
var O: TObject;
begin
  O := TOther.Create;
  try
    try
      (O as TStringList).Clear;
      Check('b.invalid-cast', False, 'no exception');
    except
      on E: EInvalidCast do Check('b.invalid-cast', True);
    end;
  finally
    O.Free;
  end;
end;

procedure TestAbstract;
var B: TBase;
begin
  {$WARNINGS OFF}
  B := TBase.Create;
  {$WARNINGS ON}
  try
    try
      B.MustOverride;
      Check('b.abstract-call', False, 'no exception');
    except
      on E: EAbstractError do Check('b.abstract-call', True);
    end;
  finally
    B.Free;
  end;
end;

procedure TestAssert;
begin
  try
    Assert(gZeroInt = 1, 'assertion text');
    Check('b.assert', False, 'no exception');
  except
    on E: EAssertionFailed do Check('b.assert', Pos('assertion text', E.Message) > 0, E.Message);
  end;
end;

{$R+}
procedure TestRangeCheck;
var
  A: array [0..3] of Integer;
  I: Integer;
begin
  I := 4 + gZeroInt;
  try
    A[I] := 1;
    Check('b.range-check', False, 'no exception, wrote ' + IntToStr(A[0]));
  except
    on E: ERangeError do Check('b.range-check', True);
  end;
end;
{$R-}

{$Q+}
procedure TestOverflowCheck;
var I: LongInt;
begin
  I := MaxInt - gZeroInt;
  try
    I := I + 1;
    Check('b.overflow-check', False, 'no exception, got ' + IntToStr(I));
  except
    on E: EIntOverflow do Check('b.overflow-check', True);
  end;
end;
{$Q-}

// The next three are recorded, not judged: the native game and WebAssembly are
// allowed to differ here, and the port has to know how.
procedure TestIntDivZero;
var I: LongInt;
begin
  try
    I := 10 div gZeroInt;
    Info('b.int-div-by-zero', 'no exception, result ' + IntToStr(I));
  except
    on E: Exception do Info('b.int-div-by-zero', 'exception ' + E.ClassName);
  end;
end;

procedure TestFloatDivZero;
var D: Double;
begin
  try
    D := 1.0 / gZeroFloat;
    Info('b.float-div-by-zero', 'no exception, IsInfinite=' + BoolToStr(IsInfinite(D), True));
  except
    on E: Exception do Info('b.float-div-by-zero', 'exception ' + E.ClassName);
  end;
end;

procedure TestNilRead;
var
  P: PInteger;
  I: Integer;
begin
  P := Pointer(PtrUInt(gZeroInt));
  try
    I := P^;
    Info('b.nil-pointer-read', 'no exception, read ' + IntToStr(I));
  except
    on E: Exception do Info('b.nil-pointer-read', 'exception ' + E.ClassName);
  end;
end;

// --- cost of the exception mode: call-heavy loops, timed by the host ---

function Work(a: LongInt): LongInt;
begin
  Result := a * 3 + gAcc;
end;

function WorkFinally(a: LongInt): LongInt;
begin
  try
    Result := a * 3 + gAcc;
  finally
    Inc(gAcc);
  end;
end;

function WorkExcept(a: LongInt): LongInt;
begin
  try
    Result := a * 3 + gAcc;
  except
    Result := 0;
  end;
end;

function WorkString(a: LongInt): LongInt;
var S: AnsiString;
begin
  // A managed local gives every call a hidden try/finally
  S := 'abc';
  S := S + AnsiChar(65 + a and 15);
  Result := Length(S) + Ord(S[4]);
end;

function bench_plain(n: LongInt): LongInt;
var I: LongInt;
begin
  Result := 0;
  for I := 1 to n do
    Result := Result xor Work(I);
end;

function bench_try_finally(n: LongInt): LongInt;
var I: LongInt;
begin
  Result := 0;
  for I := 1 to n do
    Result := Result xor WorkFinally(I);
end;

function bench_try_except(n: LongInt): LongInt;
var I: LongInt;
begin
  Result := 0;
  for I := 1 to n do
    Result := Result xor WorkExcept(I);
end;

function bench_managed(n: LongInt): LongInt;
var I: LongInt;
begin
  Result := 0;
  for I := 1 to n do
    Result := Result xor WorkString(I);
end;

function bench_raise(n: LongInt): LongInt;
var I: LongInt;
begin
  Result := 0;
  for I := 1 to n do
    try
      raise EMyError.Create('x');
    except
      on E: EMyError do Inc(Result);
    end;
end;

// Raises and does not catch: what does the host see?
procedure throw_out;
begin
  raise EMyError.Create('escaped from export');
end;

{$IFNDEF CPUWASM32}
procedure NativeBench;
  procedure One(const aName: AnsiString; aKind, aCount: LongInt);
  var
    T: QWord;
    R: LongInt;
  begin
    T := GetTickCount64;
    case aKind of
      0: R := bench_plain(aCount);
      1: R := bench_try_finally(aCount);
      2: R := bench_try_except(aCount);
      3: R := bench_managed(aCount);
    else R := bench_raise(aCount);
    end;
    Info('b.bench.' + aName, IntToStr(GetTickCount64 - T) + ' ms for ' + IntToStr(aCount) + ' (checksum ' + IntToStr(R) + ')');
  end;
begin
  One('plain', 0, 20000000);
  One('try-finally', 1, 20000000);
  One('try-except', 2, 20000000);
  One('managed-local', 3, 20000000);
  One('raise-and-catch', 4, 200000);
end;
{$ENDIF}

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run, throw_out,
  bench_plain, bench_try_finally, bench_try_except, bench_managed, bench_raise;
{$ENDIF}

begin
  RegisterTest('b.raise-through-frames', TestThroughFrames);
  RegisterTest('b.reraise', TestReraise);
  RegisterTest('b.runtime-exception-class', TestClassMatch);
  RegisterTest('b.exception-in-constructor', TestConstructor);
  RegisterTest('b.raise-in-loop', TestLoop);
  RegisterTest('b.list-index-error', TestListError);
  RegisterTest('b.invalid-cast', TestInvalidCast);
  RegisterTest('b.abstract-call', TestAbstract);
  RegisterTest('b.assert', TestAssert);
  RegisterTest('b.range-check', TestRangeCheck);
  RegisterTest('b.overflow-check', TestOverflowCheck);
  RegisterTest('b.float-div-by-zero', TestFloatDivZero);
  RegisterTest('b.nil-pointer-read', TestNilRead);
  RegisterTest('b.int-div-by-zero', TestIntDivZero);
  {$IFNDEF CPUWASM32}
  SmokeRunAllNative;
  NativeBench;
  {$ENDIF}
end.
