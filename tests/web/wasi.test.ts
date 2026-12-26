// The game's file system calls (web/wasi/wasi.ts), as Free Pascal's FindFirst and FindNext make them
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemFS } from '../../web/wasi/vfs.ts';
import { Wasi } from '../../web/wasi/wasi.ts';

function lister(files: string[]) {
  const fs = new MemFS();
  for (const f of files) fs.writeFile(`/kmr/Maps/A/${f}`, new Uint8Array([1]));
  const wasi = new Wasi({ fs });
  const memory = new WebAssembly.Memory({ initial: 1 });
  wasi.bind(memory);
  const dir = fs.resolve(fs.root, '/kmr/Maps/A')!;
  wasi.fds.set(9, { kind: 'dir', node: dir as any });
  /** One entry after `cookie`, through a buffer that holds no more. */
  const next = (cookie: bigint): { name: string; next: bigint } | undefined => {
    assert.equal(wasi.imports.fd_readdir(9, 0, 40, cookie, 100), 0);
    const view = new DataView(memory.buffer);
    if (view.getUint32(100, true) === 0) return undefined;
    const length = view.getUint32(16, true);
    return { name: new TextDecoder().decode(new Uint8Array(memory.buffer, 24, length)), next: view.getBigUint64(0, true) };
  };
  const all = (seen: (name: string) => void = () => {}): string[] => {
    const names: string[] = [];
    for (let e = next(0n); e; e = next(e.next)) { names.push(e.name); seen(e.name); }
    return names;
  };
  return { fs, dir: dir as any, all };
}
const FILES = ['a.dat', 'a.map', 'a.mi', 'a.script', 'a.txt'];

test('a folder is listed one entry at a time', () => {
  assert.deepEqual(lister(FILES).all(), FILES);
});

test('deleting each file as it is listed leaves none behind', () => {
  const { fs, dir, all } = lister(FILES);
  assert.deepEqual(all((name) => fs.detach(dir, name)), FILES);
  assert.deepEqual(all(), []);
});

test('renaming each file as it is listed takes every one once', () => {
  const { fs, dir, all } = lister(FILES);
  assert.deepEqual(all((name) => {
    const node = fs.child(dir, name)!;
    fs.detach(dir, name);
    node.name = name.replace('a.', 'b.');
    fs.attach(dir, node);
  }), FILES);
  assert.deepEqual(all(), FILES.map((f) => f.replace('a.', 'b.')));
});

test('what is deleted before its turn is not listed, and a new listing has the new files', () => {
  const { fs, dir, all } = lister(FILES);
  assert.deepEqual(all((name) => {
    if (name !== 'a.dat') return;
    fs.detach(dir, 'a.mi');
    fs.writeFile('/kmr/Maps/A/new.txt', new Uint8Array([1]));
  }), ['a.dat', 'a.map', 'a.script', 'a.txt']);
  assert.ok(all().includes('new.txt'));
});
