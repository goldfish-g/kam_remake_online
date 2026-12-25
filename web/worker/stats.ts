// Counters of the running game (Docs/WebPort/DESIGN.md 11; trial T7): how often and how evenly
// frames are drawn, how long the game works on one, and what happens while the page is hidden. Off
// unless the page asks (?stats, ?bench in the address); web/shell/stats.ts shows and sends them.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/** Times in half-millisecond steps up to two seconds, so a long session costs no memory. */
export class Histogram {
  private bins = new Uint32Array(4001);
  count = 0;
  total = 0;
  max = 0;
  add(ms: number): void {
    this.bins[Math.min(Math.max(Math.round(ms * 2), 0), 4000)]++;
    this.count++;
    this.total += ms;
    this.max = Math.max(this.max, ms);
  }
  /** The time that `share` of all entries do not exceed. */
  at(share: number): number {
    let left = Math.ceil(share * this.count);
    for (let i = 0; i < this.bins.length; i++) {
      left -= this.bins[i];
      if (left <= 0) return Math.min(i / 2, this.max);
    }
    return this.max;
  }
  above(ms: number): number {
    let n = 0;
    for (let i = Math.floor(ms * 2) + 1; i < this.bins.length; i++) n += this.bins[i];
    return n;
  }
  summary(): { avg: number; p50: number; p95: number; p99: number; max: number } {
    const r = (v: number) => +v.toFixed(2);
    return { avg: r(this.count ? this.total / this.count : 0), p50: r(this.at(0.5)), p95: r(this.at(0.95)), p99: r(this.at(0.99)), max: r(this.max) };
  }
}

export interface FrameEntry {
  start: number; // when the game's frame began, in ms
  end: number; // when it was done
  drawn: boolean; // the game drew
  calls: number; // draw calls it made
  saved: boolean; // it wrote a saved game
  step?: { ms: number; ticks: number }; // the game's step in it, if one was due
  ahead?: boolean; // drawn before its time: `shown` counts it, when it is
}

/** One stretch of visible play. */
export class Segment {
  name: string;
  from: number;
  visibleMs = 0;
  frames = 0;
  undrawn = 0; // times the browser asked for a frame and the game drew none (its frame rate limit)
  calls = 0;
  interval = new Histogram(); // from one drawn frame to the next, as the player sees it
  work = new Histogram(); // the game's own time in a drawn frame
  step = new Histogram(); // of that, the game's step (its ticks), in the frames that have one
  rest = new Histogram(); // and what is left, in every drawn frame: drawing and the interface
  ticks = 0;
  workedMs = 0; // in all frames
  aheadShown = 0; // pictures drawn before their time, of `frames`
  spunMs = 0; // kept busy without work, to keep the processor from slowing down
  saves: { at: number; workMs: number; intervalMs: number }[] = [];
  /** The longest frames, for tracing: when, how long the game worked, and how long until the next one.
   *  Of those drawn before their time also the longest wait of the page for a frame of its own. */
  longest: { at: number; workMs: number; intervalMs: number; saved: boolean; pageMs?: number }[] = [];
  /** Second by second: pictures shown, the longest wait for one, and how many were drawn before their time. */
  course: [number, number, number][] = [];
  constructor(name: string, from: number) {
    this.name = name;
    this.from = from;
  }
  summary() {
    return {
      name: this.name,
      seconds: +(this.visibleMs / 1000).toFixed(2),
      frames: this.frames,
      undrawn: this.undrawn,
      fps: +(this.visibleMs > 0 ? (this.frames * 1000) / this.visibleMs : 0).toFixed(2),
      interval: this.interval.summary(),
      over50ms: this.interval.above(50),
      work: this.work.summary(),
      step: { ...this.step.summary(), frames: this.step.count, ticks: this.ticks },
      rest: this.rest.summary(),
      // The share of the time this thread kept the processor busy, and what of it was no work
      busy: +(this.visibleMs > 0 ? (this.workedMs + this.spunMs) / this.visibleMs : 0).toFixed(3),
      ahead: +(this.frames > 0 ? this.aheadShown / this.frames : 0).toFixed(3),
      spun: +(this.visibleMs > 0 ? this.spunMs / this.visibleMs : 0).toFixed(3),
      drawCalls: this.work.count ? Math.round(this.calls / this.work.count) : 0,
      saves: this.saves,
      longest: this.longest,
      course: this.course,
    };
  }
}

/** A stretch of time the page was hidden (trial T7 item a). */
export interface HiddenStretch {
  from: number;
  ms: number;
  calls: number; // game frames run
  longestGapMs: number;
  /** For each started minute: frames a second, and the longest gap between two. */
  minutes: { perSecond: number; longestGapMs: number }[];
}

export type SegmentSummary = ReturnType<Segment['summary']>;

const LONGEST = 12;

export class FrameStats {
  segment: Segment;
  done: SegmentSummary[] = [];
  hidden: HiddenStretch[] = [];
  private visible = true;
  private lastDrawn: { start: number; workMs: number; saved: boolean; pageMs?: number } | undefined;
  private lastSeen: number; // the time up to which visible time is counted
  private second = { from: 0, frames: 0, worst: 0 };
  private minute = { from: 0, calls: 0, gap: 0 };
  private lastHidden = 0;
  private early = { workMs: 0, saved: false }; // the longest frame drawn ahead since the last one shown

  constructor(now: number, name = 'play') {
    this.segment = new Segment(name, now);
    this.lastSeen = now;
    this.second.from = now;
  }

  /** Ends the current stretch and starts one named `name`; the time between is in neither. */
  begin(name: string, now: number): SegmentSummary {
    this.count(now);
    const ended = this.segment.summary();
    if (this.segment.frames > 0) this.done.push(ended);
    this.segment = new Segment(name, now);
    this.lastDrawn = undefined;
    this.second = { from: now, frames: 0, worst: 0 };
    return ended;
  }

  private count(now: number): void {
    if (this.visible) this.segment.visibleMs += now - this.lastSeen;
    this.lastSeen = now;
  }

  setVisible(visible: boolean, now: number): void {
    if (visible === this.visible) return;
    this.count(now);
    this.visible = visible;
    this.lastDrawn = undefined;
    this.second = { from: now, frames: 0, worst: 0 };
    if (!visible) {
      this.hidden.push({ from: now, ms: 0, calls: 0, longestGapMs: 0, minutes: [] });
      this.minute = { from: now, calls: 0, gap: 0 };
      this.lastHidden = now;
    } else this.endMinute(now);
  }

  private endMinute(now: number): void {
    const h = this.hidden[this.hidden.length - 1];
    const ms = now - this.minute.from;
    if (h && ms >= 1000) h.minutes.push({ perSecond: +((this.minute.calls * 1000) / ms).toFixed(1), longestGapMs: +this.minute.gap.toFixed(1) });
    this.minute = { from: now, calls: 0, gap: 0 };
  }

  frame(e: FrameEntry): void {
    if (!this.visible) {
      const h = this.hidden[this.hidden.length - 1];
      const gap = e.start - this.lastHidden;
      this.lastHidden = e.start;
      h.calls++;
      h.ms = e.start - h.from;
      h.longestGapMs = Math.max(h.longestGapMs, +gap.toFixed(1));
      this.minute.calls++;
      this.minute.gap = Math.max(this.minute.gap, gap);
      if (e.start - this.minute.from >= 60000) this.endMinute(e.start);
      return;
    }
    this.count(e.end);
    const workMs = e.end - e.start;
    this.segment.workedMs += workMs;
    if (e.step) {
      this.segment.step.add(e.step.ms);
      this.segment.ticks += e.step.ticks;
    }
    if (!e.drawn) {
      this.segment.undrawn++;
      // A tick played between two drawn frames holds up the later one all the same
      if (this.lastDrawn) {
        this.lastDrawn.saved ||= e.saved;
        this.lastDrawn.workMs = Math.max(this.lastDrawn.workMs, workMs);
      }
      return;
    }
    const s = this.segment;
    s.calls += e.calls;
    s.work.add(workMs);
    s.rest.add(workMs - (e.step?.ms ?? 0));
    if (!e.ahead) this.shown(e.start, false, workMs, e.saved);
    else this.early = { workMs: Math.max(this.early.workMs, workMs), saved: this.early.saved || e.saved };
  }

  /** The display shows a picture drawn before its time; the page waited `pageMs` for a frame of its own. */
  shownAhead(at: number, pageMs = 0): void {
    // What held it up is what the game has done since the last one, not what it did for this one
    if (this.lastDrawn) this.lastDrawn = { ...this.lastDrawn, ...this.early, pageMs };
    this.early = { workMs: 0, saved: false };
    this.shown(at, true);
  }

  spun(ms: number): void {
    if (this.visible) this.segment.spunMs += ms;
  }

  /** The player sees a new picture. */
  shown(start: number, ahead = false, workMs = 0, saved = false): void {
    const s = this.segment;
    if (!this.visible || start < s.from) return;
    s.frames++;
    if (ahead) s.aheadShown++;
    const second = s.course[Math.min(299, Math.floor((start - s.from) / 1000))] ??= [0, 0, 0];
    second[0]++;
    if (ahead) second[2]++;
    // An interval belongs to the frame that made the next one late
    const last = this.lastDrawn;
    if (last) {
      const intervalMs = start - last.start;
      s.interval.add(intervalMs);
      second[1] = Math.max(second[1], Math.round(intervalMs));
      this.second.worst = Math.max(this.second.worst, intervalMs);
      const r = {
        at: +(last.start - s.from).toFixed(0), workMs: +last.workMs.toFixed(1), intervalMs: +intervalMs.toFixed(1),
        ...last.pageMs !== undefined && { pageMs: +last.pageMs.toFixed(1) },
      };
      if (last.saved) s.saves.push(r);
      const shortest = s.longest[s.longest.length - 1];
      if (s.longest.length < LONGEST || intervalMs > shortest.intervalMs) {
        s.longest.push({ ...r, saved: last.saved });
        s.longest.sort((a, b) => b.intervalMs - a.intervalMs);
        s.longest.length = Math.min(s.longest.length, LONGEST);
      }
    }
    this.lastDrawn = { start, workMs, saved };
    this.second.frames++;
  }

  /** The last second's frame rate and longest interval, once a second has passed; else undefined. */
  takeSecond(now: number): { fps: number; worst: number } | undefined {
    const ms = now - this.second.from;
    if (ms < 1000) return undefined;
    const r = { fps: +((this.second.frames * 1000) / ms).toFixed(1), worst: +this.second.worst.toFixed(1) };
    this.second = { from: now, frames: 0, worst: 0 };
    return r;
  }

  summary() {
    return { current: this.segment.summary(), done: this.done, hidden: this.hidden };
  }
}

/** One message a second to a server that sends it back: does the connection live on while hidden? */
export class EchoCheck {
  sent = 0;
  answered = 0;
  longestAnswerMs = 0;
  longestSilenceMs = 0;
  state = 'connecting';
  closed: { at: number; code: number } | undefined;
  private lastAnswer = 0;
  private socket: WebSocket;
  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.onopen = () => {
      this.state = 'open';
      this.lastAnswer = performance.now();
      const timer = setInterval(() => {
        if (this.socket.readyState !== WebSocket.OPEN) return clearInterval(timer);
        this.sent++;
        this.socket.send(String(performance.now()));
      }, 1000);
    };
    this.socket.onmessage = (e) => {
      const now = performance.now();
      this.answered++;
      this.longestAnswerMs = Math.max(this.longestAnswerMs, Math.round(now - Number(e.data)));
      this.longestSilenceMs = Math.max(this.longestSilenceMs, Math.round(now - this.lastAnswer));
      this.lastAnswer = now;
    };
    this.socket.onclose = (e) => {
      this.state = 'closed';
      this.closed = { at: Math.round(performance.now()), code: e.code };
    };
  }
  summary() {
    const { state, sent, answered, longestAnswerMs, longestSilenceMs, closed } = this;
    return { state, sent, answered, longestAnswerMs, longestSilenceMs, closed };
  }
}
