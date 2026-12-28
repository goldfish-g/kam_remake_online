unit KM_MapsScanner;
{$I KaM_Remake.inc}
interface
uses
  Classes,
  {$IFDEF KMR_WEB}KM_WebThreads,{$ENDIF}
  KM_MapInfo, KM_MapTypes;


type
  TKMapEvent = procedure (aMap: TKMMapInfo) of object;

  TTCustomMapsScanner = class({$IFDEF KMR_WEB}TKMInlineThread{$ELSE}TThread{$ENDIF})
  private
    fMapKinds: TKMMapKindSet;
    fOnComplete: TNotifyEvent;
    {$IFDEF KMR_BROWSER}
    fToCome: TStringList; // names of maps that are on their way to the page, each with its kind
    fAskedAt: Cardinal;
    function HasToCome(const aName: UnicodeString; aKind: TKMMapKind): Boolean;
    procedure ProcessArrived;
    {$ENDIF}
    procedure ProcessMap(const aPath: UnicodeString; aKind: TKMMapKind); virtual; abstract;
  public
    constructor Create(aMapKinds: TKMMapKindSet; aOnComplete: TNotifyEvent = nil);
    {$IFDEF KMR_BROWSER}destructor Destroy; override;{$ENDIF}
    procedure Execute; override;
  end;

  TTMapsScanner = class(TTCustomMapsScanner)
  private
    fOnMapAdd: TKMapEvent;
    fOnMapAddDone: TNotifyEvent;
    procedure ProcessMap(const aPath: UnicodeString; aKind: TKMMapKind); override;
  public
    constructor Create(aMapFolders: TKMMapKindSet; aOnMapAdd: TKMapEvent; aOnMapAddDone, aOnTerminate: TNotifyEvent; aOnComplete: TNotifyEvent = nil);
  end;

  TTMapsCacheUpdater = class(TTCustomMapsScanner)
  private
    fIsStopped: Boolean;
    procedure ProcessMap(const aPath: UnicodeString; aKind: TKMMapKind); override;
  public
    procedure Stop;
    constructor Create(aMapFolders: TKMMapKindSet);
  end;


implementation
uses
  SysUtils,
  {$IFDEF KMR_BROWSER}KM_HostAPI, KM_CommonUtils,{$ENDIF}
  KM_Defaults, KM_Log, KM_Maps;


{ TTCustomMapsScanner }
constructor TTCustomMapsScanner.Create(aMapKinds: TKMMapKindSet; aOnComplete: TNotifyEvent = nil);
begin
  //Thread isn't started until all constructors have run to completion
  //so Create(False) may be put in front as well
  inherited Create(False);

  fMapKinds := aMapKinds;
  fOnComplete := aOnComplete;
  FreeOnTerminate := False;
end;


{$IFDEF KMR_BROWSER}
destructor TTCustomMapsScanner.Destroy;
begin
  fToCome.Free;
  inherited;
end;


// In a room the game may not stand still for maps that are on their way: the server gives up who is silent for
// 20 seconds. They are gone through as they arrive
function TTCustomMapsScanner.HasToCome(const aName: UnicodeString; aKind: TKMMapKind): Boolean;
begin
  Result := not IsWaitedFor
    and (HostToCome(TKMapsCollection.FullPath(aName, '.dat', aKind)) or HostToCome(TKMapsCollection.FullPath(aName, '.map', aKind)));
end;


procedure TTCustomMapsScanner.ProcessArrived;
const
  ASK_EVERY_MS = 200;
var
  I: Integer;
  MK: TKMMapKind;
begin
  if (TimeSince(fAskedAt) >= ASK_EVERY_MS) or IsWaitedFor then
  begin
    for I := fToCome.Count - 1 downto 0 do
    begin
      if Terminated then Break;
      MK := TKMMapKind(PtrUInt(fToCome.Objects[I]));
      if HasToCome(fToCome[I], MK) then Continue;
      try
        ProcessMap(fToCome[I], MK);
      except
        on E: Exception do
          gLog.AddTime('Error loading map "%s"', [fToCome[I]]);
      end;
      fToCome.Delete(I);
    end;
    fAskedAt := TimeGet;
  end;

  if fToCome.Count > 0 then
    GoOnLater
  else
  if not Terminated and Assigned(fOnComplete) then
    fOnComplete(Self);
end;
{$ENDIF}


procedure TTCustomMapsScanner.Execute;
var
  searchRec: TSearchRec;
  pathToMaps: string;
  MK: TKMMapKind;
begin
  {$IFDEF KMR_BROWSER}
  if fToCome <> nil then
  begin
    ProcessArrived;
    Exit;
  end;
  fToCome := TStringList.Create;
  {$ENDIF}
  try
    for MK in fMapKinds do
    begin
      pathToMaps := ExeDir + MAP_FOLDER_NAME[MK] + PathDelim;

      if not DirectoryExists(pathToMaps) then Continue;

      if FindFirst(pathToMaps + '*', faDirectory, searchRec) = 0 then
      try
        repeat
          if (searchRec.Name <> '.') and (searchRec.Name <> '..')
          and FileExists(TKMapsCollection.FullPath(searchRec.Name, '.dat', MK))
          and FileExists(TKMapsCollection.FullPath(searchRec.Name, '.map', MK)) then
          begin
            {$IFDEF KMR_BROWSER}
            if HasToCome(searchRec.Name, MK) then
            begin
              fToCome.AddObject(searchRec.Name, TObject(PtrUInt(Ord(MK))));
              Continue;
            end;
            {$ENDIF}
            try
              ProcessMap(searchRec.Name, MK);
            except
              on E: Exception do
                gLog.AddTime('Error loading map "%s"', [searchRec.Name]); //Just silently log an exception
            end;
          end;
        until (FindNext(searchRec) <> 0) or Terminated;
      finally
        FindClose(searchRec);
      end;
    end;
  finally
    {$IFDEF KMR_BROWSER}
    if fToCome.Count > 0 then
    begin
      fAskedAt := TimeGet;
      GoOnLater;
    end
    else
    {$ENDIF}
    if not Terminated and Assigned(fOnComplete) then
      fOnComplete(Self);
  end;
end;


{ TTMapsScanner }
//aOnMapAdd - signal that there's new map that should be added
//aOnMapAddDone - signal that map has been added
//aOnTerminate - scan was terminated (but could be not complete yet)
//aOnComplete - scan is complete
constructor TTMapsScanner.Create(aMapFolders: TKMMapKindSet; aOnMapAdd: TKMapEvent; aOnMapAddDone, aOnTerminate: TNotifyEvent; aOnComplete: TNotifyEvent = nil);
begin
  inherited Create(aMapFolders, aOnComplete);

  Assert(Assigned(aOnMapAdd));

  {$IFDEF DEBUG}
  TThread.NameThreadForDebugging('MapsScanner', ThreadID);
  {$ENDIF}

  fOnMapAdd := aOnMapAdd;
  fOnMapAddDone := aOnMapAddDone;
  OnTerminate := aOnTerminate;
  FreeOnTerminate := False;
end;


procedure TTMapsScanner.ProcessMap(const aPath: UnicodeString; aKind: TKMMapKind);
var
  map: TKMMapInfo;
begin
  map := TKMMapInfo.Create(aPath, False, aKind);

  if DBG_SLOW_MAP_SCAN then
    Sleep(50);

  fOnMapAdd(map);
  fOnMapAddDone(Self);
end;


{ TTMapsCacheUpdater }
constructor TTMapsCacheUpdater.Create(aMapFolders: TKMMapKindSet);
begin
  inherited Create(aMapFolders);

  {$IFDEF DEBUG}
  TThread.NameThreadForDebugging('MapsCacheUpdater', ThreadID);
  {$ENDIF}

  FreeOnTerminate := True;
end;


procedure TTMapsCacheUpdater.ProcessMap(const aPath: UnicodeString; aKind: TKMMapKind);
var
  map: TKMMapInfo;
begin
  //Simply creating the TKMMapInfo updates the .mi cache file
  if not fIsStopped then
  begin
    map := TKMMapInfo.Create(aPath, False, aKind);
    map.Free;
  end;
end;


procedure TTMapsCacheUpdater.Stop;
begin
  if Self <> nil then
    fIsStopped := True;
end;


end.

