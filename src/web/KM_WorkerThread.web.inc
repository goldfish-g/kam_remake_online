{ Web build of KM_WorkerThread (Docs/WebPort/DESIGN.md 1.4; decision D6; work package P1.7).
  No threads in the web build: every task runs at once on the calling thread, followed by its
  OnDone callback, the same order the worker thread uses. Public members as in the desktop
  unit. fSynchronousExceptionMode is kept for callers that set it; everything is synchronous
  here anyway. }

interface
uses
  Classes, SysUtils,
  KM_CommonTypes;

type
  TKMWorkerThread = class
  private
    fWorkerThreadName: string;
  public
    //Special mode for exception handling. Runs work synchronously inside QueueWork
    fSynchronousExceptionMode: Boolean;

    constructor Create(const aThreadName: string = '');

    procedure QueueWork(aProc: TProc; aTaskName: string = '');
    // It is a bit odd that we want the callback to return the aTaskName
    procedure QueueWorkAndCallback(aProc: TProc; aOnDone: TProc<String> = nil; aTaskName: string = '');
    procedure QueueWorkAndLog(aProc: TProc; aTaskName: string = '');

    procedure WaitForAllWorkToComplete;
  end;


  // Holder of WorkerThread
  TKMWorkerThreadHolder = class
  private
    fWorkerThread: TKMWorkerThread;
  public
    constructor Create(const aThreadName: String);
    destructor Destroy; override;

    property Worker: TKMWorkerThread read fWorkerThread write fWorkerThread;
  end;


implementation
uses
  KM_Log;


{ TKMWorkerThread }
constructor TKMWorkerThread.Create(const aThreadName: string = '');
begin
  inherited Create;
  fWorkerThreadName := aThreadName;
end;


procedure TKMWorkerThread.QueueWork(aProc: TProc; aTaskName: string = '');
begin
  QueueWorkAndCallback(aProc, nil, aTaskName);
end;


procedure TKMWorkerThread.QueueWorkAndCallback(aProc: TProc; aOnDone: TProc<String> = nil; aTaskName: string = '');
begin
  aProc();
  if Assigned(aOnDone) then
    aOnDone(aTaskName);
end;


procedure TKMWorkerThread.QueueWorkAndLog(aProc: TProc; aTaskName: string = '');
begin
  aProc();
  gLog.AddTime('Job "%s" is completed', [aTaskName]);
end;


// All work is already done by the time this is called
procedure TKMWorkerThread.WaitForAllWorkToComplete;
begin
end;


{ TKMWorkerThreadHolder }
constructor TKMWorkerThreadHolder.Create(const aThreadName: String);
begin
  inherited Create;
  fWorkerThread := TKMWorkerThread.Create(aThreadName);
end;


destructor TKMWorkerThreadHolder.Destroy;
begin
  FreeAndNil(fWorkerThread);
  inherited;
end;

