{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c6_thread;
{ T1c: what the thread API does on a target without threads (decision D6).
  The game calls TThread.Synchronize with anonymous procedures from its scanners. }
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
  RegisterTest('c.thread.monitor', TestMonitor);
  RegisterTest('c.thread.create', TestCreateThread);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
