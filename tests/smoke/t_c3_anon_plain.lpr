{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c3_anon_plain;
{ T1c: the same code with no mode switches. If this compiles, Delphi mode already enables them. }
{$mode delphi}{$H+}

uses
  SysUtils, smoke_common;

{$I t_anon_body.inc}
