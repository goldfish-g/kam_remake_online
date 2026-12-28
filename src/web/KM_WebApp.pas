unit KM_WebApp;
{ The game's side of the host interface: the bodies of the exports (Docs/WebPort/DESIGN.md 3.2;
  work packages P3.1, P3.3 and P3.4).

  The browser library declares one thin wrapper per export in its own source file (3.1 rule 8)
  and calls these. The SDL host calls them directly. Every body is wrapped (rule 7): an exception
  that would escape is reported through sys_crash and stops the frame driver; after that every
  call returns at once.

  Shift state and buttons cross as small integers, KMR_SHIFT_* and KMR_BUTTON_* below. Key codes
  are the Windows virtual-key codes the game uses (VK_*); the host translates its own. }
{$I KaM_Remake.inc}

interface

const
  KMR_SHIFT_SHIFT = 1;
  KMR_SHIFT_ALT = 2;
  KMR_SHIFT_CTRL = 4;
  KMR_SHIFT_LEFT = 8;
  KMR_SHIFT_RIGHT = 16;
  KMR_SHIFT_MIDDLE = 32;

  KMR_BUTTON_LEFT = 0;
  KMR_BUTTON_RIGHT = 1;
  KMR_BUTTON_MIDDLE = 2;

  KMR_FINGER_DOWN = 0;
  KMR_FINGER_MOVE = 1;
  KMR_FINGER_UP = 2;
  KMR_FINGER_LOST = 3; // the browser has taken it away
  KMR_FINGER_NOW = 4;  // no finger: all that they did until aNowMs has been told

procedure kmr_init(aWidth, aHeight: Integer);
procedure kmr_frame(aNowMs: Double; aVisible: LongBool);
// A frame drawn before its time: the display shows it at aSlotMs, on the same clock as aNowMs, which is
// now. For the whole frame the game's clock (TimeGet) stands at that moment, so what moves is where it
// will be, and a step that is due by then is played
procedure kmr_frame_ahead(aSlotMs, aNowMs: Double);
// The display has the picture drawn for aSlotMs. The view may have moved on in those drawn since, and
// the pointer means a place in the picture the player sees
procedure kmr_shown(aSlotMs: Double);
procedure kmr_resize(aWidth, aHeight: Integer);
procedure kmr_focus(aActive: LongBool);
procedure kmr_shutdown;

procedure kmr_key_down(aVK, aShift: Integer; aIsFirst: LongBool);
procedure kmr_key_up(aVK, aShift: Integer);
procedure kmr_char(aCodepoint: Cardinal);
procedure kmr_mouse_down(aButton, aShift, aX, aY: Integer);
procedure kmr_mouse_up(aButton, aShift, aX, aY: Integer);
procedure kmr_mouse_move(aShift, aX, aY: Integer);
procedure kmr_mouse_wheel(aShift, aSteps, aX, aY: Integer);
// The page is on a screen for fingers: missions are laid out for them, from the next resize or mission on
procedure kmr_fingers(aOn: LongBool);
// A finger in a mission. aPhase is KMR_FINGER_*, aId tells the fingers apart
procedure kmr_finger(aPhase, aId, aX, aY: Integer; aNowMs: Double);
// The system clipboard's text, UTF-8. The host calls it just before it forwards the Ctrl+V that
// pastes, so the game's own paste (KM_ControlsEdit, KM_ControlsMemo) inserts this text
procedure kmr_paste(aText: PAnsiChar; aLen: Integer);

// The player's answer to the question sys_question asked as aDialog: a modal result (mrYes ...)
procedure kmr_dialog_result(aDialog, aAnswer: Integer);
// The page entered or left full screen by itself (the player pressed Esc, or the page's own
// button): the game's setting follows, so the options show it and the next start asks for it
procedure kmr_fullscreen(aActive: LongBool);
// A music stream's track has played to its end (the BASS stand-in, work package P6.3)
procedure kmr_music_ended(aStream: Integer);

// Something the player chose came into the game's folders (sys_request_import, or files dropped on
// the page): aFolder is a KMR_FOLDER_ constant, aName (UTF-8) the save or map to show in its list.
// Returns whether the list on the screen is the one
function kmr_files_imported(aFolder: Integer; aName: PAnsiChar; aLen: Integer): LongBool;
// Every file of the game is here: at the start the page has only what the menu needs, and lists the
// others, which arrive while the game runs (web/worker/later.ts). Called once
procedure kmr_files_ready;
// Writes the settings if they have changed since they were last written; returns whether they had. A
// page may be closed without another word, so the host calls this when it is hidden, and shortly after
// the player's last click or key. While a game runs only the former counts: it is not worth a frame
function kmr_save_settings(aHidden: LongBool): LongBool;

// What sys_compress_later asks for, called in a second instance of the module, whose game never
// starts: the end of a saved game's file, compressed as the game would have (TKMemoryStream).
// aData is freed; the result is aOutSize bytes for the caller to free
function kmr_compress(aData: Pointer; aSize: Integer; aOutSize: PInteger): Pointer;
// The point sys_compress_point gave by this number, compressed; or no data, when that has failed. The
// host frees aData
procedure kmr_point_compressed(aNumber: Integer; aData: Pointer; aSize: Integer);
// The film sys_film_play named by this number has ended, or cannot be shown. aLate: it did not come in time
procedure kmr_film_ended(aNumber: Integer; aLate: LongBool);

// Runs scene steps (KM_SceneHarness), UTF-8, and plays on from there; False when one failed, which
// the log says. For the browser's speed test (trial T7 item f), not for players
function kmr_scene(aSteps: PAnsiChar; aLen: Integer): LongBool;

// False once the game has quit or crashed: the host stops calling kmr_frame
function kmr_running: LongBool;

implementation
uses
  Classes, SysUtils, Types, Controls, Forms, LCLIntf, Clipbrd, Dialogs, Bass,
  {$IFDEF CPUWASM32} WasiUtil, {$ENDIF}
  KM_HostAPI, KM_CommonClasses, KM_CommonUtils, KM_Main, KM_GameApp, KM_System, KM_Defaults, KM_MainSettings, KM_GameAppSettings, KM_SceneHarness,
  KM_Game, KM_Viewport{$IFDEF KMR_BROWSER}, KM_Video, KM_Cursor, KM_Controls, KM_ControlsBase, KM_ControlsEdit, KM_WebControls, KM_WebFingers{$ENDIF};

const
  // Windows virtual-key codes of the mouse buttons and modifiers, for GetKeyState
  VK_LBUTTON = 1;
  VK_RBUTTON = 2;
  VK_MBUTTON = 4;
  VK_SHIFT = 16;
  VK_CONTROL = 17;
  VK_MENU = 18;

type
  // Text the game copies (Ctrl+C, Ctrl+X) goes to the system clipboard as well
  TKMClipboardMirror = class
    procedure TextChanged(Sender: TObject);
  end;

var
  gCrashed: Boolean = False;
  gClipboardMirror: TKMClipboardMirror;


procedure TKMClipboardMirror.TextChanged(Sender: TObject);
begin
  HostClipboardWrite(UTF8Encode(Clipboard.AsText));
end;


// Cursors: KM_System builds them from the sprites once and selects them by number
procedure DefineCursor(aId, aWidth, aHeight, aHotX, aHotY: Integer; const aPixels: array of Cardinal);
begin
  sys_cursor_define(aId, aWidth, aHeight, aHotX, aHotY, @aPixels[0]);
end;


procedure SelectCursor(aId: Integer);
begin
  sys_cursor_set(aId);
end;


// The game's MessageDlg: the host shows the text without blocking. Nothing waits for the player,
// so a question asked this way gets the stand-in's safest answer; the one question whose answer
// matters (the replay mismatch in KM_Game) is asked with AskQuestion
function ShowNotice(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons): TModalResult;
const
  KIND: array [TMsgDlgType] of Integer = (KMR_NOTICE_WARNING, KMR_NOTICE_ERROR, KMR_NOTICE_INFO,
                                          KMR_NOTICE_INFO, KMR_NOTICE_INFO);
begin
  HostNotice(KIND[aDlgType], aMsg);
  Result := SafestAnswer(aButtons);
end;


// Questions waiting for the player, by the number the host was given
type
  TPendingQuestion = record
    Dialog: Integer;
    OnAnswer: TQuestionAnswer;
  end;

var
  gQuestions: array of TPendingQuestion;
  gNextDialog: Integer = 1;
  // What the host was last told about leaving the page (the desktop's close question)
  gLeaveWarning: Boolean = False;


function ButtonBits(aButtons: TMsgDlgButtons): Integer;
var
  b: TMsgDlgBtn;
begin
  Result := 0;
  for b in aButtons do
    Result := Result or (1 shl Ord(b));
end;


procedure AskPlayer(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aOnAnswer: TQuestionAnswer);
var
  q: TPendingQuestion;
begin
  q.Dialog := gNextDialog;
  q.OnAnswer := aOnAnswer;
  Inc(gNextDialog);
  SetLength(gQuestions, Length(gQuestions) + 1);
  gQuestions[High(gQuestions)] := q;
  HostQuestion(q.Dialog, ButtonBits(aButtons), aMsg);
end;


// As the desktop's CloseQuery decides whether to ask: a game in progress that is not a replay. But not
// for the results of a game that is over, where only a campaign has something to lose: its next mission
// is unlocked on the way back to the menu
procedure UpdateLeaveWarning;
var
  inGame: Boolean;
begin
  inGame := (gGameApp <> nil) and (gGameApp.Game <> nil) and not gGameApp.Game.Params.IsReplay;
  if inGame and not gGameApp.Game.Params.IsCampaign and (gGameApp.Game.GamePlayInterface <> nil) then
    inGame := not gGameApp.Game.GamePlayInterface.StatsOpened;
  if inGame = gLeaveWarning then Exit;
  gLeaveWarning := inGame;
  sys_leave_warning(inGame);
end;


{$IFDEF KMR_BROWSER}
var
  gViewTold: Integer = KMR_VIEW_MENU;
  gTypingTold: Boolean = False;
  gFingers: TKMFingers;


procedure UpdateView;
var
  view: Integer;
  typing: Boolean;
  focus: TKMControl;
begin
  if gGameApp.Game = nil then
    view := KMR_VIEW_MENU
  else
  if gGameApp.Game.GamePlayInterface = nil then
    view := KMR_VIEW_EDITOR
  else
  if gGameApp.Game.GamePlayInterface.ResultsForFingers then
    view := KMR_VIEW_RESULTS
  else
  if gGameApp.Game.GamePlayInterface.StatsOpened then
    view := KMR_VIEW_PAGE
  else
    view := KMR_VIEW_MISSION;
  typing := False;
  if view = KMR_VIEW_MISSION then
  begin
    focus := gGameApp.Game.GamePlayInterface.MyControls.CtrlFocus;
    typing := (focus is TKMSelectableEdit) and focus.Visible;
  end;
  if (view = gViewTold) and (typing = gTypingTold) then Exit;
  if view <> gViewTold then
    gFingers.Forget;
  gViewTold := view;
  gTypingTold := typing;
  sys_view(view, typing);
end;
{$ENDIF}


function OpenLink(const aURL: string): Boolean;
begin
  HostOpenURL(aURL);
  Result := True;
end;


function OpenGameFile(const aPath: string): Boolean;
begin
  HostOpenDocument(aPath);
  Result := True;
end;


procedure Crash(E: Exception);
begin
  if E is EAbort then Exit; // whoever raised it has told the player (TKMGameApp.LoadGameAssets)

  gCrashed := True;
  HostCrash(E.ClassName + ': ' + E.Message);
end;


var
  gPreviousRaiseProc: TExceptProc;


procedure NoteRaised(aObject: TObject; aAddress: CodePointer; aFrameCount: LongInt; aFrames: PCodePointer);
begin
  sys_raised;
  if Assigned(gPreviousRaiseProc) then
    gPreviousRaiseProc(aObject, aAddress, aFrameCount, aFrames);
end;


function ToShift(aShift: Integer): TShiftState;
begin
  Result := [];
  if aShift and KMR_SHIFT_SHIFT <> 0 then Include(Result, ssShift);
  if aShift and KMR_SHIFT_ALT <> 0 then Include(Result, ssAlt);
  if aShift and KMR_SHIFT_CTRL <> 0 then Include(Result, ssCtrl);
  if aShift and KMR_SHIFT_LEFT <> 0 then Include(Result, ssLeft);
  if aShift and KMR_SHIFT_RIGHT <> 0 then Include(Result, ssRight);
  if aShift and KMR_SHIFT_MIDDLE <> 0 then Include(Result, ssMiddle);
end;


function ToButton(aButton: Integer): TMouseButton;
begin
  case aButton of
    KMR_BUTTON_RIGHT:  Result := mbRight;
    KMR_BUTTON_MIDDLE: Result := mbMiddle;
  else
    Result := mbLeft;
  end;
end;


// Edge scrolling and GetCursorPos read the pointer from Controls.Mouse (the Mouse and LCLIntf
// stand-ins); every pointer event moves it
procedure TrackPointer(aX, aY: Integer);
begin
  Mouse.CursorPos := Types.Point(aX, aY);
end;


// Game code asks GetKeyState whether a key or mouse button is held (Shift-click, Ctrl-click,
// dragging); the LCLIntf stand-in answers from what the host reported last
procedure TrackModifiers(aShift: Integer);
begin
  SetKeyDown(VK_SHIFT, aShift and KMR_SHIFT_SHIFT <> 0);
  SetKeyDown(VK_CONTROL, aShift and KMR_SHIFT_CTRL <> 0);
  SetKeyDown(VK_MENU, aShift and KMR_SHIFT_ALT <> 0);
end;


function ButtonVK(aButton: Integer): Integer;
begin
  case aButton of
    KMR_BUTTON_RIGHT:  Result := VK_RBUTTON;
    KMR_BUTTON_MIDDLE: Result := VK_MBUTTON;
  else
    Result := VK_LBUTTON;
  end;
end;


function Ready: Boolean;
begin
  Result := not gCrashed and (gMain <> nil) and (gGameApp <> nil);
end;


{$IFDEF KMR_BROWSER}
// A finger on a control is the mouse. The pointer is not left where the finger was: near an edge it would
// scroll the map
procedure FingerIsMouse(aDown, aUp, aRight: Boolean; X, Y: Integer);
const
  BUTTON: array [Boolean] of TMouseButton = (mbLeft, mbRight);
  SHIFT: array [Boolean] of TShiftStateEnum = (ssLeft, ssRight);
begin
  gGameApp.MouseMove([SHIFT[aRight]], X, Y);
  if aDown then
    gGameApp.MouseDown(BUTTON[aRight], [SHIFT[aRight]], X, Y);
  if aUp then
    gGameApp.MouseUp(BUTTON[aRight], [SHIFT[aRight]], X, Y);
end;
{$ENDIF}


procedure kmr_init(aWidth, aHeight: Integer);
begin
  if gCrashed or (gMain <> nil) then Exit;
  gPreviousRaiseProc := RaiseProc;
  RaiseProc := NoteRaised;
  try
    Screen.SetSize(aWidth, aHeight);
    Application.Active := True;
    {$IFDEF CPUWASM32}
    // The player's local time (work package P5.8). The runtime converts with the zone in TZ,
    // which the host sets (web/worker/tz.ts), but Now adds WasiUtil.UTCTimeOffset to UTC, which
    // nothing sets: it is set here from the same zone, while Now is still UTC. Before Start, so
    // the log's name is in local time too
    WasiUtil.UTCTimeOffset := -GetLocalTimeOffset(Now, True);
    {$ENDIF}
    {$IFDEF KMR_HOST_SDL}
    // The SDL host plays no sound (it serves scenes and screenshots); without this the game would
    // greet every start with a notice about a sound device. The browser plays through the page
    // (the OpenAL stand-in, work package P6.1)
    SKIP_SOUND := True;
    {$ENDIF}
    // Until the first pointer event: the centre, where it does not scroll the view
    TrackPointer(aWidth div 2, aHeight div 2);
    // Before Start: the cursors are made while the resources load
    OnDefineCursor := DefineCursor;
    OnSetCursor := SelectCursor;
    gClipboardMirror := TKMClipboardMirror.Create;
    Clipboard.OnTextChanged := gClipboardMirror.TextChanged;
    OnMessageDlg := ShowNotice;
    OnAskQuestion := AskPlayer;
    OnOpenURL := OpenLink;
    OnOpenDocument := OpenGameFile;
    {$IFDEF KMR_BROWSER}
    gFingers := TKMFingers.Create(FingerIsMouse);
    {$ENDIF}
    gMain := TKMMain.Create;
    if not gMain.Start(aWidth, aHeight) then
      gCrashed := True;
  except
    on E: Exception do Crash(E);
  end;
end;


// The view of the game being played, or nil
function GameView: TKMViewport;
begin
  if gGameApp.Game <> nil then
    Result := gGameApp.Game.ActiveInterface.Viewport
  else
    Result := nil;
end;


procedure kmr_frame(aNowMs: Double; aVisible: LongBool);
begin
  if not Ready then Exit;
  try
    {$IFDEF KMR_BROWSER}
    gFingers.Frame(aNowMs);
    {$ENDIF}
    gMain.Frame(aNowMs, aVisible);
    DoWhatWasAsked;
    if GameView <> nil then
      if TimeGetFrozen then
        GameView.DrawnFor(aNowMs)
      else
        GameView.SeenAsItIs;
    UpdateLeaveWarning;
    {$IFDEF KMR_BROWSER}
    UpdateView;
    {$ENDIF}
  except
    on E: Exception do Crash(E);
  end;
end;


var
  gClockAhead: Double; // the game's clock less the host's, in milliseconds


procedure kmr_frame_ahead(aSlotMs, aNowMs: Double);
var
  ahead: Double;
begin
  if not Ready then Exit;
  // Taken once: read again for every frame, whole milliseconds of the one clock against fractions of
  // the other would make movement uneven. Unless one of them was set anew
  TimeGetReached := 0;
  ahead := TimeGet - aNowMs;
  if Abs(ahead - gClockAhead) > 50 then
    gClockAhead := ahead;
  TimeGetFrozenValue := Cardinal(Round(gClockAhead + aSlotMs) mod Int64(High(Cardinal)));
  TimeGetFrozen := True;
  try
    kmr_frame(aSlotMs, True);
  finally
    TimeGetFrozen := False;
    TimeGetReached := TimeGetFrozenValue;
  end;
end;


procedure kmr_shown(aSlotMs: Double);
begin
  if Ready and (GameView <> nil) then
    GameView.SeenFrom(aSlotMs);
end;


procedure kmr_dialog_result(aDialog, aAnswer: Integer);
var
  I: Integer;
  answer: TQuestionAnswer;
begin
  if not Ready then Exit;
  try
    for I := 0 to High(gQuestions) do
      if gQuestions[I].Dialog = aDialog then
      begin
        answer := gQuestions[I].OnAnswer;
        Delete(gQuestions, I, 1);
        answer(aAnswer);
        Exit;
      end;
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_fullscreen(aActive: LongBool);
begin
  if not Ready then Exit;
  try
    if gMainSettings <> nil then
      gMainSettings.FullScreen := aActive;
  except
    on E: Exception do Crash(E);
  end;
end;


function kmr_save_settings(aHidden: LongBool): LongBool;
begin
  Result := False;
  if not Ready or (gGameAppSettings = nil) then Exit;
  if not aHidden and (gGameApp.Game <> nil) then Exit;
  try
    Result := gGameAppSettings.SaveIfChanged;
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_music_ended(aStream: Integer);
begin
  if not Ready then Exit;
  try
    MusicEnded(aStream);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_resize(aWidth, aHeight: Integer);
begin
  if not Ready then Exit;
  try
    Screen.SetSize(aWidth, aHeight);
    gMain.Resize(aWidth, aHeight);
    {$IFDEF KMR_BROWSER}
    // Where a finger was on the larger screen of the menu may be past the edge of this one, and the map would
    // run there
    if gFingerScreen then
      TrackPointer(aWidth div 2, aHeight div 2);
    {$ENDIF}
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_focus(aActive: LongBool);
begin
  if not Ready then Exit;
  try
    Application.Active := aActive;
    // Keys released while the window had no focus never arrive
    if not aActive then
      ReleaseAllKeys;
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_shutdown;
begin
  if gMain = nil then Exit;
  try
    gMain.Stop(nil);
    FreeAndNil(gMain);
    Clipboard.OnTextChanged := nil;
    FreeAndNil(gClipboardMirror);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_key_down(aVK, aShift: Integer; aIsFirst: LongBool);
begin
  if not Ready then Exit;
  try
    SetKeyDown(aVK, True);
    TrackModifiers(aShift);
    gGameApp.KeyDown(aVK, ToShift(aShift), aIsFirst);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_key_up(aVK, aShift: Integer);
begin
  if not Ready then Exit;
  try
    SetKeyDown(aVK, False);
    TrackModifiers(aShift);
    gGameApp.KeyUp(aVK, ToShift(aShift));
  except
    on E: Exception do Crash(E);
  end;
end;


// The game takes typed characters as UTF-16 code units (KeyPress(WideChar), as Char is in the
// Windows build; the text controls hold UnicodeString). A character beyond the basic plane
// arrives as its two surrogates, one call each, as Windows sends WM_CHAR
procedure kmr_char(aCodepoint: Cardinal);
begin
  if not Ready then Exit;
  try
    if aCodepoint < $10000 then
      gGameApp.KeyPress(WideChar(aCodepoint))
    else
    if aCodepoint <= $10FFFF then
    begin
      gGameApp.KeyPress(WideChar($D800 + ((aCodepoint - $10000) shr 10)));
      gGameApp.KeyPress(WideChar($DC00 + ((aCodepoint - $10000) and $3FF)));
    end;
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_mouse_down(aButton, aShift, aX, aY: Integer);
begin
  if not Ready then Exit;
  try
    TrackPointer(aX, aY);
    {$IFDEF KMR_BROWSER}
    if gCursor <> nil then
      gCursor.Fingers := False;
    {$ENDIF}
    SetKeyDown(ButtonVK(aButton), True);
    TrackModifiers(aShift);
    // As the desktop form (KM_FormMain.RenderAreaMouseDown): the middle button is a key, which
    // drag-scrolling is bound to
    if aButton = KMR_BUTTON_MIDDLE then
      gGameApp.KeyDown(VK_MBUTTON, ToShift(aShift), True)
    else
      gGameApp.MouseDown(ToButton(aButton), ToShift(aShift), aX, aY);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_mouse_up(aButton, aShift, aX, aY: Integer);
begin
  if not Ready then Exit;
  try
    TrackPointer(aX, aY);
    SetKeyDown(ButtonVK(aButton), False);
    TrackModifiers(aShift);
    // As the desktop form (KM_FormMain.RenderAreaMouseUp): the released button is part of the
    // shift state the game sees, as clicks read it (the storehouse's ware toggles need ssLeft),
    // and the middle button is a key
    case aButton of
      KMR_BUTTON_RIGHT:  gGameApp.MouseUp(mbRight, ToShift(aShift) + [ssRight], aX, aY);
      KMR_BUTTON_MIDDLE: gGameApp.KeyUp(VK_MBUTTON, ToShift(aShift) + [ssMiddle]);
    else
      gGameApp.MouseUp(mbLeft, ToShift(aShift) + [ssLeft], aX, aY);
    end;
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_mouse_move(aShift, aX, aY: Integer);
begin
  if not Ready then Exit;
  try
    TrackPointer(aX, aY);
    {$IFDEF KMR_BROWSER}
    if gCursor <> nil then
      gCursor.Fingers := False;
    {$ENDIF}
    gGameApp.MouseMove(ToShift(aShift), aX, aY);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_mouse_wheel(aShift, aSteps, aX, aY: Integer);
var
  handled: Boolean;
begin
  if not Ready then Exit;
  try
    TrackPointer(aX, aY);
    // It zooms around the pointer, from the view as it is
    if GameView <> nil then
      GameView.SeenAsItIs;
    handled := False;
    gGameApp.MouseWheel(ToShift(aShift), aSteps, aX, aY, handled);
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_fingers(aOn: LongBool);
begin
  {$IFDEF KMR_BROWSER}
  gFingerScreen := aOn;
  {$ENDIF}
end;


procedure kmr_finger(aPhase, aId, aX, aY: Integer; aNowMs: Double);
begin
  if not Ready then Exit;
  {$IFDEF KMR_BROWSER}
  try
    if aPhase = KMR_FINGER_NOW then
    begin
      gFingers.Told(aNowMs);
      Exit;
    end;
    case aPhase of
      KMR_FINGER_DOWN: gFingers.Down(aId, aX, aY, aNowMs);
      KMR_FINGER_MOVE: gFingers.Move(aId, aX, aY, aNowMs);
    else
      gFingers.Up(aId, aPhase = KMR_FINGER_LOST, aNowMs);
    end;
    TrackPointer(Screen.Width div 2, Screen.Height div 2);
  except
    on E: Exception do Crash(E);
  end;
  {$ENDIF}
end;


procedure kmr_paste(aText: PAnsiChar; aLen: Integer);
var
  s: UTF8String;
begin
  if not Ready then Exit;
  try
    SetString(s, aText, aLen);
    Clipboard.Receive(UTF8Decode(s));
  except
    on E: Exception do Crash(E);
  end;
end;


function kmr_files_imported(aFolder: Integer; aName: PAnsiChar; aLen: Integer): LongBool;
var
  s: UTF8String;
begin
  Result := False;
  if not Ready then Exit;
  try
    SetString(s, aName, aLen);
    {$IFDEF KMR_BROWSER}Result := gGameApp.FilesImported(aFolder, UTF8Decode(s));{$ENDIF}
  except
    on E: Exception do Crash(E);
  end;
end;


procedure kmr_files_ready;
begin
  if not Ready then Exit;
  {$IFDEF KMR_BROWSER}gMain.FilesReady;{$ENDIF}
end;


function kmr_compress(aData: Pointer; aSize: Integer; aOutSize: PInteger): Pointer;
var
  S: TKMemoryStream;
begin
  Result := nil;
  aOutSize^ := 0;
  try
    try
      S := TKMemoryStream.CompressAppended(aData, aSize);
    finally
      FreeMem(aData);
    end;
    try
      Result := GetMem(S.Size);
      Move(S.Memory^, Result^, S.Size);
      aOutSize^ := S.Size;
    finally
      S.Free;
    end;
  except
    // The file stays as it is, larger and valid
    on E: Exception do
      HostLog(2, 'compressing a saved game failed: ' + E.Message);
  end;
end;


procedure kmr_film_ended(aNumber: Integer; aLate: LongBool);
begin
  if not Ready then Exit;
  {$IFDEF KMR_BROWSER}
  try
    gVideoPlayer.Ended(aNumber, aLate);
  except
    on E: Exception do Crash(E);
  end;
  {$ENDIF}
end;


procedure kmr_point_compressed(aNumber: Integer; aData: Pointer; aSize: Integer);
begin
  if not Ready then Exit;
  {$IFDEF KMR_BROWSER}
  try
    if gGame <> nil then
      gGame.SavePoints.Compressed(aNumber, aData, aSize);
  except
    on E: Exception do Crash(E);
  end;
  {$ENDIF}
end;


function kmr_scene(aSteps: PAnsiChar; aLen: Integer): LongBool;
var
  s: UTF8String;
  error: string;
begin
  Result := False;
  if not Ready then Exit;
  try
    SetString(s, aSteps, aLen);
    Result := RunSceneSteps(UTF8Decode(s), error);
    if not Result then
      HostLog(2, 'scene failed: ' + error);
  except
    on E: Exception do Crash(E);
  end;
end;


function kmr_running: LongBool;
begin
  Result := not gCrashed and (gMain <> nil) and not gMain.StopRequested;
end;

end.
