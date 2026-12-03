unit lconvencoding;
{ Stand-in for LazUtils' LConvEncoding (Docs/WebPort/DESIGN.md 2).
  Used by: KM_FileIO (ReadTextU), KM_ResTexts, KM_ResFontsEdit.

  Converts between code pages with Free Pascal's own tables (unit cpall) and the Unicode
  manager installed by KM_WebInit. The shipped locale files carry a UTF-8 BOM and never
  reach this; texts inside maps and campaigns may be in a single-byte code page. }
{$MODE Delphi}{$H+}

interface

const
  EncodingUTF8 = 'utf8';

function ConvertEncoding(const s, FromEncoding, ToEncoding: string): string;

implementation

uses
  SysUtils, cpall;


function CodePageOf(const aEncoding: string): TSystemCodePage;
var
  e: string;
begin
  e := LowerCase(aEncoding);
  if (e = 'utf8') or (e = 'utf-8') then
    Exit(CP_UTF8);
  if Copy(e, 1, 2) = 'cp' then
    Exit(StrToInt(Copy(e, 3, MaxInt)));
  raise EConvertError.CreateFmt('ConvertEncoding: unknown encoding "%s"', [aEncoding]);
end;


function ConvertEncoding(const s, FromEncoding, ToEncoding: string): string;
var
  fromCP, toCP: TSystemCodePage;
  bytes: RawByteString;
  text: UnicodeString;
begin
  fromCP := CodePageOf(FromEncoding);
  toCP := CodePageOf(ToEncoding);
  if fromCP = toCP then
    Exit(s);

  bytes := s;
  SetCodePage(bytes, fromCP, False); // relabel the bytes, do not convert them
  text := UnicodeString(bytes);       // decode with the source code page

  bytes := UTF8Encode(text);
  if toCP <> CP_UTF8 then
    SetCodePage(bytes, toCP, True);   // re-encode
  SetCodePage(bytes, CP_ACP, False);  // the result is plain bytes, as in LazUtils
  Result := bytes;
end;

end.
