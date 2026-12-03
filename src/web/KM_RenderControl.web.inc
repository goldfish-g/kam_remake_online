{ Web build of KM_RenderControl (Docs/WebPort/DESIGN.md 1.4 and 3).
  The drawing surface belongs to the host: a canvas in the browser, a window under the SDL
  host. Rendering context set-up and buffer swaps go through the host interface (work
  package P3.6); until then these do nothing, which is all a headless build needs, since it
  passes no render control at all. }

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

procedure TKMRenderControl.CreateRenderContext;
begin
end;


procedure TKMRenderControl.DestroyRenderContext;
begin
end;


procedure TKMRenderControl.SwapBuffers;
begin
end;


procedure TKMRenderControl.SetSize(aWidth, aHeight: Integer);
begin
  fWidth := aWidth;
  fHeight := aHeight;
  if Assigned(OnResize) then
    OnResize(aWidth, aHeight);
end;

