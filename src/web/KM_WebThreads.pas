unit KM_WebThreads;
{ Stand-in for TThread in web-port builds (work package P1.7 of Docs/WebPort/WORK.md).

  WebAssembly has no threads: creating one raises nothing and its Execute never runs, so the
  campaign, map and save lists would stay empty (trial T2). Under KMR_WEB the game's scanners,
  the old-logs deleter and the sound initialisation use this class instead of TThread. It has
  the members they use. A native KMR_WEB build then starts no thread either, so both targets
  run the same code in the same order.

  A started object does not run at once: it waits in a queue until the main loop calls
  RunPending, where the desktop build calls CheckSynchronize. The game depends on that delay.
  The campaigns page starts its scan before it creates the controls the scan's handlers fill,
  and the main menu creates the page that the completion handler refreshes after the scan has
  started. A thread's results reach the main thread only through Synchronize, which runs in
  CheckSynchronize, so they come later too.

  What else a thread would do differently, and why it does not matter here:
  - Execute runs to completion in one go. TThread.Synchronize, which the scanners call, runs
    its method at once on the main thread. An Execute that has to wait for something calls
    GoOnLater and returns: it is called again at the next RunPending.
  - WaitFor runs a queued object on the spot, as waiting on the main thread processes a
    thread's Synchronize calls. An object terminated before it ran skips Execute; its
    OnTerminate still fires. }
{$I KaM_Remake.inc}
interface
uses
  Classes,
  KM_CommonTypes;

type
  TKMInlineThread = class
  private
    fCreateSuspended: Boolean;
    fStarted: Boolean;
    fFinished: Boolean;
    fTerminated: Boolean;
    fGoesOn: Boolean;
    fIsWaitedFor: Boolean;
    fFreeOnTerminate: Boolean;
    fOnTerminate: TNotifyEvent;
    fFatalException: TObject;
    fProc: TProc;
    function GetThreadID: TThreadID;
    procedure Run;
  protected
    procedure Execute; virtual;
    // For Execute: there is more to do, at the next RunPending
    procedure GoOnLater;
    // Somebody waits for the end: Execute has to come to it now, whatever it takes
    property IsWaitedFor: Boolean read fIsWaitedFor;
    property Terminated: Boolean read fTerminated;
  public
    constructor Create(aCreateSuspended: Boolean);
    destructor Destroy; override;
    procedure AfterConstruction; override;

    // As TThread.CreateAnonymousThread: suspended, freed when done; Start queues aProc
    class function CreateAnonymousThread(const aProc: TProc): TKMInlineThread;
    // Runs every queued object, including any queued meanwhile. Call it from the main loop.
    class procedure RunPending;
    // How many objects have run (for tests)
    class function RunCount: Integer;

    procedure Start;
    procedure Terminate;
    function WaitFor: Integer;

    property Finished: Boolean read fFinished;
    property FreeOnTerminate: Boolean read fFreeOnTerminate write fFreeOnTerminate;
    property OnTerminate: TNotifyEvent read fOnTerminate write fOnTerminate;
    // An exception that escaped Execute, kept as TThread keeps it
    property FatalException: TObject read fFatalException;
    // There is no thread; the game passes this only to TThread.NameThreadForDebugging
    property ThreadID: TThreadID read GetThreadID;
  end;


implementation
uses
  SysUtils, Generics.Collections;

var
  gPending: TList<TKMInlineThread>;
  gGoOn: TList<TKMInlineThread>; // has run in this RunPending, and goes on at the next
  gRunCount: Integer;


constructor TKMInlineThread.Create(aCreateSuspended: Boolean);
begin
  inherited Create;
  fCreateSuspended := aCreateSuspended;
end;


destructor TKMInlineThread.Destroy;
begin
  // Freed before it ran: it must not run later
  if gPending <> nil then
  begin
    gPending.Remove(Self);
    gGoOn.Remove(Self);
  end;
  fFatalException.Free;
  inherited;
end;


// A thread created running starts once every constructor has finished
procedure TKMInlineThread.AfterConstruction;
begin
  inherited;
  if not fCreateSuspended then
    Start;
end;


class function TKMInlineThread.CreateAnonymousThread(const aProc: TProc): TKMInlineThread;
begin
  Result := TKMInlineThread.Create(True);
  Result.fProc := aProc;
  Result.FreeOnTerminate := True;
end;


class procedure TKMInlineThread.RunPending;
var
  thread: TKMInlineThread;
begin
  while gPending.Count > 0 do
  begin
    thread := gPending[0];
    gPending.Delete(0);
    thread.Run;
  end;
  gPending.AddRange(gGoOn);
  gGoOn.Clear;
end;


class function TKMInlineThread.RunCount: Integer;
begin
  Result := gRunCount;
end;


function TKMInlineThread.GetThreadID: TThreadID;
begin
  Result := Default(TThreadID);
end;


procedure TKMInlineThread.Execute;
begin
  if Assigned(fProc) then
    fProc();
end;


procedure TKMInlineThread.GoOnLater;
begin
  fGoesOn := True;
end;


procedure TKMInlineThread.Run;
begin
  Inc(gRunCount);
  fGoesOn := False;
  if not fTerminated then
  try
    Execute;
  except
    // An exception ends a thread quietly and stays in FatalException
    fFatalException := TObject(AcquireExceptionObject);
  end;

  if fGoesOn and not fTerminated and not fIsWaitedFor and (fFatalException = nil) then
  begin
    gGoOn.Add(Self);
    Exit;
  end;
  fFinished := True;

  if Assigned(fOnTerminate) then
    fOnTerminate(Self);

  if fFreeOnTerminate then
    Free;
end;


procedure TKMInlineThread.Start;
begin
  if fStarted then Exit;
  fStarted := True;
  gPending.Add(Self);
end;


procedure TKMInlineThread.Terminate;
begin
  fTerminated := True;
end;


function TKMInlineThread.WaitFor: Integer;
begin
  Result := 0;
  fIsWaitedFor := True;
  if fStarted and not fFinished and ((gPending.Remove(Self) >= 0) or (gGoOn.Remove(Self) >= 0)) then
    Run;
end;


initialization
  gPending := TList<TKMInlineThread>.Create;
  gGoOn := TList<TKMInlineThread>.Create;

finalization
  // Objects still queued at exit never ran; their owners free them, or nobody does, as with a
  // thread still running at exit
  FreeAndNil(gPending);
  FreeAndNil(gGoOn);

end.
