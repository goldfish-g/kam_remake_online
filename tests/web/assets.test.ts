// The game's files on the site (work package P5.6): the hash, the pack tool's rules, and a round
// trip from a small game folder through web/tools/pack.ts and web/worker/assets.ts. Run by
// tools/web.sh test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { sha256 } from '../../web/wasi/sha256.ts';
import { MemFS } from '../../web/wasi/vfs.ts';
import { Wasi } from '../../web/wasi/wasi.ts';
import { collect } from '../../web/wasi/persist.ts';
import { classify, buildAssets } from '../../web/tools/pack.ts';
import { MemoryAssetCache, besideFetcher, isSound, lazyFetcher, loadAssets } from '../../web/worker/assets.ts';

const text = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined);

test('sha256 agrees with Node at every padding boundary and on a large buffer', () => {
  for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 1 << 20]) {
    const data = new Uint8Array(randomBytes(n));
    assert.equal(sha256(data), createHash('sha256').update(data).digest('hex'), `length ${n}`);
  }
});

test('the pack tool sorts files as DESIGN.md 7.2 says', () => {
  const g = (p: string) => classify(p).group;
  assert.equal(g('data/defines/unit.dat'), 'core');
  assert.equal(g('data/Sprites/GUIMain.rxx'), 'core');
  assert.equal(g('data/Sprites/Units_a.rxx'), 'game');
  assert.equal(g('data/Sprites/Units.rxx'), 'lazy');
  assert.equal(g('data/Sprites/Units.rxa'), 'skip');
  assert.equal(g('data/sfx/sounds.dat'), 'game');
  assert.equal(g('data/sfx/speech.eng/axeman/1.wav'), 'lazy');
  assert.equal(g('data/gfx/video/KaM.avi'), 'lazy');
  assert.equal(g('Sounds/UI/click.wav'), 'core');
  assert.equal(g('Maps/tsk01/tsk01.dat'), 'maps');
  assert.equal(g('Maps/tsk01/tsk01.mi'), 'skip');
  assert.equal(g('Tutorials/Town Tutorial/Town Tutorial.script'), 'maps');
  assert.equal(g('MapsMP/Canyon/Canyon.libx'.replace('.libx', '.eng.libx')), 'maps-mp');
  assert.equal(g('MapsMP/Canyon/Canyon.tiles'), 'lazy');
  assert.equal(g('Campaigns/The Shattered Kingdom/info.cmp'), 'campaigns');
  assert.equal(g('Campaigns/The Shattered Kingdom/images.rxx'), 'campaigns');
  assert.equal(g('Campaigns/The Shattered Kingdom/TSK01/TSK01.eng.mp3'), 'lazy');
  assert.equal(g('Music/01 - Spirit.mp2'), 'lazy');
  assert.equal(g('KaM_Remake.exe'), 'skip');
});

// A small game folder, built into a site; the site served by a stub fetch that counts requests
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'kmr-assets-'));
  const game = join(root, 'game');
  const site = join(root, 'site');
  const files: Record<string, string> = {
    'data/defines/unit.dat': 'units',
    'data/Sprites/GUIMain.rxx': 'gui main',
    'data/Sprites/Units_a.rxx': 'units alpha',
    'data/Sprites/Units.rxa': 'atlas',
    'data/sfx/sounds.dat': 'sounds',
    'Maps/m1/m1.dat': 'map one dat',
    'Maps/m1/m1.map': 'map one terrain',
    'Maps/m1/m1.ogg': 'briefing audio',
    'Maps/m1/m1.mi': 'cache',
    'MapsMP/x/x.dat': 'mp dat',
    'MapsMP/x/x.tiles': 'tiles a script loads',
    'Campaigns/C/info.cmp': 'campaign',
    'Music/a.ogg': 'music',
  };
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(game, path)), { recursive: true });
    writeFileSync(join(game, path), content);
  };
  for (const [path, content] of Object.entries(files)) write(path, content);
  const requests: string[] = [];
  const fetchStub = (async (url: URL) => {
    const rel = decodeURIComponent(url.pathname.replace(/^\/site\//, ''));
    requests.push(rel);
    const file = join(site, rel);
    return existsSync(file) ? new Response(readFileSync(file)) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  const syncStub = (url: string) => {
    const file = join(site, decodeURIComponent(new URL(url).pathname.replace(/^\/site\//, '')));
    requests.push(`sync ${file.slice(site.length + 1)}`);
    return existsSync(file) ? new Uint8Array(readFileSync(file)) : undefined;
  };
  return { root, game, site, write, requests, fetchStub, syncStub, siteUrl: new URL('http://test/site/') };
}

test('first visit fetches every pack; a repeat visit fetches the manifest alone', async () => {
  const f = fixture();
  try {
    const { manifest, report } = buildAssets(f.game, f.site, 'r1');
    assert.deepEqual(manifest.packs.map((p) => p.id), ['core', 'game', 'maps', 'maps-mp', 'campaigns']);
    assert.deepEqual(manifest.lazy.map((l) => l.path).sort(), ['Maps/m1/m1.ogg', 'MapsMP/x/x.tiles', 'Music/a.ogg']);
    assert.equal(report.skipped['prebuilt atlases: the game builds them (DESIGN.md 7.4)'].files, 1);

    const cache = new MemoryAssetCache();
    const fs = new MemFS();
    const first = await loadAssets(fs, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    assert.equal(first.files, 8);
    assert.equal(first.lazy, 3);
    assert.ok(first.fetchedBytes > 0);
    assert.equal(first.cachedBytes, 0);
    assert.equal(str(fs.readFile('/kmr/MAPS/M1/m1.map')), 'map one terrain');
    assert.equal(fs.readFile('/kmr/data/Sprites/Units.rxa'), undefined);
    assert.equal(fs.readFile('/kmr/Maps/m1/m1.mi'), undefined);

    f.requests.length = 0;
    const again = await loadAssets(new MemFS(), '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    assert.deepEqual(f.requests, ['manifest.json']);
    assert.equal(again.fetchedBytes, 0);
    assert.equal(again.cachedBytes, first.fetchedBytes);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a changed map fetches its own pack again, and the old one leaves the cache', async () => {
  const f = fixture();
  try {
    const old = buildAssets(f.game, f.site, 'r1').manifest;
    const cache = new MemoryAssetCache();
    await loadAssets(new MemFS(), '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    f.write('MapsMP/x/x.dat', 'mp dat, changed');
    const now = buildAssets(f.game, f.site, 'r2').manifest;
    f.requests.length = 0;
    const fs = new MemFS();
    const result = await loadAssets(fs, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    const mp = now.packs.find((p) => p.id === 'maps-mp')!;
    assert.deepEqual(f.requests, ['manifest.json', `assets/${mp.sha256}`]);
    assert.equal(str(fs.readFile('/kmr/MapsMP/x/x.dat')), 'mp dat, changed');
    assert.equal(result.removed, 1);
    assert.ok(!cache.items.has(old.packs.find((p) => p.id === 'maps-mp')!.sha256));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a damaged pack is refused and not kept', async () => {
  const f = fixture();
  try {
    const { manifest } = buildAssets(f.game, f.site, 'r1');
    const core = manifest.packs[0];
    const file = join(f.site, 'assets', core.sha256);
    const bytes = readFileSync(file);
    bytes[0] ^= 1;
    writeFileSync(file, bytes);
    const cache = new MemoryAssetCache();
    await assert.rejects(loadAssets(new MemFS(), '/kmr', f.siteUrl, cache, { fetch: f.fetchStub }), /arrived damaged/);
    assert.ok(!cache.items.has(core.sha256));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('an on-demand file is listed with its size, fetched when opened, then kept', async () => {
  const f = fixture();
  try {
    buildAssets(f.game, f.site, 'r1');
    const cache = new MemoryAssetCache();
    const fs = new MemFS();
    fs.fetchLazy = lazyFetcher(f.siteUrl, cache, f.syncStub);
    await loadAssets(fs, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    fs.sealBase();
    const node = fs.resolve(fs.root, '/kmr/MapsMP/x/x.tiles');
    assert.ok(node && node.kind === 'file' && node.lazy && node.size === 'tiles a script loads'.length);

    // Opening it through WASI fetches it, as a script loading its .tiles file does
    const wasi = new Wasi({ fs });
    const memory = new WebAssembly.Memory({ initial: 1 });
    wasi.bind(memory);
    const path = text('kmr/MapsMP/x/x.tiles');
    new Uint8Array(memory.buffer).set(path, 1024);
    f.requests.length = 0;
    assert.equal(wasi.imports.path_open(3, 0, 1024, path.length, 0, 0n, 0n, 0, 0), 0);
    assert.equal(f.requests.length, 1);
    assert.ok(f.requests[0].startsWith('sync assets/'));
    assert.equal(str(fs.readFile('/kmr/MapsMP/x/x.tiles')), 'tiles a script loads');
    assert.equal(collect(fs).put.length, 0, 'fetching is not a change to keep');

    // The next visit has it from the cache, without asking
    await new Promise((r) => setTimeout(r, 0));
    const next = new MemFS();
    const kept = new Uint8Array(await cache.items.get(createHash('sha256').update('tiles a script loads').digest('hex'))!.arrayBuffer());
    next.fetchLazy = lazyFetcher(f.siteUrl, cache, () => assert.fail('no fetch expected'), () => {}, () => kept);
    const result = await loadAssets(next, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    assert.equal(result.lazyCached, 1);
    assert.equal(str(next.readFile('/kmr/MapsMP/x/x.tiles')), 'tiles a script loads');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('an on-demand file that cannot be fetched fails to open, and is not taken for deleted', async () => {
  const f = fixture();
  try {
    buildAssets(f.game, f.site, 'r1');
    const fs = new MemFS();
    fs.fetchLazy = lazyFetcher(f.siteUrl, new MemoryAssetCache(), () => undefined);
    await loadAssets(fs, '/kmr', f.siteUrl, new MemoryAssetCache(), { fetch: f.fetchStub });
    fs.sealBase();
    const wasi = new Wasi({ fs });
    const memory = new WebAssembly.Memory({ initial: 1 });
    wasi.bind(memory);
    const path = text('kmr/Maps/m1/m1.ogg');
    new Uint8Array(memory.buffer).set(path, 1024);
    assert.equal(wasi.imports.path_open(3, 0, 1024, path.length, 0, 0n, 0n, 0, 0), 29); // EIO
    fs.mark(fs.resolve(fs.root, '/kmr/Maps/m1/m1.ogg')!);
    assert.deepEqual(collect(fs), { put: [], remove: [], bytes: 0 });
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a voice or a map sound is a sound, music and videos are not', () => {
  assert.ok(isSound('/kmr/data/sfx/speech.eng/axeman/select1.wav'));
  assert.ok(isSound('/kmr/Maps/m1/m1.Horn.OGG'));
  assert.ok(!isSound('/kmr/Music/a.ogg'));
  assert.ok(!isSound('/kmr/Campaigns/C/M1/M1.eng.mp3'));
  assert.ok(!isSound('/kmr/data/gfx/video/KaM.avi'));
});

test('opening one voice fetches the rest of its folder, and no other folder', async () => {
  const f = fixture();
  try {
    const voices = 'data/sfx/speech.eng/axeman';
    for (const n of [1, 2, 3]) f.write(`${voices}/select${n}.wav`, `axeman ${n}`);
    f.write('data/sfx/speech.eng/bowman/select1.wav', 'bowman 1');
    buildAssets(f.game, f.site, 'r1');
    const cache = new MemoryAssetCache();
    const fs = new MemFS();
    fs.fetchLazy = lazyFetcher(f.siteUrl, cache, f.syncStub);
    await loadAssets(fs, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    fs.sealBase();
    const at = (path: string) => {
      const node = fs.resolve(fs.root, `/kmr/${path}`);
      assert.ok(node && node.kind === 'file', path);
      return node;
    };
    const beside = besideFetcher(f.siteUrl, cache, f.fetchStub);
    const opened = at(`${voices}/select2.wav`);
    f.requests.length = 0;
    // Asked again while it is under way, as when the game opens a second voice: once is enough
    const counts = await Promise.all([beside(opened), beside(opened)]);
    assert.deepEqual(counts, [2, 0]);
    assert.equal(f.requests.length, 2);
    for (const n of [1, 3]) {
      assert.equal(at(`${voices}/select${n}.wav`).lazy, undefined);
      assert.equal(str(fs.readFile(`/kmr/${voices}/select${n}.wav`)), `axeman ${n}`);
    }
    assert.ok(opened.lazy, 'the opened file is the game\'s own fetch');
    assert.ok(at('data/sfx/speech.eng/bowman/select1.wav').lazy);
    assert.equal(collect(fs).put.length, 0, 'fetching is not a change to keep');
    assert.equal(await beside(opened), 0, 'nothing is left to fetch');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a sound that arrives damaged in the background is left for the game to fetch', async () => {
  const f = fixture();
  try {
    const voices = 'data/sfx/speech.eng/axeman';
    for (const n of [1, 2]) f.write(`${voices}/select${n}.wav`, `axeman ${n}`);
    buildAssets(f.game, f.site, 'r1');
    const cache = new MemoryAssetCache();
    const fs = new MemFS();
    await loadAssets(fs, '/kmr', f.siteUrl, cache, { fetch: f.fetchStub });
    const kept = cache.items.size;
    const reports: string[] = [];
    const wrong = (async () => new Response('axeman ?')) as unknown as typeof fetch;
    const opened = fs.resolve(fs.root, `/kmr/${voices}/select1.wav`);
    assert.ok(opened && opened.kind === 'file');
    assert.equal(await besideFetcher(f.siteUrl, cache, wrong, (t) => reports.push(t))(opened), 0);
    const other = fs.resolve(fs.root, `/kmr/${voices}/select2.wav`);
    assert.ok(other && other.kind === 'file' && other.lazy);
    assert.equal(cache.items.size, kept);
    assert.match(reports[0], /arrived damaged/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
