unit laz2_DOM;
{ Stand-in for Lazarus' laz2_DOM (Docs/WebPort/DESIGN.md 2).
  Used by: KM_IoXML. laz2_DOM is Lazarus' copy of Free Pascal's fcl-xml DOM; the types here
  are Free Pascal's own. One difference: DOMString is UnicodeString here and UTF-8 string in
  Lazarus. KM_IoXML converts implicitly, which the Unicode manager handles. }
{$MODE Delphi}{$H+}

interface

uses
  DOM;

type
  DOMString = DOM.DOMString;
  TDOMNode = DOM.TDOMNode;
  TDOMNodeList = DOM.TDOMNodeList;
  TDOMNamedNodeMap = DOM.TDOMNamedNodeMap;
  TDOMAttr = DOM.TDOMAttr;
  TDOMElement = DOM.TDOMElement;
  TDOMText = DOM.TDOMText;
  TXMLDocument = DOM.TXMLDocument;

const
  ELEMENT_NODE = DOM.ELEMENT_NODE;

implementation

end.
