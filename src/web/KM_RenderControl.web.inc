{ Web build of KM_RenderControl (Docs/WebPort/DESIGN.md 1.4 and 3; work package P3.6).
  The drawing surface belongs to the host: a canvas in the browser, a window under the SDL
  host. The host creates the rendering context and makes it current before kmr_init, and shows
  each frame when the game swaps (sys_present).

  Under the SDL host (KMR_HOST_SDL) the renderer is the real dglOpenGL, which is set up on that
  context as the desktop's Unix build does. Headless builds pass no render control at all, so
  none of this runs there. }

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
  {$IFDEF KMR_HOST_SDL}dglOpenGL,{$ENDIF}
  KM_HostAPI;
{$ENDIF}

procedure TKMRenderControl.CreateRenderContext;
begin
  {$IFDEF KMR_HOST_SDL}
  // As the desktop's Unix build after making the LCL context current
  InitOpenGL;
  ReadExtensions;
  ReadImplementationProperties;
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
