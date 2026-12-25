#!/usr/bin/perl
# Generates a mission script that calls every script function the game registers once, with
# representative arguments, and logs each result (floats as thousandths) (trial T4, Docs/WebPort/trials/T4.md).
#
#   perl tests/scriptapi/gen-probe.pl [--wrong] src/scripting/KM_Scripting.pas > ApiProbe.script
#
# The functions and their types are read from the RegisterMethodCheck calls of KM_Scripting.pas,
# in its three class blocks (States, Actions, Utils). Every call sits in its own try..except, so
# one failing call does not stop the rest, and logs one line: "API <Class>.<Name>: <result>".
# Played natively and as WebAssembly, the two game logs must hold the same lines.
#
# Read-only States and Utils come first, then Actions, the ones that end the game or remove
# players last. Arguments are chosen by type and, for integers, by parameter name: a hand is 1
# (an AI player), coordinates are 30, a unit, house or group ID is one that player owns.
#
# With --wrong it calls everything in seven rounds with arguments that make no sense: units, houses,
# groups, players, places and counts that do not exist, empty arrays, texts that do not fit the values
# given with them; in two rounds the unit, house, group and player exist and the rest is wrong.
use strict;
use warnings;

my $wrong = @ARGV && $ARGV[0] eq '--wrong' && shift;
my $src = do { local $/; <> };
$src =~ s/\r//g;

my (@decls, $class);
while ($src =~ /AddClassN\(nil, AnsiString\(f(States|Actions|Utils)\.ClassName\)\)|RegisterMethodCheck\(c,\s*((?:'[^']*'\s*\+?\s*)+)\)/g) {
  if (defined $1) { $class = $1; next; }
  my $d = $2;
  $d =~ s/'\s*\+\s*'//g;
  $d =~ s/^\s*'|'\s*$//g;
  $d =~ s/\s+/ /g;
  push @decls, [$class, $d];
}
die "no declarations found\n" unless @decls;

# Number of values of each enumeration, from its AddTypeS declaration (the script language has no
# Low and High of an enumeration type)
my %enumCount;
while ($src =~ /AddTypeS\('(\w+)',\s*((?:'[^']*'\s*\+?\s*)+)\)/g) {
  my ($name, $def) = ($1, $2);
  $def =~ s/'\s*\+\s*'//g;
  $def =~ s/^\s*'|'\s*$//g;
  $enumCount{$name} = scalar(split /,/, $1) if $def =~ /^\s*\((.*)\)\s*$/s;
}
die "TKMHouseType not found\n" unless $enumCount{TKMHouseType};

my %enumValue = (
  TKMWareType => 'wtStone', TKMHouseType => 'htStore', TKMUnitType => 'utSerf',
  TKMGroupType => 'gtMelee', TKMDirection => 'dirS', TKMTerrainKind => 'tkGrass',
  TKMWoodcutterMode => 'wmChop', TKMTileOverlay => 'toNone', TKMTerrainPassability => 'tpWalk',
  TKMFieldType => 'ftRoad', TKMDeliveryMode => 'dmDelivery', TKMAIRepairMode => 'rmRepairAlways',
  TKMArmyType => 'atLeather', TKMFont => 'fntGame', TKMAudioFormat => 'afWav',
  TKMHandHouseLock => 'hlDefault', TKMGroupOrder => 'goWalkTo', TKMMissionDifficulty => 'mdNormal',
  TKMFlipAxis => 'faHorizontal', TKMAIAttackType => 'aatOnce', TKMAIAttackTarget => 'attClosestUnit',
  TKMAIDefencePosType => 'dtFrontLine', TKMTileMaskKind => 'mkSoft1',
);
my %setValue = (
  TByteSet => '[1, 2]', TKMUnitTypeSet => '[utSerf]', TKMHouseTypeSet => '[htStore]',
  TKMWareTypeSet => '[wtStone]', TKMGroupTypeSet => '[gtMelee]', TKMMissionDifficultySet => '[mdNormal]',
);
my %openArray = (
  'array of Integer' => '[1, 2, 3]', 'array of Single' => '[1.5, 2.5]',
  'array of String' => "['a', 'b']", 'array of Boolean' => '[True, False]',
  'array of const' => "[1, 'x']", 'array of TKMTerrainKind' => '[tkGrass]',
  'array of TKMTerrainTileBrief' => 'xTB',
);
# Variables passed for types that have no literal, and how a value of each type is logged
my %varFor = (TKMPoint => 'xPt', TIntegerArray => 'xIA', TAnsiStringArray => 'xSA',
              TKMAIAttackInfo => 'xAI', TKMDefencePositionInfo => 'xDP');

sub intArg {
  my ($name) = @_;
  return '100000' if $name =~ /LogLines/i; # Actions.LogLinesMaxCnt: keep the log going
  return 'xUnit' if $name =~ /Unit(ID|UID)?$/i && $name !~ /Type|Count/i;
  return 'xHouse' if $name =~ /House(ID|UID)?$/i && $name !~ /Type|Count/i;
  return 'xGroup' if $name =~ /Group(ID|UID)?$/i && $name !~ /Type|Count/i;
  if ($wrong) {
    return 'xHand' if $name =~ /Hand|Player|Owner/i;
    return 'xFew' if $name =~ /Radius|Range|Distance|Count|Amount|Num|Qty|Quantity|Men|Columns|Tick|Time|Duration|Delay|Seconds/i;
    return 'xBad';
  }
  return '1' if $name =~ /Hand|Player|Owner/i;
  return '30' if $name =~ /^a?[XY]\d?$|Left|Right|Top|Bottom|^a?(Loc|Pos)[XY]/i;
  return '5' if $name =~ /Radius|Range|Distance|Width|Height|Size/i;
  return '2' if $name =~ /Count|Amount|Num|Qty|Quantity|Men|Columns/i;
  return '0' if $name =~ /Index|Idx|ID$|Order|Num$/i;
  return '10' if $name =~ /Tick|Time|Duration|Delay|Seconds/i;
  return '1';
}

sub argFor {
  my ($name, $type) = @_;
  my $t = lc $type;
  return $openArray{$type} if exists $openArray{$type};
  return intArg($name) if $t =~ /^(integer|byte|shortint|cardinal|word|smallint)$/;
  return 'True' if $t eq 'boolean';
  return '1.5' if $t =~ /^(single|double|extended|real)$/;
  return "'probe'" if $t =~ /^(string|ansistring|unicodestring|widestring)$/ && $name !~ /Format|Text|Msg/i;
  return "'probe %s %d %s'" if $wrong && $t =~ /string$/;
  return "'probe %d %s'" if $t =~ /string$/;
  return $enumValue{$type} if exists $enumValue{$type};
  return $setValue{$type} if exists $setValue{$type};
  return $openArray{$type} if exists $openArray{$type};
  return $varFor{$type} if exists $varFor{$type};
  die "no argument for $name: $type\n";
}

sub logExpr {
  my ($type, $v) = @_;
  my $t = lc $type;
  return "IntToStr($v)" if $t =~ /^(integer|byte|shortint|cardinal|word|smallint)$/;
  return "B2S($v)" if $t eq 'boolean';
  return "IntToStr(Round($v * 1000))" if $t =~ /^(single|double|extended|real)$/;
  return $v if $t =~ /string$/;
  return "IntToStr(Ord($v))" if exists $enumValue{$type} || $type =~ /^TKM(AIAttackType|AIAttackTarget)$/;
  return "IntToStr($v.X) + ',' + IntToStr($v.Y)" if $type eq 'TKMPoint';
  return "IA2S($v)" if $type eq 'TIntegerArray';
  return "SA2S($v)" if $type eq 'TAnsiStringArray';
  return "HTS2S($v)" if $type eq 'TKMHouseTypeSet';
  return "MDS2S($v)" if $type eq 'TKMMissionDifficultySet';
  return "IntToStr($v.UID) + ',' + IntToStr($v.X) + ',' + IntToStr($v.Y) + ',' + IntToStr($v.Radius) + ',' + IntToStr($v.GroupID) + ',' + IntToStr(Ord($v.Dir)) + ',' + IntToStr(Ord($v.GroupType)) + ',' + IntToStr(Ord($v.PositionType))" if $type eq 'TKMDefencePositionInfo';
  return "IntToStr($v.UID) + ',' + IntToStr($v.TotalMen)" if $type eq 'TKMAIAttackInfo';
  die "no way to log a $type\n";
}

# Calls that end the game or take players out go last
my $last = qr/^(PlayerDefeat|PlayerWin|GroupKillAll|UnitKill|HouseDestroy|PlayerShareBeacon|CinematicStart|CinematicEnd|PlayerTradeAllowed|GameSpeed)/;
my @order = ((grep { $_->[0] eq 'States' } @decls), (grep { $_->[0] eq 'Utils' } @decls),
             (grep { $_->[0] eq 'Actions' && $_->[1] !~ /^\w+ +$last/ } @decls),
             (grep { $_->[0] eq 'Actions' && $_->[1] =~ /^\w+ +$last/ } @decls));

my (@globals, @body);
my $n = 0;
for my $d (@order) {
  my ($cls, $decl) = @$d;
  $decl =~ /^(function|procedure)\s+(\w+)\s*(?:\((.*)\))?\s*(?::\s*(\w+))?\s*$/ or die "cannot parse: $decl\n";
  my ($kind, $name, $params, $result) = ($1, $2, $3 // '', $4);
  $n++;
  my (@args, @after, @before);
  for my $group (split /;/, $params) {
    next unless $group =~ /\S/;
    $group =~ /^\s*(?:(const|var|out)\s+)?(.+?)\s*:\s*(.+?)\s*$/ or die "cannot parse parameter group '$group' of $name\n";
    my ($mode, $names, $type) = ($1 // '', $2, $3);
    for my $pn (split /\s*,\s*/, $names) {
      if ($mode eq 'var' || $mode eq 'out') {
        my $v = "V${n}_$pn";
        push @globals, "  $v: $type;";
        my $init = argFor($pn, $type);
        push @before, "    $v := $init;" unless $init eq $v || exists $varFor{$type};
        push @before, "    $v := $varFor{$type};" if exists $varFor{$type};
        push @args, $v;
        push @after, "' $pn=' + " . logExpr($type, $v);
      } else {
        # Utils.MoveString moves Count bytes of the string variables themselves, not of their
        # characters (System.Move(Source, Destination, Count)): any count above 0 corrupts the pointer
        push @args, ($name eq 'MoveString' && $pn eq 'Count') ? '0' : argFor($pn, $type);
      }
    }
  }
  my $call = "$cls.$name" . (@args ? '(' . join(', ', @args) . ')' : '');
  my $label = "API $cls.$name";
  my $text;
  if ($kind eq 'function') {
    my $r = "R${n}";
    push @globals, "  $r: $result;";
    $text = "    $r := $call;\n    Actions.Log('$label: ' + " . logExpr($result, $r) . (@after ? ' + ' . join(' + ', @after) : '') . ");\n";
  } else {
    $text = "    $call;\n    Actions.Log('$label: done'" . (@after ? ' + ' . join(' + ', @after) : '') . ");\n";
  }
  push @body, "  try\n" . join('', map { "$_\n" } @before) . $text . "  except\n    Actions.Log('$label: exception');\n  end;\n";
}

# A round with aIds = 0 takes a unit, a house and a group of the player; others pass aIds itself
my ($hand, $some, $none) = $wrong ? ('xHand', '(aIds = 0) and ', 'aIds') : ('1', '', '-1');
my $lists = "  xPt.X := 30;\n  xPt.Y := 30;\n  SetLength(xIA, 3);\n  xIA[0] := 1; xIA[1] := 2; xIA[2] := 3;\n  SetLength(xSA, 2);\n  xSA[0] := 'a'; xSA[1] := 'b';";
my $rounds = !$wrong ? '' : <<'EOR';

procedure OnMissionStart;
begin
  CallAll(-1, -1, -1, -1);
  CallAll(999999, 200, 999999, 0);
  CallAll(2147483647, 2147483647, 2147483647, 2);
  CallAll(-2147483647 - 1, -2147483647 - 1, -2147483647 - 1, 1000);
  CallAll(0, 1, -1, -1);
  CallAll(0, 2, 999999, 1000);
  CallAll(0, 0, 0, 0);
end;
EOR

print <<"EOF";
// Generated by tests/scriptapi/gen-probe.pl from src/scripting/KM_Scripting.pas: every script
// function called once (trial T4). Do not edit by hand.
var
  xUnit, xHouse, xGroup: Integer;
  xPt: TKMPoint;
  xIA: TIntegerArray;
  xSA: TAnsiStringArray;
  xTB: array of TKMTerrainTileBrief;
  xAI: TKMAIAttackInfo;
  xDP: TKMDefencePositionInfo;

function B2S(aValue: Boolean): AnsiString;
begin
  if aValue then Result := 'T' else Result := 'F';
end;

function IA2S(aArr: TIntegerArray): AnsiString;
var I: Integer;
begin
  Result := IntToStr(Length(aArr)) + ':';
  for I := 0 to Length(aArr) - 1 do
    Result := Result + ' ' + IntToStr(aArr[I]);
end;

function SA2S(aArr: TAnsiStringArray): AnsiString;
var I: Integer;
begin
  Result := IntToStr(Length(aArr)) + ':';
  for I := 0 to Length(aArr) - 1 do
    Result := Result + ' ' + aArr[I];
end;

function HTS2S(aSet: TKMHouseTypeSet): AnsiString;
var I: Integer;
begin
  Result := '';
  for I := 0 to $enumCount{TKMHouseType} - 1 do
    if TKMHouseType(I) in aSet then Result := Result + ' ' + IntToStr(I);
end;

function MDS2S(aSet: TKMMissionDifficultySet): AnsiString;
var I: Integer;
begin
  Result := '';
  for I := 0 to $enumCount{TKMMissionDifficulty} - 1 do
    if TKMMissionDifficulty(I) in aSet then Result := Result + ' ' + IntToStr(I);
end;

@{[$wrong ? 'procedure CallAll(aIds, xHand, xBad, xFew: Integer);' : 'procedure OnMissionStart;']}
var
  arr: TIntegerArray;
// Results and var parameters are locals: the game saves global variables and refuses types it
// cannot save, such as Extended
@{[join("\n", @globals)]}
begin
  Actions.LogLinesMaxCnt(100000);
  arr := States.PlayerGetAllUnits($hand);
  if $some(Length(arr) > 0) then xUnit := arr[0] else xUnit := $none;
  arr := States.PlayerGetAllHouses($hand);
  if $some(Length(arr) > 0) then xHouse := arr[0] else xHouse := $none;
  arr := States.PlayerGetAllGroups($hand);
  if $some(Length(arr) > 0) then xGroup := arr[0] else xGroup := $none;
  Actions.Log('API ids: ' + IntToStr(xUnit) + ' ' + IntToStr(xHouse) + ' ' + IntToStr(xGroup));
@{[$wrong ? '  xPt.X := xBad; xPt.Y := xBad; SetLength(xIA, 0); SetLength(xSA, 0);' : $lists]}
  SetLength(xTB, 1);
  xTB[0].X := 30; xTB[0].Y := 30; xTB[0].Terrain := 0; xTB[0].Rotation := 0; xTB[0].Height := 30; xTB[0].Obj := 255;
  xTB[0].UpdateTerrain := True; xTB[0].UpdateRotation := False; xTB[0].UpdateHeight := False; xTB[0].UpdateObject := False;
  xAI.UID := 0; xAI.AttackType := aatOnce; xAI.HasOccured := False; xAI.Delay := 0; xAI.TotalMen := 5;
  xAI.MeleeGroupCount := 1; xAI.AntiHorseGroupCount := 0; xAI.RangedGroupCount := 0; xAI.MountedGroupCount := 0;
  xAI.RandomGroups := False; xAI.Target := attClosestUnit; xAI.CustomPosition := xPt;
  xDP.UID := 0; xDP.X := 30; xDP.Y := 30; xDP.Radius := 5; xDP.GroupID := 0; xDP.Dir := dirS;
  xDP.GroupType := gtMelee; xDP.PositionType := dtFrontLine;
@{[$wrong ? "  xTB[0].X := xBad; xTB[0].Y := xBad; xTB[0].Terrain := xBad; xAI.TotalMen := xFew; xDP.X := xBad; xDP.Y := xBad; xDP.Radius := xFew;\n" : '']}
@{[join("\n", @body)]}
  Actions.Log('API end: $n functions');
end;
$rounds
EOF
