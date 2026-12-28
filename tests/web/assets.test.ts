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
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { classify, buildAssets, fontHead } from '../../web/tools/pack.ts';
import { LAYOUTS, MemoryAssetCache, besideFetcher, isSound, lazyFetcher, loadAssets } from '../../web/worker/assets.ts';
import type { AssetCache, LoadOptions, LoadResult } from '../../web/worker/assets.ts';
import type { LaterHost, Part } from '../../web/worker/later.ts';
import type { ManifestPack } from '../../web/tools/pack.ts';
import { readNow } from './blobs.ts';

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
  assert.equal(g('data/defines/unit.dat'), 'text');
  assert.equal(g('data/text/text.eng.libx'), 'text');
  assert.equal(g('data/locales.txt'), 'text');
  assert.equal(g('data/gfx/fonts/metal.fntx'), 'fonts');
  assert.equal(g('data/gfx/fonts/metal.1250.fnt'), 'fonts-rest');
  assert.equal(g('data/gfx/pal0.bbm'), 'menu');
  assert.equal(g('data/Sprites/GUIMain.rxx'), 'menu');
  assert.equal(g('data/Sprites/Tileset.rxx'), 'menu');
  assert.equal(g('data/Sprites/Units_a.rxx'), 'units');
  assert.equal(g('data/Sprites/Units.rxx'), 'lazy');
  assert.equal(g('data/Sprites/Units.rxa'), 'skip');
  assert.equal(g('data/sfx/sounds.dat'), 'menu');
  assert.equal(g('data/sfx/speech.eng/axeman/1.wav'), 'lazy');
  assert.equal(g('data/gfx/video/KaM.avi'), 'lazy');
  assert.equal(g('Sounds/UI/click.wav'), 'menu');
  assert.equal(g('Sounds/Misc/Victory.wav'), 'sounds');
  assert.equal(g('Maps/tsk01/tsk01.dat'), 'maps');
  assert.equal(g('Maps/tsk01/tsk01.mi'), 'skip');
  assert.equal(g('Tutorials/Town Tutorial/Town Tutorial.script'), 'tutorials');
  assert.match(g('MapsMP/Canyon/Canyon.eng.libx'), /^maps-mp\/\d\d$/);
  assert.equal(g('MapsMP/Canyon/Canyon.eng.libx'), g('MapsMP/CANYON/canyon.map'));
  assert.equal(g('MapsMP/Canyon/Canyon.tiles'), 'lazy');
  assert.equal(g('Campaigns/The Shattered Kingdom/info.cmp'), 'campaigns');
  assert.equal(g('Campaigns/The Shattered Kingdom/TSK01/TSK01.txt'), 'campaigns');
  assert.equal(g('Campaigns/The Shattered Kingdom/images.rxx'), 'campaign/The Shattered Kingdom');
  assert.equal(g('Campaigns/The Shattered Kingdom/TSK01/TSK01.map'), 'campaign/The Shattered Kingdom');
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
    'Campaigns/C/images.rxx': 'the map of the campaign',
    'Music/a.ogg': 'music',
  };
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(game, path)), { recursive: true });
    writeFileSync(join(game, path), content);
  };
  for (const [path, content] of Object.entries(files)) write(path, content);
  const requests: string[] = [];
  const fetchStub = (async (url: URL, init?: RequestInit) => {
    const rel = decodeURIComponent(url.pathname.replace(/^\/site\//, ''));
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
    const from = Number(range?.[1] ?? 0);
    requests.push(from > 0 ? `${rel} from ${from}` : rel);
    const file = join(site, rel);
    if (!existsSync(file)) return new Response('', { status: 404 });
    return range ? new Response(readFileSync(file).subarray(from, Number(range[2]) + 1), { status: 206 }) : new Response(readFileSync(file));
  }) as unknown as typeof fetch;
  const syncStub = (url: string, part?: Part) => {
    const file = join(site, decodeURIComponent(new URL(url).pathname.replace(/^\/site\//, '')));
    requests.push(`sync ${file.slice(site.length + 1)}${part?.from ? ` from ${part.from}` : ''}`);
    return existsSync(file) ? new Uint8Array(readFileSync(file).subarray(part?.from ?? 0, part?.end)) : undefined;
  };
  const siteUrl = new URL('http://test/site/');
  /** A visit to the site as it is now: the file system once the game could start, reading from it as a worker does. */
  const visit = async (cache: AssetCache, options: LoadOptions = {}, host: Partial<LaterHost> = {}) => {
    requests.length = 0;
    const fs = new MemFS();
    let later: LoadResult['later'] | undefined;
    fs.fetchLazy = lazyFetcher(siteUrl, cache, syncStub, () => {}, readNow, () => later);
    const result = await loadAssets(fs, '/kmr', siteUrl, cache, { fetch: fetchStub, host: { now: syncStub, fetch: fetchStub, sleep: async () => {}, ...host }, ...options });
    later = result.later;
    return { fs, result, later, read: (path: string) => str(fs.readFile(`/kmr/${path}`)) };
  };
  return { root, game, site, write, requests, fetchStub, syncStub, siteUrl, visit };
}
const asset = (p: { sha256: string }) => `assets/${p.sha256}`;
const packOf = (packs: ManifestPack[], id: string) => packs.find((p) => p.id.startsWith(id))!;

test('the game starts with what the menu needs, the rest comes afterwards, and a repeat visit fetches the manifest alone', async () => {
  const f = fixture();
  try {
    const { manifest, report } = buildAssets(f.game, f.site, 'r1');
    const { packs } = manifest;
    assert.deepEqual(packs.map((p) => p.id.replace(/\d\d$/, 'n')), ['text', 'menu', 'campaigns', 'units', 'maps', 'campaign/C', 'maps-mp/n']);
    assert.deepEqual(packs.map((p) => !!p.later), [false, false, false, true, true, true, true]);
    assert.deepEqual(manifest.lazy.map((l) => l.path).sort(), ['Maps/m1/m1.ogg', 'MapsMP/x/x.tiles', 'Music/a.ogg']);
    assert.equal(report.skipped['prebuilt atlases: the game builds them (DESIGN.md 7.4)'].files, 1);

    const cache = new MemoryAssetCache();
    const progress: number[] = [];
    const first = await f.visit(cache, {}, { progress: (here, of) => progress.push(here / of) });
    assert.deepEqual(f.requests, ['manifest.json', ...packs.slice(0, 3).map(asset)]);
    assert.equal(first.result.files, 9);
    assert.equal(first.result.lazy, 3);
    assert.equal(first.later.left, 4);
    assert.equal(first.read('data/defines/unit.dat'), 'units');
    // What has not come is listed all the same, with its size
    const listed = first.fs.resolve(first.fs.root, '/kmr/MAPS/M1/m1.map');
    assert.ok(listed?.kind === 'file' && listed.size === 'map one terrain'.length && listed.data.length === 0);

    f.requests.length = 0;
    await first.later.run();
    assert.deepEqual(f.requests, packs.slice(3).map(asset));
    assert.equal(progress[progress.length - 1], 1);
    assert.equal(first.read('MAPS/M1/m1.map'), 'map one terrain');
    assert.equal(first.fs.readFile('/kmr/data/Sprites/Units.rxa'), undefined);
    assert.equal(first.fs.readFile('/kmr/Maps/m1/m1.mi'), undefined);

    const again = await f.visit(cache);
    assert.deepEqual(f.requests, ['manifest.json']);
    assert.equal(again.later.left, 0);
    assert.equal(again.result.fetchedBytes, 0);
    assert.equal(again.result.cachedBytes, packs.reduce((n, p) => n + p.size, 0));
    assert.equal(again.read('MapsMP/x/x.dat'), 'mp dat');
    assert.equal(f.requests.length, 1);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('with "all", nothing is left for later', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const v = await f.visit(new MemoryAssetCache(), { all: true });
    assert.deepEqual(f.requests, ['manifest.json', ...packs.map(asset)]);
    assert.equal(v.later.left, 0);
    assert.equal(v.read('MapsMP/x/x.dat'), 'mp dat');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a file the game opens before its pack has come brings the pack at once, and it is not fetched twice', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const cache = new MemoryAssetCache();
    const waits: (string | undefined)[] = [];
    // The connection stalls: the background fetch of the first pack never ends, unless it is called off
    let stalled = 0;
    const fetchStub = (async (url: URL, init?: RequestInit) => {
      if (stalled++ > 0) return f.fetchStub(url);
      return new Promise<Response>((_, fail) => init!.signal!.addEventListener('abort', () => fail(new Error('called off'))));
    }) as unknown as typeof fetch;
    const v = await f.visit(cache, {}, { fetch: fetchStub, waiting: (p) => waits.push(p?.id) });
    f.requests.length = 0;
    const run = v.later.run();
    assert.equal(v.read('data/Sprites/Units_a.rxx'), 'units alpha');
    assert.deepEqual(f.requests, [`sync ${asset(packOf(packs, 'units'))}`]);
    assert.deepEqual(waits, ['units', undefined]);
    assert.equal(v.read('MapsMP/x/x.dat'), 'mp dat', 'nor does it wait for those before it');
    await run;
    assert.deepEqual(f.requests.slice(2), [asset(packOf(packs, 'maps')), asset(packOf(packs, 'campaign/'))]);
    assert.ok(packs.every((p) => cache.items.has(p.sha256)));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('in a room the game goes on while a pack comes, and what it wants comes first, after what every game needs', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const [units, maps, campaign, mp] = ['units', 'maps', 'campaign/', 'maps-mp'].map((id) => packOf(packs, id));
    const v = await f.visit(new MemoryAssetCache());
    f.requests.length = 0;
    assert.equal(v.later.soon(mp.sha256), mp.sent ?? mp.size);
    assert.deepEqual(f.requests, [], 'the game does not wait');
    await v.later.run();
    assert.deepEqual(f.requests, [units, mp, maps, campaign].map(asset));
    assert.equal(v.later.soon(mp.sha256), 0, 'it is here');
    assert.equal(v.read('MapsMP/x/x.dat'), 'mp dat');
    assert.ok(!f.requests.some((r) => r.startsWith('sync')));

    // One that does not come by itself has to be opened as ever, so that the player hears of it
    rmSync(join(f.site, asset(mp)));
    const w = await f.visit(new MemoryAssetCache());
    await w.later.run();
    assert.equal(w.later.soon(mp.sha256), 0);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a download that broke off goes on from where it was, also when the game cannot wait for it', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const units = packOf(packs, 'units');
    const maps = packOf(packs, 'maps');
    // The first four bytes come, and then no more: the connection breaks, or stalls until it is called off
    const beginning = async (url: URL, signal: AbortSignal | undefined) => {
      const whole = new Uint8Array(await (await f.fetchStub(url)).arrayBuffer());
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(whole.slice(0, 4));
          if (signal) signal.addEventListener('abort', () => c.error(new Error('called off')));
        },
        pull(c) { if (!signal) c.error(new TypeError('the connection broke')); },
      }));
    };
    let answers = 0;
    let missing: number | undefined;
    const slept: number[] = [];
    const v = await f.visit(new MemoryAssetCache(), {}, {
      sleep: async (ms) => { slept.push(ms); }, waiting: (p, n) => { missing = p ? n : missing; },
      fetch: (async (url: URL, init?: RequestInit) => (answers++ < 2 ? beginning(url, answers === 2 ? init!.signal! : undefined) : f.fetchStub(url, init))) as unknown as typeof fetch,
    });
    f.requests.length = 0;
    // Broken: goes on. The stub's second answer is again a beginning, though the rest was asked for: it
    // starts over with that. Then the game opens the file
    const run = v.later.run();
    while (answers < 2) await new Promise((ok) => { setTimeout(ok, 1); });
    await new Promise((ok) => { setTimeout(ok, 5); });
    assert.equal(v.read('data/Sprites/Units_a.rxx'), 'units alpha');
    assert.deepEqual(f.requests, [asset(units), asset(units), `sync ${asset(units)} from 4`]);
    assert.equal(missing, units.size - 4);
    assert.deepEqual(slept, [4000]);
    await run;
    assert.equal(f.requests[3], asset(maps));

    // In the background alone, and with a beginning that is wrong
    for (const damaged of [false, true]) {
      answers = 0;
      const w = await f.visit(new MemoryAssetCache(), {}, {
        fetch: (async (url: URL, init?: RequestInit) => {
          if (answers++ > 0) return f.fetchStub(url, init);
          return damaged ? new Response(new ReadableStream({ start(c) { c.enqueue(text('what')); }, pull(c) { c.error(new TypeError('the connection broke')); } })) : beginning(url, undefined);
        }) as unknown as typeof fetch,
      });
      f.requests.length = 0;
      await w.later.run();
      const other = packs.filter((p) => p.later && p !== units).map(asset);
      assert.deepEqual(f.requests, damaged ? [`${asset(units)} from 4`, asset(units), ...other] : [asset(units), `${asset(units)} from 4`, ...other]);
      assert.equal(w.read('data/Sprites/Units_a.rxx'), 'units alpha');
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a pack that gzip does not shrink comes in pieces, also from a server that gives only whole files', async () => {
  const f = fixture();
  try {
    const noise = Buffer.alloc(2.5 * 1048576);
    for (let i = 0, x = 1; i < noise.length; i++) noise[i] = (x = (x * 48271) % 2147483647) >> 8;
    writeFileSync(join(f.game, 'data/Sprites/Units_a.rxx'), noise);
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const units = packOf(packs, 'units');
    assert.equal(units.sent, undefined);
    for (const whole of [false, true]) {
      const v = await f.visit(new MemoryAssetCache(), {}, whole ? { fetch: ((url: URL) => f.fetchStub(url)) as unknown as typeof fetch } : {});
      f.requests.length = 0;
      await v.later.run();
      const wanted = whole ? [asset(units)] : [asset(units), `${asset(units)} from 1048576`, `${asset(units)} from 2097152`];
      assert.deepEqual(f.requests.filter((r) => r.startsWith(asset(units))), wanted);
      assert.deepEqual(Buffer.from(v.fs.readFile('/kmr/data/Sprites/Units_a.rxx')!), noise);
      // And when the game cannot wait: the player sees it getting less
      const missing: (number | undefined)[] = [];
      const w = await f.visit(new MemoryAssetCache(), {}, { waiting: (_, n) => missing.push(n), ...(whole ? { now: (url: string) => f.syncStub(url) } : {}) });
      f.requests.length = 0;
      assert.deepEqual(Buffer.from(w.fs.readFile('/kmr/data/Sprites/Units_a.rxx')!), noise);
      assert.deepEqual(f.requests, wanted.map((r) => `sync ${r}`));
      assert.deepEqual(missing, [...whole ? [units.size] : [units.size, units.size - 1048576, units.size - 2097152], undefined]);
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a pack the game needs while it is being checked is not fetched again', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    let read: string | undefined;
    let open = () => {};
    const v = await f.visit(new MemoryAssetCache(), {}, { progress: () => { open(); open = () => {}; } });
    open = () => { read = v.read('data/Sprites/Units_a.rxx'); };
    f.requests.length = 0;
    await v.later.run();
    assert.equal(read, 'units alpha');
    assert.deepEqual(f.requests, packs.filter((p) => p.later).map(asset));
    // All packs come through one place in memory, one after another: none is mixed up with the next
    for (const [path, content] of [['data/Sprites/Units_a.rxx', 'units alpha'], ['Maps/m1/m1.map', 'map one terrain'], ['MapsMP/x/x.dat', 'mp dat'], ['Campaigns/C/images.rxx', 'the map of the campaign']])
      assert.equal(v.read(path), content);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a later pack that is damaged or missing on the server does not keep the others from coming', async () => {
  const f = fixture();
  try {
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const units = join(f.site, asset(packOf(packs, 'units')));
    const maps = packOf(packs, 'maps');
    for (const spoil of [() => writeFileSync(units, 'units alphA'), () => rmSync(units)]) {
      spoil();
      const slept: number[] = [];
      let far = 0;
      const v = await f.visit(new MemoryAssetCache(), {}, { sleep: async (ms) => { slept.push(ms); }, progress: (here, of) => { far = here / of; } });
      f.requests.length = 0;
      await v.later.run();
      assert.deepEqual(f.requests.slice(0, 4), [...Array(3).fill(asset(packOf(packs, 'units'))), asset(maps)]);
      assert.deepEqual(slept, [4000, 8000]);
      assert.equal(far, 1);
      assert.equal(v.read('MapsMP/x/x.dat'), 'mp dat');
      assert.equal(v.fs.readFile('/kmr/data/Sprites/Units_a.rxx'), undefined);
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a pack that gzip shrinks a lot is fetched again whole, not its rest, which would come uncompressed', async () => {
  const f = fixture();
  try {
    f.write('Maps/m1/m1.map', 'map one terrain '.repeat(4000));
    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const maps = packOf(packs, 'maps');
    assert.ok(maps.sent! < 2000 && maps.size > 64000);
    assert.equal(packOf(packs, 'units').sent, undefined);
    let first = true;
    const v = await f.visit(new MemoryAssetCache(), {}, {
      fetch: (async (url: URL, init?: RequestInit) => {
        if (!first || !url.href.endsWith(maps.sha256)) return f.fetchStub(url, init);
        first = false;
        return new Response(new ReadableStream({ start(c) { c.enqueue(text('map one dat')); }, pull(c) { c.error(new TypeError('the connection broke')); } }));
      }) as unknown as typeof fetch,
    });
    f.requests.length = 0;
    await v.later.run();
    assert.ok(f.requests.includes(asset(maps)));
    assert.ok(!f.requests.some((r) => r.includes(' from ')));
    assert.equal(v.read('Maps/m1/m1.dat'), 'map one dat');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a site built after another takes what is compressed from there', () => {
  const f = fixture();
  try {
    f.write('Maps/m1/m1.map', 'map one terrain '.repeat(4000));
    f.write('MapsMP/x/x.tiles', 'tiles '.repeat(1000));
    const first = buildAssets(f.game, f.site, 'r1').manifest;
    const maps = packOf(first.packs, 'maps');
    const tiles = first.lazy.find((l) => l.path.endsWith('.tiles'))!;
    // Marked, to know them again
    for (const name of [`${maps.sha256}.gz`, `${maps.sha256}.br`, `${tiles.sha256}.gz`]) writeFileSync(join(f.site, 'assets', name), `kept ${name}`);
    f.write('MapsMP/x/x.dat', 'mp dat, changed '.repeat(1000));
    const next = join(f.root, 'next');
    const now = buildAssets(f.game, next, 'r2', f.site).manifest;
    for (const name of [`${maps.sha256}.gz`, `${maps.sha256}.br`, `${tiles.sha256}.gz`]) assert.equal(readFileSync(join(next, 'assets', name), 'utf8'), `kept ${name}`);
    const mp = packOf(now.packs, 'maps-mp');
    assert.ok(existsSync(join(next, 'assets', `${mp.sha256}.br`)));
    assert.ok(!existsSync(join(next, 'assets', packOf(first.packs, 'maps-mp').sha256)));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('without a connection the later packs are tried again, and the game is told that a file cannot be opened', async () => {
  const f = fixture();
  try {
    buildAssets(f.game, f.site, 'r1');
    let off = 5;
    const slept: number[] = [];
    const failed: string[] = [];
    const v = await f.visit(new MemoryAssetCache(), {}, {
      now: () => undefined, sleep: async (ms) => { slept.push(ms); }, failed: (p) => failed.push(p.id),
      fetch: (async (url: URL) => { if (off-- > 0) throw new TypeError('no connection'); return f.fetchStub(url); }) as unknown as typeof fetch,
    });
    assert.equal(v.fs.readFile('/kmr/Maps/m1/m1.map'), undefined);
    assert.equal(v.fs.readFile('/kmr/MapsMP/x/x.dat'), undefined);
    assert.deepEqual(failed, ['maps'], 'the next one is not even tried');
    await v.later.run();
    assert.deepEqual(slept, [4000, 8000, 16000, 32000, 60000]);
    assert.equal(v.read('Maps/m1/m1.map'), 'map one terrain');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('an update brings only the packs that have something new in them', async () => {
  const f = fixture();
  try {
    f.write('MapsMP/y/y.dat', 'another map');
    const old = buildAssets(f.game, f.site, 'r1').manifest;
    const cache = new MemoryAssetCache();
    await (await f.visit(cache)).later.run();
    f.write('MapsMP/x/x.dat', 'mp dat, changed');
    // A map moves to another campaign: a new pack, but no new file
    f.write('Campaigns/D/images.rxx', 'the map of the campaign');
    const now = buildAssets(f.game, f.site, 'r2').manifest;
    const v = await f.visit(cache);
    await v.later.run();
    const mp = now.packs.find((p) => p.files.some((x) => x.path === 'MapsMP/x/x.dat'))!;
    assert.deepEqual(f.requests, ['manifest.json', asset(mp)]);
    assert.equal(v.read('MapsMP/x/x.dat'), 'mp dat, changed');
    assert.equal(v.read('Campaigns/D/images.rxx'), 'the map of the campaign');
    assert.equal(v.result.removed, 1);
    assert.ok(!cache.items.has(old.packs.find((p) => p.files.some((x) => x.path === 'MapsMP/x/x.dat'))!.sha256));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('the packs of a site from before P8.2 are taken apart, not fetched again', async () => {
  const f = fixture();
  try {
    // As it was: everything in one pack, which the browser has, and no word of what is in it
    const files = ['data/defines/unit.dat', 'data/Sprites/GUIMain.rxx', 'data/sfx/sounds.dat', 'data/Sprites/Units_a.rxx', 'Maps/m1/m1.dat', 'Maps/m1/m1.map', 'MapsMP/x/x.dat', 'Campaigns/C/info.cmp', 'Campaigns/C/images.rxx'];
    const bytes = files.map((p) => new Uint8Array(readFileSync(join(f.game, p))));
    const all = Buffer.concat(bytes);
    const sha = (d: Uint8Array) => createHash('sha256').update(d).digest('hex');
    let offset = 0;
    const pack = { id: 'core', sha256: sha(all), size: all.length, files: files.map((path, i) => ({ path, offset: (offset += bytes[i].length) - bytes[i].length, size: bytes[i].length, sha256: sha(bytes[i]) })) };
    mkdirSync(f.site, { recursive: true });
    writeFileSync(join(f.site, 'manifest.json'), JSON.stringify({ format: 1, gameRevision: 'r0', packs: [pack], lazy: [] }));
    const cache = new MemoryAssetCache();
    await cache.put(pack.sha256, all);

    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    const v = await f.visit(cache);
    assert.deepEqual(f.requests, ['manifest.json', 'earlier.json']);
    assert.equal(v.later.left, 0);
    assert.equal(v.result.madeBytes, all.length);
    assert.equal(v.read('Maps/m1/m1.map'), 'map one terrain');
    assert.deepEqual([...cache.items.keys()].sort(), [LAYOUTS, ...packs.map((p) => p.sha256)].sort());
    await f.visit(cache);
    assert.deepEqual(f.requests, ['manifest.json']);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

// As TKMFontSpec.LoadFontX reads it: marks, which letters there are, the letters, then the textures
function fontFile(textures: number): Uint8Array {
  const head = Buffer.alloc(11 + 65536 + 2 * 24 + 5);
  head.write('FNTX');
  head[11 + 65] = head[11 + 66] = 1;
  head[head.length - 5] = textures;
  head.writeUInt16LE(256, head.length - 4);
  head.writeUInt16LE(128, head.length - 2);
  return deflateSync(Buffer.concat([head, randomBytes(textures * 256 * 128 * 4)]));
}

test('of a font, the beginning comes first and the rest only when it is read', async () => {
  const f = fixture();
  try {
    const font = fontFile(4);
    const small = fontFile(1);
    mkdirSync(join(f.game, 'data/gfx/fonts'), { recursive: true });
    writeFileSync(join(f.game, 'data/gfx/fonts/a.fntx'), font);
    writeFileSync(join(f.game, 'data/gfx/fonts/b.fntx'), small);
    const need = 11 + 65536 + 48 + 5 + 256 * 128 * 4;
    const head = fontHead(font)!;
    assert.ok(head < font.length / 2);
    assert.ok(inflateSync(font.subarray(0, head - 16384), { finishFlush: constants.Z_SYNC_FLUSH }).length >= need);
    assert.equal(fontHead(small), undefined);
    assert.equal(fontHead(new Uint8Array(randomBytes(100000))), undefined);

    const { packs } = buildAssets(f.game, f.site, 'r1').manifest;
    assert.deepEqual(packs.filter((p) => p.later !== true).map((p) => [p.id, p.later]), [['text', undefined], ['fonts', undefined], ['menu', undefined], ['campaigns', undefined], ['fonts-rest/a', 'asked']]);
    const cache = new MemoryAssetCache();
    const v = await f.visit(cache);
    await v.later.run();
    const rest = packOf(packs, 'fonts-rest');
    assert.ok(!cache.items.has(rest.sha256));

    const { fs } = v;
    fs.sealBase();
    fs.keepClosed = 0;
    const wasi = new Wasi({ fs });
    const memory = new WebAssembly.Memory({ initial: 10 });
    wasi.bind(memory);
    const view = new DataView(memory.buffer);
    const path = text('kmr/data/gfx/fonts/a.fntx');
    new Uint8Array(memory.buffer).set(path, 1024);
    view.setUint32(512, 4096, true);
    view.setUint32(516, 16384, true);
    const read = () => {
      assert.equal(wasi.imports.path_open(3, 0, 1024, path.length, 0, 0n, 0n, 0, 0), 0);
      const fd = view.getUint32(0, true);
      const got: Buffer[] = [];
      return { fd, got, next: () => { assert.equal(wasi.imports.fd_read(fd, 512, 1, 520), 0); const n = view.getUint32(520, true); got.push(Buffer.from(memory.buffer.slice(4096, 4096 + n))); return n; } };
    };
    f.requests.length = 0;
    const once = read();
    for (let n = 0; n < head; n += 16384) once.next();
    wasi.imports.fd_close(once.fd);
    assert.deepEqual(f.requests, []);
    const node = fs.resolve(fs.root, '/kmr/data/gfx/fonts/a.fntx');
    assert.ok(node?.kind === 'file' && node.size === font.length && node.data.length === 0);

    const twice = read();
    while (twice.next() > 0);
    assert.deepEqual(f.requests, [`sync ${asset(rest)}`]);
    assert.ok(Buffer.concat(twice.got).equals(font));
    wasi.imports.fd_close(twice.fd);
    assert.ok(Buffer.from(fs.readFile('/kmr/data/gfx/fonts/a.fntx')!).equals(font));
    assert.equal(collect(fs).put.length, 0);

    const next = await f.visit(cache);
    assert.ok(Buffer.from(next.fs.readFile('/kmr/data/gfx/fonts/a.fntx')!).equals(font));
    assert.deepEqual(f.requests, ['manifest.json']);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('a browser that stores nothing plays from memory', async () => {
  const f = fixture();
  try {
    buildAssets(f.game, f.site, 'r1');
    class Full extends MemoryAssetCache { async put(): Promise<void> { throw new Error('no room'); } }
    const v = await f.visit(new Full());
    await v.later.run();
    assert.equal(v.read('data/defines/unit.dat'), 'units');
    assert.equal(v.read('Campaigns/C/images.rxx'), 'the map of the campaign');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('files the game has closed give their memory back, but not those it has changed', async () => {
  const f = fixture();
  try {
    buildAssets(f.game, f.site, 'r1');
    const { fs } = await f.visit(new MemoryAssetCache(), { all: true });
    fs.sealBase();
    fs.keepClosed = 20;
    const wasi = new Wasi({ fs });
    const memory = new WebAssembly.Memory({ initial: 1 });
    wasi.bind(memory);
    const view = new DataView(memory.buffer);
    const open = (p: string) => {
      const path = text(p);
      new Uint8Array(memory.buffer).set(path, 1024);
      assert.equal(wasi.imports.path_open(3, 0, 1024, path.length, 0, 0n, 0n, 0, 0), 0);
      return view.getUint32(0, true);
    };
    const node = (p: string) => { const n = fs.resolve(fs.root, p); assert.ok(n?.kind === 'file'); return n; };
    const [map, dat, mp] = ['kmr/Maps/m1/m1.map', 'kmr/Maps/m1/m1.dat', 'kmr/MapsMP/x/x.dat'].map((p) => ({ p, n: node(p) }));

    const twice = [open(map.p), open(map.p)];
    wasi.imports.fd_close(twice[0]);
    const other = open(dat.p);
    wasi.imports.fd_close(other);
    assert.equal(map.n.data.length, 15, 'still open once');
    wasi.imports.fd_close(twice[1]);
    assert.equal(map.n.data.length, 15);
    assert.equal(dat.n.data.length, 0, 'the longest closed goes first');
    assert.equal(dat.n.size, 11);
    assert.equal(str(fs.readFile(dat.p)), 'map one dat', 'and is read again');

    // The game writes into one: it stays, and is kept as a change
    const written = open(mp.p);
    new Uint8Array(memory.buffer).set(text('MP'), 2048);
    view.setUint32(512, 2048, true);
    view.setUint32(516, 2, true);
    assert.equal(wasi.imports.fd_write(written, 512, 1, 520), 0);
    wasi.imports.fd_close(written);
    fs.keepClosed = 0;
    wasi.imports.fd_close(open(map.p));
    assert.equal(map.n.data.length, 0);
    assert.equal(str(fs.readFile(mp.p)), 'MP dat');
    assert.deepEqual(collect(fs).put.map((r) => r.path), ['/kmr/MapsMP/x/x.dat']);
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
    next.fetchLazy = lazyFetcher(f.siteUrl, cache, () => assert.fail('no fetch expected'), () => {}, readNow);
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
