// The player's time zone for the game (Docs/WebPort/DESIGN.md 6.2, Time; work package P5.8). The
// Free Pascal runtime on WASI takes local time from the TZ environment variable
// (rtl/objpas/sysutils/tzenv.inc), so the worker passes one: a POSIX rule built from the
// browser's own offsets, with the year's daylight-saving changes found to the minute. Times the
// game shows (save lists, log names, chat) are then the player's own.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

const MINUTE = 60_000;
const DAY = 86_400_000;

// Minutes east of UTC at a moment, as the browser has it
const offsetAt = (t: number): number => -new Date(t).getTimezoneOffset();

// The runtime folds offsets into -12..+11 hours of POSIX (tzenv.inc, ParseOffset), so east of
// +12:59 (New Zealand's summer, Chatham, Tonga, Samoa, Kiribati) a TZ would land on the day
// before. Such an offset moves back by whole hours until it fits, keeping its minutes: the
// times shown are an hour or two early, but the dates are right. A toolchain patch would lift this
const EAST_MOST = 12 * 60 + 59;
const WEST_MOST = -(11 * 60 + 59);
export function fitOffset(minutesEast: number): number {
  let m = minutesEast;
  while (m > EAST_MOST) m -= 60;
  while (m < WEST_MOST) m += 60;
  return m;
}

// A POSIX offset: hours west of UTC, so the sign is the opposite of the usual one
function posixOffset(minutesEast: number): string {
  const west = -minutesEast;
  const sign = west < 0 ? '-' : '';
  const abs = Math.abs(west);
  const mm = abs % 60;
  return `${sign}${Math.floor(abs / 60)}${mm ? `:${String(mm).padStart(2, '0')}` : ''}`;
}

// The moment the offset changes, between two times a day apart that differ
function changeBetween(a: number, b: number): number {
  while (b - a > MINUTE) {
    const mid = Math.floor((a + b) / 2 / MINUTE) * MINUTE;
    if (offsetAt(mid) === offsetAt(a)) a = mid;
    else b = mid;
  }
  return b;
}

// A change as a POSIX rule, Mm.w.d/time: the month, the week of it (5 for the last), the
// weekday, and the local time of the change in the offset `minutesEast`
function rule(change: number, minutesEast: number): string {
  const local = new Date(change + minutesEast * MINUTE); // read with UTC getters: that wall time
  const day = local.getUTCDate();
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  const week = day + 7 > daysInMonth ? 5 : Math.ceil(day / 7);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const time = `${Math.floor(minutes / 60)}${minutes % 60 ? `:${String(minutes % 60).padStart(2, '0')}` : ''}`;
  return `M${local.getUTCMonth() + 1}.${week}.${local.getUTCDay()}/${time}`;
}

/** The moments in `year` when the browser's offset changes, in order (none, or two). */
export function offsetChanges(year: number): number[] {
  const changes: number[] = [];
  for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1) && changes.length < 2; t += DAY)
    if (offsetAt(t) !== offsetAt(t + DAY)) changes.push(changeBetween(t, t + DAY));
  return changes.length === 2 ? changes : [];
}

/**
 * TZ for the browser's time zone in `year` (default: this one), in the terms of Free Pascal's
 * reader (tzenv.inc, InDST): daylight time is the stretch between two changes within one
 * calendar year, and both change times are wall times in standard time. So the stretch between
 * the year's two changes is "LDT", whatever its offset (in Sydney the southern winter, +10), the
 * rest of the year is "LST", and both times are given in LST. Berlin:
 * "LST-1LDT-2,M3.5.0/2,M10.5.0/2".
 */
export function posixTZ(year = new Date().getFullYear()): string {
  const changes = offsetChanges(year);
  if (changes.length === 0) return `LST${posixOffset(fitOffset(offsetAt(Date.UTC(year, 0, 1))))}`;
  const [first, second] = changes;
  const outside = fitOffset(offsetAt(first - MINUTE));
  const inside = fitOffset(offsetAt(first));
  // Fitted to the same offset, the changes no longer change anything
  if (outside === inside) return `LST${posixOffset(outside)}`;
  return `LST${posixOffset(outside)}LDT${posixOffset(inside)},${rule(first, outside)},${rule(second, outside)}`;
}
