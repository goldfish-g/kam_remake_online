{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c6_thread;
{ T1c: what the thread API does on a target without threads (decision D6).
  The game calls TThread.Synchronize with anonymous procedures from its scanners.
  Without a thread manager the runtime disposed of each Synchronize entry twice and released a
  closure through freed memory (toolchain patch 0005); the repeated test catches that. }
{$mode delphi}{$H+}
{$modeswitch anonymousfunctions}
{$modeswitch functionreferences}

uses
  {$IFDEF UNIX}cthreads,{$ENDIF}
  SysUtils, Classes, smoke_common;

type
  TWorker = class(TThread)
  public
    Ran: Boolean;
    procedure Execute; override;
  end;

procedure TWorker.Execute;
begin
  Ran := True;
end;

procedure TestSynchronizeOnMain;
var Flag: Boolean;
begin
  Flag := False;
  TThread.Synchronize(nil, procedure
    begin
      Flag := True;
    end);
  Check('c.thread.synchronize-on-main-thread-runs-inline', Flag);
end;

type
  TCounter = class
    N: Integer;
    procedure Bump;
  end;

procedure TCounter.Bump;
begin
  Inc(N);
end;

// As the game's scanners call it: many times, with closures and with methods
procedure TestSynchronizeRepeated;
var
  I, count: Integer;
  before, after: PtrUInt;
  counter: TCounter;
begin
  counter := TCounter.Create;
  try
    count := 0;
    before := GetFPCHeapStatus.CurrHeapUsed;
    for I := 1 to 1000 do
    begin
      TThread.Synchronize(nil, procedure
        begin
          Inc(count);
        end);
      TThread.Synchronize(nil, counter.Bump);
    end;
    after := GetFPCHeapStatus.CurrHeapUsed;
    // Each call allocates an entry and frees it; disposing of it twice shows as a shrinking heap
    Check('c.thread.synchronize-repeated', (count = 1000) and (counter.N = 1000) and (Abs(Int64(after) - Int64(before)) < 4096),
      Format('closures %d, methods %d, heap in use before %d, after %d', [count, counter.N, before, after]));
  finally
    counter.Free;
  end;
end;

procedure TestMonitor;
var Obj: TObject;
begin
  Obj := TObject.Create;
  try
    TMonitor.Enter(Obj);
    TMonitor.Exit(Obj);
    Check('c.thread.tmonitor-enter-exit', True);
  finally
    Obj.Free;
  end;
end;

procedure TestCreateThread;
var W: TWorker;
begin
  try
    W := TWorker.Create(False);
    try
      W.WaitFor;
      Info('c.thread.create-real-thread', 'created; ran=' + BoolToStr(W.Ran, True));
    finally
      W.Free;
    end;
  except
    on E: Exception do
      Info('c.thread.create-real-thread', 'exception ' + E.ClassName + ': ' + E.Message);
  end;
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('c.thread.synchronize', TestSynchronizeOnMain);
  RegisterTest('c.thread.synchronize-repeated', TestSynchronizeRepeated);
  RegisterTest('c.thread.monitor', TestMonitor);
  RegisterTest('c.thread.create', TestCreateThread);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
