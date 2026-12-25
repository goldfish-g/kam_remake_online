// Export and import of saves, replays and maps (web/worker/zip.ts, web/worker/transfer.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { MemFS } from '../../web/wasi/vfs.ts';
import { MemoryStore, Persister, restore } from '../../web/wasi/persist.ts';
import { crc32, readZip, writeZip } from '../../web/worker/zip.ts';
import { examine, exportAll, exportOne, nameProblem, store } from '../../web/worker/transfer.ts';
import type { Offered } from '../../web/worker/transfer.ts';
import { alreadyHere, furtherOn, wentWrong, whereItIs } from '../../web/shell/files.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const u8 = (...parts: (number[] | Uint8Array | string)[]): Bytes => {
  const all = parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : [...p]));
  return new Uint8Array(all);
};
const n16 = (n: number) => [n & 255, n >> 8];
const n32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const ansi = (s: string) => u8(n16(s.length), s);
const wide = (s: string) => u8(n16(s.length), [...s].flatMap((c) => n16(c.charCodeAt(0))));

/** A .sav or .bas file as the game writes it, but for what its body means. */
function saveFile({ version = 'r16441', title = 'A Midwinter\'s Day', ticks = 36000, day = 46016.5, hands = 2, map = 96, packed = false, body = 'body' } = {}): Bytes {
  const when = new Uint8Array(new Float64Array([day]).buffer); // 2025-12-25 12:00 UTC
  const head = u8(ansi('KaM_GameInfo'), ansi(version), new Array(12).fill(7), wide(title), n32(ticks), when, [0, 4], n32(map), n32(map), [hands],
    ...Array.from({ length: hands }, () => u8([1, 1, 1, 1], ansi('Player'), new Array(9).fill(0))), 'the rest');
  const h = packed ? new Uint8Array(deflateSync(head)) : head;
  return u8([1], ansi('Header'), [packed ? 1 : 0], n32(h.length), h, ansi('BodyCompressed'), [0], n32(body.length), body);
}
const replayFile = () => u8(ansi('GIPCompressed'), 'x');
const mapFile = (x = 64) => u8(n32(0), wide('r16441'), n32(4), n32(x), n32(x), 'terrain');
const mission = (hidden = false) => u8([...new TextEncoder().encode('!SET_MAP "x" !SET_CURR_PLAYER 0')].map((b) => (hidden ? b ^ 239 : b)));

type Files = Record<string, Uint8Array | string>;
const save = (name: string, options = {}, more: Files = {}): Files =>
  ({ [`${name}.sav`]: saveFile(options), [`${name}.bas`]: saveFile({ ...options, ticks: 0 }), [`${name}.rpl`]: replayFile(), ...more });
const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([k, v]) => [`${dir}/${k}`, v]));
const offer = (files: Files): Offered[] => Object.entries(files).map(([path, data]) => ({ path, blob: new Blob([typeof data === 'string' ? data : data as Bytes]) }));
const zipped = async (files: Files, name = 'some.zip'): Promise<Offered[]> =>
  [{ path: name, blob: await writeZip(Object.entries(files).map(([path, data]) => ({ path, data: typeof data === 'string' ? u8(data) : data as Bytes }))) }];

const VERSION = 'r16441';
const look = (offered: Offered[], fs: MemFS) => examine(offered, fs, VERSION);
/** A game folder with one map of the game's own. */
function gameFolder(): MemFS {
  const fs = new MemFS();
  for (const [k, v] of Object.entries(under('/kmr/Maps/Town', { 'Town.dat': mission(), 'Town.map': mapFile(), 'Town.txt': u8('x') }))) fs.writeFile(k, v as Bytes);
  fs.sealBase();
  return fs;
}
const list = (fs: MemFS, dir = '/kmr') => { const d = fs.resolve(fs.root, dir); return d?.kind === 'dir' ? [...fs.files(d)].map((f) => f.path).sort() : []; };

test('zip: what is written is read back, names and all', async () => {
  const files = [
    { path: 'Saves/Käse 食/a.sav', data: u8(new Array(5000).fill(65)) },
    { path: 'empty', data: new Uint8Array(0) },
    { path: 'short', data: u8([1, 2, 3]) },
  ];
  const zip = await writeZip(files);
  const back = await readZip(zip);
  assert.deepEqual(back.map((e) => e.path), files.map((f) => f.path));
  for (const [i, e] of back.entries()) assert.deepEqual(await e.read(), files[i].data);
  assert.ok(zip.size < 1000, 'compressed');
  assert.equal(crc32(u8('123456789')), 0xcbf43926);
});

test('zip: something in front of the archive, and a comment behind it, do not matter', async () => {
  const zip = new Uint8Array(await (await writeZip([{ path: 'a', data: u8('hello') }])).arrayBuffer());
  zip[zip.length - 2] = 7;
  const [e] = await readZip(new Blob([u8('MZ in front'), zip, u8('comment')]));
  assert.equal(new TextDecoder().decode(await e.read()), 'hello');
});

test('zip: one that says less than it holds is refused before it is unpacked', async () => {
  const zip = new Uint8Array(await (await writeZip([{ path: 'bomb', data: new Uint8Array(20 * 1048576) }])).arrayBuffer());
  const v = new DataView(zip.buffer);
  for (let i = 0; i + 4 < zip.length; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint32(i + 24, 100, true);
  const [e] = await readZip(new Blob([zip]));
  assert.equal(e.size, 100);
  await assert.rejects(e.read(), /more than it says/);
});

test('zip: damaged ones are refused, whatever byte is wrong', async () => {
  const zip = new Uint8Array(await (await writeZip([{ path: 'a/b.sav', data: u8(new Array(300).fill(3)) }, { path: 'c', data: u8('cc') }])).arrayBuffer());
  let refused = 0;
  for (let i = 0; i < zip.length; i++) {
    const bad = zip.slice();
    bad[i] ^= 0xff;
    try {
      for (const e of await readZip(new Blob([bad]))) await e.read();
    } catch (e) {
      assert.equal((e as Error).constructor.name, 'ZipError', `byte ${i}: ${(e as Error).stack}`);
      refused++;
    }
  }
  assert.ok(refused > zip.length / 2);
  await assert.rejects(readZip(new Blob([zip.slice(0, zip.length - 30)])), /damaged/);
  await assert.rejects(readZip(new Blob([u8('PK')])), /damaged/);
});

test('names: what the game and Windows allow', () => {
  for (const good of ['My save', 'Käse (2)', '食べる', 'a.b', 'autosave01']) assert.equal(nameProblem(good), undefined, good);
  for (const bad of ['', ' ', '..', '.x', 'a.', 'a ', ' a', 'a/b', 'a\\b', 'c:x', 'a*', 'a?', 'a"', 'a<b', 'a|b', 'a\u0000', 'a\nb', 'CON', 'nul.txt', 'com1', 'x\u202egnp', 'a\u200bb', 'x'.repeat(101)])
    assert.ok(nameProblem(bad), JSON.stringify(bad));
});

test('a save comes in from a zip, from its three files, and from a folder', async () => {
  for (const offered of [
    await zipped(under('Saves/My save', save('My save'))),
    await zipped(save('My save')),
    offer(save('My save')),
    offer(under('Saves/My save', save('My save'))),
    offer(under('renamed folder', save('My save'))),
  ]) {
    const fs = gameFolder();
    const { items, refused, left } = await look(offered, fs);
    assert.deepEqual(refused, []);
    assert.equal(left, 0);
    assert.deepEqual(items.map(({ kind, folder, name, state }) => ({ kind, folder, name, state })), [{ kind: 'save', folder: 'Saves', name: 'My save', state: 'new' }]);
    assert.deepEqual(items[0].tells, { saved: Date.UTC(2025, 11, 25, 12) });
    assert.equal(store(fs, items[0], 'bring'), 'My save');
    assert.deepEqual(list(fs, '/kmr/Saves'), ['bas', 'rpl', 'sav'].map((e) => `/kmr/Saves/My save/My save.${e}`));
    assert.equal(fs.changes.size, 3);
  }
});

test('a save with a compressed header, and a multiplayer save', async () => {
  const fs = gameFolder();
  const { items } = await look(await zipped({ ...under('a', save('One', { packed: true })), ...under('b', save('Two', {}, { 'Two.sloc': u8([1, 2, 3]) })), ...under('SavesMP/c', save('Three')) }), fs);
  assert.deepEqual(items.map((i) => [i.name, i.folder, i.files.length]), [['One', 'Saves', 3], ['Two', 'SavesMP', 4], ['Three', 'SavesMP', 3]]);
});

test('an existing save is replaced only on the player\'s word', async () => {
  const fs = gameFolder();
  const first = await look(offer(save('My save')), fs);
  store(fs, first.items[0], 'bring');
  // The very same: nothing is written, and the list can show the one that is here
  const same = (await look(offer(save('my SAVE')), fs)).items[0];
  fs.changes.clear();
  assert.deepEqual([same.state, store(fs, same, 'bring'), fs.changes.size], ['same', 'My save', 0]);

  const other = (await look(offer(save('My save', { day: 46017 }, { 'My save.spt': u8(ansi('SavePoints')) })), fs)).items[0];
  assert.equal(other.state, 'exists');
  assert.equal(alreadyHere([other]), '"My save" is already here, and older.');
  assert.equal(alreadyHere([{ ...other, tells: other.there, there: other.tells }]), '"My save" is already here, and newer.');
  assert.equal(alreadyHere([{ ...other, there: undefined }]), '"My save" is already here.');
  assert.equal(alreadyHere([other, other]), '2 of these are already here.');
  const before = fs.readFile('/kmr/Saves/My save/My save.sav')!.slice();
  assert.equal(store(fs, other, 'skip'), undefined);
  assert.equal(store(fs, other, 'bring'), 'My save (2)');
  assert.equal(store(fs, other, 'both'), 'My save (3)');
  assert.deepEqual(fs.readFile('/kmr/Saves/My save/My save.sav'), before);
  assert.ok(fs.readFile('/kmr/Saves/My save (2)/My save (2).spt'));

  fs.changes.clear();
  assert.equal(store(fs, other, 'replace'), 'My save');
  assert.notDeepEqual(fs.readFile('/kmr/Saves/My save/My save.sav'), before);
  assert.equal(fs.changes.size, 4);
});

test('a replaced save leaves nothing of the old one behind, in the store either', async () => {
  const fs = gameFolder();
  const kept = new MemoryStore();
  const p = new Persister(fs, kept);
  store(fs, (await look(offer(save('S', {}, { 'S.spt': u8(ansi('SavePoints')) })), fs)).items[0], 'bring');
  await p.flush();
  assert.equal(kept.records.size, 4);
  store(fs, (await look(offer(save('S', { ticks: 5 })), fs)).items[0], 'replace');
  await p.flush();
  assert.deepEqual([...kept.records.keys()].sort(), ['bas', 'rpl', 'sav'].map((e) => `/kmr/saves/s/s.${e}`));
  const again = gameFolder();
  restore(again, await kept.all());
  assert.deepEqual(list(again, '/kmr/Saves'), list(fs, '/kmr/Saves'));
});

test('a save of another version, an incomplete one and a damaged one are refused, with the reason', async () => {
  const fs = gameFolder();
  const cases: [Files, RegExp][] = [
    [save('Old', { version: 'r16397' }), /version r16397 .* r16441/],
    [{ 'Part.sav': saveFile() }, /\.sav, \.bas and \.rpl files together/],
    [{ 'Part.bas': saveFile(), 'Part.rpl': replayFile() }, /\.sav, \.bas and \.rpl files together/],
    [save('Hands', { hands: 28 }), /damaged/],
    [save('Big', { map: 100000 }), /damaged/],
    [save('Cut', {}, { 'Cut.sav': saveFile().slice(0, -2) }), /damaged/],
    [save('Text', {}, { 'Text.sav': 'just a text' }), /not a saved game/],
    [save('Replay', {}, { 'Replay.rpl': 'nothing' }), /\.rpl file is damaged/],
    [save('x'.repeat(51)), /name is too long/],
    [save('a:b'), /characters/],
    [save('Points', {}, { 'Points.spt': 'nothing' }), /\.spt file is damaged/],
  ];
  for (const [files, reason] of cases) {
    const { items, refused } = await look(offer(files), fs);
    assert.equal(items.length, 0, JSON.stringify(Object.keys(files)));
    assert.equal(refused.length, 1);
    assert.match(refused[0].why, reason);
  }
  assert.deepEqual(list(fs), ['/kmr/Maps/Town/Town.dat', '/kmr/Maps/Town/Town.map', '/kmr/Maps/Town/Town.txt']);
});

test('nothing gets out of the folders it belongs in', async () => {
  for (const path of ['../../Saves/X', '..\\X', '/kmr/data/X', 'C:\\X', 'Saves/../../data/X']) {
    const fs = gameFolder();
    const { items, refused } = await look(await zipped({ ...under(path, save('X')), ...under('Saves/Good', save('Good')) }), fs);
    assert.equal(items.length, 0, path);
    assert.match(refused[0].why, /outside/);
  }
  // Paths that stay inside but name other places of the game are read for what the files are
  const fs = gameFolder();
  const { items, left } = await look(await zipped({ ...under('data/defines', save('X')), 'data/defines/houses.dat': 'x', 'KaM_Remake.exe': 'MZ', 'Saves/x.html': '<script>' }), fs);
  assert.deepEqual(items.map((i) => [i.folder, i.name]), [['Saves', 'X']]);
  assert.equal(left, 3);
  store(fs, items[0], 'bring');
  assert.deepEqual(list(fs).filter((p) => !p.startsWith('/kmr/Maps')), ['bas', 'rpl', 'sav'].map((e) => `/kmr/Saves/X/X.${e}`));
});

test('maps: a folder with its scripts and sounds; loose files; what does not belong is left out', async () => {
  const files = {
    'My map.dat': mission(true), 'My map.map': mapFile(), 'My map.txt': 'Author', 'My map.eng.libx': 'text', 'My map.script': 'begin end.',
    'Scripts/part.script': 'begin end.', 'My map.horn.ogg': 'OggS', 'My map.mi': 'cache', 'run.exe': 'MZ',
  };
  const fs = gameFolder();
  const { items, left } = await look(await zipped(under('MapsMP/My map', files)), fs);
  assert.deepEqual(items.map((i) => [i.folder, i.name, i.files.length]), [['MapsMP', 'My map', 7]]);
  assert.equal(left, 2);
  store(fs, items[0], 'bring');
  assert.ok(fs.readFile('/kmr/MapsMP/My map/Scripts/part.script'));

  const loose = await look(offer({ ...files, 'other.txt': 'mine' }), gameFolder());
  assert.deepEqual(loose.items.map((i) => [i.folder, i.files.length]), [['Maps', 6]]); // without the folder Scripts, which may be another map's

  // The game finds a map's files by its name, so they follow a new name; included scripts do not
  assert.equal(store(fs, { ...items[0], state: 'exists' }, 'both'), 'My map (2)');
  assert.deepEqual(list(fs, '/kmr/MapsMP/My map (2)').map((p) => p.slice('/kmr/MapsMP/My map (2)/'.length)), [
    'My map (2).dat', 'My map (2).eng.libx', 'My map (2).horn.ogg', 'My map (2).map', 'My map (2).script', 'My map (2).txt', 'Scripts/part.script']);
});

test('the game\'s own maps are never replaced', async () => {
  const fs = gameFolder();
  const { items } = await look(offer(under('Maps/town', { 'town.dat': mission(), 'town.map': mapFile(96) })), fs);
  assert.equal(items[0].state, 'game');
  assert.equal(store(fs, items[0], 'replace'), 'town (2)');
  assert.equal(fs.readFile('/kmr/Maps/Town/Town.map')!.length, mapFile().length);
});

test('several maps in one archive stay apart; a campaign is refused; damaged maps too', async () => {
  const map = (n: string) => ({ [`${n}.dat`]: mission(), [`${n}.map`]: mapFile() });
  const fs = gameFolder();
  const { items } = await look(await zipped({ ...under('Maps/A', map('A')), ...under('Maps/B', map('B')), ...map('C') }), fs);
  assert.deepEqual(items.map((i) => [i.name, i.folder, i.files.length]).sort(), [['A', 'Maps', 2], ['B', 'Maps', 2], ['C', 'Maps', 2]]);
  const campaign = await look(await zipped({ 'Campaigns/X/info.cmp': 'x', ...under('Campaigns/X/X01', map('X01')) }), fs);
  assert.match(campaign.refused[0].why, /campaign/);
  assert.match((await look(offer({ ...map('D'), 'D.map': mapFile(3000) }), fs)).refused[0].why, /\.map file is damaged/);
  assert.match((await look(offer({ ...map('D'), 'D.dat': 'hello' }), fs)).refused[0].why, /not a mission/);
  assert.match((await look(offer({ 'D.map': mapFile() }), fs)).refused[0].why, /all files of the map/);
});

const progress = (id = 'TSK', open = 3) => `<?xml version="1.0" encoding="UTF-8"?>\n<campaignData version="1.0">\n  <campaign id="${id}" name="The Shattered Kingdom" wasOpened="True" unlockedMission="${open}">\n`
  + '    <missions count="$00000002">\n      <mission0 title="Mission 1 &amp; more" completed="True" bestCompletedDifficulty="0"/>\n      <mission1 title="x" completed="False" bestCompletedDifficulty="0"/>\n'
  + '    </missions>\n    <scriptData compressed="True" data="eJwDAAAAAAE="/>\n  </campaign>\n</campaignData>\n';

test('campaign progress: only the game\'s own kind of file, and one for each campaign', async () => {
  const fs = gameFolder();
  const { items } = await look(offer({ 'SavesCMP/TSK.xml': progress() }), fs);
  assert.deepEqual([items[0].title, items[0].tells], ['The Shattered Kingdom', { open: 4 }]);
  store(fs, items[0], 'bring');
  const further = (await look(offer({ 'SavesCMP/TSK.xml': progress('TSK', 7) }), fs)).items[0];
  assert.equal(further.state, 'exists');
  assert.equal(furtherOn([further]), 'The Shattered Kingdom: you are at mission 4 here, and at mission 8 in the file.');
  assert.equal(furtherOn([{ ...further, there: {} }]), 'You have played The Shattered Kingdom here as well.');
  assert.equal(store(fs, further, 'both'), undefined);
  assert.equal(store(fs, further, 'replace'), 'TSK');
  for (const bad of ['', 'hello', progress('TPR'), progress().replace('</campaignData>', ''), progress().replace('"3"', '"x"'), progress().replace('$00000002', '$FFFFFFFF'), `<!DOCTYPE x [<!ENTITY a "b">]>${progress()}`, progress() + progress(), progress().replace('missions', 'script')]) {
    const r = await look(offer({ 'SavesCMP/TSK.xml': bad }), fs);
    assert.deepEqual([r.items.length, r.refused.length], [0, 1], bad);
  }
});

test('automatic saves come in under a name the game does not reuse', async () => {
  const fs = gameFolder();
  const { items } = await look(offer(under('Saves/autosave01', save('autosave01'))), fs);
  assert.equal(items[0].name, 'autosave01 imported');
  store(fs, items[0], 'bring');
  assert.ok(fs.readFile('/kmr/Saves/autosave01 imported/autosave01 imported.rpl'));
  assert.equal((await look(offer(under('Saves/autosave01', save('autosave01'))), fs)).items[0].state, 'same');
});

test('everything goes out of one browser and into another; the game\'s own files stay behind', async () => {
  const here = gameFolder();
  const p = new Persister(here, new MemoryStore());
  const put = (files: Files) => { for (const [k, v] of Object.entries(files)) here.mark(here.writeFile(`/kmr/${k}`, typeof v === 'string' ? u8(v) : v as Bytes)); };
  put(under('Saves/One', save('One', {}, { 'One.sav.txt': 'debug' })));
  put(under('SavesMP/Two', save('Two', {}, { 'Two.sloc': u8([1]) })));
  put(under('SavesMP/downloaded', save('downloaded')));
  put(under('Maps/Mine', { 'Mine.dat': mission(), 'Mine.map': mapFile() }));
  put({ 'Maps/Town/Town.mi': 'cache', 'Saves/basesave/basesave.bas': 'x', 'SavesCMP/TSK.xml': progress(), 'KaM_Remake_Settings.xml': '<Root/>' });
  await p.flush();
  await assert.rejects(exportAll(gameFolder(), () => false), /nothing of yours/);
  const all = await exportAll(here, (k) => p.kept.has(k), new Date(2026, 11, 5));
  assert.equal(all.name, 'KaM saves and maps 2026-12-05.zip');

  const there = gameFolder();
  const { items, refused, left } = await look([{ path: all.name, blob: all.blob }], there);
  assert.deepEqual([refused, left], [[], 0]);
  for (const i of items) store(there, i, 'bring');
  const mine = (fs: MemFS) => list(fs).filter((f) => !/downloaded|basesave|Settings|\.mi$|\.sav\.txt$/.test(f));
  assert.deepEqual(mine(there), mine(here));
  for (const f of mine(here)) assert.deepEqual(there.readFile(f), here.readFile(f));
  assert.deepEqual((await look([{ path: all.name, blob: all.blob }], there)).items.map((i) => i.state), ['same', 'same', 'same', 'same']);

  const one = await exportOne(here, '/kmr/Saves/one/');
  assert.equal(one.name, 'KaM save - One.zip');
  assert.deepEqual((await readZip(one.blob)).map((e) => e.path), ['Saves/One/One.sav', 'Saves/One/One.bas', 'Saves/One/One.rpl']);
  await assert.rejects(exportOne(here, '/kmr/data/x'), /nothing/);
});

test('what the player is told: nothing if all is well, else one sentence', () => {
  assert.equal(wentWrong([], 2), undefined);
  assert.equal(wentWrong([], 0), 'There is no saved game or map in it.');
  assert.equal(wentWrong([{ name: 'A', why: 'it is damaged' }], 1), '"A" could not be opened: it is damaged.');
  assert.equal(wentWrong([{ name: 'A', why: 'it is damaged' }, { name: 'B', why: 'x' }], 0), '"A" and 1 more could not be opened: it is damaged.');
  assert.equal(whereItIs([{ folder: 'Maps', name: 'Town' }]), '"Town" is under "Play Single Map" now.');
  assert.equal(whereItIs([{ folder: 'Maps', name: 'Town' }, { folder: 'Saves', name: 'S' }]), '2 saved games and maps are in the game now.');
});

test('a rar file and nonsense', async () => {
  const fs = gameFolder();
  assert.match((await look(offer({ 'x.rar': 'Rar!....' }), fs)).refused[0].why, /unpack it/);
  assert.match((await look(offer({ 'x.zip': 'hello' }), fs)).refused[0].why, /not a zip/);
  assert.deepEqual(await look(offer({ 'photo.jpg': 'x', 'readme': 'y' }), fs), { items: [], refused: [], left: 2 });
});
