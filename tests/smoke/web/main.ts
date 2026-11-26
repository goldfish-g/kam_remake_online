// Page side of the browser run: starts one worker per build, shows the results and
// sends them back to the server so they can be read without copying from the screen.

interface Manifest {
  modes: Record<string, string[]>;
}

const summary = document.getElementById('summary') as HTMLElement;
const details = document.getElementById('details') as HTMLElement;
const status = document.getElementById('status') as HTMLElement;

function runMode(label: string, files: string[], maxHeapMB: number): Promise<any> {
  return new Promise((resolve) => {
    const lines: string[] = [];
    const worker = new Worker('worker.js', { type: 'module' });
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.type === 'line') {
        lines.push(msg.line);
        if (msg.line.startsWith('## ')) status.textContent = `${label}: ${msg.line.slice(3)}`;
      } else if (msg.type === 'done') {
        worker.terminate();
        resolve({ label, lines, output: msg.output });
      } else {
        worker.terminate();
        resolve({ label, lines, error: msg.message });
      }
    };
    worker.onerror = (ev) => {
      worker.terminate();
      resolve({ label, lines, error: `worker failed: ${ev.message}` });
    };
    worker.postMessage({ label, files, base: `wasm/${label}`, maxHeapMB });
  });
}

function show(run: any): void {
  const row = document.createElement('tr');
  const o = run.output;
  const cells = o
    ? [run.label, String(o.pass), String(o.fail), String(o.info)]
    : [run.label, '-', 'did not run', '-'];
  for (const [i, text] of cells.entries()) {
    const td = document.createElement('td');
    td.textContent = text;
    if (i === 2 && (!o || o.fail > 0)) td.className = 'bad';
    row.appendChild(td);
  }
  summary.appendChild(row);

  const block = document.createElement('details');
  const title = document.createElement('summary');
  title.textContent = `${run.label}: failures and recorded values`;
  block.appendChild(title);
  const pre = document.createElement('pre');
  const wanted = run.lines.filter((l: string) => /^(FAIL|INFO|ERR|SUMMARY)/.test(l));
  pre.textContent = (run.error ? `ERROR ${run.error}\n` : '') + wanted.join('\n');
  block.appendChild(pre);
  details.appendChild(block);
}

async function main(): Promise<void> {
  const manifest: Manifest = await (await fetch('manifest.json')).json();
  // ?heap=<MB> sets how far the heap-growth probe goes (the automated run uses it).
  // Otherwise phones get a small probe and a desktop a larger one. navigator.deviceMemory
  // exists only on secure pages (HTTPS or localhost), so over plain HTTP this is 384.
  const heapParam = Number(new URLSearchParams(location.search).get('heap'));
  const maxHeapMB = heapParam > 0 ? heapParam : (navigator as any).deviceMemory >= 8 ? 1024 : 384;
  const runs = [];
  for (const [label, files] of Object.entries(manifest.modes)) {
    status.textContent = `${label}: starting`;
    const run = await runMode(label, files, maxHeapMB);
    runs.push(run);
    show(run);
  }
  status.textContent = 'Finished. Sending the results to the server…';
  const report = {
    userAgent: navigator.userAgent,
    when: new Date().toISOString(),
    maxHeapMB,
    runs: runs.map((r) => ({ label: r.label, error: r.error, output: r.output })),
  };
  try {
    const response = await fetch('report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) });
    status.textContent = response.ok ? 'Finished. Results were sent to the server.' : `Finished. The server refused the results (HTTP ${response.status}).`;
  } catch (e) {
    status.textContent = `Finished. The results could not be sent: ${e}`;
  }
}

main().catch((e) => {
  status.textContent = `The page failed: ${e}`;
});
