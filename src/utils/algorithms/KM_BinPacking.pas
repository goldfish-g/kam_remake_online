unit KM_BinPacking;
{$I KaM_Remake.inc}
interface
uses
  Classes, Math;

type
  TBinRect = record X, Y, Width, Height: Word; end;

  TIndexItem = record
    ID: Integer;
    X, Y: Word;
  end;

  TIndexSizeArray = array of TIndexItem;

  TKMBinItem = packed record
    Width, Height: Word;
    Sprites: array of packed record
      SpriteID: Integer;
      OriginX, OriginY: Word;
    end;
  end;

  TBinArray = array of TKMBinItem;

  TBin = class
    fChild1: TBin; //
    fChild2: TBin;
    fImageID: Integer; //Image that is using this bin (0 if unused)
    fRect: TBinRect; //Our dimensions
    fPad: Byte;
    fNotFit: Cardinal; //Minimum size that does not fit
    fFreeWidth, fFreeHeight: Word; //No free place in here is wider or higher than this
  public
    constructor Create(const aRect: TBinRect; aPad: Byte; aImageID: Integer; aNotFit: Cardinal);
    destructor Destroy; override;
    function Insert(const aItem: TIndexItem): TBin; //Return bin that has accepted the sprite, or nil of Bin is full
    function Width: Word;
    function Height: Word;
    procedure GetAllItems(var aItems: TKMBinItem; var aCount: Integer);

    procedure DidNotFit(const aItem: TIndexItem);
    function CanFit(const aItem: TIndexItem): Boolean;
  end;

  TBinManager = class
  private
    fWidth: Word;
    fHeight: Word;
    fPad: Byte;
    fBins: TList;
    fItemCount: Integer;
    function CreateNew(aWidth: Word; aHeight: Word): TBin;
  public
    constructor Create(aWidth, aHeight: Word; aPad: Byte);
    destructor Destroy; override;
    procedure Insert(const aItem: TIndexItem);
    procedure GetAllItems(var aOut: TBinArray);
  end;

  procedure BinPack(aItems: TIndexSizeArray; aMaxSize: Word; aPad: Byte; var aOut: TBinArray);


implementation
uses
  KromUtils;


function BinRect(aX, aY, aWidth, aHeight: Word): TBinRect;
begin
  Result.X := aX;
  Result.Y := aY;
  Result.Width := aWidth;
  Result.Height := aHeight;
end;


// Largest first, those of the same size in the order they came in. There are thousands of sprites, but
// few different sizes: each size gets its place at once, nothing is compared
function SortedBySize(const aItems: TIndexSizeArray): TIndexSizeArray;
var
  I, size, largest, place, count: Integer;
  places: array of Integer; // Where the next item of a size goes
begin
  largest := 0;
  for I := 0 to High(aItems) do
  begin
    size := aItems[I].X + aItems[I].Y;
    largest := Max(largest, size);
  end;

  SetLength(places, largest + 1);
  for I := 0 to High(aItems) do
    Inc(places[aItems[I].X + aItems[I].Y]);

  place := 0;
  for size := largest downto 0 do
  begin
    count := places[size];
    places[size] := place;
    Inc(place, count);
  end;

  SetLength(Result, Length(aItems));
  for I := 0 to High(aItems) do
  begin
    size := aItems[I].X + aItems[I].Y;
    Result[places[size]] := aItems[I];
    Inc(places[size]);
  end;
end;


procedure BinPack(aItems: TIndexSizeArray; aMaxSize: Word; aPad: Byte; var aOut: TBinArray);
var
  I: Integer;
  BinManager: TBinManager;
begin
  Assert(MakePOT(aMaxSize) = aMaxSize);

  //Sort Items by size to improve packing efficiency
  aItems := SortedBySize(aItems);

  //Do the packing
  BinManager := TBinManager.Create(aMaxSize, aMaxSize, aPad);
  try
    for I := 0 to High(aItems) do
      if aItems[I].X * aItems[I].Y <> 0 then
        BinManager.Insert(aItems[I]);

    BinManager.GetAllItems(aOut);
  finally
    BinManager.Free;
  end;
end;


{ TBin }
constructor TBin.Create(const aRect: TBinRect; aPad: Byte; aImageID: Integer; aNotFit: Cardinal);
begin
  inherited Create;

  fRect := aRect; //Our dimensions
  fImageID := aImageID;
  fPad := aPad;
  fNotFit := aNotFit;
  fFreeWidth := aRect.Width;
  fFreeHeight := aRect.Height;
end;


destructor TBin.Destroy;
begin
  if fChild1 <> nil then fChild1.Free;
  if fChild2 <> nil then fChild2.Free;

  inherited;
end;


function TBin.CanFit(const aItem: TIndexItem): Boolean;
begin
  Result := (aItem.X * aItem.Y < fNotFit);
end;


procedure TBin.DidNotFit(const aItem: TIndexItem);
begin
  fNotFit := Min(fNotFit, aItem.X * aItem.Y);
end;


function TBin.Insert(const aItem: TIndexItem): TBin;
begin
  //We can't possibly fit the Item (and our Childs can't either)
  if (aItem.X + fPad*2 > fFreeWidth) or (aItem.Y + fPad*2 > fFreeHeight) then
    Exit(nil);

  //If both childs are nil we can stop recursion and accept the Item
  if (fChild1 = nil) and (fChild2 = nil) then
  begin
    //If we can perfectly fit the Item
    if (fRect.Width = aItem.X + fPad*2) and (fRect.Height = aItem.Y + fPad*2) then
    begin
      fImageID := aItem.ID;
      fFreeWidth := 0;
      fFreeHeight := 0;
      Exit(Self);
    end;

    //Choose axis by which to split (Doc suggest we favor largest free area)
    if (fRect.Width - aItem.X - fPad*2) * fRect.Height > (fRect.Height - aItem.Y - fPad*2) * fRect.Width then
    begin
      //Vertical split
      fChild1 := TBin.Create(BinRect(fRect.X, fRect.Y, aItem.X + fPad*2, fRect.Height), fPad, 0, fNotFit);
      fChild2 := TBin.Create(BinRect(fRect.X + aItem.X + fPad*2, fRect.Y, fRect.Width - aItem.X - fPad*2, fRect.Height), fPad, 0, fNotFit);
    end else
    begin
      //Horizontal split
      fChild1 := TBin.Create(BinRect(fRect.X, fRect.Y, fRect.Width, aItem.Y + fPad*2), fPad, 0, fNotFit);
      fChild2 := TBin.Create(BinRect(fRect.X, fRect.Y + aItem.Y + fPad*2, fRect.Width, fRect.Height - aItem.Y - fPad*2), fPad, 0, fNotFit);
    end;

    //Now let the Child1 handle the Item
    Result := fChild1.Insert(aItem);
  end else
  begin
    //We have both Childs initialized, let them try to accept the Item
    Result := fChild1.Insert(aItem);
    if Result = nil then
      Result := fChild2.Insert(aItem);
  end;

  if Result <> nil then
  begin
    fFreeWidth := Max(fChild1.fFreeWidth, fChild2.fFreeWidth);
    fFreeHeight := Max(fChild1.fFreeHeight, fChild2.fFreeHeight);
  end;
end;


function TBin.Width: Word;
begin
  Result := fRect.Width;
end;


function TBin.Height: Word;
begin
  Result := fRect.Height;
end;


//Recursively go through all Bins and collect Image info
procedure TBin.GetAllItems(var aItems: TKMBinItem; var aCount: Integer);
begin
  if (fChild1 <> nil) and (fChild2 <> nil)  then
  begin
    fChild1.GetAllItems(aItems, aCount);
    fChild2.GetAllItems(aItems, aCount);
  end
  else
    if fImageID <> 0 then
    begin
      aItems.Sprites[aCount].SpriteID := fImageID;
      aItems.Sprites[aCount].OriginX := fRect.X + fPad;
      aItems.Sprites[aCount].OriginY := fRect.Y + fPad;
      Inc(aCount);
    end;
end;


{ TBinManager }
constructor TBinManager.Create(aWidth, aHeight: Word; aPad: Byte);
begin
  inherited Create;

  Assert(aWidth * aHeight > 0);
  fWidth := aWidth;
  fHeight := aHeight;
  fPad := aPad;

  fBins := TList.Create;
end;


destructor TBinManager.Destroy;
var
  I: Integer;
begin
  for I := 0 to fBins.Count - 1 do
    TBin(fBins[I]).Free;

  fBins.Free;
  inherited;
end;


function TBinManager.CreateNew(aWidth: Word; aHeight: Word): TBin;
begin
  Result := TBin.Create(BinRect(0, 0, aWidth, aHeight), fPad, 0, fWidth*fHeight);
  fBins.Add(Result);
end;


procedure TBinManager.Insert(const aItem: TIndexItem);
var
  I: Integer;
  B, res: TBin;
begin
  Inc(fItemCount);

  // Check all Bins (older Bins may still have space for small items)
  for I := 0 to fBins.Count - 1 do
  if TBin(fBins[I]).CanFit(aItem) then
  begin
    //Try to insert into a bin
    B := TBin(fBins[I]).Insert(aItem);
    if B <> nil then
      Exit //aItem fit
    else
      // Update the bin capacity (for future items)
      TBin(fBins[I]).DidNotFit(aItem);
  end;

  // Create new Bin
  if (aItem.X > fWidth) or (aItem.Y > fHeight) then
    // Create new Bin especially for this big item
    B := CreateNew(MakePOT(aItem.X + fPad * 2), MakePOT(aItem.Y + fPad * 2))
  else
    // Use standard Bin size
    B := CreateNew(fWidth, fHeight);

  res := B.Insert(aItem);
  Assert(res <> nil, 'We could not fit the item into a bin, it is now "lost"');
end;


// Write all Bins and images positions into array
procedure TBinManager.GetAllItems(var aOut: TBinArray);
var
  I, count: Integer;
begin
  // Recursively scan all Bins
  SetLength(aOut, fBins.Count);
  for I := 0 to fBins.Count - 1 do
  begin
    SetLength(aOut[I].Sprites, fItemCount);
    count := 0;
    TBin(fBins[I]).GetAllItems(aOut[I], count);
    SetLength(aOut[I].Sprites, count);
    aOut[I].Width := TBin(fBins[I]).Width;
    aOut[I].Height := TBin(fBins[I]).Height;
  end;
end;


end.
