// T7 item f, on this machine: the page's own speed test (web/shell/bench.ts) in each browser, with
// the machine's load before and after. There is no graphics card here: with "dry" (the default) the
// draw calls are left out and the numbers are the game's own work; without it, the software
// renderer's as well. Neither says how a real device draws. "pictures" keeps a picture of each part,
// which costs time, so its numbers do not count.
//
// Usage: bench.mjs [options, as ?bench takes them, joined by commas; hz120: on a display that fast] [browser ...]
import { readFile, writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, display, engines, load, reports, serve } from './lib.mjs';

const [options = 'dry,quick', ...names] = process.argv.slice(2);
const server = await serve();
for (const name of names.length ? names : ['chromium', 'firefox']) {
  const before = await load();
  const known = new Set((await reports()).map((r) => r.session));
  const browser = await engines[name].launch(LAUNCH[name]);
  const log = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (m) => log.push(m.text()));
    const hz = /hz(\d+)/.exec(options)?.[1];
    if (hz) await display(page, +hz);
    await page.goto(`http://127.0.0.1:8080/?bench=auto,${options}`);
    if (options.includes('pictures')) {
      for (let last = '', n = 0; ;) {
        const now = await page.evaluate(() => document.body.dataset.bench ? 'done' : document.querySelector('.bench-progress')?.textContent ?? '');
        if (now === 'done') break;
        if (now !== last) {
          last = now;
          await page.waitForTimeout(3000);
          await page.screenshot({ path: `${OUT}/${name}-${String(++n).padStart(2, '0')}.png` });
          log.push(`picture ${n}: ${now}`);
        }
        await page.waitForTimeout(300);
      }
    }
    await page.waitForFunction(() => document.body.dataset.bench || document.querySelector('.notice-2'), null, { timeout: 600000, polling: 1000 });
    await page.screenshot({ path: `${OUT}/${name}-bench.png` });
    log.push(await page.evaluate(() => document.body.innerText));
  } catch (e) {
    log.push(`failed: ${e.message}`);
  }
  await browser.close();
  await writeFile(`${OUT}/${name}-bench.log`, log.join('\n') + '\n');
  const report = (await reports()).find((r) => !known.has(r.session));
  console.log(`\n${name} (${options}); load before ${before}; after ${await load()}`);
  // A container with a limit on processors stands still for a moment when it has used them up
  console.log(`  ${(await readFile('/sys/fs/cgroup/cpu.stat', 'utf8').catch(() => '')).split('\n').filter((l) => /throttled/.test(l)).join(', ')}`);
  if (!report?.bench) { console.log(`  no result: ${log.slice(-3).join(' | ')}`); continue; }
  console.log(`  ${report.renderer}; game memory ${report.memoryMB} MB, textures ${report.texturesMB} MB; save loaded in ${report.bench.loadMs} ms${report.bench.failed ? `; FAILED ${report.bench.failed}` : ''}`);
  for (const r of report.bench.results)
    console.log(`  ${r.name.padEnd(20)} ${String(r.fps).padStart(6)} fps  interval p50 ${r.interval.p50} p95 ${r.interval.p95} p99 ${r.interval.p99} max ${r.interval.max}  over 50 ms: ${r.over50ms}  work avg ${r.work.avg} p95 ${r.work.p95} max ${r.work.max}  step avg ${r.step.avg} p95 ${r.step.p95} (${r.step.ticks} ticks)  rest avg ${r.rest.avg}  ahead ${Math.round(100 * r.ahead)}%  busy ${Math.round(100 * r.busy)}% (${Math.round(100 * r.spun)}% kept awake)  calls ${r.drawCalls}  saves ${r.saves.map((s) => `${s.workMs}/${s.intervalMs}`).join(' ') || '-'}`);
}
server.stop();
