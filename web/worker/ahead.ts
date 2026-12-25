// Pictures drawn before their time (Docs/WebPort/DESIGN.md 4). A game's step that takes longer than
// the display shows a picture holds up the next one, however little there is to do for the others. So
// the game draws a few pictures ahead, each as the world will be when it is shown, and the page shows
// them one by one (web/shell/pictures.ts) while the step runs. It costs their time in delay: what the
// player does is seen that much later. This says which picture is drawn next.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

export class Slots {
  /** Pictures that are ready besides the next one. */
  readonly spare: number;
  /** When the display showed its last picture, and how long it shows one, in ms on this thread's clock. */
  private shownAt: number | undefined;
  private period = 1000 / 60;
  /** The slot of the last picture drawn. */
  private last = -Infinity;
  /** How long a picture takes to draw, without a step. */
  private drawMs = 0;

  constructor(spare: number) {
    this.spare = spare;
  }

  shown(at: number, period: number): void {
    this.shownAt = at;
    this.period = period;
  }

  /** When the picture to draw now will be shown; undefined: enough are ready. */
  next(now: number): number | undefined {
    if (this.shownAt === undefined) return undefined;
    // Slots are counted from the display's last one. The page may be late with its messages, so the
    // clock says which one runs
    const running = Math.max(0, Math.floor((now - this.shownAt) / this.period));
    const soonest = Math.max(0, Math.floor((now + this.drawMs - this.shownAt) / this.period)) + 1;
    const slot = Math.max(Math.round((this.last - this.shownAt) / this.period) + 1, soonest);
    if (slot > running + 1 + this.spare) return undefined;
    return this.last = this.shownAt + slot * this.period;
  }

  drew(ms: number): void {
    this.drawMs += (Math.min(ms, this.period) - this.drawMs) / 8;
  }
}

/**
 * When the next step of the game is due, from those before: a processor that slows down while the
 * game waits is kept busy for a moment before it (`wake`, in worker.ts).
 */
export class NextStep {
  private begun: number | undefined;
  private every = 100;
  private ms = 0;

  begin(now: number): void {
    const since = this.begun === undefined ? 0 : now - this.begun;
    if (since > 20 && since < 400) this.every += (since - this.every) / 8;
    this.begun = now;
  }

  end(now: number): void {
    if (this.begun !== undefined) this.ms += (now - this.begun - this.ms) / 8;
  }

  /** Undefined while steps are short enough to need no help. */
  get due(): number | undefined {
    return this.begun === undefined || this.ms < 5 ? undefined : this.begun + this.every;
  }
}
