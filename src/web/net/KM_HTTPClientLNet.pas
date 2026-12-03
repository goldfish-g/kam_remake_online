unit KM_HTTPClientLNet;
{ Web replacement for the LNet HTTP client (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.3).
  Same public members as src/net/http/KM_HTTPClientLNet.pas. Requests will go through fetch and
  the relay (work package P7.2); until then each request fails, reported from UpdateStateIdle. }
{$I KaM_Remake.inc}
interface
uses
  Classes, SysUtils;

type
  TKMHTTPClientLNet = class
  private
    fOnError: TGetStrProc;
    fOnGetCompleted: TGetStrProc;
    fPendingFailure: string;
  public
    procedure GetURL(const aURL: string; aIsUTF8: Boolean);
    procedure UpdateStateIdle;
    property OnError: TGetStrProc write fOnError;
    property OnGetCompleted: TGetStrProc write fOnGetCompleted;
  end;

implementation

procedure TKMHTTPClientLNet.GetURL(const aURL: string; aIsUTF8: Boolean);
begin
  fPendingFailure := 'Online services are not available in this build yet';
end;


procedure TKMHTTPClientLNet.UpdateStateIdle;
var
  msg: string;
begin
  if fPendingFailure = '' then Exit;
  msg := fPendingFailure;
  fPendingFailure := '';
  if Assigned(fOnError) then
    fOnError(msg);
end;

end.
