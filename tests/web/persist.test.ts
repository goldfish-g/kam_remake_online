// Persistence of what the game writes (web/wasi/persist.ts, work package P5.5), driven through the
// WASI calls the game makes. Run by tools/web.sh test.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { MemFS } from '../../web/wasi/vfs.ts';
import { Wasi } from '../../web/wasi/wasi.ts';
import { MemoryStore, Persister, collect, restore, LOGS_KEPT } from '../../web/wasi/persist.ts';
import { whole } from '../../web/worker/idb.ts';
import type { StoredFile } from '../../web/wasi/persist.ts';

const O_CREAT = 1, O_TRUNC = 8;
const text = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined);

// A file system with a small base, and the WASI calls over it with scratch memory to pass paths
function setup() {
  const fs = new MemFS();
  fs.writeFile('/kmr/data/defines/houses.dat', text('base houses'));
  fs.writeFile('/kmr/Maps/tsk01/tsk01.dat', text('base map'));
  // Folders the game creates before writing in them
  fs.mkdirp('/kmr/Saves');
  fs.mkdirp('/kmr/Logs');
  fs.sealBase();
  const wasi = new Wasi({ fs });
  const memory = new WebAssembly.Memory({ initial: 1 });
  wasi.bind(memory);
  const bytes = new Uint8Array(memory.buffer);
  const dv = new DataView(memory.buffer);
  const call = (name: string, ...args: (number | bigint)[]) => wasi.imports[name](...args);
  // Writes a string at 1024 and returns its pointer and length
  const at = (s: string, ptr = 1024): [number, number] => {
    const b = text(s);
    bytes.set(b, ptr);
    return [ptr, b.length];
  };
  const open = (path: string, oflags: number): number => {
    assert.equal(call('path_open', 3, 0, ...at(path), oflags, 0n, 0n, 0, 0), 0, `open ${path}`);
    return dv.getUint32(0, true);
  };
  const write = (fd: number, s: string) => {
    const [ptr, len] = at(s, 2048);
    dv.setUint32(16, ptr, true);
    dv.setUint32(20, len, true);
    assert.equal(call('fd_write', fd, 16, 1, 24), 0);
  };
  const writeFile = (path: string, s: string) => {
    const fd = open(path, O_CREAT | O_TRUNC);
    write(fd, s);
    call('fd_close', fd);
  };
  const unlink = (path: string) => assert.equal(call('path_unlink_file', 3, ...at(path)), 0, `unlink ${path}`);
  const rename = (from: string, to: string) =>
    assert.equal(call('path_rename', 3, ...at(from), 3, ...at(to, 1536)), 0, `rename ${from}`);
  const mkdir = (path: string) => assert.equal(call('path_create_directory', 3, ...at(path)), 0);
  return { fs, open, write, writeFile, unlink, rename, mkdir };
}

const byKey = (put: StoredFile[]) => Object.fromEntries(put.map((r) => [r.key, r]));

test('a file the game writes is kept with its spelling, bytes and time', () => {
  const { fs, writeFile } = setup();
  writeFile('kmr/Saves/My Game.sav', 'saved');
  const { put, remove } = collect(fs);
  assert.deepEqual(remove, []);
  assert.equal(put.length, 1);
  assert.equal(put[0].key, '/kmr/saves/my game.sav');
  assert.equal(put[0].path, '/kmr/Saves/My Game.sav');
  assert.equal(str(put[0].data), 'saved');
  assert.ok(Math.abs(put[0].mtimeMs! - Date.now()) < 5000);
  assert.equal(collect(fs).put.length, 0, 'changes are taken once');
});

test('appending to a file keeps the whole file, once per collection', () => {
  const { fs, open, write } = setup();
  const fd = open('kmr/Logs/session.log', O_CREAT);
  write(fd, 'one\n');
  write(fd, 'two\n');
  const { put } = collect(fs);
  assert.equal(put.length, 1);
  assert.equal(str(put[0].data), 'one\ntwo\n');
});

test('a base file changed is kept; a base file deleted becomes a whiteout', () => {
  const { fs, writeFile, unlink } = setup();
  writeFile('kmr/data/defines/houses.dat', 'changed');
  unlink('kmr/MAPS/TSK01/tsk01.dat'); // the record keeps the name as stored
  const r = byKey(collect(fs).put);
  assert.equal(str(r['/kmr/data/defines/houses.dat'].data), 'changed');
  assert.deepEqual(r['/kmr/maps/tsk01/tsk01.dat'], { key: '/kmr/maps/tsk01/tsk01.dat', path: '/kmr/Maps/tsk01/tsk01.dat', whiteout: true });
});

test('a file of the game\'s own deleted leaves no record', () => {
  const { fs, writeFile, unlink } = setup();
  writeFile('kmr/Saves/a.sav', 'x');
  collect(fs);
  unlink('kmr/Saves/a.sav');
  assert.deepEqual(collect(fs), { put: [], remove: ['/kmr/saves/a.sav'], bytes: 0 });
});

test('renaming a folder moves every file in it', () => {
  const { fs, writeFile, rename, mkdir } = setup();
  mkdir('kmr/Saves/old');
  writeFile('kmr/Saves/old/game.sav', 's');
  writeFile('kmr/Saves/old/game.bas', 'b');
  collect(fs);
  rename('kmr/Saves/old', 'kmr/Saves/New');
  const { put, remove } = collect(fs);
  assert.deepEqual(remove.sort(), ['/kmr/saves/old/game.bas', '/kmr/saves/old/game.sav']);
  assert.deepEqual(put.map((r) => r.path).sort(), ['/kmr/Saves/New/game.bas', '/kmr/Saves/New/game.sav']);
});

test('restoring applies kept files and whiteouts over the base, and records no change', () => {
  const fs = new MemFS();
  fs.writeFile('/kmr/data/defines/houses.dat', text('base houses'));
  fs.writeFile('/kmr/Maps/tsk01/tsk01.dat', text('base map'));
  fs.sealBase();
  const result = restore(fs, [
    { key: '/kmr/data/defines/houses.dat', path: '/kmr/data/defines/houses.dat', data: text('changed'), mtimeMs: 1000 },
    { key: '/kmr/maps/tsk01/tsk01.dat', path: '/kmr/Maps/tsk01/tsk01.dat', whiteout: true },
    { key: '/kmr/saves/x/x.sav', path: '/kmr/Saves/x/x.sav', data: text('save'), mtimeMs: 2000 },
  ]);
  assert.deepEqual(result, { restored: 2, removed: 1, drop: [], kept: ['/kmr/data/defines/houses.dat', '/kmr/saves/x/x.sav'] });
  assert.equal(str(fs.readFile('/kmr/data/defines/houses.dat')), 'changed');
  assert.equal(fs.readFile('/kmr/Maps/tsk01/tsk01.dat'), undefined);
  const save = fs.resolve(fs.root, '/kmr/saves/X/X.SAV');
  assert.equal(save?.kind === 'file' && save.name, 'x.sav');
  assert.equal(save?.mtime, 2000n * 1_000_000n);
  assert.equal(fs.changes.size, 0);
});

test(`only the ${LOGS_KEPT} newest logs are restored; the rest are dropped from the store`, () => {
  const fs = new MemFS();
  fs.sealBase();
  const logs = Array.from({ length: 8 }, (_, i) => ({
    key: `/kmr/logs/kam_${i}.log`, path: `/kmr/Logs/KaM_${i}.log`, data: text(`log ${i}`), mtimeMs: i * 1000,
  }));
  const result = restore(fs, logs);
  assert.equal(result.restored, LOGS_KEPT);
  assert.deepEqual(result.drop.sort(), ['/kmr/logs/kam_0.log', '/kmr/logs/kam_1.log', '/kmr/logs/kam_2.log']);
  assert.equal(fs.readFile('/kmr/Logs/KaM_7.log')?.length, 5);
  assert.equal(fs.readFile('/kmr/Logs/KaM_0.log'), undefined);
});

test('a save made in one session loads in the next (P5.5 done-when, in memory)', async () => {
  const store = new MemoryStore();
  {
    const { fs, writeFile, unlink, mkdir } = setup();
    const persister = new Persister(fs, store);
    mkdir('kmr/Saves/campaign');
    writeFile('kmr/Saves/campaign/campaign.sav', 'turn 1');
    unlink('kmr/Maps/tsk01/tsk01.dat');
    await persister.flush();
    writeFile('kmr/Saves/campaign/campaign.sav', 'turn 2');
    await persister.flush();
  }
  const { fs } = setup(); // the next session: base only
  restore(fs, await store.all());
  assert.equal(str(fs.readFile('/kmr/Saves/campaign/campaign.sav')), 'turn 2');
  assert.equal(fs.readFile('/kmr/Maps/tsk01/tsk01.dat'), undefined);
  assert.equal(str(fs.readFile('/kmr/data/defines/houses.dat')), 'base houses');
});

test('changes are written back once, two seconds after the first', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const store = new MemoryStore();
    const applied: number[] = [];
    const apply = store.apply.bind(store);
    store.apply = async (put, remove) => { applied.push(put.length + remove.length); return apply(put, remove); };
    const { fs, writeFile } = setup();
    const persister = new Persister(fs, store);
    writeFile('kmr/Saves/a.sav', 'a');
    mock.timers.tick(1500);
    writeFile('kmr/Saves/b.sav', 'b'); // does not push the write-back back
    mock.timers.tick(499);
    assert.deepEqual(applied, []);
    mock.timers.tick(1);
    await persister.flush(); // waits for the write-back under way; nothing new to write
    assert.deepEqual(applied, [2]);
    assert.equal(persister.flushes, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a big write-back goes in parts, a saved game never in two, removals last', () => {
  const { fs, unlink, writeFile } = setup();
  writeFile('kmr/Saves/c.sav', 'c');
  fs.changes.clear();
  const file = (path: string, mb: number) => { fs.mark(fs.writeFile(path, new Uint8Array(mb << 20))); };
  file('/kmr/Saves/a/a.sav', 3);
  unlink('kmr/Saves/c.sav');
  file('/kmr/Saves/b/b.sav', 6);
  file('/kmr/Saves/a/a.bas', 2);
  file('/kmr/Saves/b/b.bas', 9);
  file('/kmr/x', 1);
  const wanted = new Set(fs.changes.keys());
  const part = () => { const p = collect(fs, 8 << 20, wanted); return [p.put.map((r) => r.key), p.remove]; };
  assert.deepEqual(part(), [['/kmr/saves/a/a.sav', '/kmr/saves/a/a.bas'], []]);
  // The game goes on in between: a folder yet to come is taken as it is then, one that had its turn waits
  file('/kmr/Saves/b/b.spt', 1);
  file('/kmr/Saves/a/a.sav', 1);
  assert.deepEqual(part(), [['/kmr/saves/b/b.sav', '/kmr/saves/b/b.bas', '/kmr/saves/b/b.spt'], []]);
  assert.deepEqual(part(), [['/kmr/x'], ['/kmr/saves/c.sav']]);
  assert.deepEqual(part(), [[], []]);
  assert.deepEqual([...fs.changes.keys()], ['/kmr/saves/a/a.sav']);
});

test('the game plays on while a big write-back goes on', async () => {
  const store = new MemoryStore();
  const apply = store.apply.bind(store);
  const { fs, writeFile } = setup();
  const save = (n: number, what: string, size = 9 << 20) => {
    const data = new Uint8Array(size);
    data.set(new TextEncoder().encode(what));
    fs.mark(fs.writeFile(`/kmr/Saves/${n}/${n}.sav`, data));
  };
  let parts = 0;
  const persister = new Persister(fs, store);
  store.apply = async (put, remove) => {
    await apply(put, remove);
    // After every part the log is longer; after the first, the game has saved again and deleted one
    writeFile('kmr/Logs/KaM.log', `line ${++parts}`);
    if (parts === 1) { save(1, 'newer'); save(3, 'newer'); fs.detach(fs.resolve(fs.root, '/kmr/Saves/2') as never, '2.sav'); }
  };
  for (const n of [1, 2, 3]) save(n, 'older');
  writeFile('kmr/Logs/KaM.log', 'line 0');
  await persister.flush();
  assert.ok(parts <= 4, `${parts} parts`);
  const head = (n: number) => str(store.records.get(`/kmr/saves/${n}/${n}.sav`)?.data?.subarray(0, 5));
  assert.deepEqual([head(1), head(3)], ['older', 'newer']);
  store.apply = apply;
  await persister.flush();
  assert.deepEqual([head(1), head(3), store.records.has('/kmr/saves/2/2.sav')], ['newer', 'newer', false]);
  assert.equal(fs.changes.size, 0);
  assert.deepEqual([...persister.kept].sort(), ['/kmr/logs/kam.log', '/kmr/saves/1/1.sav', '/kmr/saves/3/3.sav']);
});

test('what the browser did not store is tried again, as it is by then', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const store = new MemoryStore();
    const apply = store.apply.bind(store);
    let refuse = 2;
    store.apply = async (put, remove) => { if (put.some((r) => r.key.includes('/b/')) && refuse-- > 0) throw new Error('no'); return apply(put, remove); };
    const { fs, writeFile, unlink } = setup();
    for (const d of ['a', 'b']) fs.writeFile(`/kmr/Saves/${d}/${d}.old`, new Uint8Array(1));
    fs.changes.clear();
    const failed: string[] = [];
    const persister = new Persister(fs, store, { fail: (e) => failed.push(String(e)) });
    fs.writeFile('/kmr/Saves/a/a.sav', new Uint8Array(9 << 20));
    fs.mark(fs.resolve(fs.root, '/kmr/Saves/a/a.sav')!);
    writeFile('kmr/Saves/b/b.sav', 'first');
    unlink('kmr/Maps/tsk01/tsk01.dat');
    await persister.flush();
    assert.deepEqual([...store.records.keys()], ['/kmr/saves/a/a.sav']); // the first part is there
    writeFile('kmr/Saves/b/b.sav', 'second');
    mock.timers.tick(4000);
    await persister.flush(); // under way: refused once more
    assert.equal(failed.length, 2);
    mock.timers.tick(8000);
    await persister.flush();
    assert.equal(str(store.records.get('/kmr/saves/b/b.sav')?.data), 'second');
    assert.equal(store.records.get('/kmr/maps/tsk01/tsk01.dat')?.whiteout, true);
    assert.equal(fs.changes.size, 0);
  } finally {
    mock.timers.reset();
  }
});

test('a transaction the browser cut short is done again, another failure is not', async () => {
  const cut = () => Object.assign(new Error('not active'), { name: 'TransactionInactiveError' });
  let tries = 0;
  assert.equal(await whole(async () => { if (++tries < 4) throw cut(); return tries; }), 4);
  await assert.rejects(whole(async () => { tries++; throw new Error('full'); }), /full/);
  assert.equal(tries, 5);
});
