// The counters on the page (Docs/WebPort/DESIGN.md 11; trial T7): with ?stats in the address a line
// in the corner shows the frame rate, and a report of the visit goes to the server that served
// the page, every fifteen seconds and when the page is hidden. The project's test server
// (tests/bench/web/server.ts) keeps it as reports/<report>.json; another server refuses it, and
// the page stops sending. Loaded only when asked for.
import type { SegmentSummary, HiddenStretch } from '../worker/stats.ts';

export interface StatsMessage {
  second?: { fps: number; worst: number };
  current: SegmentSummary;
  done: SegmentSummary[];
  hidden: HiddenStretch[];
  start: { step: string; ms: number }[];
  memoryMB: number;
  texturesMB: number;
  renderer: string;
  visible: boolean;
  socket?: unknown;
}

const EVERY = 15000;

/** What the browser says of itself and the device. */
async function describeDevice(): Promise<Record<string, unknown>> {
  const n = navigator as any;
  const estimate = await n.storage?.estimate?.().catch(() => undefined);
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return {
    userAgent: n.userAgent, cores: n.hardwareConcurrency, memoryGB: n.deviceMemory, secure: isSecureContext,
    screen: [screen.width, screen.height], window: [innerWidth, innerHeight], pixelRatio: devicePixelRatio,
    storageMB: estimate ? { used: Math.round(estimate.usage / 1048576), allowed: Math.round(estimate.quota / 1048576) } : undefined,
    navigation: nav?.type,
  };
}

export class StatsReport {
  /** Names the report on the server. */
  id: string;
  last: StatsMessage | undefined;
  /** True once the server has taken a report, false once it has refused one. */
  kept: boolean | undefined;
  extra: Record<string, unknown> = {};
  private kind: string;
  private more: () => Record<string, unknown>;
  private line: HTMLDivElement;
  private sent = performance.now() - EVERY + 3000; // the first one goes soon: a visit may be short
  private traceTimer: ReturnType<typeof setTimeout> | undefined;
  private device: Promise<Record<string, unknown>>;

  constructor(kind: string, more: () => Record<string, unknown>) {
    this.kind = kind;
    this.more = more;
    const now = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    this.id = `${kind}-${now}-${Math.random().toString(36).slice(2, 6)}`;
    this.device = describeDevice();
    this.line = document.createElement('div');
    this.line.id = 'stats';
    this.line.textContent = 'Counting frames';
    document.body.append(this.line);
    // The worker still answers for a moment after the page is hidden; this sends what is known now
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.send(true); });
  }

  update(m: StatsMessage): void {
    this.last = m;
    if (m.second) this.line.textContent = `${Math.round(m.second.fps)} frames a second, slowest ${Math.round(m.second.worst)} ms`;
    if (performance.now() - this.sent >= EVERY) void this.send();
  }

  /** With ?trace too: the input the page passes the game, in the report soon after (trial T7 item b). */
  trace(event: unknown): void {
    const input = ((this.extra.input ??= []) as unknown[]);
    input.push({ ...(event as object), fullscreen: !!document.fullscreenElement });
    if (input.length > 2000) input.shift();
    this.traceTimer ??= setTimeout(() => {
      this.traceTimer = undefined;
      void this.send();
    }, 100);
  }

  async send(leaving = false): Promise<void> {
    if (!this.last || this.kept === false) return;
    this.sent = performance.now();
    const m = this.last;
    const body = JSON.stringify({
      session: this.id, kind: this.kind, at: new Date().toISOString(), minutes: +(performance.now() / 60000).toFixed(1),
      device: await this.device, renderer: m.renderer, memoryMB: m.memoryMB, texturesMB: m.texturesMB, start: m.start,
      ...this.more(), segments: [...m.done, m.current], hidden: m.hidden, socket: m.socket, ...this.extra,
    });
    try {
      const r = await fetch('report', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: leaving && body.length < 60000 });
      this.kept = r.ok;
    } catch {
      // Offline, or the server is restarting: the next one may arrive
    }
  }
}
