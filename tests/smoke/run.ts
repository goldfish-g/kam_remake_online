// Runs the T1 smoke libraries of one build directory in Node.
// Usage: node run.ts <directory with .wasm files> <label>
// Set KMR_TRACE=1 to print every path call the runtime makes.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { runSuite } from './harness.ts';

const dir = process.argv[2];
const label = process.argv[3] ?? basename(dir);

const inputs = readdirSync(dir)
  .filter((f) => f.endsWith('.wasm'))
  .sort()
  .map((f) => ({ name: basename(f, '.wasm'), bytes: new Uint8Array(readFileSync(join(dir, f))) }));

const output = runSuite(label, inputs, (line) => console.log(line), { trace: !!process.env.KMR_TRACE });
writeFileSync(join(dir, 'results.json'), JSON.stringify(output, null, 1));
