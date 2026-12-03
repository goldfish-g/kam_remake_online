unit OpenAL;
{ Stand-in for the OpenAL binding (Docs/WebPort/DESIGN.md 2 and 8.1).
  Used by: KM_Sound, KM_ResSound, KM_GameApp. Declares what they use with the signatures
  of src/ext/openal.pas, as ordinary routines rather than function variables: the game
  never tests them for nil, and the web build implements them over the page's Web Audio
  (work package P6.1).

  Until then InitOpenAL reports failure. The game then shows its "OpenAL could not be
  initialized" notice and runs without sound effects, as on a machine with no sound device.
  Headless builds never get that far: they set SKIP_SOUND. }
{$MODE Delphi}{$H+}

interface

type
  TALint = Integer;
  TALuint = Cardinal;
  TALenum = Integer;
  TALfloat = Single;
  TALsizei = Cardinal;
  TALvoid = Pointer;
  TALboolean = Boolean;
  PALuint = ^TALuint;
  PALfloat = ^TALfloat;
  PALint = ^TALint;

  TALCvoid = Pointer;
  TALCdevice = TALCvoid;
  TALCcontext = TALCvoid;
  PALCdevice = ^TALCdevice;
  PALCcontext = ^TALCcontext;
  TALCint = Integer;
  PALCint = ^TALCint;
  TALCsizei = Integer;
  TALCenum = Integer;
  TALCboolean = Boolean;
  PALCuByte = PAnsiChar;

const
  AL_FALSE = 0;
  AL_TRUE = 1;
  AL_NO_ERROR = AL_FALSE;
  AL_SOURCE_RELATIVE = $202;
  AL_PITCH = $1003;
  AL_POSITION = $1004;
  AL_LOOPING = $1007;
  AL_BUFFER = $1009;
  AL_GAIN = $100A;
  AL_ORIENTATION = $100F;
  AL_SOURCE_STATE = $1010;
  AL_PLAYING = $1012;
  AL_REFERENCE_DISTANCE = $1020;
  AL_ROLLOFF_FACTOR = $1021;
  AL_MAX_DISTANCE = $1023;
  AL_FORMAT_MONO8 = $1100;
  AL_FORMAT_MONO16 = $1101;
  AL_FORMAT_STEREO8 = $1102;
  AL_FORMAT_STEREO16 = $1103;
  AL_LINEAR_DISTANCE_CLAMPED = $D004;

  ALC_FALSE = 0;
  ALC_NO_ERROR = ALC_FALSE;
  ALC_MONO_SOURCES = $1010;
  ALC_STEREO_SOURCES = $1011;

function InitOpenAL(LibName: String = ''; AlutLibName: String = ''): Boolean;

procedure alBufferData(buffer: TALuint; format: TALenum; data: Pointer; size, freq: TALsizei);
procedure alDeleteBuffers(n: TALsizei; buffers: PALuint);
procedure alDeleteSources(n: TALsizei; sources: PALuint);
procedure alGenBuffers(n: TALsizei; buffers: PALuint);
procedure alGenSources(n: TALsizei; sources: PALuint);
procedure alListenerfv(param: TALenum; values: PALfloat);
procedure alListenerf(param: TALenum; value: TALfloat);
procedure alSourcePlay(source: TALuint);
procedure alSourceStop(source: TALuint);
procedure alSourcef(source: TALuint; param: TALenum; value: TALfloat);
procedure alSourcefv(source: TALuint; param: TALenum; values: PALfloat);
procedure alSourcei(source: TALuint; param: TALenum; value: TALint);
procedure alDistanceModel(value: TALenum);
procedure alGetSourcei(source: TALuint; param: TALenum; value: PALint);

function alcCreateContext(device: TALCdevice; attrlist: PALCint): TALCcontext;
function alcGetError(device: TALCdevice): TALCenum;
procedure alcGetIntegerv(device: TALCdevice; param: TALCenum; size: TALCsizei; data: PALCint);
function alcMakeContextCurrent(context: TALCcontext): TALCenum;
function alcOpenDevice(deviceName: PALCuByte): TALCdevice;

procedure alutExit;
procedure alutLoadWAVFile(fname: string; var format: TALenum; var data: TALvoid; var size: TALsizei; var freq: TALsizei; var loop: TALint);
procedure alutUnloadWAV(format: TALenum; data: TALvoid; size: TALsizei; freq: TALsizei);

implementation

function InitOpenAL(LibName: String = ''; AlutLibName: String = ''): Boolean;
begin
  Result := False;
end;

procedure alBufferData(buffer: TALuint; format: TALenum; data: Pointer; size, freq: TALsizei); begin end;
procedure alDeleteBuffers(n: TALsizei; buffers: PALuint); begin end;
procedure alDeleteSources(n: TALsizei; sources: PALuint); begin end;
procedure alGenBuffers(n: TALsizei; buffers: PALuint); begin end;
procedure alGenSources(n: TALsizei; sources: PALuint); begin end;
procedure alListenerfv(param: TALenum; values: PALfloat); begin end;
procedure alListenerf(param: TALenum; value: TALfloat); begin end;
procedure alSourcePlay(source: TALuint); begin end;
procedure alSourceStop(source: TALuint); begin end;
procedure alSourcef(source: TALuint; param: TALenum; value: TALfloat); begin end;
procedure alSourcefv(source: TALuint; param: TALenum; values: PALfloat); begin end;
procedure alSourcei(source: TALuint; param: TALenum; value: TALint); begin end;
procedure alDistanceModel(value: TALenum); begin end;

procedure alGetSourcei(source: TALuint; param: TALenum; value: PALint);
begin
  if value <> nil then
    value^ := 0;
end;

function alcCreateContext(device: TALCdevice; attrlist: PALCint): TALCcontext;
begin
  Result := nil;
end;

function alcGetError(device: TALCdevice): TALCenum;
begin
  Result := ALC_NO_ERROR;
end;

procedure alcGetIntegerv(device: TALCdevice; param: TALCenum; size: TALCsizei; data: PALCint);
begin
  if data <> nil then
    data^ := 0;
end;

function alcMakeContextCurrent(context: TALCcontext): TALCenum;
begin
  Result := ALC_FALSE;
end;

function alcOpenDevice(deviceName: PALCuByte): TALCdevice;
begin
  Result := nil;
end;

procedure alutExit; begin end;

procedure alutLoadWAVFile(fname: string; var format: TALenum; var data: TALvoid; var size: TALsizei; var freq: TALsizei; var loop: TALint);
begin
  format := AL_FORMAT_MONO8;
  data := nil;
  size := 0;
  freq := 0;
  loop := 0;
end;

procedure alutUnloadWAV(format: TALenum; data: TALvoid; size: TALsizei; freq: TALsizei); begin end;

end.
