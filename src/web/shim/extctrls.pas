unit ExtCtrls;
{ Stand-in for the LCL's ExtCtrls (Docs/WebPort/DESIGN.md 2 and 4): TTimer only.
  Nothing runs in the background on the web: the platform layer calls FireDueTimers from its
  frame loop (DESIGN.md 4, step 1), and each enabled timer fires at most once per call. }
{$MODE Delphi}{$H+}

interface

uses
  Classes;

type
  TTimer = class(TComponent)
  private
    fEnabled: Boolean;
    fInterval: Cardinal;
    fOnTimer: TNotifyEvent;
    fLastFired: Cardinal;
    procedure SetEnabled(aValue: Boolean);
  public
    constructor Create(aOwner: TComponent); override;
    destructor Destroy; override;
    property Enabled: Boolean read fEnabled write SetEnabled;
    property Interval: Cardinal read fInterval write fInterval;
    property OnTimer: TNotifyEvent read fOnTimer write fOnTimer;
  end;

// Called by the platform layer with a millisecond clock
procedure FireDueTimers(aNowMs: Cardinal);

implementation

uses
  SysUtils;

var
  gTimers: TList;


constructor TTimer.Create(aOwner: TComponent);
begin
  inherited;
  fEnabled := True;
  fInterval := 1000;
  fLastFired := GetTickCount64;
  gTimers.Add(Self);
end;


destructor TTimer.Destroy;
begin
  gTimers.Remove(Self);
  inherited;
end;


procedure TTimer.SetEnabled(aValue: Boolean);
begin
  if aValue and not fEnabled then
    fLastFired := GetTickCount64;
  fEnabled := aValue;
end;


procedure FireDueTimers(aNowMs: Cardinal);
var
  I: Integer;
  T: TTimer;
begin
  // Backwards: a handler may free its own timer
  for I := gTimers.Count - 1 downto 0 do
  begin
    if I >= gTimers.Count then Continue;
    T := TTimer(gTimers[I]);
    if T.fEnabled and Assigned(T.fOnTimer) and (aNowMs - T.fLastFired >= T.fInterval) then
    begin
      T.fLastFired := aNowMs;
      T.fOnTimer(T);
    end;
  end;
end;


initialization
  gTimers := TList.Create;

finalization
  gTimers.Free;

end.
