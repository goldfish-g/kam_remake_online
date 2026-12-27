unit KM_HostNet;
{ The network as a web page has it (src/web/net/README.md; Docs/WebPort/DESIGN.md 9.1). The browser's
  side is web/worker/net.ts. Builds without a browser have none. }
{$I KaM_Remake.inc}
interface

const
  KMR_NET_CONNECTING = 0;
  KMR_NET_OPEN = 1;
  KMR_NET_CLOSED = 2;      // by the server, or the line is gone
  KMR_NET_REFUSED = 3;     // the relay does not connect to this server
  KMR_NET_NO_ANSWER = 4;   // the server does not answer
  KMR_NET_NO_LINE = 5;     // the relay cannot be reached, or has no room
  KMR_NET_WAITING = -1;
  KMR_NET_FAILED = -2;

// Connections to game servers, through the site's relay (Docs/WebPort/DESIGN.md 9.1). A connection is a number;
// what it is doing is asked for, never told. net_state: see KMR_NET_. net_read gives what has arrived, up to
// aMax bytes, and 0 when there is no more; net_close forgets the connection
function net_available: LongBool;
function net_open(aHost: PAnsiChar; aLen, aPort: Integer): Integer;
function net_state(aConn: Integer): Integer;
procedure net_send(aConn: Integer; aData: Pointer; aSize: Integer);
function net_unsent(aConn: Integer): Integer;
function net_read(aConn: Integer; aData: Pointer; aMax: Integer): Integer;
procedure net_close(aConn: Integer);
// A page of the master server, through the relay as well. net_got: the size of the answer, or KMR_NET_WAITING or
// KMR_NET_FAILED; net_take gives the answer in UTF-8 and forgets it
function net_get(aUrl: PAnsiChar; aLen: Integer; aIsUTF8: LongBool): Integer;
function net_got(aRequest: Integer): Integer;
procedure net_take(aRequest: Integer; aData: Pointer);

implementation

{$IFDEF KMR_BROWSER}
function net_available: LongBool; external 'net' name 'net_available';
function net_open(aHost: PAnsiChar; aLen, aPort: Integer): Integer; external 'net' name 'net_open';
function net_state(aConn: Integer): Integer; external 'net' name 'net_state';
procedure net_send(aConn: Integer; aData: Pointer; aSize: Integer); external 'net' name 'net_send';
function net_unsent(aConn: Integer): Integer; external 'net' name 'net_unsent';
function net_read(aConn: Integer; aData: Pointer; aMax: Integer): Integer; external 'net' name 'net_read';
procedure net_close(aConn: Integer); external 'net' name 'net_close';
function net_get(aUrl: PAnsiChar; aLen: Integer; aIsUTF8: LongBool): Integer; external 'net' name 'net_get';
function net_got(aRequest: Integer): Integer; external 'net' name 'net_got';
procedure net_take(aRequest: Integer; aData: Pointer); external 'net' name 'net_take';
{$ELSE}
function net_available: LongBool;
begin
  Result := False;
end;

function net_open(aHost: PAnsiChar; aLen, aPort: Integer): Integer;
begin
  Result := 1; // which has failed: see net_state
end;

function net_state(aConn: Integer): Integer;
begin
  Result := KMR_NET_NO_LINE;
end;

procedure net_send(aConn: Integer; aData: Pointer; aSize: Integer);
begin
end;

function net_unsent(aConn: Integer): Integer;
begin
  Result := 0;
end;

function net_read(aConn: Integer; aData: Pointer; aMax: Integer): Integer;
begin
  Result := 0;
end;

procedure net_close(aConn: Integer);
begin
end;

function net_get(aUrl: PAnsiChar; aLen: Integer; aIsUTF8: LongBool): Integer;
begin
  Result := 1;
end;

function net_got(aRequest: Integer): Integer;
begin
  Result := KMR_NET_FAILED;
end;

procedure net_take(aRequest: Integer; aData: Pointer);
begin
end;
{$ENDIF}

end.
