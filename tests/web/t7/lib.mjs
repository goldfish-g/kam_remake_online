// Shared by the checks of trial T7 (Docs/WebPort/trials/T7.md), which run inside kmr-browsers
// (tools/web.sh t7 <check>): the project's test server over the site in /w/site, whose reports the
// game's counters send (web/shell/stats.ts), and the browsers.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { chromium, firefox, webkit } from 'playwright';

export const OUT = '/out';
export const REPORTS = join(OUT, 'reports');
export const engines = { chromium, firefox, webkit };
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const load = async () => (await readFile('/proc/loadavg', 'utf8')).split(' ').slice(0, 3).join(' ');

/** Where a line of the main menu is that stands below "Multi player", which only a site with a relay has. */
export const below = (y) => y + (existsSync('/w/site/manifest.json') && JSON.parse(readFileSync('/w/site/manifest.json', 'utf8')).relay ? 40 : 0);

/** Another version of Chrome, or Edge: the image's (docker/browsers/versions.Dockerfile), or "Chrome for Testing", unpacked, in the folder beside the site (WITH). */
const CHROME = ['/opt/chromium-other', '/with/chrome-linux64/chrome'].find((f) => existsSync(f));
/** Software WebGL, as in check.mjs: there is no graphics card in the container. */
export const LAUNCH = {
  chromium: { ...(CHROME ? { executablePath: CHROME, headless: false } : {}), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] },
  firefox: { headless: false },
  webkit: { headless: false },
};

/** The test server (tests/bench/web/server.ts) on `port`; resolves once it answers. */
export async function serve(port = 8080, site = '/w/site') {
  await mkdir(REPORTS, { recursive: true });
  const server = spawn('node', ['--no-warnings', '/w/server.ts', site, String(port), REPORTS], { stdio: ['ignore', 'pipe', 'inherit'] });
  const log = [], requests = [];
  server.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l) (l.startsWith('GET ') ? requests : log).push(l); });
  let up = false, gone = false;
  const end = new Promise((ok) => server.once('exit', () => { gone = true; ok(); }));
  for (let i = 0; i < 300 && !up && !gone; i++) {
    up = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false);
    if (!up) await sleep(100);
  }
  if (!up || gone) throw new Error(`no test server on port ${port}`);
  // Another server can have the port once this one is gone
  return { log, requests, stop: () => { server.kill(); return end; } };
}

/** A line of `mbit` Mbit/s and 30 ms each way between browser and server, shared by all connections. */
export function line(mbit, port, to) {
  const perMs = (mbit * 1e6) / 8 / 1000;
  let free = 0; // when the line has sent what it was given
  return createServer((browser) => {
    const server = connect(to, '127.0.0.1');
    // Timers may swap places when they end in the same millisecond; what they send must not
    const there = [], back = [];
    browser.setNoDelay(true);
    for (const s of [browser, server]) s.on('error', () => { browser.destroy(); server.destroy(); });
    browser.on('data', (d) => { there.push(d); setTimeout(() => server.write(there.shift()), 30); });
    browser.on('end', () => server.end());
    browser.on('close', () => server.destroy()); // called off: nothing more of it takes up the line
    server.on('data', (d) => {
      if (browser.destroyed) return;
      free = Math.max(free, performance.now()) + d.length / perMs;
      // What is on its way at most: a quarter of a second of the line
      if (free - performance.now() > 250) { server.pause(); setTimeout(() => server.resume(), free - performance.now() - 200); }
      back.push(d);
      setTimeout(() => browser.write(back.shift()), free - performance.now() + 30);
    });
    server.on('end', () => setTimeout(() => browser.end(), Math.max(0, free - performance.now()) + 60));
  }).listen(port, '127.0.0.1');
}

/** Resolves once the files that come after the start are here (web/worker/later.ts), if any are to come. */
export async function allHere(page) {
  const coming = (some) => page.waitForFunction((s) => !!document.getElementById('coming')?.textContent === s, some, { timeout: some ? 5000 : 240000, polling: 50 });
  await coming(true).then(() => coming(false), () => {});
}

/**
 * A display of `hz` frames a second, which no browser without a screen has: animation frames, the
 * page's and its workers', come when such a display would give them. Before the page is opened.
 * With `undrawnHz` the game's thread draws nothing while the page says so (undrawn), and the display is that fast then:
 * several games at a time have no graphics card here, and what one would do is not what they are looked at for.
 */
export async function display(page, hz, undrawnHz) {
  // Both threads count the display's frames from the same moment. A frame that comes while one is
  // being worked on is left out, as a browser does
  const code = `{
    let period = 1000 / ${hz};
    const asked = new Map();
    const clock = () => performance.timeOrigin + performance.now();
    let id = 0, waiting = false, last = 0;
    const wait = new MessageChannel();
    const turn = () => {
      const n = Math.floor(clock() / period);
      if (n <= last) return setTimeout(turn, Math.max(0, (last + 1) * period - clock() - 0.3));
      last = n;
      waiting = false;
      const now = [...asked.values()];
      asked.clear();
      for (const f of now) f(n * period - performance.timeOrigin);
    };
    wait.port1.onmessage = turn;
    globalThis.requestAnimationFrame = (f) => {
      asked.set(++id, f);
      if (!waiting) { waiting = true; last = Math.max(last, Math.floor(clock() / period)); wait.port2.postMessage(0); }
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => asked.delete(id);
    if (${!!undrawnHz}) new BroadcastChannel('undrawn').onmessage = (e) => {
      period = 1000 / (e.data ? ${undrawnHz} : ${hz});
      last = Math.floor(clock() / period);
    };
  }\n`;
  await page.addInitScript(code);
  const leaveOut = !undrawnHz ? '' : `{
    let not = false;
    new BroadcastChannel('undrawn').onmessage = (e) => { not = e.data; };
    for (const what of ['drawArrays', 'drawElements']) {
      const draw = WebGL2RenderingContext.prototype[what];
      WebGL2RenderingContext.prototype[what] = function (...a) { if (!not) draw.apply(this, a); };
    }
  }\n`;
  await page.route('**/worker/worker.js', async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: code + leaveOut + await r.text() });
  });
}

export const undrawn = (page, on) => page.evaluate((on) => { const c = new BroadcastChannel('undrawn'); c.postMessage(on); setTimeout(() => c.close(), 1000); }, on);

/** The reports visits have sent, by name. */
export async function reports() {
  const names = (await readdir(REPORTS).catch(() => [])).filter((n) => n.endsWith('.json')).sort();
  return Promise.all(names.map(async (n) => JSON.parse(await readFile(join(REPORTS, n), 'utf8'))));
}

// What the machine has moved out of memory: a long run seems to need less and less without it
const swapped = (pid) => { try { return +(/^SwapPss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0); } catch { return 0; } };
/** Processor time in seconds and memory in MB, swapped out or not, of the processes whose command matches. */
export function processes(pattern) {
  const out = execFileSync('ps', ['-eo', 'pid,rss,pss,cputimes,args', '--no-headers']).toString();
  return out.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length > 4 && pattern.test(f.slice(4).join(' ')))
    .map(([pid, rss, pss, cpu, ...args]) => ({ pid: +pid, rssMB: Math.round(+rss / 1024), pssMB: Math.round((+pss + swapped(pid)) / 1024), swapMB: Math.round(swapped(pid) / 1024), cpu: +cpu, args: args.join(' ').slice(0, 300) }));
}

const run = (command, args) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
/** xdotool: real key presses and clicks, which reach the browser before the page. */
export const xdo = (...args) => { try { return run('xdotool', args.map(String)).trim(); } catch { return ''; } };

/**
 * A browser as a player runs it: its own window, no automation driving it, which would keep hidden
 * pages awake and swallow the browser's shortcuts. The profile lasts as long as `profile`.
 */
export async function realBrowser(name, url, profile = `/tmp/profile-${name}`, app = false, more = []) {
  if (!realBrowser.manager) {
    realBrowser.manager = spawn('openbox', [], { stdio: 'ignore' });
    await sleep(500);
  }
  await mkdir(profile, { recursive: true });
  // Mozilla's Firefox: Playwright's keeps every tab visible
  const exe = name === 'firefox' ? '/opt/firefox/firefox' : engines[name].executablePath();
  if (name === 'firefox') {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(profile, 'user.js'), [
      ['browser.shell.checkDefaultBrowser', false], ['browser.aboutwelcome.enabled', false], ['datareporting.policy.dataSubmissionEnabled', false],
      ['browser.startup.homepage_override.mstone', 'ignore'], ['browser.tabs.warnOnClose', false], ['browser.warnOnQuit', false],
      ['browser.sessionstore.resume_from_crash', false], ['app.update.enabled', false], ['browser.preonboarding.enabled', false], ['termsofuse.bypassNotification', true],
      ['browser.startup.firstrunSkipsHomepage', false], ['trailhead.firstrun.didSeeAboutWelcome', true],
    ].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
  }
  const args = name === 'firefox' ? ['-no-remote', '-profile', profile, '-width', '1600', '-height', '1000', url]
    : ['--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', `--user-data-dir=${profile}`,
      '--window-size=1600,1000', '--window-position=0,0', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--password-store=basic', ...more, app ? `--app=${url}` : url];
  const child = spawn(exe, args, { stdio: 'ignore', env: { ...process.env, HOME: '/tmp' } });
  let gone = false;
  child.on('exit', () => { gone = true; });
  const windowOf = () => xdo('search', '--onlyvisible', '--class', name === 'firefox' ? 'firefox|nightly' : 'chrom').split('\n').filter(Boolean).pop();
  return {
    name, child, gone: () => gone, windowOf,
    focus() { const w = windowOf(); if (w) xdo('windowactivate', '--sync', w); },
    title() { const w = windowOf(); return w ? xdo('getwindowname', w) : ''; },
    async close() { child.kill('SIGTERM'); for (let i = 0; i < 50 && !gone; i++) await sleep(100); if (!gone) child.kill('SIGKILL'); },
  };
}

/** The settings of a Chromium in `profile` whose Energy Saver is always on (3; as chosen by hand: 1 when the battery is
 * low, 2 whenever it runs on one). It then puts busy tabs to sleep that were hidden and silent for five minutes. */
export async function savingPower(profile) {
  await mkdir(profile, { recursive: true });
  await writeFile(join(profile, 'Local State'), JSON.stringify({ performance_tuning: { battery_saver_mode: { state: 3 } } }));
}

/** Waits until `test` gives something, at most `ms`. */
export async function until(test, ms = 180000, every = 500) {
  for (let t = 0; t < ms; t += every) {
    const v = await test();
    if (v) return v;
    await sleep(every);
  }
  return undefined;
}
/** A PNG file of these pixels, row by row, with three or four bytes each. */
export function png(width, height, pixels) {
  const each = pixels.length / width / height;
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
    b.writeUInt32BE(data.length, 0);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, each === 4 ? 6 : 2, 0, 0, 0], 8);
  const rows = Array.from({ length: height }, (_, y) => [Buffer.from([0]), pixels.subarray(y * width * each, (y + 1) * width * each)]).flat();
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', size), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/** The whole screen, browser windows and all: Xvfb keeps it in a file (-fbdir, tools/web.sh), as xwd has it. */
export async function screenshot(file) {
  const xwd = await readFile('/tmp/Xvfb_screen0');
  const [head, width, height, line, colours] = [0, 4, 5, 12, 19].map((n) => xwd.readUInt32BE(4 * n));
  const pixels = Buffer.alloc(3 * width * height);
  for (let y = 0, to = 0; y < height; y++)
    for (let x = 0, from = head + 12 * colours + y * line; x < width; x++, from += 4)
      for (const colour of [2, 1, 0]) pixels[to++] = xwd[from + colour];
  await writeFile(file, png(width, height, pixels));
}

/** At a player's first visit the opening films play, where the site has them: a key leads past them. */
export async function pastFilms(page) {
  for (let i = 0; i < 10 && await page.evaluate(() => !!document.querySelector('video')); i++) {
    await page.keyboard.press('Escape');
    await sleep(400);
  }
}
