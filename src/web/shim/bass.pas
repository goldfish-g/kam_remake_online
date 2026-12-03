unit Bass;
{ Stand-in for the BASS audio library binding (Docs/WebPort/DESIGN.md 2 and 8.2).
  Used by: KM_Music. Declares the calls, constants and types it uses, with the same
  signatures as src/ext/bass.pas.

  Until the platform layer plays music (work package P6.3), BASS_Init reports failure. The
  game then logs "Failed to initialize the music playback device" and skips all music, as
  it does on a machine without a sound device. The other calls are harmless no-ops. }
{$MODE Delphi}{$H+}

interface

uses
  LCLType;

type
  DWORD = LongWord;
  BOOL = LongBool;
  FLOAT = Single;
  QWORD = Int64;
  HSTREAM = DWORD;

const
  BASS_OK = 0;
  BASS_CONFIG_DEV_DEFAULT = 36;
  BASS_STREAM_AUTOFREE = $40000;
  BASS_UNICODE = $80000000;
  BASS_ACTIVE_STOPPED = 0;
  BASS_ACTIVE_PLAYING = 1;
  BASS_ACTIVE_STALLED = 2;
  BASS_ACTIVE_PAUSED = 3;
  BASS_ATTRIB_VOL = 2;

function BASS_SetConfig(option, value: DWORD): BOOL;
function BASS_Init(device: LongInt; freq, flags: DWORD; win: HWND; clsid: PGUID): BOOL;
function BASS_ErrorGetCode: LongInt;
function BASS_Free: BOOL;
function BASS_Stop: BOOL;
function BASS_StreamCreateFile(mem: BOOL; f: Pointer; offset, length: QWORD; flags: DWORD): HSTREAM;
function BASS_StreamFree(handle: HSTREAM): BOOL;
function BASS_ChannelIsActive(handle: DWORD): DWORD;
function BASS_ChannelPlay(handle: DWORD; restart: BOOL): BOOL;
function BASS_ChannelStop(handle: DWORD): BOOL;
function BASS_ChannelPause(handle: DWORD): BOOL;
function BASS_ChannelSetAttribute(handle, attrib: DWORD; value: FLOAT): BOOL;
function BASS_ChannelGetAttribute(handle, attrib: DWORD; var value: FLOAT): BOOL;
function BASS_ChannelSlideAttribute(handle, attrib: DWORD; value: FLOAT; time: DWORD): BOOL;

implementation

const
  BASS_ERROR_INIT = 8; // "BASS_Init has not been successfully called"


function BASS_SetConfig(option, value: DWORD): BOOL;
begin
  Result := True;
end;

function BASS_Init(device: LongInt; freq, flags: DWORD; win: HWND; clsid: PGUID): BOOL;
begin
  Result := False;
end;

function BASS_ErrorGetCode: LongInt;
begin
  Result := BASS_ERROR_INIT;
end;

function BASS_Free: BOOL;
begin
  Result := True;
end;

function BASS_Stop: BOOL;
begin
  Result := True;
end;

function BASS_StreamCreateFile(mem: BOOL; f: Pointer; offset, length: QWORD; flags: DWORD): HSTREAM;
begin
  Result := 0;
end;

function BASS_StreamFree(handle: HSTREAM): BOOL;
begin
  Result := False;
end;

function BASS_ChannelIsActive(handle: DWORD): DWORD;
begin
  Result := BASS_ACTIVE_STOPPED;
end;

function BASS_ChannelPlay(handle: DWORD; restart: BOOL): BOOL;
begin
  Result := False;
end;

function BASS_ChannelStop(handle: DWORD): BOOL;
begin
  Result := False;
end;

function BASS_ChannelPause(handle: DWORD): BOOL;
begin
  Result := False;
end;

function BASS_ChannelSetAttribute(handle, attrib: DWORD; value: FLOAT): BOOL;
begin
  Result := False;
end;

function BASS_ChannelGetAttribute(handle, attrib: DWORD; var value: FLOAT): BOOL;
begin
  value := 0;
  Result := False;
end;

function BASS_ChannelSlideAttribute(handle, attrib: DWORD; value: FLOAT; time: DWORD): BOOL;
begin
  Result := False;
end;

end.
