// Runs one build of the smoke tests inside a Web Worker, as the game itself will run
// (Docs/WebPort/PLAN.md, decision D7). Compiling modules synchronously is only
// allowed off the main thread, and the page stays responsive during the long tests.
import { runSuite } from './harness.ts';

self.onmessage = async (ev: MessageEvent) => {
  const { label, files, base, maxHeapMB } = ev.data;
  try {
    const inputs = [];
    for (const name of files) {
      const response = await fetch(`${base}/${name}.wasm`);
      if (!response.ok) throw new Error(`${name}.wasm: HTTP ${response.status}`);
      inputs.push({ name, bytes: new Uint8Array(await response.arrayBuffer()) });
    }
    const output = runSuite(label, inputs, (line) => self.postMessage({ type: 'line', line }), { maxHeapMB });
    self.postMessage({ type: 'done', output });
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e as Error)?.stack ?? e) });
  }
};
