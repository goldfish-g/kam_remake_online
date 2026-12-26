import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Raised, readable, reportText, stamp, withNames } from '../../web/worker/crash.ts';

test('a function has its Pascal name', () => {
  assert.equal(readable('KM_GAME$_$TKMGAME_$__$$_PLAYGAMETICK$$BOOLEAN'), 'KM_GAME.TKMGAME.PLAYGAMETICK');
  assert.equal(readable('KM_WEBAPP_$$_CRASH$EXCEPTION'), 'KM_WEBAPP.CRASH');
  assert.equal(readable('kmr_frame'), 'kmr_frame');
});

test('names go into the traces of both browsers, unknown numbers stay', () => {
  const symbols = '7:KM_GAME$_$TKMGAME_$__$$_PLAYGAMETICK$$BOOLEAN\n8:kmr_frame\n';
  const chromium = '    at wasm://wasm/00a1:wasm-function[7]:0x12\n    at kmr_frame (wasm://wasm/00a1:wasm-function[8]:0x34)';
  assert.match(withNames(chromium, symbols), /KM_GAME\.TKMGAME\.PLAYGAMETICK wasm-function\[7\]:0x12/);
  assert.match(withNames('@http://x/kmr.wasm:wasm-function[9]:0x1', symbols), /:wasm-function\[9\]/);
});

test('the last errors raised, the newest first, none from long ago', () => {
  const r = new Raised();
  for (const at of [0, 5000, 5001, 5002]) r.note(at);
  assert.equal(r.traces(5003).length, 3);
  assert.equal(r.traces(7001).length, 1);
  assert.equal(r.traces(9000).length, 0);
});

test('the report holds the error, the traces and the end of the log', () => {
  const log = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\r\n');
  const when = new Date('2026-12-25T14:03:59Z');
  const text = reportText({ what: 'EAccessViolation: x', traces: ['at a', 'at b'], when, about: ['Version r1', 'A browser'] }, log);
  assert.match(text, /^Knights and Merchants Remake in the browser: 2026-12-25T14:03:59/);
  assert.match(text, /A browser\n\nEAccessViolation: x\n\nat a\n\nat b\n/);
  assert.match(text, /line 499\n$/);
  assert.ok(text.includes('line 300\n') && !text.includes('line 299\n'));
  assert.equal(stamp(when), '2026-12-25 14-03-59');
});
