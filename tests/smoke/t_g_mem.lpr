{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_g_mem;
{ T1g: buffers crossing the boundary as pointer and length; memory growth. }
{$mode delphi}{$H+}

uses
  SysUtils, smoke_common;

var
  gBlocks: array of Pointer;

function kmr_alloc(aSize: LongInt): Pointer;
begin
  GetMem(Result, aSize);
end;

procedure kmr_free(aPtr: Pointer);
begin
  FreeMem(aPtr);
end;

// The host writes UTF-8 text into a buffer it got from kmr_alloc; we answer through host_log
procedure echo_upper(aText: PAnsiChar; aLen: LongInt);
var S: AnsiString;
begin
  SetString(S, aText, aLen);
  HostLog('echo:' + UpperCase(S) + ':' + IntToStr(aLen));
end;

function sum_bytes(aData: PByte; aLen: LongInt): LongInt;
var I: Integer;
begin
  Result := 0;
  for I := 0 to aLen - 1 do
    Inc(Result, PByte(NativeUInt(aData) + NativeUInt(I))^);
end;

// Allocates and keeps aMegabytes, touching every page, to force the memory to grow
function grow(aMegabytes: LongInt): LongInt;
var
  P: PByte;
  I: Integer;
begin
  GetMem(P, aMegabytes * 1024 * 1024);
  I := 0;
  while I < aMegabytes * 1024 * 1024 do
  begin
    PByte(NativeUInt(P) + NativeUInt(I))^ := 1;
    Inc(I, 4096);
  end;
  SetLength(gBlocks, Length(gBlocks) + 1);
  gBlocks[High(gBlocks)] := P;
  Result := Length(gBlocks);
end;

procedure TestAlloc;
var P: PByte;
begin
  P := kmr_alloc(1000);
  FillChar(P^, 1000, 2);
  Check('g.alloc-fill-sum', sum_bytes(P, 1000) = 2000);
  kmr_free(P);
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run, kmr_alloc, kmr_free, echo_upper, sum_bytes, grow;
{$ENDIF}

begin
  RegisterTest('g.alloc', TestAlloc);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
