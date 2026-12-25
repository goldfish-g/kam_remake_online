// The game's files from the site (Docs/WebPort/DESIGN.md 6.4, 7.1 and 7.3, URL source; work
// package P5.6). manifest.json names the packs and the on-demand files by SHA-256. Packs are kept
// in a cache (IndexedDB database kmr-assets in the browser, web/worker/idb.ts) and fetched only
// when the cache lacks them, so a repeat visit fetches the manifest alone. Every fetched file is
// checked against its hash before it is used or kept. On-demand files are listed in the file
// system with their size and fetched, synchronously, the first time the game opens one. Of those
// the cache has already, only the handle is taken at start (a Blob); the game's opening one reads it.
//
// The other source, the player's own installation (7.3, work package P5.7), is own.ts: it fills the
// same cache, and the game then starts from here with nothing fetched (`own`).
import { sha256 } from '../wasi/sha256.ts';
import type { MemFS, VFile } from '../wasi/vfs.ts';
import type { Manifest } from '../tools/pack.ts';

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
  removed: number; // cache entries the manifest no longer names
  manifest: Manifest;
}

/** Every hash a manifest names. */
export const namedBy = (m: Manifest): string[] => [...m.packs.map((p) => p.sha256), ...m.lazy.map((f) => f.sha256)];

/** The hash of a file's bytes: the browser's own where it offers one (secure contexts), else ours. */
export async function hashOf(data: Uint8Array): Promise<string> {
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  if (!subtle) return sha256(data);
  const digest = new Uint8Array(await subtle.digest('SHA-256', data));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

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
}

export async function loadAssets(fs: MemFS, prefix: string, site: URL, cache: AssetCache, options: LoadOptions = {}): Promise<LoadResult> {
  const get = options.fetch ?? fetch;
  const status = options.status ?? (() => {});
  const { own } = options;
  // Packs bypass the browser's cache, as this keeps them
  const manifest = own?.manifest ?? await readManifest(site, get);
  const kept = async (sha: string) => (cached.has(sha) ? await cache.get(sha).catch(() => undefined) : undefined) ?? own?.blobs.get(sha);

  const cached = new Set(await cache.keys());
  const missing = manifest.packs.filter((p) => !cached.has(p.sha256));
  const toFetch = missing.reduce((n, p) => n + p.size, 0);
  let fetched = 0;
  const result: LoadResult = { files: 0, lazy: 0, lazyCached: 0, fetchedBytes: 0, cachedBytes: 0, removed: 0, manifest };
  const keeping: Promise<void>[] = [];

  for (const pack of manifest.packs) {
    let data: Uint8Array;
    const blob = await kept(pack.sha256);
    if (blob && blob.size === pack.size) {
      status('Loading game files');
      data = new Uint8Array(await blob.arrayBuffer());
      result.cachedBytes += data.length;
    } else {
      if (own) throw new Error(`the browser no longer has your game files (${pack.id}); reload the page to choose them again`);
      data = new Uint8Array(pack.size);
      const r = await get(new URL(`assets/${pack.sha256}`, site), { cache: 'no-store' });
      if (!r.ok) throw new Error(`game files (${pack.id}): HTTP ${r.status}`);
      const n = await readBody(r, data, 0, (bytes) => {
        fetched += bytes;
        status(`Downloading game files: ${Math.floor((100 * fetched) / Math.max(toFetch, 1))}%`);
      });
      if (n !== pack.size) throw new Error(`game files (${pack.id}): ${n} bytes arrived of ${pack.size}`);
      status('Checking game files');
      if ((await hashOf(data)) !== pack.sha256) throw new Error(`game files (${pack.id}) arrived damaged; reload to try again`);
      result.fetchedBytes += data.length;
      keeping.push(cache.put(pack.sha256, data));
    }
    for (const f of pack.files) fs.writeFile(`${prefix}/${f.path}`, data.subarray(f.offset, f.offset + f.size));
    result.files += pack.files.length;
  }

  const here = await cache.many(manifest.lazy.filter((f) => cached.has(f.sha256)).map((f) => f.sha256));
  for (const f of manifest.lazy) {
    const blob = here.get(f.sha256) ?? own?.blobs.get(f.sha256);
    const mine = blob?.size === f.size ? blob : undefined;
    if (own && !mine) continue;
    fs.addLazy(`${prefix}/${f.path}`, f.size, f.sha256).lazy!.blob = mine;
    result.lazy++;
    if (mine) result.lazyCached++;
  }

  // Keeping new packs may fail (storage full): the game still runs, and fetches them next time
  await Promise.all(keeping.map((k) => k.catch(() => {})));
  const named = new Set([...namedBy(manifest), ...options.keep ?? []]);
  const stale = [...cached].filter((k) => !named.has(k));
  if (stale.length > 0) await cache.remove(stale).catch(() => {});
  result.removed = stale.length;
  return result;
}

/** A synchronous GET; undefined when it fails. XMLHttpRequest, which workers may use synchronously. */
export function syncGet(url: string): Uint8Array | undefined {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.responseType = 'arraybuffer';
    xhr.send();
    return xhr.status === 200 ? new Uint8Array(xhr.response as ArrayBuffer) : undefined;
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
 * MemFS.fetchLazy: reads an on-demand file the browser has; otherwise fetches, checks and keeps it.
 * Without a site (the player's own files) nothing is fetched.
 */
export function lazyFetcher(
  site: URL | undefined,
  cache: AssetCache,
  get: (url: string) => Uint8Array | undefined = syncGet,
  report: (text: string) => void = () => {},
  read: (blob: Blob) => Uint8Array | undefined = syncRead,
): (file: VFile, path: string) => Uint8Array | undefined {
  return (file, path) => {
    const want = file.lazy!;
    const here = want.blob && read(want.blob);
    if (here?.length === want.size) {
      report(`read ${path} (${(here.length / 1024).toFixed(0)} KB)`);
      return here;
    }
    if (!site) {
      report(`could not read ${path}`);
      return undefined;
    }
    const data = get(new URL(`assets/${want.sha256}`, site).href);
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
        if (node.kind !== 'file' || node === file || !node.lazy || node.lazy.blob || !isSound(node.name)) continue;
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
