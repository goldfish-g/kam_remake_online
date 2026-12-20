{ Web build of KM_RenderControl (Docs/WebPort/DESIGN.md 1.4 and 3; work package P3.6).
  The drawing surface belongs to the host: a canvas in the browser, a window under the SDL
  host. The host creates the rendering context and makes it current before kmr_init, and shows
  each frame when the game swaps (sys_present).

  With the GL compatibility layer (KMR_GL_LAYER: the sdl-layer and web flavours) the game's
  OpenGL 1.x calls go to the layer (src/web/gl), which is set up on that context here. In
  sdl-legacy the renderer is the real dglOpenGL, set up as the desktop's Unix build does.
  Headless builds pass no render control at all, so none of this runs there. }

interface

uses
  Classes;

type
  TKMResizeEvent = procedure(aWidth, aHeight: Integer) of object;

  TKMRenderControl = class
  private
    fWidth, fHeight: Integer;
  public
    OnRender: TNotifyEvent;
    OnResize: TKMResizeEvent;
    procedure CreateRenderContext;
    procedure DestroyRenderContext;
    procedure SwapBuffers;
    procedure SetSize(aWidth, aHeight: Integer);
    property Width: Integer read fWidth;
    property Height: Integer read fHeight;
  end;

implementation
{$IFNDEF KMR_HEADLESS}
uses
  SysUtils,
  {$IFDEF KMR_GL_LAYER}KM_GLLayer,{$ELSE}{$IFDEF KMR_HOST_SDL}dglOpenGL,{$ENDIF}{$ENDIF}
  KM_HostAPI;
{$ENDIF}

procedure TKMRenderControl.CreateRenderContext;
{$IFDEF KMR_GL_LAYER}
var
  err: string;
{$ENDIF}
begin
  {$IFDEF KMR_GL_LAYER}
  if not GLLayerInit(err) then
    raise Exception.Create('The GL compatibility layer could not start: ' + err);
  {$ELSE}
  {$IFDEF KMR_HOST_SDL}
  // As the desktop's Unix build after making the LCL context current
  InitOpenGL;
  ReadExtensions;
  ReadImplementationProperties;
  {$ENDIF}
  {$ENDIF}
end;


procedure TKMRenderControl.DestroyRenderContext;
begin
end;


procedure TKMRenderControl.SwapBuffers;
begin
  {$IFNDEF KMR_HEADLESS}
  sys_present;
  {$ENDIF}
end;


procedure TKMRenderControl.SetSize(aWidth, aHeight: Integer);
begin
  fWidth := aWidth;
  fHeight := aHeight;
  if Assigned(OnResize) then
    OnResize(aWidth, aHeight);
end;
