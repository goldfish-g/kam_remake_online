// The game's files from the player's own installation (web/worker/own.ts; Docs/WebPort/DESIGN.md
// 7.3, work package P5.7): small game folders, chosen as a browser hands them over, against a site
// that has no game files. Run by tools/web.sh test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { MemFS } from '../../web/wasi/vfs.ts';
import { buildAssets } from '../../web/tools/pack.ts';
import type { Manifest } from '../../web/tools/pack.ts';
import { LAYOUTS, MemoryAssetCache, lazyFetcher, loadAssets } from '../../web/worker/assets.ts';
import { RECORD, keptForOwn, ownFiles } from '../../web/worker/own.ts';
import type { Chosen, Said } from '../../web/worker/own.ts';
import { useless, without as without_ } from '../../web/shell/own.ts';
import { writeZip } from '../../web/worker/zip.ts';

const GAME: Record<string, string> = {
  'data/defines/unit.dat': 'units',
  'data/Sprites/GUIMain.rxx': 'gui main',
  'data/text/text.eng.libx': 'texts',
  'data/Sprites/Units_a.rxx': 'units alpha',
  'data/sfx/speech.eng/axeman/1.wav': 'a voice',
  'Maps/m1/m1.dat': 'map one dat',
  'Maps/m1/m1.map': 'map one terrain',
  'Maps/m1/m1.ogg': 'briefing audio',
  'Maps/m2/m2.dat': 'map two dat',
  'Maps/m2/m2.map': 'map two terrain',
  'Maps/m2/m2.ogg': 'sound of map two',
  'MapsMP/x/x.dat': 'mp dat',
  'Campaigns/C/info.cmp': 'campaign',
  'Campaigns/C/C01/C01.dat': 'first mission',
  'Music/a.ogg': 'music',
};
type Files = Record<string, string>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** A folder as the browser hands it over: every path begins with the folder's name. */
const folder = (files: Files, name = 'KaM Remake'): Chosen[] =>
  Object.entries(files).map(([path, text]) => ({ path: `${name}/${path}`, file: new Blob([text]) }));
const without = (files: Files, ...paths: string[]): Files => Object.fromEntries(Object.entries(files).filter(([p]) => !paths.includes(p)));

function manifestOf(files: Files): Manifest {
  const root = mkdtempSync(join(tmpdir(), 'kmr-own-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, 'game', path)), { recursive: true });
      writeFileSync(join(root, 'game', path), text);
    }
    return buildAssets(join(root, 'game'), join(root, 'site'), 'r1').manifest;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** A site with no assets/, a cache, and a player who chooses these, one after another. */
function visit(site: Files, open: Files = {}, cache = new MemoryAssetCache()) {
  const requests: string[] = [];
  let manifest = manifestOf(site);
  const fetchStub = (async (url: URL) => {
    const path = url.pathname.slice(1);
    requests.push(path);
    if (path === 'manifest.json') return new Response(JSON.stringify(manifest));
    if (path === 'own.json') return new Response(JSON.stringify({ release: 'r1', open: Object.values(open).map(sha) }));
    const text = Object.values(open).find((t) => path === `open/${sha(t)}`);
    return text === undefined ? new Response('', { status: 404 }) : new Response(text);
  }) as unknown as typeof fetch;
  return {
    cache, requests, manifest: () => manifest,
    update(files: Files) { manifest = manifestOf(files); },
    async play(choices: Chosen[][], again = false) {
      const said: (Said | undefined)[] = [];
      let shown: Said | undefined;
      let part = 0;
      const got = await ownFiles(new URL('http://test/'), cache, {
        async choose(_, s) {
          said.push(s);
          const next = choices.shift();
          if (!next) throw new Error('asked once too often');
          return next;
        },
        async show(_, s) { shown = s; },
        progress(p) { part = p; },
      }, again, fetchStub);
      const fs = new MemFS();
      fs.fetchLazy = lazyFetcher(undefined, cache, () => assert.fail('fetched'), () => {}, (b) => read.get(b));
      const read = new Map<Blob, Uint8Array>();
      await loadAssets(fs, '/kmr', new URL('http://test/'), cache, { own: got.own, keep: got.keep, fetch: (() => assert.fail('fetched')) as unknown as typeof fetch });
      for (const { file } of fs.files()) if (file.lazy) read.set(file.lazy.blob!, new Uint8Array(await file.lazy.blob!.arrayBuffer()));
      const files = Object.fromEntries([...fs.files()].map(({ path }) => [path.slice('/kmr/'.length), new TextDecoder().decode(fs.readFile(path))]));
      return { said, shown, files, part, ...got };
    },
  };
}

test('the game starts from a whole folder, and the next visit asks for nothing', async () => {
  const v = visit(GAME);
  // Names in another case, prebuilt atlases and other files beside it, and backslashes do not matter
  const mine = folder({ ...GAME, 'data/Sprites/Units.rxa': 'atlas', 'KaM_Remake.exe': 'MZ' }).map((c) => ({ ...c, path: c.path.replace('/Maps/', '/MAPS/').replace('/m1/m1', '\\M1\\m1') }));
  const first = await v.play([mine]);
  assert.deepEqual(first.files, GAME);
  assert.equal(first.shown, undefined);
  assert.equal(first.part, 1);
  // The packs under the hashes they have on the site, and the on-demand files in one bundle
  const { packs, lazy } = v.manifest();
  const names = new Set([RECORD, ...packs.map((p) => p.sha256)]);
  const bundles = [...v.cache.items].filter(([k]) => !names.has(k));
  assert.equal(v.cache.items.size, names.size + 1);
  assert.equal(bundles[0][1].size, lazy.reduce((n, f) => n + f.size, 0));
  assert.deepEqual(v.requests, ['manifest.json', 'own.json']);
  v.requests.length = 0;
  const next = await v.play([]);
  assert.deepEqual(next.files, GAME);
  assert.deepEqual(v.requests, ['manifest.json']);
});

test('a zip file of the folder does as well', async () => {
  const zip = await writeZip(Object.entries(GAME).map(([path, text]) => ({ path: `KaM Remake/${path}`, data: new TextEncoder().encode(text) })));
  assert.deepEqual((await visit(GAME).play([[{ path: 'KaM Remake.zip', file: zip }]])).files, GAME);
});

test('what cannot be the game is refused with the reason, and the page asks again', async () => {
  const original = { 'data/defines/unit.dat': 'units', 'data/gfx/res/guimain.rx': 'old', 'data/mission/mission1.dat': 'm', 'KM_TPR.exe': 'MZ' };
  const inData = Object.fromEntries(Object.entries(GAME).filter(([p]) => p.startsWith('data/')).map(([p, t]) => [p.slice(5), t]));
  const single = (path: string, text: string) => [{ path, file: new Blob([text]) }];
  const { said, files } = await visit(GAME).play([
    folder({ 'letter.txt': 'x', 'photo.jpg': 'y' }), folder(original), folder(inData, 'data'), single('KaM-Remake.exe', 'MZ...'),
    single('photo.jpg', 'JFIF'), single('broken.zip', 'PK, but nothing more'), folder(without(GAME, 'data/Sprites/Units_a.rxx')),
    folder({ ...GAME, 'data/defines/unit.dat': 'Units' }), folder(GAME),
  ]);
  const why = [/no KaM Remake in it/, /original Knights and Merchants/, /only its folder "data"/, /a program/, /neither a folder nor a zip/, /cannot be used: it is damaged/];
  assert.equal(said[0], undefined);
  why.forEach((w, i) => assert.match(said[i + 1]!.why!, w));
  assert.deepEqual(said[7]!.needed, [{ path: 'data/Sprites/Units_a.rxx', why: 'missing' }]);
  assert.equal(useless(said[7]!), 'That KaM Remake is not complete: data/Sprites/Units_a.rxx is missing.');
  assert.deepEqual(said[8]!.needed, [{ path: 'data/defines/unit.dat', why: 'different' }]);
  assert.equal(useless(said[8]!), 'That is another version of KaM Remake.');
  assert.deepEqual(files, GAME);
});

test('of two installations in the folder, the fitting one is taken', async () => {
  const both = [...folder(without(GAME, 'Maps/m1/m1.dat', 'Maps/m2/m2.dat'), 'Games/old'), ...folder(GAME, 'Games/new')];
  assert.deepEqual((await visit(GAME).play([both])).files, GAME);
});

test('a map or campaign that is not whole is left out, other files are done without, and the player is told', async () => {
  const v = visit(GAME);
  const mine = { ...without(GAME, 'Maps/m1/m1.map', 'Music/a.ogg'), 'Campaigns/C/C01/C01.dat': 'First mission' };
  const first = await v.play([folder(mine)]);
  assert.deepEqual(first.shown!.maps, [{ name: 'Campaigns/C', why: 'different' }, { name: 'Maps/m1', why: 'missing' }]);
  assert.deepEqual(first.shown!.others, [{ path: 'Music/a.ogg', why: 'missing' }]);
  assert.equal(without_(first.shown!), 'Not in your folder: 2 maps (C, m1) and 1 sound or picture.');
  const left = without(GAME, 'Maps/m1/m1.dat', 'Maps/m1/m1.map', 'Maps/m1/m1.ogg', 'Campaigns/C/info.cmp', 'Campaigns/C/C01/C01.dat', 'Music/a.ogg');
  assert.deepEqual(first.files, left);
  assert.ok(!v.cache.items.has(v.manifest().packs.find((p) => p.id === 'maps')!.sha256), 'a pack that is not whole does not pass for the site\'s');
  assert.deepEqual((await v.play([])).files, left);
  // Asked for again, with the folder complete
  const again = await v.play([folder(GAME)], true);
  assert.deepEqual(again.files, GAME);
  assert.equal(again.shown, undefined);
});

test('the project\'s own newer files come from the site, and an update asks for the folder only if it must', async () => {
  const texts = 'data/text/text.eng.libx';
  const site = { ...GAME, [texts]: 'newer texts' };
  const open = { [texts]: 'newer texts' };
  const v = visit(site, open);
  assert.deepEqual((await v.play([folder(GAME)])).files, site);

  const written: string[] = [];
  const { put } = v.cache;
  v.cache.put = async function (sha, data) { written.push(sha); return put.call(this, sha, data); };

  // New texts and a new map on the site: nothing is asked, and the player hears of the map
  const updated = { ...site, [texts]: 'newest texts', 'Maps/m3/m3.dat': 'map three' };
  open[texts] = 'newest texts';
  v.update(updated);
  const after = await v.play([]);
  assert.deepEqual(after.files, without(updated, 'Maps/m3/m3.dat'));
  assert.deepEqual(after.news, ['Maps/m3']);
  assert.equal(after.asked, false);
  assert.ok(written.length > 1 && written.every((k) => k === RECORD || v.manifest().packs.some((p) => p.sha256 === k)), 'on-demand files stay in the bundle they are in');
  assert.deepEqual((await v.play([])).news, []);

  // A file of the game itself is another one now
  v.update({ ...updated, 'data/Sprites/GUIMain.rxx': 'gui main 2' });
  const { said, files } = await v.play([folder({ ...GAME, 'data/Sprites/GUIMain.rxx': 'gui main 2', 'Maps/m3/m3.dat': 'map three' })]);
  assert.match(said[0]!.why!, /has been updated/);
  assert.equal(files['data/Sprites/GUIMain.rxx'], 'gui main 2');
  assert.equal(files['Maps/m3/m3.dat'], 'map three');
});

test('a browser that keeps nothing still plays, and says so', async () => {
  class Full extends MemoryAssetCache { async put(): Promise<void> { throw new Error('no room'); } }
  const v = visit(GAME, {}, new Full());
  const { files, shown } = await v.play([folder(GAME)]);
  assert.deepEqual(files, GAME);
  assert.equal(shown!.notKept, 'no room');
  assert.equal(v.cache.items.size, 0);
});

test('bundles hold so many files or bytes each, and one that is not kept leaves the rest', async () => {
  const many: Files = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`data/sfx/speech.eng/s/${i}.wav`, `voice ${i}`]));
  const site = { ...GAME, ...many, 'Music/long.ogg': 'x'.repeat(9 << 20) };
  const packs = manifestOf(site).packs.length;
  let room = packs + 2; // all packs and two bundles
  class Small extends MemoryAssetCache { async put(sha: string, data: Blob | Uint8Array): Promise<void> { if (room-- <= 0) throw new Error('no room'); return super.put(sha, data); } }
  const v = visit(site, {}, new Small());
  const first = await v.play([folder(site)]);
  assert.deepEqual(first.files, site);
  assert.equal(first.shown!.notKept, 'no room');
  assert.equal(first.own.manifest.packs.length, packs);
  assert.equal(v.cache.items.size, packs + 2);

  // From a zip file there are no handles to play the rest from
  room = packs + 2;
  const zipped = visit(site, {}, new Small());
  const zip = await writeZip(Object.entries(site).map(([path, text]) => ({ path, data: new TextEncoder().encode(text) })));
  const second = await zipped.play([[{ path: 'k.zip', file: zip }]]);
  assert.equal(Object.keys(second.files).length + second.shown!.others.length, Object.keys(site).length);
  assert.ok(second.shown!.others.length > 0 && second.shown!.others.every((o) => o.why === 'not kept'));

  room = 100;
  const whole = visit(site, {}, new Small());
  assert.deepEqual((await whole.play([folder(site)])).files, site);
  assert.deepEqual((await whole.play([])).files, site);
  const sizes = [...whole.cache.items].slice(packs, -1).map(([, b]) => b.size);
  assert.equal(sizes.length, 5, 'the few before the long one, that one alone, and the voices in three');
  assert.equal(sizes.filter((s) => s > 8 << 20).length, 1);
});

test('files the ordinary way has brought do not pass for the player\'s own, and each way keeps the other\'s', async () => {
  const v = visit(GAME);
  const site = manifestOf(GAME);
  for (const p of site.packs) v.cache.items.set(p.sha256, new Blob([p.files.map((f) => GAME[f.path]).join('')]));
  const { said, files } = await v.play([folder(without(GAME, 'Maps/m1/m1.dat'))]);
  assert.equal(said.length, 1);
  assert.ok(!('Maps/m1/m1.dat' in files));
  for (const p of site.packs) assert.ok(v.cache.items.has(p.sha256));
  const kept = [...v.cache.items.keys()];
  v.cache.items.set('stale', new Blob(['x']));
  await loadAssets(new MemFS(), '/kmr', new URL('http://test/'), v.cache, {
    fetch: (async () => new Response(JSON.stringify(site))) as unknown as typeof fetch, keep: await keptForOwn(v.cache),
  });
  assert.deepEqual([...v.cache.items.keys()], [...kept, LAYOUTS]);
});
