unit BaseUnix;
{ Stand-in for Free Pascal's BaseUnix on WebAssembly (Docs/WebPort/DESIGN.md 1.2 and 2).
  The web build defines UNIX, so the game takes its Unix branches, but WASI has no Unix units.
  Used by: KM_CommonUtils (UTCNow). Declares what those branches call, over WASI's clock.
  Only on the WebAssembly unit path; native headless builds use the real unit. }
{$MODE Delphi}{$H+}

interface

type
  TTimeVal = record
    tv_sec: Int64;
    tv_usec: Int64;
  end;
  PTimeVal = ^TTimeVal;

  TTimeZone = record
    tz_minuteswest: LongInt;
    tz_dsttime: LongInt;
  end;
  PTimeZone = ^TTimeZone;

// Wall-clock time as seconds and microseconds since 1970 (UTC). The time zone is not known
// inside the module and is reported as UTC.
function fpGetTimeOfDay(tp: PTimeVal; tzp: PTimeZone): LongInt;

implementation

uses
  WasiAPI;


function fpGetTimeOfDay(tp: PTimeVal; tzp: PTimeZone): LongInt;
var
  ns: __wasi_timestamp_t;
begin
  if __wasi_clock_time_get(__WASI_CLOCKID_REALTIME, 1000, @ns) <> __WASI_ERRNO_SUCCESS then
    Exit(-1);
  if tp <> nil then
  begin
    tp^.tv_sec := ns div 1000000000;
    tp^.tv_usec := (ns mod 1000000000) div 1000;
  end;
  if tzp <> nil then
  begin
    tzp^.tz_minuteswest := 0;
    tzp^.tz_dsttime := 0;
  end;
  Result := 0;
end;

end.
