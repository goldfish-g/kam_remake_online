// The speed test (trial T7 item f; gate G2): with ?bench in the address the page loads a heavy saved
// game, shows it in a few ways, measures each, and sends the result to the test server. The player
// only presses the button. The saved game is on test sites alone (tools/web.sh bench), and what
// the test writes is kept apart from the player's own saves (worker.ts, prepareBench).
//
// ?bench=short is a run of its own, about two minutes: an ordinary mission two hours in, then the
// heavy game's town twice, as it is and with the processor kept busy between frames. A phone lowers
// its processor's clock while the game mostly waits, and the difference shows how much that costs.
//
// ?bench=auto starts without the button, quick measures for a shorter time, dry leaves the draw
// calls out (the game's own work, without a graphics card), hold only loads the game and leaves it
// running (item a, a hidden page); several are joined by commas.
import type { SegmentSummary } from '../worker/stats.ts';
import type { StatsReport } from './stats.ts';

export interface BenchHost {
  worker: Worker;
  /** An input event for the game, as main.ts sends them. */
  send(event: unknown): void;
  /** The size the game draws at; undefined: the window's own. */
  size(fixed?: { width: number; height: number }): { width: number; height: number };
  report: StatsReport;
  options: Set<string>;
  /** Called on the button: sound and full screen need the player's input. */
  begin(): void;
}

const FULL_HD = { width: 1920, height: 1080 };
const TOWN = '125 91';
// The ordinary mission: a computer player's town
const MISSION = { save: 'Long mission', view: 'hand 1' };
const KEY = { left: 37, up: 38, right: 39, down: 40, speed3: 117 };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function runBench(host: BenchHost): Promise<void> {
  const { worker, report, options } = host;
  const pace = options.has('quick') ? 0.4 : 1;
  const box = document.createElement('div');
  box.className = 'question bench';
  const body = document.createElement('div');
  box.append(body);
  document.body.append(box);
  const say = (text: string) => {
    const p = document.createElement('p');
    p.textContent = text;
    body.append(p);
    return p;
  };

  // The worker answers one request at a time
  const answer = <T>(type: string, request: Record<string, unknown>) => new Promise<T>((done) => {
    const take = (e: MessageEvent) => {
      if (e.data.type !== type) return;
      worker.removeEventListener('message', take);
      done(e.data as T);
    };
    worker.addEventListener('message', take);
    worker.postMessage(request);
  });
  const scene = async (steps: string) => {
    const r = await answer<{ ok: boolean; ms: number }>('sceneDone', { type: 'scene', steps });
    if (!r.ok) throw new Error(`the game could not run: ${steps}`);
    return r.ms;
  };
  const results: SegmentSummary[] = [];
  const segment = (name: string) => answer<{ summary: SegmentSummary }>('segmentDone', { type: 'segment', name });
  let hidden = document.hidden;
  document.addEventListener('visibilitychange', () => { hidden ||= document.hidden; });

  const progress = document.createElement('div');
  progress.className = 'notice bench-progress';
  // Measures while `during` runs; what came before is in no result
  const measure = async (name: string, text: string, during: () => Promise<unknown>) => {
    progress.textContent = `Speed test: ${text}`;
    await wait(1500 * pace); // the first frames of a new view load pictures
    await segment(name);
    await during();
    results.push((await segment('between')).summary);
  };
  const held = async (key: number, ms: number) => {
    host.send({ kind: 'keyDown', vk: key, shift: 0, isFirst: true });
    await wait(ms);
    host.send({ kind: 'keyUp', vk: key, shift: 0 });
  };

  const short = options.has('short');
  if (!options.has('auto')) {
    say(short ? 'Short speed test. It plays two saved games for about two minutes and measures how smoothly they run. Please leave this page in front and do not touch anything while it runs.'
      : 'Speed test. It loads a large saved game, plays it for about three minutes and measures how smoothly it runs. Please leave this page in front and do not touch anything while it runs.');
    const wakeLock = (navigator as any).wakeLock; // secure addresses only
    if (!wakeLock && navigator.maxTouchPoints > 0) say('On a phone or tablet, first set the screen to stay on for five minutes or more: if it switches off, the result does not count.');
    const button = document.createElement('button');
    button.textContent = 'Start the speed test';
    body.append(button);
    button.focus();
    await new Promise((done) => button.addEventListener('click', done, { once: true }));
    wakeLock?.request('screen').catch(() => {});
    host.begin();
  }
  box.remove();
  body.replaceChildren();
  document.getElementById('notices')!.append(progress);
  progress.textContent = 'Speed test: loading the saved game';

  const moveAround = async (ms: number) => {
    for (const key of [KEY.right, KEY.down, KEY.left, KEY.up]) await held(key, ms * pace);
  };
  const shortRun = async (): Promise<number> => {
    const loadMs = await scene(`load "${MISSION.save}"`);
    host.size(FULL_HD);
    await scene(`reveal; ${MISSION.view}; zoom 1`);
    await measure('mission-town', 'an ordinary mission, a town', () => wait(20000 * pace));
    await measure('mission-scrolling', 'an ordinary mission, moving over the map', () => moveAround(5000));
    host.size();
    await scene(`${MISSION.view}; zoom 1`);
    await measure('mission-own-size', 'an ordinary mission, the size of this window', () => wait(15000 * pace));
    progress.textContent = 'Speed test: loading the second saved game';
    await scene('load "Speed test"');
    host.size(FULL_HD);
    await scene(`reveal; view ${TOWN}; zoom 1`);
    await measure('town', 'a large battle', () => wait(20000 * pace));
    worker.postMessage({ type: 'busy', on: true });
    await measure('town-busy', 'a large battle, the processor kept busy', () => wait(20000 * pace));
    worker.postMessage({ type: 'busy', on: false });
    return loadMs;
  };
  const fullRun = async (): Promise<number | undefined> => {
    const loadMs = await scene('load "Speed test"');
    host.size(FULL_HD);
    // The middle of the busiest town; the map is shown, as at the end of a long game
    await scene(`reveal; view ${TOWN}; zoom 1`);
    if (options.has('hold')) {
      host.size();
      return undefined;
    }
    await measure('town', 'a town, close up', () => wait(20000 * pace));
    await measure('scrolling', 'moving over the map', () => moveAround(5000));
    await scene(`view ${TOWN}; zoom 0.1`);
    await measure('whole-map', 'as much of the map as fits', () => wait(20000 * pace));
    host.size();
    await scene(`view ${TOWN}; zoom 1`);
    await measure('own-size', 'the size of this window', () => wait(15000 * pace));
    host.size(FULL_HD);
    // Three times the speed brings the automatic saves on, one for each minute of the game
    await held(KEY.speed3, 50);
    await measure('fast', 'three times the speed, with automatic saves', () => wait(60000 * pace));
    return loadMs;
  };

  try {
    await wait(300);
    const own = host.size();
    const loadMs = await (short ? shortRun() : fullRun());
    if (loadMs === undefined) return; // hold

    const saves = results.flatMap((r) => r.saves);
    report.extra = { bench: { options: [...options], loadMs, own, fullHD: FULL_HD, hidden, results } };
    await report.send();
    const named: Record<string, string> = {
      town: 'A town, close up', scrolling: 'Moving over the map', 'whole-map': 'As much of the map as fits',
      'own-size': `The size of this window (${own.width} x ${own.height})`, fast: 'Three times the speed',
      'mission-town': 'Ordinary mission, a town', 'mission-scrolling': 'Ordinary mission, moving over the map',
      'mission-own-size': `Ordinary mission, the size of this window (${own.width} x ${own.height})`,
      'town-busy': 'A town, close up, the processor kept busy',
    };
    document.body.append(box);
    say('Speed test finished.');
    const list = document.createElement('ul');
    for (const r of results) {
      const li = document.createElement('li');
      li.textContent = `${named[r.name]}: ${Math.round(r.fps)} frames a second, slowest ${Math.round(r.interval.max)} ms`
        + (short ? `; the game's step ${r.step.avg.toFixed(1)} ms, the rest ${r.rest.avg.toFixed(1)} ms` : '');
      list.append(li);
    }
    body.append(list);
    if (saves.length > 0) say(`${saves.length} automatic saves; the longest held the picture up for ${Math.round(Math.max(...saves.map((x) => x.intervalMs)))} ms.`);
    if (hidden) say('The page was not in front all the time, so please run the test again.');
    say(report.kept ? `The result has been sent (${report.id}). You can close this page.`
      : 'The result could not be sent. Please take a picture of this page.');
  } catch (e) {
    document.body.append(box);
    say(`The speed test failed: ${e instanceof Error ? e.message : e}`);
    report.extra = { bench: { options: [...options], failed: String(e), results } };
    await report.send();
  } finally {
    progress.remove();
    document.body.dataset.bench = 'done';
  }
}
