// Export and import of saves, replays and maps (Docs/WebPort/DESIGN.md 6.5, work package P6.6), as a
// player does it: clicks and touches on the game's lists, files through the browser's own downloads
// and file window. The page says nothing unless something would be replaced or went wrong. Two web
// addresses of the site stand for two places: http://kmr-server:8080, a plain one, and
// http://127.0.0.1:8080, which counts as a secure one.
//
// Usage: transfer.mjs <chromium|firefox|webkit> <part ...>     (webkit: its game runs in the page, inframe.mjs)
//   move    a game is saved in one browser, taken along, opened in another by touch and played on
//   address the same within one browser, between the two addresses
//   lists   the four lists and their buttons: a replay is watched, a map comes in and is played
//   refuse  the desktop game's save (WITH=<dir>/native) loads; another version's (WITH/official) and
//           damaged or hostile files are refused; nothing is replaced unasked; it survives a reload
//   progress  how far a campaign is, out of one browser and into another (a site with the campaigns)
//   campaign  a campaign of the player's own: in, played, kept, asked about, and out again
//   media     a track of their own, which the game plays, and graphics in the place of the game's
//   update  saves kept with an older build of the site (WITH/site-before) are there with this one
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inFrame } from './inframe.mjs';
import { LAUNCH, OUT, below, engines, load, pastFilms, png, serve, sleep, until } from './lib.mjs';
import { readZip, writeZip } from '/w/site/worker/zip.js';

const [name = 'chromium', ...parts] = process.argv.slice(2);
const SECURE = 'http://127.0.0.1:8080';
const PLAIN = name === 'webkit' ? SECURE : 'http://kmr-server:8080'; // WebKit finds no name without a network
let failures = 0;
const from = Date.now();
const check = (what, ok, more = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more ? ` (${more})` : ''}`);
  return ok;
};
await mkdir(OUT, { recursive: true });

/** A browser with a storage of its own, at one address. */
async function visit({ browser, context, url = PLAIN, viewport = [1024, 768], touch = false, tag }) {
  context ??= await browser.newContext({
    viewport: { width: viewport[0], height: viewport[1] }, acceptDownloads: true, hasTouch: touch,
    ...(touch && name !== 'firefox' ? { isMobile: true } : {}),
  });
  const page = await context.newPage();
  if (name === 'webkit') await inFrame(page);
  const log = [];
  page.on('console', (m) => log.push(m.text()));
  page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
  let missing;
  page.on('response', (r) => { if (r.status() === 404 && r.url().endsWith('.js')) missing = r.url(); });
  page.on('dialog', (d) => d.accept());
  // For good, not only while one is awaited: Playwright turns this on and off with its listeners,
  // too late at times, and Firefox then opens a real file window
  page.on('filechooser', () => {});
  const [w, h] = viewport;
  const scale = Math.max(1, 1024 / w, 768 / h);
  const left = (Math.round(w * scale) - 1024) / 2, top = (Math.round(h * scale) - 768) / 2;
  const v = {
    page, context, log, tag,
    async open() {
      await page.goto(`${url}/?trace`);
      // The page may load itself again (leave.mjs)
      if (!await until(() => missing || page.evaluate(() => !document.getElementById('status')).catch(() => false), 90000) || missing) throw new Error(`the game did not start: ${missing ?? ""} ${log.slice(-5).join(' | ')}`);
      await sleep(700);
      await pastFilms(page);
    },
    /** A place of the game's menu, by its position on a screen of 1024 x 768. */
    async menu(x, y, ms = 900) {
      const at = [(left + x) / scale, (top + y) / scale];
      await (touch ? page.touchscreen.tap(...at) : page.mouse.click(...at));
      await sleep(ms);
    },
    async press(label) {
      const b = page.locator('.question button, .notice button', { hasText: label }).first();
      await (touch ? b.tap() : b.click());
      await sleep(300);
    },
    /** What the page says: a question or a message, the buttons left out. */
    text: async () => (await page.locator('.question p, .notice').allInnerTexts()).join(' / ').replace(/\s*\n\s*OK$/, ''),
    /** One press on the game's button at x, y, and the files chosen in the browser's own file window.
     *  Returns what the page says of them once they are in the game: nothing, if all is well. */
    async choose(x, y, files) {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), v.menu(x, y, 0)]);
      return v.said(() => chooser.setFiles(files));
    },
    async said(act) {
      const opened = () => log.filter((l) => l.startsWith('[files] opened')).length;
      const before = opened();
      await act();
      await until(async () => opened() > before || await v.text() !== '', 60000, 100);
      await sleep(400);
      return v.text();
    },
    async file(act) {
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), act()]);
      const path = join(OUT, `${name}-${tag}-${d.suggestedFilename()}`);
      await d.saveAs(path);
      return { path, name: d.suggestedFilename(), entries: await Promise.all((await readZip(new Blob([await readFile(path)]))).map(async (e) => ({ path: e.path, data: await e.read() }))) };
    },
    /** What the browser keeps of the game, once it is written. */
    async kept(pattern) {
      await sleep(400);
      const keys = await page.evaluate(() => new Promise((ok, no) => {
        const r = indexedDB.open('kmr-fs');
        r.onerror = () => no(r.error);
        r.onsuccess = () => {
          const store = r.result.objectStoreNames[0];
          const q = r.result.transaction(store).objectStore(store).getAllKeys();
          q.onsuccess = () => { r.result.close(); ok(q.result); };
        };
      }));
      return keys.filter((k) => pattern.test(k));
    },
    playing: () => log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true',
    /** Waits until a game runs, and sees it draw. */
    async plays(what, shot) {
      const ok = await until(() => v.playing(), 60000);
      await sleep(3000);
      await v.shot(shot);
      check(what, !!ok && !log.some((l) => /game crashed|could not run|PAGE ERROR/.test(l)), ok ? '' : log.slice(-3).join(' | '));
    },
    shot: (n) => page.screenshot({ path: join(OUT, `${name}-${tag}-${n}.png`) }),
  };
  return v;
}

const toLoadList = async (v) => { await v.menu(512, 354); await v.menu(512, 563, 1500); };
const names = (entries) => entries.map((e) => e.path).sort().join(', ');
const upload = (path, data) => ({ name: path.split('/').pop(), mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
const folderFiles = async (dir) => Promise.all((await readdir(dir)).map(async (f) => upload(f, await readFile(join(dir, f)))));

/** The colour at a place of the page. */
const pixel = async (v, x, y) => v.page.evaluate(async (url) => {
  const picture = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(1, 1).getContext('2d');
  c.drawImage(picture, 0, 0);
  return [...c.getImageData(0, 0, 1, 1).data];
}, `data:image/png;base64,${(await v.page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64')}`);


const PARTS = {
  async move(browser) {
    const a = await visit({ browser, tag: 'first' });
    await a.open();
    await a.menu(512, 354);
    await a.menu(512, 354); // the tutorial
    check('a mission runs in the first browser', await until(() => a.playing(), 60000));
    await sleep(2500);
    await a.page.keyboard.press('F4');
    await sleep(700);
    await a.menu(98, 487);
    await a.page.keyboard.press('Control+A');
    await a.page.keyboard.type('Taken along', { delay: 40 });
    await a.menu(100, 727, 2500);
    check('its save is kept', (await until(async () => { const k = await a.kept(/^\/kmr\/saves\/taken along\//); return k.length >= 3 && k; }, 15000))?.length >= 3);
    await a.open();
    await toLoadList(a);
    await a.menu(200, 118);
    await a.shot('load-list');
    const one = await a.file(() => a.menu(285, 650));
    check('"Save to a file" gives a zip of the save', /^Saves\/Taken along\/Taken along\.bas, .*\.rpl, .*\.sav/.test(names(one.entries)), `${one.name}: ${names(one.entries)}`);
    await sleep(1000);
    await a.shot('saved-to-file');
    check('without a word', await a.text() === '', await a.text());
    const all = await a.file(() => a.menu(375, 690));
    check('"Save all to a file" gives everything in one file', names(all.entries).includes('Saves/Taken along/Taken along.sav'), `${all.name}: ${names(all.entries)}`);
    await a.context.close();

    // Another browser, the size of a folded phone, by touch alone
    const other = await engines[name].launch(LAUNCH[name]);
    const b = await visit({ browser: other, tag: 'phone', viewport: [412, 754], touch: true });
    await b.open();
    await toLoadList(b);
    await b.shot('empty-list');
    const said = await b.choose(465, 650, [one.path]);
    check('it comes in on the phone, without a word', said === '', said);
    await sleep(1500);
    await b.shot('list');
    check('it is kept there', (await b.kept(/^\/kmr\/saves\/taken along\//)).length === one.entries.length);
    await b.menu(374, 568, 500); // Load
    await b.plays('it is selected, loads and plays on by touch', 'plays-on');
    await other.close();
  },

  async address(browser) {
    const a = await visit({ browser, tag: 'address' });
    await a.open();
    await toLoadList(a);
    // Nothing of the player's yet: that is worth a sentence
    await a.menu(375, 690);
    check('there is nothing to save yet', /could not be saved: there is nothing of yours yet\.$/.test(await a.text()), await a.text());
    await a.press('OK');
    await a.choose(465, 650, await folderFiles('/with/native'));
    const all = await a.file(() => a.menu(375, 690));
    await a.page.close();
    // The same browser at its other address: a storage of its own
    const c = await visit({ context: a.context, url: SECURE, tag: 'other-address' });
    await c.open();
    check('the other address does not show the save', (await c.kept(/^\/kmr\/saves\//)).length === 0);
    await toLoadList(c);
    check('everything comes in there', await c.choose(465, 650, [all.path]) === '' && (await c.kept(/^\/kmr\/saves\/long mission\//)).length === 3);
    await sleep(1200);
    await c.menu(374, 568, 500);
    await c.plays('and plays on there', 'plays-on');
    await a.context.close();
  },

  async lists(browser) {
    const native = await folderFiles('/with/native');
    const v = await visit({ browser, tag: 'lists' });
    await v.open();
    // Replays
    await v.menu(512, below(434), 1500);
    await v.shot('replays-empty');
    check('a save comes in from the replay list', await v.choose(445, 686, native) === '');
    await sleep(1500);
    await v.shot('replays');
    await v.menu(355, 575, 4000); // View Replay
    await v.shot('replay-watched');
    // A list stands still, a replay does not
    const frame = await v.page.screenshot();
    const moves = await until(async () => Buffer.compare(frame, await v.page.screenshot()) !== 0, 10000, 1000);
    check('it is watched', !v.log.some((l) => /game crashed|PAGE ERROR/.test(l)) && moves);
    await v.open();
    await v.menu(512, below(434), 1500);
    await v.menu(300, 174);
    const replay = await v.file(() => v.menu(265, 686));
    check('the replay goes to a file', /Saves\/Long mission\/Long mission\.rpl/.test(names(replay.entries)), names(replay.entries));
    check('byte for byte', native.every((n) => replay.entries.some((e) => e.path.endsWith(`/${n.name}`) && Buffer.compare(Buffer.from(e.data), n.buffer) === 0)));
    // Single maps: one of the game's own to a file, and in again under another name
    await v.menu(512, 740); // Back
    await v.menu(512, 354);
    await v.menu(512, 523, 2500);
    await v.menu(750, 200, 1200);
    await v.shot('single-maps');
    const map = await v.file(() => v.menu(642, 709));
    check('a map goes to a file', /^Maps\/.*\.dat/.test(names(map.entries)), names(map.entries).slice(0, 200));
    const old = map.entries.find((e) => e.path.endsWith('.map')).path.split('/')[1];
    // The game's own map, exactly as it is here: no second one, and the list turns to it
    await v.menu(750, 280, 1200);
    const another = await v.file(() => v.menu(642, 709));
    check('a map that is here already is no trouble', await v.choose(873, 709, [map.path]) === '' && (await v.kept(/^\/kmr\/maps\//)).filter((k) => !k.endsWith('.mi')).length === 0);
    await sleep(2500);
    const again = await v.file(() => v.menu(642, 709));
    check('and is selected', again.name === map.name && another.name !== map.name, `${another.name}, then ${again.name}`);
    const mine = map.entries.filter((e) => e.path.split('/').length === 3).map((e) => upload(e.path.replaceAll(old, 'My own map'), e.data));
    check('a map comes in as its files', await v.choose(873, 709, mine) === '', mine.map((m) => m.name).join(', ').slice(0, 160));
    await sleep(2500);
    await v.shot('single-maps-mine');
    const back = await v.file(() => v.menu(642, 709));
    check('it is selected in the list', /My.own.map/.test(back.name), back.name);

    await v.menu(372, 709, 500); // Start
    await v.plays('the map is played', 'map-played');
    await v.open();
    await v.menu(512, below(394), 3000);
    await v.menu(520, 104, 800);
    await v.shot('map-editor');
    const edited = await v.file(() => v.menu(412, 615));
    check('the map editor\'s list saves a map to a file', /\.map/.test(names(edited.entries)), edited.name);
    // Files dropped on the page: here in the list of maps, and where no list would show them
    const drop = async () => {
      const dropped = await v.page.evaluateHandle(({ bytes }) => {
        DataTransferItem.prototype.webkitGetAsEntry = () => null; // WebKit's cannot be read of a file that is made up
        const d = new DataTransfer();
        d.items.add(new File([new Uint8Array(bytes)], 'dropped.zip'));
        return d;
      }, { bytes: [...await readFile(back.path)] });
      return v.said(() => v.page.dispatchEvent('#game', 'drop', { dataTransfer: dropped }));
    };
    check('a file dropped on the game comes in', await drop() === '', v.log.filter((l) => l.startsWith('[files] opened')).pop());
    await v.open();
    const where = await drop();
    await v.shot('dropped');
    check('in the main menu the page says where it is', where === '"My own map" is under "Play Single Map" now.', where);
    await v.context.close();
  },

  async refuse(browser) {
    const native = await folderFiles('/with/native'), official = await folderFiles('/with/official');
    const v = await visit({ browser, tag: 'refuse', viewport: [832, 604], touch: true });
    await v.open();
    await toLoadList(v);
    const choose = (files) => v.choose(465, 650, files);
    check('the desktop build\'s save comes in', await choose(native) === '');
    const told = await choose(official);
    await v.shot('other-version');
    check('another version\'s save is refused, with the reason', /could not be opened: it is from version r16397 of the game, and this is r16441\.$/.test(told), told);
    await v.press('OK');
    const before = await v.kept(/^\/kmr\//);
    // Damaged and hostile files
    const zip = async (files) => Buffer.from(await (await writeZip(files.map(([path, data]) => ({ path, data: new Uint8Array(data) })))).arrayBuffer());
    const cut = native.map((n) => (n.name.endsWith('.sav') ? { ...n, buffer: n.buffer.subarray(0, 60) } : n));
    const bad = [
      ['a damaged save', cut, /"Long mission" could not be opened: .*damaged/],
      ['a zip that points out of the folders', [upload('evil.zip', await zip([['../../data/defines/unit.dat', native[0].buffer], ['Saves/x/x.sav', native[0].buffer]]))], /write outside/],
      ['a web page', [upload('page.html', Buffer.from('<script>document.title="hacked"</script>'))], /nothing for the game in it/],
      ['a zip that is none', [upload('broken.zip', Buffer.from('PK\x03\x04 not a zip at all'))], /"broken\.zip" could not be opened: /],
      ['markup in a name', native.map((n) => ({ ...n, name: n.name.replace('Long mission', '<img src=x onerror=alert(1)>') })), /characters a file cannot have/],
    ];
    for (const [what, files, expected] of bad) {
      const said = await choose(files);
      check(`${what} is refused`, expected.test(said), said);
      if (files === cut) await v.shot('damaged');
      await v.press('OK');
    }
    // The game itself goes on noting what it finds of its maps
    const more = (await v.kept(/^\/kmr\//)).filter((k) => !before.includes(k) && !k.endsWith('.mi'));
    check('and nothing of them is kept', more.length === 0 && await v.page.locator('body img').count() === 0, more.join(', '));
    // Another save of the same name: the player is asked
    const other = native.map((n) => (n.name.endsWith('.rpl') ? { ...n, buffer: Buffer.concat([n.buffer, Buffer.from([0])]) } : n));
    const bytesKept = () => v.kept(/^\/kmr\/saves\/long mission/);
    const asked = await choose(other);
    await v.shot('asks');
    check('another save of that name: it asks', asked === '"Long mission" is already here.', asked);
    check('and has stored nothing yet', (await bytesKept()).length === 3);
    await v.page.keyboard.press('Escape');
    await sleep(500);
    check('left out', await v.text() === '' && (await bytesKept()).length === 3);
    await choose(other);
    await v.press('Keep both');
    check('both kept', await v.text() === '' && (await until(async () => (await bytesKept()).length === 6, 5000)), v.log.filter((l) => l.startsWith('[files] opened')).pop());
    await choose(other);
    await v.press('Replace');
    check('replaced when asked for', await v.text() === '' && (await bytesKept()).length === 6, v.log.filter((l) => l.startsWith('[files] opened')).pop());
    await sleep(2500);
    await v.open();
    await toLoadList(v);
    await v.menu(200, 118);
    await v.shot('after-reload');
    await v.menu(374, 568, 500);
    await v.plays('after a reload the desktop build\'s save loads and plays', 'native-plays');
    await v.context.close();
  },

  async progress(browser) {
    const a = await visit({ browser, tag: 'campaign' });
    await a.open();
    await a.menu(512, 354);
    await a.menu(512, 454, 1500);
    await a.menu(300, 150, 1000);
    await a.shot('campaigns');
    await a.menu(760, 695, 3000); // Start: the campaign's map, which notes that it has been opened
    await a.shot('campaign');
    await a.open();
    await toLoadList(a);
    const all = await a.file(() => a.menu(375, 690));
    const xml = all.entries.find((e) => /^SavesCMP\/\w+\.xml$/.test(e.path));
    check('the game\'s own record of a campaign goes along', !!xml, `${names(all.entries)}: ${xml && Buffer.from(xml.data).toString().replace(/\s+/g, ' ').slice(0, 160)}`);
    await a.context.close();
    const b = await visit({ browser, tag: 'campaign-there' });
    await b.open();
    await toLoadList(b);
    const said = await b.choose(465, 650, [all.path]);
    check('and comes in elsewhere', /is under "Campaigns" now\.$/.test(said), said);
    await b.press('OK');
    // Further on in the file than here
    const further = Buffer.from(Buffer.from(xml.data).toString().replace(/unlockedMission="\d+"/, 'unlockedMission="4"'));
    const zip = Buffer.from(await (await writeZip([{ path: xml.path, data: new Uint8Array(further) }])).arrayBuffer());
    const asked = await b.choose(465, 650, [upload('further.zip', zip)]);
    await b.shot('campaign-asks');
    check('other progress is asked about', /: you are at mission 1 here, and at mission 5 in the file\.$/.test(asked), asked);
    await b.press('Replace');
    await b.press('OK'); // where it is
    await b.menu(374, 729); // Back
    await b.menu(512, 454, 1500);
    await b.menu(300, 150, 1000);
    await b.shot('campaigns-after');
    check('without a crash', !b.log.some((l) => /game crashed|PAGE ERROR/.test(l)));
    await b.context.close();
  },

  /** The question before a campaign is taken out, twenty times: whether it comes, and how soon. */
  removals: (browser) => PARTS.campaign(browser, 20),

  /** A campaign of the player's own comes in, is played, stays, and goes out again. */
  async campaign(browser, removals = 0) {
    const CAMPAIGNS = [512, 454], [SAVE, OPEN, REMOVE] = [160, 331, 502].map((x) => [x, 615]);
    const v = await visit({ browser, tag: 'own-campaign' });
    await v.open();
    // Two missions out of one of the game's own maps
    await v.menu(512, 354);
    await v.menu(512, 523, 2500);
    await v.menu(750, 200, 1200);
    const { entries } = await v.file(() => v.menu(642, 709));
    const old = entries.find((e) => e.path.endsWith('.map')).path.split('/')[1];
    const mission = (n) => entries.filter((e) => /\.(dat|map|script)$/.test(e.path) && e.path.split('/')[2].startsWith(`${old}.`))
      .map((e) => [`OWN0${n}/OWN0${n}.${e.path.split('.').pop()}`, e.data]);
    const info = [3, 0, 79, 87, 78, 2, ...[1, 2].flatMap((n) => [n * 200, 0, 200, 0, 0, 0])];
    const texts = Buffer.from('\uFEFF0:My campaign\r\n1:Mission %d\r\n2:Two missions of my own.\r\n');
    const pack = async (more = []) => Buffer.from(await (await writeZip([['info.cmp', info], ['text.eng.libx', texts], ...mission(1), ...mission(2), ...more]
      .map(([path, data]) => ({ path: `My campaign/${path}`, data: new Uint8Array(data) })))).arrayBuffer());
    const mine = await pack();
    const toCampaigns = async () => { await v.open(); await v.menu(512, 354); await v.menu(...CAMPAIGNS, 1500); };
    const kept = () => v.kept(/^\/kmr\/campaigns\/my campaign\//);
    await toCampaigns();
    await v.shot('before');
    check('a campaign comes in, without a word', await v.choose(...OPEN, [upload('own.zip', mine)]) === '', await v.text());
    await sleep(1500);
    await v.shot('in-the-list');
    check('it is kept', (await until(async () => { const k = await kept(); return k.length >= 5 && k; }, 10000))?.length >= 5, (await kept()).join(', '));
    if (removals) {
      const took = [];
      for (let i = 0; i < removals; i++) {
        await v.menu(300, 150, 800); // one of the game's own is chosen between
        await v.choose(...OPEN, [upload('own.zip', mine)]);
        await sleep(1500);
        const pressed = Date.now();
        await v.menu(...REMOVE, 0);
        const asked = await until(async () => (await v.text()) === 'Remove "My campaign"?', 6000, 25);
        took.push(asked ? Date.now() - pressed : -1);
        if (!asked) { await v.shot(`not-asked-${i}`); console.log(`       round ${i}: "${await v.text()}"; ${v.log.slice(-6).join(' | ').slice(0, 600)}`); continue; }
        await v.press('Cancel');
      }
      check(`it asked ${took.filter((t) => t >= 0).length} times of ${removals}`, took.every((t) => t >= 0), `ms: ${took.join(', ')}`);
      return v.context.close();
    }
    const back = await v.file(() => v.menu(...SAVE));
    check('it is selected, and goes to a file', /^Campaigns\/My campaign\/OWN01\/OWN01\.dat, .*\/info\.cmp, .*\/text\.eng\.libx$/.test(names(back.entries)), `${back.name}: ${names(back.entries)}`);
    await v.menu(760, 695, 2500); // Start
    await v.shot('its-map');
    await v.menu(893, 732, 500); // Start mission
    await v.plays('its first mission is played', 'played');
    await toCampaigns();
    await v.shot('next-visit');
    check('at the next visit it is still there', (await kept()).length >= 5);
    check('the very same again is no trouble', await v.choose(...OPEN, [upload('own.zip', mine)]) === '', await v.text());
    const other = await pack([['notes.txt', Buffer.from('another')]]);
    const asked = await v.choose(...OPEN, [upload('own.zip', other)]);
    check('another one with its letters: it asks', asked === '"My campaign" is already here.', asked);
    await v.shot('asks');
    await v.press('Keep mine');
    check('and leaves mine as it is', !(await kept()).some((k) => k.endsWith('notes.txt')));
    await v.choose(...OPEN, [upload('own.zip', other)]);
    await v.press('Replace');
    check('or replaces it', !!await until(async () => (await kept()).some((k) => k.endsWith('notes.txt')), 5000, 200));
    // What is no campaign
    const zip = async (files) => [upload('x.zip', Buffer.from(await (await writeZip(files.map(([path, data]) => ({ path, data: new Uint8Array(data) })))).arrayBuffer()))];
    for (const [what, files, expected] of [
      ['one without its missions', [['Bad/info.cmp', info]], /^"Bad" could not be opened: its mission 1 is missing\.$/],
      ['one with a damaged list', [['Bad/info.cmp', info.slice(0, 9)], ['Bad/OWN01/OWN01.dat', mission(1)[0][1]]], /^"Bad" could not be opened: /],
    ]) {
      const told = await v.choose(...OPEN, await zip(files));
      check(`${what} is refused`, expected.test(told), told);
      await v.press('OK');
    }
    // The game's own cannot be taken out
    await v.menu(300, 150, 800);
    await v.menu(...REMOVE, 800);
    check('the game\'s own campaigns stay', await v.text() === '', await v.text());
    await v.shot('the-games-own');
    await v.choose(...OPEN, [upload('own.zip', other)]); // selects it
    await sleep(1500);
    await v.menu(...REMOVE, 0);
    await until(async () => await v.text() !== '', 5000, 100);
    check('it is taken out only when the player says so', await v.text() === 'Remove "My campaign"?' && (await kept()).length > 0, await v.text());
    await v.press('Cancel');
    check('or stays', (await kept()).length > 0);
    await v.menu(...REMOVE, 800);
    await v.press('Remove');
    check('it is gone', !!await until(async () => (await kept()).length === 0, 5000, 200), (await kept()).join(', '));
    await sleep(1500);
    await v.shot('gone');
    await toCampaigns();
    await v.shot('gone-next-visit');
    check('for good, and without a crash', (await kept()).length === 0 && !v.log.some((l) => /game crashed|PAGE ERROR/.test(l)));
    await v.context.close();
  },

  /** A track of the player's own is played by the game, and taken out again; graphics replace the game's. */
  async media(browser) {
    const OPTIONS = [512, below(474)], [FIRST, OPEN, REMOVE] = [[180, 462], [163, 590], [298, 590]];
    const v = await visit({ browser, tag: 'own-media' });
    await v.open();
    await v.menu(...OPTIONS, 1000);
    await v.shot('before');
    // Ten seconds of a tone
    const wav = Buffer.alloc(44 + 160000);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    [1, 1].forEach((n, i) => wav.writeUInt16LE(n, 20 + 2 * i)); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(160000, 40);
    for (let i = 0; i < 80000; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), 44 + 2 * i);
    check('a track comes in, without a word', await v.choose(...OPEN, [upload('My tone.wav', wav)]) === '', await v.text());
    await sleep(800);
    await v.shot('track');
    check('it is kept', !!await until(async () => (await v.kept(/^\/kmr\/music\/my tone\.wav$/)).length === 1, 5000, 200));
    const played = () => v.log.some((l) => /^music .*My tone\.wav/.test(l));
    // An old Playwright does not know this key (docker/browsers/versions.Dockerfile)
    const back = () => v.page.keyboard.press('MediaTrackPrevious').catch(() => v.page.evaluate(() => {
      const key = 'MediaTrackPrevious';
      for (const what of ['keydown', 'keyup']) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(what, { key, code: key, bubbles: true, cancelable: true }));
    }));
    for (let i = 0; i < 30 && !played(); i++) { await back(); await sleep(1500); }
    check('the game plays it', played(), v.log.filter((l) => /^music .*musicPlay/.test(l)).slice(-2).join(' | '));
    const noMusic = await v.choose(...OPEN, [upload('Noise.mp3', Buffer.alloc(5000))]);
    check('what is no music is refused', /^"Noise\.mp3" could not be opened: it is damaged or not music\.$/.test(noMusic), noMusic);
    await v.press('OK');
    await v.menu(...FIRST, 600);
    await v.menu(...REMOVE, 800);
    check('it asks before it takes it out', await v.text() === 'Remove "My tone.wav"?', await v.text());
    await v.press('Remove');
    check('the track is gone', !!await until(async () => (await v.kept(/^\/kmr\/music\//)).length === 0, 5000, 200));

    // Graphics: the game's name in the main menu (picture 4 of list 5) as a red rectangle
    const red = png(423, 164, Buffer.alloc(423 * 164 * 4, Buffer.from([255, 0, 0, 255])));
    const zip = async (files) => [upload('Red.zip', Buffer.from(await (await writeZip(files.map(([path, data]) => ({ path, data: new Uint8Array(data) })))).arrayBuffer()))];
    const colour = async () => { const [r, g, b] = await pixel(v, 512, 200); return `${r} ${g} ${b}`; };
    await v.open();
    const own = await colour();
    await v.menu(...OPTIONS, 1000);
    const loaded = v.page.waitForEvent('load', { timeout: 20000 });
    const [chooser] = await Promise.all([v.page.waitForEvent('filechooser', { timeout: 15000 }), v.menu(...OPEN, 0)]);
    await chooser.setFiles(await zip([['5_4.png', red], ['5_5.png', red.subarray(0, 200)], ['readme.txt', Buffer.from('red')]]));
    const told = await until(async () => await v.text().catch(() => ''), 6000, 200);
    check('graphics with a damaged picture are refused', /^"Red" could not be opened: a picture in it is not complete\.$/.test(told || ''), told || '');
    if (told) await v.press('OK');
    const [again] = await Promise.all([v.page.waitForEvent('filechooser', { timeout: 15000 }), v.menu(...OPEN, 0)]);
    await again.setFiles(await zip([['5_4.png', red], ['readme.txt', Buffer.from('red')]]));
    check('graphics come in, and the game starts again with them', !!await loaded.catch(() => false));
    await until(() => v.page.evaluate(() => document.getElementById('game') && !document.getElementById('status')).catch(() => false), 60000, 200);
    await sleep(1500);
    await v.shot('red');
    check('they are in the game', await colour() === '255 0 0' && own !== '255 0 0', `${own}, then ${await colour()}`);
    await v.menu(...OPTIONS, 1000);
    await v.shot('graphics');
    await v.menu(...FIRST, 600);
    await v.menu(...REMOVE, 800);
    check('it asks before it takes them out', await v.text() === 'Remove "Red"?', await v.text());
    const once = v.page.waitForEvent('load', { timeout: 20000 });
    await v.press('Remove');
    check('and starts again without them', !!await once.catch(() => false));
    await until(() => v.page.evaluate(() => document.getElementById('game') && !document.getElementById('status')).catch(() => false), 60000, 200);
    await sleep(1500);
    check('the game looks as before', await colour() === own, await colour());
    check('without a crash', !v.log.some((l) => /game crashed|PAGE ERROR/.test(l)));
    await v.context.close();
  },

  async update(browser) {
    const v = await visit({ browser, tag: 'update' });
    // Which build the page has: the size of its program
    const has = (dir) => stat(`${dir}/kmr.wasm`).then((s) => s.size);
    const got = () => v.page.evaluate(() => fetch('kmr.wasm').then((r) => r.arrayBuffer()).then((b) => b.byteLength));
    const [before, now] = [await has('/with/site-before'), await has('/w/site')];
    check('the two builds differ', before !== now, `${before} and ${now} bytes`);
    // The site as it was before, in the place of this one
    await rename('/w/site', '/w/site-new');
    await rename('/with/site-before', '/w/site');
    await v.open();
    check('the older build runs', await got() === before);
    await v.menu(512, 354);
    await v.menu(512, 354);
    await until(() => v.playing(), 60000);
    await sleep(2500);
    await v.page.keyboard.press('F4');
    await sleep(700);
    await v.menu(98, 487);
    await v.page.keyboard.press('Control+A');
    await v.page.keyboard.type('Before the update', { delay: 40 });
    await v.menu(100, 727, 2500);
    const kept = await until(async () => { const k = await v.kept(/^\/kmr\/saves\/before the update\//); return k.length >= 3 && k; }, 15000);
    check('a game is saved with it', !!kept);
    await rename('/w/site', '/w/site-old');
    await rename('/w/site-new', '/w/site');
    await v.open();
    check('the new build runs', await got() === now);
    check('the save is still kept', (await v.kept(/^\/kmr\/saves\/before the update\//)).length === kept?.length);
    await toLoadList(v);
    await v.shot('list');
    await v.menu(200, 118);
    await v.menu(374, 568, 500);
    await v.plays('and plays on', 'plays-on');
    await v.context.close();
  },
};

const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
for (const part of parts.length ? parts : Object.keys(PARTS).filter((p) => p !== 'removals')) {
  try {
    await PARTS[part](browser);
  } catch (e) {
    const room = await readFile('/sys/fs/cgroup/memory.peak', 'utf8').then((n) => `memory ${Math.round(+n / 1048576)} MB at most`, () => '');
    check(`${part} runs to its end`, false, `${e.message.split('\n')[0]}; ${room}`);
    for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: join(OUT, `${name}-${part}-failed.png`) }).catch(() => {});
  }
}
await browser.close();
server.stop();
await writeFile(join(OUT, `${name}-${parts.join('-')}.txt`), `${failures} failures\n`);
console.log(`${name} ${parts.join(' ')}: ${failures === 0 ? 'all as it should be' : `${failures} FAILED`}, ${((Date.now() - from) / 1000).toFixed(0)} s, load ${await load()}`);
process.exit(failures ? 1 : 0);
