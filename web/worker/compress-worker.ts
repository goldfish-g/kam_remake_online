// The second worker of compress.ts: an instance of the game's module whose game never starts, for
// its kmr_compress alone. The module's code is shared with the game's worker; its memory is its own.
import { MemFS } from '../wasi/vfs.ts';
import { Wasi } from '../wasi/wasi.ts';

interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  kmr_alloc(size: number): number;
  kmr_free(ptr: number): void;
  kmr_compress(ptr: number, size: number, outSize: number): number;
}

async function instantiate(module: WebAssembly.Module): Promise<Exports> {
  const wasi = new Wasi({ fs: new MemFS(), args: ['kmr.wasm'], env: {}, stdout: () => {}, stderr: (line) => console.warn(`[compress] ${line}`) });
  const imports: Record<string, Record<string, unknown>> = { wasi_snapshot_preview1: wasi.importsFor(module) };
  // The page's side of the game is not there; nothing kmr_compress does asks for it
  for (const i of WebAssembly.Module.imports(module))
    if (i.kind === 'function' && i.module !== 'wasi_snapshot_preview1') (imports[i.module] ??= {})[i.name] = () => 0;
  const e = (await WebAssembly.instantiate(module, imports as WebAssembly.Imports)).exports as unknown as Exports;
  wasi.bind(e.memory);
  e._initialize();
  return e;
}

let instance: Promise<Exports>;
self.onmessage = async (ev: MessageEvent) => {
  if (ev.data.module) {
    instance = instantiate(ev.data.module);
    return;
  }
  try {
    const { id, data } = ev.data as { id: number; data: Uint8Array };
    const e = await instance;
    const outSize = e.kmr_alloc(4);
    const ptr = e.kmr_alloc(data.length);
    new Uint8Array(e.memory.buffer, ptr >>> 0, data.length).set(data);
    const out = e.kmr_compress(ptr, data.length, outSize);
    const size = new DataView(e.memory.buffer).getInt32(outSize >>> 0, true);
    e.kmr_free(outSize);
    if (out === 0 || size <= 0) throw new Error('the module could not compress it');
    const end = new Uint8Array(e.memory.buffer, out >>> 0, size).slice();
    e.kmr_free(out);
    self.postMessage({ id, end }, { transfer: [end.buffer] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
