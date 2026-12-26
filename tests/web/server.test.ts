// The test server (tests/bench/web/server.ts) as the site's visits use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
  await mkdir(join(dir, 'touch', 'assets'), { recursive: true });
  await writeFile(join(dir, 'touch', 'index.html'), 'second');
  await writeFile(join(dir, 'touch', 'assets', file), 'a pack');
  const port = 8092;
  const server = spawn('node', ['--no-warnings', 'tests/bench/web/server.ts', dir, String(port), join(dir, 'reports')], { stdio: 'ignore' });
  try {
    const at = `http://127.0.0.1:${port}/`;
    for (let i = 0; i < 100 && !await fetch(at).then((r) => r.ok, () => false); i++) await new Promise((ok) => setTimeout(ok, 50));
    const text = async (path: string, headers = {}) => { const r = await fetch(at + path, { headers }); return `${r.status} ${await r.text()} ${r.headers.get('content-type')?.split(';')[0]}`; };
    assert.equal(await text(''), '200 first text/html');
    assert.equal(await text('touch/'), '200 second text/html');
    // Typed without the slash
    const led = await fetch(`${at}touch?own`, { redirect: 'manual' });
    assert.deepEqual([led.status, led.headers.get('location')], [302, '/touch/?own']);
    assert.equal(await text('touch'), '200 second text/html');
    assert.equal(await text(`touch/assets/${file}`, { range: 'bytes=2-' }), '206 pack application/octet-stream');
    assert.match((await fetch(`${at}touch/assets/${file}`)).headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await fetch(`${at}other/`)).status, 404);
  } finally {
    server.kill();
  }
});
