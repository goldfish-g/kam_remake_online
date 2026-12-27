// The game while its later files are still coming over a slow line, and when that line is cut (work
// package P8.2; web/worker/later.ts): a campaign fetches at once what it needs, and the page says so;
// without a connection a campaign has no picture and a mission leads to the game's error page, but
// nothing stops; once the connection is back, the same mission starts. At the end the credits, which
// need one font in full.
//
// Usage: offline.mjs [chromium|firefox ...]
import { LAUNCH, OUT, below, engines, line, pastFilms, serve, sleep } from './lib.mjs';

let failures = 0;
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox']) {
  let server = await serve();
  const slow = line(3, 8081, 8080);
  const context = await engines[name].launchPersistentContext(`/tmp/offline-${name}`, { ...LAUNCH[name], viewport: { width: 1024, height: 768 } });
  const page = context.pages()[0] ?? await context.newPage();
  const from = Date.now();
  const log = [];
  page.on('console', (m) => log.push(m.text()));
  const told = () => log.splice(0, log.length, ...log.map((l) => `~${l}`)).filter((l) => /^\[(assets|game crashed)/.test(l)).join('\n       ');
  let shots = 0;
  const check = async (what, ok, more = '') => {
    if (!ok) failures++;
    console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more ? ` (${more})` : ''}`);
    if (!ok) console.log(`       ${told()}`);
    await page.screenshot({ path: `${OUT}/${name}-offline-${String(++shots).padStart(2, '0')}.png` });
  };
  const textOf = (id) => page.evaluate((i) => document.getElementById(i)?.textContent ?? '', id);
  const click = async (x, y, ms = 1000) => { await page.mouse.click(x, y); await sleep(ms); };
  // Until the game has stopped waiting for a second; what the page said meanwhile
  const waited = async () => {
    const said = [];
    for (let i = 0, none = 0; i < 1200 && none < 10; i++) {
      const text = await textOf('waiting');
      if (text && said[said.length - 1] !== text) said.push(text);
      none = text ? 0 : none + 1;
      await sleep(100);
    }
    return said;
  };
  const has = (text) => log.some((l) => l.includes(text));

  await page.goto('http://127.0.0.1:8081/?trace');
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 240000, polling: 100 });
  await sleep(1000);
  await pastFilms(page);
  await click(512, 354);
  await click(512, 454, 1200); // Campaigns
  await click(200, 124, 0);
  const campaign = await waited();
  await check('a campaign shows its map', has('fetched campaign/The Shattered Kingdom') || !!campaign, campaign.join(' '));

  server.stop();
  await context.setOffline(true);
  await click(200, 184, 2000);
  await check('without a connection the page says so', /The Horror of the Feudal Vanity could not be downloaded/.test(await textOf('notices')) && !has('[game crashed]'));
  await click(270, 694);
  await click(512, 354, 5000); // the tutorial
  await check('a mission leads to the error page', has('could not fetch units') || has('could not read /kmr/data/Sprites'), (await textOf('notices')).slice(0, 60));
  await check('and the game goes on', !has('[game crashed]') && !/stopped with an error/.test(await textOf('notices')));

  server = await serve();
  await context.setOffline(false);
  for (const b of await page.$$('#notices button')) await b.click();
  await sleep(3500);
  await click(212, 645); // Back to Menu
  await click(512, 354);
  await click(512, 354, 500);
  await waited();
  await sleep(4000);
  await check('with the connection back the mission starts', has('leave warning true') && !has('[game crashed]'));
  // A visit later, still on the slow line
  await page.goto('http://127.0.0.1:8081/');
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 240000, polling: 100 });
  await sleep(1000);
  await pastFilms(page);
  await click(512, below(514), 0); // Credits
  const credits = await waited();
  await check('the credits fetch the one font they need, counting down', credits.length > 1 && has('fetched fonts-rest/grey') && !has('fetched fonts-rest/metal'), credits.join(' '));
  await sleep(15000);
  await check('the names roll in (see the picture)', true);
  await context.close();
  slow.close();
  server.stop();
  await sleep(500);
}
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
