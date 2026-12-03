{ Web build of KM_DevPerfLog (Docs/WebPort/DESIGN.md 1.4).
  The performance logger exists only in DBG_PERFLOG builds (gPerfLogs below), and its desktop
  implementation is built around an LCL form (KM_DevPerfLogForm). The web build never defines
  DBG_PERFLOG, so it keeps the class's public members, for the units that name it, and gives
  them empty bodies. }

interface
uses
  Classes, SysUtils,
  KM_CommonTypes,
  KM_DevPerfLogSingle, KM_DevPerfLogStack, KM_DevPerfLogTypes;


type
  // Collection of PerfLoggers
  TKMPerfLogs = class
  private
    function GetItem(aSection: TPerfSectionDev): TKMPerfLogSingle;
    function GetStackCPU: TKMPerfLogStackCPU;
    function GetStackGFX: TKMPerfLogStackGFX;
    procedure SetOnFormChanged(const aValue: TKMEvent);
  public
    Enabled: Boolean;
    Scale: Integer;
    Smoothing: Boolean;
    ClearOnGameStart: Boolean; // Clear all graphs for every game
    SaveOnExit: Boolean;

    constructor Create(aSections: TPerfSectionSet; aHighPrecision: Boolean);

    property Items[aSection: TPerfSectionDev]: TKMPerfLogSingle read GetItem; default;
    property StackCPU: TKMPerfLogStackCPU read GetStackCPU;
    property StackGFX: TKMPerfLogStackGFX read GetStackGFX;

    procedure SectionEnter(aSection: TPerfSectionDev); overload;
    procedure SectionLeave(aSection: TPerfSectionDev);

    procedure SectionAddValue(aSection: TPerfSectionDev; aValue: Int64; aTick: Integer; aTagS: string = '');

    procedure GameCreated;

    procedure Clear;

    procedure Render(aLeft, aWidth, aHeight: Integer);
    procedure SaveToFile(const aFilename: string; aSaveThreshold: Integer = 10);

    procedure ShowForm(aContainer: TObject);
    property OnFormChanged: TKMEvent write SetOnFormChanged;
    function FormHeight: Integer;

    procedure TickBegin(aTick: Integer);
    procedure TickEnd;
  end;


{$IFDEF DBG_PERFLOG}
var
  gPerfLogs: TKMPerfLogs;
{$ENDIF}


implementation

constructor TKMPerfLogs.Create(aSections: TPerfSectionSet; aHighPrecision: Boolean);
begin
  inherited Create;
end;

function TKMPerfLogs.GetItem(aSection: TPerfSectionDev): TKMPerfLogSingle; begin Result := nil; end;
function TKMPerfLogs.GetStackCPU: TKMPerfLogStackCPU; begin Result := nil; end;
function TKMPerfLogs.GetStackGFX: TKMPerfLogStackGFX; begin Result := nil; end;
procedure TKMPerfLogs.SetOnFormChanged(const aValue: TKMEvent); begin end;
procedure TKMPerfLogs.SectionEnter(aSection: TPerfSectionDev); begin end;
procedure TKMPerfLogs.SectionLeave(aSection: TPerfSectionDev); begin end;
procedure TKMPerfLogs.SectionAddValue(aSection: TPerfSectionDev; aValue: Int64; aTick: Integer; aTagS: string = ''); begin end;
procedure TKMPerfLogs.GameCreated; begin end;
procedure TKMPerfLogs.Clear; begin end;
procedure TKMPerfLogs.Render(aLeft, aWidth, aHeight: Integer); begin end;
procedure TKMPerfLogs.SaveToFile(const aFilename: string; aSaveThreshold: Integer = 10); begin end;
procedure TKMPerfLogs.ShowForm(aContainer: TObject); begin end;
function TKMPerfLogs.FormHeight: Integer; begin Result := 0; end;
procedure TKMPerfLogs.TickBegin(aTick: Integer); begin end;
procedure TKMPerfLogs.TickEnd; begin end;

