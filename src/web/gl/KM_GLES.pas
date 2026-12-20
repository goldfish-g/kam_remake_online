unit KM_GLES;
{ Back end of the GL compatibility layer (Docs/WebPort/DESIGN.md 5; work package P4.1): the small
  set of OpenGL ES 3.0 calls the layer draws with, and nothing else.

  Two implementations behind the same declarations:
  - under the SDL host (KMR_HOST_SDL), the matching calls of an OpenGL 3.3 core context, looked
    up through SDL_GL_GetProcAddress by esLoad;
  - in the browser, imports from the module "gl", which the page implements over WebGL2 (work
    package P5.2). Objects cross as small integer handles the page issues, as WebGL's are
    JavaScript objects; text crosses as a pointer and a byte length.

  The calls are shaped after WebGL (create and delete single objects, one value per query) so
  that both sides stay one line each. Constants are those of OpenGL ES 3.0, which OpenGL 3.3 core
  shares. }
{$MODE Delphi}

interface

const
  ES_NO_ERROR = 0;

  ES_POINTS = $0000;
  ES_LINES = $0001;
  ES_TRIANGLES = $0004;

  ES_BYTE = $1400;
  ES_UNSIGNED_BYTE = $1401;
  ES_UNSIGNED_SHORT = $1403;
  ES_UNSIGNED_INT = $1405;
  ES_FLOAT = $1406;

  ES_DEPTH_BUFFER_BIT = $00000100;
  ES_STENCIL_BUFFER_BIT = $00000400;
  ES_COLOR_BUFFER_BIT = $00004000;

  ES_CULL_FACE = $0B44;
  ES_DEPTH_TEST = $0B71;
  ES_STENCIL_TEST = $0B90;
  ES_BLEND = $0BE2;
  ES_SCISSOR_TEST = $0C11;

  ES_VENDOR = $1F00;
  ES_RENDERER = $1F01;
  ES_VERSION = $1F02;
  ES_SHADING_LANGUAGE_VERSION = $8B8C;
  ES_MAX_TEXTURE_SIZE = $0D33;
  ES_MAX_VIEWPORT_DIMS = $0D3A;

  ES_UNPACK_ALIGNMENT = $0CF5;
  ES_PACK_ALIGNMENT = $0D05;

  ES_TEXTURE_2D = $0DE1;
  ES_TEXTURE0 = $84C0;
  ES_TEXTURE_MAG_FILTER = $2800;
  ES_TEXTURE_MIN_FILTER = $2801;
  ES_TEXTURE_WRAP_S = $2802;
  ES_TEXTURE_WRAP_T = $2803;
  ES_TEXTURE_MAX_LEVEL = $813D;
  ES_NEAREST = $2600;
  ES_LINEAR = $2601;
  ES_CLAMP_TO_EDGE = $812F;

  ES_RED = $1903;
  ES_RGBA = $1908;
  ES_R8 = $8229;
  ES_RGBA8 = $8058;
  ES_RGB5_A1 = $8057;

  ES_ARRAY_BUFFER = $8892;
  ES_ELEMENT_ARRAY_BUFFER = $8893;
  ES_STREAM_DRAW = $88E0;
  ES_STATIC_DRAW = $88E4;
  ES_DYNAMIC_DRAW = $88E8;

  ES_FRAGMENT_SHADER = $8B30;
  ES_VERTEX_SHADER = $8B31;
  ES_COMPILE_STATUS = $8B81;
  ES_LINK_STATUS = $8B82;

  ES_FRAMEBUFFER = $8D40;
  ES_READ_FRAMEBUFFER = $8CA8;
  ES_DRAW_FRAMEBUFFER = $8CA9;
  ES_RENDERBUFFER = $8D41;
  ES_COLOR_ATTACHMENT0 = $8CE0;

// Native: looks up every call; aMissing lists those the context lacks. Browser: nothing to do
function esLoad(out aMissing: string): Boolean;
// The first lines of every shader: the GLSL version, and default precisions where they are needed
function esShaderHeader: AnsiString;
// The back end's own description, for the layer's GL_RENDERER string
function esDescription: string;

function esGetError: Cardinal;
function esGetInteger(aName: Cardinal; aIndex: Integer = 0): Integer;
function esGetString(aName: Cardinal): string;

function esCreateShader(aType: Cardinal): Cardinal;
procedure esDeleteShader(aShader: Cardinal);
procedure esShaderSource(aShader: Cardinal; aText: PAnsiChar; aLen: Integer);
procedure esCompileShader(aShader: Cardinal);
function esGetShaderParameter(aShader, aName: Cardinal): Integer;
function esGetShaderInfoLog(aShader: Cardinal): string;
function esCreateProgram: Cardinal;
procedure esAttachShader(aProgram, aShader: Cardinal);
procedure esLinkProgram(aProgram: Cardinal);
function esGetProgramParameter(aProgram, aName: Cardinal): Integer;
function esGetProgramInfoLog(aProgram: Cardinal): string;
procedure esUseProgram(aProgram: Cardinal);
function esGetUniformLocation(aProgram: Cardinal; aName: PAnsiChar; aLen: Integer): Integer;
procedure esUniform1i(aLocation, aValue: Integer);
procedure esUniform1iv(aLocation, aCount: Integer; aValues: PInteger);
procedure esUniform1f(aLocation: Integer; aValue: Single);
procedure esUniform4f(aLocation: Integer; aX, aY, aZ, aW: Single);
procedure esUniformMatrix4fv(aLocation: Integer; aValues: PSingle);

function esCreateBuffer: Cardinal;
procedure esDeleteBuffer(aBuffer: Cardinal);
procedure esBindBuffer(aTarget, aBuffer: Cardinal);
procedure esBufferData(aTarget: Cardinal; aSize: Integer; aData: Pointer; aUsage: Cardinal);
function esCreateVertexArray: Cardinal;
procedure esBindVertexArray(aArray: Cardinal);
procedure esEnableVertexAttribArray(aIndex: Cardinal);
procedure esDisableVertexAttribArray(aIndex: Cardinal);
procedure esVertexAttribPointer(aIndex: Cardinal; aSize: Integer; aType: Cardinal; aNormalized: Boolean;
  aStride, aOffset: Integer);

function esCreateTexture: Cardinal;
procedure esDeleteTexture(aTexture: Cardinal);
procedure esActiveTexture(aUnit: Cardinal);
procedure esBindTexture(aTarget, aTexture: Cardinal);
procedure esTexImage2D(aTarget: Cardinal; aLevel: Integer; aInternalFormat: Cardinal; aWidth, aHeight: Integer;
  aFormat, aType: Cardinal; aData: Pointer);
procedure esTexParameteri(aTarget, aName: Cardinal; aValue: Integer);
procedure esPixelStorei(aName: Cardinal; aValue: Integer);

procedure esDrawArrays(aMode: Cardinal; aFirst, aCount: Integer);
procedure esDrawElements(aMode: Cardinal; aCount: Integer; aType: Cardinal; aOffset: Integer);

procedure esEnable(aCap: Cardinal);
procedure esDisable(aCap: Cardinal);
procedure esBlendFunc(aSrc, aDst: Cardinal);
procedure esDepthFunc(aFunc: Cardinal);
procedure esStencilFunc(aFunc: Cardinal; aRef: Integer; aMask: Cardinal);
procedure esStencilOp(aFail, aZFail, aZPass: Cardinal);
procedure esColorMask(aRed, aGreen, aBlue, aAlpha: Boolean);
procedure esCullFace(aMode: Cardinal);
procedure esScissor(aX, aY, aWidth, aHeight: Integer);
procedure esViewport(aX, aY, aWidth, aHeight: Integer);
procedure esClearColor(aRed, aGreen, aBlue, aAlpha: Single);
procedure esClearStencil(aValue: Integer);
procedure esClear(aMask: Cardinal);

function esCreateFramebuffer: Cardinal;
procedure esDeleteFramebuffer(aFramebuffer: Cardinal);
procedure esBindFramebuffer(aTarget, aFramebuffer: Cardinal);
function esCreateRenderbuffer: Cardinal;
procedure esDeleteRenderbuffer(aRenderbuffer: Cardinal);
procedure esBindRenderbuffer(aTarget, aRenderbuffer: Cardinal);
procedure esRenderbufferStorage(aTarget, aFormat: Cardinal; aWidth, aHeight: Integer);
procedure esFramebufferRenderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer: Cardinal);
procedure esReadBuffer(aMode: Cardinal);
procedure esReadPixels(aX, aY, aWidth, aHeight: Integer; aFormat, aType: Cardinal; aData: Pointer);

procedure esFinish;
procedure esFlush;

implementation
uses
  SysUtils
  {$IFDEF KMR_HOST_SDL}, KM_SDL2{$ENDIF};

{$IFDEF KMR_HOST_SDL}
// OpenGL 3.3 core, through the context the SDL host made current
var
  nGetError: function: Cardinal; cdecl;
  nGetIntegerv: procedure(aName: Cardinal; aData: PInteger); cdecl;
  nGetString: function(aName: Cardinal): PAnsiChar; cdecl;
  nCreateShader: function(aType: Cardinal): Cardinal; cdecl;
  nDeleteShader: procedure(aShader: Cardinal); cdecl;
  nShaderSource: procedure(aShader: Cardinal; aCount: Integer; aText: PPAnsiChar; aLen: PInteger); cdecl;
  nCompileShader: procedure(aShader: Cardinal); cdecl;
  nGetShaderiv: procedure(aShader, aName: Cardinal; aValue: PInteger); cdecl;
  nGetShaderInfoLog: procedure(aShader: Cardinal; aSize: Integer; aLen: PInteger; aText: PAnsiChar); cdecl;
  nCreateProgram: function: Cardinal; cdecl;
  nAttachShader: procedure(aProgram, aShader: Cardinal); cdecl;
  nLinkProgram: procedure(aProgram: Cardinal); cdecl;
  nGetProgramiv: procedure(aProgram, aName: Cardinal; aValue: PInteger); cdecl;
  nGetProgramInfoLog: procedure(aProgram: Cardinal; aSize: Integer; aLen: PInteger; aText: PAnsiChar); cdecl;
  nUseProgram: procedure(aProgram: Cardinal); cdecl;
  nGetUniformLocation: function(aProgram: Cardinal; aName: PAnsiChar): Integer; cdecl;
  nUniform1i: procedure(aLocation, aValue: Integer); cdecl;
  nUniform1iv: procedure(aLocation, aCount: Integer; aValues: PInteger); cdecl;
  nUniform1f: procedure(aLocation: Integer; aValue: Single); cdecl;
  nUniform4f: procedure(aLocation: Integer; aX, aY, aZ, aW: Single); cdecl;
  nUniformMatrix4fv: procedure(aLocation, aCount: Integer; aTranspose: ByteBool; aValues: PSingle); cdecl;
  nGenBuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nDeleteBuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nBindBuffer: procedure(aTarget, aBuffer: Cardinal); cdecl;
  nBufferData: procedure(aTarget: Cardinal; aSize: PtrInt; aData: Pointer; aUsage: Cardinal); cdecl;
  nGenVertexArrays: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nBindVertexArray: procedure(aArray: Cardinal); cdecl;
  nEnableVertexAttribArray: procedure(aIndex: Cardinal); cdecl;
  nDisableVertexAttribArray: procedure(aIndex: Cardinal); cdecl;
  nVertexAttribPointer: procedure(aIndex: Cardinal; aSize: Integer; aType: Cardinal; aNormalized: ByteBool;
    aStride: Integer; aOffset: Pointer); cdecl;
  nGenTextures: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nDeleteTextures: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nActiveTexture: procedure(aUnit: Cardinal); cdecl;
  nBindTexture: procedure(aTarget, aTexture: Cardinal); cdecl;
  nTexImage2D: procedure(aTarget: Cardinal; aLevel, aInternalFormat, aWidth, aHeight, aBorder: Integer;
    aFormat, aType: Cardinal; aData: Pointer); cdecl;
  nTexParameteri: procedure(aTarget, aName: Cardinal; aValue: Integer); cdecl;
  nPixelStorei: procedure(aName: Cardinal; aValue: Integer); cdecl;
  nDrawArrays: procedure(aMode: Cardinal; aFirst, aCount: Integer); cdecl;
  nDrawElements: procedure(aMode: Cardinal; aCount: Integer; aType: Cardinal; aOffset: Pointer); cdecl;
  nEnable: procedure(aCap: Cardinal); cdecl;
  nDisable: procedure(aCap: Cardinal); cdecl;
  nBlendFunc: procedure(aSrc, aDst: Cardinal); cdecl;
  nDepthFunc: procedure(aFunc: Cardinal); cdecl;
  nStencilFunc: procedure(aFunc: Cardinal; aRef: Integer; aMask: Cardinal); cdecl;
  nStencilOp: procedure(aFail, aZFail, aZPass: Cardinal); cdecl;
  nColorMask: procedure(aRed, aGreen, aBlue, aAlpha: ByteBool); cdecl;
  nCullFace: procedure(aMode: Cardinal); cdecl;
  nScissor: procedure(aX, aY, aWidth, aHeight: Integer); cdecl;
  nViewport: procedure(aX, aY, aWidth, aHeight: Integer); cdecl;
  nClearColor: procedure(aRed, aGreen, aBlue, aAlpha: Single); cdecl;
  nClearStencil: procedure(aValue: Integer); cdecl;
  nClear: procedure(aMask: Cardinal); cdecl;
  nGenFramebuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nDeleteFramebuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nBindFramebuffer: procedure(aTarget, aFramebuffer: Cardinal); cdecl;
  nGenRenderbuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nDeleteRenderbuffers: procedure(aCount: Integer; aNames: PCardinal); cdecl;
  nBindRenderbuffer: procedure(aTarget, aRenderbuffer: Cardinal); cdecl;
  nRenderbufferStorage: procedure(aTarget, aFormat: Cardinal; aWidth, aHeight: Integer); cdecl;
  nFramebufferRenderbuffer: procedure(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer: Cardinal); cdecl;
  nReadBuffer: procedure(aMode: Cardinal); cdecl;
  nReadPixels: procedure(aX, aY, aWidth, aHeight: Integer; aFormat, aType: Cardinal; aData: Pointer); cdecl;
  nFinish: procedure; cdecl;
  nFlush: procedure; cdecl;


function esLoad(out aMissing: string): Boolean;

  procedure L(var aProc; const aName: AnsiString);
  begin
    Pointer(aProc) := SDL_GL_GetProcAddress(PAnsiChar(aName));
    if Pointer(aProc) = nil then
      aMissing := aMissing + ' ' + string(aName);
  end;

begin
  aMissing := '';
  L(nGetError, 'glGetError');
  L(nGetIntegerv, 'glGetIntegerv');
  L(nGetString, 'glGetString');
  L(nCreateShader, 'glCreateShader');
  L(nDeleteShader, 'glDeleteShader');
  L(nShaderSource, 'glShaderSource');
  L(nCompileShader, 'glCompileShader');
  L(nGetShaderiv, 'glGetShaderiv');
  L(nGetShaderInfoLog, 'glGetShaderInfoLog');
  L(nCreateProgram, 'glCreateProgram');
  L(nAttachShader, 'glAttachShader');
  L(nLinkProgram, 'glLinkProgram');
  L(nGetProgramiv, 'glGetProgramiv');
  L(nGetProgramInfoLog, 'glGetProgramInfoLog');
  L(nUseProgram, 'glUseProgram');
  L(nGetUniformLocation, 'glGetUniformLocation');
  L(nUniform1i, 'glUniform1i');
  L(nUniform1iv, 'glUniform1iv');
  L(nUniform1f, 'glUniform1f');
  L(nUniform4f, 'glUniform4f');
  L(nUniformMatrix4fv, 'glUniformMatrix4fv');
  L(nGenBuffers, 'glGenBuffers');
  L(nDeleteBuffers, 'glDeleteBuffers');
  L(nBindBuffer, 'glBindBuffer');
  L(nBufferData, 'glBufferData');
  L(nGenVertexArrays, 'glGenVertexArrays');
  L(nBindVertexArray, 'glBindVertexArray');
  L(nEnableVertexAttribArray, 'glEnableVertexAttribArray');
  L(nDisableVertexAttribArray, 'glDisableVertexAttribArray');
  L(nVertexAttribPointer, 'glVertexAttribPointer');
  L(nGenTextures, 'glGenTextures');
  L(nDeleteTextures, 'glDeleteTextures');
  L(nActiveTexture, 'glActiveTexture');
  L(nBindTexture, 'glBindTexture');
  L(nTexImage2D, 'glTexImage2D');
  L(nTexParameteri, 'glTexParameteri');
  L(nPixelStorei, 'glPixelStorei');
  L(nDrawArrays, 'glDrawArrays');
  L(nDrawElements, 'glDrawElements');
  L(nEnable, 'glEnable');
  L(nDisable, 'glDisable');
  L(nBlendFunc, 'glBlendFunc');
  L(nDepthFunc, 'glDepthFunc');
  L(nStencilFunc, 'glStencilFunc');
  L(nStencilOp, 'glStencilOp');
  L(nColorMask, 'glColorMask');
  L(nCullFace, 'glCullFace');
  L(nScissor, 'glScissor');
  L(nViewport, 'glViewport');
  L(nClearColor, 'glClearColor');
  L(nClearStencil, 'glClearStencil');
  L(nClear, 'glClear');
  L(nGenFramebuffers, 'glGenFramebuffers');
  L(nDeleteFramebuffers, 'glDeleteFramebuffers');
  L(nBindFramebuffer, 'glBindFramebuffer');
  L(nGenRenderbuffers, 'glGenRenderbuffers');
  L(nDeleteRenderbuffers, 'glDeleteRenderbuffers');
  L(nBindRenderbuffer, 'glBindRenderbuffer');
  L(nRenderbufferStorage, 'glRenderbufferStorage');
  L(nFramebufferRenderbuffer, 'glFramebufferRenderbuffer');
  L(nReadBuffer, 'glReadBuffer');
  L(nReadPixels, 'glReadPixels');
  L(nFinish, 'glFinish');
  L(nFlush, 'glFlush');
  Result := aMissing = '';
end;


function esShaderHeader: AnsiString;
begin
  Result := '#version 330 core' + #10;
end;


function esDescription: string;
begin
  Result := 'OpenGL ' + esGetString(ES_VERSION) + ', ' + esGetString(ES_RENDERER);
end;


function esGetError: Cardinal; begin Result := nGetError; end;

function esGetInteger(aName: Cardinal; aIndex: Integer = 0): Integer;
var
  values: array [0..3] of Integer;
begin
  FillChar(values, SizeOf(values), 0);
  nGetIntegerv(aName, @values[0]);
  Result := values[aIndex];
end;

function esGetString(aName: Cardinal): string;
begin
  Result := string(AnsiString(nGetString(aName)));
end;

function esCreateShader(aType: Cardinal): Cardinal; begin Result := nCreateShader(aType); end;
procedure esDeleteShader(aShader: Cardinal); begin nDeleteShader(aShader); end;

procedure esShaderSource(aShader: Cardinal; aText: PAnsiChar; aLen: Integer);
begin
  nShaderSource(aShader, 1, @aText, @aLen);
end;

procedure esCompileShader(aShader: Cardinal); begin nCompileShader(aShader); end;

function esGetShaderParameter(aShader, aName: Cardinal): Integer;
begin
  Result := 0;
  nGetShaderiv(aShader, aName, @Result);
end;

function esGetShaderInfoLog(aShader: Cardinal): string;
var
  buf: array [0..4095] of AnsiChar;
  len: Integer;
begin
  len := 0;
  nGetShaderInfoLog(aShader, SizeOf(buf), @len, @buf[0]);
  SetString(Result, PAnsiChar(@buf[0]), len);
end;

function esCreateProgram: Cardinal; begin Result := nCreateProgram; end;
procedure esAttachShader(aProgram, aShader: Cardinal); begin nAttachShader(aProgram, aShader); end;
procedure esLinkProgram(aProgram: Cardinal); begin nLinkProgram(aProgram); end;

function esGetProgramParameter(aProgram, aName: Cardinal): Integer;
begin
  Result := 0;
  nGetProgramiv(aProgram, aName, @Result);
end;

function esGetProgramInfoLog(aProgram: Cardinal): string;
var
  buf: array [0..4095] of AnsiChar;
  len: Integer;
begin
  len := 0;
  nGetProgramInfoLog(aProgram, SizeOf(buf), @len, @buf[0]);
  SetString(Result, PAnsiChar(@buf[0]), len);
end;

procedure esUseProgram(aProgram: Cardinal); begin nUseProgram(aProgram); end;

function esGetUniformLocation(aProgram: Cardinal; aName: PAnsiChar; aLen: Integer): Integer;
var
  s: AnsiString;
begin
  SetString(s, aName, aLen); // zero-terminated for the C call
  Result := nGetUniformLocation(aProgram, PAnsiChar(s));
end;

procedure esUniform1i(aLocation, aValue: Integer); begin nUniform1i(aLocation, aValue); end;
procedure esUniform1iv(aLocation, aCount: Integer; aValues: PInteger); begin nUniform1iv(aLocation, aCount, aValues); end;
procedure esUniform1f(aLocation: Integer; aValue: Single); begin nUniform1f(aLocation, aValue); end;
procedure esUniform4f(aLocation: Integer; aX, aY, aZ, aW: Single); begin nUniform4f(aLocation, aX, aY, aZ, aW); end;
procedure esUniformMatrix4fv(aLocation: Integer; aValues: PSingle); begin nUniformMatrix4fv(aLocation, 1, False, aValues); end;

function esCreateBuffer: Cardinal;
begin
  Result := 0;
  nGenBuffers(1, @Result);
end;

procedure esDeleteBuffer(aBuffer: Cardinal); begin nDeleteBuffers(1, @aBuffer); end;
procedure esBindBuffer(aTarget, aBuffer: Cardinal); begin nBindBuffer(aTarget, aBuffer); end;
procedure esBufferData(aTarget: Cardinal; aSize: Integer; aData: Pointer; aUsage: Cardinal); begin nBufferData(aTarget, aSize, aData, aUsage); end;

function esCreateVertexArray: Cardinal;
begin
  Result := 0;
  nGenVertexArrays(1, @Result);
end;

procedure esBindVertexArray(aArray: Cardinal); begin nBindVertexArray(aArray); end;
procedure esEnableVertexAttribArray(aIndex: Cardinal); begin nEnableVertexAttribArray(aIndex); end;
procedure esDisableVertexAttribArray(aIndex: Cardinal); begin nDisableVertexAttribArray(aIndex); end;

procedure esVertexAttribPointer(aIndex: Cardinal; aSize: Integer; aType: Cardinal; aNormalized: Boolean;
  aStride, aOffset: Integer);
begin
  nVertexAttribPointer(aIndex, aSize, aType, aNormalized, aStride, Pointer(PtrInt(aOffset)));
end;

function esCreateTexture: Cardinal;
begin
  Result := 0;
  nGenTextures(1, @Result);
end;

procedure esDeleteTexture(aTexture: Cardinal); begin nDeleteTextures(1, @aTexture); end;
procedure esActiveTexture(aUnit: Cardinal); begin nActiveTexture(aUnit); end;
procedure esBindTexture(aTarget, aTexture: Cardinal); begin nBindTexture(aTarget, aTexture); end;

procedure esTexImage2D(aTarget: Cardinal; aLevel: Integer; aInternalFormat: Cardinal; aWidth, aHeight: Integer;
  aFormat, aType: Cardinal; aData: Pointer);
begin
  nTexImage2D(aTarget, aLevel, aInternalFormat, aWidth, aHeight, 0, aFormat, aType, aData);
end;

procedure esTexParameteri(aTarget, aName: Cardinal; aValue: Integer); begin nTexParameteri(aTarget, aName, aValue); end;
procedure esPixelStorei(aName: Cardinal; aValue: Integer); begin nPixelStorei(aName, aValue); end;
procedure esDrawArrays(aMode: Cardinal; aFirst, aCount: Integer); begin nDrawArrays(aMode, aFirst, aCount); end;

procedure esDrawElements(aMode: Cardinal; aCount: Integer; aType: Cardinal; aOffset: Integer);
begin
  nDrawElements(aMode, aCount, aType, Pointer(PtrInt(aOffset)));
end;

procedure esEnable(aCap: Cardinal); begin nEnable(aCap); end;
procedure esDisable(aCap: Cardinal); begin nDisable(aCap); end;
procedure esBlendFunc(aSrc, aDst: Cardinal); begin nBlendFunc(aSrc, aDst); end;
procedure esDepthFunc(aFunc: Cardinal); begin nDepthFunc(aFunc); end;
procedure esStencilFunc(aFunc: Cardinal; aRef: Integer; aMask: Cardinal); begin nStencilFunc(aFunc, aRef, aMask); end;
procedure esStencilOp(aFail, aZFail, aZPass: Cardinal); begin nStencilOp(aFail, aZFail, aZPass); end;
procedure esColorMask(aRed, aGreen, aBlue, aAlpha: Boolean); begin nColorMask(aRed, aGreen, aBlue, aAlpha); end;
procedure esCullFace(aMode: Cardinal); begin nCullFace(aMode); end;
procedure esScissor(aX, aY, aWidth, aHeight: Integer); begin nScissor(aX, aY, aWidth, aHeight); end;
procedure esViewport(aX, aY, aWidth, aHeight: Integer); begin nViewport(aX, aY, aWidth, aHeight); end;
procedure esClearColor(aRed, aGreen, aBlue, aAlpha: Single); begin nClearColor(aRed, aGreen, aBlue, aAlpha); end;
procedure esClearStencil(aValue: Integer); begin nClearStencil(aValue); end;
procedure esClear(aMask: Cardinal); begin nClear(aMask); end;

function esCreateFramebuffer: Cardinal;
begin
  Result := 0;
  nGenFramebuffers(1, @Result);
end;

procedure esDeleteFramebuffer(aFramebuffer: Cardinal); begin nDeleteFramebuffers(1, @aFramebuffer); end;
procedure esBindFramebuffer(aTarget, aFramebuffer: Cardinal); begin nBindFramebuffer(aTarget, aFramebuffer); end;

function esCreateRenderbuffer: Cardinal;
begin
  Result := 0;
  nGenRenderbuffers(1, @Result);
end;

procedure esDeleteRenderbuffer(aRenderbuffer: Cardinal); begin nDeleteRenderbuffers(1, @aRenderbuffer); end;
procedure esBindRenderbuffer(aTarget, aRenderbuffer: Cardinal); begin nBindRenderbuffer(aTarget, aRenderbuffer); end;
procedure esRenderbufferStorage(aTarget, aFormat: Cardinal; aWidth, aHeight: Integer); begin nRenderbufferStorage(aTarget, aFormat, aWidth, aHeight); end;

procedure esFramebufferRenderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer: Cardinal);
begin
  nFramebufferRenderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer);
end;

procedure esReadBuffer(aMode: Cardinal); begin nReadBuffer(aMode); end;

procedure esReadPixels(aX, aY, aWidth, aHeight: Integer; aFormat, aType: Cardinal; aData: Pointer);
begin
  nReadPixels(aX, aY, aWidth, aHeight, aFormat, aType, aData);
end;

procedure esFinish; begin nFinish; end;
procedure esFlush; begin nFlush; end;

{$ELSE}
// The browser: imports from the page's "gl" module over WebGL2 (work package P5.2). Strings are
// returned into the caller's buffer; the result is their length in bytes.
function gl_get_error: Cardinal; external 'gl' name 'getError';
function gl_get_integer(aName: Cardinal; aIndex: Integer): Integer; external 'gl' name 'getInteger';
function gl_get_string(aName: Cardinal; aBuf: PAnsiChar; aSize: Integer): Integer; external 'gl' name 'getString';
function gl_create_shader(aType: Cardinal): Cardinal; external 'gl' name 'createShader';
procedure gl_delete_shader(aShader: Cardinal); external 'gl' name 'deleteShader';
procedure gl_shader_source(aShader: Cardinal; aText: PAnsiChar; aLen: Integer); external 'gl' name 'shaderSource';
procedure gl_compile_shader(aShader: Cardinal); external 'gl' name 'compileShader';
function gl_get_shader_parameter(aShader, aName: Cardinal): Integer; external 'gl' name 'getShaderParameter';
function gl_get_shader_info_log(aShader: Cardinal; aBuf: PAnsiChar; aSize: Integer): Integer; external 'gl' name 'getShaderInfoLog';
function gl_create_program: Cardinal; external 'gl' name 'createProgram';
procedure gl_attach_shader(aProgram, aShader: Cardinal); external 'gl' name 'attachShader';
procedure gl_link_program(aProgram: Cardinal); external 'gl' name 'linkProgram';
function gl_get_program_parameter(aProgram, aName: Cardinal): Integer; external 'gl' name 'getProgramParameter';
function gl_get_program_info_log(aProgram: Cardinal; aBuf: PAnsiChar; aSize: Integer): Integer; external 'gl' name 'getProgramInfoLog';
procedure gl_use_program(aProgram: Cardinal); external 'gl' name 'useProgram';
function gl_get_uniform_location(aProgram: Cardinal; aName: PAnsiChar; aLen: Integer): Integer; external 'gl' name 'getUniformLocation';
procedure gl_uniform1i(aLocation, aValue: Integer); external 'gl' name 'uniform1i';
procedure gl_uniform1iv(aLocation, aCount: Integer; aValues: PInteger); external 'gl' name 'uniform1iv';
procedure gl_uniform1f(aLocation: Integer; aValue: Single); external 'gl' name 'uniform1f';
procedure gl_uniform4f(aLocation: Integer; aX, aY, aZ, aW: Single); external 'gl' name 'uniform4f';
procedure gl_uniform_matrix4fv(aLocation: Integer; aValues: PSingle); external 'gl' name 'uniformMatrix4fv';
function gl_create_buffer: Cardinal; external 'gl' name 'createBuffer';
procedure gl_delete_buffer(aBuffer: Cardinal); external 'gl' name 'deleteBuffer';
procedure gl_bind_buffer(aTarget, aBuffer: Cardinal); external 'gl' name 'bindBuffer';
procedure gl_buffer_data(aTarget: Cardinal; aSize: Integer; aData: Pointer; aUsage: Cardinal); external 'gl' name 'bufferData';
function gl_create_vertex_array: Cardinal; external 'gl' name 'createVertexArray';
procedure gl_bind_vertex_array(aArray: Cardinal); external 'gl' name 'bindVertexArray';
procedure gl_enable_vertex_attrib_array(aIndex: Cardinal); external 'gl' name 'enableVertexAttribArray';
procedure gl_disable_vertex_attrib_array(aIndex: Cardinal); external 'gl' name 'disableVertexAttribArray';
procedure gl_vertex_attrib_pointer(aIndex: Cardinal; aSize: Integer; aType: Cardinal; aNormalized: Integer;
  aStride, aOffset: Integer); external 'gl' name 'vertexAttribPointer';
function gl_create_texture: Cardinal; external 'gl' name 'createTexture';
procedure gl_delete_texture(aTexture: Cardinal); external 'gl' name 'deleteTexture';
procedure gl_active_texture(aUnit: Cardinal); external 'gl' name 'activeTexture';
procedure gl_bind_texture(aTarget, aTexture: Cardinal); external 'gl' name 'bindTexture';
procedure gl_tex_image2d(aTarget: Cardinal; aLevel: Integer; aInternalFormat: Cardinal; aWidth, aHeight: Integer;
  aFormat, aType: Cardinal; aData: Pointer; aDataLen: Integer); external 'gl' name 'texImage2D';
procedure gl_tex_parameteri(aTarget, aName: Cardinal; aValue: Integer); external 'gl' name 'texParameteri';
procedure gl_pixel_storei(aName: Cardinal; aValue: Integer); external 'gl' name 'pixelStorei';
procedure gl_draw_arrays(aMode: Cardinal; aFirst, aCount: Integer); external 'gl' name 'drawArrays';
procedure gl_draw_elements(aMode: Cardinal; aCount: Integer; aType: Cardinal; aOffset: Integer); external 'gl' name 'drawElements';
procedure gl_enable(aCap: Cardinal); external 'gl' name 'enable';
procedure gl_disable(aCap: Cardinal); external 'gl' name 'disable';
procedure gl_blend_func(aSrc, aDst: Cardinal); external 'gl' name 'blendFunc';
procedure gl_depth_func(aFunc: Cardinal); external 'gl' name 'depthFunc';
procedure gl_stencil_func(aFunc: Cardinal; aRef: Integer; aMask: Cardinal); external 'gl' name 'stencilFunc';
procedure gl_stencil_op(aFail, aZFail, aZPass: Cardinal); external 'gl' name 'stencilOp';
procedure gl_color_mask(aRed, aGreen, aBlue, aAlpha: Integer); external 'gl' name 'colorMask';
procedure gl_cull_face(aMode: Cardinal); external 'gl' name 'cullFace';
procedure gl_scissor(aX, aY, aWidth, aHeight: Integer); external 'gl' name 'scissor';
procedure gl_viewport(aX, aY, aWidth, aHeight: Integer); external 'gl' name 'viewport';
procedure gl_clear_color(aRed, aGreen, aBlue, aAlpha: Single); external 'gl' name 'clearColor';
procedure gl_clear_stencil(aValue: Integer); external 'gl' name 'clearStencil';
procedure gl_clear(aMask: Cardinal); external 'gl' name 'clear';
function gl_create_framebuffer: Cardinal; external 'gl' name 'createFramebuffer';
procedure gl_delete_framebuffer(aFramebuffer: Cardinal); external 'gl' name 'deleteFramebuffer';
procedure gl_bind_framebuffer(aTarget, aFramebuffer: Cardinal); external 'gl' name 'bindFramebuffer';
function gl_create_renderbuffer: Cardinal; external 'gl' name 'createRenderbuffer';
procedure gl_delete_renderbuffer(aRenderbuffer: Cardinal); external 'gl' name 'deleteRenderbuffer';
procedure gl_bind_renderbuffer(aTarget, aRenderbuffer: Cardinal); external 'gl' name 'bindRenderbuffer';
procedure gl_renderbuffer_storage(aTarget, aFormat: Cardinal; aWidth, aHeight: Integer); external 'gl' name 'renderbufferStorage';
procedure gl_framebuffer_renderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer: Cardinal); external 'gl' name 'framebufferRenderbuffer';
procedure gl_read_buffer(aMode: Cardinal); external 'gl' name 'readBuffer';
procedure gl_read_pixels(aX, aY, aWidth, aHeight: Integer; aFormat, aType: Cardinal; aData: Pointer; aDataLen: Integer); external 'gl' name 'readPixels';
procedure gl_finish; external 'gl' name 'finish';
procedure gl_flush; external 'gl' name 'flush';


function esLoad(out aMissing: string): Boolean;
begin
  aMissing := '';
  Result := True;
end;

function esShaderHeader: AnsiString;
begin
  Result := '#version 300 es' + #10 + 'precision highp float;' + #10 + 'precision highp int;' + #10;
end;

function esDescription: string;
begin
  Result := 'WebGL2 ' + esGetString(ES_VERSION) + ', ' + esGetString(ES_RENDERER);
end;

function esGetError: Cardinal; begin Result := gl_get_error; end;
function esGetInteger(aName: Cardinal; aIndex: Integer = 0): Integer; begin Result := gl_get_integer(aName, aIndex); end;

function esGetString(aName: Cardinal): string;
var
  buf: array [0..1023] of AnsiChar;
begin
  SetString(Result, PAnsiChar(@buf[0]), gl_get_string(aName, @buf[0], SizeOf(buf)));
end;

function esCreateShader(aType: Cardinal): Cardinal; begin Result := gl_create_shader(aType); end;
procedure esDeleteShader(aShader: Cardinal); begin gl_delete_shader(aShader); end;
procedure esShaderSource(aShader: Cardinal; aText: PAnsiChar; aLen: Integer); begin gl_shader_source(aShader, aText, aLen); end;
procedure esCompileShader(aShader: Cardinal); begin gl_compile_shader(aShader); end;
function esGetShaderParameter(aShader, aName: Cardinal): Integer; begin Result := gl_get_shader_parameter(aShader, aName); end;

function esGetShaderInfoLog(aShader: Cardinal): string;
var
  buf: array [0..4095] of AnsiChar;
begin
  SetString(Result, PAnsiChar(@buf[0]), gl_get_shader_info_log(aShader, @buf[0], SizeOf(buf)));
end;

function esCreateProgram: Cardinal; begin Result := gl_create_program; end;
procedure esAttachShader(aProgram, aShader: Cardinal); begin gl_attach_shader(aProgram, aShader); end;
procedure esLinkProgram(aProgram: Cardinal); begin gl_link_program(aProgram); end;
function esGetProgramParameter(aProgram, aName: Cardinal): Integer; begin Result := gl_get_program_parameter(aProgram, aName); end;

function esGetProgramInfoLog(aProgram: Cardinal): string;
var
  buf: array [0..4095] of AnsiChar;
begin
  SetString(Result, PAnsiChar(@buf[0]), gl_get_program_info_log(aProgram, @buf[0], SizeOf(buf)));
end;

procedure esUseProgram(aProgram: Cardinal); begin gl_use_program(aProgram); end;
function esGetUniformLocation(aProgram: Cardinal; aName: PAnsiChar; aLen: Integer): Integer; begin Result := gl_get_uniform_location(aProgram, aName, aLen); end;
procedure esUniform1i(aLocation, aValue: Integer); begin gl_uniform1i(aLocation, aValue); end;
procedure esUniform1iv(aLocation, aCount: Integer; aValues: PInteger); begin gl_uniform1iv(aLocation, aCount, aValues); end;
procedure esUniform1f(aLocation: Integer; aValue: Single); begin gl_uniform1f(aLocation, aValue); end;
procedure esUniform4f(aLocation: Integer; aX, aY, aZ, aW: Single); begin gl_uniform4f(aLocation, aX, aY, aZ, aW); end;
procedure esUniformMatrix4fv(aLocation: Integer; aValues: PSingle); begin gl_uniform_matrix4fv(aLocation, aValues); end;
function esCreateBuffer: Cardinal; begin Result := gl_create_buffer; end;
procedure esDeleteBuffer(aBuffer: Cardinal); begin gl_delete_buffer(aBuffer); end;
procedure esBindBuffer(aTarget, aBuffer: Cardinal); begin gl_bind_buffer(aTarget, aBuffer); end;
procedure esBufferData(aTarget: Cardinal; aSize: Integer; aData: Pointer; aUsage: Cardinal); begin gl_buffer_data(aTarget, aSize, aData, aUsage); end;
function esCreateVertexArray: Cardinal; begin Result := gl_create_vertex_array; end;
procedure esBindVertexArray(aArray: Cardinal); begin gl_bind_vertex_array(aArray); end;
procedure esEnableVertexAttribArray(aIndex: Cardinal); begin gl_enable_vertex_attrib_array(aIndex); end;
procedure esDisableVertexAttribArray(aIndex: Cardinal); begin gl_disable_vertex_attrib_array(aIndex); end;

procedure esVertexAttribPointer(aIndex: Cardinal; aSize: Integer; aType: Cardinal; aNormalized: Boolean;
  aStride, aOffset: Integer);
begin
  gl_vertex_attrib_pointer(aIndex, aSize, aType, Ord(aNormalized), aStride, aOffset);
end;

function esCreateTexture: Cardinal; begin Result := gl_create_texture; end;
procedure esDeleteTexture(aTexture: Cardinal); begin gl_delete_texture(aTexture); end;
procedure esActiveTexture(aUnit: Cardinal); begin gl_active_texture(aUnit); end;
procedure esBindTexture(aTarget, aTexture: Cardinal); begin gl_bind_texture(aTarget, aTexture); end;

// The page needs the data's length to make a typed-array view of module memory
procedure esTexImage2D(aTarget: Cardinal; aLevel: Integer; aInternalFormat: Cardinal; aWidth, aHeight: Integer;
  aFormat, aType: Cardinal; aData: Pointer);
var
  bpp: Integer;
begin
  if aFormat = ES_RED then bpp := 1 else bpp := 4;
  gl_tex_image2d(aTarget, aLevel, aInternalFormat, aWidth, aHeight, aFormat, aType, aData, aWidth * aHeight * bpp);
end;

procedure esTexParameteri(aTarget, aName: Cardinal; aValue: Integer); begin gl_tex_parameteri(aTarget, aName, aValue); end;
procedure esPixelStorei(aName: Cardinal; aValue: Integer); begin gl_pixel_storei(aName, aValue); end;
procedure esDrawArrays(aMode: Cardinal; aFirst, aCount: Integer); begin gl_draw_arrays(aMode, aFirst, aCount); end;
procedure esDrawElements(aMode: Cardinal; aCount: Integer; aType: Cardinal; aOffset: Integer); begin gl_draw_elements(aMode, aCount, aType, aOffset); end;
procedure esEnable(aCap: Cardinal); begin gl_enable(aCap); end;
procedure esDisable(aCap: Cardinal); begin gl_disable(aCap); end;
procedure esBlendFunc(aSrc, aDst: Cardinal); begin gl_blend_func(aSrc, aDst); end;
procedure esDepthFunc(aFunc: Cardinal); begin gl_depth_func(aFunc); end;
procedure esStencilFunc(aFunc: Cardinal; aRef: Integer; aMask: Cardinal); begin gl_stencil_func(aFunc, aRef, aMask); end;
procedure esStencilOp(aFail, aZFail, aZPass: Cardinal); begin gl_stencil_op(aFail, aZFail, aZPass); end;
procedure esColorMask(aRed, aGreen, aBlue, aAlpha: Boolean); begin gl_color_mask(Ord(aRed), Ord(aGreen), Ord(aBlue), Ord(aAlpha)); end;
procedure esCullFace(aMode: Cardinal); begin gl_cull_face(aMode); end;
procedure esScissor(aX, aY, aWidth, aHeight: Integer); begin gl_scissor(aX, aY, aWidth, aHeight); end;
procedure esViewport(aX, aY, aWidth, aHeight: Integer); begin gl_viewport(aX, aY, aWidth, aHeight); end;
procedure esClearColor(aRed, aGreen, aBlue, aAlpha: Single); begin gl_clear_color(aRed, aGreen, aBlue, aAlpha); end;
procedure esClearStencil(aValue: Integer); begin gl_clear_stencil(aValue); end;
procedure esClear(aMask: Cardinal); begin gl_clear(aMask); end;
function esCreateFramebuffer: Cardinal; begin Result := gl_create_framebuffer; end;
procedure esDeleteFramebuffer(aFramebuffer: Cardinal); begin gl_delete_framebuffer(aFramebuffer); end;
procedure esBindFramebuffer(aTarget, aFramebuffer: Cardinal); begin gl_bind_framebuffer(aTarget, aFramebuffer); end;
function esCreateRenderbuffer: Cardinal; begin Result := gl_create_renderbuffer; end;
procedure esDeleteRenderbuffer(aRenderbuffer: Cardinal); begin gl_delete_renderbuffer(aRenderbuffer); end;
procedure esBindRenderbuffer(aTarget, aRenderbuffer: Cardinal); begin gl_bind_renderbuffer(aTarget, aRenderbuffer); end;
procedure esRenderbufferStorage(aTarget, aFormat: Cardinal; aWidth, aHeight: Integer); begin gl_renderbuffer_storage(aTarget, aFormat, aWidth, aHeight); end;
procedure esFramebufferRenderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer: Cardinal); begin gl_framebuffer_renderbuffer(aTarget, aAttachment, aRenderbufferTarget, aRenderbuffer); end;
procedure esReadBuffer(aMode: Cardinal); begin gl_read_buffer(aMode); end;
procedure esReadPixels(aX, aY, aWidth, aHeight: Integer; aFormat, aType: Cardinal; aData: Pointer); begin gl_read_pixels(aX, aY, aWidth, aHeight, aFormat, aType, aData, aWidth * aHeight * 4); end;
procedure esFinish; begin gl_finish; end;
procedure esFlush; begin gl_flush; end;
{$ENDIF}

end.
