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
// Shows one of the game's files that the browser can show: the description of a map, a PDF
procedure sys_open_document(aPath: PAnsiChar; aLen: Integer);
procedure sys_crash(aText: PAnsiChar; aLen: Integer);
// An exception is being raised: the host remembers where, for a crash report (work package P6.10). When
// it arrives at sys_crash, the calls that led to it are gone
procedure sys_raised;
// A question for the player, one the game asks with a choice of buttons (work package P5.8).
// aButtons has the bit 1 shl Ord(b) set for each TMsgDlgBtn b offered. The answer, the chosen
// button's modal result (mrYes ...), comes back through kmr_dialog_result with the same aDialog
procedure sys_question(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer);
// Progress while the game starts: loading step aStep of aTotal (0 when not known), and what
procedure sys_loading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer);
// The game's full-screen setting. The host enters full screen as soon as the browser lets it, at
// the latest on the player's next input; a change the host makes itself (the player pressing
// Esc) comes back through kmr_fullscreen
procedure sys_fullscreen(aEnable: LongBool);
// Whether leaving now would lose a game in progress. The host then asks before the page closes:
// the desktop's close question (TKMMain.CloseQuery)
procedure sys_leave_warning(aEnable: LongBool);
// Around the game's step within a frame, for the host's counters (the speed test, trial T7 item f):
// what a frame takes besides is drawing and the interface. aTicks: how many ticks the step played
procedure sys_step_begin;
procedure sys_step_end(aTicks: Integer);

const
  // What is on the screen: menus; a mission; in it a page made for 1024 x 768; the map editor
  KMR_VIEW_MENU = 0;
  KMR_VIEW_MISSION = 1;
  KMR_VIEW_PAGE = 2;
  KMR_VIEW_EDITOR = 3;
  KMR_VIEW_RESULTS = 4; // laid out for fingers, as a mission

  // What to do with the film that is shown; back and forward go by a second
  KMR_FILM_STOP = 0;
  KMR_FILM_PAUSE = 1;
  KMR_FILM_RESUME = 2;
  KMR_FILM_BACK = 3;
  KMR_FILM_FORWARD = 4;

  // The folder something came into (kmr_files_imported)
  KMR_FOLDER_SAVES = 0;
  KMR_FOLDER_SAVES_MP = 1;
  KMR_FOLDER_SAVES_CMP = 2;
  KMR_FOLDER_MAPS = 3;
  KMR_FOLDER_MAPS_MP = 4;
  KMR_FOLDER_MAPS_DL = 5;
  KMR_FOLDER_CAMPAIGNS = 6;
  KMR_FOLDER_MUSIC = 7;
  KMR_FOLDER_GRAPHICS = 8;

  KMR_NOTICE_INFO = 0;
  KMR_NOTICE_WARNING = 1;
  KMR_NOTICE_ERROR = 2;

// A saved game just written, whose last part, from byte aTail on, is not compressed: the page has
// kmr_compress do that in a second worker, and puts the result in its place (WORK.md P6.4). The SDL
// host does nothing: the file is valid as it is
procedure sys_compress_later(aPath: PAnsiChar; aLen: Integer; aTail: Cardinal);
// The same for a point of the game to go back to in its replay (KM_GameSavePoints), which is in the
// game's memory: the page answers with kmr_point_compressed. And a file just written that holds this
// point as it is, its size at byte aPlace and the point after that: it gets the compressed one too
procedure sys_compress_point(aNumber: Integer; aData: Pointer; aSize: Integer);
procedure sys_point_in_file(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aPlace: Cardinal);

// Export and import (work package P6.6; KM_WebFiles). The host packs a folder of the game, one save or
// map, or with no path everything of the player's, into a file for the player to keep
procedure sys_offer_download(aPath: PAnsiChar; aLen: Integer);
// Shows one of the game's films above its picture (KM_Video): the page answers with kmr_film_ended and
// the same number when it has ended, or cannot be shown. aStretch: as large as the window allows
procedure sys_film_play(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aVolume: Single; aStretch: LongBool);
// aDo is KMR_FILM_*
procedure sys_film_do(aNumber, aDo: Integer);
// What is on the screen, whenever it changes: KMR_VIEW_*. Only a mission is laid out for fingers. aTyping:
// text goes into a field of the game's
procedure sys_view(aKind: Integer; aTyping: LongBool);
procedure sys_vibrate(aMs: Integer);
// The host asks the player for files, checks them, puts them into the game's folders and calls
// kmr_files_imported
procedure sys_request_import;
// Whether something in the game's folders is the player's own; and the host asks the player whether to take
// it out, does so and calls kmr_files_imported with no name
function sys_is_own(aPath: PAnsiChar; aLen: Integer): LongBool;
procedure sys_request_remove(aPath: PAnsiChar; aLen: Integer);
// Whether a file is still on its way to the page while others wait for the game's word in a room: opening
// it would hold the game up, and their server gives up who is silent for long. The page has it come soon, and
// says how many KB are missing; 0: open it
function sys_to_come(aPath: PAnsiChar; aLen: Integer): Integer;

// Pascal-side helpers over the raw calls
procedure HostLog(aLevel: Integer; const aText: string);
procedure HostSetTitle(const aText: string);
procedure HostCrash(const aText: string);
procedure HostClipboardWrite(const aText: string);
procedure HostNotice(aKind: Integer; const aText: string);
procedure HostOpenURL(const aUrl: string);
procedure HostOpenDocument(const aPath: string);
procedure HostCompressLater(const aFileName: string; aTail: Cardinal);
procedure HostPointInFile(aNumber: Integer; const aFileName: string; aPlace: Cardinal);
procedure HostOfferDownload(const aPath: string);
function HostIsOwn(const aPath: string): Boolean;
function HostToCome(const aPath: string): Boolean;
function HostKBToCome(const aPath: string): Integer;
procedure HostRequestRemove(const aPath: string);
procedure HostQuestion(aDialog, aButtons: Integer; const aText: string);
procedure HostLoading(aStep, aTotal: Integer; const aText: string);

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

procedure sys_open_document(aPath: PAnsiChar; aLen: Integer);
begin
  SDLHostOpenURL(aPath, aLen);
end;

procedure sys_raised;
begin
  // A debugger shows it here
end;

procedure sys_crash(aText: PAnsiChar; aLen: Integer);
begin
  SDLHostCrash(aText, aLen);
end;

procedure sys_question(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer);
begin
  SDLHostQuestion(aDialog, aButtons, aText, aLen);
end;

procedure sys_loading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer);
begin
  SDLHostLoading(aStep, aTotal, aText, aLen);
end;

procedure sys_fullscreen(aEnable: LongBool);
begin
  SDLHostFullscreen(aEnable);
end;

procedure sys_leave_warning(aEnable: LongBool);
begin
  SDLHostLeaveWarning(aEnable);
end;

procedure sys_compress_later(aPath: PAnsiChar; aLen: Integer; aTail: Cardinal);
begin
end;

procedure sys_compress_point(aNumber: Integer; aData: Pointer; aSize: Integer);
begin
end;

procedure sys_point_in_file(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aPlace: Cardinal);
begin
end;

procedure sys_step_begin;
begin
end;

procedure sys_step_end(aTicks: Integer);
begin
end;

procedure sys_offer_download(aPath: PAnsiChar; aLen: Integer);
begin
end;

procedure sys_request_import;
begin
end;

function sys_is_own(aPath: PAnsiChar; aLen: Integer): LongBool;
begin
  Result := False;
end;

procedure sys_request_remove(aPath: PAnsiChar; aLen: Integer);
begin
end;

function sys_to_come(aPath: PAnsiChar; aLen: Integer): Integer;
begin
  Result := 0;
end;

procedure sys_film_play(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aVolume: Single; aStretch: LongBool);
begin
end;

procedure sys_film_do(aNumber, aDo: Integer);
begin
end;

procedure sys_view(aKind: Integer; aTyping: LongBool);
begin
end;

procedure sys_vibrate(aMs: Integer);
begin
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
procedure sys_open_document(aPath: PAnsiChar; aLen: Integer); external 'sys' name 'sys_open_document';
procedure sys_raised; external 'sys' name 'sys_raised';
procedure sys_crash(aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_crash';
procedure sys_question(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_question';
procedure sys_loading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer); external 'sys' name 'sys_loading';
procedure sys_fullscreen(aEnable: LongBool); external 'sys' name 'sys_fullscreen';
procedure sys_leave_warning(aEnable: LongBool); external 'sys' name 'sys_leave_warning';
procedure sys_compress_later(aPath: PAnsiChar; aLen: Integer; aTail: Cardinal); external 'sys' name 'sys_compress_later';
procedure sys_compress_point(aNumber: Integer; aData: Pointer; aSize: Integer); external 'sys' name 'sys_compress_point';
procedure sys_point_in_file(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aPlace: Cardinal); external 'sys' name 'sys_point_in_file';
procedure sys_step_begin; external 'sys' name 'sys_step_begin';
procedure sys_step_end(aTicks: Integer); external 'sys' name 'sys_step_end';
procedure sys_offer_download(aPath: PAnsiChar; aLen: Integer); external 'sys' name 'sys_offer_download';
procedure sys_request_import; external 'sys' name 'sys_request_import';
function sys_is_own(aPath: PAnsiChar; aLen: Integer): LongBool; external 'sys' name 'sys_is_own';
procedure sys_request_remove(aPath: PAnsiChar; aLen: Integer); external 'sys' name 'sys_request_remove';
function sys_to_come(aPath: PAnsiChar; aLen: Integer): Integer; external 'sys' name 'sys_to_come';
procedure sys_film_play(aNumber: Integer; aPath: PAnsiChar; aLen: Integer; aVolume: Single; aStretch: LongBool); external 'sys' name 'sys_film_play';
procedure sys_film_do(aNumber, aDo: Integer); external 'sys' name 'sys_film_do';
procedure sys_view(aKind: Integer; aTyping: LongBool); external 'sys' name 'sys_view';
procedure sys_vibrate(aMs: Integer); external 'sys' name 'sys_vibrate';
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


procedure HostOpenDocument(const aPath: string);
var
  s: UTF8String;
begin
  s := UTF8String(aPath);
  sys_open_document(PAnsiChar(s), Length(s));
end;


procedure HostQuestion(aDialog, aButtons: Integer; const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_question(aDialog, aButtons, PAnsiChar(s), Length(s));
end;


procedure HostLoading(aStep, aTotal: Integer; const aText: string);
var
  s: UTF8String;
begin
  s := UTF8String(aText);
  sys_loading(aStep, aTotal, PAnsiChar(s), Length(s));
end;


procedure HostCompressLater(const aFileName: string; aTail: Cardinal);
var
  s: UTF8String;
begin
  s := UTF8String(aFileName);
  sys_compress_later(PAnsiChar(s), Length(s), aTail);
end;


procedure HostPointInFile(aNumber: Integer; const aFileName: string; aPlace: Cardinal);
var
  s: UTF8String;
begin
  s := UTF8String(aFileName);
  sys_point_in_file(aNumber, PAnsiChar(s), Length(s), aPlace);
end;


function HostToCome(const aPath: string): Boolean;
begin
  Result := HostKBToCome(aPath) > 0;
end;


function HostKBToCome(const aPath: string): Integer;
var
  s: UTF8String;
begin
  s := UTF8String(aPath);
  Result := sys_to_come(PAnsiChar(s), Length(s));
end;


function HostIsOwn(const aPath: string): Boolean;
var
  s: UTF8String;
begin
  s := UTF8String(aPath);
  Result := sys_is_own(PAnsiChar(s), Length(s));
end;


procedure HostRequestRemove(const aPath: string);
var
  s: UTF8String;
begin
  s := UTF8String(aPath);
  sys_request_remove(PAnsiChar(s), Length(s));
end;


procedure HostOfferDownload(const aPath: string);
var
  s: UTF8String;
begin
  s := UTF8String(aPath);
  sys_offer_download(PAnsiChar(s), Length(s));
end;

end.
