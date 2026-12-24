// The key table (web/shell/keys.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEY_CODES, isBrowserKey } from '../../web/shell/keys.ts';

const key = (code: string, ctrlKey = false) => ({ code, ctrlKey, metaKey: false });

test('every default key of the game is on the keyboard, and reaches the game', () => {
  const source = readFileSync('src/res/KM_ResKeys.pas', 'latin1');
  const table = /DEF_KEYS: array[^=]*= \(([\s\S]*?)\n\s*\);/.exec(source)![1].replace(/\/\/.*$/gm, '');
  const wanted = new Set(table.split(',').map(Number).filter((k) => k !== 0));
  assert.ok(wanted.size > 60, `${wanted.size} keys`);
  // 4 is the middle mouse button; 122 opens the desktop's debug window, which the page has not; 61 is
  // the player before last in a replay of twelve, a code no Windows keyboard sends either
  const elsewhere = new Set([4, 122, 61]);
  const passed = new Set(Object.entries(KEY_CODES).filter(([code]) => !isBrowserKey(key(code))).map(([, vk]) => vk));
  assert.deepEqual([...wanted].filter((vk) => !passed.has(vk) && !elsewhere.has(vk)), []);
});

test('the browser keeps full screen, its tools and reloading', () => {
  assert.ok(isBrowserKey(key('F11')) && isBrowserKey(key('F12')) && isBrowserKey(key('KeyR', true)) && isBrowserKey(key('F5', true)));
  assert.ok(!isBrowserKey(key('F5')) && !isBrowserKey(key('KeyR')) && !isBrowserKey(key('Digit1', true)));
});
