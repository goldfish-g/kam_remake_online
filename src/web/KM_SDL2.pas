unit KM_SDL2;
{ The SDL2 calls the SDL host uses (Docs/WebPort/DESIGN.md 3, work package P3.2), declared by
  hand rather than vendoring a full binding: a window, an OpenGL context, events, the clipboard
  and cursors.

  Every constant and record offset here was printed from SDL 2.26's own headers on the build
  image (a C program using offsetof; docker/sdl/Dockerfile), for x86_64 Linux. An event is read
  through the field offsets of its kind instead of a Pascal variant record. }
{$MODE Delphi}

interface

const
  SDL_LIB = 'SDL2-2.0';

  SDL_INIT_VIDEO = $20;
  SDL_WINDOWPOS_CENTERED = $2FFF0000;
  SDL_WINDOW_OPENGL = $2;
  SDL_WINDOW_SHOWN = $4;
  SDL_WINDOW_RESIZABLE = $20;

  SDL_GL_DOUBLEBUFFER = 5;
  SDL_GL_DEPTH_SIZE = 6;
  SDL_GL_STENCIL_SIZE = 7;
  SDL_GL_CONTEXT_MAJOR_VERSION = 17;
  SDL_GL_CONTEXT_MINOR_VERSION = 18;
  SDL_GL_CONTEXT_PROFILE_MASK = 21;
  SDL_GL_CONTEXT_PROFILE_CORE = 1;
  SDL_GL_CONTEXT_PROFILE_COMPATIBILITY = 2;

  // Event kinds
  SDL_EVENT_QUIT = $100; // SDL_QUIT in C; Pascal ignores case, and SDL_Quit is a function
  SDL_WINDOWEVENT = $200;
  SDL_KEYDOWN = $300;
  SDL_KEYUP = $301;
  SDL_TEXTINPUT = $303;
  SDL_MOUSEMOTION = $400;
  SDL_MOUSEBUTTONDOWN = $401;
  SDL_MOUSEBUTTONUP = $402;
  SDL_MOUSEWHEEL = $403;

  // SDL_WindowEvent.event
  SDL_WINDOWEVENT_SHOWN = 1;
  SDL_WINDOWEVENT_HIDDEN = 2;
  SDL_WINDOWEVENT_SIZE_CHANGED = 6;
  SDL_WINDOWEVENT_FOCUS_GAINED = 12;
  SDL_WINDOWEVENT_FOCUS_LOST = 13;

  SDL_BUTTON_LEFT = 1;
  SDL_BUTTON_MIDDLE = 2;
  SDL_BUTTON_RIGHT = 3;

  KMOD_SHIFT = $0003;
  KMOD_CTRL = $00C0;
  KMOD_ALT = $0300;

  SDL_BUTTON_LMASK = 1;
  SDL_BUTTON_MMASK = 2;
  SDL_BUTTON_RMASK = 4;

  // Field offsets in SDL_Event (56 bytes); the kind is the first 32 bits
  EV_WINDOW_EVENT = 12;   // Byte
  EV_WINDOW_DATA1 = 16;   // Int32
  EV_WINDOW_DATA2 = 20;   // Int32
  EV_KEY_REPEAT = 13;     // Byte
  EV_KEY_SYM = 16 + 4;    // SDL_Keycode (Int32) in SDL_Keysym at 16
  EV_KEY_MOD = 16 + 8;    // UInt16
  EV_TEXT_TEXT = 12;      // char[32], UTF-8, zero-terminated
  EV_MOTION_X = 20;       // Int32
  EV_MOTION_Y = 24;
  EV_BUTTON_BUTTON = 16;  // Byte
  EV_BUTTON_X = 20;       // Int32
  EV_BUTTON_Y = 24;
  EV_WHEEL_Y = 20;        // Int32
  EV_WHEEL_DIRECTION = 24;// UInt32: 1 means flipped

type
  PSDL_Window = Pointer;
  TSDL_GLContext = Pointer;
  PSDL_Cursor = Pointer;
  PSDL_Surface = Pointer;

  TSDL_Event = record
    Bytes: array [0..55] of Byte;
  end;

function SDL_Init(flags: Cardinal): Integer; cdecl; external SDL_LIB;
procedure SDL_Quit; cdecl; external SDL_LIB;
function SDL_GetError: PAnsiChar; cdecl; external SDL_LIB;
function SDL_GL_SetAttribute(attr: Integer; value: Integer): Integer; cdecl; external SDL_LIB;
function SDL_CreateWindow(title: PAnsiChar; x, y, w, h: Integer; flags: Cardinal): PSDL_Window; cdecl; external SDL_LIB;
procedure SDL_DestroyWindow(window: PSDL_Window); cdecl; external SDL_LIB;
procedure SDL_SetWindowTitle(window: PSDL_Window; title: PAnsiChar); cdecl; external SDL_LIB;
procedure SDL_GetWindowSize(window: PSDL_Window; w, h: PInteger); cdecl; external SDL_LIB;
function SDL_GL_CreateContext(window: PSDL_Window): TSDL_GLContext; cdecl; external SDL_LIB;
procedure SDL_GL_DeleteContext(context: TSDL_GLContext); cdecl; external SDL_LIB;
function SDL_GL_MakeCurrent(window: PSDL_Window; context: TSDL_GLContext): Integer; cdecl; external SDL_LIB;
// An OpenGL function of the current context, by name (the GL layer's back end loads its calls so)
function SDL_GL_GetProcAddress(proc: PAnsiChar): Pointer; cdecl; external SDL_LIB;
function SDL_GL_SetSwapInterval(interval: Integer): Integer; cdecl; external SDL_LIB;
procedure SDL_GL_SwapWindow(window: PSDL_Window); cdecl; external SDL_LIB;
function SDL_PollEvent(event: Pointer): Integer; cdecl; external SDL_LIB;
function SDL_GetTicks: Cardinal; cdecl; external SDL_LIB;
function SDL_GetPerformanceCounter: QWord; cdecl; external SDL_LIB;
function SDL_GetPerformanceFrequency: QWord; cdecl; external SDL_LIB;
procedure SDL_Delay(ms: Cardinal); cdecl; external SDL_LIB;
procedure SDL_StartTextInput; cdecl; external SDL_LIB;
function SDL_SetClipboardText(text: PAnsiChar): Integer; cdecl; external SDL_LIB;
// UTF-8, never nil; the caller frees it with SDL_free
function SDL_GetClipboardText: PAnsiChar; cdecl; external SDL_LIB;
procedure SDL_free(mem: Pointer); cdecl; external SDL_LIB;
function SDL_CreateRGBSurfaceWithFormatFrom(pixels: Pointer; width, height, depth, pitch: Integer;
  format: Cardinal): PSDL_Surface; cdecl; external SDL_LIB;
procedure SDL_FreeSurface(surface: PSDL_Surface); cdecl; external SDL_LIB;
function SDL_CreateColorCursor(surface: PSDL_Surface; hot_x, hot_y: Integer): PSDL_Cursor; cdecl; external SDL_LIB;
procedure SDL_SetCursor(cursor: PSDL_Cursor); cdecl; external SDL_LIB;
procedure SDL_FreeCursor(cursor: PSDL_Cursor); cdecl; external SDL_LIB;

const
  // SDL_PIXELFORMAT_ABGR8888: bytes R, G, B, A in memory on a little-endian machine
  SDL_PIXELFORMAT_ABGR8888 = $16762004;

// Reading an event's fields at the offsets above
function EventKind(const aEvent: TSDL_Event): Cardinal;
function EventByte(const aEvent: TSDL_Event; aOffset: Integer): Byte;
function EventInt(const aEvent: TSDL_Event; aOffset: Integer): Integer;
function EventWord(const aEvent: TSDL_Event; aOffset: Integer): Word;

implementation

function EventKind(const aEvent: TSDL_Event): Cardinal;
begin
  Result := PCardinal(@aEvent.Bytes[0])^;
end;


function EventByte(const aEvent: TSDL_Event; aOffset: Integer): Byte;
begin
  Result := aEvent.Bytes[aOffset];
end;


function EventInt(const aEvent: TSDL_Event; aOffset: Integer): Integer;
begin
  Result := PInteger(@aEvent.Bytes[aOffset])^;
end;


function EventWord(const aEvent: TSDL_Event; aOffset: Integer): Word;
begin
  Result := PWord(@aEvent.Bytes[aOffset])^;
end;

end.
