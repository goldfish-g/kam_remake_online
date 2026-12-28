program t_fpc_fixes;
{ Checks fixes made for Free Pascal where the Delphi build's output is known without running Delphi
  (Docs/WebPort/trials/T2.md, work package P1.4). Prints one PASS or FAIL line per check and exits
  with 1 if any check fails.

    t_fpc_fixes <game folder>     the folder holding data/defines/tiles.json (the repository root will do)

  Tileset JSON: TKMResTileset.SaveToJson writes, under Free Pascal, what JsonDataObjects writes under
  Delphi. Without aCompact, Delphi skips zero and False values; that output must equal the
  repository's tiles.json, which Delphi wrote, once its whitespace is removed. The compact form, which
  the data CRC is taken over, differs only in also writing the skipped values.

  Base64: TKMemoryStream.ToBase64 and LoadFromBase64, against RFC 4648 section 10.

  Split: StrSplitA, against what Delphi's SplitString returns.

  Sentinels: a Single holding NOT_REACHABLE_DEST_VALUE or FLOAT_PARAM_NONE compares equal to it,
  as under Delphi, whose MaxSingle is exact. Free Pascal's Math.MaxSingle is not.

  Comparisons: AnsiCompareStr, AnsiCompareText, AnsiSameText and a case-insensitive TStringList
  work. Without a collation table (KM_WebInit) they all failed with "Widestring manager not
  available". As with Windows' CompareString, "apple" sorts before "Zebra"; a comparison of
  character codes would put "Zebra" first.

  Food threshold: a warrior orders food below TROOPS_FEED_MAX_CONDITION, 1485, as in the Delphi
  build, which folds UNIT_MAX_CONDITION * TROOPS_FEED_MAX (2700 * 0.55) in 80-bit precision. In
  64-bit precision (WebAssembly) that product comes out a hair above 1485.

  Command check: KaMRandom(MaxInt), stored with every command and compared in a replay, is the seed itself, as
  in the Delphi build. Natively it came out one below for about half of the seeds, and replays stopped there. }
{$I KaM_Remake.inc}

uses
  {$IFDEF LINUX}cthreads,{$ENDIF}
  KM_WebInit,
  SysUtils, Classes, StrUtils,
  Math,
  KM_Defaults, KM_CommonClasses, KM_CommonUtils, KM_ResTileset, KM_HandLogistics, KM_ScriptingEvents;

var
  gFailed: Boolean = False;


procedure Report(aPass: Boolean; const aName, aDetail: string);
begin
  if aPass then
    WriteLn('PASS'#9, aName, #9, aDetail)
  else
  begin
    WriteLn('FAIL'#9, aName, #9, aDetail);
    gFailed := True;
  end;
end;


function StreamText(aStream: TStream): RawByteString;
begin
  SetLength(Result, aStream.Size);
  aStream.Position := 0;
  if aStream.Size > 0 then
    aStream.ReadBuffer(Result[1], aStream.Size);
end;


// JSON text without whitespace outside strings
function Minify(const aText: RawByteString): RawByteString;
var
  I, N: Integer;
  inString: Boolean;
begin
  SetLength(Result, Length(aText));
  N := 0;
  inString := False;
  for I := 1 to Length(aText) do
  begin
    if aText[I] = '"' then
      inString := not inString; // tiles.json holds no escaped quotes
    if inString or not (aText[I] in [' ', #9, #10, #13]) then
    begin
      Inc(N);
      Result[N] := aText[I];
    end;
  end;
  SetLength(Result, N);
end;


function FirstDifference(const A, B: RawByteString): string;
var
  I: Integer;
begin
  I := 1;
  while (I <= Length(A)) and (I <= Length(B)) and (A[I] = B[I]) do
    Inc(I);
  Result := Format('first difference at byte %d: ours "%s", file "%s"', [I, Copy(A, I - 20, 60), Copy(B, I - 20, 60)]);
end;


procedure CheckTileset;
const
  COMPACT_START = '{"Tiles":[{"ID":0,"Walkable":true,"Roadable":true,"Stone":0,';
var
  tileset: TKMResTileset;
  ours, compact: TKMemoryStream;
  fileText: TFileStream;
  expected, actual: RawByteString;
begin
  tileset := TKMResTileset.Create;
  ours := TKMemoryStreamBinary.Create;
  compact := TKMemoryStreamBinary.Create;
  fileText := TFileStream.Create(ExeDir + 'data' + PathDelim + 'defines' + PathDelim + 'tiles.json', fmOpenRead);
  try
    tileset.SaveToJson(False, ours);
    actual := StreamText(ours);
    expected := Minify(StreamText(fileText));
    if actual = expected then
      Report(True, 'tileset.json-skipping-defaults', Format('%d bytes, identical to tiles.json without whitespace', [Length(actual)]))
    else
      Report(False, 'tileset.json-skipping-defaults', FirstDifference(actual, expected));

    tileset.SaveToJson(True, compact);
    Report((compact.Size > ours.Size) and (Copy(StreamText(compact), 1, Length(COMPACT_START)) = COMPACT_START),
           'tileset.json-compact', Format('%d bytes; tileset CRC %.8x', [compact.Size, tileset.CRC]));
  finally
    fileText.Free;
    compact.Free;
    ours.Free;
    tileset.Free;
  end;
end;


procedure CheckBase64;
const
  // RFC 4648, section 10
  VECTORS: array [0..6, 0..1] of RawByteString = (
    ('', ''), ('f', 'Zg=='), ('fo', 'Zm8='), ('foo', 'Zm9v'),
    ('foob', 'Zm9vYg=='), ('fooba', 'Zm9vYmE='), ('foobar', 'Zm9vYmFy'));
var
  I: Integer;
  S: TKMemoryStream;
  encoded: string;
  allPass: Boolean;
  detail: string;
begin
  allPass := True;
  detail := '';
  for I := Low(VECTORS) to High(VECTORS) do
  begin
    S := TKMemoryStreamBinary.Create;
    try
      if VECTORS[I, 0] <> '' then
        S.WriteBuffer(VECTORS[I, 0][1], Length(VECTORS[I, 0]));
      encoded := S.ToBase64;
      if encoded <> VECTORS[I, 1] then
      begin
        allPass := False;
        detail := detail + Format(' encode("%s") = "%s", expected "%s";', [VECTORS[I, 0], encoded, VECTORS[I, 1]]);
      end;
    finally
      S.Free;
    end;

    S := TKMemoryStreamBinary.Create;
    try
      S.LoadFromBase64(VECTORS[I, 1]);
      if StreamText(S) <> VECTORS[I, 0] then
      begin
        allPass := False;
        detail := detail + Format(' decode("%s") = "%s";', [VECTORS[I, 1], StreamText(S)]);
      end;
    finally
      S.Free;
    end;
  end;
  if allPass then
    detail := 'RFC 4648 vectors, both directions';
  Report(allPass, 'base64', detail);
end;



procedure CheckSplit;
const
  // input, delimiters, expected items joined with | (Delphi's SplitString: each delimiter
  // character splits, an empty input gives no items)
  CASES: array [0..5, 0..2] of string = (
    ('', ';', ''), ('a', ';', 'a'), ('a;b;', ';', 'a|b|'), (';', ';', '|'),
    ('1,2;3', ',;', '1|2|3'), ('1,22,333,4,5,6', ',', '1|22|333|4|5|6'));
  EXPECTED_COUNT: array [0..5] of Integer = (0, 1, 3, 2, 3, 6);
var
  I, K: Integer;
  items: TAnsiStringArray;
  joined, detail: string;
begin
  detail := '';
  for I := Low(CASES) to High(CASES) do
  begin
    items := StrSplitA(CASES[I, 0], CASES[I, 1]);
    joined := '';
    for K := 0 to High(items) do
      joined := joined + IfThen(K > 0, '|', '') + string(items[K]);
    if (Length(items) <> EXPECTED_COUNT[I]) or (joined <> CASES[I, 2]) then
      detail := detail + Format(' "%s" by "%s": %d items "%s";', [CASES[I, 0], CASES[I, 1], Length(items), joined]);
  end;
  Report(detail = '', 'split', IfThen(detail = '', 'six cases as Delphi''s SplitString', detail));
end;


procedure CheckFoodThreshold;
var
  condition: Integer;
begin
  condition := 1485;
  Report((TROOPS_FEED_MAX_CONDITION = 1485) and not (condition < TROOPS_FEED_MAX_CONDITION), 'food-threshold',
    Format('%d; the product itself is above 1485 here: %s',
      [TROOPS_FEED_MAX_CONDITION, BoolToStr(condition < UNIT_MAX_CONDITION * TROOPS_FEED_MAX, True)]));
end;


procedure CheckCommandCheck;
const
  COUNT = 1000000;
var
  I, seed, other: Integer;
begin
  seed := 4;
  other := 0;
  for I := 1 to COUNT do
    if KaMRandomWSeed(seed, MaxInt) <> seed then
      Inc(other);
  Report(other = 0, 'command-check', Format('%d of %d draws are not their seed', [other, COUNT]));
end;


procedure CheckComparisons;
var
  list: TStringList;
  pass: Boolean;
  detail: string;
begin
  detail := '';
  list := TStringList.Create;
  try
    try
      list.Add('Zebra');
      list.Add('apple');
      list.Add('Apple');
      list.Sort;
      // The two apples compare equal, so the sort may put either first
      pass := (AnsiCompareStr('apple', 'Zebra') < 0) and (AnsiCompareText('ABC', 'abd') < 0)
          and AnsiSameText('ABC', 'abc') and (list.IndexOf('ZEBRA') = 2)
          and SameText(list[0], 'apple') and SameText(list[1], 'apple');
      detail := 'sorted: ' + list.CommaText;
    except
      on E: Exception do
      begin
        pass := False;
        detail := E.ClassName + ': ' + E.Message;
      end;
    end;
  finally
    list.Free;
  end;
  Report(pass, 'comparisons', detail);
end;


procedure CheckSentinels;
var
  value: Single;
  pass: Boolean;
begin
  value := NOT_REACHABLE_DEST_VALUE;
  pass := value = NOT_REACHABLE_DEST_VALUE;
  value := FLOAT_PARAM_NONE;
  pass := pass and (value = FLOAT_PARAM_NONE);
  // The reason for the two constants: the runtime's own MaxSingle does not survive a Single
  value := MaxSingle;
  Report(pass, 'sentinels', Format('a Single equals both; Math.MaxSingle stored in a Single equals itself: %s',
    [BoolToStr(value = MaxSingle, True)]));
end;

begin
  if ParamCount < 1 then
  begin
    WriteLn(StdErr, 'usage: t_fpc_fixes <game folder>');
    Halt(2);
  end;
  ExeDir := IncludeTrailingPathDelimiter(ParamStr(1));
  CheckTileset;
  CheckBase64;
  CheckSplit;
  CheckSentinels;
  CheckComparisons;
  CheckFoodThreshold;
  CheckCommandCheck;
  if gFailed then
    Halt(1);
end.
