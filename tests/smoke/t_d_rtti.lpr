{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_d_rtti;
{ T1d: calling a method through Rtti.Invoke, which is how PascalScript reaches the
  game's 493 script functions under Free Pascal (decision D13).

  Where PascalScript passes an argument differently from the natural typed way
  (InvokeCall.inc: records and big sets as pointers, enums as bytes, small sets as
  integers), both ways are tried and named "typed" and "ps-style". }
{$mode delphi}{$H+}

uses
  SysUtils, Variants, TypInfo, Rtti, {$IFNDEF CPUWASM32}ffi.manager, {$ENDIF}smoke_common;

type
  TMyEnum = (meA, meB, meC, meD);
  TMySet = set of TMyEnum;
  TBigSet = set of Byte;

  // 8 bytes, the size of the game's TKMPoint
  TSmallRec = record
    X, Y: Integer;
  end;

  TBigRec = record
    A, B, C: Integer;
  end;

  TIntArr = array of Integer;

  // One scalar field: the only kind of record the compiler passes by value on this target
  TOneInt = record
    V: Integer;
  end;

  TSet64 = set of 0..63;

  TTarget = class
  public
    Tag: Integer;
    function AddInts(a, b: Integer): Integer;
    function Mixed(a: Integer; s: Single; e: Extended; b: Boolean; y: Byte): Double;
    function StrA(const s: AnsiString; n: Integer): AnsiString;
    function StrU(const s: UnicodeString): UnicodeString;
    function EnumSet(e: TMyEnum; st: TMySet): Integer;
    function BigSet(st: TBigSet): Integer;
    function RecSmall(r: TSmallRec): Integer;
    function RecBig(r: TBigRec): Integer;
    function RetRecSmall(a: Integer): TSmallRec;
    function RetRecBig(a: Integer): TBigRec;
    function RetSet(a: Integer): TMySet;
    function DynArr(a: TIntArr): Integer;
    function OpenArr(const a: array of Integer): Integer;
    procedure VarParams(var x: Integer; out s: AnsiString);
    function I64(a: Int64; b: Integer): Int64;
    function RetSingle(a: Single): Single;
    function RetBool(a: Integer): Boolean;
    function RetObj: TObject;
    procedure NoArgs;
    function StrLenA(const s: AnsiString): Integer;
    function RetStrA(n: Integer): AnsiString;
    function RetDynArr(n: Integer): TIntArr;
    function OneIn(r: TOneInt): Integer;
    function OneOut(a: Integer): TOneInt;
    function Set64In(st: TSet64): Integer;
    function Set64Out(a: Integer): TSet64;
    function VarInOut(const v: Variant): Variant;
  end;

var
  gTarget: TTarget;

function TTarget.AddInts(a, b: Integer): Integer;
begin
  Result := a + b + Tag;
end;

function TTarget.Mixed(a: Integer; s: Single; e: Extended; b: Boolean; y: Byte): Double;
begin
  Result := a + s + e + Ord(b) + y + Tag;
end;

function TTarget.StrA(const s: AnsiString; n: Integer): AnsiString;
begin
  Result := s + ':' + IntToStr(n + Tag);
end;

function TTarget.StrU(const s: UnicodeString): UnicodeString;
begin
  Result := s + s;
end;

function TTarget.EnumSet(e: TMyEnum; st: TMySet): Integer;
begin
  Result := Ord(e) * 100 + Ord(meA in st) + 2 * Ord(meB in st) + 4 * Ord(meC in st) + 8 * Ord(meD in st) + Tag;
end;

function TTarget.BigSet(st: TBigSet): Integer;
begin
  Result := Ord(3 in st) + 2 * Ord(200 in st) + 4 * Ord(4 in st) + Tag;
end;

function TTarget.RecSmall(r: TSmallRec): Integer;
begin
  Result := r.X * 10 + r.Y + Tag;
end;

function TTarget.RecBig(r: TBigRec): Integer;
begin
  Result := r.A * 100 + r.B * 10 + r.C + Tag;
end;

function TTarget.RetRecSmall(a: Integer): TSmallRec;
begin
  Result.X := a;
  Result.Y := a + Tag;
end;

function TTarget.RetRecBig(a: Integer): TBigRec;
begin
  Result.A := a;
  Result.B := a + 1;
  Result.C := a + Tag;
end;

function TTarget.RetSet(a: Integer): TMySet;
begin
  Result := [meB];
  if a > 0 then Include(Result, meD);
end;

function TTarget.DynArr(a: TIntArr): Integer;
var I: Integer;
begin
  Result := Tag;
  for I := 0 to High(a) do Inc(Result, a[I]);
end;

function TTarget.OpenArr(const a: array of Integer): Integer;
var I: Integer;
begin
  Result := Tag + 1000 * Length(a);
  for I := 0 to High(a) do Inc(Result, a[I]);
end;

procedure TTarget.VarParams(var x: Integer; out s: AnsiString);
begin
  x := x * 2 + Tag;
  s := 'out' + IntToStr(x);
end;

function TTarget.I64(a: Int64; b: Integer): Int64;
begin
  Result := a * 2 + b + Tag;
end;

function TTarget.RetSingle(a: Single): Single;
begin
  Result := a * 0.5;
end;

function TTarget.RetBool(a: Integer): Boolean;
begin
  Result := a > Tag;
end;

function TTarget.RetObj: TObject;
begin
  Result := Self;
end;

procedure TTarget.NoArgs;
begin
  Inc(Tag);
end;

function TTarget.StrLenA(const s: AnsiString): Integer;
begin
  Result := Length(s) + Tag;
end;

function TTarget.RetStrA(n: Integer): AnsiString;
begin
  Result := 'r' + IntToStr(n + Tag);
end;

function TTarget.RetDynArr(n: Integer): TIntArr;
var I: Integer;
begin
  SetLength(Result, n);
  for I := 0 to n - 1 do Result[I] := I + Tag;
end;

function TTarget.OneIn(r: TOneInt): Integer;
begin
  Result := r.V + Tag;
end;

function TTarget.OneOut(a: Integer): TOneInt;
begin
  Result.V := a + Tag;
end;

function TTarget.Set64In(st: TSet64): Integer;
begin
  Result := Ord(1 in st) + 2 * Ord(40 in st) + Tag;
end;

function TTarget.Set64Out(a: Integer): TSet64;
begin
  Result := [2];
  Include(Result, a);
end;

function TTarget.VarInOut(const v: Variant): Variant;
begin
  Result := v + 1 + Tag;
end;

// Not a method: the hidden result pointer comes first here
function PlainConcat(const a: AnsiString; n: Integer): AnsiString;
begin
  Result := a + IntToStr(n);
end;

function CallStatic(aCode: CodePointer; const aArgs: array of TValue; aResult: PTypeInfo): TValue;
var
  Args: TValueArray;
  I: Integer;
begin
  SetLength(Args, Length(aArgs));
  for I := 0 to High(aArgs) do
    Args[I] := aArgs[I];
  Result := Invoke(aCode, Args, ccReg, aResult, True, False);
end;

// Self first, then the arguments, as PascalScript builds the list
function Call(aCode: CodePointer; const aArgs: array of TValue; aResult: PTypeInfo): TValue;
var
  Args: TValueArray;
  I: Integer;
  SelfPtr: Pointer;
begin
  SelfPtr := Pointer(gTarget);
  SetLength(Args, Length(aArgs) + 1);
  Args[0] := TValue.From<Pointer>(SelfPtr);
  for I := 0 to High(aArgs) do
    Args[I + 1] := aArgs[I];
  Result := Invoke(aCode, Args, ccReg, aResult, False, False);
end;

procedure TestInts;
var a, b: Integer;
begin
  gTarget.Tag := 100;
  a := 2; b := 3;
  Check('d.invoke.integers', Call(@TTarget.AddInts, [TValue.From<Integer>(a), TValue.From<Integer>(b)], TypeInfo(Integer)).AsInteger = 105);
end;

procedure TestMixed;
var
  a: Integer; s: Single; e: Extended; b: Boolean; y: Byte;
  R: Double;
begin
  gTarget.Tag := 100;
  a := 1; s := 0.5; e := 0.25; b := True; y := 7;
  R := Call(@TTarget.Mixed, [TValue.From<Integer>(a), TValue.From<Single>(s), TValue.From<Extended>(e), TValue.From<Boolean>(b), TValue.From<Byte>(y)], TypeInfo(Double)).AsExtended;
  Check('d.invoke.mixed-int-single-extended-bool-byte', R = 109.75, FloatToStr(R));
end;

procedure TestStrings;
var
  sa: AnsiString; su: UnicodeString; n: Integer;
begin
  gTarget.Tag := 100;
  sa := 'abc'; n := 5;
  Check('d.invoke.ansistring', Call(@TTarget.StrA, [TValue.From<AnsiString>(sa), TValue.From<Integer>(n)], TypeInfo(AnsiString)).AsAnsiString = 'abc:105');
  su := 'xy';
  Check('d.invoke.unicodestring', Call(@TTarget.StrU, [TValue.From<UnicodeString>(su)], TypeInfo(UnicodeString)).AsUnicodeString = 'xyxy');
end;

procedure TestEnumSetTyped;
var e: TMyEnum; st: TMySet;
begin
  gTarget.Tag := 100;
  e := meC; st := [meA, meD];
  Check('d.invoke.enum-and-set.typed', Call(@TTarget.EnumSet, [TValue.From<TMyEnum>(e), TValue.From<TMySet>(st)], TypeInfo(Integer)).AsInteger = 309);
end;

procedure TestEnumSetPS;
var
  e: TMyEnum; st: TMySet;
  eb: Byte; sc: Cardinal; sb: Byte; sw: Word;
  R: Integer;
  Arg: TValue;
begin
  gTarget.Tag := 100;
  e := meC; st := [meA, meD];
  eb := Ord(e);
  // PascalScript picks the integer width from the set's byte size
  case SizeOf(TMySet) of
    1: begin sb := PByte(@st)^; Arg := TValue.From<Byte>(sb); end;
    2: begin sw := PWord(@st)^; Arg := TValue.From<Word>(sw); end;
  else
    begin sc := PCardinal(@st)^; Arg := TValue.From<Cardinal>(sc); end;
  end;
  R := Call(@TTarget.EnumSet, [TValue.From<Byte>(eb), Arg], TypeInfo(Integer)).AsInteger;
  Check('d.invoke.enum-and-set.ps-style', R = 309, 'got ' + IntToStr(R) + ', set is ' + IntToStr(SizeOf(TMySet)) + ' bytes');
end;

procedure TestBigSet;
var
  st: TBigSet; p: Pointer; R: Integer;
begin
  gTarget.Tag := 100;
  st := [3, 200];
  Check('d.invoke.big-set.typed', Call(@TTarget.BigSet, [TValue.From<TBigSet>(st)], TypeInfo(Integer)).AsInteger = 103);
  p := @st;
  R := Call(@TTarget.BigSet, [TValue.From<Pointer>(p)], TypeInfo(Integer)).AsInteger;
  Check('d.invoke.big-set.ps-style', R = 103, 'got ' + IntToStr(R));
end;

procedure TestRecSmallTyped;
var r: TSmallRec;
begin
  gTarget.Tag := 100;
  r.X := 4; r.Y := 2;
  Check('d.invoke.record-8-bytes.typed', Call(@TTarget.RecSmall, [TValue.From<TSmallRec>(r)], TypeInfo(Integer)).AsInteger = 142);
end;

procedure TestRecSmallPS;
var r: TSmallRec; p: Pointer; res: Integer;
begin
  gTarget.Tag := 100;
  r.X := 4; r.Y := 2;
  p := @r;
  res := Call(@TTarget.RecSmall, [TValue.From<Pointer>(p)], TypeInfo(Integer)).AsInteger;
  Check('d.invoke.record-8-bytes.ps-style', res = 142, 'got ' + IntToStr(res));
end;

procedure TestRecBigTyped;
var r: TBigRec;
begin
  gTarget.Tag := 100;
  r.A := 1; r.B := 2; r.C := 3;
  Check('d.invoke.record-12-bytes.typed', Call(@TTarget.RecBig, [TValue.From<TBigRec>(r)], TypeInfo(Integer)).AsInteger = 223);
end;

procedure TestRecBigPS;
var r: TBigRec; p: Pointer; res: Integer;
begin
  gTarget.Tag := 100;
  r.A := 1; r.B := 2; r.C := 3;
  p := @r;
  res := Call(@TTarget.RecBig, [TValue.From<Pointer>(p)], TypeInfo(Integer)).AsInteger;
  Check('d.invoke.record-12-bytes.ps-style', res = 223, 'got ' + IntToStr(res));
end;

procedure TestRetRecSmall;
var
  a: Integer; rs: TSmallRec; rb: TBigRec; st: TMySet;
begin
  gTarget.Tag := 100;
  a := 7;
  FillChar(rs, SizeOf(rs), 0);
  Call(@TTarget.RetRecSmall, [TValue.From<Integer>(a)], TypeInfo(TSmallRec)).ExtractRawData(@rs);
  Check('d.invoke.returns-record-8-bytes', (rs.X = 7) and (rs.Y = 107), Format('%d,%d', [rs.X, rs.Y]));
  FillChar(rb, SizeOf(rb), 0);
  Call(@TTarget.RetRecBig, [TValue.From<Integer>(a)], TypeInfo(TBigRec)).ExtractRawData(@rb);
  Check('d.invoke.returns-record-12-bytes', (rb.A = 7) and (rb.B = 8) and (rb.C = 107), Format('%d,%d,%d', [rb.A, rb.B, rb.C]));
  st := [];
  Call(@TTarget.RetSet, [TValue.From<Integer>(a)], TypeInfo(TMySet)).ExtractRawData(@st);
  Check('d.invoke.returns-set', st = [meB, meD]);
end;

procedure TestArrays;
var
  arr: TIntArr; p: Pointer; hi: Integer; R: Integer;
begin
  gTarget.Tag := 100;
  arr := [1, 2, 3, 4];
  Check('d.invoke.dynamic-array.typed', Call(@TTarget.DynArr, [TValue.From<TIntArr>(arr)], TypeInfo(Integer)).AsInteger = 110);
  // Open array: PascalScript passes a pointer to the first element and then High
  p := @arr[0];
  hi := High(arr);
  R := Call(@TTarget.OpenArr, [TValue.From<Pointer>(p), TValue.From<Integer>(hi)], TypeInfo(Integer)).AsInteger;
  Check('d.invoke.open-array.ps-style', R = 4110, 'got ' + IntToStr(R));
end;

procedure TestVarParams;
var
  x: Integer; s: AnsiString; px, ps: Pointer;
begin
  gTarget.Tag := 100;
  x := 5; s := '';
  px := @x; ps := @s;
  Call(@TTarget.VarParams, [TValue.From<Pointer>(px), TValue.From<Pointer>(ps)], nil);
  Check('d.invoke.var-and-out-parameters', (x = 110) and (s = 'out110'), IntToStr(x) + ' ' + s);
end;

procedure TestMisc;
var
  a64: Int64; b, n: Integer; s: Single; R: Double;
begin
  gTarget.Tag := 100;
  a64 := 5000000000; b := 1;
  Check('d.invoke.int64', Call(@TTarget.I64, [TValue.From<Int64>(a64), TValue.From<Integer>(b)], TypeInfo(Int64)).AsInt64 = 10000000101);
  s := 3.0;
  R := Call(@TTarget.RetSingle, [TValue.From<Single>(s)], TypeInfo(Single)).AsExtended;
  Check('d.invoke.returns-single', R = 1.5, FloatToStr(R));
  n := 200;
  Check('d.invoke.returns-boolean', Call(@TTarget.RetBool, [TValue.From<Integer>(n)], TypeInfo(Boolean)).AsBoolean);
  Check('d.invoke.returns-object', Call(@TTarget.RetObj, [], TypeInfo(TObject)).AsObject = gTarget);
  Call(@TTarget.NoArgs, [], nil);
  Check('d.invoke.procedure-without-arguments', gTarget.Tag = 101);
  gTarget.Tag := 100;
end;

procedure TestStringArgOnly;
var s: AnsiString;
begin
  gTarget.Tag := 100;
  s := 'hello';
  Check('d.invoke.ansistring-argument', Call(@TTarget.StrLenA, [TValue.From<AnsiString>(s)], TypeInfo(Integer)).AsInteger = 105);
end;

procedure TestStringResultOnly;
var n: Integer;
begin
  gTarget.Tag := 100;
  n := 5;
  Check('d.invoke.ansistring-result', Call(@TTarget.RetStrA, [TValue.From<Integer>(n)], TypeInfo(AnsiString)).AsAnsiString = 'r105');
end;

procedure TestDynArrResult;
var
  n: Integer;
  A: TIntArr;
begin
  gTarget.Tag := 100;
  n := 3;
  A := Call(@TTarget.RetDynArr, [TValue.From<Integer>(n)], TypeInfo(TIntArr)).AsType<TIntArr>();
  Check('d.invoke.dynamic-array-result', (Length(A) = 3) and (A[2] = 102));
end;

procedure TestSingleton;
var
  r, o: TOneInt;
  a: Integer;
begin
  gTarget.Tag := 100;
  r.V := 41;
  Check('d.invoke.single-field-record.argument', Call(@TTarget.OneIn, [TValue.From<TOneInt>(r)], TypeInfo(Integer)).AsInteger = 141);
  a := 5;
  o.V := 0;
  Call(@TTarget.OneOut, [TValue.From<Integer>(a)], TypeInfo(TOneInt)).ExtractRawData(@o);
  Check('d.invoke.single-field-record.result', o.V = 105, IntToStr(o.V));
end;

procedure TestSet64;
var
  st, o: TSet64;
  a: Integer;
begin
  gTarget.Tag := 100;
  st := [1, 40];
  Check('d.invoke.set-of-64.argument', Call(@TTarget.Set64In, [TValue.From<TSet64>(st)], TypeInfo(Integer)).AsInteger = 103);
  a := 50;
  o := [];
  Call(@TTarget.Set64Out, [TValue.From<Integer>(a)], TypeInfo(TSet64)).ExtractRawData(@o);
  Check('d.invoke.set-of-64.result', o = [2, 50]);
end;

procedure TestVariant;
var v, r: Variant;
begin
  gTarget.Tag := 100;
  v := 20;
  r := Call(@TTarget.VarInOut, [TValue.From<Variant>(v)], TypeInfo(Variant)).AsVariant;
  Check('d.invoke.variant', Integer(r) = 121);
end;

procedure TestStatic;
var
  s: AnsiString;
  n: Integer;
begin
  s := 'ab';
  n := 7;
  Check('d.invoke.plain-function-returning-string', CallStatic(@PlainConcat, [TValue.From<AnsiString>(s), TValue.From<Integer>(n)], TypeInfo(AnsiString)).AsAnsiString = 'ab7');
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  gTarget := TTarget.Create;
  gTarget.Tag := 100;
  RegisterTest('d.ints', TestInts);
  RegisterTest('d.mixed', TestMixed);
  RegisterTest('d.strings', TestStrings);
  RegisterTest('d.enum-set-typed', TestEnumSetTyped);
  RegisterTest('d.enum-set-ps', TestEnumSetPS);
  RegisterTest('d.big-set', TestBigSet);
  RegisterTest('d.rec-small-typed', TestRecSmallTyped);
  RegisterTest('d.rec-small-ps', TestRecSmallPS);
  RegisterTest('d.rec-big-typed', TestRecBigTyped);
  RegisterTest('d.rec-big-ps', TestRecBigPS);
  RegisterTest('d.returns-records', TestRetRecSmall);
  RegisterTest('d.arrays', TestArrays);
  RegisterTest('d.var-params', TestVarParams);
  RegisterTest('d.misc', TestMisc);
  RegisterTest('d.string-argument', TestStringArgOnly);
  RegisterTest('d.string-result', TestStringResultOnly);
  RegisterTest('d.dynarray-result', TestDynArrResult);
  RegisterTest('d.singleton-record', TestSingleton);
  RegisterTest('d.set-of-64', TestSet64);
  RegisterTest('d.variant', TestVariant);
  RegisterTest('d.plain-function', TestStatic);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
