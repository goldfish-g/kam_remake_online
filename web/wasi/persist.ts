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
import type { MemFS } from './vfs.ts';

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

/** The changes recorded since the last call, as store operations. */
export function collect(fs: MemFS): { put: StoredFile[]; remove: string[]; bytes: number } {
  const put: StoredFile[] = [];
  const remove: string[] = [];
  let bytes = 0;
  for (const [key, spelled] of fs.takeChanges()) {
    const node = fs.resolve(fs.root, spelled);
    if (node && node.kind === 'file') {
      // An on-demand file moved by the game needs its bytes to be kept at the new path. If they
      // cannot be had now, nothing is kept: a failed fetch must not read as a deletion
      if (!fs.materialize(node)) continue;
      // A copy of exactly the file's bytes: the buffer has spare capacity and changes later
      const data = node.data.slice(0, node.size);
      bytes += data.length;
      put.push({ key, path: fs.pathOf(node), data, mtimeMs: Number(node.mtime / 1_000_000n) });
    } else if (fs.base.has(key)) {
      put.push({ key, path: spelled, whiteout: true });
    } else {
      remove.push(key);
    }
  }
  return { put, remove, bytes };
}

// The longest wait before what could not be stored is tried again
const AGAIN_MS = 30000;
// So much goes into the store at once. Firefox may cut a long write short (web/worker/idb.ts)
const BATCH_BYTES = 8 << 20;

/** Cuts store operations into smaller ones. Files of one folder, as a saved game's, stay together;
 *  what is to be removed goes last, when all the new files are there. */
export function batches(put: StoredFile[], remove: string[]): { put: StoredFile[]; remove: string[] }[] {
  const folders = new Map<string, StoredFile[]>();
  for (const r of put) {
    const folder = r.key.slice(0, r.key.lastIndexOf('/'));
    folders.set(folder, [...folders.get(folder) ?? [], r]);
  }
  const all: { put: StoredFile[]; remove: string[] }[] = [];
  let bytes = Infinity;
  for (const files of folders.values()) {
    const size = files.reduce((n, r) => n + (r.data?.length ?? 0), 0);
    if (bytes + size > BATCH_BYTES) {
      all.push({ put: [], remove: [] });
      bytes = 0;
    }
    all[all.length - 1].put.push(...files);
    bytes += size;
  }
  if (all.length === 0) all.push({ put: [], remove: [] });
  all[all.length - 1].remove = remove;
  return all;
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
    const { put, remove, bytes } = collect(this.fs);
    if (put.length === 0 && remove.length === 0) return this.last;
    this.flushes++;
    this.bytesWritten += bytes;
    for (const r of put) if (!r.whiteout) this.kept.add(r.key); else this.kept.delete(r.key);
    for (const k of remove) this.kept.delete(k);
    const left = batches(put, remove);
    this.last = this.last
      .then(async () => {
        for (; left.length > 0; left.shift()) await this.store.apply(left[0].put, left[0].remove);
        this.failures = 0;
      })
      .then(() => {
        const names = [...put.map((r) => (r.whiteout ? `-${r.path}` : r.path)), ...remove.map((k) => `-${k}`)];
        const shown = names.slice(0, 8).join(', ') + (names.length > 8 ? `, and ${names.length - 8} more` : '');
        this.report(`kept ${put.length} file(s), ${(bytes / 1024).toFixed(0)} KB; removed ${remove.length}: ${shown}`);
      })
      .catch((e) => {
        for (const b of left) {
          for (const r of b.put) if (!this.fs.changes.has(r.key)) this.fs.changes.set(r.key, r.path);
          for (const k of b.remove) if (!this.fs.changes.has(k)) this.fs.changes.set(k, k); // names are found in any case
        }
        this.failures++;
        if (this.timer === undefined) this.timer = setTimeout(() => { this.flush(); }, Math.min(AGAIN_MS, this.delayMs * 2 ** this.failures));
        this.fail(e);
      });
    return this.last;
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
