unit KM_NetUDPLNet;
{ Web replacement for the LNet UDP socket (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.4).
  Same public members as src/net/KM_NetUDPLNet.pas. LAN discovery does not exist in the browser:
  nothing is sent and nothing arrives. }
{$I KaM_Remake.inc}
interface
uses
  Classes, SysUtils;

type
  TNotifyAddressDataEvent = procedure(const aAddress: string; aData: Pointer; aLength: Cardinal) of object;

  TKMNetUDPLNet = class
  private
    fOnError: TGetStrProc;
    fOnRecieveData: TNotifyAddressDataEvent;
  public
    procedure SendPacket(const aAddress: string; const aPort: Word; aData: Pointer; aLength: Cardinal);
    procedure Listen(const aPort: Word);
    procedure StopListening;
    procedure UpdateStateIdle;
    property OnError: TGetStrProc write fOnError;
    property OnRecieveData: TNotifyAddressDataEvent write fOnRecieveData;
  end;

implementation

procedure TKMNetUDPLNet.SendPacket(const aAddress: string; const aPort: Word; aData: Pointer; aLength: Cardinal); begin end;
procedure TKMNetUDPLNet.Listen(const aPort: Word); begin end;
procedure TKMNetUDPLNet.StopListening; begin end;
procedure TKMNetUDPLNet.UpdateStateIdle; begin end;

end.
