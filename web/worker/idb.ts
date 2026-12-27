// IndexedDB behind persist.ts (Docs/WebPort/DESIGN.md 6.3): database kmr-fs, object store `files`
// keyed by lower-cased path, object store `meta` holding the format version. And behind assets.ts
// (7.3): database kmr-assets, object store `blobs`, the game's files as blobs keyed by SHA-256.
import type { FileStore, StoredFile } from '../wasi/persist.ts';
import type { AssetCache } from './assets.ts';

/**
 * Does something with the store in a transaction of its own, and does it again if the browser has cut
 * that short. Firefox, on a busy machine, now and then ends a worker's transaction while the thread is
 * still adding to it: a write of 72 files after 110 to 180 ms (2026-12-25). Adding one more then
 * throws, and what came before is stored. Doing it again puts the same files under the same names.
 */
export async function whole<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work();
    } catch (e) {
      if (tries >= 20 || (e as Error | undefined)?.name !== 'TransactionInactiveError') throw e;
    }
  }
}

export async function openAssetCache(name = 'kmr-assets'): Promise<AssetCache> {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains('blobs')) open.result.createObjectStore('blobs');
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('the game files are held by another tab of the game'));
  });
  const store = (mode: IDBTransactionMode) => db.transaction('blobs', mode).objectStore('blobs');
  const finished = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      // The transaction has no error of its own yet when one of its requests has. A private window of Safari's refuses blobs
      tx.onerror = (e) => reject(tx.error ?? (e.target as IDBRequest).error);
      tx.onabort = () => reject(tx.error ?? new Error('the browser refused to store the game files'));
    });
  return {
    // Blobs keep large files out of memory until they are read
    get: (sha) => whole(async () => (await done(store('readonly').get(sha))) as Blob | undefined),
    many: (shas) => whole(async () => {
      const s = store('readonly');
      const found = await Promise.all(shas.map((sha) => done(s.get(sha)) as Promise<Blob | undefined>));
      return new Map(found.flatMap((blob, i) => (blob ? [[shas[i], blob] as const] : [])));
    }),
    put: (sha, data) => {
      const blob = data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]);
      return whole(async () => {
        const s = store('readwrite');
        s.put(blob, sha);
        await finished(s.transaction);
      });
    },
    keys: () => whole(async () => (await done(store('readonly').getAllKeys())) as string[]),
    remove: (shas) => whole(async () => {
      const s = store('readwrite');
      for (const sha of shas) s.delete(sha);
      await finished(s.transaction);
    }),
  };
}

const FORMAT = 1;

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export async function openStore(name = 'kmr-fs'): Promise<FileStore> {
  const open = indexedDB.open(name, FORMAT);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'key' });
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('the saved files are held by another tab of the game'));
  });
  await whole(async () => { db.transaction('meta', 'readwrite').objectStore('meta').put(FORMAT, 'format'); });
  return {
    all: () => whole(() => done(db.transaction('files', 'readonly').objectStore('files').getAll() as IDBRequest<StoredFile[]>)),
    apply: (put, remove) =>
      whole(() => new Promise<void>((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        const files = tx.objectStore('files');
        for (const r of put) files.put(r);
        for (const k of remove) files.delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('the browser refused to store the files'));
      })),
  };
}
