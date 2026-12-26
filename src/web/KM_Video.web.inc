// The browser's version of KM_Video (included from there; Docs/WebPort/DESIGN.md 8.3). The page plays the
// films, above the game's picture (web/shell/film.ts). This chooses them as the desktop does, says when,
// and goes on when one has ended, was skipped or could not be shown. Browsers play WebM (tools/films.sh)
interface
uses
  Classes, Controls, Generics.Collections;

type
  TKMVideoPlayerCallback = reference to procedure;

  TKMVideoFileKind = (
    vfkNone,
    vfkStarting //Game starting video
  );

  TKMVideoFile = record
    Path: string;
    Kind: TKMVideoFileKind;
  end;

  TKMVideoPlayer = class
  private
    fPlayerEnabled: Boolean;
    fFilms: TList<TKMVideoFile>; // The first is the one that plays, once fNumber is not 0
    fNumber: Integer; // The page's answer names it, so that a late one ends no other film
    fLastNumber: Integer;
    fPaused: Boolean;
    fCallback: TKMVideoPlayerCallback;

    function TryGetPathFile(const aPathRelative: string; out aFileName: string): Boolean;
    procedure AddFilm(const aPath: string; aKind: TKMVideoFileKind);
    procedure Next(aSkipped: Boolean);
    function GetPlayerEnabled: Boolean;
  public
    constructor Create(aPlayerEnabled: Boolean);
    destructor Destroy; override;

    property PlayerEnabled: Boolean read GetPlayerEnabled;

    procedure AddCampaignVideo(const aCampaignPath, aVideoName: string);
    procedure AddMissionVideo(const aMissionFile, aVideoName: string);
    procedure AddVideo(const aVideoName: String; aKind: TKMVideoFileKind = vfkNone);

    procedure Play;
    procedure Stop;
    procedure Ended(aNumber: Integer; aLate: Boolean); // The page has shown the film, or could not
    procedure SetCallback(aCallback: TKMVideoPlayerCallback);

    procedure Resize(aWidth, aHeight: Integer);
    procedure UpdateState;
    procedure Paint;

    procedure KeyDown(Key: Word; Shift: TShiftState);
    procedure MouseDown(Button: TMouseButton; Shift: TShiftState; X,Y: Integer);

    function IsActive: Boolean;
    function IsPlay: Boolean;
  end;

var
  gVideoPlayer: TKMVideoPlayer;

implementation
uses
  SysUtils, LCLType,
  KM_HostAPI,
  KM_ResLocales,
  KM_GameApp, KM_GameSettings,
  KM_Music, KM_Sound,
  KM_Defaults;

const
  VIDEOFILE_PATH = 'data' + PathDelim + 'gfx' + PathDelim + 'video' + PathDelim;
  FILM_EXT = '.webm';
  FADE_MUSIC_TIME   = 500; // Music fade time, in ms
  UNFADE_MUSIC_TIME = 2000; // Music unfade time, in ms


{ TKMVideoPlayer }
constructor TKMVideoPlayer.Create(aPlayerEnabled: Boolean);
var
  searchRec: TSearchRec;
begin
  inherited Create;

  fFilms := TList<TKMVideoFile>.Create;

  // A site without films has no settings for them
  fPlayerEnabled := aPlayerEnabled and (FindFirst(ExeDir + VIDEOFILE_PATH + '*' + FILM_EXT, faAnyFile, searchRec) = 0);
  if aPlayerEnabled then
    FindClose(searchRec);
end;


destructor TKMVideoPlayer.Destroy;
begin
  if fNumber <> 0 then
    sys_film_do(fNumber, KMR_FILM_STOP);
  fFilms.Free;

  inherited;
end;


function TKMVideoPlayer.GetPlayerEnabled: Boolean;
begin
  Result := (Self <> nil) and fPlayerEnabled;
end;


// The film in the player's language, if there is one
function TKMVideoPlayer.TryGetPathFile(const aPathRelative: string; out aFileName: string): Boolean;
var
  I: Integer;
  path: string;
  locales: array [0..3] of string;
begin
  Assert(gResLocales <> nil, 'gResLocales should be already loaded!');
  locales[0] := '.' + UnicodeString(gResLocales.UserLocale);
  locales[1] := '.' + UnicodeString(gResLocales.FallbackLocale);
  locales[2] := '.' + UnicodeString(gResLocales.DefaultLocale);
  locales[3] := '';

  path := ExeDir + StringReplace(aPathRelative, '\', PathDelim, [rfReplaceAll]);
  for I := Low(locales) to High(locales) do
  begin
    aFileName := path + locales[I] + FILM_EXT;
    if FileExists(aFileName) then
      Exit(True);
  end;

  Result := False;
end;


procedure TKMVideoPlayer.AddFilm(const aPath: string; aKind: TKMVideoFileKind);
var
  film: TKMVideoFile;
begin
  film.Path := aPath;
  film.Kind := aKind;
  fFilms.Add(film);
end;


procedure TKMVideoPlayer.AddCampaignVideo(const aCampaignPath, aVideoName: string);
var
  path: string;
begin
  if not PlayerEnabled or not gGameSettings.Video.Enabled then Exit;

  if TryGetPathFile(ExtractRelativePath(ExeDir, aCampaignPath) + aVideoName, path)
  or TryGetPathFile(VIDEOFILE_PATH + aVideoName, path) then
    AddFilm(path, vfkNone);
end;


procedure TKMVideoPlayer.AddMissionVideo(const aMissionFile, aVideoName: string);
var
  missionPath, fileName, path: string;
begin
  if not PlayerEnabled or not gGameSettings.Video.Enabled then Exit;

  missionPath := ExtractFilePath(aMissionFile);
  fileName := ExtractFileName(ChangeFileExt(aMissionFile, '')) + '.' + aVideoName;

  if TryGetPathFile(missionPath + fileName, path)
  or TryGetPathFile(missionPath + aVideoName, path)
  or TryGetPathFile(VIDEOFILE_PATH + aVideoName, path) then
    AddFilm(path, vfkNone);
end;


procedure TKMVideoPlayer.AddVideo(const aVideoName: String; aKind: TKMVideoFileKind = vfkNone);
var
  path: string;
begin
  if not PlayerEnabled or not gGameSettings.Video.Enabled then Exit;

  if TryGetPathFile(aVideoName, path)
  or TryGetPathFile(VIDEOFILE_PATH + aVideoName, path) then
    AddFilm(path, aKind);
end;


procedure TKMVideoPlayer.Play;
var
  path: UTF8String;
begin
  if not IsActive or (fNumber <> 0) then Exit;

  if gGameApp <> nil then
  begin
    gSoundPlayer.AbortAllFadeSounds;
    gSoundPlayer.AbortAllScriptSounds;
    gSoundPlayer.AbortAllLongSounds;
    gMusic.StopPlayingOtherFile;

    // Fade music immediately for starting video
    if fFilms[0].Kind = vfkStarting then
      gMusic.Fade(0)
    else
      gMusic.Fade(FADE_MUSIC_TIME);
  end;

  Inc(fLastNumber);
  fNumber := fLastNumber;
  fPaused := False;
  path := UTF8Encode(fFilms[0].Path);
  sys_film_play(fNumber, PAnsiChar(path), Length(path), gGameSettings.Video.VideoVolume, gGameSettings.Video.VideoStretch);
end;


procedure TKMVideoPlayer.Next(aSkipped: Boolean);
var
  starting: Boolean;
  callback: TKMVideoPlayerCallback;
begin
  sys_film_do(fNumber, KMR_FILM_STOP);
  fNumber := 0;

  starting := fFilms[0].Kind = vfkStarting;
  fFilms.Delete(0);
  // One press leads to the menu
  while aSkipped and starting and (fFilms.Count > 0) and (fFilms[0].Kind = vfkStarting) do
    fFilms.Delete(0);

  if fFilms.Count > 0 then
  begin
    Play;
    Exit;
  end;

  if gGameApp <> nil then
    if starting then
      gMusic.UnfadeStarting
    else
      gMusic.Unfade(UNFADE_MUSIC_TIME);

  callback := fCallback;
  fCallback := nil;
  if Assigned(callback) then
    callback;
end;


procedure TKMVideoPlayer.Stop;
begin
  if IsActive and (fNumber <> 0) then
    Next(True);
end;


procedure TKMVideoPlayer.Ended(aNumber: Integer; aLate: Boolean);
begin
  if not IsPlay or (aNumber <> fNumber) then Exit;

  // Where one did not come in time, the next would not either
  if aLate then
    while fFilms.Count > 1 do
      fFilms.Delete(1);

  Next(False);
end;


procedure TKMVideoPlayer.SetCallback(aCallback: TKMVideoPlayerCallback);
begin
  if PlayerEnabled then
    fCallback := aCallback;
end;


// The page sees to these
procedure TKMVideoPlayer.Resize(aWidth, aHeight: Integer);
begin
end;


procedure TKMVideoPlayer.UpdateState;
begin
end;


procedure TKMVideoPlayer.Paint;
begin
end;


// Any letter, number, Space, Enter or Escape skips the film; P and the arrows do as on the desktop
procedure TKMVideoPlayer.KeyDown(Key: Word; Shift: TShiftState);
begin
  if not IsPlay then Exit;

  case Key of
    VK_P:     begin
                fPaused := not fPaused;
                if fPaused then
                  sys_film_do(fNumber, KMR_FILM_PAUSE)
                else
                  sys_film_do(fNumber, KMR_FILM_RESUME);
              end;
    VK_LEFT:  sys_film_do(fNumber, KMR_FILM_BACK);
    VK_RIGHT: sys_film_do(fNumber, KMR_FILM_FORWARD);
    VK_ESCAPE, VK_SPACE, VK_RETURN,
    VK_0..VK_9, VK_A..VK_O, VK_Q..VK_Z:
              Stop;
  end;
end;


procedure TKMVideoPlayer.MouseDown(Button: TMouseButton; Shift: TShiftState; X,Y: Integer);
begin
  Stop;
end;


function TKMVideoPlayer.IsActive: Boolean;
begin
  Result := PlayerEnabled and (fFilms.Count > 0);
end;


function TKMVideoPlayer.IsPlay: Boolean;
begin
  Result := IsActive and (fNumber <> 0);
end;


end.
