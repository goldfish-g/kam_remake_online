unit KM_GameSavePoints;
{$I KaM_Remake.inc}
interface
uses
  SyncObjs, Generics.Collections,
  KM_CommonClasses, KM_WorkerThread
  {$IFDEF FPC}
  , KM_Sort
  {$ENDIF}
  ;

const
  // Web port: compressed data (zlib) never begins with this byte. A save point that does holds the game
  // as it is after it: the browser version compresses it in a second worker, and until then the point is
  // valid in this form, in memory and in the .spt file
  SAVE_POINT_NOT_COMPRESSED = 0;

type
  TKMSavePoint = class
  private
    fStreamCompressed: TKMemoryStreamBinary; // Compressed stream of a game save (save point)
    fTick: Cardinal;
    fCursor: Integer;
    {$IFDEF KMR_BROWSER}
    fNumber: Integer; // Its number with the host, while that has it to compress; otherwise 0
    {$ENDIF}
    // Opened spectator menu, viewports position etc...
    function GetIsCompressed: Boolean;
  public
    constructor Create(aStream: TKMemoryStreamBinary; aTick: Cardinal; aCursor: Integer);
    destructor Destroy; override;

    property IsCompressed: Boolean read GetIsCompressed;
    // The game as it was saved
    procedure UnpackTo(aStream: TKMemoryStream);
    property Tick: Cardinal read fTick;
    property Cursor: Integer read fCursor;
  end;

  TKMSavePointCollection = class
  private
    fAsyncThreadsCnt: Byte; //Number of worker threads working atm. Used to make saves or create compressed savepoints
    fWaitCS: TCriticalSection;
    fSaveCS: TCriticalSection;
    fSavePoints: TObjectDictionary<Cardinal, TKMSavePoint>;
    {$IFDEF KMR_BROWSER}
    fBeingCompressed: array of record // Points that were with the host in the last Save, and where their size stands
      Number: Integer;
      Place: Cardinal;
    end;
    {$ENDIF}
    //Properties to restore after load saved replay
    fLastTick: Cardinal;

    procedure Lock;
    procedure Unlock;
    function GetCount: Integer;
    function GetSavePoint(aTick: Cardinal): TKMSavePoint;
    function GetLastTick: Cardinal;
    procedure SetLastTick(const aLastTick: Cardinal);
    procedure NewSavePoint(aStream: TKMemoryStream; aTick: Cardinal; aCursor: Integer);
    {$IFDEF KMR_BROWSER}
    procedure CompressLater(aSavePoint: TKMSavePoint);
    {$ENDIF}
  public
    constructor Create;
    destructor Destroy; override;

    property LastTick: Cardinal read GetLastTick write SetLastTick;

    property Count: Integer read GetCount;
    property SavePoints[aTick: Cardinal]: TKMSavePoint read GetSavePoint; default;
    function ContainsTick(aTick: Cardinal): Boolean;
    function GetAvailableTicks: TArray<Cardinal>;

    procedure NewSavePointAndFree(var aStream: TKMemoryStream; aTick: Cardinal; aCursor: Integer; aWorkerThread: TKMWorkerThread);

    function GetPreviousAvailableTick(aTick: Cardinal): Cardinal;

    procedure Save(aSaveStream: TKMemoryStream);
    procedure Load(aLoadStream: TKMemoryStream);

    {$IFDEF KMR_BROWSER}
    // The host has compressed the point it knows by this number; without data it could not
    procedure Compressed(aNumber: Integer; aData: Pointer; aSize: Integer);
    {$ENDIF}

    procedure SaveToFileAsync(const aFileName: UnicodeString; aWorkerThread: TKMWorkerThread);
    procedure LoadFromFile(const aFileName: UnicodeString);
  end;

{$IFDEF KMR_BROWSER}
var
  // Compress save points at once, as before, for the speed test to compare (KM_SceneHarness)
  SAVE_POINTS_AT_ONCE: Boolean = False;
{$ENDIF}


implementation
uses
  SysUtils, Classes{$IFDEF KMR_BROWSER}, KM_HostAPI{$ENDIF};

{$IFDEF KMR_BROWSER}
var
  // Never given twice, so an answer that comes after its game has ended finds no point
  gLastNumber: Integer = 0;
{$ENDIF}


{ TKMSavePoint }
constructor TKMSavePoint.Create(aStream: TKMemoryStreamBinary; aTick: Cardinal; aCursor: Integer);
begin
  inherited Create;

  fStreamCompressed := aStream;
  fTick := aTick;
  fCursor := aCursor;
end;


destructor TKMSavePoint.Destroy;
begin
  fStreamCompressed.Free;

  inherited;
end;


function TKMSavePoint.GetIsCompressed: Boolean;
begin
  Result := (fStreamCompressed.Size = 0) or (PByte(fStreamCompressed.Memory)^ <> SAVE_POINT_NOT_COMPRESSED);
end;


procedure TKMSavePoint.UnpackTo(aStream: TKMemoryStream);
begin
  if IsCompressed then
  begin
    fStreamCompressed.Position := 0;
    aStream.LoadFromStreamCompressed(fStreamCompressed);
  end
  else
  begin
    aStream.Size := fStreamCompressed.Size - 1;
    Move((PByte(fStreamCompressed.Memory) + 1)^, aStream.Memory^, aStream.Size);
    aStream.Position := 0;
  end;
end;


{ TKMSavePointCollection }
constructor TKMSavePointCollection.Create;
begin
  inherited;

  fSaveCS := TCriticalSection.Create;
  fWaitCS := TCriticalSection.Create;
  fSavePoints := TObjectDictionary<Cardinal, TKMSavePoint>.Create([doOwnsValues]);
  fLastTick := 0;
end;


destructor TKMSavePointCollection.Destroy;
begin
  {$IFDEF WDC}
  // Wait till all threads release waitLock
  while True do
  begin
    fWaitCS.Enter;
    try
      if fAsyncThreadsCnt = 0 then
        Break;
    finally
      fWaitCS.Leave;
    end;
    Sleep(100);
  end;
  {$ENDIF}

  Lock; // Lock even in destructor
  try
    FreeAndNil(fSavePoints); // TObjectDictionary will free all values of the list
  finally
    Unlock;
  end;
  fSaveCS.Free;
  fWaitCS.Free;

  inherited;
end;


function TKMSavePointCollection.GetCount: Integer;
begin
  if Self = nil then Exit(0);

  Lock;
  try
    Result := fSavePoints.Count;
  finally
    Unlock;
  end;
end;


function TKMSavePointCollection.GetLastTick: Cardinal;
begin
  if Self = nil then Exit(0);

  Result := fLastTick;
end;


procedure TKMSavePointCollection.SetLastTick(const aLastTick: Cardinal);
begin
  if Self = nil then Exit;

  fLastTick := aLastTick;
end;


function TKMSavePointCollection.ContainsTick(aTick: Cardinal): Boolean;
begin
  if Self = nil then Exit(False);

  Lock;
  try
    Result := fSavePoints.ContainsKey(aTick);
  finally
    Unlock;
  end;
end;


function TKMSavePointCollection.GetAvailableTicks: TArray<Cardinal>;
begin
  SetLength(Result, 0);

  if Self = nil then Exit;

  Lock;
  try
    Result := fSavePoints.Keys.ToArray;
  finally
    Unlock;
  end;
end;


function TKMSavePointCollection.GetSavePoint(aTick: Cardinal): TKMSavePoint;
begin
  Result := nil;
  if Self = nil then Exit;

  Lock;
  try
    if fSavePoints.ContainsKey(aTick) then
      Result := fSavePoints[aTick];
  finally
    Unlock;
  end;
end;


procedure TKMSavePointCollection.NewSavePointAndFree(var aStream: TKMemoryStream; aTick: Cardinal; aCursor: Integer; aWorkerThread: TKMWorkerThread);
var
  localStream: TKMemoryStream;
begin
  if Self = nil then Exit;

  // Check if we don't have same tick save here too, since we work in multithread environment
  if ContainsTick(aTick) then Exit;

  localStream := aStream;
  aStream := nil; // So caller doesn't use it by mistake

  {$IFDEF WDC}
  // Increase save threads counter in main thread
  AtomicIncrement(fAsyncThreadsCnt);

  aWorkerThread.QueueWork(
    procedure
    var
      S: TKMemoryStreamBinary;
    begin
      S := TKMemoryStreamBinary.Create;
      try
        localStream.SaveToStreamCompressed(S);
      finally
        localStream.Free;
      end;

      // fSavePoints could be accessed by different threads
      Lock;
      try
        fSavePoints.Add(aTick, TKMSavePoint.Create(S, aTick, aCursor));
      finally
        Unlock;
      end;
      // Decrease thread counter
      AtomicDecrement(fAsyncThreadsCnt);
    end, 'NewSavePointAndFree');
  {$ELSE}
  NewSavePoint(localStream, aTick, aCursor);
  localStream.Free;
  {$ENDIF}
end;


procedure TKMSavePointCollection.NewSavePoint(aStream: TKMemoryStream; aTick: Cardinal; aCursor: Integer);
var
  S: TKMemoryStreamBinary;
begin
  Lock;
  try
    S := TKMemoryStreamBinary.Create;
    {$IFDEF KMR_BROWSER}
    if not SAVE_POINTS_AT_ONCE then
    begin
      // Compressing takes most of the time, a third of a second in a long game, and would hold the
      // picture for as long
      S.Size := aStream.Size + 1;
      PByte(S.Memory)^ := SAVE_POINT_NOT_COMPRESSED;
      Move(aStream.Memory^, (PByte(S.Memory) + 1)^, aStream.Size);
      fSavePoints.Add(aTick, TKMSavePoint.Create(S, aTick, aCursor));
      CompressLater(fSavePoints[aTick]);
      Exit;
    end;
    {$ENDIF}
    aStream.SaveToStreamCompressed(S);

    fSavePoints.Add(aTick, TKMSavePoint.Create(S, aTick, aCursor));
  finally
    Unlock;
  end;
end;


{$IFDEF KMR_BROWSER}
procedure TKMSavePointCollection.CompressLater(aSavePoint: TKMSavePoint);
begin
  Inc(gLastNumber);
  aSavePoint.fNumber := gLastNumber;
  sys_compress_point(aSavePoint.fNumber, PByte(aSavePoint.fStreamCompressed.Memory) + 1, aSavePoint.fStreamCompressed.Size - 1);
end;


procedure TKMSavePointCollection.Compressed(aNumber: Integer; aData: Pointer; aSize: Integer);
var
  savePoint: TKMSavePoint;
  S: TKMemoryStreamBinary;
  game: TKMemoryStream;
begin
  if Self = nil then Exit;

  for savePoint in fSavePoints.Values do
    if savePoint.fNumber = aNumber then
    begin
      S := TKMemoryStreamBinary.Create;
      if aSize > 0 then
        S.WriteBuffer(aData^, aSize)
      else
      begin
        // They would take several times the memory
        game := TKMemoryStreamBinary.Create;
        try
          savePoint.UnpackTo(game);
          game.SaveToStreamCompressed(S);
        finally
          game.Free;
        end;
      end;
      savePoint.fStreamCompressed.Free;
      savePoint.fStreamCompressed := S;
      savePoint.fNumber := 0;
      Exit;
    end;
end;
{$ENDIF}


{$IFDEF FPC}
function CompareKeys(const aKey1, aKey2): Integer;
var
  k1: Cardinal absolute aKey1;
  k2: Cardinal absolute aKey2;
begin
  if      k1 < k2 then Result := -1
  else if k1 > k2 then Result := +1
  else                 Result :=  0;
end;
{$ENDIF}


procedure TKMSavePointCollection.Save(aSaveStream: TKMemoryStream);
var
  keyArray : TArray<Cardinal>;
  key: Cardinal;
  savePoint: TKMSavePoint;
  {$IFDEF KMR_BROWSER}
  place, room: Int64;
  {$ENDIF}
begin
  if Self = nil then Exit;

  Lock;
  try
    aSaveStream.PlaceMarker('SavePoints');
    aSaveStream.Write(fLastTick);
    aSaveStream.Write(Integer(fSavePoints.Count)); // Integer: Count is 8 bytes in 64-bit Free Pascal builds; saves hold 4, as Load reads

    keyArray := fSavePoints.Keys.ToArray;
    {$IFNDEF FPC}
    TArray.Sort<Cardinal>(keyArray);
    {$ELSE}
    // Web port: SortCustom takes untyped data, so it needs keyArray[0], not the array variable;
    // this sorts like the Delphi branch (Docs/WebPort/trials/T2.md)
    TArrayHelper<Cardinal>.Sort(keyArray);
    {$ENDIF}
    {$IFDEF KMR_BROWSER}
    SetLength(fBeingCompressed, 0);
    // Room for all of them at once: growing step by step copies what is there again and again
    place := aSaveStream.Position;
    room := place;
    for savePoint in fSavePoints.Values do
      Inc(room, savePoint.fStreamCompressed.Size + 64);
    aSaveStream.Size := room;
    aSaveStream.Position := place;
    {$ENDIF}

    //todo -cComplicated: potential OutOfMemory error in this cycle?
    for key in keyArray do
    begin
      aSaveStream.PlaceMarker('SavePoint');
      aSaveStream.Write(key);
      savePoint := fSavePoints.Items[key];
      aSaveStream.Write(savePoint.fCursor);
      {$IFDEF KMR_BROWSER}
      if savePoint.fNumber <> 0 then
      begin
        SetLength(fBeingCompressed, Length(fBeingCompressed) + 1);
        fBeingCompressed[High(fBeingCompressed)].Number := savePoint.fNumber;
        fBeingCompressed[High(fBeingCompressed)].Place := aSaveStream.Position;
      end;
      {$ENDIF}
      aSaveStream.Write(Cardinal(savePoint.fStreamCompressed.Size));
      aSaveStream.CopyFrom(savePoint.fStreamCompressed, 0);
    end;
    {$IFDEF KMR_BROWSER}
    aSaveStream.Size := aSaveStream.Position;
    {$ENDIF}
  finally
    Unlock;
  end;
end;


procedure TKMSavePointCollection.SaveToFileAsync(const aFileName: UnicodeString; aWorkerThread: TKMWorkerThread);
{$IFNDEF WDC}
var
  localStream: TKMemoryStream;
  {$IFDEF KMR_BROWSER}
  I: Integer;
  {$ENDIF}
{$ENDIF}
begin
  if Self = nil then Exit;

  {$IFDEF WDC}
   // Increase save threads counter in main thread
  AtomicIncrement(fAsyncThreadsCnt);

  aWorkerThread.QueueWork(
    procedure
    var
      localStream: TKMemoryStream;
    begin
      localStream := TKMemoryStreamBinary.Create;
      try
        Save(localStream); // Save has Lock / Unlock inside already
        // Decrease thread counter since we saved all data into thread local stream
        AtomicDecrement(fAsyncThreadsCnt);
        localStream.SaveToFile(aFileName);
      finally
        localStream.Free;
      end;
    end, 'Save SavePoints');
  {$ELSE}
    localStream := TKMemoryStreamBinary.Create;
    try
      Save(localStream);
      localStream.SaveToFile(aFileName);
      {$IFDEF KMR_BROWSER}
      // They will be put into the file too
      for I := 0 to High(fBeingCompressed) do
        HostPointInFile(fBeingCompressed[I].Number, aFileName, fBeingCompressed[I].Place);
      {$ENDIF}
    finally
      localStream.Free;
    end;
  {$ENDIF}
end;


procedure TKMSavePointCollection.Lock;
begin
  if Self = nil then Exit;

  fSaveCS.Enter;
end;


procedure TKMSavePointCollection.Unlock;
begin
  if Self = nil then Exit;

  fSaveCS.Leave;
end;


procedure TKMSavePointCollection.LoadFromFile(const aFileName: UnicodeString);
var
  S: TKMemoryStream;
begin
  if Self = nil then Exit;
  if not FileExists(aFileName) then Exit;

  S := TKMemoryStreamBinary.Create;
  try
    S.LoadFromFile(aFileName);
    Load(S);
  finally
    S.Free;
  end;
end;


// Get latest savepoint tick, before aTick
// 0 - if not found
function TKMSavePointCollection.GetPreviousAvailableTick(aTick: Cardinal): Cardinal;
var
  key: Cardinal;
begin
  Result := 0;
  if Self = nil then Exit;

  Lock;
  try
    for key in fSavePoints.Keys do
      if (key <= aTick) and (key > Result) then
        Result := key;
  finally
    Unlock;
  end;
end;


procedure TKMSavePointCollection.Load(aLoadStream: TKMemoryStream);
var
  cnt, cursor: Integer;
  tick, size: Cardinal;
  savePoint: TKMSavePoint;
  I: Integer;
  stream: TKMemoryStreamBinary;
begin
  if Self = nil then Exit;

  Lock;
  try
    fSavePoints.Clear;

    aLoadStream.CheckMarker('SavePoints');
    aLoadStream.Read(fLastTick);
    aLoadStream.Read(cnt);

    for I := 0 to cnt - 1 do
    begin
      aLoadStream.CheckMarker('SavePoint');
      aLoadStream.Read(tick);
      aLoadStream.Read(cursor);
      aLoadStream.Read(size);

      stream := TKMemoryStreamBinary.Create;
      stream.CopyFrom(aLoadStream, size);

      savePoint := TKMSavePoint.Create(stream, tick, cursor);

      fSavePoints.Add(tick, savePoint);
      {$IFDEF KMR_BROWSER}
      // The page was closed before it was compressed
      if not savePoint.IsCompressed then
        CompressLater(savePoint);
      {$ENDIF}
    end;
  finally
    Unlock;
  end;
end;


end.
