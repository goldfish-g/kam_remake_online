// Compresses saved games while the game plays on (Docs/WebPort/WORK.md P6.4; trial T7 item f).
// Compressing takes most of a save's time, a third of a second and more in a long game, and would
// hold the picture for as long. So the game writes the last part of the file uncompressed, which
// makes a valid save at once, and names the place (sys_compress_later). A second worker
// (compress-worker.ts) compresses it with the game's own code, and the result, the very bytes the
// game would have written, goes into the file. Not the browser's CompressionStream, as PLAN.md D6
// had it: browsers compress to different bytes, and players of a multiplayer game compare theirs.
//
// The points a replay can go back to, one for every fifteen minutes of the game, are kept in the game's
// memory, and each saved game's .spt file holds all of them. The game makes a point uncompressed, which
// is valid too (KM_GameSavePoints), and hands it over (sys_compress_point). Until it is compressed,
// files that hold it are named here (sys_point_in_file); then the game and the files get the result.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { MemFS, VFile } from '../wasi/vfs.ts';

/** Before the bytes to compress: a byte that says they are not, and their number, four bytes. */
const MARK = 5;

/** Compresses the end of a save: its bytes in, the new end of the file out (mark, number, bytes). */
export type Compress = (data: Uint8Array) => Promise<Uint8Array>;

/** Gives the game its point, compressed, or without data when that has failed. */
export type Give = (point: number, data?: Uint8Array) => void;

/** A file as it was when the game wrote it, and where in it the size of a point stands, then the point. */
interface Place { node: VFile; size: number; mtime: bigint; at: number }

/** Where in a .spt file the sizes of the points stand that are not compressed (KM_GameSavePoints, Save). */
function notCompressed(file: Uint8Array): number[] {
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  const found: number[] = [];
  // 'SavePoints', the last tick, how many; then for each 'SavePoint', its tick, the cursor, its size and
  // itself. Two bytes before a name are its length
  let at = 2 + 10 + 4;
  let left = view.getInt32(at, true);
  for (at += 4; left > 0; left--) {
    at += 2 + 9 + 4 + 4;
    const size = view.getUint32(at, true);
    if (size > 0 && view.getUint8(at + 4) === 0) found.push(at);
    at += 4 + size;
  }
  return found;
}

export class SaveCompressor {
  private fs: MemFS;
  private compress: Compress;
  private report: (text: string) => void;
  private give: Give;
  /** The points being compressed, and the files that hold them. */
  private points = new Map<number, Place[]>();
  /** Files being compressed, and the last one's end, for tests. */
  waiting = 0;
  done: Promise<void> = Promise.resolve();

  constructor(fs: MemFS, compress: Compress, report: (text: string) => void = () => {}, give: Give = () => {}) {
    this.fs = fs;
    this.compress = compress;
    this.report = report;
    this.give = give;
  }

  /** The file at `path` has just been written; from byte `tail` on it is to be compressed. */
  later(path: string, tail: number): void {
    const node = this.fs.resolve(this.fs.root, path);
    if (node?.kind !== 'file' || node.size < tail + MARK) return;
    const { size, mtime } = node;
    const data = node.data.slice(tail + MARK, size);
    const from = performance.now();
    this.waiting++;
    this.done = this.compress(data).then((end) => {
      // The game may have renamed the file since, as it does with each automatic save: the node
      // stays the same. A file it deleted or wrote again is left alone
      if (!this.attached(node) || node.size !== size || node.mtime !== mtime) return;
      const whole = new Uint8Array(tail + end.length);
      whole.set(node.data.subarray(0, tail));
      whole.set(end, tail);
      node.data = whole;
      node.size = whole.length;
      this.fs.mark(node);
      this.report(`compressed ${this.fs.pathOf(node)}: ${(size / 1024).toFixed(0)} KB to ${(whole.length / 1024).toFixed(0)} KB in ${(performance.now() - from).toFixed(0)} ms, beside the game`);
    }, (e) => this.report(`a saved game stays uncompressed: ${e instanceof Error ? e.message : e}`))
      .finally(() => { this.waiting--; });
  }

  /** A point of the game to go back to, which this may keep. */
  point(number: number, data: Uint8Array): void {
    const from = performance.now();
    const { length } = data;
    this.points.set(number, []);
    this.waiting++;
    this.done = this.compress(data).then((end) => {
      const result = end.subarray(1); // its size and itself, as in the file
      for (const place of this.points.get(number)!) this.put(place, result);
      this.points.delete(number);
      this.give(number, result.subarray(MARK - 1));
      this.report(`compressed a point of the game: ${(length / 1024).toFixed(0)} KB to ${(result.length / 1024).toFixed(0)} KB in ${(performance.now() - from).toFixed(0)} ms, beside the game`);
    }, (e) => {
      this.points.delete(number);
      this.report(`the game compresses a point itself: ${e instanceof Error ? e.message : e}`);
      this.give(number);
    }).finally(() => { this.waiting--; });
  }

  /** The file at `path` has just been written, with this point as it is; at byte `at` stands its size. */
  pointInFile(number: number, path: string, at: number): void {
    const node = this.fs.resolve(this.fs.root, path);
    if (node?.kind === 'file') this.points.get(number)?.push({ node, size: node.size, mtime: node.mtime, at });
  }

  /**
   * Waits until everything is compressed, also points in saved games that a page closed too early has
   * left as they were: the desktop game reads a file the player takes along, and knows only compressed
   * ones.
   */
  async finish(): Promise<void> {
    await this.done;
    let number = 0; // the game's own numbers are above
    for (const name of ['Saves', 'SavesMP']) {
      const folder = this.fs.resolve(this.fs.root, `/kmr/${name}`);
      for (const dir of folder?.kind === 'dir' ? folder.children.values() : [])
        for (const node of dir.kind === 'dir' ? dir.children.values() : []) {
          if (node.kind !== 'file' || !/\.spt$/i.test(node.name)) continue;
          const data = node.data.subarray(0, node.size);
          let places: number[];
          try {
            places = notCompressed(data);
          } catch {
            continue; // not such a file
          }
          for (const at of places) {
            const size = new DataView(data.buffer, data.byteOffset).getUint32(at, true);
            this.point(--number, data.slice(at + MARK, at + MARK - 1 + size));
            this.points.get(number)!.push({ node, size: node.size, mtime: node.mtime, at });
          }
        }
    }
    await this.done;
  }

  private put({ node, size, mtime, at }: Place, result: Uint8Array): void {
    if (!this.attached(node) || node.size !== size || node.mtime !== mtime) return; // as in `later`
    const after = at + MARK - 1 + new DataView(node.data.buffer, node.data.byteOffset).getUint32(at, true);
    if (after > size) return;
    const whole = new Uint8Array(at + result.length + size - after);
    whole.set(node.data.subarray(0, at));
    whole.set(result, at);
    whole.set(node.data.subarray(after, size), at + result.length);
    node.data = whole;
    node.size = whole.length;
    this.fs.mark(node);
    // Another point in the same file is elsewhere now
    for (const places of this.points.values())
      for (const p of places)
        if (p.node === node && p.size === size) {
          p.size = whole.length;
          if (p.at > at) p.at += whole.length - size;
        }
  }

  private attached(node: VFile): boolean {
    let dir = node.parent;
    if (!dir || this.fs.child(dir, node.name) !== node) return false;
    while (dir.parent) dir = dir.parent;
    return dir === this.fs.root;
  }
}

/** Has a second worker compress, started at the first save with the module the game runs. */
export function inWorker(module: WebAssembly.Module): Compress {
  let worker: Worker | undefined;
  let next = 0;
  const waiting = new Map<number, { ok: (end: Uint8Array) => void; no: (e: Error) => void }>();
  const fail = (message: string) => {
    for (const w of waiting.values()) w.no(new Error(message));
    waiting.clear();
    worker?.terminate();
    worker = undefined;
  };
  return (data) => new Promise((ok, no) => {
    if (!worker) {
      worker = new Worker(new URL('compress-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        if (e.data.error) return fail(e.data.error);
        waiting.get(e.data.id)?.ok(e.data.end);
        waiting.delete(e.data.id);
      };
      worker.onerror = (e) => fail(e.message || 'its worker could not start');
      worker.postMessage({ module });
    }
    const id = ++next;
    waiting.set(id, { ok, no });
    worker.postMessage({ id, data }, [data.buffer]);
  });
}
