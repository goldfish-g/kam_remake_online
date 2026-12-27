// The sound test: ?bench=sound in the address. For a player whose sound is bad in a way that nobody can
// make happen here: the heavy saved game with its battle and music, a view that moves, and stops like those
// for another player; and the ways to play the sound one after the other. The player listens, and presses a
// button whenever it is bad. That, what the page counts of the sound (soundlog.ts), and the last seconds
// of what the page gave to the browser at each press go to the test server: if those are clean, the
// fault lies behind the page.
//
// The short one, three minutes, plays each way twice, in an order that is another each time. The long one
// plays for ten minutes as it was until 2026-12-27, and for ten as it is. Which way is heard is not said before
// the end. What neither has is a real connection and another player. ?bench=sound,auto starts the short one by
// itself, with long the other, and quick makes them shorter.
import type { AudioEngine } from './audio.ts';
import type { MusicPlayer } from './music.ts';
import type { SoundLog } from './soundlog.ts';

export interface SoundTestHost {
  audio: AudioEngine;
  music: MusicPlayer;
  log: SoundLog;
  options: Set<string>;
  scene(steps: string): Promise<number>;
  key(code: number, ms: number): Promise<void>;
  say(text: string): HTMLElement;
  progress: HTMLElement;
}

interface Way { name: string; text: string; lead: number; steady: boolean; stale: number; ready: number }
// As it was; as it is; and with a tenth of a second for the device instead of a third of that
export const WAYS: Way[] = [
  { name: 'before', text: 'Before', lead: 2, steady: false, stale: Infinity, ready: 0.03 },
  { name: 'now', text: 'Now', lead: 20, steady: true, stale: 500, ready: 0.03 },
  { name: 'wide', text: 'Now, large buffer', lead: 20, steady: true, stale: 500, ready: 0.1 },
];
const KEY = { left: 37, up: 38, right: 39, down: 40, pause: 80 };
const PART = 24, LONG = 600, WAIT = 3; // seconds
const FRESH = 240; // the battle begins anew: soldiers do not last
const CLIPS = 12;

/** Each way twice, so that one bad moment of the computer does not count against one of them alone. */
export function order(chance: () => number = Math.random): Way[] {
  const first = [...WAYS];
  for (let i = first.length - 1; i > 0; i--) {
    const j = Math.floor(chance() * (i + 1));
    [first[i], first[j]] = [first[j], first[i]];
  }
  return [...first, ...first.toReversed()];
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Where in `fresh` that begins which comes after `known`, the last samples before it: about there, or, as the
 * clock moves in steps, nearby. -1 if they are not in there.
 */
export function follows(known: Float32Array, fresh: Float32Array, about: number): number {
  const n = known.length;
  search: for (let k = 0; k < 2 * fresh.length; k++) {
    const end = about + (k % 2 ? 1 : -1) * ((k + 1) >> 1);
    if (end < n || end > fresh.length) continue;
    for (let i = 1; i <= n; i++) if (fresh[end - i] !== known[n - i]) continue search;
    return end;
  }
  return -1;
}

/** The last seconds of what leaves the page's mix, both sides as one. */
class Mix {
  private samples = new Float32Array(32768);
  private kept: Float32Array[] = [];
  private last = new Float32Array(64);
  private at = 0;
  private node: AnalyserNode | undefined;
  private engine: AudioEngine;
  private timer: ReturnType<typeof setInterval>;
  missed = 0; // times the page's thread came too late to have all of it
  constructor(engine: AudioEngine) {
    this.engine = engine;
    this.timer = setInterval(() => this.look(), 250);
  }
  private look(): void {
    const { ctx, output } = this.engine;
    if (!ctx || !output) return;
    if (this.node?.context !== ctx) {
      this.node = ctx.createAnalyser();
      this.node.fftSize = this.samples.length;
      output.connect(this.node);
      this.kept = [];
    }
    this.node!.getFloatTimeDomainData(this.samples);
    const passed = Math.round((ctx.currentTime - this.at) * ctx.sampleRate);
    this.at = ctx.currentTime;
    const from = follows(this.last, this.samples, this.samples.length - passed);
    if (from < 0 && this.kept.length > 0) this.missed++;
    this.kept.push(this.samples.slice(from < 0 ? this.samples.length - 11025 : from));
    this.last = this.samples.slice(-this.last.length);
    if (this.kept.length > 22) this.kept.shift(); // five seconds
  }
  /** 16 bits a sample, in base 64. */
  told(): string {
    const all = new Int16Array(this.kept.reduce((n, k) => n + k.length, 0));
    let at = 0;
    for (const k of this.kept) for (const v of k) all[at++] = Math.max(-1, Math.min(1, v)) * 32767;
    const bytes = new Uint8Array(all.buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 8190) text += btoa(String.fromCharCode(...bytes.subarray(i, i + 8190)));
    return text;
  }
  close(): void { clearInterval(this.timer); }
}

export async function soundTest(host: SoundTestHost): Promise<void> {
  const { audio, music, log, scene, progress } = host;
  const long = host.options.has('long'), pace = host.options.has('quick') ? (long ? 0.05 : 0.4) : 1;
  const parts = long ? [WAYS[0], WAYS[1]] : order(), seconds = (long ? LONG : PART) * pace;
  const presses = parts.map(() => 0);
  let at = -1, clips = 0;
  log.test = { long, order: parts.map((w) => w.name), presses };

  progress.textContent = 'Sound test: loading';
  const battle = async () => {
    await scene('load "Speed test"');
    await scene('reveal; view 125 91; zoom 1'); // what is not seen is not heard either
  };
  await battle();
  for (let i = 0; i < 30 && !log.counting; i++) await wait(100); // the server is asked first
  const mix = new Mix(audio);
  const bad = document.createElement('button');
  bad.textContent = 'Bad sound';
  bad.className = 'bad-sound';
  // Pressed down is soon enough, and the game does not hear of it
  bad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (at < 0) return;
    presses[at]++;
    log.note('bad', 0, parts[at].name);
    if (clips >= CLIPS) return;
    const session = `${log.id}-bad-${++clips}`, part = parts[at].name;
    // With a moment of what comes after
    setTimeout(() => {
      const body = JSON.stringify({ session, kind: 'mix', at: new Date().toISOString(), minutes: +(performance.now() / 60000).toFixed(1), part, rate: audio.ctx?.sampleRate, missed: mix.missed, samples: mix.told() });
      fetch('report', { method: 'POST', body, headers: { 'content-type': 'application/json' } }).catch(() => {});
    }, 700);
  });
  document.body.append(bad);

  // One phrase of this piece is played over and over for half a minute, which is not what is asked for
  const horn = setInterval(() => { if (music.stats().some((s) => s.path.includes('Middle Ages Horn'))) music.skip(); }, 300);
  const from = performance.now(), all = seconds * parts.length;
  const clock = setInterval(() => {
    const now = (performance.now() - from) / 1000;
    progress.textContent = `Sound test: ${Math.floor(now / 60)} of ${Math.ceil(all / 60)} minutes`;
  }, 1000);
  try {
    let fresh = performance.now();
    for (const [i, way] of parts.entries()) {
      music.skip(); // the next track begins, for the new stream
      Object.assign(music, { lead: way.lead });
      Object.assign(audio, { stale: way.stale, steady: way.steady });
      audio.again(way.ready);
      at = i;
      log.note('part', 0, way.name);
      const end = from + (i + 1) * seconds * 1000, left = () => end - performance.now();
      for (let turn = 0; left() > 500; turn++) {
        if (performance.now() - fresh > FRESH * 1000) {
          await battle();
          fresh = performance.now();
        }
        // The view moves and comes back
        for (const key of turn % 2 ? [KEY.down, KEY.up] : [KEY.right, KEY.left]) {
          await wait(Math.min(left(), 3500 * Math.max(pace, 0.4)));
          if (left() > 700) await host.key(key, 700);
        }
        if (turn % 3 !== 1 || left() < (WAIT + 1) * 1000) continue;
        // The game stands still and its picture does not, as while it waits for another player
        await host.key(KEY.pause, 50);
        await wait(WAIT * 1000 * pace);
        await host.key(KEY.pause, 50);
      }
    }
  } finally {
    at = -1;
    clearInterval(horn);
    clearInterval(clock);
    mix.close();
    bad.remove();
  }
  const kept = await log.finish();
  const list = document.createElement('ul');
  for (const w of WAYS.filter((w) => parts.includes(w))) {
    const n = presses.reduce((n, p, i) => n + (parts[i] === w ? p : 0), 0);
    const li = document.createElement('li');
    li.textContent = `${w.text}: ${n === 0 ? 'good' : n === 1 ? 'bad once' : `bad ${n} times`}`;
    list.append(li);
  }
  host.say(kept ? 'Done, and sent.' : 'The result could not be sent. Please take a picture of it.').before(list);
}
