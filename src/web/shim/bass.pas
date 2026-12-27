unit Bass;
{ Stand-in for the BASS audio library binding (Docs/WebPort/DESIGN.md 2 and 8.2; work package
  P6.3). Used by: KM_Music. Declares the calls, constants and types it uses, with the same
  signatures as src/ext/bass.pas.

  KM_Music keeps its logic (track list, shuffle, fades under briefings, the next track at the end
  of one). This unit keeps what BASS would keep for each stream: its file, whether it plays, is
  paused or has ended, and its volume, a slide's included, answered without asking the host. The
  page plays, told by the "audio" imports below (web/shell/music.ts): the game's music is MP2,
  which no browser decodes, so the page decodes it itself. The end of a track comes back through
  kmr_music_ended (MusicEnded).

  The browser host imports the calls. Headless builds and the SDL host play no music: for them
  BASS_Init fails and KM_Music logs "Failed to initialize the music playback device", as on a
  machine without a sound device, and their modules import nothing from "audio". }
{$MODE Delphi}{$H+}{$POINTERMATH ON}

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

// The file that will be played after this one, for the host to have it ready. Not one of BASS's
procedure BASS_NextFile(const aPath: UTF8String);

// The host's word that a stream's track has played to its end (kmr_music_ended)
procedure MusicEnded(aHandle: DWORD);

implementation
uses
  SysUtils;

{$IF DEFINED(KMR_HEADLESS) OR DEFINED(KMR_HOST_SDL)}
  {$DEFINE KMR_SILENT}
{$IFEND}

const
  BASS_ERROR_FILEOPEN = 2;
  BASS_ERROR_HANDLE = 5;
  BASS_ERROR_INIT = 8; // "BASS_Init has not been successfully called"

// --- the page's music player (web/shell/music.ts) ---
{$IFDEF KMR_SILENT}
procedure music_play(aStream: Integer; aPath: PAnsiChar; aLen: Integer; aGain: Single); begin end;
procedure music_next(aPath: PAnsiChar; aLen: Integer); begin end;
procedure music_stop(aStream: Integer); begin end;
procedure music_pause(aStream: Integer); begin end;
procedure music_resume(aStream: Integer); begin end;
procedure music_gain(aStream: Integer; aGain: Single); begin end;
procedure music_fade(aStream: Integer; aTargetGain: Single; aMilliseconds: Integer); begin end;
{$ELSE}
// Plays a file of the virtual file system from its start, at a gain; the end comes back through
// kmr_music_ended
procedure music_play(aStream: Integer; aPath: PAnsiChar; aLen: Integer; aGain: Single); external 'audio' name 'music_play';
procedure music_next(aPath: PAnsiChar; aLen: Integer); external 'audio' name 'music_next';
procedure music_stop(aStream: Integer); external 'audio' name 'music_stop';
procedure music_pause(aStream: Integer); external 'audio' name 'music_pause';
procedure music_resume(aStream: Integer); external 'audio' name 'music_resume';
procedure music_gain(aStream: Integer; aGain: Single); external 'audio' name 'music_gain';
procedure music_fade(aStream: Integer; aTargetGain: Single; aMilliseconds: Integer); external 'audio' name 'music_fade';
{$ENDIF}

type
  TStreamState = (ssFree, ssReady, ssPlaying, ssPaused, ssEnded);

  TStandInStream = record
    State: TStreamState;
    Path: UTF8String;
    Volume: Single;
    // A slide of the volume: from SlideFrom at SlideStart (GetTickCount64) to Volume over SlideMs
    SlideFrom: Single;
    SlideStart: QWord;
    SlideMs: Cardinal;
  end;

var
  gInitialized: Boolean = False;
  gError: LongInt = BASS_ERROR_INIT;
  gStreams: array of TStandInStream; // handles are index + 1


function Stream(handle: DWORD): Integer;
begin
  if (handle = 0) or (handle > DWORD(Length(gStreams))) or (gStreams[handle - 1].State = ssFree) then
  begin
    gError := BASS_ERROR_HANDLE;
    Result := -1;
  end
  else
  begin
    gError := BASS_OK;
    Result := handle - 1;
  end;
end;


function BASS_SetConfig(option, value: DWORD): BOOL;
begin
  Result := True;
end;


function BASS_Init(device: LongInt; freq, flags: DWORD; win: HWND; clsid: PGUID): BOOL;
begin
  {$IFDEF KMR_SILENT}
  gInitialized := False;
  gError := BASS_ERROR_INIT;
  {$ELSE}
  gInitialized := True;
  gError := BASS_OK;
  {$ENDIF}
  Result := gInitialized;
end;


function BASS_ErrorGetCode: LongInt;
begin
  Result := gError;
end;


function BASS_Free: BOOL;
begin
  BASS_Stop;
  Result := True;
end;


function BASS_Stop: BOOL;
var
  I: Integer;
begin
  for I := 0 to High(gStreams) do
    if gStreams[I].State in [ssPlaying, ssPaused] then
    begin
      music_stop(I + 1);
      gStreams[I].State := ssReady;
    end;
  Result := True;
end;


// A file of the game's (the name as KM_Music passes it: UTF-16 with BASS_UNICODE, else UTF-8)
function BASS_StreamCreateFile(mem: BOOL; f: Pointer; offset, length: QWORD; flags: DWORD): HSTREAM;
var
  path: UTF8String;
  I: Integer;
begin
  Result := 0;
  if not gInitialized then
  begin
    gError := BASS_ERROR_INIT;
    Exit;
  end;
  if mem or (f = nil) then
  begin
    gError := BASS_ERROR_FILEOPEN;
    Exit;
  end;
  if flags and BASS_UNICODE <> 0 then
    path := UTF8Encode(UnicodeString(PWideChar(f)))
  else
    path := UTF8String(PAnsiChar(f));
  if not FileExists(path) then
  begin
    gError := BASS_ERROR_FILEOPEN;
    Exit;
  end;
  // A free slot, or a new one
  I := 0;
  while (I < System.Length(gStreams)) and (gStreams[I].State <> ssFree) do
    Inc(I);
  if I = System.Length(gStreams) then
    SetLength(gStreams, I + 1);
  gStreams[I].State := ssReady;
  gStreams[I].Path := path;
  gStreams[I].Volume := 1;
  gStreams[I].SlideMs := 0;
  gError := BASS_OK;
  Result := I + 1;
end;


function BASS_StreamFree(handle: HSTREAM): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := I >= 0;
  if not Result then Exit;
  if gStreams[I].State in [ssPlaying, ssPaused] then
    music_stop(handle);
  gStreams[I].State := ssFree;
end;


function BASS_ChannelIsActive(handle: DWORD): DWORD;
var
  I: Integer;
begin
  Result := BASS_ACTIVE_STOPPED;
  I := Stream(handle);
  if I < 0 then Exit;
  case gStreams[I].State of
    ssPlaying: Result := BASS_ACTIVE_PLAYING;
    ssPaused:  Result := BASS_ACTIVE_PAUSED;
  end;
end;


// The volume now, a slide under way included
function CurrentVolume(const s: TStandInStream): Single;
var
  elapsed: QWord;
begin
  Result := s.Volume;
  if s.SlideMs = 0 then Exit;
  elapsed := GetTickCount64 - s.SlideStart;
  if elapsed < s.SlideMs then
    Result := s.SlideFrom + (s.Volume - s.SlideFrom) * elapsed / s.SlideMs;
end;


function BASS_ChannelPlay(handle: DWORD; restart: BOOL): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := I >= 0;
  if not Result then Exit;
  with gStreams[I] do
    if (State = ssPaused) and not restart then
      music_resume(handle)
    else
    if (State <> ssPlaying) or restart then
      music_play(handle, PAnsiChar(Path), System.Length(Path), CurrentVolume(gStreams[I]));
  gStreams[I].State := ssPlaying;
end;


function BASS_ChannelStop(handle: DWORD): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := I >= 0;
  if not Result then Exit;
  if gStreams[I].State in [ssPlaying, ssPaused] then
    music_stop(handle);
  gStreams[I].State := ssReady;
end;


function BASS_ChannelPause(handle: DWORD): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := (I >= 0) and (gStreams[I].State = ssPlaying);
  if not Result then Exit;
  music_pause(handle);
  gStreams[I].State := ssPaused;
end;


function BASS_ChannelSetAttribute(handle, attrib: DWORD; value: FLOAT): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := (I >= 0) and (attrib = BASS_ATTRIB_VOL);
  if not Result then Exit;
  gStreams[I].Volume := value;
  gStreams[I].SlideMs := 0;
  if gStreams[I].State in [ssPlaying, ssPaused] then
    music_gain(handle, value);
end;


function BASS_ChannelGetAttribute(handle, attrib: DWORD; var value: FLOAT): BOOL;
var
  I: Integer;
begin
  value := 0;
  I := Stream(handle);
  Result := (I >= 0) and (attrib = BASS_ATTRIB_VOL);
  if Result then
    value := CurrentVolume(gStreams[I]);
end;


function BASS_ChannelSlideAttribute(handle, attrib: DWORD; value: FLOAT; time: DWORD): BOOL;
var
  I: Integer;
begin
  I := Stream(handle);
  Result := (I >= 0) and (attrib = BASS_ATTRIB_VOL);
  if not Result then Exit;
  with gStreams[I] do
  begin
    SlideFrom := CurrentVolume(gStreams[I]);
    SlideStart := GetTickCount64;
    SlideMs := time;
    Volume := value;
  end;
  if gStreams[I].State in [ssPlaying, ssPaused] then
    music_fade(handle, value, time);
end;


procedure BASS_NextFile(const aPath: UTF8String);
begin
  music_next(PAnsiChar(aPath), System.Length(aPath));
end;


procedure MusicEnded(aHandle: DWORD);
begin
  if (aHandle > 0) and (aHandle <= DWORD(Length(gStreams))) and (gStreams[aHandle - 1].State = ssPlaying) then
    gStreams[aHandle - 1].State := ssEnded;
end;

end.
