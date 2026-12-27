// The test server (tests/bench/web/server.ts) as the site's visits use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('two reports of one visit at the same time both arrive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'server-'));
  await writeFile(join(dir, 'index.html'), 'x');
  const port = 8091;
  const server = spawn('node', ['--no-warnings', 'tests/bench/web/server.ts', dir, String(port), join(dir, 'reports')], { stdio: 'ignore' });
  try {
    const at = `http://127.0.0.1:${port}/`;
    for (let i = 0; i < 100 && !await fetch(at).then((r) => r.ok, () => false); i++) await new Promise((ok) => setTimeout(ok, 50));
    const send = (n: number) => fetch(`${at}report`, { method: 'POST', body: JSON.stringify({ session: 'stats-20261226-000000-test', minutes: n, much: 'x'.repeat(20000) }) }).then((r) => r.status);
    const answers: number[] = [];
    for (let i = 0; i < 100; i++) answers.push(...await Promise.all([send(2 * i), send(2 * i + 1)]));
    assert.deepEqual(answers.filter((s) => s !== 204), []);
    assert.deepEqual(await readdir(join(dir, 'reports')), ['stats-20261226-000000-test.json']);
    assert.ok(JSON.parse(await readFile(join(dir, 'reports', 'stats-20261226-000000-test.json'), 'utf8')).minutes >= 198);
  } finally {
    server.kill();
  }
});

test('a second site in a folder is served as the first one is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'server-'));
  const file = '0123456789abcdef'.repeat(4);
  await writeFile(join(dir, 'index.html'), 'first');
  await mkdir(join(dir, 'trial', 'assets'), { recursive: true });
  await writeFile(join(dir, 'trial', 'index.html'), 'second');
  await writeFile(join(dir, 'trial', 'assets', file), 'a pack');
  const port = 8092;
  const server = spawn('node', ['--no-warnings', 'tests/bench/web/server.ts', dir, String(port), join(dir, 'reports')], { stdio: 'ignore' });
  try {
    const at = `http://127.0.0.1:${port}/`;
    for (let i = 0; i < 100 && !await fetch(at).then((r) => r.ok, () => false); i++) await new Promise((ok) => setTimeout(ok, 50));
    const text = async (path: string, headers = {}) => { const r = await fetch(at + path, { headers }); return `${r.status} ${await r.text()} ${r.headers.get('content-type')?.split(';')[0]}`; };
    assert.equal(await text(''), '200 first text/html');
    assert.equal(await text('trial/'), '200 second text/html');
    // Typed without the slash
    const led = await fetch(`${at}trial?own`, { redirect: 'manual' });
    assert.deepEqual([led.status, led.headers.get('location')], [302, '/trial/?own']);
    assert.equal(await text('trial'), '200 second text/html');
    const old = await fetch(`${at}touch/?own`, { redirect: 'manual' });
    assert.deepEqual([old.status, old.headers.get('location')], [302, '/?own']);
    assert.equal(await text(`trial/assets/${file}`, { range: 'bytes=2-' }), '206 pack application/octet-stream');
    assert.match((await fetch(`${at}trial/assets/${file}`)).headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await fetch(`${at}other/`)).status, 404);
  } finally {
    server.kill();
  }
});

test('a WebSocket needs a pass, which lets one in once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'server-'));
  await writeFile(join(dir, 'index.html'), 'x');
  const asked: string[] = [], told: (string | undefined)[] = [];
  const relay = createServer((req, res) => { asked.push(req.url!); res.end('ok 0'); });
  relay.on('upgrade', (req, socket: Socket) => {
    asked.push(req.url!);
    told.push(req.headers.authorization);
    socket.on('error', () => {});
    socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nhello');
  });
  await new Promise<void>((ok) => relay.listen(0, '127.0.0.1', ok));
  const port = 8093, host = `127.0.0.1:${port}`, at = `http://${host}/`;
  const server = spawn('node', ['--no-warnings', 'tests/bench/web/server.ts', dir, String(port), join(dir, 'reports')], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, RELAY: `127.0.0.1:${(relay.address() as AddressInfo).port}`, PASS_MS: '1500' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  /** What a WebSocket that asks for `path` is answered: all of it. */
  const knock = (path: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<string>((ok, no) => {
    const all = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'eA==', 'sec-websocket-version': '13', origin: `http://${host}`, authorization: 'Basic eA==', ...headers };
    const r = request({ host: '127.0.0.1', port, method, path, agent: false, headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v)) });
    r.on('upgrade', (a, socket, head) => { let text = String(head); socket.on('data', (d) => { text += d; }); socket.on('close', () => ok(`${a.statusCode} ${text}`)); });
    r.on('response', (a) => { let text = ''; a.on('data', (d) => { text += d; }); a.on('end', () => ok(`${a.statusCode} ${a.rawHeaders.join(' ')} ${text}`)); });
    r.on('error', no);
    r.end();
  });
  const pass = async () => { const r = await fetch(`${at}relay/pass`); assert.equal(r.headers.get('cache-control'), 'no-store'); return r.text(); };
  const to = 'host=kmr-gameserver&port=56789';
  try {
    for (let i = 0; i < 100 && !await fetch(at).then((r) => r.ok, () => false); i++) await new Promise((ok) => setTimeout(ok, 50));
    const one = await pass();
    assert.match(one, /^[\w-]{43}$/);
    assert.notEqual(one, await pass());
    assert.equal(await knock(`/play?pass=${one}&${to}`), '101 hello');
    // The relay hears neither of the pass nor of the site's password
    assert.deepEqual([asked, told], [[`/connect?${to}`], [undefined]]);

    const old = await pass();
    await new Promise((ok) => setTimeout(ok, 1600));
    const changed = await pass();
    const refused: Record<string, string> = {
      'none': await knock(`/play?${to}`),
      'nothing at all': await knock('/play'),
      'an empty one': await knock(`/play?pass=&${to}`),
      'used': await knock(`/play?pass=${one}&${to}`),
      'old': await knock(`/play?pass=${old}&${to}`),
      'changed': await knock(`/play?pass=${changed.slice(0, -1)}${changed.endsWith('A') ? 'B' : 'A'}&${to}`),
      'a page of another site': await knock(`/play?pass=${await pass()}&${to}`, { origin: 'http://example.com' }),
      'another port of this host': await knock(`/play?pass=${await pass()}&${to}`, { origin: 'http://127.0.0.1:1' }),
      'no page': await knock(`/play?pass=${await pass()}&${to}`, { origin: '' }),
      'a page without an address': await knock(`/play?pass=${await pass()}&${to}`, { origin: 'null' }),
      'not GET': await knock(`/play?pass=${await pass()}&${to}`, {}, 'POST'),
    };
    for (const [what, answer] of Object.entries(refused)) assert.equal(answer, '404 Connection close Content-Length 0 ', what);
    // One that was refused for its page is used up as well
    const spent = await pass();
    await knock(`/play?pass=${spent}&${to}`, { origin: 'http://example.com' });
    assert.match(await knock(`/play?pass=${spent}&${to}`), /^404/);
    // The way it was before is gone
    await assert.rejects(knock(`/relay/connect?${to}`));
    assert.equal((await fetch(`${at}relay/connect?${to}`)).status, 404);
    assert.equal((await fetch(`${at}play`)).status, 404);

    // Many of them: the relay hears of none, and nobody else is kept out
    for (let i = 0; i < 20; i++) assert.ok((await Promise.all(Array.from({ length: 50 }, () => knock(`/play?pass=${'x'.repeat(43)}&${to}`)))).every((a) => a.startsWith('404')));
    assert.equal(asked.length, 1);
    assert.equal(await knock(`/play?pass=${await pass()}&${to}`), '101 hello');
    assert.equal(log.split('\n').filter((l) => l.includes('refused')).length, 0, 'a line a minute, not one for each');

    // More passes than there is room for: the oldest go
    const first = await pass();
    const many = await Promise.all(Array.from({ length: 1000 }, pass));
    assert.match(await knock(`/play?pass=${first}&${to}`), /^404/);
    assert.equal(await knock(`/play?pass=${many.at(-1)}&${to}`), '101 hello');
  } finally {
    server.kill();
    relay.closeAllConnections();
    relay.close();
  }
});
