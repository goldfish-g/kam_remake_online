// Persistence of what the game writes (Docs/WebPort/DESIGN.md 6.3; work package P5.5). The file
// system records every path the game changes (vfs.ts); this writes them to a store, and at start
// applies the store over the base. The store is IndexedDB in the browser (web/worker/idb.ts) and
// a map in tests.
//
// A record is a file (its bytes and modification time) or a whiteout: a base file the game deleted
// or renamed away. A file of the game's own that it deleted has no record.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { pathKey } from './vfs.ts';
import type { MemFS, VFile } from './vfs.ts';

export interface StoredFile {
  key: string; // pathKey of path
  path: string; // absolute, as spelled
  data?: Uint8Array;
  mtimeMs?: number;
  whiteout?: boolean;
}

export interface FileStore {
  all(): Promise<StoredFile[]>;
  /** Puts and removes in one transaction. */
  apply(put: StoredFile[], remove: string[]): Promise<void>;
}

/** The game folder's log files: only the newest LOGS_KEPT are kept (the game starts one a session). */
export const LOGS_DIR = '/kmr/logs/';
export const LOGS_KEPT = 5;

/**
 * Applies stored records over the base. Returns how many files were restored and the keys of
 * records to drop from the store: logs beyond the newest LOGS_KEPT. Records no change.
 */
export function restore(fs: MemFS, records: StoredFile[]): { restored: number; removed: number; drop: string[]; kept: string[] } {
  const logs = records
    .filter((r) => !r.whiteout && r.key.startsWith(LOGS_DIR) && !r.key.slice(LOGS_DIR.length).includes('/'))
    .sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0));
  const drop = new Set(logs.slice(LOGS_KEPT).map((r) => r.key));
  let removed = 0;
  const kept: string[] = [];
  for (const r of records) {
    if (drop.has(r.key)) continue;
    if (r.whiteout) {
      const where = fs.resolveParent(fs.root, r.path);
      const node = where && fs.child(where.parent, where.name);
      if (where && node && node.kind === 'file') {
        fs.detach(where.parent, where.name);
        removed++;
      }
    } else if (r.data) {
      // A path the base now holds a file along (a newer pack) cannot be restored; it is skipped
      try {
        const file = fs.writeFile(r.path, r.data);
        if (r.mtimeMs !== undefined) file.mtime = BigInt(Math.round(r.mtimeMs)) * 1_000_000n;
        kept.push(r.key);
      } catch {
        drop.add(r.key);
      }
    }
  }
  fs.changes.clear();
  return { restored: kept.length, removed, drop: [...drop], kept };
}

// The longest wait before what could not be stored is tried again
const AGAIN_MS = 30000;
// So much goes into the store at once. Firefox may cut a long write short (web/worker/idb.ts), and the
// game's thread copies it, twice: late in a long game an automatic save has 90 MB to store, as those
// before it get other names, and all of it at once held the picture for a tenth of a second
const PART_BYTES = 8 << 20;

/**
 * Takes changed files, `most` bytes at once, as store operations: as they are now, and forgotten as
 * changes. Files of one folder, as a saved game's, stay together however large. What is to be removed
 * comes with the last part, when all the new files are there. With `wanted`, only folders in which one
 * of these keys has changed; what is taken is no longer in it, so that every folder has one turn.
 */
export function collect(fs: MemFS, most = Infinity, wanted?: Set<string>): { put: StoredFile[]; remove: string[]; bytes: number } {
  const folderOf = (key: string) => key.slice(0, key.lastIndexOf('/'));
  const folders = new Map<string, { key: string; spelled: string; node?: VFile }[]>();
  const gone: string[] = [];
  for (const [key, spelled] of fs.changes) {
    const node = fs.resolve(fs.root, spelled);
    if (node?.kind !== 'file' && !fs.base.has(key)) {
      if (!wanted || wanted.has(key)) gone.push(key);
      continue;
    }
    const folder = folderOf(key);
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push({ key, spelled, node: node?.kind === 'file' ? node : undefined });
  }
  if (wanted)
    for (const [folder, files] of [...folders]) if (!files.some((f) => wanted.has(f.key))) folders.delete(folder);
  const put: StoredFile[] = [];
  let bytes = 0;
  for (const [folder, files] of folders) {
    if (put.length > 0 && bytes + files.reduce((n, f) => n + (f.node?.size ?? 0), 0) > most) break;
    folders.delete(folder);
    for (const { key, spelled, node } of files) {
      fs.changes.delete(key);
      wanted?.delete(key);
      if (!node) {
        put.push({ key, path: spelled, whiteout: true });
        continue;
      }
      // An on-demand file moved by the game needs its bytes to be kept at the new path. If they
      // cannot be had now, nothing is kept: a failed fetch must not read as a deletion
      if (!fs.materialize(node)) continue;
      // A copy of exactly the file's bytes: the buffer has spare capacity and changes later
      const data = node.data.slice(0, node.size);
      bytes += data.length;
      put.push({ key, path: fs.pathOf(node), data, mtimeMs: Number(node.mtime / 1_000_000n) });
    }
  }
  if (folders.size > 0) return { put, remove: [], bytes };
  for (const key of gone) {
    fs.changes.delete(key);
    wanted?.delete(key);
  }
  return { put, remove: gone, bytes };
}

/**
 * Writes changes back a while after the first one (DESIGN.md 6.3: shortly after a file is
 * written), and at once on flush: when the page is hidden, before it closes, after a crash.
 * Flushes run one after another, so the store sees changes in order. What the store did not take
 * counts as changed again, and is tried again later.
 */
export class Persister {
  fs: MemFS;
  store: FileStore;
  delayMs: number;
  report: (text: string) => void;
  fail: (error: unknown) => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last: Promise<void> = Promise.resolve();
  private queued = false; // a flush that has not begun
  private failures = 0; // in a row
  /** The keys of the files the store holds: what the player and the game have made or changed. */
  kept: Set<string>;
  /** Totals since start, for the counters overlay and tests. */
  flushes = 0;
  bytesWritten = 0;

  constructor(fs: MemFS, store: FileStore, options: { delayMs?: number; kept?: Iterable<string>; report?: (text: string) => void; fail?: (error: unknown) => void } = {}) {
    this.fs = fs;
    this.store = store;
    this.delayMs = options.delayMs ?? 2000;
    this.kept = new Set(options.kept);
    this.report = options.report ?? (() => {});
    this.fail = options.fail ?? (() => {});
    fs.onChange = () => {
      if (this.timer === undefined) this.timer = setTimeout(() => { this.flush(); }, this.delayMs);
    };
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.queued || this.fs.changes.size === 0) return this.last;
    this.queued = true;
    this.last = this.last.then(() => {
      this.queued = false;
      return this.write(new Set(this.fs.changes.keys()));
    });
    return this.last;
  }

  /** Stores what has changed under these keys, part after part; pictures come in between. */
  private async write(wanted: Set<string>): Promise<void> {
    let part = collect(this.fs, PART_BYTES, wanted);
    if (part.put.length + part.remove.length === 0) return;
    this.flushes++;
    const names: string[] = [];
    let bytes = 0, files = 0;
    try {
      for (; part.put.length + part.remove.length > 0; part = collect(this.fs, PART_BYTES, wanted)) {
        for (const r of part.put) if (!r.whiteout) this.kept.add(r.key); else this.kept.delete(r.key);
        for (const k of part.remove) this.kept.delete(k);
        await this.store.apply(part.put, part.remove);
        this.bytesWritten += part.bytes;
        bytes += part.bytes;
        files += part.put.length;
        names.push(...part.put.map((r) => (r.whiteout ? `-${r.path}` : r.path)), ...part.remove.map((k) => `-${k}`));
      }
      this.failures = 0;
      // The caches the game makes of its maps come by the hundred, and are named last
      const told = [...names].sort((a, b) => +a.endsWith('.mi') - +b.endsWith('.mi'));
      const shown = told.slice(0, 8).join(', ') + (told.length > 8 ? `, and ${told.length - 8} more` : '');
      this.report(`kept ${files} file(s), ${(bytes / 1024).toFixed(0)} KB; removed ${names.length - files}: ${shown}`);
    } catch (e) {
      // The parts after this one are still among the changes
      for (const r of part.put) if (!this.fs.changes.has(r.key)) this.fs.changes.set(r.key, r.path);
      for (const k of part.remove) if (!this.fs.changes.has(k)) this.fs.changes.set(k, k); // names are found in any case
      this.failures++;
      if (this.timer === undefined) this.timer = setTimeout(() => { this.flush(); }, Math.min(AGAIN_MS, this.delayMs * 2 ** this.failures));
      this.fail(e);
    }
  }
}

/** A store in memory, for tests and for browsers without IndexedDB. */
export class MemoryStore implements FileStore {
  records: Map<string, StoredFile> = new Map();
  async all(): Promise<StoredFile[]> {
    return [...this.records.values()];
  }
  async apply(put: StoredFile[], remove: string[]): Promise<void> {
    for (const r of put) this.records.set(r.key, r);
    for (const k of remove) this.records.delete(k);
  }
}

export { pathKey };
