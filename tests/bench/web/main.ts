// Page side of the T3 speed test: one button per scenario. Each run happens in a worker; while it
// runs, the page shows the game's minimap, the game clock and a chart of tick times against the
// PC's, and when it ends the result goes back to the server.

interface Scenario {
  name: string;
  title: string;
  module?: string;
  args: string[];
  packs: string[];
  ticks: number;
  reference?: { label: string; points: [number, number][] };
}

interface View {
  tick: number;
  width: number;
  height: number;
  ticks: number;
  meanUs: number;
  maxUs: number;
  rgba: Uint8ClampedArray;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const list = $('scenarios');
const status = $('status');
const log = $('log');
const results = $('results');
const live = $('live');
const minimap = $('minimap') as HTMLCanvasElement;
const chart = $('chart') as HTMLCanvasElement;
const TICKS_PER_SECOND = 10; // normal speed: one tick every 100 ms of game time
const BUCKET = 600; // the chart's resolution in ticks, as the PC's autosaves

let running = false;
let hiddenDuringRun = false;
let current: Scenario | null = null;
let buckets: { sum: number; n: number }[] = [];
let lastView: View | null = null;

document.addEventListener('visibilitychange', () => {
  if (running && document.visibilityState === 'hidden') hiddenDuringRun = true;
});

function addLog(line: string): void {
  log.textContent = `${line}\n${log.textContent ?? ''}`.slice(0, 20000);
}

const clock = (tick: number) => {
  const s = Math.floor(tick / TICKS_PER_SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function referenceAt(tick: number): number | null {
  const points = current?.reference?.points;
  if (!points) return null;
  for (const [t, ms] of points) if (t >= tick) return ms;
  return null;
}

function css(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawMinimap(view: View): void {
  if (minimap.width !== view.width || minimap.height !== view.height) {
    minimap.width = view.width;
    minimap.height = view.height;
  }
  minimap.getContext('2d')!.putImageData(new ImageData(view.rgba, view.width, view.height), 0, 0);
}

function drawChart(): void {
  const dpr = window.devicePixelRatio || 1;
  const w = chart.clientWidth;
  const h = chart.clientHeight;
  if (chart.width !== Math.round(w * dpr) || chart.height !== Math.round(h * dpr)) {
    chart.width = Math.round(w * dpr);
    chart.height = Math.round(h * dpr);
  }
  const g = chart.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!current) return;

  const mine = buckets.map((b, i) => (b && b.n ? [(i + 1) * BUCKET, b.sum / b.n] : null)).filter(Boolean) as [number, number][];
  const ref = current.reference?.points ?? [];
  const maxMs = Math.max(5, ...mine.map((p) => p[1]), ...ref.map((p) => p[1]));
  const yMax = Math.ceil(maxMs / 5) * 5;
  const left = 34, right = 22, top = 8, bottom = 22;
  const x = (tick: number) => left + (tick / current!.ticks) * (w - left - right);
  const y = (ms: number) => top + (1 - ms / yMax) * (h - top - bottom);

  g.font = '11px system-ui, sans-serif';
  g.lineWidth = 1;
  g.strokeStyle = css('--grid');
  g.fillStyle = css('--muted');
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let ms = 0; ms <= yMax; ms += 5) {
    g.beginPath();
    g.moveTo(left, y(ms));
    g.lineTo(w - right, y(ms));
    g.stroke();
    g.fillText(`${ms}`, left - 6, y(ms));
  }
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const minutes = current.ticks / TICKS_PER_SECOND / 60;
  const step = minutes > 30 ? 10 : minutes > 10 ? 5 : 1;
  for (let m = 0; m <= minutes; m += step) g.fillText(`${m} min`, x(m * 60 * TICKS_PER_SECOND), h - bottom + 6);

  const line = (points: [number, number][], color: string, width: number) => {
    if (points.length === 0) return;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineJoin = 'round';
    g.beginPath();
    points.forEach(([t, ms], i) => (i ? g.lineTo(x(t), y(ms)) : g.moveTo(x(t), y(ms))));
    g.stroke();
  };
  line(ref, css('--reference'), 2);
  line(mine, css('--accent'), 2.5);
}

function showView(view: View): void {
  lastView = view;
  drawMinimap(view);
  if (view.ticks > 0) {
    const i = Math.floor((view.tick - 1) / BUCKET);
    buckets[i] ??= { sum: 0, n: 0 };
    buckets[i].sum += (view.meanUs / 1000) * view.ticks;
    buckets[i].n += view.ticks;
  }
  const total = current!.ticks;
  const recent = buckets[Math.floor((view.tick - 1) / BUCKET)];
  const ms = recent && recent.n ? recent.sum / recent.n : view.meanUs / 1000;
  const ref = referenceAt(view.tick);
  $('clock').textContent = clock(view.tick);
  $('ticks').textContent = `tick ${view.tick.toLocaleString('en')} of ${total.toLocaleString('en')}`;
  ($('progress') as HTMLProgressElement).value = view.tick / total;
  $('mine').textContent = `${ms.toFixed(1)} ms`;
  $('pc').textContent = ref === null ? '–' : `${ref.toFixed(1)} ms`;
  $('speed').textContent = ms > 0 ? `×${Math.round(100 / ms)}` : '–';
  drawChart();
}

function run(scenario: Scenario): Promise<void> {
  return new Promise((resolve) => {
    running = true;
    current = scenario;
    buckets = [];
    lastView = null;
    hiddenDuringRun = document.visibilityState === 'hidden';
    live.hidden = false;
    $('live-title').textContent = scenario.title;
    $('pc-label').hidden = !scenario.reference;
    $('pc-legend').hidden = !scenario.reference;
    ($('progress') as HTMLProgressElement).value = 0;
    $('clock').textContent = '0:00';
    $('ticks').textContent = 'loading…';
    $('mine').textContent = '–';
    $('pc').textContent = '–';
    $('speed').textContent = '–';
    drawChart();
    status.textContent = 'Running. Keep this tab in front and the screen on.';
    live.scrollIntoView({ behavior: 'smooth', block: 'start' });
    let wakeLock: any = null;
    (navigator as any).wakeLock?.request('screen').then((l: any) => (wakeLock = l)).catch(() => {});

    const started = new Date().toISOString();
    const worker = new Worker('worker.js', { type: 'module' });
    const finish = async (result: any, error?: string) => {
      worker.terminate();
      running = false;
      if (result && !error && result.exitCode === 0) {
        $('clock').textContent = clock(scenario.ticks);
        $('ticks').textContent = `all ${scenario.ticks.toLocaleString('en')} ticks played`;
        ($('progress') as HTMLProgressElement).value = 1;
      }
      wakeLock?.release?.().catch?.(() => {});
      const report = {
        scenario: scenario.name,
        started,
        userAgent: navigator.userAgent,
        cores: navigator.hardwareConcurrency,
        deviceMemoryGB: (navigator as any).deviceMemory ?? null,
        screen: `${screen.width}x${screen.height} @${devicePixelRatio}`,
        hiddenDuringRun,
        error: error ?? null,
        result,
      };
      const summary = result?.stderr?.find((l: string) => l.includes('timing:')) ?? error ?? 'no timing line';
      const item = document.createElement('li');
      item.textContent = `${scenario.title}: ${summary.replace(/^HeadlessSim: timing: /, '')}${hiddenDuringRun ? ' (the page was hidden during the run, so the times may be off)' : ''}`;
      results.prepend(item);
      status.textContent = 'Sending the result…';
      try {
        const response = await fetch('report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) });
        status.textContent = response.ok ? 'Done. The result has been sent; thank you.' : `Done, but sending the result failed (HTTP ${response.status}).`;
      } catch (e) {
        status.textContent = `Done, but sending the result failed: ${e}`;
      }
      resolve();
    };
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.type === 'view') showView(msg.view);
      else if (msg.type === 'line') addLog(msg.line);
      else if (msg.type === 'done') finish(msg.result);
      else finish(null, msg.message);
    };
    worker.onerror = (ev) => finish(null, `worker failed: ${ev.message}`);
    worker.postMessage({ scenario });
  });
}

async function main(): Promise<void> {
  const scenarios: Scenario[] = await (await fetch('scenarios.json')).json();
  for (const scenario of scenarios) {
    const button = document.createElement('button');
    button.textContent = scenario.title;
    button.onclick = async () => {
      if (running) return;
      for (const b of list.querySelectorAll('button')) (b as HTMLButtonElement).disabled = true;
      await run(scenario);
      for (const b of list.querySelectorAll('button')) (b as HTMLButtonElement).disabled = false;
    };
    const item = document.createElement('li');
    item.appendChild(button);
    list.appendChild(item);
  }
  status.textContent = 'Pick a test.';
  window.addEventListener('resize', () => drawChart());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { drawChart(); if (lastView) drawMinimap(lastView); });
}

main().catch((e) => { status.textContent = `Failed to start: ${e}`; });
