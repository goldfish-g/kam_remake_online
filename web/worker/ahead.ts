// Pictures drawn before their time (Docs/WebPort/DESIGN.md 4). A game's step that takes longer than
// the display shows a picture holds up the next one, however little there is to do for the others. So
// the game draws a few pictures ahead, each as the world will be when it is shown, and the page shows
// them one by one (web/shell/pictures.ts) while the step runs. It costs their time in delay: what the
// player does is seen that much later. This says which picture is drawn next.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/**
 * For how many of the display's frames each picture is shown. The game draws every one up to 110 a
 * second, and beyond that every second or third, so that it never has to draw more than that. The
 * game goes by the same rule while it draws nothing ahead (TKMMain.Frame).
 */
export const framesEach = (displayMs: number): number => Math.max(1, Math.ceil(8.8 / displayMs));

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

  /** The slot after the last picture drawn: the first one without a picture. */
  get after(): number {
    return this.last + this.period;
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

/** What `Need` hears of one second. */
interface Second {
  from: number;
  steps: number[]; // how long each took
  draws: number[]; // what drawing took, without them
  between: number[]; // from a picture without a step to the next one
  shown: number; // pictures drawn ahead that the display has shown
  missed: number[]; // what the frames with a step took, drawing included, after which a picture was left out
}

const median = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;

/**
 * Whether pictures are to be drawn ahead: only where steps are so long that every one of them costs a
 * picture, and the processor and the graphics card have time to spare. It is measured while the game
 * runs, for each device and each moment of a game, so no map is named anywhere. Elsewhere the game
 * draws each picture as it is shown, and the player's input is seen at once.
 */
export class Need {
  on = false;
  private second: Second;
  private long = 0; // seconds in a row whose steps cost pictures
  private quick = 0; // and those whose steps did not
  private poor = 0; // those in which drawing ahead showed fewer pictures than not to, less the others
  private settling = false; // the first second of drawing ahead: the page gets its canvas ready
  private period = 1000 / 60;
  private limit = Infinity; // a frame that takes longer costs a picture, as far as it has been seen
  private last: number | undefined; // the last picture, if no step held up the next
  private held: { at: number; ms: number } | undefined; // and if one did: when, and what the frame took
  private notBefore = 0;
  private pause = 30000;

  constructor(now = 0) {
    this.second = Need.fresh(now);
  }

  private static fresh(from: number): Second {
    return { from, steps: [], draws: [], between: [], shown: 0, missed: [] };
  }

  /** A frame of the game: when it began, its time without the step, the step's, and whether it drew. */
  played(at: number, drawMs: number, stepMs: number | undefined, drew: boolean): void {
    const s = this.second;
    if (stepMs !== undefined) s.steps.push(stepMs);
    if (drew) s.draws.push(drawMs);
    if (drew && this.last !== undefined) s.between.push(at - this.last);
    if (drew && !this.on && this.held && at - this.held.at > 1.5 * this.period) s.missed.push(this.held.ms);
    if (drew) this.held = stepMs !== undefined ? { at, ms: stepMs + drawMs } : undefined;
    if (stepMs !== undefined) this.last = undefined;
    else if (drew) this.last = at;
  }

  shown(): void {
    this.second.shown++;
  }

  /** The page was hidden, or something else took the time: what was measured says nothing. */
  forget(now: number): void {
    this.second = Need.fresh(now);
    this.last = this.held = undefined;
  }

  /** Whether to draw ahead from now on. */
  judge(now: number): boolean {
    const s = this.second;
    const ms = now - s.from;
    if (ms < 1000) return this.on;
    this.forget(now);
    if (ms > 1500) return this.on; // it stood still: a game was loaded or saved
    const drawMs = median(s.draws);
    if (!this.on && s.between.length > 0) this.period = median(s.between);
    const period = Math.min(this.period, 1000 / 45);
    // Besides this thread's work there is the graphics card's and the browser's: what counts is what
    // was missed. A few pictures may be missing for other reasons
    if (!this.on) this.limit = s.missed.length >= 3 ? Math.max(period / 2, median(s.missed) - 2) : Infinity;
    const late = s.steps.filter((t) => t + drawMs > Math.min(period - 1, this.limit));
    this.long = late.length >= 3 ? this.long + 1 : 0;
    this.quick = late.length <= 1 ? this.quick + 1 : 0;

    if (!this.on) {
      // A display that shows fewer than 45 pictures when no step is in the way waits for the graphics
      // card, which would have to draw even more
      const work = s.steps.reduce((a, b) => a + b, 0) + drawMs * 1000 / period;
      this.on = this.settling = this.long >= 2 && this.period <= 1000 / 45 && work < 0.9 * ms && now >= this.notBefore;
      this.poor = 0;
      return this.on;
    }
    // What would be seen without: the pictures the steps leave out are missing. A bad second or two may
    // have other reasons: a sound being fetched, the first pictures of a new view
    const lost = late.reduce((n, t) => n + Math.max(1, Math.floor((t + drawMs) / period)), 0);
    if (!this.settling) this.poor = s.shown < ms / period - lost - 2 ? this.poor + 1 : Math.max(0, this.poor - 1);
    this.settling = false;
    if (this.poor >= 4) {
      // It does not help here. Again later: a town grows, a phone cools down
      this.notBefore = now + this.pause;
      this.pause = Math.min(this.pause * 2, 600000);
      this.on = false;
    } else if (this.quick >= 5) this.on = false;
    return this.on;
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
