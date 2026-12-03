unit FPTimer;
{ Stand-in for Free Pascal's FPTimer on WebAssembly (Docs/WebPort/DESIGN.md 2). Free Pascal does
  not build FPTimer for WASI, which has no threads to run it on.
  Used by: KM_NetServer, the in-process game server, which the web build never starts (work
  package P1.8). The timer keeps its settings and never fires. Only on the WebAssembly unit path. }
{$MODE Delphi}{$H+}

interface

uses
  Classes;

type
  TFPTimer = class(TComponent)
  private
    fInterval: Cardinal;
    fEnabled: Boolean;
    fOnTimer: TNotifyEvent;
  public
    procedure StartTimer;
    procedure StopTimer;
    property Interval: Cardinal read fInterval write fInterval;
    property Enabled: Boolean read fEnabled write fEnabled;
    property OnTimer: TNotifyEvent read fOnTimer write fOnTimer;
  end;

implementation


procedure TFPTimer.StartTimer;
begin
  fEnabled := True;
end;


procedure TFPTimer.StopTimer;
begin
  fEnabled := False;
end;

end.
