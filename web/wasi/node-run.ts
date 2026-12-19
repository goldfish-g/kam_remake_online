// Runs a WASI program (a module with _start) in Node over the project's WASI layer
// (Docs/WebPort/DESIGN.md 6, work package P2.3). The headless simulation runs this way.
//
//   node web/wasi/node-run.ts [options] <module.wasm> [-- program arguments]
//
//   --mount <host dir>=<vfs dir>   copies a host directory into the virtual file system
//   --save <vfs path>=<host path>  after the run, copies a file or directory back to the host
//   --env NAME=VALUE               sets an environment variable
//   --trace                        prints every WASI call on standard error
//   --time                         prints instantiation and run times on standard error
//   --opened                       prints every file the program opened on standard error
// Options except --trace, --time and --opened may be repeated.
//
// The exit status is the program's own. A trap (a WebAssembly runtime error) exits with 134
// after printing the engine's message and stack.
//
// Only erasable TypeScript syntax is used, so Node can run this file directly.

import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { MemFS, Wasi, WasiExit } from './wasi.ts';
import type { VNode } from './vfs.ts';

function usage(message: string): never {
  process.stderr.write(`${message}\nusage: node web/wasi/node-run.ts [--mount host=vfs] [--save vfs=host] [--env N=V] [--trace] [--time] [--opened] module.wasm [-- args]\n`);
  process.exit(2);
}

function pair(value: string | undefined, option: string): [string, string] {
  const at = value?.indexOf('=') ?? -1;
  if (value === undefined || at <= 0) usage(`${option} needs <a>=<b>`);
  return [value.slice(0, at), value.slice(at + 1)];
}

const mounts: [string, string][] = [];
const saves: [string, string][] = [];
const env: Record<string, string> = {};
let trace = false;
let time = false;
let opened = false;
let modulePath: string | undefined;
let programArgs: string[] = [];

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--') {
    programArgs = argv.slice(i + 1);
    break;
  } else if (a === '--mount') mounts.push(pair(argv[++i], a));
  else if (a === '--save') saves.push(pair(argv[++i], a));
  else if (a === '--env') {
    const [k, v] = pair(argv[++i], a);
    env[k] = v;
  } else if (a === '--trace') trace = true;
  else if (a === '--time') time = true;
  else if (a === '--opened') opened = true;
  else if (a.startsWith('--')) usage(`unknown option ${a}`);
  else if (modulePath === undefined) modulePath = a;
  else usage(`unexpected argument ${a}`);
}
if (modulePath === undefined) usage('no module given');

// Host directory -> virtual file system, recursively
const fs = new MemFS();
function load(hostDir: string, vfsDir: string): number {
  let count = 0;
  fs.mkdirp(vfsDir);
  for (const entry of readdirSync(hostDir, { withFileTypes: true })) {
    const host = join(hostDir, entry.name);
    const vfs = `${vfsDir}/${entry.name}`;
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(host).isDirectory());
    if (isDir) count += load(host, vfs);
    else {
      fs.writeFile(vfs, new Uint8Array(readFileSync(host)));
      count++;
    }
  }
  return count;
}

// Virtual file system -> host, a file or a whole directory
function save(node: VNode, hostPath: string): void {
  if (node.kind === 'file') {
    mkdirSync(dirname(hostPath), { recursive: true });
    writeFileSync(hostPath, node.data.subarray(0, node.size));
  } else {
    mkdirSync(hostPath, { recursive: true });
    for (const child of node.children.values()) save(child, join(hostPath, child.name));
  }
}

const t0 = performance.now();
for (const [host, vfs] of mounts) {
  const n = load(host, vfs);
  if (time) process.stderr.write(`node-run: mounted ${host} at ${vfs} (${n} files)\n`);
}

// For --trace: the path a path_* call names, decoded from the module's memory (pointer and length
// are arguments 2 and 3, or 1 and 2 for the calls without lookup flags)
function tracePath(name: string, args: unknown[]): string {
  if (!name.startsWith('path_') || !wasi?.memory) return '';
  const at = ['path_open', 'path_filestat_get', 'path_filestat_set_times', 'path_link'].includes(name) ? 2 : 1;
  const bytes = new Uint8Array(wasi.memory.buffer, Number(args[at]), Number(args[at + 1]));
  return ` [${new TextDecoder().decode(bytes)}]`;
}

const wasi = new Wasi({
  fs,
  args: [modulePath.replace(/^.*\//, ''), ...programArgs],
  env,
  stdout: (line) => process.stdout.write(line + '\n'),
  stderr: (line) => process.stderr.write(line + '\n'),
  trace: trace ? (name, args, result) => process.stderr.write(`wasi ${name}(${args.join(', ')}) = ${result}${tracePath(name, args)}\n`) : undefined,
});

const module = await WebAssembly.compile(readFileSync(modulePath));
const imports: Record<string, Record<string, unknown>> = { wasi_snapshot_preview1: wasi.importsFor(module) };
const missing = WebAssembly.Module.imports(module).filter((imp) => imp.module !== 'wasi_snapshot_preview1');
if (missing.length > 0) {
  process.stderr.write(`node-run: the module imports what this runner does not provide: ${missing.map((m) => `${m.module}.${m.name}`).join(', ')}\n`);
  process.exit(2);
}
const instance = await WebAssembly.instantiate(module, imports as WebAssembly.Imports);
const exports = instance.exports as Record<string, any>;
wasi.bind(exports.memory);
const t1 = performance.now();

let code = 0;
try {
  exports._start();
} catch (e) {
  if (e instanceof WasiExit) code = e.code;
  else {
    wasi.flush();
    process.stderr.write(`node-run: trap: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    code = 134;
  }
}
wasi.flush();
const t2 = performance.now();

for (const [vfs, host] of saves) {
  const node = fs.resolve(fs.root, vfs);
  if (node) save(node, host);
  else process.stderr.write(`node-run: nothing at ${vfs} to save\n`);
}
if (wasi.unimplemented.size > 0) {
  process.stderr.write(`node-run: WASI calls answered with NOSYS: ${[...wasi.unimplemented].join(', ')}\n`);
}
if (opened) for (const p of [...wasi.opened].sort()) process.stderr.write(`node-run: opened ${p}\n`);
if (time) {
  const peak = (exports.memory as WebAssembly.Memory).buffer.byteLength / 1048576;
  process.stderr.write(`node-run: load and instantiate ${(t1 - t0).toFixed(0)} ms, run ${(t2 - t1).toFixed(0)} ms, memory ${peak.toFixed(0)} MiB\n`);
}
process.exit(code);
