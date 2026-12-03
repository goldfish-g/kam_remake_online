unit KM_FormLogistics;
{ Web replacement for the desktop logistics debug form (src/forms/KM_FormLogistics.pas).
  The game reaches it only through the global FormLogistics, always after checking it is
  assigned. Here it never is, so every one of those code paths stays off, exactly as in the
  desktop game while the form is closed. The class keeps the members those paths name. }
{$I KaM_Remake.inc}
interface

type
  TFormLogistics = class
  public
    procedure VSTUpdate;
    procedure UpdateView(aHandsCnt: Integer; aCheckAll: Boolean);
    function IsEnabled: Boolean;
    procedure Clear;
  end;

var
  FormLogistics: TFormLogistics; // stays nil in the web build

implementation

procedure TFormLogistics.VSTUpdate; begin end;
procedure TFormLogistics.UpdateView(aHandsCnt: Integer; aCheckAll: Boolean); begin end;
function TFormLogistics.IsEnabled: Boolean; begin Result := False; end;
procedure TFormLogistics.Clear; begin end;

end.
