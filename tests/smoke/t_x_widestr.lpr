{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_x_widestr;
{ T1c: String conversion with the pure-Pascal Unicode manager (unit fpwidestring) and UTF-8 as the Ansi code page. }
{$mode delphi}{$H+}

uses
  SysUtils, Classes, fpwidestring, smoke_common;

procedure TestIt;
var
  U, U2: UnicodeString;
  A: AnsiString;
begin
  SetMultiByteConversionCodePage(CP_UTF8);
  SetMultiByteRTLFileSystemCodePage(CP_UTF8);
  U := 'h';
  U := U + WideChar($00E9) + WideChar($4E2D);
  A := AnsiString(U);
  U2 := UnicodeString(A);
  Check('x.widestring.implicit-unicode-roundtrip', U2 = U, 'ansi length ' + IntToStr(Length(A)) + ', codepage ' + IntToStr(DefaultSystemCodePage));
  U2 := WideUpperCase(U);
  Check('x.widestring.uppercase-non-ascii', Ord(U2[2]) = 201, 'second char code ' + IntToStr(Ord(U2[2])));
end;

{$I t_exports.inc}
{$IFDEF CPUWASM32}
exports
  smoke_count, smoke_run;
{$ENDIF}

begin
  RegisterTest('x.widestr', TestIt);
  {$IFNDEF CPUWASM32}SmokeRunAllNative;{$ENDIF}
end.
