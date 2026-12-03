unit KM_NetServerLNet;
{ Web replacement for the LNet TCP server (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.4).
  Same public members as src/net/KM_NetServerLNet.pas. A web page cannot accept connections, so
  StartListening raises, as the LNet server does when it cannot listen; the game already reports
  that to the player. }
{$I KaM_Remake.inc}
interface
uses
  Classes, SysUtils;

const
  MAX_SEND_BUFFER = 1048576; //1 MB

type
  THandleEvent = procedure (aHandle: SmallInt) of object;
  TNotifyDataEvent = procedure(aHandle: SmallInt; aData:pointer; aLength:cardinal)of object;

  TKMNetServerLNet = class
  private
    fOnError: TGetStrProc;
    fOnClientConnect: THandleEvent;
    fOnClientDisconnect: THandleEvent;
    fOnDataAvailable: TNotifyDataEvent;
  public
    procedure StartListening(aPort: Word);
    procedure StopListening;
    procedure SendData(aHandle: SmallInt; aData:pointer; aLength:cardinal);
    procedure Kick(aHandle: SmallInt);
    procedure UpdateStateIdle;
    function IsValidHandle(aHandle: Integer): Boolean;
    function GetIP(aHandle: Integer): string;
    property OnError: TGetStrProc write fOnError;
    property OnClientConnect: THandleEvent write fOnClientConnect;
    property OnClientDisconnect: THandleEvent write fOnClientDisconnect;
    property OnDataAvailable: TNotifyDataEvent write fOnDataAvailable;
  end;

implementation

procedure TKMNetServerLNet.StartListening(aPort: Word);
begin
  raise Exception.Create('A server cannot run inside a web page; join a dedicated server instead');
end;

procedure TKMNetServerLNet.StopListening; begin end;
procedure TKMNetServerLNet.SendData(aHandle: SmallInt; aData:pointer; aLength:cardinal); begin end;
procedure TKMNetServerLNet.Kick(aHandle: SmallInt); begin end;
procedure TKMNetServerLNet.UpdateStateIdle; begin end;

function TKMNetServerLNet.IsValidHandle(aHandle: Integer): Boolean;
begin
  Result := False;
end;

function TKMNetServerLNet.GetIP(aHandle: Integer): string;
begin
  Result := '';
end;

end.
