// Game files that come after the start (Docs/WebPort/DESIGN.md 7.2; work package P8.2). The main menu
// needs a quarter of what the packs hold. The other packs are listed in the file system from the
// beginning, with every file's size, and arrive while the game runs, one after another. When the game
// opens a file whose pack is not here yet, that pack is fetched at once, and the game waits for it. A
// pack marked 'asked' comes in no other way. A download that broke off, or that the game cannot wait
// for, goes on from where it was, unless the whole pack compressed is less than what is missing. In a
// room with others the game does not wait but asks for what it will want (soon), as their server gives
// up who is silent for 20 seconds. What
// compression does not shrink comes in pieces: Chromium goes on loading what is called off for as long
// as the game holds this thread up, so it should not be much.
//
// Files of these packs stay where the browser keeps them, on the disk; the game's opening one reads
// it (MemFS.materialize), and most of the memory is free again afterwards (MemFS.closed).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { OnDemand } from '../wasi/vfs.ts';
import type { ManifestPack } from '../tools/pack.ts';
import type { AssetCache } from './assets.ts';
import type { Get } from './download.ts';
import { sha256, sha256Gently } from '../wasi/sha256.ts';

/** The bytes of a file from `from` up to `end`, without that one. */
export interface Part { from: number; end: number }
export const rangeOf = ({ from, end }: Part): string => `bytes=${from}-${end - 1}`;

export interface LaterHost {
  /** How far it is: bytes here of those that were missing at the start. */
  progress?(here: number, of: number): void;
  /** The game waits for this pack, of which so many bytes are to come; undefined: no longer. */
  waiting?(pack?: ManifestPack, missing?: number): void;
  /** The game has asked for a file of this pack, and it cannot be had. */
  failed?(pack: ManifestPack): void;
  report?(text: string): void;
  fetch?: Get;
  /** Fetches at once, holding this thread up; undefined when it fails. Of a part asked for, the server
   *  may give the whole all the same. */
  now(url: string, part?: Part, size?: number): Uint8Array | undefined;
  /** Waits; for tests. */
  sleep?(ms: number): Promise<void>;
}

// A pack to come: what the file system lists of it, and the first bytes of it, if any are here
interface Waiting { pack: ManifestPack; files: OnDemand[]; data?: Uint8Array; arrived: number; faults: number }
// So often a pack may come damaged, or not be on the server, before it is left alone until the next visit
const FAULTS = 3;
const comes = ({ pack, faults }: Waiting): boolean => pack.later !== 'asked' && faults < FAULTS;
// What every game opens as it begins
const EVERY_GAME = ['units', 'sounds'];

/** The bytes a pack takes on its way here. */
export const sentSize = (p: ManifestPack): number => p.sent ?? p.size;
// Whether to ask for what is missing alone, which comes uncompressed
const inParts = ({ pack, arrived }: Waiting): boolean => pack.size - arrived <= sentSize(pack);
const PIECE = 1048576;
// How long the game's own tries rest after one that failed
const AGAIN_MS = 3000;

// Gives files of a pack their places in it
const placeIn = (pack: ManifestPack, blob: Blob, files: OnDemand[]): void =>
  pack.files.forEach((f, i) => { files[i].blob = blob.slice(f.offset, f.offset + f.size); });

export class LaterPacks {
  private site: URL;
  private cache: AssetCache;
  private host: LaterHost;
  private list = new Map<string, Waiting>(); // by hash, in the order they are fetched
  private under: { sha: string; abort: AbortController } | undefined;
  private failedAt = -Infinity; // when the game last asked in vain
  private wanted = new Set<string>(); // by hash: asked for with soon()
  private spare: ArrayBuffer | undefined; // what the last pack was loaded into
  private total = 0;
  private here = 0;

  constructor(site: URL, cache: AssetCache, host: LaterHost) {
    this.site = site;
    this.cache = cache;
    this.host = host;
  }

  /** A pack to fetch later, and its files as the file system lists them, in the pack's order. */
  add(pack: ManifestPack, files: OnDemand[]): void {
    this.list.set(pack.sha256, { pack, files, arrived: 0, faults: 0 });
    if (pack.later !== 'asked') this.total += sentSize(pack);
  }

  private get next(): Waiting | undefined {
    const all = [...this.list.values()].filter(comes);
    const first = this.wanted.size > 0
      ? all.find((w) => EVERY_GAME.includes(w.pack.id)) ?? all.find((w) => this.wanted.has(w.pack.sha256)) : undefined;
    return first ?? all[0];
  }

  /** What every game needs is still to come. */
  get basics(): boolean { return [...this.list.values()].some((w) => comes(w) && EVERY_GAME.includes(w.pack.id)); }

  /** How many are still to come by themselves. */
  get left(): number { return [...this.list.values()].filter(comes).length; }

  // Where the pack is loaded into. One place serves all of them, one after another: what is thrown away
  // is cleared by the browser much later, and all packs together are some 200 MB
  private place(w: Waiting): Uint8Array {
    if (!w.data) {
      const fits = this.spare && this.spare.byteLength >= w.pack.size;
      w.data = fits ? new Uint8Array(this.spare!, 0, w.pack.size) : new Uint8Array(w.pack.size);
      if (fits) this.spare = undefined;
    }
    return w.data;
  }

  private url(pack: ManifestPack): URL { return new URL(`assets/${pack.sha256}`, this.site); }

  // Its files can be read from now on. Once the browser has stored it, they are read from there
  private async arrived({ pack, files }: Waiting, data: Uint8Array, blob = new Blob([data as Uint8Array<ArrayBuffer>])): Promise<void> {
    this.list.delete(pack.sha256);
    if (data.buffer.byteLength > (this.spare?.byteLength ?? 0)) this.spare = data.buffer as ArrayBuffer;
    placeIn(pack, blob, files);
    if (pack.later !== 'asked') this.host.progress?.(this.here += sentSize(pack), this.total);
    try {
      await this.cache.put(pack.sha256, blob);
      const kept = await this.cache.get(pack.sha256);
      if (kept?.size === pack.size) placeIn(pack, kept, files);
    } catch (e) {
      // Storage full: it stays in memory for this visit, and is fetched again at the next
      this.host.report?.(`${pack.id} was not kept: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** The game will open a file of this pack and goes on meanwhile: how many bytes are still to come, 0 when the
   *  file can be opened. The pack comes before the others now, though after what every game needs. */
  soon(sha: string): number {
    const w = this.list.get(sha);
    if (!w || !comes(w)) return 0;
    this.wanted.add(sha);
    return Math.max(1, inParts(w) ? w.pack.size - w.arrived : sentSize(w.pack));
  }

  /** The game opens a file of this pack: it is here when this returns true. */
  now(sha: string): boolean {
    const w = this.list.get(sha);
    if (!w) return true;
    // The game may go through a hundred maps one after another, and stands still for every try
    if (Date.now() - this.failedAt < AGAIN_MS) return false;
    if (this.under?.sha === sha) this.under.abort.abort();
    const { size } = w.pack;
    const url = this.url(w.pack).href;
    const data = this.place(w);
    const had = inParts(w) ? w.arrived : 0;
    try {
      for (let failures = 0; failures < 3;) {
        // In pieces the player sees it getting less
        const parts = inParts(w);
        const from = parts ? w.arrived : 0;
        const end = parts ? Math.min(from + PIECE, size) : size;
        if (from < size) { // otherwise all is here, and was being checked
          this.host.waiting?.(w.pack, parts ? size - from : sentSize(w.pack));
          const asked = Date.now();
          const got = this.host.now(url, parts ? { from, end } : undefined, sentSize(w.pack));
          if (got?.length === size) data.set(got); // the whole, whether asked for or not
          else if (parts && got?.length === end - from) {
            data.set(got, from);
            w.arrived = end;
            if (end < size) continue;
          } else {
            // Refused at once: again. No answer for long: the player has waited enough
            failures += Date.now() - asked > 20000 ? 3 : 1;
            continue;
          }
        }
        if (sha256(data) !== sha) {
          w.arrived = 0;
          failures++;
          continue;
        }
        this.host.report?.(`fetched ${w.pack.id} while the game waited (${(size / 1048576).toFixed(1)} MB${had > 0 ? `, ${(had / 1048576).toFixed(1)} of them were here` : ''})`);
        void this.arrived(w, data);
        return true;
      }
      this.host.report?.(`could not fetch ${w.pack.id}`);
      this.host.failed?.(w.pack);
      this.failedAt = Date.now();
      return false;
    } finally {
      this.host.waiting?.();
    }
  }

  /** Fetches one after another until none is left. Without a connection it tries again, less and less often. */
  async run(): Promise<void> {
    const get = this.host.fetch ?? (fetch as Get);
    const sleep = this.host.sleep ?? ((ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); }));
    let failures = 0;
    for (let w = this.next; w; w = this.next) {
      const { pack } = w;
      const abort = new AbortController();
      this.under = { sha: pack.sha256, abort };
      const data = this.place(w);
      const parts = inParts(w);
      if (!parts) w.arrived = 0;
      const from = w.arrived;
      let end = Math.min(from + PIECE, pack.size);
      let answered = false;
      try {
        const r = await get(this.url(pack), { cache: 'no-store', signal: abort.signal, ...(parts ? { headers: { range: rangeOf({ from, end }) } } : {}) });
        if (r.status === 404) w.faults++;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        answered = true;
        if (r.status !== 206) { // the whole, whether asked for or not
          w.arrived = 0;
          end = pack.size;
        }
        const reader = r.body!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (abort.signal.aborted) throw new Error('called off');
          if (done || !value) break;
          if (w.arrived + value.length > end) {
            w.arrived = 0;
            throw new Error('it is larger than it should be');
          }
          data.set(value, w.arrived);
          w.arrived += value.length;
          this.host.progress?.(this.here + sentSize(pack) * (w.arrived / pack.size), this.total);
        }
        if (w.arrived < end) throw new Error('it broke off');
        if (end < pack.size) { // to the next piece
          failures = 0;
          continue;
        }
        // The game is running on this thread: its pictures must not wait for the check
        const whole = r.whole?.();
        if ((whole?.sha256 ?? await sha256Gently(data)) !== pack.sha256) {
          w.arrived = 0;
          w.faults++;
          throw new Error('it arrived damaged');
        }
        // The game may have fetched it itself while this was waiting
        if (this.list.has(pack.sha256)) {
          await this.arrived(w, data, whole?.blob);
          this.host.report?.(`${pack.id} is here`);
        }
        failures = 0;
      } catch (e) {
        if (abort.signal.aborted) continue;
        if (!comes(w)) {
          this.host.report?.(`${pack.id}: ${e instanceof Error ? e.message : e}; left out`);
          this.host.progress?.(this.here += sentSize(pack), this.total);
          continue;
        }
        // An answer that brought nothing on: from the beginning next time. One that brought something:
        // the connection is there
        if (answered && w.arrived <= from) w.arrived = 0;
        else if (answered && w.arrived > 0) failures = 0;
        failures++;
        this.host.report?.(`${pack.id}: ${e instanceof Error ? e.message : e}; trying again`);
        await sleep(Math.min(60000, 2000 * 2 ** failures));
      } finally {
        this.under = undefined;
      }
    }
    this.spare = undefined; // as large as the largest pack, for the whole visit otherwise
  }
}
