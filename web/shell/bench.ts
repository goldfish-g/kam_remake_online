// The speed test (trial T7 item f; gate G2): with ?bench in the address the page loads a heavy saved
// game, shows it in a few ways, measures each, and sends the result to the test server. The player
// only presses the button. The saved game is on test sites alone (tools/web.sh bench), and what
// the test writes is kept apart from the player's own saves (worker.ts, prepareBench).
//
// Its first part is the game's first seconds, when a player who has never been here is still getting
// the sounds of the battle; the others wait until everything is there.
//
// ?bench=short is a run of its own, about a minute: the heavy game's town, as players get it and with
// no pictures drawn ahead (web/worker/ahead.ts). ?bench=ways takes three: each way that was tried to
// make it smooth on a phone. A phone lowers its processor's clock while the game mostly waits, and then
// takes 28 ms for a step instead of 5: longer than a picture is shown. Tried are pictures drawn two and
// three ahead, a processor kept busy for a moment before each step, both together, and, to compare,
// kept busy all the time.
//
// ?bench=points takes a minute too: how long the picture stands still when the game makes a point its
// replay can go back to, as every fifteen minutes, with the automatic save that follows it: beside the
// game, as it does, and in its own step, as it did until 2026-12-26 (WORK.md P6.4). It has eight such
// points before, as a game of two hours.
//
// ?bench=sound is for the ear: soundtest.ts.
//
// ?bench=auto starts without the button, quick measures for a shorter time, dry leaves the draw
// calls out (the game's own work, without a graphics card), slow makes every step take 28 ms as on the
// phone, hold only loads the game and leaves it running (item a, a hidden page); several are joined by
// commas.
import type { SegmentSummary } from '../worker/stats.ts';
import type { StatsReport } from './stats.ts';
import { SoundProbes } from './meter.ts';
import type { SoundMeter, SoundSummary } from './meter.ts';
import { soundTest } from './soundtest.ts';
import type { SoundTestHost } from './soundtest.ts';

export interface BenchHost {
  worker: Worker;
  /** An input event for the game, as main.ts sends them. */
  send(event: unknown): void;
  /** The size the game draws at; undefined: the window's own. */
  size(fixed?: { width: number; height: number }): { width: number; height: number };

  report: StatsReport;
  meter: SoundMeter;
  /** For ?bench=sound. */
  sound: Pick<SoundTestHost, 'audio' | 'music' | 'log'>;
  options: Set<string>;
  /** Called on the button: sound and full screen need the player's input. */
  begin(): void;
}

const FULL_HD = { width: 1920, height: 1080 };
const TOWN = '125 91';
// What ?bench=short and ?bench=ways measure: pictures ahead (undefined: as the game needs them),
// milliseconds of waking before a step
interface Try { name: string; text: string; seconds: number; ahead?: number; wake?: number; busy?: boolean; point?: string }
const SHORT: Try[] = [
  { name: 'town', text: 'As you play it', seconds: 25 },
  { name: 'town-plain', text: 'Without drawing ahead', seconds: 20, ahead: 0 },
];
const POINTS: Try[] = [
  { name: 'points', text: 'As you play it', seconds: 16, point: 'point autosave' },
  { name: 'points-before', text: 'As it was', seconds: 16, point: 'point atonce autosave' },
];
const WAYS: Try[] = [
  { name: 'town-plain', text: 'Without drawing ahead', seconds: 18, ahead: 0 },
  { name: 'town-ahead-2', text: 'Two pictures ahead', seconds: 18, ahead: 2 },
  { name: 'town-wake-20', text: 'Woken shortly before', seconds: 16, ahead: 0, wake: 20 },
  { name: 'town-ahead-3', text: 'Three pictures ahead', seconds: 16, ahead: 3 },
  { name: 'town-wake-40', text: 'Woken long before', seconds: 16, ahead: 0, wake: 40 },
  { name: 'town-ahead-2-wake-20', text: 'Two ahead and woken', seconds: 16, ahead: 2, wake: 20 },
  { name: 'town-busy', text: 'Kept busy', seconds: 15, ahead: 0, busy: true },
  // The phone is warm by now
  { name: 'town-again', text: 'Without drawing ahead, again', seconds: 16, ahead: 0 },
];
const KEY = { left: 37, up: 38, right: 39, down: 40, speed3: 117 };
// Ways to set up the sound, played side by side with the game's own (web/shell/audio.ts): the least
// delay, at the game's rate and at the device's
const PROBES: Record<string, AudioContextOptions> = {
  least: { latencyHint: 'interactive', sampleRate: 44100 },
  leastOwnRate: { latencyHint: 'interactive' },
  more: { latencyHint: 0.05, sampleRate: 44100 },
};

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
  const results: (SegmentSummary & { sound?: SoundSummary; probes?: Record<string, unknown> })[] = [];
  const segment = (name: string) => answer<{ summary: SegmentSummary }>('segmentDone', { type: 'segment', name });
  let hidden = document.hidden;
  document.addEventListener('visibilitychange', () => { hidden ||= document.hidden; });

  const progress = document.createElement('div');
  progress.className = 'notice bench-progress';
  // Measures while `during` runs; what came before is in no result
  const measure = async (name: string, text: string, during: () => Promise<unknown>, settle = 1500, sounds?: Record<string, AudioContextOptions>) => {
    progress.textContent = `Speed test: ${text}`;
    const probes = new SoundProbes();
    if (sounds) await probes.start(sounds);
    await wait(settle * pace); // the first frames of a new view load pictures
    await segment(name);
    host.meter.take();
    await during();
    const sound = host.meter.take();
    results.push({ ...(await segment('between')).summary, sound, ...sounds && { probes: probes.stop() } });
  };
  const held = async (key: number, ms: number) => {
    host.send({ kind: 'keyDown', vk: key, shift: 0, isFirst: true });
    await wait(ms);
    host.send({ kind: 'keyUp', vk: key, shift: 0 });
  };

  const tries = options.has('short') ? SHORT : options.has('points') ? POINTS : options.has('ways') ? WAYS : undefined;
  if (!options.has('auto')) {
    const wakeLock = (navigator as any).wakeLock; // secure addresses only
    say(options.has('sound') ? 'Listen, and press the button when the sound is bad.' : `Keep this page in front for ${tries === SHORT || tries === POINTS ? 'a minute' : tries ? 'three minutes' : 'two minutes'}, and do not touch it.${!wakeLock && navigator.maxTouchPoints > 0 ? ' The screen must not switch off.' : ''}`);
    const starts = (options.has('sound') ? ['3 minutes', '20 minutes'] : ['Start']).map((text) => {
      const button = document.createElement('button');
      button.textContent = text;
      return button;
    });
    const buttons = document.createElement('div');
    buttons.append(...starts);
    body.append(buttons);
    starts[0].focus();
    const pressed = await Promise.race(starts.map((b, i) => new Promise<number>((done) => b.addEventListener('click', () => done(i), { once: true }))));
    if (pressed === 1) options.add('long');
    wakeLock?.request('screen').catch(() => {});
    host.begin();
  }
  box.remove();
  body.replaceChildren();
  document.getElementById('notices')!.append(progress);
  progress.textContent = 'Speed test: loading';

  const moveAround = async (ms: number) => {
    for (const key of [KEY.right, KEY.down, KEY.left, KEY.up]) await held(key, ms * pace);
  };
  const triesRun = async (tries: Try[]): Promise<number> => {
    const loadMs = await scene('load "Speed test"');
    host.size(FULL_HD);
    await scene(`reveal; view ${TOWN}; zoom 1`);
    if (tries === POINTS) await scene('points 8 atonce'); // so that none is still being compressed
    for (const [i, t] of tries.entries()) {
      worker.postMessage({ type: 'ahead', spare: t.ahead });
      worker.postMessage({ type: 'wake', ms: t.wake ?? 0 });
      worker.postMessage({ type: 'busy', on: !!t.busy });
      if (t.ahead === undefined) await wait(4000); // the game finds out by itself
      await measure(t.name, `${i + 1} of ${tries.length}`, async () => {
        const end = performance.now() + t.seconds * 1000 * pace;
        for (; t.point && performance.now() < end - 3000; await wait(4000)) await scene(t.point);
        await wait(end - performance.now());
      });
    }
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
    await measure('start', 'the first seconds', () => Promise.all([
      wait(8000 * pace), Promise.race([answer('allHere', { type: 'allHere' }), wait(20000)]),
    ]), 0);
    await measure('town', 'a town, close up', () => wait(15000 * pace));
    await measure('scrolling', 'moving over the map', () => moveAround(3000));
    await scene(`view ${TOWN}; zoom 0.1`);
    await measure('whole-map', 'as much of the map as fits', () => wait(12000 * pace));
    host.size();
    await scene(`view ${TOWN}; zoom 1`);
    await measure('own-size', 'the size of this window', () => wait(12000 * pace), 1500, PROBES);
    host.size(FULL_HD);
    // Three times the speed brings the automatic saves on, one for each minute of the game
    await held(KEY.speed3, 50);
    await measure('fast', 'three times the speed, with automatic saves', () => wait(25000 * pace));
    return loadMs;
  };

  try {
    await wait(300);
    if (options.has('sound')) {
      await soundTest({ ...host.sound, options, scene, key: held, say, progress });
      document.body.append(box);
      return;
    }
    const own = host.size();
    const loadMs = await (tries ? triesRun(tries) : fullRun());
    if (loadMs === undefined) return; // hold

    report.extra = { bench: { options: [...options], loadMs, own, fullHD: FULL_HD, hidden, results } };
    await report.send();
    const named: Record<string, string> = {
      start: 'The first seconds', town: 'A town, close up', scrolling: 'Moving over the map', 'whole-map': 'As much of the map as fits',
      'own-size': `The size of this window (${own.width} x ${own.height})`, fast: 'Three times the speed',
      ...Object.fromEntries((tries ?? []).map((t) => [t.name, t.text])),
    };
    document.body.append(box);
    const list = document.createElement('ul');
    for (const r of results) {
      const li = document.createElement('li');
      li.textContent = `${named[r.name]}: ${tries === POINTS ? `longest stop ${Math.round(Math.max(...r.longest.map((l) => l.intervalMs)))} ms` : `${Math.round(r.fps)} frames a second`}`;
      list.append(li);
    }
    body.append(list);
    if (hidden) say('The page was not in front all the time. Please run the test again.');
    else say(report.kept ? 'Done, and sent.' : 'The result could not be sent. Please take a picture of it.');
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
