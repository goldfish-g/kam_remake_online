unit laz2_XMLRead;
{ Stand-in for Lazarus' laz2_XMLRead (Docs/WebPort/DESIGN.md 2). Used by: KM_IoXML. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, DOM;

procedure ReadXMLFile(out ADoc: TXMLDocument; const AFilename: string); overload;
procedure ReadXMLFile(out ADoc: TXMLDocument; AStream: TStream); overload;

implementation

uses
  XMLRead;

procedure ReadXMLFile(out ADoc: TXMLDocument; const AFilename: string);
begin
  XMLRead.ReadXMLFile(ADoc, AFilename);
end;

procedure ReadXMLFile(out ADoc: TXMLDocument; AStream: TStream);
begin
  XMLRead.ReadXMLFile(ADoc, AStream);
end;

end.
