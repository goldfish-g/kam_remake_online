program KaM_RemakeSDL;
{ The game on the native SDL2 host: the sdl-legacy flavour (Docs/WebPort/DESIGN.md 1.1; phase P3).

  The host (KM_HostSDL) plays the part of the browser page: it owns the window and the OpenGL
  context and calls the same exports the page will (KM_WebApp), so the web platform layer is
  built and tested natively before anything runs in a browser. Built with
  tools/build.sh sdl-legacy; run under a display, e.g. Xvfb with Mesa's software OpenGL. }
{$I KaM_Remake.inc}

uses
  {$IFDEF LINUX}cthreads,{$ENDIF} // native Linux builds need the thread manager for critical sections
  KM_WebInit, // must stay first after cthreads: sets up string conversion before other units initialise
  SysUtils,
  KM_HostSDL;

begin
  try
    SDLHostRun;
  except
    on E: Exception do
    begin
      WriteLn(StdErr, 'KaM_RemakeSDL: ', E.ClassName, ': ', E.Message);
      ExitCode := 2;
    end;
  end;
end.
