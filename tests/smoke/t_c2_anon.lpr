{$IFDEF CPUWASM32}library{$ELSE}program{$ENDIF} t_c2_anon;
{ T1c: anonymous procedures and function references, with the mode switches named explicitly. }
{$mode delphi}{$H+}
{$modeswitch anonymousfunctions}
{$modeswitch functionreferences}

uses
  SysUtils, smoke_common;

{$I t_anon_body.inc}
