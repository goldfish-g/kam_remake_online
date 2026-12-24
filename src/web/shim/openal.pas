unit OpenAL;
{ Stand-in for the OpenAL binding (Docs/WebPort/DESIGN.md 2 and 8.1; work package P6.1).
  Used by: KM_Sound, KM_ResSound, KM_GameApp. Declares what they use with the signatures
  of src/ext/openal.pas, as ordinary routines rather than function variables: the game
  never tests them for nil.

  KM_Sound keeps its own logic (32 slots of one buffer and one source each, the distance model,
  the priorities). This unit keeps the state OpenAL would keep: what each buffer holds and each
  source is set to, and whether a source still plays, answered from its start time, its sound's
  length and its looping, without asking the host. The page plays through Web Audio, told by the
  "audio" imports below:
  - a buffer's samples cross once: KM_Sound uploads a sound's samples on every play, so they are
    known again by a hash of their bytes and the page keeps the sound it was sent;
  - an OGG sound of a scripted map crosses as its file, which the browser decodes (work package
    P6.2): a buffer takes one as AL_FORMAT_VORBIS_EXT, and its length is read from the file here;
  - play carries everything the page needs to start a source; gain, position and listener
    changes follow as they happen.

  The browser host imports the calls. Headless builds set SKIP_SOUND and the SDL host plays no
  sound (KM_WebApp.kmr_init); for both, InitOpenAL reports no device and the calls do nothing,
  so their modules import nothing from "audio". }
{$MODE Delphi}{$H+}{$POINTERMATH ON}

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
  AL_STOPPED = $1014;
  AL_REFERENCE_DISTANCE = $1020;
  AL_ROLLOFF_FACTOR = $1021;
  AL_MAX_DISTANCE = $1023;
  AL_FORMAT_MONO8 = $1100;
  AL_FORMAT_MONO16 = $1101;
  AL_FORMAT_STEREO8 = $1102;
  AL_FORMAT_STEREO16 = $1103;
  // A whole Ogg Vorbis file as a buffer's data (OpenAL's AL_EXT_vorbis extension)
  AL_FORMAT_VORBIS_EXT = $10003;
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
// Not in ALUT: an OGG file, for alBufferData as it is, with its sample rate and its length in
// samples. alutUnloadWAV frees it
procedure alutLoadOGGFile(fname: string; var format: TALenum; var data: TALvoid; var size: TALsizei; var freq: TALsizei; var samples: TALsizei);

implementation
uses
  Classes, SysUtils;

{$IF DEFINED(KMR_HEADLESS) OR DEFINED(KMR_HOST_SDL)}
  {$DEFINE KMR_SILENT}
{$IFEND}

// --- the page's audio engine (web/shell/audio.ts) ---
{$IFDEF KMR_SILENT}
procedure audio_buffer_pcm(aBuffer, aFormat, aFrequency: Integer; aData: Pointer; aSize: Integer); begin end;
procedure audio_buffer_encoded(aBuffer: Integer; aData: Pointer; aSize: Integer); begin end;
procedure audio_source_play(aSource, aBuffer: Integer; aGain, aX, aY, aZ, aRefDist, aMaxDist, aRolloff: Single;
  aLooping, aRelative: LongBool); begin end;
procedure audio_source_stop(aSource: Integer); begin end;
procedure audio_source_gain(aSource: Integer; aGain: Single); begin end;
procedure audio_source_position(aSource: Integer; aX, aY, aZ: Single); begin end;
procedure audio_listener(aX, aY, aZ: Single); begin end;
{$ELSE}
// A sound's samples, as AL_FORMAT_*: aBuffer is the page's number for them, kept for good
procedure audio_buffer_pcm(aBuffer, aFormat, aFrequency: Integer; aData: Pointer; aSize: Integer); external 'audio' name 'audio_buffer_pcm';
// The same for an OGG file, which the browser decodes
procedure audio_buffer_encoded(aBuffer: Integer; aData: Pointer; aSize: Integer); external 'audio' name 'audio_buffer_encoded';
// Starts a source (stopping what it played): its sound, gain, position, linear clamped distance
// model, and whether it follows the listener (no distance, no direction)
procedure audio_source_play(aSource, aBuffer: Integer; aGain, aX, aY, aZ, aRefDist, aMaxDist, aRolloff: Single;
  aLooping, aRelative: LongBool); external 'audio' name 'audio_source_play';
procedure audio_source_stop(aSource: Integer); external 'audio' name 'audio_source_stop';
procedure audio_source_gain(aSource: Integer; aGain: Single); external 'audio' name 'audio_source_gain';
procedure audio_source_position(aSource: Integer; aX, aY, aZ: Single); external 'audio' name 'audio_source_position';
procedure audio_listener(aX, aY, aZ: Single); external 'audio' name 'audio_listener';
{$ENDIF}

type
  TStandInBuffer = record
    Sound: Integer; // the page's number for the samples; 0 for none
    LengthMs: Cardinal;
  end;

  TStandInSource = record
    Buffer: TALuint;
    Gain, RefDist, MaxDist, Rolloff: Single;
    Pos: array [0..2] of Single;
    Relative, Looping: Boolean;
    Playing: Boolean;
    Since: QWord; // GetTickCount64 at play
    LengthMs: Cardinal;
  end;

  // Samples the page holds, known by a hash of their bytes and their shape
  TKnownSound = record
    Hash: Cardinal;
    Size, Freq: Cardinal;
    Format: TALenum;
    Sound: Integer;
  end;

var
  gBuffers: array of TStandInBuffer; // names are index + 1
  gSources: array of TStandInSource;
  gKnown: array of TKnownSound;
  gListener: array [0..2] of Single = (0, 0, 0);


function InitOpenAL(LibName: String = ''; AlutLibName: String = ''): Boolean;
begin
  {$IFDEF KMR_SILENT}
  Result := False;
  {$ELSE}
  Result := True;
  {$ENDIF}
end;


// FNV-1a over the samples
function HashOf(data: PByte; size: Cardinal): Cardinal;
var
  I: Cardinal;
begin
  Result := 2166136261;
  for I := 0 to size - 1 do
    Result := (Result xor data[I]) * 16777619;
end;


function BytesPerFrame(format: TALenum): Cardinal;
begin
  case format of
    AL_FORMAT_MONO16, AL_FORMAT_STEREO8: Result := 2;
    AL_FORMAT_STEREO16: Result := 4;
  else
    Result := 1;
  end;
end;


function U16(data: PByte): Word; inline;
begin
  Result := data[0] or (data[1] shl 8);
end;


function U32(data: PByte): Cardinal; inline;
begin
  Result := data[0] or (data[1] shl 8) or (data[2] shl 16) or (Cardinal(data[3]) shl 24);
end;


// What an Ogg Vorbis file says of itself, with nothing decoded: the sample rate, from the header
// in its first page, and the length in samples, the position at which its last page ends
function OggVorbisInfo(data: PByte; size: Cardinal; out rate, samples: Cardinal): Boolean;
const
  PAGE_HEADER = 27; // then one byte for each segment of the page
  VORBIS_HEADER = 30;
var
  at, stream: Cardinal;

  function IsPage(aAt: Cardinal): Boolean;
  begin
    Result := (data[aAt] = Ord('O')) and (data[aAt + 1] = Ord('g')) and (data[aAt + 2] = Ord('g')) and (data[aAt + 3] = Ord('S'))
              and (data[aAt + 4] = 0);
  end;

begin
  Result := False;
  rate := 0;
  samples := 0;
  if (size < PAGE_HEADER + 1 + VORBIS_HEADER) or not IsPage(0) then Exit;
  stream := U32(@data[14]);

  // #1'vorbis', version (4 bytes), channels (1), sample rate (4)
  at := PAGE_HEADER + data[26];
  if (at + VORBIS_HEADER > size) or (data[at] <> 1) or (data[at + 1] <> Ord('v')) or (data[at + 2] <> Ord('o'))
    or (data[at + 3] <> Ord('r')) or (data[at + 4] <> Ord('b')) or (data[at + 5] <> Ord('i')) or (data[at + 6] <> Ord('s')) then
    Exit;
  rate := U32(@data[at + 12]);
  if rate = 0 then Exit;

  // The last page of the stream with a position: 8 bytes, all ones where no packet ends in the page
  for at := size - PAGE_HEADER downto 1 do
    if (data[at] = Ord('O')) and IsPage(at) and (U32(@data[at + 14]) = stream) and (U32(@data[at + 10]) = 0) then
    begin
      samples := U32(@data[at + 6]);
      Break;
    end;
  Result := samples > 0;
end;


procedure alBufferData(buffer: TALuint; format: TALenum; data: Pointer; size, freq: TALsizei);
var
  I: Integer;
  hash: Cardinal;
  known: TKnownSound;
  rate, samples: Cardinal;
begin
  if (buffer = 0) or (buffer > Cardinal(Length(gBuffers))) then Exit;
  gBuffers[buffer - 1].Sound := 0;
  gBuffers[buffer - 1].LengthMs := 0;
  if (data = nil) or (size = 0) or (freq = 0) then Exit;
  if format = AL_FORMAT_VORBIS_EXT then
  begin
    if not OggVorbisInfo(data, size, rate, samples) then Exit;
    gBuffers[buffer - 1].LengthMs := QWord(samples) * 1000 div rate;
  end
  else
    gBuffers[buffer - 1].LengthMs := (QWord(size) div BytesPerFrame(format)) * 1000 div freq;

  hash := HashOf(data, size);
  for I := 0 to High(gKnown) do
    if (gKnown[I].Hash = hash) and (gKnown[I].Size = size) and (gKnown[I].Freq = freq) and (gKnown[I].Format = format) then
    begin
      gBuffers[buffer - 1].Sound := gKnown[I].Sound;
      Exit;
    end;

  known.Hash := hash;
  known.Size := size;
  known.Freq := freq;
  known.Format := format;
  known.Sound := Length(gKnown) + 1;
  SetLength(gKnown, Length(gKnown) + 1);
  gKnown[High(gKnown)] := known;
  gBuffers[buffer - 1].Sound := known.Sound;
  if format = AL_FORMAT_VORBIS_EXT then
    audio_buffer_encoded(known.Sound, data, size)
  else
    audio_buffer_pcm(known.Sound, format, freq, data, size);
end;


procedure alDeleteBuffers(n: TALsizei; buffers: PALuint); begin end;
procedure alDeleteSources(n: TALsizei; sources: PALuint); begin end;


procedure alGenBuffers(n: TALsizei; buffers: PALuint);
var
  I: Integer;
begin
  for I := 0 to Integer(n) - 1 do
  begin
    SetLength(gBuffers, Length(gBuffers) + 1);
    FillChar(gBuffers[High(gBuffers)], SizeOf(TStandInBuffer), 0);
    buffers[I] := Length(gBuffers);
  end;
end;


procedure alGenSources(n: TALsizei; sources: PALuint);
var
  I: Integer;
begin
  for I := 0 to Integer(n) - 1 do
  begin
    SetLength(gSources, Length(gSources) + 1);
    FillChar(gSources[High(gSources)], SizeOf(TStandInSource), 0);
    with gSources[High(gSources)] do
    begin
      Gain := 1;
      RefDist := 1;
      MaxDist := 1E30;
      Rolloff := 1;
    end;
    sources[I] := Length(gSources);
  end;
end;


function Valid(source: TALuint): Boolean; inline;
begin
  Result := (source <> 0) and (source <= Cardinal(Length(gSources)));
end;


function StillPlaying(const s: TStandInSource): Boolean;
begin
  Result := s.Playing and (s.Looping or (GetTickCount64 - s.Since < s.LengthMs));
end;


// The game places the listener every frame the view moves; only a change goes to the page
procedure alListenerfv(param: TALenum; values: PALfloat);
begin
  // AL_ORIENTATION: the game sets OpenAL's default (looking along -Z, up +Y), Web Audio's too
  if param <> AL_POSITION then Exit;
  if (values[0] = gListener[0]) and (values[1] = gListener[1]) and (values[2] = gListener[2]) then Exit;
  gListener[0] := values[0];
  gListener[1] := values[1];
  gListener[2] := values[2];
  audio_listener(values[0], values[1], values[2]);
end;


procedure alListenerf(param: TALenum; value: TALfloat); begin end;


procedure alSourcePlay(source: TALuint);
var
  b: TALuint;
begin
  if not Valid(source) then Exit;
  with gSources[source - 1] do
  begin
    b := Buffer;
    if (b = 0) or (b > Cardinal(Length(gBuffers))) or (gBuffers[b - 1].Sound = 0) then
    begin
      Playing := False;
      Exit;
    end;
    Playing := True;
    Since := GetTickCount64;
    LengthMs := gBuffers[b - 1].LengthMs;
    audio_source_play(source, gBuffers[b - 1].Sound, Gain, Pos[0], Pos[1], Pos[2], RefDist, MaxDist, Rolloff,
                      Looping, Relative);
  end;
end;


procedure alSourceStop(source: TALuint);
begin
  if not Valid(source) then Exit;
  with gSources[source - 1] do
  begin
    if StillPlaying(gSources[source - 1]) then
      audio_source_stop(source);
    Playing := False;
  end;
end;


procedure alSourcef(source: TALuint; param: TALenum; value: TALfloat);
begin
  if not Valid(source) then Exit;
  with gSources[source - 1] do
    case param of
      AL_GAIN:
        begin
          Gain := value;
          if StillPlaying(gSources[source - 1]) then
            audio_source_gain(source, value);
        end;
      AL_REFERENCE_DISTANCE: RefDist := value;
      AL_MAX_DISTANCE: MaxDist := value;
      AL_ROLLOFF_FACTOR: Rolloff := value;
      // AL_PITCH: the game always sets 1
    end;
end;


procedure alSourcefv(source: TALuint; param: TALenum; values: PALfloat);
begin
  if not Valid(source) or (param <> AL_POSITION) then Exit;
  with gSources[source - 1] do
  begin
    Pos[0] := values[0];
    Pos[1] := values[1];
    Pos[2] := values[2];
    if StillPlaying(gSources[source - 1]) then
      audio_source_position(source, Pos[0], Pos[1], Pos[2]);
  end;
end;


procedure alSourcei(source: TALuint; param: TALenum; value: TALint);
begin
  if not Valid(source) then Exit;
  with gSources[source - 1] do
    case param of
      AL_BUFFER: Buffer := value;
      AL_LOOPING: Looping := value = AL_TRUE;
      AL_SOURCE_RELATIVE: Relative := value = AL_TRUE;
    end;
end;


// The game sets AL_LINEAR_DISTANCE_CLAMPED, which the page's panners use
procedure alDistanceModel(value: TALenum); begin end;


procedure alGetSourcei(source: TALuint; param: TALenum; value: PALint);
begin
  if value = nil then Exit;
  value^ := 0;
  if Valid(source) and (param = AL_SOURCE_STATE) then
    if StillPlaying(gSources[source - 1]) then
      value^ := AL_PLAYING
    else
      value^ := AL_STOPPED;
end;


// A device and a context that are always there; the page makes its audio context on the
// player's first input (DESIGN.md 8.1)
function alcCreateContext(device: TALCdevice; attrlist: PALCint): TALCcontext;
begin
  {$IFDEF KMR_SILENT}
  Result := nil;
  {$ELSE}
  Result := Pointer(1);
  {$ENDIF}
end;


function alcGetError(device: TALCdevice): TALCenum;
begin
  Result := ALC_NO_ERROR;
end;


procedure alcGetIntegerv(device: TALCdevice; param: TALCenum; size: TALCsizei; data: PALCint);
begin
  if data = nil then Exit;
  case param of
    ALC_MONO_SOURCES: data^ := 32;
    ALC_STEREO_SOURCES: data^ := 32;
  else
    data^ := 0;
  end;
end;


function alcMakeContextCurrent(context: TALCcontext): TALCenum;
begin
  if context <> nil then Result := AL_TRUE else Result := ALC_FALSE;
end;


function alcOpenDevice(deviceName: PALCuByte): TALCdevice;
begin
  {$IFDEF KMR_SILENT}
  Result := nil;
  {$ELSE}
  Result := Pointer(1);
  {$ENDIF}
end;


procedure alutExit; begin end;


function FileBytes(const fname: string): TBytes;
var
  fs: TFileStream;
begin
  fs := TFileStream.Create(fname, fmOpenRead or fmShareDenyNone);
  try
    SetLength(Result, fs.Size);
    if fs.Size > 0 then
      fs.ReadBuffer(Result[0], fs.Size);
  finally
    fs.Free;
  end;
end;


// A RIFF WAVE file's samples (the "fmt " and "data" chunks of PCM); a file that is not one
// gives no data, and KM_Sound then plays nothing
procedure alutLoadWAVFile(fname: string; var format: TALenum; var data: TALvoid; var size: TALsizei; var freq: TALsizei; var loop: TALint);
var
  bytes: TBytes;
  at, chunk: Cardinal;
  id: AnsiString;
  channels, bits: Word;
  dataAt, dataSize, rate: Cardinal;
begin
  // Without samples the frequency is still 1: KM_Sound divides by it for the length
  format := AL_FORMAT_MONO8;
  data := nil;
  size := 0;
  freq := 1;
  loop := 0;
  bytes := FileBytes(fname);
  if Length(bytes) < 12 then Exit;
  SetString(id, PAnsiChar(@bytes[0]), 4);
  if id <> 'RIFF' then Exit;
  rate := 0;
  channels := 0;
  bits := 0;
  dataAt := 0;
  dataSize := 0;
  at := 12;
  while at + 8 <= Cardinal(Length(bytes)) do
  begin
    SetString(id, PAnsiChar(@bytes[at]), 4);
    chunk := U32(@bytes[at + 4]);
    // No chunk goes past the end; one that says so (a program writing to a pipe does not know the
    // length and puts $FFFFFFFF) is the last
    if chunk > Cardinal(Length(bytes)) - at - 8 then
      chunk := Cardinal(Length(bytes)) - at - 8;
    if (id = 'fmt ') and (at + 24 <= Cardinal(Length(bytes))) and (U16(@bytes[at + 8]) = 1) then
    begin
      channels := U16(@bytes[at + 10]);
      rate := U32(@bytes[at + 12]);
      bits := U16(@bytes[at + 22]);
    end
    else
    if id = 'data' then
    begin
      dataAt := at + 8;
      dataSize := chunk;
    end;
    at := at + 8 + chunk + (chunk and 1);
  end;
  if (dataSize = 0) or (rate = 0) or not (channels in [1, 2]) or not (bits in [8, 16]) then Exit;
  freq := rate;
  if channels = 1 then
    if bits = 8 then format := AL_FORMAT_MONO8 else format := AL_FORMAT_MONO16
  else
    if bits = 8 then format := AL_FORMAT_STEREO8 else format := AL_FORMAT_STEREO16;
  GetMem(data, dataSize);
  Move(bytes[dataAt], data^, dataSize);
  size := dataSize;
end;


procedure alutUnloadWAV(format: TALenum; data: TALvoid; size: TALsizei; freq: TALsizei);
begin
  if data <> nil then
    FreeMem(data);
end;


procedure alutLoadOGGFile(fname: string; var format: TALenum; var data: TALvoid; var size: TALsizei; var freq: TALsizei; var samples: TALsizei);
var
  bytes: TBytes;
  rate, count: Cardinal;
begin
  format := AL_FORMAT_VORBIS_EXT;
  data := nil;
  size := 0;
  freq := 1;
  samples := 0;
  bytes := FileBytes(fname);
  if (Length(bytes) = 0) or not OggVorbisInfo(@bytes[0], Length(bytes), rate, count) then Exit;
  freq := rate;
  samples := count;
  GetMem(data, Length(bytes));
  Move(bytes[0], data^, Length(bytes));
  size := Length(bytes);
end;

end.
