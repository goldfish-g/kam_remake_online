{ Web build of KromOGLUtils (Docs/WebPort/DESIGN.md 1.4).
  Rendering context and vertical sync belong to the host, so the Windows set-up routines
  are gone. The drawing helpers are the original GL calls. glPrint drew debug text with a
  Windows bitmap font; the GL compatibility layer stubs bitmap fonts (DESIGN.md 5.6), so it
  does nothing here. }

interface

uses
  dglOpenGL;

type
  TColor4 = Cardinal;
  TTexture = record Tex: Cardinal; U, V: Single; end;

  procedure glPrint(const text: AnsiString);
  procedure glkScale(x: Single);
  procedure glkQuad(Ax, Ay, Bx, By, Cx, Cy, Dx, Dy: Single);
  procedure glkRect(Ax, Ay, Bx, By: Single);
  procedure SetupVSync(aVSync: Boolean);

implementation

procedure glPrint(const text: AnsiString);
begin
end;


procedure glkScale(x: Single);
begin
  glScalef(x, x, x);
end;


procedure glkQuad(Ax, Ay, Bx, By, Cx, Cy, Dx, Dy: Single);
begin
  glvertex2f(Ax, Ay);
  glvertex2f(Bx, By);
  glvertex2f(Cx, Cy);
  glvertex2f(Dx, Dy);
end;


procedure glkRect(Ax, Ay, Bx, By: Single);
begin
  glvertex2f(Ax, Ay);
  glvertex2f(Bx, Ay);
  glvertex2f(Bx, By);
  glvertex2f(Ax, By);
end;


procedure SetupVSync(aVSync: Boolean);
begin
end;

