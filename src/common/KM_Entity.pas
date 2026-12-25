unit KM_Entity;
{$I KaM_Remake.inc}
interface
uses
  Classes,
  KM_CommonClasses;

type
  // Abstract entity (has only the basic properties)
  TKMEntity = class abstract
  private
    fUID: Integer; //unique entity ID
  protected
    // Accessing field directly with a getter is a hair faster,
    // but it is more cumbersome to have 2 getters and we don't need it anyway,
    // since getting 65k UIDs (in XXL Terrain.Load) speeds up by only 0.05sec
    function GetUID: Integer; inline;
    procedure SetUID(aUID: Integer);
  public
    constructor Create(aUID: Integer);
    constructor Load(LoadStream: TKMemoryStream); virtual;
    procedure Save(SaveStream: TKMemoryStream); virtual;

    property UID: Integer read GetUID;

    function ObjToString(const aSeparator: String = '|'): String; virtual;
    function ObjToStringShort(const aSeparator: String = '|'): String; virtual;
  end;

  // List of entities that finds one by its UID without walking through the list, which scripts do
  // thousands of times in a tick. Every change of the list goes through Notify and drops the index;
  // the next search makes it again. Finds what a walk would: with equal UIDs, the first in the list
  TKMEntityList = class(TKMList)
  private
    fIndexValid: Boolean;
    fIndexMask: Integer;
    fIndex: array of Integer; // open addressing: position in the list + 1, 0 = free
    procedure MakeIndex;
  protected
    procedure Notify(Ptr: Pointer; Action: TListNotification); override;
  public
    function GetByUID(aUID: Integer): TKMEntity;
  end;


implementation
uses
  SysUtils,
  KM_Defaults;


{ TKMEntity }
constructor TKMEntity.Create(aUID: Integer);
begin
  inherited Create;

  fUID := aUID;
end;


constructor TKMEntity.Load(LoadStream: TKMemoryStream);
begin
  inherited Create;

  LoadStream.CheckMarker('Entity');
  LoadStream.Read(fUID);
end;


procedure TKMEntity.Save(SaveStream: TKMemoryStream);
begin
  SaveStream.PlaceMarker('Entity');
  SaveStream.Write(fUID);
end;


procedure TKMEntity.SetUID(aUID: Integer);
begin
  fUID := aUID;
end;


function TKMEntity.GetUID: Integer;
begin
  if Self = nil then Exit(UID_NONE);

  Result := fUID;
end;


function TKMEntity.ObjToStringShort(const aSeparator: String = '|'): String;
begin
  Result := Format('UID = %d', [UID]);
end;


function TKMEntity.ObjToString(const aSeparator: String = '|'): String;
begin
  Result := ObjToStringShort(aSeparator);
end;



{ TKMEntityList }
procedure TKMEntityList.Notify(Ptr: Pointer; Action: TListNotification);
begin
  fIndexValid := False;
  inherited;
end;


procedure TKMEntityList.MakeIndex;
var
  I, slot, size: Integer;
begin
  size := 16;
  while size < Count * 2 do
    size := size * 2;
  if Length(fIndex) <> size then
    SetLength(fIndex, size);
  FillChar(fIndex[0], size * SizeOf(fIndex[0]), 0);
  fIndexMask := size - 1;
  for I := 0 to Count - 1 do
  begin
    slot := TKMEntity(List[I]).UID and fIndexMask;
    while (fIndex[slot] <> 0) do
      slot := (slot + 1) and fIndexMask;
    fIndex[slot] := I + 1;
  end;
  fIndexValid := True;
end;


function TKMEntityList.GetByUID(aUID: Integer): TKMEntity;
var
  slot, pos: Integer;
begin
  if not fIndexValid then
    MakeIndex;
  slot := aUID and fIndexMask;
  repeat // ends at a free slot: at least half of them are
    pos := fIndex[slot];
    if pos = 0 then Exit(nil);
    Result := TKMEntity(List[pos - 1]);
    if Result.UID = aUID then Exit;
    slot := (slot + 1) and fIndexMask;
  until False;
end;


end.
