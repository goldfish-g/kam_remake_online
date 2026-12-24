// Compresses saved games while the game plays on (Docs/WebPort/WORK.md P6.4; trial T7 item f).
// Compressing takes most of a save's time, a third of a second and more in a long game, and would
// hold the picture for as long. So the game writes the last part of the file uncompressed, which
// makes a valid save at once, and names the place (sys_compress_later). A second worker
// (compress-worker.ts) compresses it with the game's own code, and the result, the very bytes the
// game would have written, goes into the file. Not the browser's CompressionStream, as PLAN.md D6
// had it: browsers compress to different bytes, and players of a multiplayer game compare theirs.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { MemFS, VFile } from '../wasi/vfs.ts';

/** Before the bytes to compress: a byte that says they are not, and their number, four bytes. */
const MARK = 5;

/** Compresses the end of a save: its bytes in, the new end of the file out (mark, number, bytes). */
export type Compress = (data: Uint8Array) => Promise<Uint8Array>;

export class SaveCompressor {
  private fs: MemFS;
  private compress: Compress;
  private report: (text: string) => void;
  /** Files being compressed, and the last one's end, for tests. */
  waiting = 0;
  done: Promise<void> = Promise.resolve();

  constructor(fs: MemFS, compress: Compress, report: (text: string) => void = () => {}) {
    this.fs = fs;
    this.compress = compress;
    this.report = report;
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
