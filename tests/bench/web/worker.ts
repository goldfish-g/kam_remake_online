// Runs HeadlessSim.wasm in a Web Worker, where the game itself will run (Docs/WebPort/PLAN.md,
// decision D7), on a game folder unpacked from tar files into the in-memory file system (trial T3).
// Lines HeadlessSim writes with --view-ms go to the page as pictures; everything else is collected
// for the report.
import { MemFS } from './wasi/vfs.ts';
import { Wasi, WasiExit } from './wasi/wasi.ts';

// Reads a ustar archive (tar --format=ustar) into the file system under `prefix`.
function untar(fs: MemFS, bytes: Uint8Array, prefix: string): number {
  const decoder = new TextDecoder();
  const field = (offset: number, length: number): string => {
    const text = decoder.decode(bytes.subarray(offset, offset + length));
    const end = text.indexOf('\0');
    return end >= 0 ? text.slice(0, end) : text;
  };
  let offset = 0;
  let count = 0;
  while (offset + 512 <= bytes.length) {
    const name = field(offset, 100);
    if (name === '') break;
    const size = parseInt(field(offset + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(bytes[offset + 156]);
    const namePrefix = field(offset + 345, 155);
    const path = `${prefix}/${namePrefix ? `${namePrefix}/` : ''}${name}`.replace(/\/+$/, '');
    offset += 512;
    if (type === '0' || type === '\0') {
      fs.writeFile(path, bytes.slice(offset, offset + size));
      count++;
    } else if (type === '5') fs.mkdirp(path);
    offset += Math.ceil(size / 512) * 512;
  }
  return count;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

// "#view <tick> <width> <height> <ticks> <mean usec> <max usec> <base64 RGB>" -> RGBA pixels
function parseView(line: string) {
  const [, tick, width, height, ticks, meanUs, maxUs, data] = line.split(' ');
  const rgb = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const rgba = new Uint8ClampedArray((rgb.length / 3) * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    rgba[j] = rgb[i];
    rgba[j + 1] = rgb[i + 1];
    rgba[j + 2] = rgb[i + 2];
    rgba[j + 3] = 255;
  }
  return { tick: +tick, width: +width, height: +height, ticks: +ticks, meanUs: +meanUs, maxUs: +maxUs, rgba };
}

self.onmessage = async (ev: MessageEvent) => {
  const { scenario } = ev.data;
  const post = (type: string, data: Record<string, unknown> = {}, transfer: Transferable[] = []) =>
    self.postMessage({ type, ...data }, transfer);
  try {
    const t0 = performance.now();
    const [wasmBytes, ...packs] = await Promise.all([
      fetchBytes(scenario.module ?? 'HeadlessSim.wasm'),
      ...scenario.packs.map((p: string) => fetchBytes(`packs/${p}.tar`)),
    ]);
    const t1 = performance.now();
    post('line', { line: `downloaded in ${(t1 - t0).toFixed(0)} ms` });

    const fs = new MemFS();
    let files = 0;
    for (const pack of packs) files += untar(fs, pack, '/g');
    const module = await WebAssembly.compile(wasmBytes);
    const t2 = performance.now();
    post('line', { line: `${files} files unpacked, module compiled: ${(t2 - t1).toFixed(0)} ms` });

    const stdout: string[] = [];
    const stderr: string[] = [];
    const wasi = new Wasi({
      fs,
      args: ['HeadlessSim.wasm', ...scenario.args],
      env: { HOME: '/home' },
      stdout: (line) => {
        if (line.startsWith('#view ')) {
          const view = parseView(line);
          post('view', { view }, [view.rgba.buffer]);
        } else {
          stdout.push(line);
          post('line', { line });
        }
      },
      stderr: (line) => { stderr.push(line); post('line', { line }); },
    });
    fs.mkdirp('/home');
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.importsFor(module) } as WebAssembly.Imports);
    const exports = instance.exports as Record<string, any>;
    wasi.bind(exports.memory);
    const t3 = performance.now();

    let code = 0;
    try {
      exports._start();
    } catch (e) {
      if (e instanceof WasiExit) code = e.code;
      else {
        wasi.flush();
        throw e;
      }
    }
    wasi.flush();
    const t4 = performance.now();

    const text = (path: string) => {
      const data = fs.readFile(path);
      return data ? new TextDecoder().decode(data) : null;
    };
    post('done', {
      result: {
        exitCode: code,
        downloadMs: t1 - t0,
        unpackAndCompileMs: t2 - t1,
        instantiateMs: t3 - t2,
        runMs: t4 - t3,
        memoryMiB: (exports.memory as WebAssembly.Memory).buffer.byteLength / 1048576,
        stdout,
        stderr,
        timing: text('/g/timing.txt'),
      },
    });
  } catch (e) {
    post('error', { message: String((e as Error)?.stack ?? e) });
  }
};
