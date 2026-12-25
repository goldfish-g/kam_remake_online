// Game files that come after the start (Docs/WebPort/DESIGN.md 7.2; work package P8.2). The main menu
// needs a quarter of what the packs hold. The other packs are listed in the file system from the
// beginning, with every file's size, and arrive while the game runs, one after another. When the game
// opens a file whose pack is not here yet, that pack is fetched at once, and the game waits for it. A
// pack marked 'asked' comes in no other way.
//
// Files of these packs stay where the browser keeps them, on the disk; the game's opening one reads
// it (MemFS.materialize), and most of the memory is free again afterwards (MemFS.closed).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { OnDemand } from '../wasi/vfs.ts';
import type { ManifestPack } from '../tools/pack.ts';
import type { AssetCache } from './assets.ts';
import { sha256, sha256Gently } from '../wasi/sha256.ts';

export interface LaterHost {
  /** How far it is: bytes here of those that were missing at the start. */
  progress?(here: number, of: number): void;
  /** The game waits for this pack; undefined: no longer. */
  waiting?(pack?: ManifestPack): void;
  report?(text: string): void;
  fetch?: typeof fetch;
  /** Fetches at once, holding this thread up; undefined when it fails. */
  now(url: string): Uint8Array | undefined;
  /** Waits; for tests. */
  sleep?(ms: number): Promise<void>;
}

interface Waiting { pack: ManifestPack; files: OnDemand[] }

// Gives files of a pack their places in it
const placeIn = (pack: ManifestPack, blob: Blob, files: OnDemand[]): void =>
  pack.files.forEach((f, i) => { files[i].blob = blob.slice(f.offset, f.offset + f.size); });

export class LaterPacks {
  private site: URL;
  private cache: AssetCache;
  private host: LaterHost;
  private list = new Map<string, Waiting>(); // by hash, in the order they are fetched
  private under: { sha: string; abort: AbortController } | undefined;
  private total = 0;
  private here = 0;

  constructor(site: URL, cache: AssetCache, host: LaterHost) {
    this.site = site;
    this.cache = cache;
    this.host = host;
  }

  /** A pack to fetch later, and its files as the file system lists them, in the pack's order. */
  add(pack: ManifestPack, files: OnDemand[]): void {
    this.list.set(pack.sha256, { pack, files });
    if (pack.later !== 'asked') this.total += pack.size;
  }

  private get next(): Waiting | undefined { return [...this.list.values()].find((w) => w.pack.later !== 'asked'); }

  /** How many are still to come by themselves. */
  get left(): number { return [...this.list.values()].filter((w) => w.pack.later !== 'asked').length; }

  private url(pack: ManifestPack): URL { return new URL(`assets/${pack.sha256}`, this.site); }

  // Its files can be read from now on. Once the browser has stored it, they are read from there
  private async arrived({ pack, files }: Waiting, data: Uint8Array): Promise<void> {
    this.list.delete(pack.sha256);
    placeIn(pack, new Blob([data as Uint8Array<ArrayBuffer>]), files);
    if (pack.later !== 'asked') this.host.progress?.(this.here += pack.size, this.total);
    try {
      await this.cache.put(pack.sha256, data);
      const kept = await this.cache.get(pack.sha256);
      if (kept?.size === pack.size) placeIn(pack, kept, files);
    } catch (e) {
      // Storage full: it stays in memory for this visit, and is fetched again at the next
      this.host.report?.(`${pack.id} was not kept: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** The game opens a file of this pack: it is here when this returns true. */
  now(sha: string): boolean {
    const w = this.list.get(sha);
    if (!w) return true;
    if (this.under?.sha === sha) this.under.abort.abort();
    this.host.waiting?.(w.pack);
    try {
      for (let i = 0; i < 3; i++) {
        const data = this.host.now(this.url(w.pack).href);
        if (data?.length !== w.pack.size || sha256(data) !== sha) continue;
        this.host.report?.(`fetched ${w.pack.id} while the game waited (${(data.length / 1048576).toFixed(1)} MB)`);
        void this.arrived(w, data);
        return true;
      }
      this.host.report?.(`could not fetch ${w.pack.id}`);
      return false;
    } finally {
      this.host.waiting?.();
    }
  }

  /** Fetches one after another until none is left. Without a connection it tries again, less and less often. */
  async run(): Promise<void> {
    const get = this.host.fetch ?? fetch;
    const sleep = this.host.sleep ?? ((ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); }));
    let failures = 0;
    for (let w = this.next; w; w = this.next) {
      const { pack } = w;
      const abort = new AbortController();
      this.under = { sha: pack.sha256, abort };
      let arrived = 0;
      try {
        const r = await get(this.url(pack), { cache: 'no-store', signal: abort.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = new Uint8Array(pack.size);
        const reader = r.body!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (arrived + value.length > data.length) throw new Error('it is larger than it should be');
          data.set(value, arrived);
          arrived += value.length;
          this.host.progress?.(this.here + arrived, this.total);
        }
        // The game is running on this thread: its pictures must not wait for the check
        if (arrived !== pack.size || (await sha256Gently(data)) !== pack.sha256) throw new Error('it arrived damaged');
        // The game may have fetched it itself while this was waiting
        if (this.list.has(pack.sha256)) await this.arrived(w, data);
        failures = 0;
      } catch (e) {
        if (abort.signal.aborted) continue;
        failures++;
        this.host.report?.(`${pack.id}: ${e instanceof Error ? e.message : e}; trying again`);
        await sleep(Math.min(60000, 2000 * 2 ** failures));
      } finally {
        this.under = undefined;
      }
    }
  }
}
