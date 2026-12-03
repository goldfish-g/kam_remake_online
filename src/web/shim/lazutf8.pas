unit LazUTF8;
{ Stand-in for LazUtils' LazUTF8 (Docs/WebPort/DESIGN.md 2).
  Used by: KM_FileIO, KM_ResTexts. }
{$MODE Delphi}{$H+}

interface

function UTF8ToUTF16(const s: RawByteString): UnicodeString;
function UTF16ToUTF8(const s: UnicodeString): RawByteString;

implementation

function UTF8ToUTF16(const s: RawByteString): UnicodeString;
begin
  Result := UTF8Decode(s);
end;

function UTF16ToUTF8(const s: UnicodeString): RawByteString;
begin
  Result := UTF8Encode(s);
end;

end.
