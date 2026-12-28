#!/usr/bin/perl
# Shows what a unit's routines have become after it was split up, joined or tidied (Docs/WebPort/UPSTREAM-MERGE.md):
# which are gone, new or changed, whatever unit they are in now.
#
#   tools/compare-units.pl <old unit> [<old unit>...] -- <new unit> [<new unit>...]
#
# Empty lines and blanks at the end of a line do not count. What stands before "implementation" is compared line by
# line, without its order. A routine inside another belongs to the outer one.
use strict; use warnings;
my (@old, @new); my $to = \@old;
for (@ARGV) { if ($_ eq '--') { $to = \@new } else { push @$to, $_ } }
@old && @new or die "usage: tools/compare-units.pl <old unit>... -- <new unit>...\n";
sub routines {
  my (%r, %head);
  for my $file (@_) {
    open my $f, '<', $file or die "$file: $!\n";
    my ($inside, $now) = (0, '');
    while (<$f>) {
      s/\s+$//;
      $inside = 1 if /^implementation\b/i;
      if (!$inside) { $head{$_}++ if /\S/; next }
      if (/^(class )?(procedure|function|constructor|destructor|operator) /i) { ($now = $_) =~ s/\s+/ /g; $r{$now} //= [] }
      elsif (/^end;$/i) { $now = '' }
      elsif ($now && /\S/) { push @{$r{$now}}, $_ }
    }
  }
  return (\%r, \%head);
}
my ($a, $ha) = routines(@old);
my ($b, $hb) = routines(@new);
my $changed = 0;
for my $name (sort keys %$a) {
  if (!$b->{$name}) { print "GONE     $name\n"; $changed++; next }
  my ($x, $y) = map { join '', map { "$_\n" } @$_ } $a->{$name}, $b->{$name};
  next if $x eq $y;
  $changed++;
  print "CHANGED  $name\n";
  my (%x, %y); $x{$_}++ for @{$a->{$name}}; $y{$_}++ for @{$b->{$name}};
  print map { "  - $_\n" } grep { !$y{$_} } @{$a->{$name}};
  print map { "  + $_\n" } grep { !$x{$_} } @{$b->{$name}};
}
for (sort keys %$b) { next if $a->{$_}; print "NEW      $_\n"; $changed++ }
for (sort keys %{{%$ha, %$hb}}) { my $n = ($hb->{$_} // 0) - ($ha->{$_} // 0); print $n > 0 ? "  head + $_\n" : "  head - $_\n" if $n }
printf "%d routines before, %d after, %d gone, new or changed\n", scalar(keys %$a), scalar(keys %$b), $changed;
