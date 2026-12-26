// Lets a player start the game without a connection (Docs/WebPort/DESIGN.md 7.5; owner, 2026-12-26). The
// game's files are in the browser's storage already (web/worker/assets.ts). What lacks is the page
// itself: its scripts, the game's program and the list of the game's files, together the shell. This
// service worker keeps one whole shell, of one version of the site (shell.json names its files), and
// gives it out when the site cannot be reached. With a connection the page comes from the site as
// always, so that an update arrives at once. Where the site asks for a password, this steps aside: only
// the browser itself can ask the player.
//
// Browsers have service workers only at secure addresses.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/** shell.json (web/tools/shell.ts): the files of the shell and their SHA-256. */
export interface Shell { version: string; files: Record<string, string> }

const SHELL = 'kmr-shell-'; // and its version: the caches with a shell each
const LIST = 'shell.json';
const PAGE = 'index.html';
// So long the site may take to answer; then the player gets the page the browser has
const PATIENCE_MS = 6000;

const sw = globalThis as unknown as ServiceWorkerGlobalScope;

// Two names of shells, written down, as the browser stops a service worker that has nothing to do. `next`:
// the one a page may begin with. `now`: the one the page that runs began with, or '' if with the site's.
// All it asks for later, from its workers too, comes from the same, as files of two versions do not go
// together. Only one window plays at a time
const NAMES = 'kmr-shells';
const said = new Map<string, string>();
async function nameOf(what: 'next' | 'now'): Promise<string> {
  if (!said.has(what)) said.set(what, await (await (await caches.open(NAMES)).match(what))?.text() ?? '');
  return said.get(what)!;
}
async function setName(what: 'next' | 'now', name: string): Promise<void> {
  if (await nameOf(what) === name) return;
  said.set(what, name);
  await (await caches.open(NAMES)).put(what, new Response(name));
}
const from = async (name: string, path: string): Promise<Response | undefined> =>
  name ? (await caches.open(name)).match(path) : undefined;

const hashOf = async (data: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');

let renewing: Promise<void> | undefined;
/** Fetches the shell of the site as it is now, unless the browser has it: what has changed, whole or not at all. */
// The lock: after an update of this file the old and the new one run side by side for a while
const renew = (): Promise<void> => (renewing ??= navigator.locks.request('kmr-shell', async () => {
  said.clear();
  const answer = await fetch(LIST, { cache: 'no-cache' });
  if (!answer.ok) throw new Error(`${LIST}: HTTP ${answer.status}`);
  const list = await answer.text();
  const shell = JSON.parse(list) as Shell;
  const name = SHELL + shell.version, before = await nameOf('next');
  if (before === name) return;
  const old = (await (await from(before, LIST))?.json()) as Shell | undefined;
  await caches.delete(name); // one that was not finished
  const cache = await caches.open(name);
  await Promise.all(Object.entries(shell.files).map(async ([path, sha]) => {
    let file = old?.files[path] === sha ? await from(before, path) : undefined;
    if (!file) {
      const r = await fetch(path, { cache: 'no-cache' });
      const data = r.ok ? await r.arrayBuffer() : undefined;
      // The site may be replaced just now
      if (!data || await hashOf(data) !== sha) throw new Error(`${path}: ${r.ok ? 'another version' : `HTTP ${r.status}`}`);
      file = new Response(data, { headers: { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream' } });
    }
    await cache.put(path, file);
  }));
  await cache.put(LIST, new Response(list));
  await setName('next', name);
  const now = await nameOf('now');
  for (const other of await caches.keys()) if (other.startsWith(SHELL) && other !== name && other !== now) await caches.delete(other);
}).finally(() => { renewing = undefined; }));

async function page(e: FetchEvent): Promise<Response> {
  // Not e.request: that could have the browser ask for a password while the patience runs out
  const site = fetch(e.request.url, { cache: 'no-cache', redirect: 'manual' }).catch(() => undefined);
  const answer = await Promise.race([site, new Promise<undefined>((ok) => { setTimeout(ok, PATIENCE_MS, undefined); })]);
  if (answer?.ok) {
    await setName('now', '');
    return answer;
  }
  // No answer, or a server that says it is out of order
  if (!answer || answer.status >= 500) {
    const name = await nameOf('next');
    const mine = await from(name, PAGE);
    if (mine) {
      await setName('now', name);
      return mine;
    }
  }
  // Anything else is between the site and the browser. The page puts this back when the game runs (main.ts)
  await setName('now', '');
  await sw.registration.unregister();
  return new Response('<script>location.reload()</script>', { headers: { 'content-type': 'text/html' } });
}

const part = async (e: FetchEvent, path: string): Promise<Response> =>
  (await from(await nameOf('now'), path)) ?? fetch(e.request);

sw.addEventListener('install', (e) => e.waitUntil(renew()));
sw.addEventListener('message', (e) => { if (e.data === 'renew') e.waitUntil(renew().catch(() => {})); });
sw.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), site = new URL(sw.registration.scope);
  if (e.request.method !== 'GET' || url.origin !== site.origin || !url.pathname.startsWith(site.pathname)) return;
  const path = url.pathname.slice(site.pathname.length);
  if (e.request.mode === 'navigate') {
    if (path === '' || path === PAGE) e.respondWith(page(e));
    return;
  }
  // The game's files are kept elsewhere
  if (!/^(assets|open)\//.test(path) && path !== LIST && said.get('now') !== '') e.respondWith(part(e, path));
});
