unit KM_HTTPClientLNet;
{ Web replacement for the LNet HTTP client (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.3).
  Same public members as src/net/http/KM_HTTPClientLNet.pas. The game asks the master server alone, and the
  browser asks the site's relay instead, whatever address the settings have. Answers are reported from
  UpdateStateIdle. Builds without a browser get none: every request fails there. }
{$I KaM_Remake.inc}
interface
uses
  Classes, SysUtils;

type
  TKMHTTPClientLNet = class
  private
    fRequest: Integer; // 0 for none
    fOnError: TGetStrProc;
    fOnGetCompleted: TGetStrProc;
  public
    procedure GetURL(const aURL: string; aIsUTF8: Boolean);
    procedure UpdateStateIdle;
    property OnError: TGetStrProc write fOnError;
    property OnGetCompleted: TGetStrProc write fOnGetCompleted;
  end;

implementation
uses
  KM_HostNet;


procedure TKMHTTPClientLNet.GetURL(const aURL: string; aIsUTF8: Boolean);
var
  s: UTF8String;
begin
  if fRequest <> 0 then
    net_take(fRequest, nil); // nobody waits for it any more

  s := UTF8String(aURL);
  fRequest := net_get(PAnsiChar(s), Length(s), aIsUTF8);
end;


procedure TKMHTTPClientLNet.UpdateStateIdle;
var
  size, request: Integer;
  s: UTF8String;
begin
  if fRequest = 0 then Exit;
  size := net_got(fRequest);
  if size = KMR_NET_WAITING then Exit;

  request := fRequest;
  fRequest := 0;

  s := '';
  if size > 0 then
    SetLength(s, size);
  net_take(request, Pointer(s));

  if size = KMR_NET_FAILED then
  begin
    if Assigned(fOnError) then
      fOnError('no answer');
  end
  else
    if Assigned(fOnGetCompleted) then
      fOnGetCompleted(UnicodeString(s));
end;

end.
