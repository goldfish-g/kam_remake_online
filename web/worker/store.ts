// Has large parts of what the game writes stored from a worker of their own (Docs/WebPort/DESIGN.md 6.3;
// work package P6.4). The browser takes a file over for its storage in the thread that asks for it, and
// that is most of the time: late in a long game an automatic save has five folders of 15 MB to store, as
// the four before it get other names, and each held the picture for a tenth of a second.
//
// Small parts, and everything once the page is hidden, are stored from the game's thread as before: a
// page that is closed has no time to lose, and no picture to hold. So is everything until that worker is
// ready, and when it cannot start or stops.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { FileStore, StoredFile } from '../wasi/persist.ts';

const LARGE_BYTES = 1 << 20;

/** What this needs of a Worker (store-worker.ts). It is given the parts one after another. */
export interface StoreWorker {
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export function besideTheGame(store: FileStore, start: () => StoreWorker, shown: () => boolean): FileStore {
  let worker: StoreWorker | undefined;
  let started = false, ready = false;
  let waiting: { ok: () => void; no: (e: Error) => void } | undefined;

  const stopped = (why: string) => {
    worker?.terminate();
    worker = undefined;
    ready = false;
    waiting?.no(new Error(why)); // what it had counts as changed again (Persister)
    waiting = undefined;
  };
  const begin = () => {
    started = true;
    try {
      worker = start();
    } catch {
      return;
    }
    worker.onerror = (e) => stopped(e.message || 'the worker for it stopped');
    worker.onmessage = ({ data }) => {
      if (data.ready) {
        ready = true;
        return;
      }
      const w = waiting;
      waiting = undefined;
      if (data.failed) w?.no(new Error(data.failed));
      else w?.ok();
    };
  };

  return {
    all: () => store.all(),
    apply(put: StoredFile[], remove: string[]): Promise<void> {
      if (!started) begin();
      if (!ready || !shown() || waiting || put.reduce((n, r) => n + (r.data?.length ?? 0), 0) < LARGE_BYTES) return store.apply(put, remove);
      return new Promise((ok, no) => {
        waiting = { ok, no };
        worker!.postMessage({ put, remove }, put.flatMap((r) => (r.data ? [r.data.buffer as ArrayBuffer] : [])));
      });
    },
  };
}
