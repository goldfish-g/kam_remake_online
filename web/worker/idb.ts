// The IndexedDB store behind persist.ts (Docs/WebPort/DESIGN.md 6.3): database kmr-fs, object
// store `files` keyed by lower-cased path, object store `meta` holding the format version.
import type { FileStore, StoredFile } from '../wasi/persist.ts';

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
