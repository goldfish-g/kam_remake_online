// Saves compressed beside the game (web/worker/compress.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemFS } from '../../web/wasi/vfs.ts';
import { SaveCompressor } from '../../web/worker/compress.ts';

// A save as the game writes it: a head, then a mark (0: not compressed), the size, the bytes
const save = (head: string, body: string): { data: Uint8Array; tail: number } => {
  const h = new TextEncoder().encode(head), b = new TextEncoder().encode(body);
  const data = new Uint8Array(h.length + 5 + b.length);
  data.set(h);
  new DataView(data.buffer).setUint32(h.length + 1, b.length, true);
  data.set(b, h.length + 5);
  return { data, tail: h.length };
};
const text = (d: Uint8Array | undefined) => new TextDecoder().decode(d);
// Stands in for the second worker, and answers when told
const later = () => {
  const asked: { data: string; answer: () => void; refuse: () => void }[] = [];
  return {
    asked,
    compress: (data: Uint8Array) => new Promise<Uint8Array>((ok, no) => {
      asked.push({ data: text(data), answer: () => ok(new TextEncoder().encode(`<${text(data).length}>`)), refuse: () => no(new Error('no')) });
    }),
  };
};

test('a save is valid at once, and its end is compressed afterwards', async () => {
  const fs = new MemFS();
  const { compress, asked } = later();
  const c = new SaveCompressor(fs, compress);
  const { data, tail } = save('head', 'the body');
  fs.writeFile('/kmr/Saves/a/a.sav', data);
  fs.sealBase();
  c.later('/kmr/Saves/a/a.sav', tail);
  assert.equal(asked[0].data, 'the body');
  assert.deepEqual(fs.readFile('/kmr/saves/a/a.sav'), data);
  asked[0].answer();
  await c.done;
  assert.equal(text(fs.readFile('/kmr/saves/a/a.sav')), 'head<8>');
  assert.deepEqual([...fs.takeChanges().keys()], ['/kmr/saves/a/a.sav']);
});

test('a file moved meanwhile is followed, as automatic saves are renamed', async () => {
  const fs = new MemFS();
  const { compress, asked } = later();
  const c = new SaveCompressor(fs, compress);
  const { data, tail } = save('head', 'the body');
  fs.writeFile('/kmr/Saves/autosave/autosave.sav', data);
  c.later('/kmr/Saves/autosave/autosave.sav', tail);
  const saves = fs.mkdirp('/kmr/Saves');
  const dir = fs.child(saves, 'autosave')!;
  fs.detach(saves, 'autosave');
  dir.name = 'autosave01';
  fs.attach(saves, dir);
  asked[0].answer();
  await c.done;
  assert.equal(text(fs.readFile('/kmr/Saves/autosave01/autosave.sav')), 'head<8>');
});

test('a file deleted or written again meanwhile is left alone', async () => {
  const fs = new MemFS();
  const { compress, asked } = later();
  const c = new SaveCompressor(fs, compress);
  const { data, tail } = save('head', 'the body');
  const node = fs.writeFile('/kmr/Saves/a/a.sav', data);
  fs.writeFile('/kmr/Saves/b/b.sav', data);
  c.later('/kmr/Saves/a/a.sav', tail);
  const first = c.done;
  c.later('/kmr/Saves/b/b.sav', tail);
  node.mtime += 1n; // written again, to the same size
  const saves = fs.mkdirp('/kmr/Saves');
  fs.detach(saves, 'b');
  fs.sealBase();
  asked[0].answer();
  asked[1].answer();
  await Promise.all([first, c.done]);
  assert.deepEqual(fs.readFile('/kmr/Saves/a/a.sav'), data);
  assert.equal(fs.resolve(fs.root, '/kmr/Saves/b/b.sav'), undefined);
  assert.equal(fs.changes.size, 0);
});

test('a failure leaves the save as it was, and is reported', async () => {
  const fs = new MemFS();
  const { compress, asked } = later();
  const said: string[] = [];
  const c = new SaveCompressor(fs, compress, (t) => said.push(t));
  const { data, tail } = save('head', 'the body');
  fs.writeFile('/kmr/Saves/a/a.sav', data);
  c.later('/kmr/Saves/a/a.sav', tail);
  asked[0].refuse();
  await c.done;
  assert.deepEqual(fs.readFile('/kmr/Saves/a/a.sav'), data);
  assert.equal(said.length, 1);
  assert.equal(c.waiting, 0);
});

// The .spt file: some points, each with its size before it; those whose bytes begin with 0 are not compressed
const points = (...list: string[]): { data: Uint8Array; at: number[] } => {
  const parts: Uint8Array[] = [], at: number[] = [];
  let length = 0;
  const add = (p: Uint8Array) => { parts.push(p); length += p.length; };
  for (const p of list) {
    add(new TextEncoder().encode('|'));
    at.push(length);
    const size = new Uint8Array(4), b = new TextEncoder().encode(p);
    new DataView(size.buffer).setUint32(0, b.length, true);
    add(size);
    add(b);
  }
  const data = new Uint8Array(length);
  let n = 0;
  for (const p of parts) { data.set(p, n); n += p.length; }
  return { data, at };
};
// As the second worker answers: a mark, the size, the bytes
const packed = (s: string) => { const b = points(s).data; b[0] = 1; return b; };
const twoWorkers = () => {
  const asked: { data: string; answer: (s: string) => void; refuse: () => void }[] = [];
  return { asked, compress: (data: Uint8Array) => new Promise<Uint8Array>((ok, no) => { asked.push({ data: text(data), answer: (s) => ok(packed(s)), refuse: () => no(new Error('no')) }); }) };
};

test('a point goes back to the game, and into the files that hold it', async () => {
  const fs = new MemFS();
  const { compress, asked } = twoWorkers();
  const given: [number, string][] = [];
  const c = new SaveCompressor(fs, compress, () => {}, (n, d) => given.push([n, text(d)]));
  c.point(7, new TextEncoder().encode('a long point'));
  assert.equal(asked[0].data, 'a long point');
  const { data, at } = points('first', '\0a long point', 'last');
  for (const name of ['a', 'b', 'c']) fs.writeFile(`/kmr/Saves/${name}/${name}.spt`, data);
  c.pointInFile(7, '/kmr/Saves/a/a.spt', at[1]);
  c.pointInFile(7, '/kmr/Saves/b/b.spt', at[1]);
  c.pointInFile(7, '/kmr/Saves/c/c.spt', at[1]);
  // One is renamed as automatic saves are, one is written again
  const saves = fs.mkdirp('/kmr/Saves');
  const dir = fs.child(saves, 'a')!;
  fs.detach(saves, 'a');
  dir.name = 'a01';
  fs.attach(saves, dir);
  const other = points('another game').data;
  const node = fs.writeFile('/kmr/Saves/c/c.spt', other);
  node.mtime += 1n;
  asked[0].answer('short');
  await c.done;
  const wanted = points('first', 'short', 'last').data;
  assert.deepEqual(fs.readFile('/kmr/Saves/a01/a.spt'), wanted);
  assert.deepEqual(fs.readFile('/kmr/Saves/b/b.spt'), wanted);
  assert.deepEqual(fs.readFile('/kmr/Saves/c/c.spt'), other);
  assert.deepEqual(given, [[7, 'short']]);
  assert.equal(c.waiting, 0);
});

test('two points of one file, whichever is ready first', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const fs = new MemFS();
    const { compress, asked } = twoWorkers();
    const c = new SaveCompressor(fs, compress);
    c.point(1, new TextEncoder().encode('the first point'));
    const one = c.done;
    c.point(2, new TextEncoder().encode('the second one'));
    const { data, at } = points('\0the first point', 'between', '\0the second one', 'end');
    fs.writeFile('/kmr/Saves/a/a.spt', data);
    c.pointInFile(1, '/kmr/Saves/a/a.spt', at[0]);
    c.pointInFile(2, '/kmr/Saves/a/a.spt', at[2]);
    for (const i of order) {
      asked[i].answer(['1st', 'number 2, longer than it was before'][i]);
      await [one, c.done][i];
    }
    assert.deepEqual(fs.readFile('/kmr/Saves/a/a.spt'), points('1st', 'between', 'number 2, longer than it was before', 'end').data);
  }
});

test('a point that could not be compressed: the file stays, and the game is told', async () => {
  const fs = new MemFS();
  const { compress, asked } = twoWorkers();
  const given: unknown[] = [];
  const c = new SaveCompressor(fs, compress, () => {}, (n, d) => given.push([n, d]));
  c.point(3, new TextEncoder().encode('a point'));
  const { data, at } = points('\0a point');
  fs.writeFile('/kmr/Saves/a/a.spt', data);
  c.pointInFile(3, '/kmr/Saves/a/a.spt', at[0]);
  asked[0].refuse();
  await c.done;
  assert.deepEqual(fs.readFile('/kmr/Saves/a/a.spt'), data);
  assert.deepEqual(given, [[3, undefined]]);
  assert.equal(c.waiting, 0);
});

test('points left as they were by a page closed too early are compressed before a saved game is taken along', async () => {
  const fs = new MemFS();
  const { compress, asked } = twoWorkers();
  const c = new SaveCompressor(fs, compress);
  /** As TKMSavePointCollection.Save writes it. */
  const spt = (...list: string[]) => {
    const bytes: number[] = [];
    const add = (n: number, size: number) => { for (let i = 0; i < size; i++) bytes.push((n >>> (8 * i)) & 255); };
    const name = (s: string) => { add(s.length, 2); bytes.push(...new TextEncoder().encode(s)); };
    name('SavePoints');
    add(9000, 4);
    add(list.length, 4);
    for (const [i, p] of list.entries()) {
      name('SavePoint');
      add(i * 100, 4);
      add(i, 4);
      add(p.length, 4);
      bytes.push(...new TextEncoder().encode(p));
    }
    return Uint8Array.from(bytes);
  };
  fs.writeFile('/kmr/Saves/a/a.spt', spt('first', '\0the second', 'third', '\0and the last'));
  fs.writeFile('/kmr/SavesMP/b/b.spt', spt('first'));
  const broken = spt('first', '\0the second').subarray(0, 50);
  fs.writeFile('/kmr/Saves/c/c.spt', broken);
  fs.changes.clear();
  let finished = false;
  const all = c.finish().then(() => { finished = true; });
  while (asked.length < 2) await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(asked.map((a) => a.data), ['the second', 'and the last']);
  asked[0].answer('2nd');
  await new Promise((ok) => setImmediate(ok));
  assert.equal(finished, false);
  asked[1].answer('4th');
  await all;
  assert.deepEqual(fs.readFile('/kmr/Saves/a/a.spt'), spt('first', '2nd', 'third', '4th'));
  assert.deepEqual(fs.readFile('/kmr/Saves/c/c.spt'), broken);
  assert.deepEqual([...fs.changes.keys()], ['/kmr/saves/a/a.spt'], 'and kept so');
});
