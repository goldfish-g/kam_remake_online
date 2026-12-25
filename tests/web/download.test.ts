// Downloads in a thread of their own (web/worker/download.ts and download-worker.ts), here played by
// this one: what the game's thread reads, the hash and the blob at the end, a file in several answers,
// and what happens when the connection, the caller or the thread gives up. Run by tools/web.sh test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { beside } from '../../web/worker/download.ts';
import type { Answer, Get, Helper } from '../../web/worker/download.ts';
import { Sha256, sha256 } from '../../web/wasi/sha256.ts';

const FILE = new Uint8Array(randomBytes(1_300_000));
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const URL1 = new URL('http://test/site/assets/one');

// The worker's file, with `self` and `fetch` as it finds them in a worker
const helper: Helper = { postMessage() {}, onmessage: null, onerror: null };
let serve: (from: number, signal: AbortSignal) => Response;
const scope = { onmessage: undefined as ((e: { data: unknown }) => void) | undefined, postMessage: (m: any) => { queueMicrotask(() => helper.onmessage?.({ data: m })); } };
Object.assign(globalThis, { self: scope });
globalThis.fetch = (async (_: string, init: RequestInit) => {
  const range = new Headers(init.headers).get('range');
  return serve(Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0), init.signal!);
}) as typeof fetch;
await import('../../web/worker/download-worker.ts');
helper.postMessage = (m) => { queueMicrotask(() => scope.onmessage!({ data: m })); };

/** Bytes `from` to `end` of the file in uneven pieces; then the connection breaks, if told so. */
const stream = (from: number, end: number, status: number, breaks = false) => {
  let at = from;
  return new Response(new ReadableStream({
    pull(c) {
      if (at < end) {
        const n = Math.min(end - at, 1 + ((at * 7) % 90_000));
        c.enqueue(FILE.slice(at, at += n));
      } else if (breaks) c.error(new TypeError('the connection broke'));
      else c.close();
    },
  }), { status });
};
const readAll = async (r: Answer) => {
  const parts: Uint8Array[] = [];
  const reader = r.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { bytes: new Uint8Array(Buffer.concat(parts)), pieces: parts.length };
    parts.push(value!);
  }
};
const range = (from: number, end: number) => ({ headers: { range: `bytes=${from}-${end - 1}` } });

test('a hash made bit by bit is the hash of the whole', () => {
  for (const sizes of [[0], [1, 62, 1, 64, 65], [63, 63, 63], [128, 5, 0, 200]]) {
    const h = new Sha256();
    let at = 0;
    for (const n of sizes) { h.update(FILE.subarray(at, at + n)); at += n; }
    assert.equal(h.copy().digest(), hash(FILE.subarray(0, at)));
    assert.equal(h.update(FILE.subarray(at, at + 77)).digest(), hash(FILE.subarray(0, at + 77)));
  }
  assert.equal(sha256(FILE), hash(FILE));
});

test('a file arrives whole, in large pieces, with its hash and a blob of it', async () => {
  serve = () => stream(0, FILE.length, 200);
  const r = await beside(() => helper)(URL1, {});
  assert.deepEqual([r.ok, r.status], [true, 200]);
  const { bytes, pieces } = await readAll(r);
  assert.equal(hash(bytes), hash(FILE));
  assert.ok(pieces <= 3, `${pieces} pieces`);
  const whole = r.whole!()!;
  assert.equal(whole.sha256, hash(FILE));
  assert.equal(hash(new Uint8Array(await whole.blob.arrayBuffer())), hash(FILE));
});

test('a file that comes in several answers is still one; one whose beginning is missing has no hash', async () => {
  serve = (from) => stream(from, Math.min(from + 500_000, FILE.length), 206);
  const get = beside(() => helper);
  let r!: Answer;
  for (const from of [0, 500_000, 1_000_000]) await readAll(r = await get(URL1, range(from, from + 500_000)));
  assert.equal(r.whole!()!.sha256, hash(FILE));
  await readAll(r = await get(new URL('http://test/site/assets/two'), range(500_000, 1_000_000)));
  assert.equal(r.whole!(), undefined);
});

test('what came before the connection broke is passed on, and it goes on from there', async () => {
  serve = (from) => stream(from, from === 0 ? 700_000 : FILE.length, from === 0 ? 200 : 206, from === 0);
  const get = beside(() => helper);
  const first = await get(URL1, {});
  const reader = first.body!.getReader();
  let had = 0;
  await assert.rejects(async () => { for (;;) had += (await reader.read()).value!.length; }, /the connection broke/);
  assert.equal(had, 700_000);
  const rest = await get(URL1, range(had, FILE.length));
  await readAll(rest);
  assert.equal(rest.whole!()!.sha256, hash(FILE));
});

test('one that is called off ends at once, and is stopped on the other side', async () => {
  let stopped = false;
  serve = (_, signal) => new Response(new ReadableStream({
    start(c) { c.enqueue(FILE.slice(0, 600_000)); signal.addEventListener('abort', () => { stopped = true; c.error(new Error('stopped')); }); },
  }));
  const abort = new AbortController();
  const r = await beside(() => helper)(URL1, { signal: abort.signal });
  const reader = r.body!.getReader();
  assert.equal((await reader.read()).value!.length, 600_000);
  const next = reader.read();
  abort.abort();
  await assert.rejects(next, /called off/);
  await new Promise((ok) => { setTimeout(ok, 5); });
  assert.ok(stopped);
});

test('a file that is not there, and a server that cannot be reached', async () => {
  serve = () => new Response('', { status: 404 });
  const get = beside(() => helper);
  assert.deepEqual([(await get(URL1, {})).ok, (await get(URL1, {})).status], [false, 404]);
  serve = () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(get(URL1, {}), /Failed to fetch/);
});

test('without a thread of its own this one fetches', async () => {
  const here: Answer = { ok: true, status: 200, body: null };
  const otherwise = (async () => here) as Get;
  assert.equal(await beside(() => { throw new Error('no workers in workers'); }, otherwise)(URL1, {}), here);
  // One that never starts: what was asked of it fails, and is asked again as after any other failure
  const broken: Helper = { postMessage() { queueMicrotask(() => this.onerror!(new Event('error'))); }, onmessage: null, onerror: null };
  const get = beside(() => broken, otherwise);
  await assert.rejects(get(URL1, {}), /has failed/);
  assert.equal(await get(URL1, {}), here);
});
