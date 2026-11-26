{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c_lang;
{ T1c: the Delphi-mode language and runtime features the game leans on.
  PASS/FAIL lines are judged; INFO lines record values to compare between native and WebAssembly. }
{$mode delphi}{$H+}
{$Q-}{$R-}

uses
  SysUtils, Classes, Math, TypInfo, Variants, SyncObjs, Generics.Collections, smoke_common;

type
  TMyEnum = (meA, meB, meC);
  TMyEnumSet = set of TMyEnum;

  // Default set packing
  TSet8 = set of 0..7;
  TSet9 = set of 0..8;
  TSet16 = set of 0..15;
  TSet17 = set of 0..16;
  TSet32 = set of 0..31;
  TSet33 = set of 0..32;
  TSet64 = set of 0..63;
  TSet256 = set of Byte;

  {$PACKSET 1}
  TPSet8 = set of 0..7;
  TPSet9 = set of 0..8;
  TPSet16 = set of 0..15;
  TPSet17 = set of 0..16;
  TPSet32 = set of 0..31;
  TPSet33 = set of 0..32;
  TPSet64 = set of 0..63;
  TPSet256 = set of Byte;
  {$PACKSET DEFAULT}

  TRecByteInt = record
    A: Byte;
    B: Integer;
  end;

  TRecByteDouble = record
    A: Byte;
    D: Double;
  end;

  TRecByteInt64 = record
    A: Byte;
    I: Int64;
  end;

  TRecPacked = packed record
    A: Byte;
    D: Double;
  end;

  TVec = record
    X, Y: Integer;
    constructor Create(aX, aY: Integer);
    function Len2: Integer;
    class operator Add(const A, B: TVec): TVec;
    class operator Equal(const A, B: TVec): Boolean;
  end;

  IGreeter = interface
    ['{6F1D1C0A-0F5B-4A56-9D0B-2B8A7F3C1D11}']
    function Greet: AnsiString;
  end;

  TGreeter = class(TInterfacedObject, IGreeter)
    destructor Destroy; override;
    function Greet: AnsiString;
  end;

  TAnimal = class
  private
    class var fCount: Integer;
    class constructor Create;
  public
    constructor Create;
    function Sound: AnsiString; virtual;
    class property Count: Integer read fCount;
  end;

  TDog = class(TAnimal)
    function Sound: AnsiString; override;
  end;

var
  gGreeterFreed: Boolean = False;
  gClassCtorRan: Boolean = False;

constructor TVec.Create(aX, aY: Integer);
begin
  X := aX;
  Y := aY;
end;

function TVec.Len2: Integer;
begin
  Result := X * X + Y * Y;
end;

class operator TVec.Add(const A, B: TVec): TVec;
begin
  Result.X := A.X + B.X;
  Result.Y := A.Y + B.Y;
end;

class operator TVec.Equal(const A, B: TVec): Boolean;
begin
  Result := (A.X = B.X) and (A.Y = B.Y);
end;

destructor TGreeter.Destroy;
begin
  gGreeterFreed := True;
  inherited;
end;

function TGreeter.Greet: AnsiString;
begin
  Result := 'hello';
end;

class constructor TAnimal.Create;
begin
  gClassCtorRan := True;
end;

constructor TAnimal.Create;
begin
  inherited Create;
  Inc(fCount);
end;

function TAnimal.Sound: AnsiString;
begin
  Result := '...';
end;

function TDog.Sound: AnsiString;
begin
  Result := 'woof+' + inherited Sound;
end;

procedure TestGenerics;
var
  L: TList<Integer>;
  D: TDictionary<AnsiString, Integer>;
  O: TObjectList<TStringList>;
  Q: TQueue<Integer>;
  S: TStack<AnsiString>;
  I, Sum, V: Integer;
  P: TPair<AnsiString, Integer>;
begin
  L := TList<Integer>.Create;
  try
    for I := 1 to 100 do L.Add(101 - I);
    L.Sort;
    Check('c.generics.list-sort', (L[0] = 1) and (L[99] = 100) and (L.Count = 100));
    Check('c.generics.list-indexof', L.IndexOf(50) = 49);
    Sum := 0;
    for I in L do Inc(Sum, I);
    Check('c.generics.for-in', Sum = 5050, IntToStr(Sum));
    L.Delete(0);
    L.Insert(0, 7);
    Check('c.generics.list-edit', (L[0] = 7) and (L.Count = 100));
  finally
    L.Free;
  end;

  D := TDictionary<AnsiString, Integer>.Create;
  try
    D.Add('one', 1);
    D.Add('two', 2);
    D.AddOrSetValue('two', 22);
    Sum := 0;
    for P in D do Inc(Sum, P.Value);
    Check('c.generics.dictionary', D.ContainsKey('one') and D.TryGetValue('two', V) and (V = 22) and (Sum = 23) and not D.ContainsKey('three'));
  finally
    D.Free;
  end;

  O := TObjectList<TStringList>.Create(True);
  try
    O.Add(TStringList.Create);
    O.Add(TStringList.Create);
    O[1].Add('x');
    Check('c.generics.object-list', (O.Count = 2) and (O[1].Count = 1));
  finally
    O.Free;
  end;

  Q := TQueue<Integer>.Create;
  S := TStack<AnsiString>.Create;
  try
    Q.Enqueue(1); Q.Enqueue(2);
    S.Push('a'); S.Push('b');
    Check('c.generics.queue-stack', (Q.Dequeue = 1) and (S.Pop = 'b') and (Q.Count = 1) and (S.Count = 1));
  finally
    Q.Free;
    S.Free;
  end;
end;

procedure TestRecordsAndClasses;
var
  A, B, C: TVec;
  G: IGreeter;
  An: TAnimal;
  Before: Integer;
begin
  A := TVec.Create(1, 2);
  B := TVec.Create(3, 4);
  C := A + B;
  Check('c.record.methods-and-operators', (C.X = 4) and (C.Y = 6) and (C.Len2 = 52) and (C = TVec.Create(4, 6)));
  B := A; // records are values: changing the copy must not change the original
  B.X := 99;
  Check('c.record.copied-by-value', A.X = 1);

  gGreeterFreed := False;
  G := TGreeter.Create;
  Check('c.interface.call', G.Greet = 'hello');
  G := nil;
  Check('c.interface.refcount-frees', gGreeterFreed);

  Before := TAnimal.Count;
  An := TDog.Create;
  try
    Check('c.class.virtual-inherited', An.Sound = 'woof+...', An.Sound);
    Check('c.class.is-as', (An is TDog) and ((An as TDog).Sound <> ''));
    Check('c.class.class-var', TAnimal.Count = Before + 1);
    Check('c.class.class-constructor', gClassCtorRan);
  finally
    An.Free;
  end;
end;

procedure TestIntegers;
var
  I: LongInt;
  C: Cardinal;
  L: Int64;
  U: QWord;
  Seed, C1, C2, Next, K: LongInt;
const
  A = 16807; M = 2147483647; Q = 127773; R = 2836;
begin
  I := MaxInt;
  Inc(I);
  Check('c.int.32-bit-wraparound', I = Low(LongInt), IntToStr(I));
  C := 4000000000;
  C := C + 500000000;
  Check('c.int.cardinal-wraparound', C = 205032704, IntToStr(C));
  Check('c.int.div-mod-negative', ((-7) div 2 = -3) and ((-7) mod 2 = -1) and (7 div (-2) = -3) and (7 mod (-2) = 1));
  I := -8;
  Check('c.int.shr-is-logical', (I shr 1) = 2147483644, IntToStr(I shr 1));
  L := Int64(MaxInt) * MaxInt;
  Check('c.int.int64-multiply', L = 4611686014132420609, IntToStr(L));
  L := Int64(1) shl 40;
  Check('c.int.int64-shift', (L = 1099511627776) and (L shr 38 = 4));
  U := QWord($FFFFFFFFFFFFFFFF);
  Check('c.int.uint64', (U div 3 = QWord(6148914691236517205)) and (IntToStr(Low(Int64)) = '-9223372036854775808'));
  Check('c.int.mulwrap', LongInt(Cardinal(123456789) * Cardinal(987654321)) = -67153019, IntToStr(LongInt(Cardinal(123456789) * Cardinal(987654321))));

  // The game's random generator (src/utils/KM_CommonUtils.pas:1425). Known value after 10000 steps from seed 1.
  Seed := 1;
  for K := 1 to 10000 do
  begin
    C2 := Seed div Q;
    C1 := Seed mod Q;
    Next := A * C1 - R * C2;
    if Next > 0 then Seed := Next else Seed := Next + M;
  end;
  Check('c.int.game-rng-10000-steps', Seed = 1043618065, IntToStr(Seed));
end;

procedure TestFloats;
var
  S, S1, S2, S3: Single;
  D: Double;
  E: Extended;
  Seed: LongInt;
begin
  Check('c.float.round-half-to-even', (Round(0.5) = 0) and (Round(1.5) = 2) and (Round(2.5) = 2) and (Round(-0.5) = 0) and (Round(-1.5) = -2) and (Round(3.5) = 4));
  Check('c.float.trunc-frac-ceil-floor', (Trunc(-1.7) = -1) and (Frac(1.25) = 0.25) and (Ceil(1.01) = 2) and (Floor(-1.01) = -2));
  S := 0.1;
  S := S + 0.2;
  Check('c.float.single-add', PCardinal(@S)^ = $3E99999A, HexOf(S, 4));
  D := 0.1;
  D := D + 0.2;
  Check('c.float.double-add', PQWord(@D)^ = QWord($3FD3333333333334), HexOf(D, 8));
  D := Sqrt(2.0);
  Check('c.float.sqrt', PQWord(@D)^ = QWord($3FF6A09E667F3BCD), HexOf(D, 8));

  // Recorded for comparison. These are not guaranteed bit-identical across platforms.
  D := Power(2.0, 0.5);   Info('c.float.power(2,0.5)', HexOf(D, 8));
  D := Power(1.5, 7.25);  Info('c.float.power(1.5,7.25)', HexOf(D, 8));
  D := ArcTan2(1.0, 1.0); Info('c.float.arctan2(1,1)', HexOf(D, 8));
  D := ArcTan2(-3.0, 2.0); Info('c.float.arctan2(-3,2)', HexOf(D, 8));
  D := Exp(1.0);          Info('c.float.exp(1)', HexOf(D, 8));
  D := Ln(10.0);          Info('c.float.ln(10)', HexOf(D, 8));
  D := Sin(1.0);          Info('c.float.sin(1)', HexOf(D, 8));
  D := Cos(1.0);          Info('c.float.cos(1)', HexOf(D, 8));

  // Mixed-precision expression: the answer depends on the precision of the intermediate product
  S1 := 1.0000001;
  S2 := 1.0000001;
  S3 := -1.0;
  D := S1 * S2 + S3;
  Info('c.float.single-product-into-double', HexOf(D, 8));
  S := S1 * S2 + S3;
  Info('c.float.single-product-into-single', HexOf(S, 4));

  Info('c.float.sizeof-extended', IntToStr(SizeOf(Extended)));
  // The game's random value is Extended: seed / M, then scaled and truncated by callers
  Seed := 1043618065;
  E := Seed / 2147483647;
  D := E;
  Info('c.float.rng-value-times-1000-trunc', IntToStr(Trunc(E * 1000)) + ' bits-as-double ' + HexOf(D, 8));
  D := 1.0E300;
  D := D * 1.0E10;
  Info('c.float.overflow-to-infinity', BoolToStr(IsInfinite(D), True));
end;

procedure TestLayout;
begin
  Info('c.layout.sets-default',
    Format('8:%d 9:%d 16:%d 17:%d 32:%d 33:%d 64:%d 256:%d',
      [SizeOf(TSet8), SizeOf(TSet9), SizeOf(TSet16), SizeOf(TSet17), SizeOf(TSet32), SizeOf(TSet33), SizeOf(TSet64), SizeOf(TSet256)]));
  Info('c.layout.sets-packset-1',
    Format('8:%d 9:%d 16:%d 17:%d 32:%d 33:%d 64:%d 256:%d',
      [SizeOf(TPSet8), SizeOf(TPSet9), SizeOf(TPSet16), SizeOf(TPSet17), SizeOf(TPSet32), SizeOf(TPSet33), SizeOf(TPSet64), SizeOf(TPSet256)]));
  Info('c.layout.scalars',
    Format('enum:%d bool:%d char:%d widechar:%d pointer:%d nativeint:%d extended:%d currency:%d',
      [SizeOf(TMyEnum), SizeOf(Boolean), SizeOf(Char), SizeOf(WideChar), SizeOf(Pointer), SizeOf(NativeInt), SizeOf(Extended), SizeOf(Currency)]));
  Info('c.layout.records',
    Format('byte+int:%d byte+double:%d byte+int64:%d packed byte+double:%d',
      [SizeOf(TRecByteInt), SizeOf(TRecByteDouble), SizeOf(TRecByteInt64), SizeOf(TRecPacked)]));
  Info('c.layout.platform',
    Format('PathDelim=%s LineEndingLength=%d DefaultSystemCodePage=%d', [PathDelim, Length(LineEnding), DefaultSystemCodePage]));
end;

procedure TestStrings;
var
  U, U2: UnicodeString;
  A: AnsiString;
  R: RawByteString;
  SL: TStringList;
  Parts: TStringArray;
  FS: TFormatSettings;
begin
  FS := DefaultFormatSettings;
  FS.DecimalSeparator := '.';
  Check('c.string.format', Format('%d|%5.2f|%s|%x', [42, 3.14159, 'ab', 255], FS) = '42| 3.14|ab|FF', Format('%d|%5.2f|%s|%x', [42, 3.14159, 'ab', 255], FS));
  Info('c.string.default-decimal-separator', DefaultFormatSettings.DecimalSeparator);
  Info('c.string.floattostr(1/3)', FloatToStr(1 / 3, FS));
  Check('c.string.basic', (Trim('  x ') = 'x') and (Pos('lo', 'hello') = 4) and (Copy('hello', 2, 3) = 'ell') and
    (StringReplace('a-b-c', '-', '+', [rfReplaceAll]) = 'a+b+c') and SameText('ABC', 'abc') and (IntToHex(255, 4) = '00FF') and
    (UpperCase('abc') = 'ABC') and (StrToIntDef('x', 7) = 7) and (StrToFloat('2.5', FS) = 2.5));

  // 'h', e-acute, a CJK character
  U := 'h';
  U := U + WideChar($00E9) + WideChar($4E2D);
  R := UTF8Encode(U);
  Check('c.string.utf8-encode', Length(R) = 6, IntToStr(Length(R)));
  U2 := UTF8Decode(R);
  Check('c.string.utf8-decode', U2 = U);

  // Implicit conversion between AnsiString and UnicodeString uses the widestring manager.
  // The game's strings are Unicode in Delphi and Ansi here, so this path is everywhere.
  A := AnsiString(U);
  U2 := UnicodeString(A);
  if U2 = U then
    Check('c.string.implicit-unicode-roundtrip', True, 'ansi length ' + IntToStr(Length(A)))
  else
    Check('c.string.implicit-unicode-roundtrip', False, 'lossy: ansi length ' + IntToStr(Length(A)) + ', came back with length ' + IntToStr(Length(U2)));
  U2 := WideUpperCase(U);
  Info('c.string.wide-uppercase-non-ascii', 'second char code ' + IntToStr(Ord(U2[2])) + ' (201 if case-mapped, 233 if not)');

  Check('c.string.helpers', 'Hello'.ToUpper.Contains('ELL') and 'Hello'.StartsWith('He') and ('  x '.Trim = 'x'));
  Parts := 'x;y'.Split([';']);
  Check('c.string.split', (Length(Parts) = 2) and (Parts[1] = 'y'));

  SL := TStringList.Create;
  try
    SL.Add('b=2');
    SL.Add('a=1');
    SL.Sort;
    Check('c.stringlist', (SL[0] = 'a=1') and (SL.Values['b'] = '2') and (SL.IndexOfName('a') = 0) and (SL.CommaText = 'a=1,b=2'));
  finally
    SL.Free;
  end;
  Check('c.string.encoding', (Length(TEncoding.UTF8.GetBytes(U)) = 6) and (TEncoding.UTF8.GetString(TEncoding.UTF8.GetBytes(U)) = U));
end;

procedure TestRuntime;
var
  MS: TMemoryStream;
  I, J: Integer;
  V: Variant;
  A2: array of array of Integer;
  A, B: TArray<Integer>;
  P: PByte;
  Buf: array [0..15] of Byte;
  Ov: Integer absolute Buf;
  ES: TMyEnumSet;
  En: TMyEnum;
  Names: AnsiString;
  CS: TCriticalSection;
  Obj: TObject;
  T0: QWord;
begin
  Check('c.rtti.enum-names', (GetEnumName(TypeInfo(TMyEnum), 1) = 'meB') and (GetEnumValue(TypeInfo(TMyEnum), 'meC') = 2));
  ES := [meA, meC];
  Names := '';
  for En in ES do Names := Names + GetEnumName(TypeInfo(TMyEnum), Ord(En));
  Check('c.set.for-in', (Names = 'meAmeC') and (meC in ES) and not (meB in ES) and (ES + [meB] = [meA..meC]));

  MS := TMemoryStream.Create;
  try
    I := 123456;
    MS.Write(I, SizeOf(I));
    MS.Position := 0;
    J := 0;
    MS.Read(J, SizeOf(J));
    Check('c.stream.memory', (J = 123456) and (MS.Size = 4));
  finally
    MS.Free;
  end;

  V := 5;
  V := V + 2;
  Check('c.variant.int', (Integer(V) = 7) and (VarToStr(V) = '7'));
  V := 'text';
  Check('c.variant.string', (VarIsStr(V)) and (AnsiString(V) = 'text') and VarIsNull(Null));

  SetLength(A2, 3, 4);
  A2[2][3] := 9;
  A := [1, 2, 3];
  B := A + [4, 5];
  Insert(0, B, 0);
  Delete(B, 1, 1);
  Check('c.dynarray', (Length(A2) = 3) and (Length(A2[0]) = 4) and (A2[2, 3] = 9) and (Length(B) = 5) and (B[0] = 0) and (B[1] = 2) and (Length(Copy(B, 1, 2)) = 2));

  FillChar(Buf, SizeOf(Buf), 0);
  P := @Buf[0];
  Inc(P, 3);
  P^ := $7F;
  PInteger(NativeUInt(@Buf[0]) + 4)^ := $01020304;
  Check('c.pointer.arithmetic', (Buf[3] = $7F) and (Buf[4] = 4) and (Buf[7] = 1) and (Ov = $7F000000));
  Move(Buf[4], Buf[8], 4);
  Check('c.pointer.move-comparemem', CompareMem(@Buf[4], @Buf[8], 4) and (Buf[11] = 1));

  Obj := TObject.Create;
  CS := TCriticalSection.Create;
  try
    CS.Enter;
    CS.Leave;
    Check('c.sync.critical-section', True);
  finally
    CS.Free;
    Obj.Free;
  end;

  Randomize;
  I := Random(100);
  Check('c.random', (I >= 0) and (I < 100));
  Check('c.time.now', Now > EncodeDate(2026, 1, 1), FormatDateTime('yyyy-mm-dd hh:nn:ss', Now));
  T0 := GetTickCount64;
  Sleep(20);
  Info('c.time.sleep(20)-elapsed-ms', IntToStr(GetTickCount64 - T0));
  Check('c.misc.default', (Default(TVec).X = 0) and (Default(Integer) = 0));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('c.generics', TestGenerics);
  RegisterTest('c.records-classes', TestRecordsAndClasses);
  RegisterTest('c.integers', TestIntegers);
  RegisterTest('c.floats', TestFloats);
  RegisterTest('c.layout', TestLayout);
  RegisterTest('c.strings', TestStrings);
  RegisterTest('c.runtime', TestRuntime);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
