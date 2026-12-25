// Game files that come after the start (Docs/WebPort/DESIGN.md 7.2; work package P8.2). The main menu
// needs a quarter of what the packs hold. The other packs are listed in the file system from the
// beginning, with every file's size, and arrive while the game runs, one after another. When the game
// opens a file whose pack is not here yet, that pack is fetched at once, and the game waits for it. A
// pack marked 'asked' comes in no other way. A download that broke off, or that the game cannot wait
// for, goes on from where it was, unless the whole pack compressed is less than what is missing.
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
  /** The game waits for this pack, of which so many bytes are to come; undefined: no longer. */
  waiting?(pack?: ManifestPack, missing?: number): void;
  report?(text: string): void;
  fetch?: typeof fetch;
  /** Fetches at once, holding this thread up: all of it, or what follows the first `from` bytes;
   *  undefined when it fails. */
  now(url: string, from?: number): Uint8Array | undefined;
  /** Waits; for tests. */
  sleep?(ms: number): Promise<void>;
}

// A pack to come: what the file system lists of it, and the first bytes of it, if any are here
interface Waiting { pack: ManifestPack; files: OnDemand[]; data?: Uint8Array; arrived: number }

/** The bytes a pack takes on its way here. */
export const sentSize = (p: ManifestPack): number => p.sent ?? p.size;
// Part of a pack comes uncompressed
const goesOn = ({ pack, arrived }: Waiting): boolean => arrived > 0 && pack.size - arrived < sentSize(pack);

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
    this.list.set(pack.sha256, { pack, files, arrived: 0 });
    if (pack.later !== 'asked') this.total += sentSize(pack);
  }

  private get next(): Waiting | undefined { return [...this.list.values()].find((w) => w.pack.later !== 'asked'); }

  /** How many are still to come by themselves. */
  get left(): number { return [...this.list.values()].filter((w) => w.pack.later !== 'asked').length; }

  private url(pack: ManifestPack): URL { return new URL(`assets/${pack.sha256}`, this.site); }

  // Its files can be read from now on. Once the browser has stored it, they are read from there
  private async arrived({ pack, files }: Waiting, data: Uint8Array): Promise<void> {
    this.list.delete(pack.sha256);
    placeIn(pack, new Blob([data as Uint8Array<ArrayBuffer>]), files);
    if (pack.later !== 'asked') this.host.progress?.(this.here += sentSize(pack), this.total);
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
    const { size } = w.pack;
    const url = this.url(w.pack).href;
    let from = goesOn(w) ? w.arrived : 0;
    this.host.waiting?.(w.pack, from > 0 ? size - from : sentSize(w.pack));
    try {
      for (let i = 0; i < 3; i++, from = 0) {
        let data = this.host.now(url, from || undefined);
        if (data?.length !== size - from) continue;
        if (from > 0) {
          w.data!.set(data, from);
          data = w.data!;
        }
        if (sha256(data) !== sha) {
          w.arrived = 0;
          continue;
        }
        this.host.report?.(`fetched ${w.pack.id} while the game waited (${(size / 1048576).toFixed(1)} MB${from > 0 ? `, ${(from / 1048576).toFixed(1)} of them were here` : ''})`);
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
      const data = w.data ??= new Uint8Array(pack.size);
      if (!goesOn(w)) w.arrived = 0;
      const from = w.arrived;
      let answered = false;
      try {
        const r = await get(this.url(pack), { cache: 'no-store', signal: abort.signal, ...(from > 0 ? { headers: { range: `bytes=${from}-` } } : {}) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        answered = true;
        if (r.status !== 206) w.arrived = 0; // the whole, whether asked for or not
        const reader = r.body!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (abort.signal.aborted) throw new Error('called off');
          if (done) break;
          if (w.arrived + value.length > data.length) {
            w.arrived = 0;
            throw new Error('it is larger than it should be');
          }
          data.set(value, w.arrived);
          w.arrived += value.length;
          this.host.progress?.(this.here + sentSize(pack) * (w.arrived / pack.size), this.total);
        }
        if (w.arrived < pack.size) throw new Error('it broke off');
        // The game is running on this thread: its pictures must not wait for the check
        if ((await sha256Gently(data)) !== pack.sha256) {
          w.arrived = 0;
          throw new Error('it arrived damaged');
        }
        // The game may have fetched it itself while this was waiting
        if (this.list.has(pack.sha256)) await this.arrived(w, data);
        failures = 0;
      } catch (e) {
        if (abort.signal.aborted) continue;
        // An answer that brought nothing on: from the beginning next time. One that brought something:
        // the connection is there
        if (answered && w.arrived <= from) w.arrived = 0;
        else if (answered) failures = 0;
        failures++;
        this.host.report?.(`${pack.id}: ${e instanceof Error ? e.message : e}; trying again`);
        await sleep(Math.min(60000, 2000 * 2 ** failures));
      } finally {
        this.under = undefined;
      }
    }
  }
}
