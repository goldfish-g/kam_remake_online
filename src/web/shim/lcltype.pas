unit LCLType;
{ Stand-in for the LCL's LCLType (Docs/WebPort/DESIGN.md 2).
  Key codes are Windows virtual-key codes, which is what the game's key settings store and
  what the host sends (DESIGN.md 10). Message-box flags and handle types as in Windows. }
{$MODE Delphi}{$H+}

interface

type
  HWND = THandle;
  HDC = THandle;
  HGLRC = THandle;
  HICON = THandle;
  HCURSOR = THandle;
  HBITMAP = THandle;

const
  // Virtual-key codes
  VK_UNKNOWN = 0;
  VK_LBUTTON = $01;  VK_RBUTTON = $02;  VK_CANCEL = $03;  VK_MBUTTON = $04;
  VK_XBUTTON1 = $05; VK_XBUTTON2 = $06;
  VK_BACK = $08;     VK_TAB = $09;      VK_CLEAR = $0C;   VK_RETURN = $0D;
  VK_SHIFT = $10;    VK_CONTROL = $11;  VK_MENU = $12;    VK_PAUSE = $13;   VK_CAPITAL = $14;
  VK_ESCAPE = $1B;   VK_SPACE = $20;
  VK_PRIOR = $21;    VK_NEXT = $22;     VK_END = $23;     VK_HOME = $24;
  VK_LEFT = $25;     VK_UP = $26;       VK_RIGHT = $27;   VK_DOWN = $28;
  VK_SELECT = $29;   VK_PRINT = $2A;    VK_EXECUTE = $2B; VK_SNAPSHOT = $2C;
  VK_INSERT = $2D;   VK_DELETE = $2E;   VK_HELP = $2F;
  VK_0 = $30; VK_1 = $31; VK_2 = $32; VK_3 = $33; VK_4 = $34;
  VK_5 = $35; VK_6 = $36; VK_7 = $37; VK_8 = $38; VK_9 = $39;
  VK_A = $41; VK_B = $42; VK_C = $43; VK_D = $44; VK_E = $45; VK_F = $46; VK_G = $47;
  VK_H = $48; VK_I = $49; VK_J = $4A; VK_K = $4B; VK_L = $4C; VK_M = $4D; VK_N = $4E;
  VK_O = $4F; VK_P = $50; VK_Q = $51; VK_R = $52; VK_S = $53; VK_T = $54; VK_U = $55;
  VK_V = $56; VK_W = $57; VK_X = $58; VK_Y = $59; VK_Z = $5A;
  VK_LWIN = $5B;     VK_RWIN = $5C;     VK_APPS = $5D;
  VK_NUMPAD0 = $60;  VK_NUMPAD1 = $61;  VK_NUMPAD2 = $62; VK_NUMPAD3 = $63; VK_NUMPAD4 = $64;
  VK_NUMPAD5 = $65;  VK_NUMPAD6 = $66;  VK_NUMPAD7 = $67; VK_NUMPAD8 = $68; VK_NUMPAD9 = $69;
  VK_MULTIPLY = $6A; VK_ADD = $6B;      VK_SEPARATOR = $6C; VK_SUBTRACT = $6D;
  VK_DECIMAL = $6E;  VK_DIVIDE = $6F;
  VK_F1 = $70;  VK_F2 = $71;  VK_F3 = $72;  VK_F4 = $73;  VK_F5 = $74;  VK_F6 = $75;
  VK_F7 = $76;  VK_F8 = $77;  VK_F9 = $78;  VK_F10 = $79; VK_F11 = $7A; VK_F12 = $7B;
  VK_NUMLOCK = $90;  VK_SCROLL = $91;
  VK_LSHIFT = $A0;   VK_RSHIFT = $A1;   VK_LCONTROL = $A2; VK_RCONTROL = $A3;
  VK_LMENU = $A4;    VK_RMENU = $A5;
  VK_OEM_1 = $BA;    VK_OEM_PLUS = $BB; VK_OEM_COMMA = $BC; VK_OEM_MINUS = $BD;
  VK_OEM_PERIOD = $BE; VK_OEM_2 = $BF;  VK_OEM_3 = $C0;
  VK_OEM_4 = $DB;    VK_OEM_5 = $DC;    VK_OEM_6 = $DD;   VK_OEM_7 = $DE;  VK_OEM_102 = $E2;

  // Message boxes
  MB_OK = $00000000;          MB_OKCANCEL = $00000001;   MB_YESNOCANCEL = $00000003;
  MB_YESNO = $00000004;       MB_ICONERROR = $00000010;  MB_ICONQUESTION = $00000020;
  MB_ICONWARNING = $00000030; MB_ICONINFORMATION = $00000040;
  MB_TASKMODAL = $00002000;   MB_SETFOREGROUND = $00010000;
  IDOK = 1; IDCANCEL = 2; IDABORT = 3; IDRETRY = 4; IDIGNORE = 5; IDYES = 6; IDNO = 7;

  // Limits, named as in Windows
  MAXBYTE = 255;  MAXWORD = 65535;  MAXSHORT = 32767;  MAXLONG = $7FFFFFFF;  MAXDWORD = $FFFFFFFF;
  // As in Windows' headers, without a sign: the game writes -MINSHORT (TKMLabelScroll, the credits)
  MINCHAR = $80; MAXCHAR = $7F; MINSHORT = $8000;  MINLONG = $80000000;

implementation

end.
