// The time zone handed to the game (web/worker/tz.ts, work package P5.8), in the terms of Free
// Pascal's reader: both change times in standard time. Node takes a new
// process.env.TZ at once, so each case sets the zone and reads the POSIX rule built for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posixTZ } from '../../web/worker/tz.ts';

const cases: [string, string][] = [
  ['Europe/Berlin', 'LST-1LDT-2,M3.5.0/2,M10.5.0/2'],
  ['Europe/London', 'LST0LDT-1,M3.5.0/1,M10.5.0/1'],
  ['Europe/Lisbon', 'LST0LDT-1,M3.5.0/1,M10.5.0/1'],
  ['America/New_York', 'LST5LDT4,M3.2.0/2,M11.1.0/1'],
  // Southern: the stretch between the changes (April to October) is the winter, +10
  ['Australia/Sydney', 'LST-11LDT-10,M4.1.0/3,M10.1.0/3'],
  ['Asia/Kolkata', 'LST-5:30'],
  ['UTC', 'LST0'],
  // East of +12:59 the runtime cannot hold the offset; whole hours come off it (tz.ts, fitOffset)
  ['Pacific/Auckland', 'LST-12'],
  ['Pacific/Chatham', 'LST-12:45'],
  ['Pacific/Kiritimati', 'LST-12'],
  ['Pacific/Pago_Pago', 'LST11'],
  ['America/St_Johns', 'LST3:30LDT2:30,M3.2.0/2,M11.1.0/1'],
];

for (const [zone, expected] of cases) {
  test(`${zone} gives ${expected}`, () => {
    const saved = process.env.TZ;
    process.env.TZ = zone;
    try {
      assert.equal(posixTZ(2026), expected);
    } finally {
      process.env.TZ = saved;
    }
  });
}
