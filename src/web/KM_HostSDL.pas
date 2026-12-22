unit KM_HostSDL;
{ The SDL2 host (Docs/WebPort/DESIGN.md 1.1 and 3; work package P3.2): the native stand-in for the
  browser page. It owns the window and the OpenGL context (compatibility profile, for the
  sdl-legacy flavour), pumps events into the game's exports (KM_WebApp) and drives kmr_frame,
  and implements the game's sys_* calls (KM_HostAPI). Files go through the real file system.

  Command line (all optional):
    --width N --height N   window size (default 1024 x 768)
    --frames N             stop after N frames; for automated runs
    --shot <file.ppm>      with --frames: save the last frame as a PPM image before stopping
    --scene <steps> --shot <file.png>
                           instead of playing: run the steps of a scene (KM_SceneHarness), save the
                           frame as PNG and stop; exit code 4 if a step fails
  Environment: KMR_SDL_TRACE=1 prints every SDL event on standard error.
  Without --frames or --scene it runs until the window is closed or the game quits. }
{$MODE Delphi}

interface

procedure SDLHostRun;
// While held, sys_present does not swap buffers: the scene harness draws and reads the back
// buffer, as the browser leaves the canvas until the frame's task ends
procedure SDLHostHoldPresent(aHold: Boolean);

// The game's sys_* calls (KM_HostAPI)
procedure SDLHostLog(aLevel: Integer; aText: PAnsiChar; aLen: Integer);
procedure SDLHostSetTitle(aText: PAnsiChar; aLen: Integer);
procedure SDLHostPresent;
procedure SDLHostVSync(aEnable: LongBool);
procedure SDLHostCursorDefine(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer);
procedure SDLHostCursorSet(aId: Integer);
procedure SDLHostClipboardWrite(aText: PAnsiChar; aLen: Integer);
procedure SDLHostNotice(aKind: Integer; aText: PAnsiChar; aLen: Integer);
procedure SDLHostOpenURL(aUrl: PAnsiChar; aLen: Integer);
procedure SDLHostCrash(aText: PAnsiChar; aLen: Integer);
procedure SDLHostQuestion(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer);
procedure SDLHostLoading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer);
procedure SDLHostFullscreen(aEnable: LongBool);
procedure SDLHostLeaveWarning(aEnable: LongBool);

implementation
uses
  SysUtils, Dialogs, dglOpenGL,
  KM_SDL2, KM_WebApp, KM_SceneHarness;

const
  MAX_CURSORS = 64;

var
  gWindow: PSDL_Window;
  gContext: TSDL_GLContext;
  gCursors: array [0..MAX_CURSORS - 1] of PSDL_Cursor;
  gCrashText: string;
  gButtons: Integer;          // KMR_SHIFT_LEFT/RIGHT/MIDDLE of the buttons held
  gKeysHeld: array [0..255] of Boolean; // by virtual-key code
  gMouseX, gMouseY: Integer;  // last pointer position, for wheel events
  gShotFile: string;          // --shot: written at the next swap, then cleared
  gShotWidth, gShotHeight: Integer;
  gTrace: Boolean;            // KMR_SDL_TRACE=1: every event on standard error
  gHoldPresent: Boolean;


function Bytes(aText: PAnsiChar; aLen: Integer): AnsiString;
begin
  SetString(Result, aText, aLen);
end;


procedure SDLHostLog(aLevel: Integer; aText: PAnsiChar; aLen: Integer);
begin
  WriteLn(StdErr, 'game: ', Bytes(aText, aLen));
  Flush(StdErr);
end;


procedure SDLHostSetTitle(aText: PAnsiChar; aLen: Integer);
var
  s: AnsiString;
begin
  if gWindow = nil then Exit;
  s := Bytes(aText, aLen);
  SDL_SetWindowTitle(gWindow, PAnsiChar(s));
end;


procedure SaveShot(const aFileName: string; aWidth, aHeight: Integer); forward;

procedure SDLHostHoldPresent(aHold: Boolean);
begin
  gHoldPresent := aHold;
end;


procedure SDLHostPresent;
begin
  if (gWindow = nil) or gHoldPresent then Exit;
  // The frame is captured before the swap: after it, the back buffer's content is undefined
  if gShotFile <> '' then
  begin
    SaveShot(gShotFile, gShotWidth, gShotHeight);
    gShotFile := '';
  end;
  SDL_GL_SwapWindow(gWindow);
end;


procedure SDLHostVSync(aEnable: LongBool);
begin
  SDL_GL_SetSwapInterval(Ord(aEnable));
end;


// aRGBA: R, G, B, A bytes per pixel, rows top to bottom
procedure SDLHostCursorDefine(aId, aWidth, aHeight, aHotX, aHotY: Integer; aRGBA: Pointer);
var
  surface: PSDL_Surface;
begin
  if (aId < 0) or (aId >= MAX_CURSORS) then Exit;
  if gCursors[aId] <> nil then
    SDL_FreeCursor(gCursors[aId]);
  surface := SDL_CreateRGBSurfaceWithFormatFrom(aRGBA, aWidth, aHeight, 32, aWidth * 4, SDL_PIXELFORMAT_ABGR8888);
  if surface = nil then Exit;
  // SDL copies the pixels into the cursor
  gCursors[aId] := SDL_CreateColorCursor(surface, aHotX, aHotY);
  SDL_FreeSurface(surface);
end;


procedure SDLHostCursorSet(aId: Integer);
begin
  if (aId >= 0) and (aId < MAX_CURSORS) and (gCursors[aId] <> nil) then
    SDL_SetCursor(gCursors[aId]);
end;


procedure SDLHostClipboardWrite(aText: PAnsiChar; aLen: Integer);
var
  s: AnsiString;
begin
  s := Bytes(aText, aLen);
  SDL_SetClipboardText(PAnsiChar(s));
end;


// The page shows notices in its own overlay; this host has nothing to show them on that would
// not block (SDL's message boxes do), so they go to standard error
procedure SDLHostNotice(aKind: Integer; aText: PAnsiChar; aLen: Integer);
const
  KIND_NAME: array [0..2] of string = ('info', 'warning', 'error');
begin
  if (aKind < Low(KIND_NAME)) or (aKind > High(KIND_NAME)) then aKind := 0;
  WriteLn(StdErr, 'notice (', KIND_NAME[aKind], '): ', Bytes(aText, aLen));
  Flush(StdErr);
end;


// Opening a browser from a test container would reach outside it; the request is only reported
procedure SDLHostOpenURL(aUrl: PAnsiChar; aLen: Integer);
begin
  WriteLn(StdErr, 'open url: ', Bytes(aUrl, aLen));
  Flush(StdErr);
end;


procedure SDLHostCrash(aText: PAnsiChar; aLen: Integer);
begin
  gCrashText := Bytes(aText, aLen);
  WriteLn(StdErr, 'game crashed: ', gCrashText);
  Flush(StdErr);
end;


// Questions are answered with the safest button offered, as the Dialogs stand-in answers when
// nobody is asked, and the answer arrives before the next frame, as a page's would
type
  TSDLAnswer = record
    Dialog, Answer: Integer;
  end;

var
  gAnswers: array of TSDLAnswer;

procedure SDLHostQuestion(aDialog, aButtons: Integer; aText: PAnsiChar; aLen: Integer);
var
  buttons: TMsgDlgButtons;
  b: TMsgDlgBtn;
  answer: TSDLAnswer;
begin
  buttons := [];
  for b := Low(TMsgDlgBtn) to High(TMsgDlgBtn) do
    if aButtons and (1 shl Ord(b)) <> 0 then
      Include(buttons, b);
  answer.Dialog := aDialog;
  answer.Answer := SafestAnswer(buttons);
  SetLength(gAnswers, Length(gAnswers) + 1);
  gAnswers[High(gAnswers)] := answer;
  WriteLn(StdErr, 'question ', aDialog, ': ', Bytes(aText, aLen), ' -> ', answer.Answer);
  Flush(StdErr);
end;


procedure DeliverAnswers;
var
  pending: array of TSDLAnswer;
  I: Integer;
begin
  pending := Copy(gAnswers);
  SetLength(gAnswers, 0);
  for I := 0 to High(pending) do
    kmr_dialog_result(pending[I].Dialog, pending[I].Answer);
end;


procedure SDLHostLoading(aStep, aTotal: Integer; aText: PAnsiChar; aLen: Integer);
begin
  WriteLn(StdErr, 'loading ', aStep, '/', aTotal, ': ', Bytes(aText, aLen));
  Flush(StdErr);
end;


// The window stays as it is: under Xvfb there is nothing to fill, and the scenes need their size
procedure SDLHostFullscreen(aEnable: LongBool);
begin
  WriteLn(StdErr, 'full screen: ', aEnable);
  Flush(StdErr);
end;


procedure SDLHostLeaveWarning(aEnable: LongBool);
begin
  WriteLn(StdErr, 'leave warning: ', aEnable);
  Flush(StdErr);
end;


// SDL keycodes to the Windows virtual-key codes the game uses. Letters and digits are their
// ASCII codes in both (SDL's letters lower case); keys without a character are SDL scancodes
// with bit 30 set.
function KeyToVK(aSym: Integer): Integer;
const
  S = $40000000;
begin
  case aSym of
    Ord('a')..Ord('z'): Result := aSym - 32;
    Ord('0')..Ord('9'): Result := aSym;
    8: Result := 8;     // Backspace
    9: Result := 9;     // Tab
    13: Result := 13;   // Enter
    27: Result := 27;   // Escape
    32: Result := 32;   // Space
    127: Result := 46;  // Delete
    Ord('-'): Result := 189;   // VK_OEM_MINUS
    Ord('='): Result := 187;   // VK_OEM_PLUS
    Ord('['): Result := 219;
    Ord(']'): Result := 221;
    Ord(';'): Result := 186;
    Ord(''''): Result := 222;
    Ord(','): Result := 188;
    Ord('.'): Result := 190;
    Ord('/'): Result := 191;
    Ord('`'): Result := 192;
    Ord('\'): Result := 220;
    S or $3A..S or $45: Result := 112 + (aSym - (S or $3A));  // F1..F12
    S or $39: Result := 20;   // Caps Lock
    S or $46: Result := 44;   // Print Screen
    S or $48: Result := 19;   // Pause
    S or $49: Result := 45;   // Insert
    S or $4A: Result := 36;   // Home
    S or $4B: Result := 33;   // Page Up
    S or $4D: Result := 35;   // End
    S or $4E: Result := 34;   // Page Down
    S or $4F: Result := 39;   // Right
    S or $50: Result := 37;   // Left
    S or $51: Result := 40;   // Down
    S or $52: Result := 38;   // Up
    S or $54: Result := 111;  // Keypad /
    S or $55: Result := 106;  // Keypad *
    S or $56: Result := 109;  // Keypad -
    S or $57: Result := 107;  // Keypad +
    S or $58: Result := 13;   // Keypad Enter
    S or $59..S or $61: Result := 97 + (aSym - (S or $59));  // Keypad 1..9
    S or $62: Result := 96;   // Keypad 0
    S or $63: Result := 110;  // Keypad .
    S or $E0, S or $E4: Result := 17;  // Ctrl
    S or $E1, S or $E5: Result := 16;  // Shift
    S or $E2, S or $E6: Result := 18;  // Alt
  else
    Result := 0;
  end;
end;


function ShiftOf(aMod: Integer): Integer;
begin
  Result := gButtons;
  if aMod and KMOD_SHIFT <> 0 then Result := Result or KMR_SHIFT_SHIFT;
  if aMod and KMOD_CTRL <> 0 then Result := Result or KMR_SHIFT_CTRL;
  if aMod and KMOD_ALT <> 0 then Result := Result or KMR_SHIFT_ALT;
end;


function ButtonOf(aSDLButton: Integer; out aButton, aMask: Integer): Boolean;
begin
  Result := True;
  case aSDLButton of
    SDL_BUTTON_LEFT:   begin aButton := KMR_BUTTON_LEFT;   aMask := KMR_SHIFT_LEFT; end;
    SDL_BUTTON_RIGHT:  begin aButton := KMR_BUTTON_RIGHT;  aMask := KMR_SHIFT_RIGHT; end;
    SDL_BUTTON_MIDDLE: begin aButton := KMR_BUTTON_MIDDLE; aMask := KMR_SHIFT_MIDDLE; end;
  else
    Result := False;
  end;
end;


// As the page does when the canvas loses focus (DESIGN.md 10): every held key and button is
// released before kmr_focus(False), so nothing stays stuck down while the window is away
procedure ReleaseAll;
const
  BUTTONS: array [0..2] of record Button, Mask: Integer; end = (
    (Button: KMR_BUTTON_LEFT;   Mask: KMR_SHIFT_LEFT),
    (Button: KMR_BUTTON_RIGHT;  Mask: KMR_SHIFT_RIGHT),
    (Button: KMR_BUTTON_MIDDLE; Mask: KMR_SHIFT_MIDDLE));
var
  I: Integer;
begin
  for I := Low(gKeysHeld) to High(gKeysHeld) do
    if gKeysHeld[I] then
    begin
      gKeysHeld[I] := False;
      kmr_key_up(I, gButtons);
    end;
  for I := Low(BUTTONS) to High(BUTTONS) do
    if gButtons and BUTTONS[I].Mask <> 0 then
    begin
      gButtons := gButtons and not BUTTONS[I].Mask;
      kmr_mouse_up(BUTTONS[I].Button, gButtons, gMouseX, gMouseY);
    end;
end;


// The system clipboard's text goes to the game just before the Ctrl+V that pastes it
procedure PasteClipboard;
var
  text: PAnsiChar;
begin
  text := SDL_GetClipboardText;
  if text = nil then Exit;
  kmr_paste(text, StrLen(text));
  SDL_free(text);
end;


// The game's key and mouse handlers do not read the modifier state themselves; only what the
// host passes. SDL reports modifiers with each key event, and the mouse buttons are tracked here.
procedure Dispatch(const aEvent: TSDL_Event; var aQuit, aVisible: Boolean);
var
  vk, button, mask, steps, I, cp, n: Integer;
  text: PAnsiChar;
  s: UTF8String;
  u: UnicodeString;
begin
  if gTrace then
  begin
    // The raw fields most events use: kind; byte 12 (window event, key state); byte 13 (repeat);
    // 16, 20 and 24 (key scancode and keycode, pointer positions, window sizes)
    WriteLn(StdErr, 'sdl event ', IntToHex(EventKind(aEvent), 4), ' b12=', EventByte(aEvent, 12), ' b13=', EventByte(aEvent, 13),
      ' i16=', EventInt(aEvent, 16), ' i20=', IntToHex(EventInt(aEvent, 20), 8), ' i24=', EventInt(aEvent, 24));
    Flush(StdErr);
  end;
  case EventKind(aEvent) of
    SDL_EVENT_QUIT:
      aQuit := True;
    SDL_WINDOWEVENT:
      case EventByte(aEvent, EV_WINDOW_EVENT) of
        SDL_WINDOWEVENT_SIZE_CHANGED: kmr_resize(EventInt(aEvent, EV_WINDOW_DATA1), EventInt(aEvent, EV_WINDOW_DATA2));
        SDL_WINDOWEVENT_FOCUS_GAINED: kmr_focus(True);
        SDL_WINDOWEVENT_FOCUS_LOST:   begin ReleaseAll; kmr_focus(False); end;
        SDL_WINDOWEVENT_SHOWN:        aVisible := True;
        SDL_WINDOWEVENT_HIDDEN:       aVisible := False;
      end;
    SDL_KEYDOWN, SDL_KEYUP:
      begin
        vk := KeyToVK(EventInt(aEvent, EV_KEY_SYM));
        if vk <> 0 then
          if EventKind(aEvent) = SDL_KEYDOWN then
          begin
            gKeysHeld[vk] := True;
            if (vk = Ord('V')) and (EventWord(aEvent, EV_KEY_MOD) and KMOD_CTRL <> 0) then
              PasteClipboard;
            kmr_key_down(vk, ShiftOf(EventWord(aEvent, EV_KEY_MOD)), EventByte(aEvent, EV_KEY_REPEAT) = 0);
          end
          else
          // A key released by ReleaseAll is not released twice
          if gKeysHeld[vk] then
          begin
            gKeysHeld[vk] := False;
            kmr_key_up(vk, ShiftOf(EventWord(aEvent, EV_KEY_MOD)));
          end;
      end;
    SDL_TEXTINPUT:
      begin
        text := @aEvent.Bytes[EV_TEXT_TEXT];
        n := 0;
        while (n < 32) and (text[n] <> #0) do Inc(n);
        SetString(s, text, n);
        u := UTF8Decode(s);
        // Code points, so surrogate pairs are joined
        I := 1;
        while I <= Length(u) do
        begin
          cp := Ord(u[I]);
          if (cp >= $D800) and (cp < $DC00) and (I < Length(u)) then
          begin
            cp := $10000 + ((cp - $D800) shl 10) + (Ord(u[I + 1]) - $DC00);
            Inc(I);
          end;
          kmr_char(cp);
          Inc(I);
        end;
      end;
    SDL_MOUSEMOTION:
      begin
        gMouseX := EventInt(aEvent, EV_MOTION_X);
        gMouseY := EventInt(aEvent, EV_MOTION_Y);
        kmr_mouse_move(ShiftOf(0), gMouseX, gMouseY);
      end;
    SDL_MOUSEBUTTONDOWN, SDL_MOUSEBUTTONUP:
      if ButtonOf(EventByte(aEvent, EV_BUTTON_BUTTON), button, mask) then
      begin
        gMouseX := EventInt(aEvent, EV_BUTTON_X);
        gMouseY := EventInt(aEvent, EV_BUTTON_Y);
        if EventKind(aEvent) = SDL_MOUSEBUTTONDOWN then
        begin
          gButtons := gButtons or mask;
          kmr_mouse_down(button, ShiftOf(0), gMouseX, gMouseY);
        end
        else
        begin
          gButtons := gButtons and not mask;
          kmr_mouse_up(button, ShiftOf(0), gMouseX, gMouseY);
        end;
      end;
    SDL_MOUSEWHEEL:
      begin
        // Positive is away from the user, as Windows' wheel delta; direction 1 means flipped
        steps := EventInt(aEvent, EV_WHEEL_Y);
        if EventInt(aEvent, EV_WHEEL_DIRECTION) = 1 then
          steps := -steps;
        if steps <> 0 then
          kmr_mouse_wheel(ShiftOf(0), steps, gMouseX, gMouseY);
      end;
  end;
end;


// The frame just drawn, from the back buffer; PPM keeps the writer trivial
procedure SaveShot(const aFileName: string; aWidth, aHeight: Integer);
var
  pixels, row: array of Byte;
  F: File;
  header: AnsiString;
  X, Y: Integer;
begin
  // RGBA, the one layout every renderer here reads back (the GL layer, like WebGL2, reads no
  // other), from the default read buffer, which is the back buffer
  SetLength(pixels, aWidth * aHeight * 4);
  SetLength(row, aWidth * 3);
  glReadPixels(0, 0, aWidth, aHeight, GL_RGBA, GL_UNSIGNED_BYTE, @pixels[0]);
  AssignFile(F, aFileName);
  Rewrite(F, 1);
  header := AnsiString(Format('P6'#10'%d %d'#10'255'#10, [aWidth, aHeight]));
  BlockWrite(F, header[1], Length(header));
  // OpenGL's rows run bottom to top
  for Y := aHeight - 1 downto 0 do
  begin
    for X := 0 to aWidth - 1 do
    begin
      row[X * 3] := pixels[(Y * aWidth + X) * 4];
      row[X * 3 + 1] := pixels[(Y * aWidth + X) * 4 + 1];
      row[X * 3 + 2] := pixels[(Y * aWidth + X) * 4 + 2];
    end;
    BlockWrite(F, row[0], aWidth * 3);
  end;
  CloseFile(F);
end;


function IntOption(const aName: string; aDefault: Integer): Integer;
var
  I: Integer;
begin
  Result := aDefault;
  for I := 1 to ParamCount - 1 do
    if ParamStr(I) = aName then
      Result := StrToInt(ParamStr(I + 1));
end;


function StrOption(const aName: string): string;
var
  I: Integer;
begin
  Result := '';
  for I := 1 to ParamCount - 1 do
    if ParamStr(I) = aName then
      Result := ParamStr(I + 1);
end;


procedure SDLHostRun;
var
  width, height, frames, maxFrames, I: Integer;
  shot, scene, sceneError: string;
  event: TSDL_Event;
  quit, visible: Boolean;
  start: QWord;
  freq: Double;
begin
  width := IntOption('--width', 1024);
  height := IntOption('--height', 768);
  maxFrames := IntOption('--frames', 0);
  shot := StrOption('--shot');
  gTrace := GetEnvironmentVariable('KMR_SDL_TRACE') = '1';

  if SDL_Init(SDL_INIT_VIDEO) <> 0 then
    raise Exception.Create('SDL_Init: ' + string(SDL_GetError));
  try
    SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
    SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 24);
    SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 8);
    {$IFDEF KMR_GL_LAYER}
    // sdl-layer: the GL compatibility layer draws with OpenGL 3.3 core, the native stand-in for
    // WebGL2 (DESIGN.md 5)
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
    {$ELSE}
    // sdl-legacy: the game's own OpenGL 1.x calls, on a compatibility context
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_COMPATIBILITY);
    {$ENDIF}

    gWindow := SDL_CreateWindow('KaM Remake', SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, width, height,
                                SDL_WINDOW_OPENGL or SDL_WINDOW_SHOWN or SDL_WINDOW_RESIZABLE);
    if gWindow = nil then
      raise Exception.Create('SDL_CreateWindow: ' + string(SDL_GetError));
    gContext := SDL_GL_CreateContext(gWindow);
    if gContext = nil then
      raise Exception.Create('SDL_GL_CreateContext: ' + string(SDL_GetError));
    SDL_GL_MakeCurrent(gWindow, gContext);
    SDL_StartTextInput;

    kmr_init(width, height);

    scene := StrOption('--scene');
    if scene <> '' then
    begin
      if not kmr_running then
        sceneError := 'the game did not start'
      else
      if shot = '' then
        sceneError := '--scene needs --shot'
      else
        RunScene(scene, shot, sceneError);
      if sceneError <> '' then
      begin
        WriteLn(StdErr, 'scene failed: ', sceneError);
        ExitCode := 4;
      end;
      quit := True;
    end
    else
      quit := False;

    freq := SDL_GetPerformanceFrequency / 1000;
    start := SDL_GetPerformanceCounter;
    visible := True;
    frames := 0;
    while not quit and kmr_running do
    begin
      while SDL_PollEvent(@event) <> 0 do
        Dispatch(event, quit, visible);
      DeliverAnswers;
      kmr_frame((SDL_GetPerformanceCounter - start) / freq, visible);
      Inc(frames);
      if (maxFrames > 0) and (frames = maxFrames) and (shot <> '') then
      begin
        // Captured at the next frame the game draws; the frame cap may skip some
        gShotFile := shot;
        SDL_GetWindowSize(gWindow, @gShotWidth, @gShotHeight);
      end;
      if (maxFrames > 0) and (frames >= maxFrames) and (gShotFile = '') then
        Break;
      if (maxFrames > 0) and (frames > maxFrames + 1000) then
        Break; // nothing drawn after the last frame; no picture

      // Without vertical sync (as under Xvfb) a frame loop would spin; the game's own frame cap
      // decides when it draws
      SDL_Delay(1);
    end;

    kmr_shutdown;
  finally
    for I := 0 to MAX_CURSORS - 1 do
      if gCursors[I] <> nil then
        SDL_FreeCursor(gCursors[I]);
    if gContext <> nil then
      SDL_GL_DeleteContext(gContext);
    if gWindow <> nil then
      SDL_DestroyWindow(gWindow);
    SDL_Quit;
  end;
  if gCrashText <> '' then
    ExitCode := 3;
end;

end.
