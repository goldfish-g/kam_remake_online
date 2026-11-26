// The T1 smoke-test harness, shared by the Node runner (run.ts) and the browser
// page (web/worker.ts). It instantiates each test library through the project's own
// WASI layer and reports one line per result:  STATUS <tab> name <tab> detail
//
// Each test runs in its own call; if a call traps, the module is instantiated again
// so the remaining tests still run.

import { MemFS } from '../../web/wasi/vfs.ts';
import { Wasi, WasiExit } from '../../web/wasi/wasi.ts';

export interface Result {
  module: string;
  status: 'PASS' | 'FAIL' | 'INFO';
  name: string;
  detail: string;
}

export interface SuiteInput {
  name: string; // file name without extension
  bytes: Uint8Array;
}

export interface SuiteOptions {
  /** Print every path call with its decoded path and result code. */
  trace?: boolean;
  /** Upper bound for the heap-growth probe, in megabytes. Keep it small on phones. */
  maxHeapMB?: number;
}

export interface SuiteOutput {
  label: string;
  results: Result[];
  pass: number;
  fail: number;
  info: number;
  wasiImports: string[];
  wasiCalls: Record<string, number>;
  wasiUnimplemented: string[];
  otherImports: string[];
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function describe(e: unknown): string {
  if (e instanceof WasiExit) return `module called proc_exit(${e.code})`;
  if (e instanceof WebAssembly.Exception) return 'WebAssembly.Exception reached the host (an uncaught Pascal exception)';
  if (e instanceof WebAssembly.RuntimeError) return `trap: ${e.message}`;
  if (e instanceof RangeError) return `RangeError: ${e.message}`;
  return `${(e as Error)?.constructor?.name ?? typeof e}: ${(e as Error)?.message ?? String(e)}`;
}

function seedFs(): MemFS {
  const fs = new MemFS();
  fs.writeFile('/kmr/data/Defines/Unit.DAT', encoder.encode('UNITDATA'));
  fs.writeFile('/kmr/Maps/Alpha/Alpha.dat', encoder.encode('alpha'));
  fs.writeFile('/kmr/Maps/Beta/beta.DAT', encoder.encode('beta'));
  fs.writeFile('/kmr/Maps/readme.txt', encoder.encode('readme'));
  fs.mkdirp('/user');
  fs.mkdirp('/tmp');
  return fs;
}

interface Live {
  instance: WebAssembly.Instance;
  exports: Record<string, any>;
  wasi: Wasi;
  logs: string[];
  current: { name: string };
}

export function runSuite(label: string, inputs: SuiteInput[], out: (line: string) => void, options: SuiteOptions = {}): SuiteOutput {
  const results: Result[] = [];
  const wasiImports = new Set<string>();
  const otherImports = new Set<string>();
  const wasiCalls = new Map<string, number>();
  const wasiUnimplemented = new Set<string>();

  function record(module: string, status: Result['status'], name: string, detail = ''): void {
    results.push({ module, status, name, detail });
    out(`${status}\t${name}\t${detail}`);
  }

  function start(moduleName: string, module: WebAssembly.Module): Live {
    const logs: string[] = [];
    const current = { name: '(startup)' };
    let memory: WebAssembly.Memory;
    const wasi = new Wasi({
      fs: seedFs(),
      args: ['/kmr/kmr.wasm'],
      env: { HOME: '/user', TMPDIR: '/tmp', PWD: '/kmr' },
      stdout: (line) => out(`OUT\t${line}`),
      stderr: (line) => out(`ERR\t${line}`),
      trace: options.trace
        ? (call, args, result) => {
            if (!call.startsWith('path_')) return;
            const a = args as number[];
            const at = call === 'path_open' || call === 'path_filestat_get' || call === 'path_filestat_set_times' ? 2 : 1;
            const path = decoder.decode(new Uint8Array(memory.buffer, a[at], a[at + 1]));
            out(`TRACE\t${call}(fd=${a[0]}, "${path}") -> ${result}`);
          }
        : undefined,
    });
    const text = (ptr: number, len: number): string => decoder.decode(new Uint8Array(memory.buffer, ptr, len));
    const kmr = {
      host_log: (ptr: number, len: number) => {
        logs.push(text(ptr, len));
      },
      host_begin: (ptr: number, len: number) => {
        current.name = text(ptr, len);
      },
      host_report: (namePtr: number, nameLen: number, status: number, detailPtr: number, detailLen: number) => {
        record(moduleName, status === 1 ? 'PASS' : status === 2 ? 'INFO' : 'FAIL', text(namePtr, nameLen), text(detailPtr, detailLen));
      },
      host_now_ms: () => performance.now(),
    };
    // A module may ask for host bridges this harness does not have (the runtime's regular
    // expressions do). Give those a stub that fails when called, so the need is reported
    // by the test that uses it and not as a failure to instantiate.
    const importObject: Record<string, Record<string, unknown>> = { wasi_snapshot_preview1: wasi.importsFor(module), kmr };
    for (const imp of WebAssembly.Module.imports(module)) {
      if (imp.module in importObject && imp.name in importObject[imp.module]) continue;
      if (imp.kind !== 'function') continue;
      importObject[imp.module] ??= {};
      importObject[imp.module][imp.name] = () => {
        throw new Error(`host bridge ${imp.module}.${imp.name} is not provided`);
      };
    }
    const instance = new WebAssembly.Instance(module, importObject as WebAssembly.Imports);
    const exports = instance.exports as Record<string, any>;
    memory = exports.memory;
    wasi.bind(memory);
    // A library is initialised through _initialize; a program would run through _start.
    if (typeof exports._initialize === 'function') exports._initialize();
    else if (typeof exports._start === 'function') exports._start();
    return { instance, exports, wasi, logs, current };
  }

  function finish(live: Live): void {
    for (const [name, count] of live.wasi.calls) wasiCalls.set(name, (wasiCalls.get(name) ?? 0) + count);
    for (const name of live.wasi.unimplemented) wasiUnimplemented.add(name);
  }

  function time(fn: () => unknown): { ms: number; value: unknown } {
    const t0 = performance.now();
    const value = fn();
    return { ms: performance.now() - t0, value };
  }

  // Extra checks that need the host to drive particular exports.
  const hooks: Record<string, (name: string, module: WebAssembly.Module, live: Live) => Live> = {
    t_a_lib: (name, module, live) => {
      const exportNames = WebAssembly.Module.exports(module).map((e) => e.name);
      record(name, 'INFO', 'a.exports', exportNames.join(' '));
      record(name, exportNames.includes('_initialize') ? 'PASS' : 'FAIL', 'a.has-_initialize-export');
      const sums = [live.exports.add(2, 3), live.exports.add(10, 20), live.exports.add(-1, 1)];
      record(name, sums.join() === '5,30,0' ? 'PASS' : 'FAIL', 'a.exported-function-results', sums.join());
      const calls = live.exports.call_count();
      const kept = live.exports.keep_length();
      record(name, calls === 3 && kept === 3 ? 'PASS' : 'FAIL', 'a.state-persists-between-calls', `calls=${calls} heap-string-length=${kept}`);
      return live;
    },

    t_b_exc: (name, module, live) => {
      const bench: [string, string, number][] = [
        ['plain', 'bench_plain', 20_000_000],
        ['try-finally', 'bench_try_finally', 20_000_000],
        ['try-except', 'bench_try_except', 20_000_000],
        ['managed-local', 'bench_managed', 20_000_000],
        ['raise-and-catch', 'bench_raise', 200_000],
      ];
      for (const [title, fn, n] of bench) {
        try {
          live.exports[fn](n / 10); // warm up, so the optimising tier is what gets measured
          const { ms, value } = time(() => live.exports[fn](n));
          record(name, 'INFO', `b.bench.${title}`, `${ms.toFixed(0)} ms for ${n} (checksum ${value})`);
        } catch (e) {
          record(name, 'FAIL', `b.bench.${title}`, describe(e));
          finish(live);
          live = start(name, module);
        }
      }
      try {
        live.exports.throw_out();
        record(name, 'FAIL', 'b.escaping-exception-reaches-host', 'call returned normally');
      } catch (e) {
        record(name, e instanceof WebAssembly.Exception ? 'PASS' : 'INFO', 'b.escaping-exception-reaches-host', describe(e));
      }
      try {
        const n = live.exports.smoke_count();
        record(name, 'INFO', 'b.instance-usable-after-escaped-exception', `yes, smoke_count()=${n}`);
      } catch (e) {
        record(name, 'INFO', 'b.instance-usable-after-escaped-exception', `no: ${describe(e)}`);
      }
      return live;
    },

    t_g_mem: (name, module, live) => {
      const { exports } = live;
      const memory: WebAssembly.Memory = exports.memory;
      const message = encoder.encode('héllo');
      const ptr = exports.kmr_alloc(message.length);
      new Uint8Array(memory.buffer, ptr, message.length).set(message);
      exports.echo_upper(ptr, message.length);
      exports.kmr_free(ptr);
      const got = live.logs.at(-1) ?? '';
      record(name, got === 'echo:HéLLO:6' ? 'PASS' : 'FAIL', 'g.text-in-as-pointer-and-length', got);

      const before = memory.buffer;
      const pagesBefore = before.byteLength / 65536;
      exports.grow(64);
      const detached = before.byteLength === 0 && memory.buffer !== before;
      record(name, detached ? 'PASS' : 'INFO', 'g.growth-invalidates-old-view', `pages ${pagesBefore} -> ${memory.buffer.byteLength / 65536}; old buffer byteLength now ${before.byteLength}`);
      const p2 = exports.kmr_alloc(1000);
      new Uint8Array(memory.buffer, p2, 1000).fill(3);
      record(name, exports.sum_bytes(p2, 1000) === 3000 ? 'PASS' : 'FAIL', 'g.fresh-view-works-after-growth');
      exports.kmr_free(p2);

      // How far will the heap go? Informative for the memory budget (decision D19).
      const limit = options.maxHeapMB ?? 3584;
      let total = 64;
      let stop = '';
      try {
        while (total + 128 <= limit) {
          exports.grow(128);
          total += 128;
        }
        stop = `stopped by the test at its limit of ${limit} MB`;
      } catch (e) {
        stop = describe(e);
      }
      record(name, 'INFO', 'g.heap-growth-limit', `held ${total} MB (${(memory.buffer.byteLength / 1048576).toFixed(0)} MB of memory); then: ${stop}`);
      finish(live);
      return start(name, module);
    },
  };

  out(`### ${label}`);
  for (const input of inputs) {
    const name = input.name;
    out(`## ${name}`);
    let module: WebAssembly.Module;
    let live: Live;
    try {
      module = new WebAssembly.Module(input.bytes);
      for (const imp of WebAssembly.Module.imports(module)) {
        if (imp.module === 'wasi_snapshot_preview1') wasiImports.add(imp.name);
        else otherImports.add(`${imp.module}.${imp.name}`);
      }
      record(name, 'INFO', `${name}.module-size`, `${input.bytes.length} bytes`);
      live = start(name, module);
    } catch (e) {
      record(name, 'FAIL', `${name}.instantiate`, describe(e));
      continue;
    }

    let count = 0;
    try {
      count = live.exports.smoke_count();
    } catch (e) {
      record(name, 'FAIL', `${name}.smoke_count`, describe(e));
    }
    for (let i = 0; i < count; i++) {
      try {
        live.exports.smoke_run(i);
      } catch (e) {
        record(name, 'FAIL', `${live.current.name} (host caught)`, describe(e));
        finish(live);
        try {
          live = start(name, module);
        } catch (e2) {
          record(name, 'FAIL', `${name}.re-instantiate`, describe(e2));
          break;
        }
      }
    }
    const hook = hooks[name];
    if (hook) {
      try {
        live = hook(name, module, live);
      } catch (e) {
        record(name, 'FAIL', `${name}.host-checks`, describe(e));
      }
    }
    finish(live);
  }

  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const info = results.filter((r) => r.status === 'INFO').length;
  const output: SuiteOutput = {
    label,
    results,
    pass,
    fail,
    info,
    wasiImports: [...wasiImports].sort(),
    wasiCalls: Object.fromEntries([...wasiCalls].sort()),
    wasiUnimplemented: [...wasiUnimplemented].sort(),
    otherImports: [...otherImports].sort(),
  };
  out(`## summary ${label}`);
  out(`SUMMARY\t${label}\tpass=${pass} fail=${fail} info=${info} modules=${inputs.length}`);
  out(`WASI-IMPORTS\t${output.wasiImports.join(' ')}`);
  out(`WASI-CALLED\t${Object.entries(output.wasiCalls).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  out(`WASI-UNIMPLEMENTED\t${output.wasiUnimplemented.join(' ') || '(none)'}`);
  out(`OTHER-IMPORTS\t${output.otherImports.join(' ')}`);
  return output;
}
