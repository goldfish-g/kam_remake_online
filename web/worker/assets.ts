// The game's files from the site (Docs/WebPort/DESIGN.md 6.4, 7.1 and 7.3, URL source; work
// packages P5.6 and P8.2). manifest.json names the packs and the on-demand files by SHA-256. Packs are
// kept in a cache (IndexedDB database kmr-assets in the browser, web/worker/idb.ts) and fetched only
// when the cache lacks them, so a repeat visit fetches the manifest alone. Every fetched file is
// checked against its hash before it is used or kept. Packs marked `later` do not hold up the start
// (later.ts). On-demand files are listed in the file system with their size and fetched, synchronously,
// the first time the game opens one. Of files the cache has already, only the handle is taken at start
// (a Blob), but for the packs the menu needs; the game's opening one reads it.
//
// After an update, a pack the cache lacks is put together from those it has, if all its files are in
// them. What is in which pack is written down in the cache (LAYOUTS).
//
// The other source, the player's own installation (7.3, work package P5.7), is own.ts: it fills the
// same cache, and the game then starts from here with nothing fetched (`own`).
import { sha256, sha256Gently } from '../wasi/sha256.ts';
import type { MemFS, OnDemand, VFile } from '../wasi/vfs.ts';
import type { Earlier, Manifest, ManifestPack } from '../tools/pack.ts';
import { LaterPacks, rangeOf, sentSize } from './later.ts';
import type { LaterHost, Part } from './later.ts';

/** Where the cache says which file is in which of its packs; everything else in it is named by a hash. */
export const LAYOUTS = 'packs';

export interface AssetCache {
  get(sha: string): Promise<Blob | undefined>;
  /** Several at once; those it lacks are not in the answer. */
  many(shas: string[]): Promise<Map<string, Blob>>;
  put(sha: string, data: Blob | Uint8Array): Promise<void>;
  keys(): Promise<string[]>;
  remove(shas: string[]): Promise<void>;
}

/** A cache in memory, for tests and for browsers where IndexedDB cannot be opened. */
export class MemoryAssetCache implements AssetCache {
  items: Map<string, Blob> = new Map();
  async get(sha: string) { return this.items.get(sha); }
  async many(shas: string[]) { return new Map(shas.flatMap((s) => { const b = this.items.get(s); return b ? [[s, b] as const] : []; })); }
  async put(sha: string, data: Blob | Uint8Array) { this.items.set(sha, data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>])); }
  async keys() { return [...this.items.keys()]; }
  async remove(shas: string[]) { for (const s of shas) this.items.delete(s); }
}

export interface LoadResult {
  files: number; // files in packs
  lazy: number; // on-demand files listed
  lazyCached: number; // of which already fetched once
  fetchedBytes: number; // pack bytes fetched now
  cachedBytes: number; // pack bytes from the cache
  madeBytes: number; // of which put together now, from packs of the site before an update
  later: LaterPacks; // packs that are still to come
  removed: number; // cache entries the manifest no longer names
  manifest: Manifest;
}

/** Every hash a manifest names. */
export const namedBy = (m: Manifest): string[] => [...m.packs.map((p) => p.sha256), ...m.lazy.map((f) => f.sha256)];

/** The hash of a file's bytes: the browser's own where it offers one (secure contexts), else ours. */
export const hashOf = async (data: Uint8Array): Promise<string> =>
  ((globalThis.crypto as Crypto | undefined)?.subtle ? sha256Gently(data) : sha256(data));

// Reads a response body into `into` at `at`, reporting bytes as they arrive; returns the count
async function readBody(response: Response, into: Uint8Array, at: number, onBytes: (n: number) => void): Promise<number> {
  const reader = response.body!.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return n;
    if (at + n + value.length > into.length) throw new Error('a game file is larger than the manifest says');
    into.set(value, at + n);
    n += value.length;
    onBytes(value.length);
  }
}

/** The site's list of files, checked with the server on every visit (an unchanged one answers 304). */
export async function readManifest(site: URL, get: typeof fetch = fetch): Promise<Manifest> {
  const response = await get(new URL('manifest.json', site), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`manifest.json: HTTP ${response.status}`);
  const manifest = (await response.json()) as Manifest;
  if (manifest.format !== 1) throw new Error(`manifest.json: format ${manifest.format} is not known`);
  return manifest;
}

export interface LoadOptions {
  fetch?: typeof fetch;
  status?: (text: string) => void;
  /** The game's files are the player's own (own.ts): what there is of them, and those of this visit
   *  the cache did not take. Nothing is fetched. */
  own?: { manifest: Manifest; blobs: Map<string, Blob> };
  /** What the cache keeps although this visit has no use for it. */
  keep?: Iterable<string>;
  /** For the packs that come after the start; without it, and with `all`, none does. */
  host?: LaterHost;
  all?: boolean;
  /** Of these, the first visit needs those whose name begins with it before the start. */
  first?: string;
}

// A pack made of files that are in packs from before; undefined if one is in none
async function madeFrom(before: Map<string, { pack: string; offset: number }>, pack: ManifestPack, cache: AssetCache): Promise<Uint8Array | undefined> {
  if (!pack.files.every((f) => before.has(f.sha256))) return undefined;
  const data = new Uint8Array(pack.size);
  const blobs = await cache.many([...new Set(pack.files.map((f) => before.get(f.sha256)!.pack))]);
  for (const f of pack.files) {
    const at = before.get(f.sha256)!;
    const part = blobs.get(at.pack)?.slice(at.offset, at.offset + f.size);
    if (part?.size !== f.size) return undefined;
    data.set(new Uint8Array(await part.arrayBuffer()), f.offset);
  }
  return (await hashOf(data)) === pack.sha256 ? data : undefined;
}

// Where the files of the cache's packs are. A visit before P8.2 has not written that down; for those
// the site names the packs it had
async function layouts(site: URL, cache: AssetCache, cached: Set<string>, get: typeof fetch): Promise<Map<string, { pack: string; offset: number }>> {
  const lists: ManifestPack[] = [];
  const mine = await cache.get(LAYOUTS).then((b) => b?.text()).catch(() => undefined);
  if (mine) lists.push(...(JSON.parse(mine) as Earlier).packs);
  else {
    const r = await get(new URL('earlier.json', site), { cache: 'no-cache' }).catch(() => undefined);
    if (r?.ok) lists.push(...((await r.json()) as Earlier).packs);
  }
  return new Map(lists.filter((p) => cached.has(p.sha256)).flatMap((p) => p.files.map((f) => [f.sha256, { pack: p.sha256, offset: f.offset }] as const)));
}

export async function loadAssets(fs: MemFS, prefix: string, site: URL, cache: AssetCache, options: LoadOptions = {}): Promise<LoadResult> {
  const get = options.fetch ?? fetch;
  const status = options.status ?? (() => {});
  const { own } = options;
  // Packs bypass the browser's cache, as this keeps them
  const manifest = own?.manifest ?? await readManifest(site, get);
  const cached = new Set(await cache.keys());
  const later = new LaterPacks(site, cache, options.host ?? { now: () => undefined });
  // On a first visit the game needs these at once
  const first = (p: ManifestPack) => cached.size === 0 && options.first !== undefined && p.id.startsWith(options.first);
  const waits = (p: ManifestPack) => !!p.later && !!options.host && !options.all && !first(p);
  const result: LoadResult = { files: 0, lazy: 0, lazyCached: 0, fetchedBytes: 0, cachedBytes: 0, madeBytes: 0, removed: 0, manifest, later };

  // A pack the cache takes is read from there; one it does not take stays in memory for this visit,
  // and is fetched again at the next
  const keep = async (sha: string, data: Uint8Array): Promise<Blob> => {
    try {
      await cache.put(sha, data);
      return (await cache.get(sha)) ?? new Blob([data as Uint8Array<ArrayBuffer>]);
    } catch {
      return new Blob([data as Uint8Array<ArrayBuffer>]);
    }
  };

  const here = new Map<string, Blob>(); // the packs there are, by hash
  const packHashes = manifest.packs.map((p) => p.sha256);
  status('Loading game files');
  const stored = await cache.many(packHashes.filter((sha) => cached.has(sha))).catch(() => new Map<string, Blob>());
  for (const p of manifest.packs) {
    const blob = stored.get(p.sha256) ?? own?.blobs.get(p.sha256);
    if (blob?.size !== p.size) continue;
    here.set(p.sha256, blob);
    result.cachedBytes += p.size;
  }
  const lacking = () => manifest.packs.filter((p) => !here.has(p.sha256));
  if (own && lacking().length > 0) throw new Error(`the browser no longer has your game files (${lacking()[0].id}); reload the page to choose them again`);

  // An update: what has not changed is in the packs from before
  const old = [...cached].filter((k) => /^[0-9a-f]{64}$/.test(k) && !packHashes.includes(k));
  if (lacking().length > 0 && old.length > 0) {
    const before = await layouts(site, cache, cached, get);
    for (const p of lacking()) {
      const data = await madeFrom(before, p, cache).catch(() => undefined);
      if (!data) continue;
      status('Updating game files');
      here.set(p.sha256, await keep(p.sha256, data));
      result.madeBytes += p.size;
    }
  }

  const now = lacking().filter((p) => !waits(p));
  const toFetch = now.reduce((n, p) => n + sentSize(p), 0);
  let fetched = 0;
  const keeping: Promise<void>[] = [];
  for (const pack of now) {
    const data = new Uint8Array(pack.size);
    const r = await get(new URL(`assets/${pack.sha256}`, site), { cache: 'no-store' });
    if (!r.ok) throw new Error(`game files (${pack.id}): HTTP ${r.status}`);
    const n = await readBody(r, data, 0, (bytes) => {
      fetched += bytes * (sentSize(pack) / pack.size);
      status(`Downloading game files: ${Math.floor((100 * fetched) / Math.max(toFetch, 1))}%`);
    });
    if (n !== pack.size) throw new Error(`game files (${pack.id}): ${n} bytes arrived of ${pack.size}`);
    if ((await hashOf(data)) !== pack.sha256) throw new Error(`game files (${pack.id}) arrived damaged; reload to try again`);
    result.fetchedBytes += data.length;
    keeping.push(keep(pack.sha256, data).then((blob) => { here.set(pack.sha256, blob); }));
  }
  await Promise.all(keeping);

  const begun = new Map<string, OnDemand>(); // files that come in two parts, the first of which is listed
  for (const pack of manifest.packs) {
    const blob = here.get(pack.sha256);
    const wants = pack.files.map((f): OnDemand => ({ sha256: f.sha256, size: f.size, blob: blob?.slice(f.offset, f.offset + f.size), pack: pack.sha256 }));
    pack.files.forEach(({ path, part }, i) => {
      if (part && part.at > 0) {
        const first = begun.get(path);
        if (first?.size !== part.at) throw new Error(`manifest.json: ${path} has no beginning`);
        first.rest = wants[i];
        return;
      }
      fs.addLazy(`${prefix}/${path}`, wants[i], part?.of);
      if (part) begun.set(path, wants[i]);
      result.files++;
    });
    if (!blob) later.add(pack, wants);
  }

  const single = await cache.many(manifest.lazy.filter((f) => cached.has(f.sha256)).map((f) => f.sha256));
  for (const f of manifest.lazy) {
    const blob = single.get(f.sha256) ?? own?.blobs.get(f.sha256);
    const mine = blob?.size === f.size ? blob : undefined;
    if (own && !mine) continue;
    fs.addLazy(`${prefix}/${f.path}`, { sha256: f.sha256, size: f.size, blob: mine });
    result.lazy++;
    if (mine) result.lazyCached++;
  }

  // What the next update makes its packs from, and nothing the site no longer has
  if (!own && (result.fetchedBytes + result.madeBytes > 0 || later.left > 0 || !cached.has(LAYOUTS)))
    await cache.put(LAYOUTS, new Blob([JSON.stringify({ packs: manifest.packs } satisfies Earlier)])).catch(() => {});
  const named = new Set([...namedBy(manifest), LAYOUTS, ...options.keep ?? []]);
  const stale = [...cached].filter((k) => !named.has(k));
  if (stale.length > 0) await cache.remove(stale).catch(() => {});
  result.removed = stale.length;
  return result;
}

/** A synchronous GET, of a part of the file if given; undefined when it fails. The server may give the
 *  whole all the same. The game stands still meanwhile, so a connection that has died without a word is
 *  given up: after half a minute, and more for `size` bytes on a very slow line (a quarter of a Mbit/s).
 *  XMLHttpRequest, which workers may use synchronously. */
export function syncGet(url: string, part?: Part, size = 0): Uint8Array | undefined {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.timeout = 30000 + Math.round((part ? part.end - part.from : size) / 30);
    if (part) xhr.setRequestHeader('range', rangeOf(part));
    xhr.responseType = 'arraybuffer';
    xhr.send();
    return xhr.status === 200 || xhr.status === 206 ? new Uint8Array(xhr.response as ArrayBuffer) : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a blob at once, which workers may; undefined when the browser no longer has it. */
export function syncRead(blob: Blob): Uint8Array | undefined {
  try {
    return new Uint8Array(new FileReaderSync().readAsArrayBuffer(blob));
  } catch {
    return undefined;
  }
}

/**
 * MemFS.fetchLazy: reads a file the browser has; otherwise fetches, checks and keeps it. A file of a
 * pack that is not here yet brings the whole pack (`later`). Without a site (the player's own files)
 * nothing is fetched.
 */
export function lazyFetcher(
  site: URL | undefined,
  cache: AssetCache,
  get: (url: string, part?: Part, size?: number) => Uint8Array | undefined = syncGet,
  report: (text: string) => void = () => {},
  read: (blob: Blob) => Uint8Array | undefined = syncRead,
  later: () => LaterPacks | undefined = () => undefined,
): (want: OnDemand, path: string) => Uint8Array | undefined {
  return (want, path) => {
    if (want.pack && !want.blob) later()?.now(want.pack);
    const here = want.blob && read(want.blob);
    if (here?.length === want.size) {
      if (!want.pack) report(`read ${path} (${(here.length / 1024).toFixed(0)} KB)`);
      return here;
    }
    if (!site || want.pack) {
      report(`could not read ${path}`);
      return undefined;
    }
    const data = get(new URL(`assets/${want.sha256}`, site).href, undefined, want.size);
    if (!data || data.length !== want.size || sha256(data) !== want.sha256) {
      report(`could not fetch ${path}`);
      return undefined;
    }
    report(`fetched ${path} (${(data.length / 1024).toFixed(0)} KB)`);
    cache.put(want.sha256, data).catch(() => {});
    return data;
  };
}

/** A sound of the game: a unit's voice, a notification, a sound of a scripted map; music is not one. */
export const isSound = (path: string): boolean => /\.(wav|ogg)$/i.test(path) && !/(^|\/)music\//i.test(path);

/**
 * Fetches the other on-demand sounds of a folder in the background, one after another, once the
 * game has opened one of them: a unit's other voices, a map's other sounds. Opening a file holds
 * the game up for as long as the fetch takes (lazyFetcher); this way it happens once for a unit
 * or a map, not at every new word. Resolves to the number fetched; a folder under way is left.
 */
export function besideFetcher(
  site: URL,
  cache: AssetCache,
  get: typeof fetch = fetch,
  report: (text: string) => void = () => {},
): (file: VFile) => Promise<number> {
  const underWay = new Set<object>();
  return async (file) => {
    const dir = file.parent;
    if (!dir || underWay.has(dir)) return 0;
    underWay.add(dir);
    let fetched = 0;
    let bytes = 0;
    try {
      for (const node of [...dir.children.values()]) {
        // The game may have opened it meanwhile, or changed or deleted it
        if (node.kind !== 'file' || node === file || !node.lazy || node.lazy.blob || node.lazy.pack || !isSound(node.name)) continue;
        const want = node.lazy;
        const r = await get(new URL(`assets/${want.sha256}`, site), { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = new Uint8Array(await r.arrayBuffer());
        if (data.length !== want.size || (await hashOf(data)) !== want.sha256) throw new Error(`${node.name} arrived damaged`);
        cache.put(want.sha256, data).catch(() => {});
        fetched++;
        bytes += data.length;
        if (node.lazy !== want) continue;
        node.data = data;
        node.lazy = undefined;
      }
    } catch (e) {
      // Offline, or the server refused: each file is still fetched when the game opens it
      report(`sounds beside ${file.name}: ${e instanceof Error ? e.message : e}`);
    } finally {
      underWay.delete(dir);
    }
    if (fetched > 0) report(`fetched ${fetched} more sounds beside ${file.name} (${(bytes / 1024).toFixed(0)} KB)`);
    return fetched;
  };
}
