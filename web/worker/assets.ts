// The game's files from the site (Docs/WebPort/DESIGN.md 6.4, 7.1 and 7.3, URL source; work
// package P5.6). manifest.json names the packs and the on-demand files by SHA-256. Packs are kept
// in a cache (IndexedDB database kmr-assets in the browser, web/worker/idb.ts) and fetched only
// when the cache lacks them, so a repeat visit fetches the manifest alone. Every fetched file is
// checked against its hash before it is used or kept. On-demand files are listed in the file
// system with their size and fetched, synchronously, the first time the game opens one; those
// already fetched once come from the cache at start.
import { sha256 } from '../wasi/sha256.ts';
import type { MemFS, VFile } from '../wasi/vfs.ts';
import type { Manifest } from '../tools/pack.ts';

export interface AssetCache {
  get(sha: string): Promise<Uint8Array | undefined>;
  put(sha: string, data: Uint8Array): Promise<void>;
  keys(): Promise<string[]>;
  remove(shas: string[]): Promise<void>;
}

/** A cache in memory, for tests and for browsers where IndexedDB cannot be opened. */
export class MemoryAssetCache implements AssetCache {
  items: Map<string, Uint8Array> = new Map();
  async get(sha: string) { return this.items.get(sha); }
  async put(sha: string, data: Uint8Array) { this.items.set(sha, data); }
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

// The hash of fetched bytes: the browser's own where it offers one (secure contexts), else ours
async function hashOf(data: Uint8Array): Promise<string> {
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

export async function loadAssets(
  fs: MemFS,
  prefix: string,
  site: URL,
  cache: AssetCache,
  options: { fetch?: typeof fetch; status?: (text: string) => void } = {},
): Promise<LoadResult> {
  const get = options.fetch ?? fetch;
  const status = options.status ?? (() => {});
  // The manifest is checked with the server on every visit (an unchanged one answers 304); packs
  // bypass the browser's cache, as this keeps them
  const response = await get(new URL('manifest.json', site), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`manifest.json: HTTP ${response.status}`);
  const manifest = (await response.json()) as Manifest;
  if (manifest.format !== 1) throw new Error(`manifest.json: format ${manifest.format} is not known`);

  const cached = new Set(await cache.keys());
  const missing = manifest.packs.filter((p) => !cached.has(p.sha256));
  const toFetch = missing.reduce((n, p) => n + p.size, 0);
  let fetched = 0;
  const result: LoadResult = { files: 0, lazy: 0, lazyCached: 0, fetchedBytes: 0, cachedBytes: 0, removed: 0, manifest };
  const keeping: Promise<void>[] = [];

  for (const pack of manifest.packs) {
    let data = cached.has(pack.sha256) ? await cache.get(pack.sha256) : undefined;
    if (data && data.length === pack.size) {
      status('Loading game files');
      result.cachedBytes += data.length;
    } else {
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

  for (const f of manifest.lazy) {
    const file = fs.addLazy(`${prefix}/${f.path}`, f.size, f.sha256);
    result.lazy++;
    if (cached.has(f.sha256)) {
      const data = await cache.get(f.sha256);
      if (data && data.length === f.size) {
        file.data = data;
        file.lazy = undefined;
        result.lazyCached++;
      }
    }
  }

  // Keeping new packs may fail (storage full): the game still runs, and fetches them next time
  await Promise.all(keeping.map((k) => k.catch(() => {})));
  const named = new Set([...manifest.packs.map((p) => p.sha256), ...manifest.lazy.map((f) => f.sha256)]);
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

/** MemFS.fetchLazy for the site: fetches, checks and keeps an on-demand file. */
export function lazyFetcher(
  site: URL,
  cache: AssetCache,
  get: (url: string) => Uint8Array | undefined = syncGet,
  report: (text: string) => void = () => {},
): (file: VFile, path: string) => Uint8Array | undefined {
  return (file, path) => {
    const want = file.lazy!;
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
