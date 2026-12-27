unit KM_NetClientLNet;
{ Web replacement for the LNet TCP client (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.1).
  Same public members as src/net/KM_NetClientLNet.pas. The bytes go through a WebSocket to the site's
  relay, which holds the TCP connection to the server. As with LNet, everything is reported from
  UpdateStateIdle. Builds without a browser have no connection: every attempt fails there. }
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
    fConn: Integer; // 0 for none
    fConnected: Boolean;
    fBuffer: array of Byte;

    fOnError: TGetStrProc;
    fOnConnectSucceed: TNotifyEvent;
    fOnConnectFailed: TGetStrProc;
    fOnSessionDisconnected: TNotifyEvent;
    fOnRecieveData: TNotifyDataEvent;
    procedure Receive;
  public
    destructor Destroy; override;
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
uses
  KM_HostNet;


destructor TKMNetClientLNet.Destroy;
begin
  Disconnect;

  inherited;
end;


function TKMNetClientLNet.MyIPString: string;
begin
  Result := '';
end;


function TKMNetClientLNet.SendBufferEmpty: Boolean;
begin
  Result := (fConn = 0) or (net_unsent(fConn) = 0);
end;


procedure TKMNetClientLNet.ConnectTo(const aAddress: string; const aPort: Word);
var
  s: UTF8String;
begin
  Disconnect;
  s := UTF8String(aAddress);
  fConn := net_open(PAnsiChar(s), Length(s), aPort);
end;


procedure TKMNetClientLNet.Disconnect;
begin
  if fConn <> 0 then
    net_close(fConn); // what was sent still goes out
  fConn := 0;
  fConnected := False;
end;


procedure TKMNetClientLNet.SendData(aData: Pointer; aLength: Cardinal);
begin
  if not fConnected then Exit;

  if net_unsent(fConn) >= MAX_SEND_BUFFER then
    fOnError('Web Client Error: Send buffer full')
  else
    net_send(fConn, aData, aLength);
end;


procedure TKMNetClientLNet.SetHandleBackgrounException;
begin
  // Do nothing: there is no background here
end;


// What is done with the data can end this connection, or begin another
procedure TKMNetClientLNet.Receive;
const
  BUFFER_SIZE = 65536;
var
  conn, size: Integer;
begin
  if fBuffer = nil then
    SetLength(fBuffer, BUFFER_SIZE);

  conn := fConn;
  repeat
    size := net_read(conn, @fBuffer[0], BUFFER_SIZE);
    if size > 0 then
      fOnRecieveData(@fBuffer[0], size);
  until (size <= 0) or (fConn <> conn);
end;


procedure TKMNetClientLNet.UpdateStateIdle;
var
  conn, state: Integer;
begin
  if fConn = 0 then Exit;

  conn := fConn;
  state := net_state(conn);
  if state = KMR_NET_CONNECTING then Exit;

  if (state in [KMR_NET_OPEN, KMR_NET_CLOSED]) and not fConnected then
  begin
    fConnected := True;
    fOnConnectSucceed(Self);
    if fConn <> conn then Exit;
  end;

  if fConnected then
  begin
    Receive;
    if fConn <> conn then Exit;
  end;

  if state = KMR_NET_OPEN then Exit;

  // It has ended, and all that came before the end has been read
  Disconnect;
  case state of
    KMR_NET_CLOSED:     fOnSessionDisconnected(Self);
    KMR_NET_REFUSED:    fOnConnectFailed('this server cannot be reached from here');
    KMR_NET_NO_ANSWER:  fOnConnectFailed('the server does not answer');
  else
    fOnConnectFailed('no connection');
  end;
end;


end.
