#!/usr/bin/perl
# Writes a random mission script: procedures, functions, loops, arrays, records, texts and calls
# into the game, some of which fail. The same seed gives the same script
# (Docs/WebPort/trials/heavy-scripts.md).
#
#   perl tests/scripts/gen-random.pl <seed> > name.script
#
# Every tick the script works on its global variables, which are part of the game's save, and logs
# a sum over them. Played by two builds, the check logs and the logged lines must be the same.
# Numbers with a fraction are left out: the native build computes some of them in 80 bits (T2.md).
use strict;
use warnings;

my $seed = shift // die "usage: gen-random.pl <seed>\n";
# A generator of its own, so that a seed means the same script with every Perl
my $state = ($seed * 2654435761 + 12345) % 4294967296;
sub rnd { my ($n) = @_; $state = ($state * 1664525 + 1013904223) % 4294967296; return int($state / 65536) % $n; }
sub pick { return $_[rnd(scalar @_)]; }

my @ints  = (map { "gI$_" } 0 .. 4);
my @other = (qw(gB0 gB1), qw(gW0), qw(gS0), qw(gC0)); # Byte, Word, SmallInt, Cardinal
my (@locals, @funcs, @procs, $inProc);
our $loops = 0;

sub index_ { # mostly inside the array, sometimes not
  my ($d) = @_;
  return rnd(8) if rnd(3) == 0;
  my $v = pick(@ints, @locals);
  return rnd(12) ? "($v and 7)" : $v;
}

sub place { # something that holds an Integer
  my ($d) = @_;
  my $k = rnd(12);
  return pick(@ints, @locals) if $k < 6;
  return 'gArr[' . index_($d) . ']' if $k < 8;
  return 'gGrid[' . index_($d) . '][' . index_($d) . ']' if $k < 9;
  return 'gLst[' . index_($d) . ']' if $k < 10;
  return 'gRec.A' if $k < 11;
  return 'gRecs[' . index_($d) . '].A';
}

sub const { return pick(0, 1, 2, 3, 7, 10, 31, 100, 255, 256, 1000, 65535, 65536, 2147483647, '(-1)', '(-2)', '(-128)', '(-1000)'); }

sub int_ {
  my ($d) = @_;
  my $k = rnd($d > 0 ? 24 : 8);
  return const() if $k < 2;
  return place(0) if $k < 7;
  return pick(@other, 'gRec.B', 'gSmall[' . (1 + rnd(5)) . ']') if $k < 8;
  return '(' . int_($d - 1) . ' ' . pick('+', '-', '*', '+', '-') . ' ' . int_($d - 1) . ')' if $k < 14;
  return '(' . int_($d - 1) . ' ' . pick('and', 'or', 'xor') . ' ' . int_($d - 1) . ')' if $k < 16;
  # the divisor is 0 or -1 now and then, through a variable: a constant 0 would not compile
  return '(' . int_($d - 1) . ' ' . pick('div', 'mod') . ' ' . (rnd(6) ? '(' . int_(0) . ' and 15 + 1)' : '(' . place(0) . pick(' and 3)', ' or (-2))')) . ')' if $k < 18;
  return '(' . int_($d - 1) . ' ' . pick('shl', 'shr') . ' ' . rnd(32) . ')' if $k < 19;
  return '(-' . int_($d - 1) . ')' if $k < 20;
  return pick('Length(gLst)', 'Length(gTxt)', 'Ord(gOk)', 'gLst[Length(gLst) - 1]') if $k < 21;
  return pick('States.UnitType(' . int_(0) . ')', 'States.UnitPositionX(gUnit)', 'States.GameTime', 'States.StatUnitCount(' . rnd(5) . ')',
              'States.UnitAt(' . int_(0) . ' and 63, ' . int_(0) . ' and 63)', 'States.MapTileType(' . int_(0) . ', 20)', 'Utils.MaxI(' . int_(0) . ', ' . int_(0) . ')') if $k < 22;
  return @funcs ? pick(@funcs) . '(' . int_($d - 1) . ', ' . int_(0) . ')' : int_($d - 1);
}

sub bool {
  my ($d) = @_;
  my $k = rnd($d > 0 ? 10 : 6);
  return int_($d - 1 < 0 ? 0 : $d - 1) . ' ' . pick('<', '>', '<=', '>=', '=', '<>') . ' ' . int_(0) if $k < 5;
  return 'gOk' if $k < 6;
  return '(' . bool($d - 1) . ') ' . pick('and', 'or', 'xor') . ' (' . bool($d - 1) . ')' if $k < 8;
  return 'not (' . bool($d - 1) . ')' if $k < 9;
  return pick("gTxt = 'a'", "Copy(gTxt, 1, 1) = 'b'", 'States.UnitDead(' . int_(0) . ')', 'gTxt <> gRec.S');
}

sub block { my ($d, $in) = @_; return "begin\n" . join('', map { stmt($d, "$in  ") } 0 .. rnd(4)) . "${in}end"; }

sub stmt {
  my ($d, $in) = @_;
  my $k = rnd($d > 0 ? 34 : 17);
  return $in . place(1) . ' := ' . int_(2) . ";\n" if $k < 8;
  return $in . pick(@other, 'gRec.B', 'gSmall[' . (1 + rnd(5)) . ']') . ' := ' . int_(1) . ";\n" if $k < 10;
  return $in . pick('Inc', 'Dec') . '(' . pick(@ints, @locals) . ");\n" if $k < 11;
  return $in . 'gOk := ' . bool(2) . ";\n" if $k < 12;
  return $in . pick('gTxt := Copy(gTxt, 2, 20) + IntToStr(' . int_(0) . ')', "gTxt := gRec.S + 'a'", "gRec.S := 'b' + Copy(gTxt, 1, 5)", "gTxt := ''") . ";\n" if $k < 13;
  # Only the tick itself replaces a list: in "gLst[1] := F0(...)" the engine settles where to write
  # before the call, so if F0 replaces gLst the value goes to memory already freed, on the PC too
  return $in . pick($inProc ? () : ('SetLength(gLst, ' . (4 + rnd(8)) . ')', 'gCopy := gLst', 'gLst := gCopy'), 'gRecs[' . index_(0) . '] := gRec', 'gRec := gRecs[' . rnd(8) . ']') . ";\n" if $k < 14;
  return @procs ? $in . pick(@procs) . '(' . pick(@ints) . ', ' . int_(1) . ");\n" : stmt($d, $in) if $k < 16;
  return $loops ? $in . 'if ' . bool(1) . ' then ' . pick('Break', 'Continue') . ";\n" : ($inProc && !rnd(3) ? $in . 'if ' . bool(1) . " then Exit;\n" : stmt($d, $in)) if $k < 17;
  return $in . 'if ' . bool(2) . ' then ' . block($d - 1, $in) . (rnd(2) ? ' else ' . block($d - 1, $in) : '') . ";\n" if $k < 24;
  if ($k < 28) { # each depth has a counter of its own
    my $c = "c$d"; local $loops = 1;
    return $in . "for $c := " . pick('0 to ' . (1 + rnd(9)), (1 + rnd(9)) . ' downto 0', '0 to Length(gLst) - 1', '(' . int_(0) . ' and 3) to 6') . ' do ' . block($d - 1, $in) . ";\n" if $k < 26;
    my $w = "w$d";
    return "$in$w := 0;\n${in}while ($w < " . (2 + rnd(9)) . ') and (' . bool(1) . ") do\n${in}begin\n$in  Inc($w);\n" . join('', map { stmt($d - 1, "$in  ") } 0 .. rnd(3)) . "${in}end;\n" if $k < 27;
    return "$in$w := 0;\n${in}repeat\n$in  Inc($w);\n" . join('', map { stmt($d - 1, "$in  ") } 0 .. rnd(3)) . "${in}until ($w > " . (1 + rnd(9)) . ');' . "\n";
  }
  if ($k < 31) {
    my $b = join('', map { stmt($d - 1, "$in  ") } 0 .. rnd(4));
    return "${in}try\n$b${in}except\n$in  Inc(gFail);\n${in}end;\n" if rnd(3);
    return "${in}try\n$b${in}finally\n$in  Inc(gFin);\n${in}end;\n";
  }
  return $in . 'case ' . int_(1) . ' and 7 of' . "\n$in  0: " . block($d - 1, "$in  ") . ";\n$in  1, 2: " . block($d - 1, "$in  ") . ";\n$in  3..5: " . block($d - 1, "$in  ")
    . (rnd(2) ? ";\n$in  else " . block($d - 1, "$in  ") : '') . ";\n${in}end;\n";
}

my $own = '  c1, c2, c3, w1, w2, w3, l0, l1: Integer;';
my $text = '';
for my $n (0 .. 3 + rnd(3)) {
  @locals = qw(l0 l1 aIn);
  $loops = 0; $inProc = 1;
  if (rnd(2)) {
    my $body = join('', map { stmt(2, '  ') } 0 .. 1 + rnd(4));
    $text .= "function F$n(aIn: Integer; aMore: Integer): Integer;\nvar\n$own\nbegin\n  Result := aIn;\n  Dec(gLeft); if gLeft < 0 then Exit;\n${body}  Result := Result xor " . int_(1) . " + aMore;\nend;\n\n";
    push @funcs, "F$n";
  } else {
    push @locals, 'aOut';
    my $body = join('', map { stmt(2, '  ') } 0 .. 2 + rnd(5));
    $text .= "procedure P$n(var aOut: Integer; aIn: Integer);\nvar\n$own\nbegin\n  Dec(gLeft); if gLeft < 0 then Exit;\n$body  Inc(aOut);\nend;\n\n";
    push @procs, "P$n";
  }
}
@locals = qw(l0 l1); $loops = 0; $inProc = 0;
# Most statements of a tick are held in a try of their own, so that an early error does not hide the rest
my $tick = join("", map { rnd(7) ? "  try\n" . stmt(3, "    ") . "  except\n    Inc(gFail);\n  end;\n" : stmt(3, "  ") } 0 .. 11);

print <<"END";
// Written by tests/scripts/gen-random.pl, seed $seed
type
  TRec = record A: Integer; B: Byte; S: AnsiString; end;
var
  gI0, gI1, gI2, gI3, gI4, gFail, gFin, gSum, gUnit, gDone, gLeft: Integer;
  gB0, gB1: Byte; gW0: Word; gS0: SmallInt; gC0: Cardinal; gOk: Boolean; gTxt: AnsiString;
  gArr: array[0..7] of Integer; gSmall: array[1..5] of Byte; gGrid: array[0..7] of array[0..7] of Integer;
  gLst, gCopy: array of Integer; gRec: TRec; gRecs: array[0..7] of TRec;

$text
procedure OnMissionStart;
var a: array of Integer;
begin
  Actions.LogLinesMaxCnt(100000);
  SetLength(gLst, 8); SetLength(gCopy, 5);
  a := States.PlayerGetAllUnits(1);
  gUnit := a[0]; gI0 := 5; gI1 := 77; gI2 := -3; gTxt := 'start';
end;

procedure Work;
var
$own
begin
$tick
end;

procedure OnTick;
var i: Integer;
begin
  gLeft := 400; // calls of the functions above that do something
  if States.GameTime mod 3 = 0 then
    Work // an error ends the tick here
  else
    try Work; Inc(gDone); except Inc(gFail); end;
  if Length(gTxt) > 100 then gTxt := '';
  gSum := gI0 xor gI1 + gI2 * 3 - gI3 xor gI4 + gB0 + gB1 * 7 + gW0 - gS0;
  for i := 0 to 7 do gSum := gSum * 31 + gArr[i] xor gGrid[i][7 - i] + gRecs[i].A;
  Actions.Log('RND ' + IntToStr(gSum) + ' ' + IntToStr(gDone) + ' ' + IntToStr(gFail) + ' ' + IntToStr(gFin) + ' ' + gTxt);
end;
END
