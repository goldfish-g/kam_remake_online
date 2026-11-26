unit smoke_common;
{ Shared plumbing for the T1 smoke tests (Docs/WebPort/PLAN.md, trial T1).

  Each test file is a library on WebAssembly and a program natively, so the same
  checks run on both and their output can be compared line by line.

  Output format, one line per result:  STATUS <tab> name <tab> detail
  STATUS is PASS, FAIL or INFO (a value recorded for comparison, not judged here). }
{$mode delphi}{$H+}

interface

uses
  SysUtils;

type
  TTestProc = procedure;

procedure RegisterTest(const aName: AnsiString; aProc: TTestProc);
procedure Check(const aName: AnsiString; aCond: Boolean; const aDetail: AnsiString = '');
procedure Info(const aName, aDetail: AnsiString);
procedure HostLog(const S: AnsiString);
function HostNowMs: Double;
function HexOf(const aValue; aSize: Integer): AnsiString;

// Exported from every test library; the host calls each test separately so that
// a trap in one test cannot hide the results of the others.
function smoke_count: LongInt;
procedure smoke_run(aIndex: LongInt);
// Natively there is no host: run everything from the main block.
procedure SmokeRunAllNative;

implementation

uses
  Math;

const
  ST_FAIL = 0;
  ST_PASS = 1;
  ST_INFO = 2;

{$IFDEF CPUWASM32}
procedure host_log(p: PAnsiChar; len: LongInt); external 'kmr' name 'host_log';
procedure host_begin(p: PAnsiChar; len: LongInt); external 'kmr' name 'host_begin';
procedure host_report(name: PAnsiChar; nameLen: LongInt; status: LongInt; detail: PAnsiChar; detailLen: LongInt); external 'kmr' name 'host_report';
function host_now_ms: Double; external 'kmr' name 'host_now_ms';
{$ELSE}
procedure host_log(p: PAnsiChar; len: LongInt);
var S: AnsiString;
begin
  SetString(S, p, len);
  WriteLn('LOG'#9, S);
end;

procedure host_begin(p: PAnsiChar; len: LongInt);
begin
end;

procedure host_report(name: PAnsiChar; nameLen: LongInt; status: LongInt; detail: PAnsiChar; detailLen: LongInt);
const
  NAMES: array [0..2] of AnsiString = ('FAIL', 'PASS', 'INFO');
var N, D: AnsiString;
begin
  SetString(N, name, nameLen);
  SetString(D, detail, detailLen);
  WriteLn(NAMES[status], #9, N, #9, D);
end;

function host_now_ms: Double;
begin
  Result := GetTickCount64;
end;
{$ENDIF}

var
  gTests: array of record
    Name: AnsiString;
    Proc: TTestProc;
  end;

procedure Report(const aName: AnsiString; aStatus: LongInt; const aDetail: AnsiString);
begin
  host_report(PAnsiChar(aName), Length(aName), aStatus, PAnsiChar(aDetail), Length(aDetail));
end;

procedure RegisterTest(const aName: AnsiString; aProc: TTestProc);
begin
  SetLength(gTests, Length(gTests) + 1);
  gTests[High(gTests)].Name := aName;
  gTests[High(gTests)].Proc := aProc;
end;

procedure Check(const aName: AnsiString; aCond: Boolean; const aDetail: AnsiString = '');
begin
  if aCond then
    Report(aName, ST_PASS, aDetail)
  else
    Report(aName, ST_FAIL, aDetail);
end;

procedure Info(const aName, aDetail: AnsiString);
begin
  Report(aName, ST_INFO, aDetail);
end;

procedure HostLog(const S: AnsiString);
begin
  host_log(PAnsiChar(S), Length(S));
end;

function HostNowMs: Double;
begin
  Result := host_now_ms;
end;

function HexOf(const aValue; aSize: Integer): AnsiString;
var
  I: Integer;
  P: PByte;
begin
  // Most significant byte first, so the text reads like the number (little-endian memory)
  Result := '';
  P := @aValue;
  for I := aSize - 1 downto 0 do
    Result := Result + IntToHex(PByte(NativeUInt(P) + NativeUInt(I))^, 2);
end;

function smoke_count: LongInt;
begin
  Result := Length(gTests);
end;

procedure smoke_run(aIndex: LongInt);
begin
  if (aIndex < 0) or (aIndex > High(gTests)) then Exit;
  host_begin(PAnsiChar(gTests[aIndex].Name), Length(gTests[aIndex].Name));
  try
    gTests[aIndex].Proc();
  except
    on E: Exception do
      Report(gTests[aIndex].Name + ' (unhandled exception)', ST_FAIL, E.ClassName + ': ' + E.Message);
    else
      Report(gTests[aIndex].Name + ' (unhandled exception)', ST_FAIL, 'not an Exception descendant');
  end;
end;

procedure SmokeRunAllNative;
var I: Integer;
begin
  for I := 0 to High(gTests) do
    smoke_run(I);
end;

initialization
  // The game runs with floating-point exceptions masked (Set8087CW($133F) on Delphi).
  // WebAssembly has none to mask; natively Free Pascal leaves them on, so mask them here.
  SetExceptionMask([exInvalidOp, exDenormalized, exZeroDivide, exOverflow, exUnderflow, exPrecision]);

end.
