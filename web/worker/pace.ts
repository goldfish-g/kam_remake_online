// How the game gets on, for the counters of the sound (web/shell/soundlog.ts): asked for only while they run.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

export interface Pace {
  frames: number; // drawn or not
  wait: number; // the longest time from one to the next, in ms, as all times here
  step: number; // the longest step of the game
  still: number; // the longest time without one: it waits for others, or is paused
  tick: number; // steps since this counts
}

const EVERY = 5000;

export class PaceWatch {
  private readonly tell: (pace: Pace) => void;
  private now: Pace = { frames: 0, wait: 0, step: 0, still: 0, tick: 0 };
  private told: number;
  private frameAt: number;
  private stepAt: number;

  constructor(tell: (pace: Pace) => void, now: number) {
    this.tell = tell;
    this.told = this.frameAt = this.stepAt = now;
  }

  frame(now: number): void {
    const p = this.now;
    p.frames++;
    p.wait = Math.max(p.wait, now - this.frameAt);
    p.still = Math.max(p.still, now - this.stepAt);
    this.frameAt = now;
    if (now - this.told < EVERY) return;
    this.told = now;
    this.tell({ ...p });
    p.frames = p.wait = p.step = p.still = 0;
  }

  step(from: number, to: number): void {
    const p = this.now;
    p.tick++;
    p.step = Math.max(p.step, to - from);
    p.still = Math.max(p.still, from - this.stepAt);
    this.stepAt = to;
  }
}
