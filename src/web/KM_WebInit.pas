unit KM_WebInit;
{ First unit of every web-port program (Docs/WebPort/DESIGN.md 2, "Strings").

  The game's strings are UnicodeString under Delphi and AnsiString under Free Pascal, so
  conversions between the two happen all over the code. Without a Unicode manager they lose
  every non-ASCII character (trial T1). This unit installs Free Pascal's own manager and makes
  UTF-8 the code page for Ansi strings and for file names (both of Free Pascal's file-system code
  pages), before any other unit initialises.

  The manager compares strings through a collation table, and without one every locale-aware
  comparison failed with "Widestring manager not available": AnsiCompareText, AnsiSameText,
  TStringList.IndexOf and Sort (case-insensitive by default), among others. Script includes hit
  it first (trial T2). The Unicode root collation (DUCET) serves; it is close to the Windows
  sort order the desktop build gets from the system, and the same on every target.

  It also masks every floating-point exception. The desktop build does that with
  Set8087CW($133F) before each tick, and game code relies on it: the navigation mesh generator
  divides by zero and expects infinity (KM_NavMeshGenerator.FilterEdges). Set8087CW reaches only
  the x87 unit, which 32-bit Delphi computes with; Free Pascal on x86-64 computes Single and
  Double in SSE, which has a mask of its own. WebAssembly arithmetic never traps. }
{$MODE Delphi}

interface

implementation

uses
  fpwidestring, unicodeducet, Math;

initialization
  SetMultiByteConversionCodePage(CP_UTF8);
  SetMultiByteRTLFileSystemCodePage(CP_UTF8);
  // Unicode file names are converted with this one. On WebAssembly it is single-byte by default,
  // so a non-ASCII character in a path became '?' and the file was not found (trial T4)
  SetMultiByteFileSystemCodePage(CP_UTF8);
  SetActiveCollation('DUCET');
  SetExceptionMask([exInvalidOp, exDenormalized, exZeroDivide, exOverflow, exUnderflow, exPrecision]);

end.
