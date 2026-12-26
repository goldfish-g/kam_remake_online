// The test server (tests/bench/web/server.ts) as the site's visits use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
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
