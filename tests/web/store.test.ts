// Storing large parts from a worker of their own (web/worker/store.ts, WORK.md P6.4):
//   node --test tests/web/store.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemFS } from '../../web/wasi/vfs.ts';
import { MemoryStore, Persister } from '../../web/wasi/persist.ts';
import { besideTheGame } from '../../web/worker/store.ts';
import type { StoreWorker } from '../../web/worker/store.ts';
import type { StoredFile } from '../../web/wasi/persist.ts';

const MB = 1 << 20;
const file = (key: string, bytes: number, fill = 1): StoredFile => ({ key, path: key, data: new Uint8Array(bytes).fill(fill) });

/** The game's own way to the store, a worker with the same store, and how many parts came to each. */
function setup() {
  const kept = new MemoryStore();
  const came = { direct: 0, worker: 0, ended: 0 };
  const state = { shown: true, starts: true };
  const worker: StoreWorker = {
    onmessage: null,
    onerror: null,
    terminate: () => { came.ended++; },
    postMessage(message, transfer) {
      came.worker++;
      const { put, remove } = structuredClone(message, { transfer }) as { put: StoredFile[]; remove: string[] };
      kept.apply(put, remove).then(() => { if (state.starts) say({ stored: true }); });
    },
  };
  const say = (data: unknown) => worker.onmessage?.({ data } as MessageEvent);
  const direct = { all: () => kept.all(), apply: (put: StoredFile[], remove: string[]) => { came.direct++; return kept.apply(put, remove); } };
  const store = besideTheGame(direct, () => { if (!state.starts) throw new Error('no'); return worker; }, () => state.shown);
  return { store, kept, came, state, worker, say };
}

test('large parts go to the worker once it is ready, small ones and those of a hidden page do not', async () => {
  const { store, kept, came, state, say } = setup();
  await store.apply([file('a', 2 * MB)], []);
  assert.deepEqual([came.direct, came.worker], [1, 0]);
  say({ ready: true });
  const b = file('b', 2 * MB, 7);
  await store.apply([b, file('empty', 0)], ['a']);
  assert.deepEqual([came.direct, came.worker, [...kept.records.keys()].sort()], [1, 1, ['b', 'empty']]);
  assert.deepEqual([kept.records.get('b')!.data!.length, kept.records.get('b')!.data![9], b.data!.length], [2 * MB, 7, 0], 'handed over, not copied');
  await store.apply([file('c', 100)], []);
  state.shown = false;
  await store.apply([file('d', 2 * MB)], []);
  assert.deepEqual([came.direct, came.worker], [3, 1]);
});

test('without the worker everything is stored as before', async () => {
  const { store, kept, came, state } = setup();
  state.starts = false;
  for (const key of ['a', 'b']) await store.apply([file(key, 2 * MB)], []);
  assert.deepEqual([came.direct, came.worker, kept.records.size], [2, 0, 2]);
});

test('what the worker could not store is stored later, whether it says so or stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { store, kept, came, worker, say } = setup();
  const fs = new MemFS();
  fs.sealBase();
  const failures: string[] = [];
  const persister = new Persister(fs, store, { fail: (e) => failures.push((e as Error).message) });
  const save = (fill: number) => fs.mark(fs.writeFile('/kmr/Saves/a/a.sav', new Uint8Array(2 * MB).fill(fill)));
  fs.mark(fs.writeFile('/kmr/x', new Uint8Array(1)));
  await persister.flush();
  say({ ready: true });

  const post = worker.postMessage;
  worker.postMessage = () => { queueMicrotask(() => say({ failed: 'the disk is full' })); };
  save(1);
  await persister.flush();
  assert.deepEqual([failures, fs.changes.size, came.ended], [['the disk is full'], 1, 0]);

  worker.postMessage = () => { queueMicrotask(() => worker.onerror!({ message: 'gone' } as ErrorEvent)); };
  save(2);
  await persister.flush();
  assert.deepEqual([failures.at(-1), fs.changes.size, came.ended], ['gone', 1, 1]);

  worker.postMessage = post;
  t.mock.timers.tick(30000);
  await persister.flush();
  assert.deepEqual([fs.changes.size, came.direct, kept.records.get('/kmr/saves/a/a.sav')!.data![5]], [0, 2, 2]);
});
