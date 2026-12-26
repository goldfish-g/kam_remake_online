library KaM_RemakeWeb;
{ The game as a WebAssembly library for the browser (Docs/WebPort/DESIGN.md 3; work packages P3.1
  and P5.1): the web flavour. The page's worker instantiates it, calls _initialize, then the
  exports below; the game calls back through the imports of KM_HostAPI ("sys"), KM_GLES ("gl")
  and the WASI layer.

  An exports clause takes only functions declared in this file (trial T1a), so each export is a
  thin wrapper around its body in KM_WebApp (DESIGN.md 3.1 rule 8). Built with
  tools/build.sh web. }
{$I KaM_Remake.inc}

uses
  KM_WebInit, // must stay first: sets up string conversion before other units initialise
  KM_WebApp;

procedure kmr_init(aWidth, aHeight: Integer); begin KM_WebApp.kmr_init(aWidth, aHeight); end;
procedure kmr_frame(aNowMs: Double; aVisible: LongBool); begin KM_WebApp.kmr_frame(aNowMs, aVisible); end;
procedure kmr_frame_ahead(aSlotMs, aNowMs: Double); begin KM_WebApp.kmr_frame_ahead(aSlotMs, aNowMs); end;
procedure kmr_shown(aSlotMs: Double); begin KM_WebApp.kmr_shown(aSlotMs); end;
procedure kmr_resize(aWidth, aHeight: Integer); begin KM_WebApp.kmr_resize(aWidth, aHeight); end;
procedure kmr_focus(aActive: LongBool); begin KM_WebApp.kmr_focus(aActive); end;
procedure kmr_shutdown; begin KM_WebApp.kmr_shutdown; end;
function kmr_running: LongBool; begin Result := KM_WebApp.kmr_running; end;

procedure kmr_key_down(aVK, aShift: Integer; aIsFirst: LongBool); begin KM_WebApp.kmr_key_down(aVK, aShift, aIsFirst); end;
procedure kmr_key_up(aVK, aShift: Integer); begin KM_WebApp.kmr_key_up(aVK, aShift); end;
procedure kmr_char(aCodepoint: Cardinal); begin KM_WebApp.kmr_char(aCodepoint); end;
procedure kmr_mouse_down(aButton, aShift, aX, aY: Integer); begin KM_WebApp.kmr_mouse_down(aButton, aShift, aX, aY); end;
procedure kmr_mouse_up(aButton, aShift, aX, aY: Integer); begin KM_WebApp.kmr_mouse_up(aButton, aShift, aX, aY); end;
procedure kmr_mouse_move(aShift, aX, aY: Integer); begin KM_WebApp.kmr_mouse_move(aShift, aX, aY); end;
procedure kmr_mouse_wheel(aShift, aSteps, aX, aY: Integer); begin KM_WebApp.kmr_mouse_wheel(aShift, aSteps, aX, aY); end;
procedure kmr_fingers(aOn: LongBool); begin KM_WebApp.kmr_fingers(aOn); end;
procedure kmr_finger(aPhase, aId, aX, aY: Integer; aNowMs: Double); begin KM_WebApp.kmr_finger(aPhase, aId, aX, aY, aNowMs); end;
procedure kmr_paste(aText: PAnsiChar; aLen: Integer); begin KM_WebApp.kmr_paste(aText, aLen); end;
procedure kmr_dialog_result(aDialog, aAnswer: Integer); begin KM_WebApp.kmr_dialog_result(aDialog, aAnswer); end;
procedure kmr_fullscreen(aActive: LongBool); begin KM_WebApp.kmr_fullscreen(aActive); end;
procedure kmr_music_ended(aStream: Integer); begin KM_WebApp.kmr_music_ended(aStream); end;
function kmr_files_imported(aFolder: Integer; aName: PAnsiChar; aLen: Integer): LongBool; begin Result := KM_WebApp.kmr_files_imported(aFolder, aName, aLen); end;
procedure kmr_files_ready; begin KM_WebApp.kmr_files_ready; end;
function kmr_save_settings(aHidden: LongBool): LongBool; begin Result := KM_WebApp.kmr_save_settings(aHidden); end;
function kmr_scene(aSteps: PAnsiChar; aLen: Integer): LongBool; begin Result := KM_WebApp.kmr_scene(aSteps, aLen); end;
function kmr_compress(aData: Pointer; aSize: Integer; aOutSize: PInteger): Pointer; begin Result := KM_WebApp.kmr_compress(aData, aSize, aOutSize); end;
procedure kmr_point_compressed(aNumber: Integer; aData: Pointer; aSize: Integer); begin KM_WebApp.kmr_point_compressed(aNumber, aData, aSize); end;
procedure kmr_film_ended(aNumber: Integer; aLate: LongBool); begin KM_WebApp.kmr_film_ended(aNumber, aLate); end;

// Memory the page writes into before a call that takes a pointer (pasted text)
function kmr_alloc(aSize: Integer): Pointer; begin Result := GetMem(aSize); end;
procedure kmr_free(aPtr: Pointer); begin FreeMem(aPtr); end;

exports
  kmr_init, kmr_frame, kmr_frame_ahead, kmr_shown, kmr_resize, kmr_focus, kmr_shutdown, kmr_running,
  kmr_key_down, kmr_key_up, kmr_char, kmr_mouse_down, kmr_mouse_up, kmr_mouse_move, kmr_mouse_wheel, kmr_fingers, kmr_finger,
  kmr_paste, kmr_dialog_result, kmr_fullscreen, kmr_music_ended, kmr_files_imported, kmr_files_ready, kmr_save_settings, kmr_scene, kmr_compress, kmr_point_compressed, kmr_film_ended,
  kmr_alloc, kmr_free;

begin
end.
