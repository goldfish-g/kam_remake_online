// The game's connections (web/worker/net.ts) against a relay that is played here: a WebSocket server of a few
// lines, and an HTTP server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { CLOSED, CONNECTING, FAILED, NO_ANSWER, NO_LINE, Net, OPEN, REFUSED, WAITING } from '../../web/worker/net.ts';

const frame = (opcode: number, data: Uint8Array) => {
  const n = data.length;
  const head = n < 126 ? [n] : n < 65536 ? [126, n >> 8, n & 255] : [127, 0, 0, 0, 0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return Buffer.concat([Buffer.from([0x80 | opcode, ...head]), data]);
};
const closing = (code: number) => frame(8, Buffer.from([code >> 8, code & 255]));

const asked: string[] = [];
const sockets: Socket[] = [];
let got = Buffer.alloc(0), passes = 0;
const server = createServer((req, res) => {
  asked.push(req.url!);
  if (req.url === '/game/relay/pass') return void res.end(`pass-${++passes}`);
  if (req.url!.includes('coderev=slow')) return;
  if (req.url!.includes('coderev=bad')) return void res.writeHead(502).end('no');
  res.end(req.url!.includes('announcements') ? Buffer.from('Grüße') : Buffer.from('B\u00fcrg,host,1,1,Unix\n', 'latin1'));
});
server.on('upgrade', (req, socket: Socket) => {
  asked.push(req.url!);
  sockets.push(socket);
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const host = new URL(req.url!, 'http://x').searchParams.get('host')!;
  if (/^\d+$/.test(host)) return void socket.end(closing(Number(host)));
  socket.on('error', () => {});
  let waiting = Buffer.alloc(0);
  socket.on('data', (d) => {
    waiting = Buffer.concat([waiting, d]);
    for (;;) {
      if (waiting.length < 2) return;
      let size = waiting[1] & 127, at = 2;
      if (size === 126) { if (waiting.length < 4) return; size = waiting.readUInt16BE(2); at = 4; }
      else if (size === 127) { if (waiting.length < 10) return; size = Number(waiting.readBigUInt64BE(2)); at = 10; }
      if (waiting.length < at + 4 + size) return;
      const mask = waiting.subarray(at, at + 4);
      const data = waiting.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i & 3]);
      const opcode = waiting[0] & 15;
      waiting = waiting.subarray(at + 4 + size);
      if (opcode === 8) return void socket.end(frame(8, data));
      got = Buffer.concat([got, data]);
    }
  });
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { sockets.forEach((s) => s.destroy()); server.closeAllConnections(); server.close(); });
const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/game/`;
const until = async (test: () => boolean) => { for (let i = 0; i < 400 && !test(); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.ok(test()); };

test('bytes both ways, in order, in pieces as large as the game takes them', async () => {
  const net = new Net(site);
  const id = net.open('kmr-game', 56789);
  assert.equal(net.state(id), CONNECTING);
  await until(() => sockets.length === 1);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(net.state(id), CONNECTING, 'the relay is there, the server not yet');
  assert.deepEqual(asked, ['/game/relay/pass', '/game/play?pass=pass-1&host=kmr-game&port=56789']);
  sockets[0].write(frame(1, Buffer.from('connected')));
  await until(() => net.state(id) === OPEN);

  const sent = [randomBytes(5), randomBytes(70000), randomBytes(300)];
  for (const s of sent) sockets[0].write(frame(2, s));
  const all: number[] = [], buffer = new Uint8Array(64);
  await until(() => {
    for (let n; (n = net.read(id, buffer)) > 0;) all.push(...buffer.subarray(0, n));
    return all.length >= 70305;
  });
  assert.deepEqual(Buffer.from(all), Buffer.concat(sent));
  assert.equal(net.read(id, buffer), 0);

  // The game's memory is its own again as soon as send returns
  const mine = Uint8Array.from([1, 2, 3, 4]);
  net.send(id, mine);
  mine.fill(9);
  net.send(id, Uint8Array.from([5]));
  await until(() => got.length === 5);
  assert.deepEqual([...got], [1, 2, 3, 4, 5]);

  // The server closes: what came before that can still be read
  sockets[0].end(Buffer.concat([frame(2, Buffer.from([7, 8])), closing(1000)]));
  await until(() => net.state(id) === CLOSED);
  assert.equal(net.read(id, buffer), 2);
  net.close(id);
  assert.equal(net.state(id), NO_LINE);
});

test('the others may wait for the game from the first word to the last', async () => {
  const net = new Net(site);
  assert.equal(net.busy, false);
  const id = net.open('kmr-game', 56789);
  assert.equal(net.busy, true);
  const n = sockets.length;
  await until(() => sockets.length > n);
  sockets.at(-1)!.write(frame(1, Buffer.from('connected')));
  await until(() => net.state(id) === OPEN);
  assert.equal(net.busy, true);
  net.close(id);
  assert.equal(net.busy, false);
  const refused = net.open('4001', 1);
  await until(() => net.state(refused) === REFUSED);
  assert.equal(net.busy, false);
  net.close(refused);
});

test('why there is no connection', async () => {
  const net = new Net(site);
  for (const [code, state] of [[4001, REFUSED], [4002, NO_ANSWER], [4003, NO_LINE], [1011, NO_LINE]]) {
    const id = net.open(String(code), 1);
    await until(() => net.state(id) !== CONNECTING);
    assert.equal(net.state(id), state, String(code));
  }
  const nowhere = new Net('http://127.0.0.1:1/');
  const id = nowhere.open('x', 1);
  await until(() => nowhere.state(id) !== CONNECTING);
  assert.equal(nowhere.state(id), NO_LINE);
});

test('without a pass there is no connection', async () => {
  const none = new Net(`http://127.0.0.1:${(server.address() as AddressInfo).port}/no/coderev=bad/`);
  asked.length = 0;
  const id = none.open('kmr-game', 1);
  await until(() => none.state(id) !== CONNECTING);
  assert.equal(none.state(id), NO_LINE);
  assert.deepEqual(asked, ['/no/coderev=bad/relay/pass']);
});

test('given up before the pass is there, nothing is opened', async () => {
  const net = new Net(site);
  asked.length = 0;
  net.close(net.open('kmr-game', 1));
  await until(() => asked.length === 1);
  await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(asked, ['/game/relay/pass']);
});

test('a connection on which nothing comes any more is given up, and what came before is read', async () => {
  const net = new Net(site);
  net.silence = 300;
  const id = net.open('kmr-game', 1);
  const n = sockets.length;
  await until(() => sockets.length === n + 1);
  const socket = sockets.at(-1)!;
  socket.write(frame(1, Buffer.from('connected')));
  await until(() => net.state(id) === OPEN);
  // A word now and then, as from the game's server: it stays
  for (let i = 0; i < 6; i++) {
    socket.write(frame(2, Buffer.from([i])));
    for (let k = 0; k < 10; k++) { await new Promise((ok) => setTimeout(ok, 10)); assert.equal(net.state(id), OPEN); }
  }
  const from = performance.now();
  await until(() => net.state(id) !== OPEN);
  assert.equal(net.state(id), CLOSED);
  assert.ok(performance.now() - from > 150);
  assert.equal(net.read(id, new Uint8Array(64)), 6);
  // The game was not there for a while: that is not the server's silence
  net.silence = 1500;
  const other = net.open('kmr-game', 1);
  await until(() => sockets.length === n + 2);
  sockets.at(-1)!.write(frame(1, Buffer.from('connected')));
  await until(() => net.state(other) === OPEN);
  await new Promise((ok) => setTimeout(ok, 2000));
  assert.equal(net.state(other), OPEN);
  net.close(other);
});

test('a connection the game gives up says nothing more', async () => {
  const net = new Net(site);
  asked.length = 0;
  const id = net.open('kmr-game', 1);
  net.close(id);
  net.send(id, Uint8Array.from([1]));
  assert.equal(net.read(id, new Uint8Array(4)), 0);
  assert.equal(net.unsent(id), 0);
  await until(() => asked.length === 1); // or the next test hears of it
});

test('the master server is asked through the relay, whatever its address', async () => {
  const net = new Net(site);
  asked.length = 0;
  const id = net.get('http://master.example.com/serverquery.php?rev=r1&coderev=r2', false);
  assert.equal(net.got(id), WAITING);
  await until(() => net.got(id) !== WAITING);
  assert.deepEqual(asked, ['/game/relay/master/serverquery.php?rev=r1&coderev=r2']);
  const list = Buffer.from('Bürg,host,1,1,Unix\n');
  assert.equal(net.got(id), list.length);
  assert.deepEqual(Buffer.from(net.take(id)!), list);
  assert.equal(net.got(id), FAILED);
  const news = net.get('announcements.php?lang=ger', true);
  await until(() => net.got(news) !== WAITING);
  assert.equal(Buffer.from(net.take(news)!).toString(), 'Grüße');
});

test('no other page is asked for', () => {
  const net = new Net(site);
  asked.length = 0;
  for (const address of ['http://master.example.com/serveradd.php?name=x', 'http://example.com/', '', '../../secret', 'x/serverquery.php/../../secret'])
    assert.equal(net.got(net.get(address, true)), FAILED);
  assert.equal(asked.length, 0);
});

test('a master server that fails', async () => {
  const net = new Net(site);
  const id = net.get('serverquery.php?coderev=bad', false);
  await until(() => net.got(id) !== WAITING);
  assert.equal(net.got(id), FAILED);
  assert.equal(net.take(id), undefined);
});

test('says whether there is a connection at all', async () => {
  const said: boolean[] = [];
  const before = sockets.length;
  const net = new Net(site, undefined, (on) => said.push(on));
  const [a, b] = [net.open('one', 1), net.open('two', 2)];
  await until(() => sockets.length === before + 2);
  assert.deepEqual(said, [], 'the servers have not answered yet');
  for (const s of sockets.slice(before)) s.write(frame(1, Buffer.from('connected')));
  await until(() => net.state(a) === OPEN && net.state(b) === OPEN);
  net.close(a);
  assert.deepEqual(said, [true]);
  sockets.slice(before).forEach((s) => s.end(closing(1000)));
  await until(() => net.state(b) === CLOSED);
  assert.deepEqual(said, [true, false]);
});
