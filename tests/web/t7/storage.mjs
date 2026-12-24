// T7 item d: a gigabyte in IndexedDB, as the page keeps the game's files (blobs, web/worker/idb.ts),
// read back and checked after the browser has been closed and started again; on a secure
// address (127.0.0.1 counts as one) and on a plain http one, as a server in the house has.
//
// Usage: storage.mjs [browser ...]
import { createServer } from 'node:http';
import { rm } from 'node:fs/promises';
import { LAUNCH, engines } from './lib.mjs';

const MB = 1048576, PART = 32 * MB, PARTS = 32;
createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<title>storage</title>')).listen(8081);

// In the page. Each part is a pattern of its own, so that a mix-up shows
const work = async ({ write, PART, PARTS }) => {
  const from = performance.now();
  const open = indexedDB.open('kmr-t7', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('blobs');
  const db = await new Promise((ok, no) => { open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error); });
  const fill = (n) => {
    const d = new Uint32Array(PART / 4);
    let x = 2654435761 * (n + 1) >>> 0;
    for (let i = 0; i < d.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; d[i] = x; }
    return d;
  };
  let good = 0, failed = '';
  for (let n = 0; n < PARTS && !failed; n++) {
    const tx = db.transaction('blobs', write ? 'readwrite' : 'readonly');
    const done = new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
    if (write) {
      tx.objectStore('blobs').put(new Blob([fill(n)]), n);
      await done.then(() => good++, (e) => { failed = String(e); });
    } else {
      const get = tx.objectStore('blobs').get(n);
      const blob = await new Promise((ok) => { get.onsuccess = () => ok(get.result); get.onerror = () => ok(undefined); });
      const got = blob && new Uint32Array(await blob.arrayBuffer());
      const want = fill(n);
      if (got?.length === want.length && got.every((v, i) => v === want[i])) good++;
      else failed = blob ? 'wrong bytes' : 'missing';
    }
  }
  const e = await navigator.storage?.estimate?.();
  return { good, failed, seconds: +((performance.now() - from) / 1000).toFixed(1), secure: isSecureContext,
    usedMB: e && Math.round(e.usage / 1048576), allowedMB: e && Math.round(e.quota / 1048576),
    persisted: await navigator.storage?.persisted?.(), persist: typeof navigator.storage?.persist };
};
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit'])
  for (const host of ['127.0.0.1', 'kmr-server']) {
    const profile = `/tmp/storage-${name}-${host}`;
    for (const write of [true, false]) {
      const context = await engines[name].launchPersistentContext(profile, LAUNCH[name]);
      try {
        const page = await context.newPage();
        await page.goto(`http://${host}:8081/`);
        const r = await page.evaluate(work, { write, PART, PARTS });
        console.log(`${name} http://${host} ${write ? 'written' : 'read after a restart'}: ${r.good} of ${PARTS} parts of 32 MB ${r.good === PARTS ? 'ok' : `FAILS (${r.failed})`}; ${JSON.stringify({ ...r, good: undefined, failed: undefined })}`);
      } catch (e) { console.log(`${name} http://${host} FAILS: ${e.message.split('\n')[0]}`); }
      await context.close();
    }
    await rm(profile, { recursive: true, force: true });
  }
process.exit(0);
