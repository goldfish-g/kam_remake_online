// What the page needs to start without a connection (web/tools/shell.ts), and the service worker that
// keeps it (web/shell/sw.ts), with a browser made of what it uses: a site, caches and a clock
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { shellOf } from '../../web/tools/shell.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
type Files = Record<string, string>;

test('the list has all the page needs, and nothing of the game\'s files', () => {
  const site = mkdtempSync(join(tmpdir(), 'site-'));
  try {
    const files: Files = {
      'index.html': 'page', 'main.js': 'm', 'main.js.gz': 'x', 'main.js.br': 'x', 'worker/worker.js': 'w', 'kmr.wasm': 'program', 'kmr.symbols': 's',
      'manifest.json': '{}', 'earlier.json': '{}', 'sw.js': 'sw', 'shell.json': 'old', 'assets/ab': 'game', 'open/own.json': 'o',
    };
    for (const [k, v] of Object.entries(files)) { mkdirSync(dirname(join(site, k)), { recursive: true }); writeFileSync(join(site, k), v); }
    const shell = shellOf(site);
    assert.deepEqual(Object.keys(shell.files).sort(), ['index.html', 'kmr.wasm', 'main.js', 'manifest.json', 'worker/worker.js']);
    assert.equal(shell.files['main.js'], sha('m'));
    assert.equal(shellOf(site).version, shell.version);
    writeFileSync(join(site, 'main.js'), 'n');
    assert.notEqual(shellOf(site).version, shell.version);
  } finally { rmSync(site, { recursive: true }); }
});

// --- the service worker
const SITE = 'https://games.test/';
class FakeCache {
  has = new Map<string, Response>();
  async match(k: string) { return this.has.get(k)?.clone(); }
  async put(k: string, r: Response) { this.has.set(k, r); }
}
/** The browser's side: its caches outlive a service worker, which the browser may stop at any time. */
class Browser {
  stores = new Map<string, FakeCache>();
  site: Files | undefined = {}; // undefined: no connection
  status = 200;
  silent = false;
  asked: string[] = [];
  registered = true;
  private handlers: Record<string, (e: any) => void> = {};

  publish(files: Files): void {
    const list = { version: sha(JSON.stringify(files)).slice(0, 16), files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])) };
    this.site = { ...files, 'shell.json': JSON.stringify(list) };
  }
  /** Starts the service worker, as the browser does whenever it needs it. */
  start(): void {
    this.handlers = {};
    const code = stripTypeScriptTypes(readFileSync(new URL('../../web/shell/sw.ts', import.meta.url), 'utf8')).replace(/^export /gm, '');
    const caches = {
      open: async (n: string) => { if (!this.stores.has(n)) this.stores.set(n, new FakeCache()); return this.stores.get(n)!; },
      delete: async (n: string) => this.stores.delete(n),
      keys: async () => [...this.stores.keys()],
    };
    const self = {
      addEventListener: (what: string, f: (e: any) => void) => { this.handlers[what] = f; },
      registration: { scope: SITE, unregister: async () => { this.registered = false; return true; } },
    };
    const fetch = async (what: string | { url: string }) => {
      const path = new URL(typeof what === 'string' ? what : what.url, SITE).pathname.slice(1) || 'index.html';
      this.asked.push(path);
      if (this.silent) return new Promise<Response>(() => {});
      if (!this.site) throw new TypeError('no connection');
      if (this.status !== 200) return new Response('', { status: this.status });
      return this.site[path] === undefined ? new Response('', { status: 404 }) : new Response(this.site[path]);
    };
    const timeout = (f: (v: unknown) => void, _ms: number, v: unknown) => setTimeout(f, 20, v);
    const navigator = { locks: { request: (_: string, f: () => Promise<void>) => f() } };
    new Function('globalThis', 'caches', 'fetch', 'setTimeout', 'navigator', code)(self, caches, fetch, timeout, navigator);
  }
  async event(what: string, more: object = {}): Promise<boolean> {
    let ok = true;
    let wait: Promise<unknown> = Promise.resolve();
    this.handlers[what]({ ...more, waitUntil: (p: Promise<unknown>) => { wait = p; } });
    await wait.catch(() => { ok = false; });
    return ok;
  }
  /** What the page gets; undefined where the service worker leaves the request to the browser. */
  async get(path: string, mode = 'cors'): Promise<string | undefined> {
    let answer: Promise<Response> | undefined;
    this.handlers.fetch({ request: { method: 'GET', mode, url: SITE + path }, respondWith: (p: Promise<Response>) => { answer = p; } });
    return answer && (await answer).text();
  }
  open(): Promise<string | undefined> { return this.get('?trace', 'navigate'); }
  shells(): number { return [...this.stores.keys()].filter((n) => n.startsWith('kmr-shell-')).length; }
}
const ONE = { 'index.html': 'page 1', 'main.js': 'main 1', 'worker/worker.js': 'worker', 'kmr.wasm': 'program 1' };
const TWO = { ...ONE, 'index.html': 'page 2', 'main.js': 'main 2' };
async function visited(files: Files = ONE): Promise<Browser> {
  const b = new Browser();
  b.publish(files);
  b.start();
  assert.ok(await b.event('install'));
  return b;
}

test('with a connection the page is the site\'s, and its parts are left to the browser', async () => {
  const b = await visited();
  assert.equal(await b.open(), 'page 1');
  assert.equal(await b.get('main.js'), undefined);
  assert.equal(await b.get('assets/ab'), undefined);
});

test('without one all of it is there, also for a service worker started anew', async () => {
  const b = await visited();
  b.site = undefined;
  assert.equal(await b.open(), 'page 1');
  b.start();
  assert.equal(await b.get('main.js'), 'main 1');
  assert.equal(await b.get('worker/worker.js'), 'worker');
  assert.equal(await b.get('assets/ab'), undefined);
});

test('a site that is out of order, or does not answer, is as good as none', async () => {
  const b = await visited();
  b.status = 502;
  assert.equal(await b.open(), 'page 1');
  b.status = 200;
  b.silent = true;
  assert.equal(await b.open(), 'page 1');
  assert.ok(b.registered);
});

test('an update: the new page at once, kept whole, and only what is new is fetched', async () => {
  const b = await visited();
  b.publish(TWO);
  assert.equal(await b.open(), 'page 2');
  b.asked = [];
  await b.event('message', { data: 'renew' });
  assert.deepEqual(b.asked.sort(), ['index.html', 'main.js', 'shell.json']);
  assert.equal(b.shells(), 1);
  b.site = undefined;
  assert.equal(await b.open(), 'page 2');
  assert.equal(await b.get('main.js'), 'main 2');
  assert.equal(await b.get('kmr.wasm'), 'program 1');
});

test('a page that began with the old version keeps to it while the new one is fetched', async () => {
  const b = await visited();
  b.silent = true;
  assert.equal(await b.open(), 'page 1');
  b.silent = false;
  b.publish(TWO);
  await b.event('message', { data: 'renew' });
  assert.equal(await b.get('main.js'), 'main 1');
  b.site = undefined;
  assert.equal(await b.open(), 'page 2');
  assert.equal(await b.get('main.js'), 'main 2');
});

test('a version that does not come whole is not taken', async () => {
  const b = await visited();
  b.publish(TWO);
  b.site!['main.js'] = 'main 3'; // the site is being replaced
  await b.event('message', { data: 'renew' });
  b.site = undefined;
  assert.equal(await b.open(), 'page 1');
  assert.equal(await b.get('main.js'), 'main 1');
});

test('where the site asks for a password, the browser gets the page to itself', async () => {
  const b = await visited();
  b.status = 401;
  assert.match((await b.open())!, /location\.reload/);
  assert.ok(!b.registered);
  assert.equal(b.shells(), 1); // for when the page puts the service worker back
});

test('without a connection and with nothing kept, the browser says so itself', async () => {
  const b = new Browser();
  b.site = undefined;
  b.start();
  assert.ok(!await b.event('install'));
  assert.match((await b.open())!, /location\.reload/);
  assert.ok(!b.registered);
});
