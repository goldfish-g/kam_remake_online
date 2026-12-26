// The worker of store.ts: puts what it is given into the browser's storage.
import { openStore } from './idb.ts';
import type { FileStore } from '../wasi/persist.ts';

let store: FileStore;
self.onmessage = async ({ data }: MessageEvent) => {
  if (data.open) {
    store = await openStore(data.database); // if not, it is never ready
    self.postMessage({ ready: true });
    return;
  }
  try {
    await store.apply(data.put, data.remove);
    self.postMessage({ stored: true });
  } catch (e) {
    self.postMessage({ failed: e instanceof Error ? e.message : String(e) });
  }
};
