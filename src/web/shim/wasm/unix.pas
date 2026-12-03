unit Unix;
{ Stand-in for Free Pascal's Unix unit on WebAssembly (Docs/WebPort/DESIGN.md 1.2 and 2).
  Used by: KM_CommonUtils (UTCToLocal), KM_UtilsExt. Only on the WebAssembly unit path.

  Tzseconds is the local time zone's offset from UTC. WASI does not report one, so it is 0 and
  times show as UTC until the browser host passes the offset in (work package P5). }
{$MODE Delphi}{$H+}

interface

var
  Tzseconds: Int64 = 0;

implementation

end.
