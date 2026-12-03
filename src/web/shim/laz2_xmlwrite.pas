unit laz2_XMLWrite;
{ Stand-in for Lazarus' laz2_XMLWrite (Docs/WebPort/DESIGN.md 2). Used by: KM_IoXML. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, DOM;

procedure WriteXMLFile(ADoc: TXMLDocument; const AFileName: string); overload;
procedure WriteXMLFile(ADoc: TXMLDocument; AStream: TStream); overload;

implementation

uses
  XMLWrite;

procedure WriteXMLFile(ADoc: TXMLDocument; const AFileName: string);
begin
  XMLWrite.WriteXMLFile(ADoc, AFileName);
end;

procedure WriteXMLFile(ADoc: TXMLDocument; AStream: TStream);
begin
  XMLWrite.WriteXMLFile(ADoc, AStream);
end;

end.
