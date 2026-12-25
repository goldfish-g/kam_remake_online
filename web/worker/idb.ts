// IndexedDB behind persist.ts (Docs/WebPort/DESIGN.md 6.3): database kmr-fs, object store `files`
// keyed by lower-cased path, object store `meta` holding the format version. And behind assets.ts
// (7.3): database kmr-assets, object store `blobs`, the game's files as blobs keyed by SHA-256.
import type { FileStore, StoredFile } from '../wasi/persist.ts';
import type { AssetCache } from './assets.ts';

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
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('the browser refused to store the game files'));
    });
  return {
    // Blobs keep large files out of memory until they are read
    get: async (sha) => (await done(store('readonly').get(sha))) as Blob | undefined,
    many: async (shas) => {
      const s = store('readonly');
      const found = await Promise.all(shas.map((sha) => done(s.get(sha)) as Promise<Blob | undefined>));
      return new Map(found.flatMap((blob, i) => (blob ? [[shas[i], blob] as const] : [])));
    },
    put: (sha, data) => {
      const s = store('readwrite');
      s.put(data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]), sha);
      return finished(s.transaction);
    },
    keys: async () => (await done(store('readonly').getAllKeys())) as string[],
    remove: (shas) => {
      const s = store('readwrite');
      for (const sha of shas) s.delete(sha);
      return finished(s.transaction);
    },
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
  {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(FORMAT, 'format');
  }
  return {
    all: () => done(db.transaction('files', 'readonly').objectStore('files').getAll() as IDBRequest<StoredFile[]>),
    apply: (put, remove) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        const files = tx.objectStore('files');
        for (const r of put) files.put(r);
        for (const k of remove) files.delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('the browser refused to store the files'));
      }),
  };
}
