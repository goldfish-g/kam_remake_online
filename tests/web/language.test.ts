import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLanguage, needsAllLetters } from '../../web/worker/language.ts';

test('the first of the browser\'s languages the game has', () => {
  for (const [wanted, code] of [
    [['de-DE', 'de', 'en-US', 'en'], 'ger'],
    [['en-GB', 'de'], 'eng'],
    [['da', 'sv-SE', 'en'], 'swe'], // no Danish
    [['el-GR'], 'eng'],
    [[], 'eng'],
    [['nb-NO'], 'nor'], [['nn'], 'nor'], [['no'], 'nor'],
    [['cs-CZ', 'sk'], 'cze'],
  ] as const) assert.equal(firstLanguage(wanted), code, wanted.join());
});

test('regional languages: one Portuguese, one Chinese', () => {
  for (const tag of ['pt', 'pt-PT', 'pt-BR']) assert.equal(firstLanguage([tag, 'en']), 'ptb', tag);
  for (const tag of ['zh', 'zh-CN', 'zh-Hans-SG', 'zh-TW', 'zh-Hant-HK']) assert.equal(firstLanguage([tag, 'en']), 'chn', tag);
  assert.equal(firstLanguage(['sr-Latn-RS']), 'srb');
});

test('only three languages need the large fonts', () => {
  assert.ok(['zh', 'ja', 'ko'].every((l) => needsAllLetters(firstLanguage([l]))));
  assert.ok(!needsAllLetters(firstLanguage(['ru'])));
});
