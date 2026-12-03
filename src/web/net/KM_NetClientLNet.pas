unit KM_NetClientLNet;
{ Web replacement for the LNet TCP client (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.1).
  Same public members as src/net/KM_NetClientLNet.pas. The WebSocket implementation comes with
  work package P7.1; until then a connection attempt fails, reported from UpdateStateIdle as the
  LNet client reports its events. }
{$I KaM_Remake.inc}
interface
uses
  Classes, SysUtils;

const
  MAX_SEND_BUFFER = 1048576; //1 MB

type
  TNotifyDataEvent = procedure(aData: Pointer; aLength: Cardinal) of object;

  TKMNetClientLNet = class
  private
    fOnError: TGetStrProc;
    fOnConnectSucceed: TNotifyEvent;
    fOnConnectFailed: TGetStrProc;
    fOnSessionDisconnected: TNotifyEvent;
    fOnRecieveData: TNotifyDataEvent;
    fPendingFailure: string;
  public
    function MyIPString: string;
    function SendBufferEmpty: Boolean;
    procedure ConnectTo(const aAddress: string; const aPort: Word);
    procedure Disconnect;
    procedure SendData(aData: Pointer; aLength: Cardinal);
    procedure SetHandleBackgrounException;
    procedure UpdateStateIdle;
    property OnError: TGetStrProc write fOnError;
    property OnConnectSucceed: TNotifyEvent write fOnConnectSucceed;
    property OnConnectFailed: TGetStrProc write fOnConnectFailed;
    property OnSessionDisconnected: TNotifyEvent write fOnSessionDisconnected;
    property OnRecieveData: TNotifyDataEvent write fOnRecieveData;
  end;

implementation

function TKMNetClientLNet.MyIPString: string;
begin
  Result := '';
end;


function TKMNetClientLNet.SendBufferEmpty: Boolean;
begin
  Result := True;
end;


procedure TKMNetClientLNet.ConnectTo(const aAddress: string; const aPort: Word);
begin
  fPendingFailure := 'Online play is not available in this build yet';
end;


procedure TKMNetClientLNet.Disconnect;
begin
  fPendingFailure := '';
end;


procedure TKMNetClientLNet.SendData(aData: Pointer; aLength: Cardinal);
begin
end;


procedure TKMNetClientLNet.SetHandleBackgrounException;
begin
end;


procedure TKMNetClientLNet.UpdateStateIdle;
var
  msg: string;
begin
  if fPendingFailure = '' then Exit;
  msg := fPendingFailure;
  fPendingFailure := '';
  if Assigned(fOnConnectFailed) then
    fOnConnectFailed(msg);
end;

end.
