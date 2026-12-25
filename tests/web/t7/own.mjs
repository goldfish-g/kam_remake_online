// The game from the player's own KaM Remake installation (Docs/WebPort/DESIGN.md 7.3, work package
// P5.7), as a player does it: the page's window, the browser's own folder window, and the game played
// after it. WITH=<dir> holds the official release as installed, in a folder of any name; SITE is a
// site without its assets/ folder, so that nothing can come from there ("both" needs a whole one).
// Two addresses of the site stand for two ways the browser works: http://kmr-server:8080, a plain
// one as in a home network, and http://127.0.0.1:8080, a secure one.
//
// Usage: own.mjs <chromium|firefox> <part ...>
//   folder  the folder is chosen; a mission is played with its music and voices; the next visit
//           asks for nothing
//   secure  the same at the secure address, only until the menu
//   refuse  wrong folders, another version and an incomplete one: what the page says of each
//   phone   by touch on a phone's screen, with a .zip file of the folder
//   both    a visit the ordinary way, one from the own folder, and the ordinary way again
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAUNCH, OUT, allHere, engines, load, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', ...parts] = process.argv.slice(2);
const PLAIN = 'http://kmr-server:8080', SECURE = 'http://127.0.0.1:8080';
const FOLDER = join('/with', (await readdir('/with'))[0]);
let failures = 0;
const from = Date.now();
const check = (what, ok, more = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more ? ` (${more})` : ''}`);
  return ok;
};
await mkdir(OUT, { recursive: true });
// Firefox plays nothing without a sound device: the one check.mjs records from
spawnSync('pulseaudio', ['--start', '--exit-idle-time=-1', '-n', '--load=module-native-protocol-unix', '--load=module-null-sink sink_name=kmr'], { stdio: 'ignore' });
const memory = () => { try { return `${Math.round(+readFileSync('/sys/fs/cgroup/memory.peak', 'utf8') / 1048576)} MB at most, ${readFileSync('/sys/fs/cgroup/memory.events', 'utf8').replace(/\s+/g, ' ')}`; } catch { return 'unknown'; } };
const server = await serve();
// In a container without a network Firefox may not find the made-up name: it is told that it is this machine
const browser = await engines[name].launch({ ...LAUNCH[name], ...(name === 'firefox' ? { firefoxUserPrefs: { 'network.dns.localDomains': 'kmr-server' } } : {}) });

async function visit({ context, url = PLAIN, query = '?own&trace', viewport = [1024, 768], touch = false, tag }) {
  context ??= await browser.newContext({ viewport: { width: viewport[0], height: viewport[1] }, hasTouch: touch, ...(touch && name === 'chromium' ? { isMobile: true } : {}) });
  const page = await context.newPage();
  const log = [];
  page.on('console', (m) => log.push(m.text()));
  page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept());
  page.on('filechooser', () => {}); // for good: see transfer.mjs
  server.requests.length = 0;
  const at = Date.now();
  await page.goto(`${url}/${query}`);
  const v = {
    page, context, log, at,
    text: () => page.locator('.question > div').innerText({ timeout: 60000 }),
    async press(label) {
      const b = page.locator('.question button', { hasText: label }).first();
      await (touch ? b.tap() : b.click());
    },
    /** Chooses in the browser's file window; resolves when the page has something to say, or starts. */
    async choose(label, path) {
      const before = await v.text();
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 60000 }), v.press(label)]);
      await chooser.setFiles(path);
      // A folder that is refused at once shows its progress for a moment only
      await until(async () => (await page.locator('.own progress').count()) > 0 || (await page.locator('.question').count()) === 0
        || (await page.locator('.question > div').innerText({ timeout: 1000 }).catch(() => before)) !== before, 60000, 50);
      await until(async () => (await page.locator('.own progress').count()) === 0, 300000, 100);
      return (await page.locator('.question').count()) > 0 ? v.text() : '';
    },
    async started(what) {
      const ok = await until(() => page.evaluate(() => !document.getElementById('status')).catch(() => false), 120000, 100);
      await sleep(1500);
      return check(what, ok && !log.some((l) => /could not run|PAGE ERROR/.test(l)), ok ? `${((Date.now() - at) / 1000).toFixed(1)} s after opening the page` : `${log.slice(-4).join(' | ')}; memory ${memory()}; ${server.requests.join(' ')}; ${server.log.join(' ')}`);
    },
    shot: (n) => page.screenshot({ path: join(OUT, `${name}-${tag}-${n}.png`) }),
    marks: () => log.filter((l) => /^\[(start|assets)\]/.test(l)).join('\n       '),
    noAssets: () => check('nothing was asked of the site\'s copy of the game files', !server.requests.some((r) => r.includes('/assets/')), [...new Set(server.requests.map((r) => r.split(' ')[1]))].filter((r) => !/\.js$/.test(r)).join(' ')),
  };
  return v;
}

/** The release's folder with some files changed: the rest by hard links, so that it costs no room. */
async function variant(tag, change) {
  const dir = join('/tmp', tag);
  await rm(dir, { recursive: true, force: true });
  execFileSync('cp', ['-al', FOLDER, dir]);
  await change(dir);
  return dir;
}
const replace = async (path, bytes) => { await rm(path); await writeFile(path, bytes); };

const PARTS = {
  async folder(url = PLAIN, whole = true) {
    const v = await visit({ url, tag: whole ? 'folder' : 'secure' });
    check('the page asks for the folder', /Choose your KaM Remake folder, release r16397\. About 700 MB/.test(await v.text()));
    await v.shot('asks');
    const t = Date.now();
    const said = await v.choose('Choose the folder', FOLDER);
    console.log(`       ${((Date.now() - t) / 1000).toFixed(1)} s from choosing the folder to its report; load ${await load()}`);
    // The test site has two maps the release does not have
    check('it says what the folder does not have', /^Not in your folder: 2 maps \(tpr01, tsk01\)\.\s*Start the game$/.test(said), said.replace(/\s+/g, ' ').slice(0, 300));
    await v.shot('report');
    await v.press('Start the game');
    await v.started('the game starts');
    v.noAssets();
    await v.shot('menu');
    console.log(`       ${v.marks()}`);
    if (!whole) return v.context.close();

    // Music: tracks are the player's files too, read by the page
    await v.page.mouse.click(120, 720);
    const music = await until(() => v.page.evaluate(() => kmrAudio.music.stats().find((s) => s.state === 'playing' && s.queued > 0)), 20000);
    check('music plays', !!music, JSON.stringify(music));
    // The second tutorial and a soldier in it, as flows/voices.json has them
    await v.page.mouse.click(512, 354); await sleep(1200);
    await v.page.mouse.click(512, 394);
    check('a mission runs', await until(() => v.log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true', 60000));
    await sleep(4000);
    await v.page.mouse.click(518, 295); await sleep(2500);
    await v.shot('mission');
    const voice = v.log.find((l) => /read .*\/speech\.\w+\/\w+\/select\d+\.wav/.test(l));
    check('a soldier answers, from the player\'s files', !!voice && (await v.page.evaluate(() => kmrAudio.engine.stats())).played > 0, voice);
    v.noAssets();
    check('no file was looked for in vain', !v.log.some((l) => /could not (read|fetch)/.test(l)), v.log.filter((l) => /could not/.test(l)).slice(0, 3).join(' | '));
    await v.page.close();

    const next = await visit({ context: v.context, url, tag: 'next' });
    await next.started('the next visit starts by itself');
    check('without asking', await next.page.locator('.own').count() === 0);
    next.noAssets();
    console.log(`       ${next.marks()}`);
    await v.context.close();
  },
  secure: () => PARTS.folder(SECURE, false),

  async refuse() {
    const v = await visit({ tag: 'refuse' });
    const says = async (what, dir, expected, shot) => {
      const said = await v.choose('Choose the folder', dir);
      check(what, expected.test(said), said.replace(/\s+/g, ' ').slice(0, 330));
      if (shot) await v.shot(shot);
    };
    await says('a folder without the game', '/e2e/t7', /no KaM Remake in it/);
    await says('only its data folder', join(FOLDER, 'data'), /only its folder "data"/);
    await says('an incomplete one', await variant('incomplete', (d) => rm(join(d, 'data/sprites/Units_a.rxx'))), /not complete: data\/Sprites\/Units_a\.rxx is missing/i, 'incomplete');
    await says('another version', await variant('other', async (d) => {
      for (const f of ['Houses_a', 'Trees_a', 'Units_a', 'GUIMain']) await replace(join(d, 'data/sprites', `${f}.rxx`), Buffer.alloc(1000));
    }), /another version[\s\S]*release r16397/, 'version');
    await v.context.close();
  },

  async phone() {
    const zip = '/tmp/KaM Remake.zip';
    if (!await stat(zip).catch(() => undefined))
      execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1][:-4], "zip", *__import__("os").path.split(sys.argv[2]))', zip, FOLDER]);
    console.log(`       the zip file: ${Math.round((await stat(zip)).size / 1048576)} MB`);
    // The Galaxy Z Fold7's cover screen, and its inner one
    const small = await visit({ tag: 'cover', viewport: [360, 840], touch: true });
    await small.text();
    await small.shot('asks');
    await small.context.close();
    const v = await visit({ tag: 'phone', viewport: [816, 906], touch: true });
    check('on a phone the zip file comes first', /or a zip file of it\.[\s\S]*Choose a zip file[\s\S]*Choose the folder/.test(await v.text()));
    await v.shot('asks');
    const t = Date.now();
    const said = await v.choose('Choose a zip file', zip);
    console.log(`       ${((Date.now() - t) / 1000).toFixed(1)} s from choosing the zip file to the report; load ${await load()}`);
    check('it is read', /^Not in your folder: 2 maps/.test(said), said.replace(/\s+/g, ' ').slice(0, 200));
    await v.shot('report');
    await v.press('Start the game');
    await v.started('the game starts');
    v.noAssets();
    await v.shot('menu');
    await v.context.close();
  },

  async both() {
    const a = await visit({ tag: 'both', query: '?trace' });
    await a.started('the ordinary way starts');
    await allHere(a.page);
    await a.page.close();
    const b = await visit({ context: a.context, tag: 'both' });
    check('the own way asks all the same', /your KaM Remake folder/.test(await b.text()));
    await b.choose('Choose the folder', FOLDER);
    await b.press('Start the game');
    await b.started('it starts from the folder');
    b.noAssets();
    await b.page.close();
    const c = await visit({ context: a.context, tag: 'both', query: '?trace' });
    await c.started('the ordinary way again');
    // On-demand files are kept for each way by itself: the ordinary one asks for the music it plays, as ever
    const { lazy } = JSON.parse(readFileSync('/w/site/manifest.json', 'utf8'));
    const asked = server.requests.filter((r) => r.includes('/assets/')).map((r) => lazy.find((f) => r.includes(f.sha256))?.path ?? r);
    check('which still has its files', c.log.some((l) => /, 0\.0 MB fetched/.test(l)) && asked.every((p) => /^Music\//.test(p)), asked.join(', '));
    await a.context.close();
  },
};

for (const part of parts.length > 0 ? parts : ['folder']) {
  try {
    await PARTS[part]();
  } catch (e) {
    check(`${part} runs to its end`, false, e.message.split('\n')[0]);
  }
}
console.log(`       memory ${memory()}`);
await browser.close();
server.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
