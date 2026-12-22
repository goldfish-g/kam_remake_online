unit Dialogs;
{ Stand-in for the LCL's Dialogs (Docs/WebPort/DESIGN.md 2 and 18).
  Nothing here blocks. A message goes to OnMessageDlg, which the platform layer sets; until
  then it is written to standard error and the answer is the safest button offered.
  A question whose answer matters is asked with AskQuestion instead: the answer arrives later,
  through a callback, once the player has chosen (OnAskQuestion, set by the platform layer);
  with nobody to ask, at once with the safest button. }
{$MODE Delphi}{$H+}

interface

uses
  Classes, Controls;

type
  TMsgDlgType = (mtWarning, mtError, mtInformation, mtConfirmation, mtCustom);
  TMsgDlgBtn = (mbYes, mbNo, mbOK, mbCancel, mbAbort, mbRetry, mbIgnore, mbAll, mbNoToAll, mbYesToAll, mbHelp, mbClose);
  TMsgDlgButtons = set of TMsgDlgBtn;

  TMessageDlgHandler = function(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons): TModalResult;
  // The answer to a question: the chosen button's modal result (mrYes ...)
  TQuestionAnswer = procedure(aAnswer: Integer) of object;
  TAskQuestionHandler = procedure(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aOnAnswer: TQuestionAnswer);

  // File dialogs have no web equivalent; Execute reports that nothing was chosen
  TCommonFileDialog = class(TComponent)
  private
    fFileName, fFilter, fInitialDir, fTitle, fDefaultExt: string;
  public
    function Execute: Boolean;
    property FileName: string read fFileName write fFileName;
    property Filter: string read fFilter write fFilter;
    property InitialDir: string read fInitialDir write fInitialDir;
    property Title: string read fTitle write fTitle;
    property DefaultExt: string read fDefaultExt write fDefaultExt;
  end;
  TOpenDialog = class(TCommonFileDialog);
  TSaveDialog = class(TCommonFileDialog);

var
  OnMessageDlg: TMessageDlgHandler;
  OnAskQuestion: TAskQuestionHandler;

function MessageDlg(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aHelpCtx: Longint): TModalResult;
procedure ShowMessage(const aMsg: string);
procedure AskQuestion(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aOnAnswer: TQuestionAnswer);
// The answer that changes least, given when nobody is asked
function SafestAnswer(aButtons: TMsgDlgButtons): TModalResult;

implementation

uses
  SysUtils;


function TCommonFileDialog.Execute: Boolean;
begin
  Result := False;
end;


function SafestAnswer(aButtons: TMsgDlgButtons): TModalResult;
begin
  if mbOK in aButtons then Exit(mrOK);
  if mbCancel in aButtons then Exit(mrCancel);
  if mbNo in aButtons then Exit(mrNo);
  Result := mrNone;
end;


function DefaultHandler(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons): TModalResult;
begin
  WriteLn(StdErr, 'Dialog: ', aMsg);
  Result := SafestAnswer(aButtons);
end;


function MessageDlg(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aHelpCtx: Longint): TModalResult;
begin
  if Assigned(OnMessageDlg) then
    Result := OnMessageDlg(aMsg, aDlgType, aButtons)
  else
    Result := DefaultHandler(aMsg, aDlgType, aButtons);
end;


procedure ShowMessage(const aMsg: string);
begin
  MessageDlg(aMsg, mtInformation, [mbOK], 0);
end;


procedure AskQuestion(const aMsg: string; aDlgType: TMsgDlgType; aButtons: TMsgDlgButtons; aOnAnswer: TQuestionAnswer);
begin
  if Assigned(OnAskQuestion) then
    OnAskQuestion(aMsg, aDlgType, aButtons, aOnAnswer)
  else
    aOnAnswer(DefaultHandler(aMsg, aDlgType, aButtons));
end;

end.
