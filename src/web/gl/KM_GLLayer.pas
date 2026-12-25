unit KM_GLLayer;
{ The GL compatibility layer (Docs/WebPort/DESIGN.md 5; work packages P4.2 to P4.9): the OpenGL
  1.x calls the game makes (PLAN.md Appendix B), drawn with the OpenGL ES 3.0 subset of KM_GLES.

  GLLayerInit fills the function variables of the dglOpenGL stand-in (src/web/shim) with the
  routines below, so the game's render code runs unchanged.

  How it draws:
  - Immediate-mode vertices are transformed by the current matrices on the processor and kept
    in clip space, so a matrix change never ends a batch (5.2).
  - glEnd turns every primitive into triangles: quads, strips, fans and polygons directly; lines
    and points into quads of the current width and size, in window space, widened along the
    minor axis as OpenGL widens aliased lines; stippled lines into dashes.
  - A batch carries up to eight textures (slot 0 is a white texture, for untextured drawing). It
    ends when a ninth is needed, when the drawing state differs, and on the events of
    TGLLayerBatchEnd. State is compared when the next primitive arrives.
  - The terrain's vertex arrays (glVertexPointer, glTexCoordPointer, glDrawElements) are drawn
    at once, by a second program that takes the matrix as a uniform (5.3).
  - Clip planes, which the game uses only as axis-aligned limits for UI controls, become a
    scissor rectangle in window coordinates (5.4).
  - Textures in GL_ALPHA (team colours, construction masks) are uploaded as one channel and
    flagged, and the shader applies them as fixed-function OpenGL applies GL_ALPHA (5.5). }
{$MODE Delphi}{$H+}

interface

type
  // Why a batch was drawn (DESIGN.md 5.7)
  TGLLayerBatchEnd = (
    beTextures,       // a ninth texture was needed
    beState,          // the drawing state changed
    beVertexArray,    // the vertex-array path drew
    beTextureChange,  // a texture in the batch was changed or deleted
    beClear,
    beViewport,
    beFramebuffer,    // the framebuffer changed
    beReadPixels,
    beFrameEnd,       // glFinish, which the game calls once per frame
    beFull);          // the vertex buffer was full

  TGLLayerStats = record
    DrawCalls: Integer;
    Vertices: Integer;
    BytesUploaded: Int64;   // vertex, index and texture data sent to the back end
    TextureUploads: Integer;
    BackendUsec: Int64;     // time inside the back end's draw and upload calls, with GLLayerSetTiming
    BatchEnds: array [TGLLayerBatchEnd] of Integer;
  end;

// With the host's context current: loads the back end, builds the programs and assigns the
// dglOpenGL function variables. On failure aError says why
function GLLayerInit(out aError: string): Boolean;
// The counters of the last frame that ended with glFinish
function GLLayerLastFrame: TGLLayerStats;
function GLLayerStatsText(const aStats: TGLLayerStats): string;
// Dry: vertices, primitives, vertex-array draws, clears and uploads return at once, so a frame
// drawn dry costs what the game's own drawing code costs. Used to measure the layer's time
procedure GLLayerSetDry(aDry: Boolean);
// Measures BackendUsec. The clock costs as much as many a call, so not otherwise
procedure GLLayerSetTiming(aTiming: Boolean);
// Microseconds of a monotonic clock
function GLLayerClockUsec: Int64;
// A picture's upright quad: what glBegin(GL_QUADS), four times glTexCoord2f and glVertex2f, and glEnd
// draw from (aX1, aY1) with (aU1, aV2) by (aX2, aY1), (aX2, aY2), (aX1, aY2). For the sprites, of which
// a view of the whole map has thousands
procedure GLLayerSprite(aU1, aV1, aU2, aV2, aX1, aY1, aX2, aY2: Single);
// Quads whose corners are ready: four times x, y, z, u, v each. What glBegin(GL_TRIANGLE_FAN), four
// times glTexCoord2f and glVertex3f, and glEnd draw for each of them
procedure GLLayerQuads(aCorners: Pointer; aCount: Integer);

implementation
uses
  SysUtils, Math, TypInfo,
  {$IFDEF CPUWASM32}WasiAPI,{$ELSE}Linux, UnixType,{$ENDIF}
  dglOpenGL, KM_GLES, KM_Log;

const
  // OpenGL values the layer reads that the stand-in may not declare (it holds only the names the
  // game's code uses)
  LGL_POINTS = $0000;
  LGL_LINES = $0001;
  LGL_LINE_LOOP = $0002;
  LGL_LINE_STRIP = $0003;
  LGL_TRIANGLES = $0004;
  LGL_TRIANGLE_STRIP = $0005;
  LGL_TRIANGLE_FAN = $0006;
  LGL_QUADS = $0007;
  LGL_QUAD_STRIP = $0008;
  LGL_POLYGON = $0009;

  LGL_NEVER = $0200;
  LGL_ALWAYS = $0207;
  LGL_LESS = $0201;
  LGL_KEEP = $1E00;
  LGL_ONE = 1;
  LGL_ZERO = 0;
  LGL_BACK = $0405;

  LGL_MODELVIEW = $1700;
  LGL_PROJECTION = $1701;

  LGL_BLEND = $0BE2;
  LGL_DEPTH_TEST = $0B71;
  LGL_STENCIL_TEST = $0B90;
  LGL_ALPHA_TEST = $0BC0;
  LGL_TEXTURE_2D = $0DE1;
  LGL_LINE_STIPPLE = $0B24;
  LGL_CULL_FACE = $0B44;
  LGL_CLIP_PLANE0 = $3000;

  LGL_VERTEX_ARRAY = $8074;
  LGL_TEXTURE_COORD_ARRAY = $8078;
  LGL_ARRAY_BUFFER = $8892;
  LGL_ELEMENT_ARRAY_BUFFER = $8893;

  LGL_LINE_BIT = $00000004;
  LGL_POINT_BIT = $00000002;
  LGL_DEPTH_BUFFER_BIT = $00000100;
  LGL_COLOR_BUFFER_BIT = $00004000;

  LGL_ALPHA = $1906;
  LGL_RGBA = $1908;
  LGL_BGRA = $80E1;
  LGL_RGB5_A1 = $8057;
  LGL_CLAMP = $2900;

  LGL_VENDOR = $1F00;
  LGL_RENDERER = $1F01;
  LGL_VERSION = $1F02;
  LGL_EXTENSIONS = $1F03;
  LGL_VIEWPORT = $0BA2;
  LGL_LINE_WIDTH = $0B21;
  LGL_MAX_VIEWPORT_DIMS = $0D3A;

  SLOTS = 8;                // textures per batch; slot 0 is the white texture
  BATCH_VERTICES = 98304;   // 3 MiB of vertex data
  MODELVIEW_DEPTH = 32;
  PROJECTION_DEPTH = 4;
  ATTRIB_DEPTH = 16;

type
  TMat4 = array [0..15] of Single; // column-major, as OpenGL keeps it
  PMat4 = ^TMat4;

  // 32 bytes; the batch program's attribute layout
  TLayerVertex = packed record
    X, Y, Z, W: Single;   // clip space
    U, V: Single;
    R, G, B, A: Byte;
    Slot, Flags: Byte;    // texture slot; 1 = alpha-only texture
    Pad: Word;
  end;
  PLayerVertex = ^TLayerVertex;
  TSpriteVertices = array [0..5] of TLayerVertex;
  PSpriteVertices = ^TSpriteVertices;
  // The same as whole numbers, which copies faster than a call of Move
  TVertexWords = array [0..3] of Int64;
  PVertexWords = ^TVertexWords;
  TMatWords = array [0..7] of Int64;
  PMatWords = ^TMatWords;

  // What a batch is drawn with; built with every field set, so whole records compare
  TDrawKey = packed record
    Blend, DepthTest, StencilTest, Scissor, Cull: Boolean;
    ColorMask: Byte;            // bits 0..3: red, green, blue, alpha
    AlphaFunc: Byte;            // 0 = alpha test off, else 1..8 for GL_NEVER..GL_ALWAYS
    Pad: Byte;
    BlendSrc, BlendDst, DepthFunc, StencilFunc, StencilFail, StencilZFail, StencilZPass, CullMode: Word;
    StencilRef: Integer;
    StencilMask: Cardinal;
    AlphaRef: Single;
    ScissorX, ScissorY, ScissorW, ScissorH: Integer;
  end;

  // The game's view of the state: what glEnable, glBlendFunc and the rest set
  TShadow = record
    Blend, DepthTest, StencilTest, AlphaTest, Texture2D, Stipple, Cull: Boolean;
    BlendSrc, BlendDst, DepthFunc, StencilFunc, StencilFail, StencilZFail, StencilZPass, CullMode: Cardinal;
    StencilRef: Integer;
    StencilMask: Cardinal;
    ColorMask: Byte;
    AlphaFunc: Cardinal;
    AlphaRef: Single;
    Clip: array [0..3] of Boolean;
    LineWidth, PointSize: Single;
    StippleFactor: Integer;
    StipplePattern: Word;
  end;

  TClipLimit = record
    Axis: Byte;           // 0 = x, 1 = y, 255 = not axis-aligned (ignored)
    Limit: Single;        // window coordinate
    KeepGreater: Boolean;
  end;

  TAttribEntry = record
    Mask: Cardinal;
    S: TShadow;
  end;

  TLayerTexture = record
    Handle: Cardinal;
    AlphaOnly: Boolean;
  end;

  TArrayPointer = record
    Size: Integer;
    Kind: Cardinal;
    Stride: Integer;
    Offset: PtrInt;
    Buffer: Cardinal;   // the game's buffer name bound when the pointer was set
  end;

  TWinPoint = record
    X, Y: Single;
  end;

var
  // Matrices
  fModelView: array [0..MODELVIEW_DEPTH - 1] of TMat4;
  fProjection: array [0..PROJECTION_DEPTH - 1] of TMat4;
  fModelViewTop, fProjectionTop: Integer;
  fMatrixMode: Cardinal;
  fMVP: TMat4;
  fMVPDirty: Boolean;
  fMVPPlain: Boolean;     // fMVP is a scale and a shift, as in all of the game's 2D drawing
  // Whether the matrix was changed since it was pushed. The game pushes and pops around every sprite
  // without changing it, and fMVP stays what it is then
  fModelViewChanged: array [0..MODELVIEW_DEPTH - 1] of Boolean;

  // Current attributes. The colour as a vertex keeps it, and as numbers from 0 to 1, which only the
  // vertex arrays need: they are made of the bytes then, if it was given in bytes
  fColor: Cardinal;
  fColorF: array [0..3] of Single;
  fColorInBytes: Boolean;
  fU, fV: Single;

  // State
  fS: TShadow;
  fClip: array [0..3] of TClipLimit;
  fAttribStack: array [0..ATTRIB_DEPTH - 1] of TAttribEntry;
  fAttribTop: Integer;
  fViewX, fViewY, fViewW, fViewH: Integer;
  fKey: TDrawKey;
  fKeyDirty: Boolean;
  fClipWarned: Boolean;

  // glBegin/glEnd
  fInBegin: Boolean;
  fPrimMode: Cardinal;
  fPrim: array of TLayerVertex;
  fPrimCount: Integer;
  fStippleCounter: Single;
  fDry, fTiming: Boolean;

  // The batch
  fVerts: array of TLayerVertex;
  fCount: Integer;
  fBatchKey: TDrawKey;
  fBatchKeyIsKey: Boolean;  // fBatchKey is known to equal fKey
  fSlotTex: array [0..SLOTS - 1] of Cardinal;
  fSlotCount: Integer;
  fEmitSlot, fEmitFlags: Byte;
  fEmitWord: Cardinal;      // the two as a vertex keeps them, with Pad

  // Back-end objects and what is set on them
  fProgBatch, fProgVA: Cardinal;
  fVAOBatch, fVAOVA, fVBO: Cardinal;
  fWhite: Cardinal;
  fLocBatchAlphaFunc, fLocBatchAlphaRef: Integer;
  fLocVAMatrix, fLocVAColor, fLocVAAlphaOnly, fLocVAAlphaFunc, fLocVAAlphaRef: Integer;
  fGPU: TDrawKey;
  fGPUValid: Boolean;
  fCurProgram, fCurVAO: Cardinal;
  fActiveUnit: Integer;
  fUnitTex: array [0..SLOTS - 1] of Cardinal;
  fBatchAlphaFunc, fVAAlphaFunc: Integer;
  fBatchAlphaRef, fVAAlphaRef: Single;

  // The game's object names
  fTextures: array of TLayerTexture;   // name - 1
  fFreeTextures: array of Cardinal;
  fBoundTexture: Cardinal;
  fBuffers: array of Cardinal;         // name - 1 -> handle
  fArrayBuffer, fElementBuffer: Cardinal;
  fVertexArrayOn, fTexCoordArrayOn: Boolean;
  fVertexPointer, fTexCoordPointer: TArrayPointer;
  fFramebuffers, fRenderbuffers: array of Cardinal;
  fNextQuery: Cardinal;

  // Strings glGetString returns; they must outlive the call
  fVendor, fRenderer, fVersion, fEmpty: AnsiString;

  fFrame, fLastFrame: TGLLayerStats;


function NowUsec: Int64;
{$IFDEF CPUWASM32}
var
  ns: __wasi_timestamp_t;
begin
  __wasi_clock_time_get(__WASI_CLOCKID_MONOTONIC, 1000, @ns);
  Result := Int64(ns div 1000);
end;
{$ELSE}
var
  ts: timespec;
begin
  clock_gettime(CLOCK_MONOTONIC, @ts);
  Result := Int64(ts.tv_sec) * 1000000 + ts.tv_nsec div 1000;
end;
{$ENDIF}


function BackendClock: Int64; inline;
begin
  if fTiming then
    Result := NowUsec
  else
    Result := 0;
end;


procedure LayerLog(const aText: string);
begin
  if gLog <> nil then
    gLog.AddTime('GL layer: ' + aText);
end;


{ Matrices }

const
  IDENTITY: TMat4 = (1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1);

function MatMul(const A, B: TMat4): TMat4;
var
  C, R, K: Integer;
  s: Single;
begin
  for C := 0 to 3 do
    for R := 0 to 3 do
    begin
      s := 0;
      for K := 0 to 3 do
        s := s + A[K * 4 + R] * B[C * 4 + K];
      Result[C * 4 + R] := s;
    end;
end;


function CurrentMatrix: PMat4;
begin
  if fMatrixMode = LGL_PROJECTION then
    Result := @fProjection[fProjectionTop]
  else
    Result := @fModelView[fModelViewTop];
end;


procedure CopyMat(const A: TMat4; out B: TMat4); inline;
var
  s, d: PMatWords;
begin
  s := @A; d := @B;
  d[0] := s[0]; d[1] := s[1]; d[2] := s[2]; d[3] := s[3];
  d[4] := s[4]; d[5] := s[5]; d[6] := s[6]; d[7] := s[7];
end;


procedure CopyVertex(const A: TLayerVertex; out B: TLayerVertex); inline;
var
  s, d: PVertexWords;
begin
  s := @A; d := @B;
  d[0] := s[0]; d[1] := s[1]; d[2] := s[2]; d[3] := s[3];
end;


procedure MatrixChanged; inline;
begin
  fMVPDirty := True;
  if fMatrixMode <> LGL_PROJECTION then
    fModelViewChanged[fModelViewTop] := True;
end;


procedure MultCurrent(const M: TMat4);
var
  P: PMat4;
begin
  P := CurrentMatrix;
  P^ := MatMul(P^, M);
  MatrixChanged;
end;


procedure MakeMVP;
begin
  fMVP := MatMul(fProjection[fProjectionTop], fModelView[fModelViewTop]);
  fMVPPlain := (fMVP[1] = 0) and (fMVP[2] = 0) and (fMVP[3] = 0) and (fMVP[4] = 0) and (fMVP[6] = 0)
    and (fMVP[7] = 0) and (fMVP[8] = 0) and (fMVP[9] = 0) and (fMVP[11] = 0);
  fMVPDirty := False;
end;


procedure UpdateMVP; inline;
begin
  if fMVPDirty then
    MakeMVP;
end;


// a * b + c rounded once, as a fused multiply-add: the product of two singles is exact in double
// precision, so only the sum rounds (and then once more to single, which in rare halfway cases
// differs from a true fused operation)
function FusedMulAdd(a, b, c: Single): Single; inline;
begin
  Result := Double(a) * Double(b) + Double(c);
end;


// The row of the matrix times the vertex, in the order Mesa's vertex stage computes it (which
// makes the layer's pictures match the legacy renderer's to the pixel where texels meet pixel
// centres): the first product, then each further term fused into the sum. A term whose
// coefficient is 0 changes nothing, and the game's 2D matrices are mostly zeros, so it is skipped
function Row(const M: TMat4; aRow: Integer; aX, aY, aZ: Single): Single; inline;
begin
  Result := M[aRow] * aX;
  if M[4 + aRow] <> 0 then
    Result := FusedMulAdd(M[4 + aRow], aY, Result);
  if M[8 + aRow] <> 0 then
    Result := FusedMulAdd(M[8 + aRow], aZ, Result);
  Result := Result + M[12 + aRow];
end;


// What Row gives for a coordinate of a plain matrix: every other term is 0
function PlainCoord(aAxis: Integer; aValue: Single): Single; inline;
begin
  Result := fMVP[aAxis * 5] * aValue;
  Result := Result + fMVP[12 + aAxis];
end;


procedure TransformToClip(aX, aY, aZ: Single; var V: TLayerVertex);
begin
  if fMVPPlain then
  begin
    V.X := PlainCoord(0, aX);
    V.Y := PlainCoord(1, aY);
    V.Z := PlainCoord(2, aZ);
    V.W := fMVP[15];
    Exit;
  end;
  V.X := Row(fMVP, 0, aX, aY, aZ);
  V.Y := Row(fMVP, 1, aX, aY, aZ);
  V.Z := Row(fMVP, 2, aX, aY, aZ);
  V.W := Row(fMVP, 3, aX, aY, aZ);
end;


function ClipToWindow(const V: TLayerVertex): TWinPoint;
var
  w: Single;
begin
  if V.W <> 0 then w := V.W else w := 1;
  Result.X := (V.X / w + 1) * 0.5 * fViewW + fViewX;
  Result.Y := (V.Y / w + 1) * 0.5 * fViewH + fViewY;
end;


// The clip-space position of a window point, at the depth and w given
procedure WindowToClip(aX, aY, aZ, aW: Single; var V: TLayerVertex);
begin
  V.X := ((aX - fViewX) / fViewW * 2 - 1) * aW;
  V.Y := ((aY - fViewY) / fViewH * 2 - 1) * aW;
  V.Z := aZ;
  V.W := aW;
end;


{ State on the back end }

procedure UseProgram(aProgram: Cardinal);
begin
  if fCurProgram = aProgram then Exit;
  esUseProgram(aProgram);
  fCurProgram := aProgram;
end;


procedure BindVAO(aVAO: Cardinal);
begin
  if fCurVAO = aVAO then Exit;
  esBindVertexArray(aVAO);
  fCurVAO := aVAO;
end;


procedure BindUnit(aUnit: Integer; aHandle: Cardinal);
begin
  if fUnitTex[aUnit] = aHandle then Exit;
  if fActiveUnit <> aUnit then
  begin
    esActiveTexture(ES_TEXTURE0 + Cardinal(aUnit));
    fActiveUnit := aUnit;
  end;
  esBindTexture(ES_TEXTURE_2D, aHandle);
  fUnitTex[aUnit] := aHandle;
end;


procedure SetCap(aCap: Cardinal; aOn, aWasOn: Boolean);
begin
  if fGPUValid and (aOn = aWasOn) then Exit;
  if aOn then esEnable(aCap) else esDisable(aCap);
end;


// Brings the back end to the state of aKey, changing only what differs
procedure ApplyKey(const aKey: TDrawKey);
var
  g: TDrawKey;
begin
  g := fGPU;
  SetCap(ES_BLEND, aKey.Blend, g.Blend);
  if aKey.Blend and (not fGPUValid or (aKey.BlendSrc <> g.BlendSrc) or (aKey.BlendDst <> g.BlendDst)) then
    esBlendFunc(aKey.BlendSrc, aKey.BlendDst);
  SetCap(ES_DEPTH_TEST, aKey.DepthTest, g.DepthTest);
  if aKey.DepthTest and (not fGPUValid or (aKey.DepthFunc <> g.DepthFunc)) then
    esDepthFunc(aKey.DepthFunc);
  SetCap(ES_STENCIL_TEST, aKey.StencilTest, g.StencilTest);
  if aKey.StencilTest then
  begin
    if not fGPUValid or (aKey.StencilFunc <> g.StencilFunc) or (aKey.StencilRef <> g.StencilRef) or (aKey.StencilMask <> g.StencilMask) then
      esStencilFunc(aKey.StencilFunc, aKey.StencilRef, aKey.StencilMask);
    if not fGPUValid or (aKey.StencilFail <> g.StencilFail) or (aKey.StencilZFail <> g.StencilZFail) or (aKey.StencilZPass <> g.StencilZPass) then
      esStencilOp(aKey.StencilFail, aKey.StencilZFail, aKey.StencilZPass);
  end;
  SetCap(ES_CULL_FACE, aKey.Cull, g.Cull);
  if aKey.Cull and (not fGPUValid or (aKey.CullMode <> g.CullMode)) then
    esCullFace(aKey.CullMode);
  if not fGPUValid or (aKey.ColorMask <> g.ColorMask) then
    esColorMask(aKey.ColorMask and 1 <> 0, aKey.ColorMask and 2 <> 0, aKey.ColorMask and 4 <> 0, aKey.ColorMask and 8 <> 0);
  SetCap(ES_SCISSOR_TEST, aKey.Scissor, g.Scissor);
  if aKey.Scissor and (not fGPUValid or (aKey.ScissorX <> g.ScissorX) or (aKey.ScissorY <> g.ScissorY)
                       or (aKey.ScissorW <> g.ScissorW) or (aKey.ScissorH <> g.ScissorH)) then
    esScissor(aKey.ScissorX, aKey.ScissorY, aKey.ScissorW, aKey.ScissorH);

  // Parameters of a switched-off feature stay as they were on the back end
  if aKey.Blend then begin g.BlendSrc := aKey.BlendSrc; g.BlendDst := aKey.BlendDst; end;
  if aKey.DepthTest then g.DepthFunc := aKey.DepthFunc;
  if aKey.StencilTest then
  begin
    g.StencilFunc := aKey.StencilFunc; g.StencilRef := aKey.StencilRef; g.StencilMask := aKey.StencilMask;
    g.StencilFail := aKey.StencilFail; g.StencilZFail := aKey.StencilZFail; g.StencilZPass := aKey.StencilZPass;
  end;
  if aKey.Cull then g.CullMode := aKey.CullMode;
  if aKey.Scissor then
  begin
    g.ScissorX := aKey.ScissorX; g.ScissorY := aKey.ScissorY; g.ScissorW := aKey.ScissorW; g.ScissorH := aKey.ScissorH;
  end;
  g.Blend := aKey.Blend; g.DepthTest := aKey.DepthTest; g.StencilTest := aKey.StencilTest;
  g.Cull := aKey.Cull; g.ColorMask := aKey.ColorMask; g.Scissor := aKey.Scissor;
  fGPU := g;
  fGPUValid := True;
end;


// The scissor rectangle of the enabled clip planes: a pixel is kept when its centre lies on the
// kept side of every plane, or on it, as a clip plane keeps points where it is not negative
procedure ClipScissor(var aKey: TDrawKey);
var
  I: Integer;
  x0, x1, y0, y1: Single;
  any: Boolean;
  cx0, cx1, cy0, cy1: Integer;
begin
  any := False;
  x0 := fViewX; x1 := fViewX + fViewW;
  y0 := fViewY; y1 := fViewY + fViewH;
  for I := 0 to 3 do
    if fS.Clip[I] and (fClip[I].Axis <> 255) then
    begin
      any := True;
      if fClip[I].Axis = 0 then
      begin
        if fClip[I].KeepGreater then x0 := Max(x0, fClip[I].Limit) else x1 := Min(x1, fClip[I].Limit);
      end
      else
      begin
        if fClip[I].KeepGreater then y0 := Max(y0, fClip[I].Limit) else y1 := Min(y1, fClip[I].Limit);
      end;
    end;
  aKey.Scissor := any;
  if not any then Exit;
  cx0 := Ceil(x0 - 0.5);
  cx1 := Floor(x1 - 0.5);
  cy0 := Ceil(y0 - 0.5);
  cy1 := Floor(y1 - 0.5);
  aKey.ScissorX := cx0;
  aKey.ScissorY := cy0;
  aKey.ScissorW := Max(cx1 - cx0 + 1, 0);
  aKey.ScissorH := Max(cy1 - cy0 + 1, 0);
end;


procedure BuildKey(var aKey: TDrawKey);
begin
  FillChar(aKey, SizeOf(aKey), 0);
  aKey.Blend := fS.Blend;
  if fS.Blend then
  begin
    aKey.BlendSrc := fS.BlendSrc;
    aKey.BlendDst := fS.BlendDst;
  end;
  aKey.DepthTest := fS.DepthTest;
  if fS.DepthTest then
    aKey.DepthFunc := fS.DepthFunc;
  aKey.StencilTest := fS.StencilTest;
  if fS.StencilTest then
  begin
    aKey.StencilFunc := fS.StencilFunc;
    aKey.StencilRef := fS.StencilRef;
    aKey.StencilMask := fS.StencilMask;
    aKey.StencilFail := fS.StencilFail;
    aKey.StencilZFail := fS.StencilZFail;
    aKey.StencilZPass := fS.StencilZPass;
  end;
  aKey.Cull := fS.Cull;
  if fS.Cull then
    aKey.CullMode := fS.CullMode;
  aKey.ColorMask := fS.ColorMask;
  if fS.AlphaTest then
  begin
    aKey.AlphaFunc := fS.AlphaFunc - LGL_NEVER + 1;
    aKey.AlphaRef := fS.AlphaRef;
  end;
  ClipScissor(aKey);
end;


procedure EnsureKey;
begin
  if not fKeyDirty then Exit;
  BuildKey(fKey);
  fKeyDirty := False;
  fBatchKeyIsKey := False;
end;


procedure StartBatchKey; inline;
begin
  fBatchKey := fKey;
  fBatchKeyIsKey := True;
end;


{ Batches }

procedure CountBatchEnd(aCause: TGLLayerBatchEnd);
begin
  Inc(fFrame.BatchEnds[aCause]);
end;


procedure Flush(aCause: TGLLayerBatchEnd);
var
  t: Int64;
  I: Integer;
begin
  if fCount = 0 then Exit;
  t := BackendClock;
  ApplyKey(fBatchKey);
  UseProgram(fProgBatch);
  BindVAO(fVAOBatch);
  for I := 0 to fSlotCount - 1 do
    BindUnit(I, fSlotTex[I]);
  if (fBatchAlphaFunc <> fBatchKey.AlphaFunc) or (fBatchAlphaRef <> fBatchKey.AlphaRef) then
  begin
    esUniform1i(fLocBatchAlphaFunc, fBatchKey.AlphaFunc);
    esUniform1f(fLocBatchAlphaRef, fBatchKey.AlphaRef);
    fBatchAlphaFunc := fBatchKey.AlphaFunc;
    fBatchAlphaRef := fBatchKey.AlphaRef;
  end;
  esBindBuffer(ES_ARRAY_BUFFER, fVBO);
  esBufferData(ES_ARRAY_BUFFER, fCount * SizeOf(TLayerVertex), @fVerts[0], ES_STREAM_DRAW);
  esDrawArrays(ES_TRIANGLES, 0, fCount);

  Inc(fFrame.DrawCalls);
  Inc(fFrame.Vertices, fCount);
  Inc(fFrame.BytesUploaded, fCount * SizeOf(TLayerVertex));
  CountBatchEnd(aCause);
  fCount := 0;
  fSlotCount := 1;
  Inc(fFrame.BackendUsec, BackendClock - t);
end;


function TextureInBatch(aHandle: Cardinal): Boolean;
var
  I: Integer;
begin
  Result := False;
  if fCount = 0 then Exit;
  for I := 1 to fSlotCount - 1 do
    if fSlotTex[I] = aHandle then
      Exit(True);
end;


// The slot of the texture the next primitive is drawn with; with texturing off or no texture
// bound it is the white slot, which is how fixed-function OpenGL draws with no complete texture
procedure FindSlot;
var
  I: Integer;
  h: Cardinal;
begin
  fEmitFlags := 0;
  if fS.Texture2D and (fBoundTexture <> 0) and (Integer(fBoundTexture) <= Length(fTextures)) then
  begin
    h := fTextures[fBoundTexture - 1].Handle;
    if h <> 0 then
    begin
      if fTextures[fBoundTexture - 1].AlphaOnly then fEmitFlags := 1;
      // Most often the one before had the same
      if (fEmitSlot > 0) and (fEmitSlot < fSlotCount) and (fSlotTex[fEmitSlot] = h) then Exit;
      for I := 1 to fSlotCount - 1 do
        if fSlotTex[I] = h then
        begin
          fEmitSlot := I;
          Exit;
        end;
      if fSlotCount = SLOTS then
      begin
        Flush(beTextures);
        StartBatchKey;
      end;
      fSlotTex[fSlotCount] := h;
      fEmitSlot := fSlotCount;
      Inc(fSlotCount);
      Exit;
    end;
  end;
  fEmitSlot := 0;
end;


procedure AcquireSlot; inline;
begin
  FindSlot;
  fEmitWord := fEmitSlot or fEmitFlags shl 8;
end;


// Before the triangles of one primitive: the batch must have this primitive's state
procedure BeginEmit;
begin
  EnsureKey;
  if not fBatchKeyIsKey then
  begin
    if (fCount > 0) and not CompareMem(@fKey, @fBatchKey, SizeOf(TDrawKey)) then
      Flush(beState);
    StartBatchKey;
  end;
  AcquireSlot;
end;


// Room for aCount vertices more
procedure NeedRoom(aCount: Integer); inline;
begin
  if fCount + aCount > BATCH_VERTICES then
  begin
    Flush(beFull);
    StartBatchKey;
    AcquireSlot;
  end;
end;


procedure EmitTri(const A, B, C: TLayerVertex);
var
  v: PLayerVertex;
begin
  NeedRoom(3);
  v := @fVerts[fCount];
  CopyVertex(A, v^); PCardinal(@v^.Slot)^ := fEmitWord; Inc(v);
  CopyVertex(B, v^); PCardinal(@v^.Slot)^ := fEmitWord; Inc(v);
  CopyVertex(C, v^); PCardinal(@v^.Slot)^ := fEmitWord;
  Inc(fCount, 3);
end;


function Lerp(const A, B: TLayerVertex; T: Single): TLayerVertex;
begin
  Result := A;
  Result.X := A.X + (B.X - A.X) * T;
  Result.Y := A.Y + (B.Y - A.Y) * T;
  Result.Z := A.Z + (B.Z - A.Z) * T;
  Result.W := A.W + (B.W - A.W) * T;
  Result.U := A.U + (B.U - A.U) * T;
  Result.V := A.V + (B.V - A.V) * T;
  Result.R := Round(A.R + (B.R - A.R) * T);
  Result.G := Round(A.G + (B.G - A.G) * T);
  Result.B := Round(A.B + (B.B - A.B) * T);
  Result.A := Round(A.A + (B.A - A.A) * T);
end;


// One piece of a line, from T0 to T1 along it, as a quad of the line width. OpenGL widens an
// aliased line along its minor axis: an x-major line grows up and down, a y-major one sideways
const
  // Which edge of a triangle the rasterizer counts as inside when a pixel centre lies on it: the
  // one with the lower window coordinate (left, bottom) or the higher. Lower on both axes, as
  // measured on Mesa (the lobby and options scenes, compared with the legacy renderer's lines)
  X_LOW_INCLUSIVE = True;
  Y_LOW_INCLUSIVE = True;

const
  LINE_SHIFT = 1 / 256; // pixels: far above the rounding of window coordinates, far below a pixel

function MajorShift(aDelta: Single; aLowInclusive: Boolean): Single;
begin
  Result := 0;
  if (aDelta < 0) and aLowInclusive then Result := LINE_SHIFT;
  if (aDelta > 0) and not aLowInclusive then Result := -LINE_SHIFT;
end;


procedure EmitLinePiece(const A, B: TLayerVertex; T0, T1: Single; aXMajor: Boolean; aHalf: Single);
var
  p0, p1: TLayerVertex;
  w0, w1: TWinPoint;
  c: array [0..3] of TLayerVertex;
  dx, dy, shift: Single;
begin
  p0 := Lerp(A, B, T0);
  p1 := Lerp(A, B, T1);
  w0 := ClipToWindow(p0);
  w1 := ClipToWindow(p1);
  // OpenGL draws a line half-open along its major axis, in the direction it is drawn: the pixel
  // of its first point, not the one of its last (the diamond-exit rule). A quad covers pixel
  // centres on its edges by their position instead, so a line drawn the other way is moved by a
  // hair, which makes its first centre inside and its last outside
  if aXMajor then
    shift := MajorShift(w1.X - w0.X, X_LOW_INCLUSIVE)
  else
    shift := MajorShift(w1.Y - w0.Y, Y_LOW_INCLUSIVE);
  if aXMajor then
  begin
    w0.X := w0.X + shift;
    w1.X := w1.X + shift;
  end
  else
  begin
    w0.Y := w0.Y + shift;
    w1.Y := w1.Y + shift;
  end;
  if aXMajor then begin dx := 0; dy := aHalf; end else begin dx := aHalf; dy := 0; end;
  c[0] := p0; WindowToClip(w0.X - dx, w0.Y - dy, p0.Z, p0.W, c[0]);
  c[1] := p0; WindowToClip(w0.X + dx, w0.Y + dy, p0.Z, p0.W, c[1]);
  c[2] := p1; WindowToClip(w1.X + dx, w1.Y + dy, p1.Z, p1.W, c[2]);
  c[3] := p1; WindowToClip(w1.X - dx, w1.Y - dy, p1.Z, p1.W, c[3]);
  EmitTri(c[0], c[1], c[2]);
  EmitTri(c[0], c[2], c[3]);
end;


procedure EmitSegment(const A, B: TLayerVertex; aResetStipple: Boolean);
var
  wa, wb: TWinPoint;
  dx, dy, majorLen, half, factor, pos, boundary, segEnd: Single;
  xMajor: Boolean;
  bit: Integer;
begin
  if aResetStipple then
    fStippleCounter := 0;
  wa := ClipToWindow(A);
  wb := ClipToWindow(B);
  dx := wb.X - wa.X;
  dy := wb.Y - wa.Y;
  xMajor := Abs(dx) >= Abs(dy);
  if xMajor then majorLen := Abs(dx) else majorLen := Abs(dy);
  if majorLen <= 0 then Exit;
  half := Max(fS.LineWidth, 1) / 2;

  if not fS.Stipple then
  begin
    EmitLinePiece(A, B, 0, 1, xMajor, half);
    Exit;
  end;

  // Each bit of the pattern covers factor pixels along the major axis; the count goes on along
  // a strip and starts again with each glBegin and each independent segment
  factor := Max(fS.StippleFactor, 1);
  pos := 0;
  while pos < majorLen do
  begin
    bit := Trunc((fStippleCounter + pos) / factor) mod 16;
    boundary := (Trunc((fStippleCounter + pos) / factor) + 1) * factor - fStippleCounter;
    segEnd := Min(boundary, majorLen);
    if (fS.StipplePattern shr bit) and 1 <> 0 then
      EmitLinePiece(A, B, pos / majorLen, segEnd / majorLen, xMajor, half);
    pos := segEnd;
  end;
  fStippleCounter := fStippleCounter + majorLen;
end;


procedure EmitPoint(const P: TLayerVertex);
var
  w: TWinPoint;
  c: array [0..3] of TLayerVertex;
  h: Single;
begin
  w := ClipToWindow(P);
  h := Max(fS.PointSize, 1) / 2;
  c[0] := P; WindowToClip(w.X - h, w.Y - h, P.Z, P.W, c[0]);
  c[1] := P; WindowToClip(w.X + h, w.Y - h, P.Z, P.W, c[1]);
  c[2] := P; WindowToClip(w.X + h, w.Y + h, P.Z, P.W, c[2]);
  c[3] := P; WindowToClip(w.X - h, w.Y + h, P.Z, P.W, c[3]);
  EmitTri(c[0], c[1], c[2]);
  EmitTri(c[0], c[2], c[3]);
end;


// glEnd: the vertices of the primitive become triangles in the batch
procedure EmitPrimitive;
var
  I, n: Integer;
begin
  n := fPrimCount;
  if n = 0 then Exit;
  BeginEmit;
  case fPrimMode of
    LGL_TRIANGLES:
      for I := 0 to n div 3 - 1 do
        EmitTri(fPrim[I * 3], fPrim[I * 3 + 1], fPrim[I * 3 + 2]);
    LGL_QUADS:
      for I := 0 to n div 4 - 1 do
      begin
        EmitTri(fPrim[I * 4], fPrim[I * 4 + 1], fPrim[I * 4 + 2]);
        EmitTri(fPrim[I * 4], fPrim[I * 4 + 2], fPrim[I * 4 + 3]);
      end;
    LGL_QUAD_STRIP:
      for I := 0 to (n - 2) div 2 - 1 do
      begin
        EmitTri(fPrim[I * 2], fPrim[I * 2 + 1], fPrim[I * 2 + 3]);
        EmitTri(fPrim[I * 2], fPrim[I * 2 + 3], fPrim[I * 2 + 2]);
      end;
    LGL_TRIANGLE_FAN, LGL_POLYGON:
      for I := 1 to n - 2 do
        EmitTri(fPrim[0], fPrim[I], fPrim[I + 1]);
    LGL_TRIANGLE_STRIP:
      for I := 0 to n - 3 do
        if I mod 2 = 0 then
          EmitTri(fPrim[I], fPrim[I + 1], fPrim[I + 2])
        else
          EmitTri(fPrim[I + 1], fPrim[I], fPrim[I + 2]);
    LGL_LINES:
      for I := 0 to n div 2 - 1 do
        EmitSegment(fPrim[I * 2], fPrim[I * 2 + 1], True);
    LGL_LINE_STRIP, LGL_LINE_LOOP:
      begin
        fStippleCounter := 0;
        for I := 0 to n - 2 do
          EmitSegment(fPrim[I], fPrim[I + 1], False);
        if (fPrimMode = LGL_LINE_LOOP) and (n >= 2) then
          EmitSegment(fPrim[n - 1], fPrim[0], False);
      end;
    LGL_POINTS:
      for I := 0 to n - 1 do
        EmitPoint(fPrim[I]);
  end;
end;


{ Immediate mode }

procedure L_Begin(mode: GLenum);
begin
  if fDry then Exit;
  fInBegin := True;
  fPrimMode := mode;
  fPrimCount := 0;
end;


procedure L_End();
begin
  if not fInBegin then Exit;
  fInBegin := False;
  EmitPrimitive;
end;


procedure AddVertex(aX, aY, aZ: Single);
var
  p: PLayerVertex;
begin
  if not fInBegin then Exit;
  if fPrimCount = Length(fPrim) then
    SetLength(fPrim, Length(fPrim) * 2 + 64);
  UpdateMVP;
  p := @fPrim[fPrimCount];
  p^.U := fU;
  p^.V := fV;
  PCardinal(@p^.R)^ := fColor;
  PCardinal(@p^.Slot)^ := 0;
  TransformToClip(aX, aY, aZ, p^);
  Inc(fPrimCount);
end;


procedure PutVertex(aTo: PLayerVertex; aX, aY, aZ, aW, aU, aV: Single); inline;
begin
  aTo^.X := aX; aTo^.Y := aY; aTo^.Z := aZ; aTo^.W := aW;
  aTo^.U := aU; aTo^.V := aV;
  PCardinal(@aTo^.R)^ := fColor;
  PCardinal(@aTo^.Slot)^ := fEmitWord;
end;


procedure GLLayerSprite(aU1, aV1, aU2, aV2, aX1, aY1, aX2, aY2: Single);
var
  v: PSpriteVertices;
  x1, y1, x2, y2, z, w: Single;
begin
  if fDry then Exit;
  UpdateMVP;
  if not fMVPPlain then
  begin
    L_Begin(LGL_QUADS);
    fU := aU1; fV := aV2; AddVertex(aX1, aY1, 0);
    fU := aU2;            AddVertex(aX2, aY1, 0);
    fV := aV1;            AddVertex(aX2, aY2, 0);
    fU := aU1;            AddVertex(aX1, aY2, 0);
    L_End;
    Exit;
  end;
  // As glTexCoord2f leaves it
  fU := aU1;
  fV := aV1;
  x1 := PlainCoord(0, aX1); x2 := PlainCoord(0, aX2);
  y1 := PlainCoord(1, aY1); y2 := PlainCoord(1, aY2);
  z := PlainCoord(2, 0);
  w := fMVP[15];
  BeginEmit;
  NeedRoom(6);
  v := @fVerts[fCount];
  PutVertex(@v[0], x1, y1, z, w, aU1, aV2);
  PutVertex(@v[1], x2, y1, z, w, aU2, aV2);
  PutVertex(@v[2], x2, y2, z, w, aU2, aV1);
  CopyVertex(v[0], v[3]);
  CopyVertex(v[2], v[4]);
  PutVertex(@v[5], x1, y2, z, w, aU1, aV1);
  Inc(fCount, 6);
end;


procedure L_Vertex2f(x: GLfloat; y: GLfloat); begin AddVertex(x, y, 0); end;
procedure L_Vertex2d(x: GLdouble; y: GLdouble); begin AddVertex(x, y, 0); end;
procedure L_Vertex3f(x: GLfloat; y: GLfloat; z: GLfloat); begin AddVertex(x, y, z); end;


procedure GLLayerQuads(aCorners: Pointer; aCount: Integer);
type
  TCorner = packed record
    X, Y, Z, U, V: Single;
  end;
var
  c: ^TCorner;
  v: PSpriteVertices;
  I, K: Integer;
begin
  if fDry or (aCount = 0) then Exit;
  UpdateMVP;
  BeginEmit;
  c := aCorners;
  for I := 0 to aCount - 1 do
  begin
    NeedRoom(6);
    v := @fVerts[fCount];
    for K := 0 to 2 do
    begin
      TransformToClip(c^.X, c^.Y, c^.Z, v[K]);
      v[K].U := c^.U;
      v[K].V := c^.V;
      PCardinal(@v[K].R)^ := fColor;
      PCardinal(@v[K].Slot)^ := fEmitWord;
      Inc(c);
    end;
    CopyVertex(v[0], v[3]);
    CopyVertex(v[2], v[4]);
    TransformToClip(c^.X, c^.Y, c^.Z, v[5]);
    v[5].U := c^.U;
    v[5].V := c^.V;
    PCardinal(@v[5].R)^ := fColor;
    PCardinal(@v[5].Slot)^ := fEmitWord;
    Inc(c);
    Inc(fCount, 6);
  end;
end;


function ToByte(aValue: Single): Byte;
begin
  Result := Round(EnsureRange(aValue, 0, 1) * 255);
end;


procedure SetColor(r, g, b, a: Single);
begin
  if (r = 1) and (g = 1) and (b = 1) and (a = 1) then
  begin
    fColor := $FFFFFFFF;
    fColorInBytes := True;
    Exit;
  end;
  fColorF[0] := EnsureRange(r, 0, 1);
  fColorF[1] := EnsureRange(g, 0, 1);
  fColorF[2] := EnsureRange(b, 0, 1);
  fColorF[3] := EnsureRange(a, 0, 1);
  fColorInBytes := False;
  fColor := ToByte(r) or Cardinal(ToByte(g)) shl 8 or Cardinal(ToByte(b)) shl 16 or Cardinal(ToByte(a)) shl 24;
end;


procedure SetColorBytes(aColor: Cardinal); inline;
begin
  fColor := aColor;
  fColorInBytes := True;
end;


procedure NeedColorF;
var
  I: Integer;
begin
  if not fColorInBytes then Exit;
  for I := 0 to 3 do
    fColorF[I] := (fColor shr (I * 8) and $FF) / 255;
  fColorInBytes := False;
end;


procedure L_Color3f(red: GLfloat; green: GLfloat; blue: GLfloat); begin SetColor(red, green, blue, 1); end;
procedure L_Color4f(red: GLfloat; green: GLfloat; blue: GLfloat; alpha: GLfloat); begin SetColor(red, green, blue, alpha); end;
procedure L_Color3ub(red: GLubyte; green: GLubyte; blue: GLubyte); begin SetColorBytes(red or Cardinal(green) shl 8 or Cardinal(blue) shl 16 or $FF000000); end;
procedure L_Color4ub(red: GLubyte; green: GLubyte; blue: GLubyte; alpha: GLubyte); begin SetColorBytes(red or Cardinal(green) shl 8 or Cardinal(blue) shl 16 or Cardinal(alpha) shl 24); end;

procedure L_Color4ubv(const v: PGLubyte);
var
  p: PByte;
begin
  p := PByte(v);
  SetColorBytes(p[0] or Cardinal(p[1]) shl 8 or Cardinal(p[2]) shl 16 or Cardinal(p[3]) shl 24);
end;

// OpenGL sets the missing coordinate of glTexCoord1 to 0
procedure L_TexCoord1f(s: GLfloat); begin fU := s; fV := 0; end;
procedure L_TexCoord2f(s: GLfloat; t: GLfloat); begin fU := s; fV := t; end;

procedure L_TexCoord2fv(const v: PGLfloat);
begin
  fU := PSingle(v)[0];
  fV := PSingle(v)[1];
end;


{ Matrices }

procedure L_MatrixMode(mode: GLenum); begin fMatrixMode := mode; end;

procedure L_LoadIdentity();
begin
  CurrentMatrix^ := IDENTITY;
  MatrixChanged;
end;

procedure L_PushMatrix();
begin
  if fMatrixMode = LGL_PROJECTION then
  begin
    if fProjectionTop < PROJECTION_DEPTH - 1 then
    begin
      fProjection[fProjectionTop + 1] := fProjection[fProjectionTop];
      Inc(fProjectionTop);
    end;
  end
  else
  if fModelViewTop < MODELVIEW_DEPTH - 1 then
  begin
    CopyMat(fModelView[fModelViewTop], fModelView[fModelViewTop + 1]);
    Inc(fModelViewTop);
    fModelViewChanged[fModelViewTop] := False;
  end;
end;

procedure L_PopMatrix();
begin
  if fMatrixMode = LGL_PROJECTION then
  begin
    if fProjectionTop > 0 then Dec(fProjectionTop);
    fMVPDirty := True;
  end
  else
  if fModelViewTop > 0 then
  begin
    if fModelViewChanged[fModelViewTop] then
      fMVPDirty := True;
    Dec(fModelViewTop);
  end;
end;

// These two are MultCurrent of their matrix, in the same order, without the terms that are 0
procedure L_Translatef(x: GLfloat; y: GLfloat; z: GLfloat);
var
  P: PMat4;
  R: Integer;
  s: Single;
begin
  P := CurrentMatrix;
  for R := 0 to 3 do
  begin
    s := P^[R] * x;
    s := s + P^[4 + R] * y;
    s := s + P^[8 + R] * z;
    s := s + P^[12 + R];
    P^[12 + R] := s;
  end;
  MatrixChanged;
end;

procedure L_Scalef(x: GLfloat; y: GLfloat; z: GLfloat);
var
  P: PMat4;
  R: Integer;
begin
  P := CurrentMatrix;
  for R := 0 to 3 do
  begin
    P^[R] := P^[R] * x;
    P^[4 + R] := P^[4 + R] * y;
    P^[8 + R] := P^[8 + R] * z;
  end;
  MatrixChanged;
end;

procedure L_Rotatef(angle: GLfloat; x: GLfloat; y: GLfloat; z: GLfloat);
var
  M: TMat4;
  len, c, s, nc: Double;
begin
  if angle = 0 then Exit;
  len := Sqrt(x * x + y * y + z * z);
  if len = 0 then Exit;
  x := x / len; y := y / len; z := z / len;
  c := Cos(DegToRad(angle));
  s := Sin(DegToRad(angle));
  nc := 1 - c;
  M := IDENTITY;
  M[0] := x * x * nc + c;      M[4] := x * y * nc - z * s;  M[8]  := x * z * nc + y * s;
  M[1] := y * x * nc + z * s;  M[5] := y * y * nc + c;      M[9]  := y * z * nc - x * s;
  M[2] := x * z * nc - y * s;  M[6] := y * z * nc + x * s;  M[10] := z * z * nc + c;
  MultCurrent(M);
end;

procedure L_Ortho(left: GLdouble; right: GLdouble; bottom: GLdouble; top: GLdouble; zNear: GLdouble; zFar: GLdouble);
var
  M: TMat4;
begin
  M := IDENTITY;
  M[0] := 2 / (right - left);
  M[5] := 2 / (top - bottom);
  M[10] := -2 / (zFar - zNear);
  M[12] := -(right + left) / (right - left);
  M[13] := -(top + bottom) / (top - bottom);
  M[14] := -(zFar + zNear) / (zFar - zNear);
  MultCurrent(M);
end;

procedure L_Perspective(fovy, aspect, zNear, zFar: GLdouble);
var
  M: TMat4;
  f: Double;
begin
  FillChar(M, SizeOf(M), 0);
  f := 1 / Tan(DegToRad(fovy) / 2);
  M[0] := f / aspect;
  M[5] := f;
  M[10] := (zFar + zNear) / (zNear - zFar);
  M[11] := -1;
  M[14] := 2 * zFar * zNear / (zNear - zFar);
  MultCurrent(M);
end;


{ Enables and the drawing state }

procedure SetEnabled(cap: GLenum; aOn: Boolean);
begin
  case cap of
    LGL_BLEND:        begin if fS.Blend = aOn then Exit; fS.Blend := aOn; end;
    LGL_DEPTH_TEST:   begin if fS.DepthTest = aOn then Exit; fS.DepthTest := aOn; end;
    LGL_STENCIL_TEST: begin if fS.StencilTest = aOn then Exit; fS.StencilTest := aOn; end;
    LGL_ALPHA_TEST:   begin if fS.AlphaTest = aOn then Exit; fS.AlphaTest := aOn; end;
    LGL_CULL_FACE:    begin if fS.Cull = aOn then Exit; fS.Cull := aOn; end;
    LGL_CLIP_PLANE0..LGL_CLIP_PLANE0 + 3:
                      fS.Clip[cap - LGL_CLIP_PLANE0] := aOn;
    // No part of a batch's state
    LGL_TEXTURE_2D:   begin fS.Texture2D := aOn; Exit; end;
    LGL_LINE_STIPPLE: begin fS.Stipple := aOn; Exit; end;
  else
    Exit; // GL_NORMALIZE, GL_COLOR_MATERIAL, GL_LIGHTING, GL_LINE_SMOOTH: nothing to do
  end;
  fKeyDirty := True;
end;

procedure L_Enable(cap: GLenum); begin SetEnabled(cap, True); end;
procedure L_Disable(cap: GLenum); begin SetEnabled(cap, False); end;

procedure L_BlendFunc(sfactor: GLenum; dfactor: GLenum);
begin
  if (fS.BlendSrc = sfactor) and (fS.BlendDst = dfactor) then Exit;
  fS.BlendSrc := sfactor;
  fS.BlendDst := dfactor;
  fKeyDirty := True;
end;

procedure L_DepthFunc(func: GLenum);
begin
  fS.DepthFunc := func;
  fKeyDirty := True;
end;

procedure L_StencilFunc(func: GLenum; ref: GLint; mask: GLuint);
begin
  fS.StencilFunc := func;
  fS.StencilRef := ref;
  fS.StencilMask := mask;
  fKeyDirty := True;
end;

procedure L_StencilOp(fail: GLenum; zfail: GLenum; zpass: GLenum);
begin
  fS.StencilFail := fail;
  fS.StencilZFail := zfail;
  fS.StencilZPass := zpass;
  fKeyDirty := True;
end;

procedure L_ColorMask(red: GLboolean; green: GLboolean; blue: GLboolean; alpha: GLboolean);
begin
  fS.ColorMask := Ord(red <> False) or Ord(green <> False) shl 1 or Ord(blue <> False) shl 2 or Ord(alpha <> False) shl 3;
  fKeyDirty := True;
end;

procedure L_CullFace(mode: GLenum);
begin
  fS.CullMode := mode;
  fKeyDirty := True;
end;

procedure L_AlphaFunc(func: GLenum; ref: GLclampf);
begin
  fS.AlphaFunc := func;
  fS.AlphaRef := EnsureRange(ref, 0, 1);
  fKeyDirty := True;
end;

procedure L_LineWidth(width: GLfloat); begin fS.LineWidth := width; end;
procedure L_PointSize(size: GLfloat); begin fS.PointSize := size; end;

procedure L_LineStipple(factor: GLint; pattern: GLushort);
begin
  fS.StippleFactor := factor;
  fS.StipplePattern := pattern;
end;


// The plane is stored as a limit in window coordinates, through the matrices current now, as
// OpenGL stores a plane through the model-view matrix current when it is given
procedure L_ClipPlane(plane: GLenum; const equation: PGLdouble);
var
  idx: Integer;
  e: PDouble;
  v0, v1: TLayerVertex;
  w0, w1: TWinPoint;
  p: Double;
begin
  idx := Integer(plane) - LGL_CLIP_PLANE0;
  if (idx < 0) or (idx > 3) then Exit;
  e := PDouble(equation);
  UpdateMVP;
  FillChar(v0, SizeOf(v0), 0);
  FillChar(v1, SizeOf(v1), 0);
  if (Abs(e[1]) < 1e-9) and (Abs(e[2]) < 1e-9) and (Abs(e[0]) > 1e-9) then
  begin
    p := -e[3] / e[0];
    TransformToClip(p, 0, 0, v0);
    TransformToClip(p + Sign(e[0]), 0, 0, v1);
    w0 := ClipToWindow(v0);
    w1 := ClipToWindow(v1);
    fClip[idx].Axis := 0;
    fClip[idx].Limit := w0.X;
    fClip[idx].KeepGreater := w1.X > w0.X;
  end
  else
  if (Abs(e[0]) < 1e-9) and (Abs(e[2]) < 1e-9) and (Abs(e[1]) > 1e-9) then
  begin
    p := -e[3] / e[1];
    TransformToClip(0, p, 0, v0);
    TransformToClip(0, p + Sign(e[1]), 0, v1);
    w0 := ClipToWindow(v0);
    w1 := ClipToWindow(v1);
    fClip[idx].Axis := 1;
    fClip[idx].Limit := w0.Y;
    fClip[idx].KeepGreater := w1.Y > w0.Y;
  end
  else
  begin
    fClip[idx].Axis := 255;
    if not fClipWarned then
      LayerLog('a clip plane that is not axis-aligned is ignored');
    fClipWarned := True;
  end;
  fKeyDirty := True;
end;


procedure L_PushAttrib(mask: GLbitfield);
begin
  if fAttribTop >= ATTRIB_DEPTH then Exit;
  fAttribStack[fAttribTop].Mask := mask;
  fAttribStack[fAttribTop].S := fS;
  Inc(fAttribTop);
end;


// Restores the groups the game saves: line, point, depth buffer and colour buffer
procedure L_PopAttrib();
var
  m: Cardinal;
  s: TShadow;
begin
  if fAttribTop = 0 then Exit;
  Dec(fAttribTop);
  m := fAttribStack[fAttribTop].Mask;
  s := fAttribStack[fAttribTop].S;
  if m and LGL_LINE_BIT <> 0 then
  begin
    fS.LineWidth := s.LineWidth;
    fS.Stipple := s.Stipple;
    fS.StippleFactor := s.StippleFactor;
    fS.StipplePattern := s.StipplePattern;
  end;
  if m and LGL_POINT_BIT <> 0 then
    fS.PointSize := s.PointSize;
  if m and LGL_DEPTH_BUFFER_BIT <> 0 then
  begin
    fS.DepthTest := s.DepthTest;
    fS.DepthFunc := s.DepthFunc;
  end;
  if m and LGL_COLOR_BUFFER_BIT <> 0 then
  begin
    fS.AlphaTest := s.AlphaTest;
    fS.AlphaFunc := s.AlphaFunc;
    fS.AlphaRef := s.AlphaRef;
    fS.Blend := s.Blend;
    fS.BlendSrc := s.BlendSrc;
    fS.BlendDst := s.BlendDst;
    fS.ColorMask := s.ColorMask;
  end;
  fKeyDirty := True;
end;


{ Textures }

function TextureEntry(aName: Cardinal): Integer;
begin
  if (aName = 0) or (Integer(aName) > Length(fTextures)) or (fTextures[aName - 1].Handle = 0) then
    Result := -1
  else
    Result := aName - 1;
end;


procedure L_GenTextures(n: GLsizei; textures: PGLuint);
var
  I: Integer;
  name: Cardinal;
begin
  for I := 0 to n - 1 do
  begin
    if Length(fFreeTextures) > 0 then
    begin
      name := fFreeTextures[High(fFreeTextures)];
      SetLength(fFreeTextures, Length(fFreeTextures) - 1);
    end
    else
    begin
      SetLength(fTextures, Length(fTextures) + 1);
      name := Length(fTextures);
    end;
    fTextures[name - 1].Handle := esCreateTexture;
    fTextures[name - 1].AlphaOnly := False;
    PCardinal(textures)[I] := name;
  end;
end;


procedure L_DeleteTextures(n: GLsizei; const textures: PGLuint);
var
  I, idx, U: Integer;
  name, h: Cardinal;
begin
  for I := 0 to n - 1 do
  begin
    name := PCardinal(textures)[I];
    idx := TextureEntry(name);
    if idx < 0 then Continue;
    h := fTextures[idx].Handle;
    if TextureInBatch(h) then
      Flush(beTextureChange);
    for U := 0 to SLOTS - 1 do
      if fUnitTex[U] = h then
        fUnitTex[U] := High(Cardinal); // unknown: rebind next time
    esDeleteTexture(h);
    fTextures[idx].Handle := 0;
    SetLength(fFreeTextures, Length(fFreeTextures) + 1);
    fFreeTextures[High(fFreeTextures)] := name;
    if fBoundTexture = name then
      fBoundTexture := 0;
  end;
end;


procedure L_BindTexture(target: GLenum; texture: GLuint);
begin
  if target = LGL_TEXTURE_2D then
    fBoundTexture := texture;
end;


// The texture bound now, on unit 0, for setting it up; nil when none is bound
function SetupBoundTexture: Integer;
begin
  Result := TextureEntry(fBoundTexture);
  if Result < 0 then Exit;
  if TextureInBatch(fTextures[Result].Handle) then
    Flush(beTextureChange);
  BindUnit(0, fTextures[Result].Handle);
end;


procedure L_TexParameteri(target: GLenum; pname: GLenum; param: GLint);
begin
  if target <> LGL_TEXTURE_2D then Exit;
  if SetupBoundTexture < 0 then Exit;
  if param = LGL_CLAMP then
    param := ES_CLAMP_TO_EDGE;
  esTexParameteri(ES_TEXTURE_2D, pname, param);
end;


// The game uploads every format from RGBA bytes. GL_ALPHA keeps the alpha byte only, which is
// uploaded as a one-channel texture and flagged, so the shader treats it as OpenGL treats GL_ALPHA
procedure L_TexImage2D(target: GLenum; level: GLint; internalformat: GLint; width: GLsizei; height: GLsizei;
  border: GLint; format: GLenum; _type: GLenum; const pixels: PGLvoid);
var
  idx, I: Integer;
  t2, backend: Int64;
  alpha: array of Byte;
  src: PByte;
begin
  if target <> LGL_TEXTURE_2D then Exit;
  backend := 0;
  idx := SetupBoundTexture;
  if idx < 0 then Exit;
  if internalformat = LGL_ALPHA then
  begin
    SetLength(alpha, width * height);
    src := PByte(pixels);
    if src <> nil then
      for I := 0 to width * height - 1 do
        alpha[I] := src[I * 4 + 3];
    fTextures[idx].AlphaOnly := True;
    t2 := BackendClock;
    esTexImage2D(ES_TEXTURE_2D, level, ES_R8, width, height, ES_RED, ES_UNSIGNED_BYTE, @alpha[0]);
    Inc(backend, BackendClock - t2);
    Inc(fFrame.BytesUploaded, width * height);
  end
  else
  begin
    fTextures[idx].AlphaOnly := False;
    t2 := BackendClock;
    if internalformat = LGL_RGB5_A1 then
      esTexImage2D(ES_TEXTURE_2D, level, ES_RGB5_A1, width, height, ES_RGBA, ES_UNSIGNED_BYTE, pixels)
    else
      esTexImage2D(ES_TEXTURE_2D, level, ES_RGBA8, width, height, ES_RGBA, ES_UNSIGNED_BYTE, pixels);
    Inc(backend, BackendClock - t2);
    Inc(fFrame.BytesUploaded, width * height * 4);
  end;
  Inc(fFrame.TextureUploads);
  Inc(fFrame.BackendUsec, backend);
end;


procedure L_TexEnvi(target: GLenum; pname: GLenum; param: GLint); begin end; // GL_MODULATE is what the shader does


{ Buffers and the vertex-array path }

function BufferHandle(aName: Cardinal): Cardinal;
begin
  if (aName = 0) or (Integer(aName) > Length(fBuffers)) then Result := 0 else Result := fBuffers[aName - 1];
end;


procedure L_GenBuffers(n: GLsizei; buffers: PGLuint);
var
  I: Integer;
begin
  for I := 0 to n - 1 do
  begin
    SetLength(fBuffers, Length(fBuffers) + 1);
    fBuffers[High(fBuffers)] := esCreateBuffer;
    PCardinal(buffers)[I] := Length(fBuffers);
  end;
end;


procedure L_DeleteBuffers(n: GLsizei; const buffers: PGLuint);
var
  I: Integer;
  name: Cardinal;
begin
  for I := 0 to n - 1 do
  begin
    name := PCardinal(buffers)[I];
    if BufferHandle(name) = 0 then Continue;
    esDeleteBuffer(fBuffers[name - 1]);
    fBuffers[name - 1] := 0;
    if fArrayBuffer = name then fArrayBuffer := 0;
    if fElementBuffer = name then fElementBuffer := 0;
  end;
end;


procedure L_BindBuffer(target: GLenum; buffer: GLuint);
begin
  if target = LGL_ARRAY_BUFFER then
    fArrayBuffer := buffer
  else
  if target = LGL_ELEMENT_ARRAY_BUFFER then
    fElementBuffer := buffer;
end;


// Uploaded at once; the index buffer's binding is state of a vertex array object, so the
// vertex-array path's own one is bound first
procedure L_BufferData(target: GLenum; size: GLsizeiptr; const data: PGLvoid; usage: GLenum);
var
  name: Cardinal;
  t: Int64;
begin
  if fDry then Exit;
  t := BackendClock;
  if target = LGL_ARRAY_BUFFER then name := fArrayBuffer else name := fElementBuffer;
  if BufferHandle(name) = 0 then Exit;
  BindVAO(fVAOVA);
  esBindBuffer(target, BufferHandle(name));
  esBufferData(target, size, data, usage);
  Inc(fFrame.BytesUploaded, size);
  Inc(fFrame.BackendUsec, BackendClock - t);
end;


procedure L_EnableClientState(_array: GLenum);
begin
  if _array = LGL_VERTEX_ARRAY then fVertexArrayOn := True
  else if _array = LGL_TEXTURE_COORD_ARRAY then fTexCoordArrayOn := True;
end;


procedure L_DisableClientState(_array: GLenum);
begin
  if _array = LGL_VERTEX_ARRAY then fVertexArrayOn := False
  else if _array = LGL_TEXTURE_COORD_ARRAY then fTexCoordArrayOn := False;
end;


procedure L_ClientActiveTexture(texture: GLenum); begin end; // the game uses unit 0 only


procedure SetPointer(var P: TArrayPointer; size: GLint; _type: GLenum; stride: GLsizei; const _pointer: PGLvoid);
begin
  P.Size := size;
  P.Kind := _type;
  P.Stride := stride;
  P.Offset := PtrInt(_pointer);
  P.Buffer := fArrayBuffer;
end;


procedure L_VertexPointer(size: GLint; _type: GLenum; stride: GLsizei; const _pointer: PGLvoid);
begin
  SetPointer(fVertexPointer, size, _type, stride, _pointer);
end;


procedure L_TexCoordPointer(size: GLint; _type: GLenum; stride: GLsizei; const _pointer: PGLvoid);
begin
  SetPointer(fTexCoordPointer, size, _type, stride, _pointer);
end;


procedure SetAttribute(aIndex: Cardinal; aOn: Boolean; const P: TArrayPointer);
begin
  if aOn and (BufferHandle(P.Buffer) <> 0) then
  begin
    esBindBuffer(ES_ARRAY_BUFFER, BufferHandle(P.Buffer));
    esEnableVertexAttribArray(aIndex);
    esVertexAttribPointer(aIndex, P.Size, P.Kind, False, P.Stride, P.Offset);
  end
  else
    esDisableVertexAttribArray(aIndex);
end;


// The terrain passes: drawn at once with the second program, the matrix as a uniform and the
// current colour as a constant, as the game passes no colour array
procedure L_DrawElements(mode: GLenum; count: GLsizei; _type: GLenum; const indices: PGLvoid);
var
  t: Int64;
  idx: Integer;
  alphaOnly: Integer;
begin
  if fDry then Exit;
  Flush(beVertexArray);
  t := BackendClock;
  if BufferHandle(fElementBuffer) = 0 then Exit;
  EnsureKey;
  ApplyKey(fKey);
  UseProgram(fProgVA);
  BindVAO(fVAOVA);
  SetAttribute(0, fVertexArrayOn, fVertexPointer);
  SetAttribute(1, fTexCoordArrayOn, fTexCoordPointer);
  esBindBuffer(ES_ELEMENT_ARRAY_BUFFER, BufferHandle(fElementBuffer));

  UpdateMVP;
  NeedColorF;
  esUniformMatrix4fv(fLocVAMatrix, @fMVP[0]);
  esUniform4f(fLocVAColor, fColorF[0], fColorF[1], fColorF[2], fColorF[3]);
  idx := -1;
  if fS.Texture2D then
    idx := TextureEntry(fBoundTexture);
  alphaOnly := 0;
  if idx >= 0 then
  begin
    BindUnit(0, fTextures[idx].Handle);
    alphaOnly := Ord(fTextures[idx].AlphaOnly);
  end
  else
    BindUnit(0, fWhite);
  esUniform1i(fLocVAAlphaOnly, alphaOnly);
  if (fVAAlphaFunc <> fKey.AlphaFunc) or (fVAAlphaRef <> fKey.AlphaRef) then
  begin
    esUniform1i(fLocVAAlphaFunc, fKey.AlphaFunc);
    esUniform1f(fLocVAAlphaRef, fKey.AlphaRef);
    fVAAlphaFunc := fKey.AlphaFunc;
    fVAAlphaRef := fKey.AlphaRef;
  end;
  esDrawElements(mode, count, _type, PtrInt(indices));

  Inc(fFrame.DrawCalls);
  Inc(fFrame.Vertices, count);
  Inc(fFrame.BackendUsec, BackendClock - t);
end;


{ Framebuffers, clearing, reading back }

function MapName(const aList: array of Cardinal; aName: Cardinal): Cardinal;
begin
  if (aName = 0) or (Integer(aName) > Length(aList)) then Result := 0 else Result := aList[aName - 1];
end;


procedure L_GenFramebuffers(n: GLsizei; framebuffers: PGLuint);
var
  I: Integer;
begin
  for I := 0 to n - 1 do
  begin
    SetLength(fFramebuffers, Length(fFramebuffers) + 1);
    fFramebuffers[High(fFramebuffers)] := esCreateFramebuffer;
    PCardinal(framebuffers)[I] := Length(fFramebuffers);
  end;
end;

procedure L_DeleteFramebuffers(n: GLsizei; const framebuffers: PGLuint);
var
  I: Integer;
  h: Cardinal;
begin
  for I := 0 to n - 1 do
  begin
    h := MapName(fFramebuffers, PCardinal(framebuffers)[I]);
    if h = 0 then Continue;
    esDeleteFramebuffer(h);
    fFramebuffers[PCardinal(framebuffers)[I] - 1] := 0;
  end;
end;

procedure L_BindFramebuffer(target: GLenum; framebuffer: GLuint);
begin
  Flush(beFramebuffer);
  esBindFramebuffer(target, MapName(fFramebuffers, framebuffer));
end;

procedure L_GenRenderbuffers(n: GLsizei; renderbuffers: PGLuint);
var
  I: Integer;
begin
  for I := 0 to n - 1 do
  begin
    SetLength(fRenderbuffers, Length(fRenderbuffers) + 1);
    fRenderbuffers[High(fRenderbuffers)] := esCreateRenderbuffer;
    PCardinal(renderbuffers)[I] := Length(fRenderbuffers);
  end;
end;

procedure L_DeleteRenderbuffers(n: GLsizei; const renderbuffers: PGLuint);
var
  I: Integer;
  h: Cardinal;
begin
  for I := 0 to n - 1 do
  begin
    h := MapName(fRenderbuffers, PCardinal(renderbuffers)[I]);
    if h = 0 then Continue;
    esDeleteRenderbuffer(h);
    fRenderbuffers[PCardinal(renderbuffers)[I] - 1] := 0;
  end;
end;

procedure L_BindRenderbuffer(target: GLenum; renderbuffer: GLuint);
begin
  esBindRenderbuffer(target, MapName(fRenderbuffers, renderbuffer));
end;

// OpenGL ES wants a sized format
procedure L_RenderbufferStorage(target: GLenum; internalformat: GLenum; width: GLsizei; height: GLsizei);
begin
  if internalformat = LGL_RGBA then
    internalformat := ES_RGBA8;
  esRenderbufferStorage(target, internalformat, width, height);
end;

procedure L_FramebufferRenderbuffer(target: GLenum; attachment: GLenum; renderbuffertarget: GLenum; renderbuffer: GLuint);
begin
  esFramebufferRenderbuffer(target, attachment, renderbuffertarget, MapName(fRenderbuffers, renderbuffer));
end;


// Clip planes do not clip a clear; the colour mask does
procedure L_Clear(mask: GLbitfield);
var
  k: TDrawKey;
  t: Int64;
begin
  if fDry then Exit;
  Flush(beClear);
  t := BackendClock;
  EnsureKey;
  k := fKey;
  k.Scissor := False;
  ApplyKey(k);
  esClear(mask);
  Inc(fFrame.BackendUsec, BackendClock - t);
end;

procedure L_ClearColor(red: GLclampf; green: GLclampf; blue: GLclampf; alpha: GLclampf); begin esClearColor(red, green, blue, alpha); end;
procedure L_ClearStencil(s: GLint); begin esClearStencil(s); end;

procedure L_Viewport(x: GLint; y: GLint; width: GLsizei; height: GLsizei);
begin
  if (x = fViewX) and (y = fViewY) and (width = fViewW) and (height = fViewH) then Exit;
  Flush(beViewport);
  esViewport(x, y, width, height);
  fViewX := x;
  fViewY := y;
  fViewW := Max(width, 1);
  fViewH := Max(height, 1);
  fKeyDirty := True;
end;

procedure L_ReadBuffer(mode: GLenum);
begin
  Flush(beReadPixels);
  esReadBuffer(mode);
end;

// OpenGL ES reads RGBA bytes; a caller asking for BGRA gets red and blue swapped afterwards
procedure L_ReadPixels(x: GLint; y: GLint; width: GLsizei; height: GLsizei; format: GLenum; _type: GLenum; pixels: PGLvoid);
var
  I: Integer;
  p: PByte;
  b: Byte;
begin
  Flush(beReadPixels);
  if (format <> LGL_RGBA) and (format <> LGL_BGRA) then
  begin
    LayerLog(SysUtils.Format('glReadPixels in format $%x is not supported', [format]));
    Exit;
  end;
  esReadPixels(x, y, width, height, ES_RGBA, ES_UNSIGNED_BYTE, pixels);
  if format = LGL_BGRA then
  begin
    p := PByte(pixels);
    for I := 0 to width * height - 1 do
    begin
      b := p[I * 4];
      p[I * 4] := p[I * 4 + 2];
      p[I * 4 + 2] := b;
    end;
  end;
end;


// The game calls it once a frame, just before the swap: the frame's batches end here
procedure L_Finish();
var
  t: Int64;
begin
  Flush(beFrameEnd);
  t := BackendClock;
  esFlush; // a software renderer draws the queued work here
  Inc(fFrame.BackendUsec, BackendClock - t);
  fLastFrame := fFrame;
  FillChar(fFrame, SizeOf(fFrame), 0);
end;


{ Queries, strings, limits, and what has nothing to do }

procedure L_GenQueries(n: GLsizei; ids: PGLuint);
var
  I: Integer;
begin
  for I := 0 to n - 1 do
  begin
    Inc(fNextQuery);
    PCardinal(ids)[I] := fNextQuery;
  end;
end;

procedure L_DeleteQueries(n: GLsizei; const ids: PGLuint); begin end;
procedure L_BeginQuery(target: GLenum; id: GLuint); begin end;
procedure L_EndQuery(target: GLenum); begin end;
procedure L_QueryCounter(id: GLuint; target: GLenum); begin end;

procedure L_GetQueryObjectui64v(id: GLuint; pname: GLenum; params: PGLuint64);
begin
  if params <> nil then
    params^ := 0;
end;

function L_GetString(name: GLenum): PAnsiChar;
begin
  case name of
    LGL_VENDOR:   Result := PAnsiChar(fVendor);
    LGL_RENDERER: Result := PAnsiChar(fRenderer);
    LGL_VERSION:  Result := PAnsiChar(fVersion);
  else
    Result := PAnsiChar(fEmpty);
  end;
end;

procedure L_GetIntegerv(pname: GLenum; params: PGLint);
var
  p: PInteger;
begin
  p := PInteger(params);
  case pname of
    LGL_VIEWPORT:
      begin
        p[0] := fViewX; p[1] := fViewY; p[2] := fViewW; p[3] := fViewH;
      end;
    LGL_MAX_VIEWPORT_DIMS:
      begin
        p[0] := esGetInteger(ES_MAX_VIEWPORT_DIMS, 0);
        p[1] := esGetInteger(ES_MAX_VIEWPORT_DIMS, 1);
      end;
    // The back end's own is always 1: wide lines are the layer's work
    LGL_LINE_WIDTH:
      p[0] := Round(fS.LineWidth);
  else
    p[0] := esGetInteger(pname);
  end;
end;

procedure L_Hint(target: GLenum; mode: GLenum); begin end;
procedure L_PolygonMode(face: GLenum; mode: GLenum); begin end;
procedure L_ShadeModel(mode: GLenum); begin end;
procedure L_RasterPos2f(x: GLfloat; y: GLfloat); begin end; // bitmap-font debug text is stubbed


{ Set-up }

const
  // Shared by both fragment stages: fixed-function alpha test
  ALPHA_TEST_GLSL =
    'uniform int uAlphaFunc;' + #10 +       // 0 = off, 1..8 = GL_NEVER..GL_ALWAYS
    'uniform float uAlphaRef;' + #10 +
    'bool alphaPasses(float a) {' + #10 +
    '  if (uAlphaFunc == 0) return true;' + #10 +
    '  if (uAlphaFunc == 1) return false;' + #10 +
    '  if (uAlphaFunc == 2) return a < uAlphaRef;' + #10 +
    '  if (uAlphaFunc == 3) return a == uAlphaRef;' + #10 +
    '  if (uAlphaFunc == 4) return a <= uAlphaRef;' + #10 +
    '  if (uAlphaFunc == 5) return a > uAlphaRef;' + #10 +
    '  if (uAlphaFunc == 6) return a != uAlphaRef;' + #10 +
    '  if (uAlphaFunc == 7) return a >= uAlphaRef;' + #10 +
    '  return true;' + #10 +
    '}' + #10;

  BATCH_VS =
    'layout(location = 0) in vec4 aPos;' + #10 +
    'layout(location = 1) in vec2 aUV;' + #10 +
    'layout(location = 2) in vec4 aColor;' + #10 +
    'layout(location = 3) in vec2 aSlotFlags;' + #10 +
    'out vec2 vUV;' + #10 +
    'out vec4 vColor;' + #10 +
    'flat out int vSlot;' + #10 +
    'flat out int vFlags;' + #10 +
    'void main() {' + #10 +
    '  gl_Position = aPos;' + #10 +
    '  vUV = aUV;' + #10 +
    '  vColor = aColor;' + #10 +
    '  vSlot = int(aSlotFlags.x);' + #10 +
    '  vFlags = int(aSlotFlags.y);' + #10 +
    '}' + #10;

  // Sampler arrays take only constant indices in GLSL ES 3.00: an if-chain picks the slot
  BATCH_FS =
    'in vec2 vUV;' + #10 +
    'in vec4 vColor;' + #10 +
    'flat in int vSlot;' + #10 +
    'flat in int vFlags;' + #10 +
    'uniform sampler2D uTex[8];' + #10 +
    'out vec4 fragColor;' + #10 +
    ALPHA_TEST_GLSL +
    'void main() {' + #10 +
    '  vec4 t;' + #10 +
    '  if (vSlot == 0) t = texture(uTex[0], vUV);' + #10 +
    '  else if (vSlot == 1) t = texture(uTex[1], vUV);' + #10 +
    '  else if (vSlot == 2) t = texture(uTex[2], vUV);' + #10 +
    '  else if (vSlot == 3) t = texture(uTex[3], vUV);' + #10 +
    '  else if (vSlot == 4) t = texture(uTex[4], vUV);' + #10 +
    '  else if (vSlot == 5) t = texture(uTex[5], vUV);' + #10 +
    '  else if (vSlot == 6) t = texture(uTex[6], vUV);' + #10 +
    '  else t = texture(uTex[7], vUV);' + #10 +
    // GL_MODULATE; a GL_ALPHA texture keeps the vertex colour and scales its alpha
    '  vec4 c = (vFlags == 1) ? vec4(vColor.rgb, vColor.a * t.r) : t * vColor;' + #10 +
    '  if (!alphaPasses(c.a)) discard;' + #10 +
    '  fragColor = c;' + #10 +
    '}' + #10;

  VA_VS =
    'layout(location = 0) in vec3 aPos;' + #10 +
    'layout(location = 1) in vec2 aUV;' + #10 +
    'uniform mat4 uMatrix;' + #10 +
    'out vec2 vUV;' + #10 +
    'void main() {' + #10 +
    '  gl_Position = uMatrix * vec4(aPos, 1.0);' + #10 +
    '  vUV = aUV;' + #10 +
    '}' + #10;

  VA_FS =
    'in vec2 vUV;' + #10 +
    'uniform sampler2D uTex0;' + #10 +
    'uniform vec4 uColor;' + #10 +
    'uniform int uAlphaOnly;' + #10 +
    'out vec4 fragColor;' + #10 +
    ALPHA_TEST_GLSL +
    'void main() {' + #10 +
    '  vec4 t = texture(uTex0, vUV);' + #10 +
    '  vec4 c = (uAlphaOnly == 1) ? vec4(uColor.rgb, uColor.a * t.r) : t * uColor;' + #10 +
    '  if (!alphaPasses(c.a)) discard;' + #10 +
    '  fragColor = c;' + #10 +
    '}' + #10;


function CompileShader(aType: Cardinal; const aBody: AnsiString; out aError: string): Cardinal;
var
  src: AnsiString;
begin
  src := esShaderHeader + aBody;
  Result := esCreateShader(aType);
  esShaderSource(Result, PAnsiChar(src), Length(src));
  esCompileShader(Result);
  if esGetShaderParameter(Result, ES_COMPILE_STATUS) = 0 then
  begin
    aError := esGetShaderInfoLog(Result);
    Result := 0;
  end;
end;


function BuildProgram(const aVS, aFS: AnsiString; const aName: string; out aError: string): Cardinal;
var
  vs, fs: Cardinal;
begin
  Result := 0;
  vs := CompileShader(ES_VERTEX_SHADER, aVS, aError);
  if vs = 0 then begin aError := aName + ' vertex shader: ' + aError; Exit; end;
  fs := CompileShader(ES_FRAGMENT_SHADER, aFS, aError);
  if fs = 0 then begin aError := aName + ' fragment shader: ' + aError; Exit; end;
  Result := esCreateProgram;
  esAttachShader(Result, vs);
  esAttachShader(Result, fs);
  esLinkProgram(Result);
  if esGetProgramParameter(Result, ES_LINK_STATUS) = 0 then
  begin
    aError := aName + ' program: ' + esGetProgramInfoLog(Result);
    Result := 0;
  end;
  esDeleteShader(vs);
  esDeleteShader(fs);
end;


function Uniform(aProgram: Cardinal; const aName: AnsiString): Integer;
begin
  Result := esGetUniformLocation(aProgram, PAnsiChar(aName), Length(aName));
end;


procedure AssignEntryPoints;
begin
  glAlphaFunc := L_AlphaFunc;
  glBegin := L_Begin;
  glBeginQuery := L_BeginQuery;
  glBindBuffer := L_BindBuffer;
  glBindFramebuffer := L_BindFramebuffer;
  glBindRenderbuffer := L_BindRenderbuffer;
  glBindTexture := L_BindTexture;
  glBlendFunc := L_BlendFunc;
  glBufferData := L_BufferData;
  glClear := L_Clear;
  glClearColor := L_ClearColor;
  glClearStencil := L_ClearStencil;
  glClientActiveTexture := L_ClientActiveTexture;
  glClipPlane := L_ClipPlane;
  glColor3f := L_Color3f;
  glColor3ub := L_Color3ub;
  glColor4f := L_Color4f;
  glColor4ub := L_Color4ub;
  glColor4ubv := L_Color4ubv;
  glColorMask := L_ColorMask;
  glCullFace := L_CullFace;
  glDeleteBuffers := L_DeleteBuffers;
  glDeleteFramebuffers := L_DeleteFramebuffers;
  glDeleteQueries := L_DeleteQueries;
  glDeleteRenderbuffers := L_DeleteRenderbuffers;
  glDeleteTextures := L_DeleteTextures;
  glDepthFunc := L_DepthFunc;
  glDisable := L_Disable;
  glDisableClientState := L_DisableClientState;
  glDrawElements := L_DrawElements;
  glEnable := L_Enable;
  glEnableClientState := L_EnableClientState;
  glEnd := L_End;
  glEndQuery := L_EndQuery;
  glFinish := L_Finish;
  glFramebufferRenderbuffer := L_FramebufferRenderbuffer;
  glGenBuffers := L_GenBuffers;
  glGenFramebuffers := L_GenFramebuffers;
  glGenQueries := L_GenQueries;
  glGenRenderbuffers := L_GenRenderbuffers;
  glGenTextures := L_GenTextures;
  glGetIntegerv := L_GetIntegerv;
  glGetQueryObjectui64v := L_GetQueryObjectui64v;
  glGetString := L_GetString;
  glHint := L_Hint;
  glLineStipple := L_LineStipple;
  glLineWidth := L_LineWidth;
  glLoadIdentity := L_LoadIdentity;
  glMatrixMode := L_MatrixMode;
  glOrtho := L_Ortho;
  glPointSize := L_PointSize;
  glPolygonMode := L_PolygonMode;
  glPopAttrib := L_PopAttrib;
  glPopMatrix := L_PopMatrix;
  glPushAttrib := L_PushAttrib;
  glPushMatrix := L_PushMatrix;
  glQueryCounter := L_QueryCounter;
  glRasterPos2f := L_RasterPos2f;
  glReadBuffer := L_ReadBuffer;
  glReadPixels := L_ReadPixels;
  glRenderbufferStorage := L_RenderbufferStorage;
  glRotatef := L_Rotatef;
  glScalef := L_Scalef;
  glShadeModel := L_ShadeModel;
  glStencilFunc := L_StencilFunc;
  glStencilOp := L_StencilOp;
  glTexCoord1f := L_TexCoord1f;
  glTexCoord2f := L_TexCoord2f;
  glTexCoord2fv := L_TexCoord2fv;
  glTexCoordPointer := L_TexCoordPointer;
  glTexEnvi := L_TexEnvi;
  glTexImage2D := L_TexImage2D;
  glTexParameteri := L_TexParameteri;
  glTranslatef := L_Translatef;
  glVertex2d := L_Vertex2d;
  glVertex2f := L_Vertex2f;
  glVertex3f := L_Vertex3f;
  glVertexPointer := L_VertexPointer;
  glViewport := L_Viewport;
  gluPerspective := L_Perspective;
  GL_VERSION_1_4 := True;
  GL_VERSION_1_5 := True;
end;


// OpenGL's initial state
procedure ResetState;
var
  I: Integer;
begin
  for I := 0 to MODELVIEW_DEPTH - 1 do fModelView[I] := IDENTITY;
  for I := 0 to PROJECTION_DEPTH - 1 do fProjection[I] := IDENTITY;
  fModelViewTop := 0;
  fProjectionTop := 0;
  fMatrixMode := LGL_MODELVIEW;
  for I := 0 to MODELVIEW_DEPTH - 1 do fModelViewChanged[I] := True;
  fMVPDirty := True;
  SetColor(1, 1, 1, 1);
  fU := 0;
  fV := 0;

  FillChar(fS, SizeOf(fS), 0);
  fS.BlendSrc := LGL_ONE;
  fS.BlendDst := LGL_ZERO;
  fS.DepthFunc := LGL_LESS;
  fS.StencilFunc := LGL_ALWAYS;
  fS.StencilMask := $FFFFFFFF;
  fS.StencilFail := LGL_KEEP;
  fS.StencilZFail := LGL_KEEP;
  fS.StencilZPass := LGL_KEEP;
  fS.CullMode := LGL_BACK;
  fS.ColorMask := $F;
  fS.AlphaFunc := LGL_ALWAYS;
  fS.LineWidth := 1;
  fS.PointSize := 1;
  fS.StippleFactor := 1;
  fS.StipplePattern := $FFFF;
  FillChar(fClip, SizeOf(fClip), 0);
  fAttribTop := 0;
  fKeyDirty := True;
  fBatchKeyIsKey := False;

  fViewX := esGetInteger(LGL_VIEWPORT, 0);
  fViewY := esGetInteger(LGL_VIEWPORT, 1);
  fViewW := Max(esGetInteger(LGL_VIEWPORT, 2), 1);
  fViewH := Max(esGetInteger(LGL_VIEWPORT, 3), 1);
end;


function GLLayerInit(out aError: string): Boolean;
const
  WHITE: Cardinal = $FFFFFFFF;
var
  missing: string;
  units: array [0..SLOTS - 1] of Integer;
  I: Integer;
begin
  Result := False;
  aError := '';
  if not esLoad(missing) then
  begin
    aError := 'the context lacks' + missing;
    Exit;
  end;

  fProgBatch := BuildProgram(BATCH_VS, BATCH_FS, 'batch', aError);
  if fProgBatch = 0 then Exit;
  fProgVA := BuildProgram(VA_VS, VA_FS, 'vertex-array', aError);
  if fProgVA = 0 then Exit;

  fLocBatchAlphaFunc := Uniform(fProgBatch, 'uAlphaFunc');
  fLocBatchAlphaRef := Uniform(fProgBatch, 'uAlphaRef');
  fLocVAMatrix := Uniform(fProgVA, 'uMatrix');
  fLocVAColor := Uniform(fProgVA, 'uColor');
  fLocVAAlphaOnly := Uniform(fProgVA, 'uAlphaOnly');
  fLocVAAlphaFunc := Uniform(fProgVA, 'uAlphaFunc');
  fLocVAAlphaRef := Uniform(fProgVA, 'uAlphaRef');

  esUseProgram(fProgBatch);
  for I := 0 to SLOTS - 1 do units[I] := I;
  esUniform1iv(Uniform(fProgBatch, 'uTex'), SLOTS, @units[0]);
  esUniform1i(fLocBatchAlphaFunc, 0);
  esUniform1f(fLocBatchAlphaRef, 0);
  esUseProgram(fProgVA);
  esUniform1i(Uniform(fProgVA, 'uTex0'), 0);
  esUniform1i(fLocVAAlphaFunc, 0);
  esUniform1f(fLocVAAlphaRef, 0);
  esUseProgram(0);
  fCurProgram := 0;
  fBatchAlphaFunc := 0; fBatchAlphaRef := 0;
  fVAAlphaFunc := 0; fVAAlphaRef := 0;

  // The batch's vertex layout (TLayerVertex)
  fVAOBatch := esCreateVertexArray;
  esBindVertexArray(fVAOBatch);
  fVBO := esCreateBuffer;
  esBindBuffer(ES_ARRAY_BUFFER, fVBO);
  esEnableVertexAttribArray(0);
  esVertexAttribPointer(0, 4, ES_FLOAT, False, SizeOf(TLayerVertex), 0);
  esEnableVertexAttribArray(1);
  esVertexAttribPointer(1, 2, ES_FLOAT, False, SizeOf(TLayerVertex), 16);
  esEnableVertexAttribArray(2);
  esVertexAttribPointer(2, 4, ES_UNSIGNED_BYTE, True, SizeOf(TLayerVertex), 24);
  esEnableVertexAttribArray(3);
  esVertexAttribPointer(3, 2, ES_UNSIGNED_BYTE, False, SizeOf(TLayerVertex), 28);
  fVAOVA := esCreateVertexArray;
  esBindVertexArray(0);
  fCurVAO := 0;

  esPixelStorei(ES_UNPACK_ALIGNMENT, 1);

  fWhite := esCreateTexture;
  esActiveTexture(ES_TEXTURE0);
  esBindTexture(ES_TEXTURE_2D, fWhite);
  esTexParameteri(ES_TEXTURE_2D, ES_TEXTURE_MIN_FILTER, ES_NEAREST);
  esTexParameteri(ES_TEXTURE_2D, ES_TEXTURE_MAG_FILTER, ES_NEAREST);
  esTexParameteri(ES_TEXTURE_2D, ES_TEXTURE_WRAP_S, ES_CLAMP_TO_EDGE);
  esTexParameteri(ES_TEXTURE_2D, ES_TEXTURE_WRAP_T, ES_CLAMP_TO_EDGE);
  esTexImage2D(ES_TEXTURE_2D, 0, ES_RGBA8, 1, 1, ES_RGBA, ES_UNSIGNED_BYTE, @WHITE);
  fActiveUnit := 0;
  for I := 0 to SLOTS - 1 do fUnitTex[I] := High(Cardinal);
  fUnitTex[0] := fWhite;

  SetLength(fVerts, BATCH_VERTICES);
  SetLength(fPrim, 256);
  fCount := 0;
  fSlotTex[0] := fWhite;
  fSlotCount := 1;
  fGPUValid := False;
  FillChar(fFrame, SizeOf(fFrame), 0);
  FillChar(fLastFrame, SizeOf(fLastFrame), 0);

  fVendor := 'KaM Remake';
  fRenderer := AnsiString('GL compatibility layer on ' + esDescription);
  fVersion := '1.5 (compatibility layer)';
  fEmpty := '';

  ResetState;
  AssignEntryPoints;
  Result := esGetError = ES_NO_ERROR;
  if not Result then
    aError := 'the back end reported an error while setting up';
end;


function GLLayerLastFrame: TGLLayerStats;
begin
  Result := fLastFrame;
end;


procedure GLLayerSetDry(aDry: Boolean);
begin
  fDry := aDry;
end;


procedure GLLayerSetTiming(aTiming: Boolean);
begin
  fTiming := aTiming;
end;


function GLLayerClockUsec: Int64;
begin
  Result := NowUsec;
end;


function GLLayerStatsText(const aStats: TGLLayerStats): string;
var
  b: TGLLayerBatchEnd;
begin
  Result := Format('draw calls %d, vertices %d, bytes uploaded %d, texture uploads %d, back end %d us; batches ended by',
                   [aStats.DrawCalls, aStats.Vertices, aStats.BytesUploaded, aStats.TextureUploads, aStats.BackendUsec]);
  for b := Low(TGLLayerBatchEnd) to High(TGLLayerBatchEnd) do
    if aStats.BatchEnds[b] > 0 then
      Result := Result + Format(' %s %d', [Copy(GetEnumName(TypeInfo(TGLLayerBatchEnd), Ord(b)), 3, 40), aStats.BatchEnds[b]]);
end;

end.
