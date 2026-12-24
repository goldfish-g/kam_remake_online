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
