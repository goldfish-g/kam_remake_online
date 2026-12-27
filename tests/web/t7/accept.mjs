// Single player from beginning to end, as a player goes through it (work package P6.12):
//   - a campaign's mission, from the list of campaigns to its results, then the next one from there,
//     and on the next visit the campaign is where it was
//   - a single map with an opponent, chosen from the list, to the end the game itself gives it
//   - a replay of that, from the list of replays to its end, with every check of the game's in it
// The map editor's part is maped.mjs. Everything is clicked but the time in between: the missions are
// played as fast as the browser can, and the player does nothing in them. So the opponent wins the single
// map, and the campaign's goals are given by the harness, as nobody fights for them here.
//
//   tools/web.sh t7 accept <out> [chromium|firefox] [all|campaign|map]
import { LAUNCH, OUT, below, engines, load, pastFilms, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', part = 'all'] = process.argv.slice(2);
await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
let failures = 0;
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };
let page, log = [];
const all = [];
async function visit() {
  await page?.close();
  log = [];
  page = await context.newPage();
  page.on('console', (m) => { log.push(m.text()); all.push(m.text()); });
  page.on('pageerror', (e) => all.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.addInitScript(() => {
    const W = globalThis.Worker;
    globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
  });
  await page.goto('http://127.0.0.1:8080/?trace');
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await pastFilms(page);
  await sleep(1500);
}
const click = async (at, ms = 1200) => { await page.mouse.click(...at); await sleep(ms); };
const shot = (n) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
  theWorker.addEventListener('message', take);
  theWorker.postMessage({ type: 'scene', steps });
}), steps);
/** What a campaign's page tells of the mission it offers. */
const told = () => page.screenshot({ clip: { x: 690, y: 390, width: 310, height: 280 } });
/** A mission runs: the page would ask before it closes. */
const running = () => log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true';
const begins = async () => { log = log.filter((l) => !l.startsWith('leave warning')); const ok = await until(running, 60000, 200); await sleep(2500); return ok; };
const overAt = () => /the mission is over at tick (\d+)/.exec(log.filter((l) => l.includes('the mission is over')).pop() ?? '')?.[1];

// Places on a screen of 1024 x 768
const SINGLE_PLAYER = [512, 354], CAMPAIGNS = [512, 454], SINGLE_MAP = [512, 514], REPLAYS = [512, below(434)];
const SECOND_CAMPAIGN = [200, 184], OPEN_CAMPAIGN = [754, 695], START_MISSION = [894, 733];
const MAP_TYPE = [560, 106], MAP_IN_LIST = [642, 199], START_MAP = [372, 709], MOST_TICKS = 60000;
// The list of replays: the five automatic saves of the game, then the one of its end
const LAST_REPLAY = [300, 273], VIEW_REPLAY = [355, 575];
const FINISH = [512, 439], NEXT_MISSION = [170, 585], RESULTS_BACK = [170, 685];

// --- A campaign
if (part !== 'map') {
await visit();
await click(SINGLE_PLAYER); await click(CAMPAIGNS, 2500); await click(SECOND_CAMPAIGN, 2000); await click(OPEN_CAMPAIGN, 2500);
await shot('1-campaign');
const first = await told();
await click(START_MISSION, 0);
check(await begins(), 'a campaign\'s first mission begins');
check(await scene('ticks 3000; save accept-campaign; win; end 50'), 'it is won', `tick ${overAt()}`);
await sleep(1000); await shot('2-won');
await click(FINISH, 2500); await pastFilms(page); await sleep(1500); await shot('3-results');
await click(NEXT_MISSION, 2500); await shot('4-next-mission');
const second = await told();
await click(START_MISSION, 0);
check(await begins(), 'the next mission begins from the results');
await shot('5-second-mission');
await visit();
await click(SINGLE_PLAYER); await click(CAMPAIGNS, 2500); await click(SECOND_CAMPAIGN, 2000); await click(OPEN_CAMPAIGN, 2500);
await shot('6-campaign-again');
check(!second.equals(first) && second.equals(await told()), 'on the next visit the campaign offers the second mission');
await click(START_MISSION, 0);
check(await begins(), 'and it begins');
await shot('7-second-mission-again');
}

// --- A single map against an opponent
if (part !== 'campaign') {
await visit();
await click(SINGLE_PLAYER); await click(SINGLE_MAP, 2500);
await click(MAP_TYPE, 1500); await click(MAP_IN_LIST, 1500); await shot('8-map');
await click(START_MAP, 0);
check(await begins(), 'a single map begins');
await shot('9-map-begins');
const ended = await scene(`end ${MOST_TICKS}`);
const end = Number(await until(overAt, 10000)); // what the game says may come later than its answer
check(ended && end > 0, 'the opponent ends it', `defeat at tick ${end}`);
await sleep(1000); await shot('10-defeat');
check(await scene('save accept-map'), 'it is saved at its end');
await click(FINISH, 2500); await pastFilms(page); await sleep(1500); await shot('11-results');
await click(RESULTS_BACK, 2000); await shot('12-back');

// --- Its replay
await visit();
await click(REPLAYS, 2500); await click(LAST_REPLAY, 800); await shot('13-replays');
await click(VIEW_REPLAY, 6000);
log = log.filter((l) => !l.includes('the mission is over'));
const through = await scene(`end ${end + 50}`);
await until(overAt, 10000);
await sleep(1000); await shot('14-replay-end');
// A check that does not agree with the game stops the replay, and the page asks what to do
check(through && Math.abs(Number(overAt()) - end) <= 1 && !await page.$('.question'), 'the replay runs to its end, and every check in it agrees with the game', `tick ${overAt()}, the game ended at ${end}`);
}

const bad = all.filter((l) => /PAGE ERROR|stopped with an error|RuntimeError|Exception/.test(l));
check(bad.length === 0, 'no errors', bad.slice(0, 3).join(' | '));
console.log(`load ${await load()}`);
await browser.close();
process.exit(failures ? 1 : 0);
