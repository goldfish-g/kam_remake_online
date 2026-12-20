unit KM_HostAPI;
{ The game's calls to its host (Docs/WebPort/DESIGN.md 3.3, the sys module; work package P3.1).

  One set of procedures, two hosts. In the browser they are imports from the page. Under the SDL
  host (KMR_HOST_SDL) they are implemented by KM_HostSDL. Rules of 3.1 apply:
  - text crosses as a pointer and a byte length, UTF-8;
  - nothing here blocks;
  - the host copies what it needs before returning.

  Headless builds (KMR_HEADLESS) must not use this unit: a WebAssembly module that imports from
  "sys" cannot run where nothing provides it. }
{$MODE Delphi}

interface

procedure sys_log(aLevel: Integer; aText: PAnsiChar; aLen: Integer);
procedure sys_set_title(aText: PAnsiChar; aLen: Integer);
// Show what was drawn: a buffer swap under SDL; nothing in the browser, which presents the
// canvas when the frame's task ends
procedure sys_present;
procedure sys_vsync(aEnable: LongBool);
procedure sys_cursor_define(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer);
procedure sys_cursor_set(aId: Integer);
procedure sys_clipboard_write(aText: PAnsiChar; aLen: Integer);
// A message for the player that needs no answer (the game's MessageDlg); aKind is KMR_NOTICE_*
procedure sys_notice(aKind: Integer; aText: PAnsiChar; aLen: Integer);
procedure sys_open_url(aUrl: PAnsiChar; aLen: Integer);
procedure sys_crash(aText: PAnsiChar; aLen: Integer);

const
  KMR_NOTICE_INFO = 0;
  KMR_NOTICE_WARNING = 1;
  KMR_NOTICE_ERROR = 2;

// Pascal-side helpers over the raw calls
procedure HostLog(aLevel: Integer; const aText: string);
procedure HostSetTitle(const aText: string);
procedure HostCrash(const aText: string);
procedure HostClipboardWrite(const aText: string);
procedure HostNotice(aKind: Integer; const aText: string);
procedure HostOpenURL(const aUrl: string);

implementation
{$IFDEF KMR_HOST_SDL}
uses
  KM_HostSDL;

procedure sys_log(aLevel: Integer; aText: PAnsiChar; aLen: Integer);
begin
  SDLHostLog(aLevel, aText, aLen);
end;

procedure sys_set_title(aText: PAnsiChar; aLen: Integer);
begin
  SDLHostSetTitle(aText, aLen);
end;

procedure sys_present;
begin
  SDLHostPresent;
end;

procedure sys_vsync(aEnable: LongBool);
begin
  SDLHostVSync(aEnable);
end;

procedure sys_cursor_define(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer);
begin
  SDLHostCursorDefine(aId, aWidth, aHeight, aHotX, aHotY, aRGBA);
end;

procedure sys_cursor_set(aId: Integer);
begin
  SDLHostCursorSet(aId);
end;

procedure sys_clipboard_write(aText: PAnsiChar; aLen: Integer);
begin
  SDLHostClipboardWrite(aText, aLen);
end;

procedure sys_notice(aKind: Integer; aText: PAnsiChar; aLen: Integer);
begin
  SDLHostNotice(aKind, aText, aLen);
end;

procedure sys_open_url(aUrl: PAnsiChar; aLen: Integer);
begin
  SDLHostOpenURL(aUrl, aLen);
end;

procedure sys_crash(aText: PAnsiChar; aLen: Integer);
begin
  SDLHostCrash(aText, aLen);
end;
{$ELSE}
procedure sys_log(aLevel: Integer; aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_log';
procedure sys_set_title(aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_set_title';
procedure sys_present; external 'sys' name 'sys_present';
procedure sys_vsync(aEnable: LongBool); external 'sys' name 'sys_vsync';
procedure sys_cursor_define(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer); external 'sys' name 'sys_cursor_define';
procedure sys_cursor_set(aId: Integer); external 'sys' name 'sys_cursor_set';
procedure sys_clipboard_write(aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_clipboard_write';
procedure sys_notice(aKind: Integer; aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_notice';
procedure sys_open_url(aUrl: PAnsiChar; aLen: Integer); external 'sys' name 'sys_open_url';
procedure sys_crash(aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_crash';
{$ENDIF}


procedure HostLog(aLevel: Integer; const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_log(aLevel, PAnsiChar(s), Length(s));
end;


procedure HostSetTitle(const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_set_title(PAnsiChar(s), Length(s));
end;


procedure HostCrash(const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_crash(PAnsiChar(s), Length(s));
end;


procedure HostClipboardWrite(const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_clipboard_write(PAnsiChar(s), Length(s));
end;


procedure HostNotice(aKind: Integer; const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_notice(aKind, PAnsiChar(s), Length(s));
end;


procedure HostOpenURL(const aUrl: string);
var
  s: UTF8String;
begin
  s := UTF8String(aUrl);
  sys_open_url(PAnsiChar(s), Length(s));
end;

end.
