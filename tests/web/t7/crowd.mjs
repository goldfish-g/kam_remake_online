// How many can play at once (Docs/WebPort/trials/T8.md): made-up players fill the rooms of the game server through the
// site and the relay and send each other what a game sends, a message for every tenth of a second, twice as long as
// one of a real game. Written down for 1, 2, 4, 8 and 16 rooms of 12: how long a message takes from one player to
// another, and what site, relay and game server take of processor and memory. Then what each refuses, and whom a ban
// from a room meets.
//
// Usage: crowd.mjs [seconds for each; 0: only the ban] [players in a room]
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { OUT, load, processes, serve, sleep, until } from './lib.mjs';
import { start } from './players.mjs';

const [seconds = '20', each = '12'] = process.argv.slice(2);
let failures = 0;
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${what}${more === undefined ? '' : ` (${typeof more === 'string' ? more.trim() : JSON.stringify(more)})`}`);
};
await mkdir(OUT, { recursive: true });
process.env.KMR_RELAYED = '1'; // the server takes the relay's word for who comes
const server = start('/with/server/KaM_DedicatedServer', [], '/with/server');
const begin = (...more) => start('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Browser games=127.0.0.1:56789', '-tell', '-proxies', '1', ...more]);
let relay = begin('-connections', '1000');
process.env.RELAY = '127.0.0.1:8090';
const site = await serve();
const health = () => fetch('http://127.0.0.1:8080/relay/health').then((r) => r.text(), (e) => e.message);

// src/net/KM_NetTypes.pas: the places of these in TKMNetMessageKind, and the addresses that mean more than one player
const JOIN = 10, REFUSED = 2, INDEX = 4, JOINED = 11, BAN = 14, KICKED = 17, PING = 23, PONG = 24, COMMANDS = 46;
const OTHERS = -1, SERVER = -4;
const REVISION = 16441;
let late = [];

/** A player who does nothing but play. `room`: its number, or -1 for the first free one; `browser`: what it calls itself. */
async function come(room, browser = 'a browser') {
  const pass = await (await fetch('http://127.0.0.1:8080/relay/pass')).text();
  const socket = new WebSocket(`ws://127.0.0.1:8080/play?pass=${pass}&host=127.0.0.1&port=56789`, { headers: { origin: 'http://127.0.0.1:8080', 'user-agent': browser } });
  socket.binaryType = 'arraybuffer';
  const p = { index: 0, joined: false, refused: '', timer: undefined, leave: () => { clearInterval(p.timer); socket.close(); } };
  const send = (to, kind, data = new Uint8Array(0)) => {
    const b = new DataView(new ArrayBuffer(7 + data.length));
    b.setInt16(0, p.index, true); b.setInt16(2, to, true); b.setUint16(4, 1 + data.length, true); b.setUint8(6, kind);
    new Uint8Array(b.buffer).set(data, 7);
    if (socket.readyState === 1) socket.send(b.buffer);
  };
  let left = new Uint8Array(0);
  socket.addEventListener('close', (e) => { p.refused ||= `closed ${e.code} ${e.reason}`; clearInterval(p.timer); });
  socket.addEventListener('message', (e) => {
    if (typeof e.data === 'string') return;
    const all = new Uint8Array(left.length + e.data.byteLength);
    all.set(left); all.set(new Uint8Array(e.data), left.length);
    const v = new DataView(all.buffer);
    let at = 0;
    // How many messages, then the messages
    for (;;) {
      let end = at + 1, whole = at < all.length;
      for (let i = 0; whole && i < all[at]; i++) { whole = end + 6 <= all.length && end + 6 + v.getUint16(end + 4, true) <= all.length; if (whole) end += 6 + v.getUint16(end + 4, true); }
      if (!whole) break;
      for (let m = at + 1; m < end; m += 6 + v.getUint16(m + 4, true)) {
        const kind = v.getUint8(m + 6);
        if (kind === INDEX) { p.index = v.getInt16(m + 7, true); const d = new DataView(new ArrayBuffer(6)); d.setInt32(0, room, true); d.setUint16(4, REVISION, true); send(SERVER, JOIN, new Uint8Array(d.buffer)); }
        if (kind === JOINED) p.joined = true;
        if (kind === REFUSED) p.refused ||= 'refused by the server';
        if (kind === KICKED) p.refused ||= 'kicked by the server';
        if (kind === PING) send(SERVER, PONG);
        if (kind === COMMANDS) late.push(performance.now() - v.getFloat64(m + 7, true));
      }
      at = end;
    }
    left = all.slice(at);
  });
  p.play = () => { p.timer = setInterval(() => { const d = new Uint8Array(24); new DataView(d.buffer).setFloat64(0, performance.now(), true); send(OTHERS, COMMANDS, d); }, 100); };
  p.ban = (other) => { const d = new DataView(new ArrayBuffer(2)); d.setInt16(0, other.index, true); send(SERVER, BAN, new Uint8Array(d.buffer)); };
  await until(() => p.joined || p.refused, 15000, 5);
  return p;
}

const spent = (pid) => {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return { cpu: (+stat[11] + +stat[12]) / 100, mb: +/^Rss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))[1] / 1024 };
};
const all = () => ({ site: spent(processes(/server\.ts/)[0].pid), relay: spent(relay.child.pid), server: spent(server.child.pid) });
const rooms = [];
await sleep(1000);
{
  const host = await come(-1, 'a laptop'), bad = await come(0, 'a phone'), good = await come(0, 'another phone');
  check('three are in a room', host.joined && bad.joined && good.joined, [host, bad, good].map((p) => p.refused));
  host.ban(bad);
  await until(() => bad.refused, 5000, 5);
  const again = await come(0, 'a phone'), later = await come(0, 'a tablet'), elsewhere = await come(-1, 'a phone');
  check('whom the host bans is out, and does not come back', !!bad.refused && !again.joined && !!again.refused, [bad.refused, again.refused]);
  check('the others stay, somebody else comes in, and another room is open', !host.refused && !good.refused && later.joined && elsewhere.joined, [host, good, later, elsewhere].map((p) => p.refused));
  for (const p of [host, bad, good, again, later, elsewhere]) p.leave();
  check('they are gone', await until(async () => /^ok 0/.test(await health()), 30000, 500), await health());
  const back = await come(-1, 'a phone');
  check('an empty room forgets', back.joined, back.refused);
  back.leave();
  await until(async () => /^ok 0/.test(await health()), 30000, 500);
}
for (const many of +seconds ? [1, 2, 4, 8, 16] : []) {
  while (rooms.length < many) {
    const r = [];
    for (let i = 0; i < +each; i++) r.push(await come(i ? rooms.length : -1));
    r.forEach((p, i) => setTimeout(p.play, i * 8)); // not all in the same moment
    rooms.push(r);
  }
  await sleep(3000);
  const before = all(), from = performance.now();
  late = [];
  await sleep(+seconds * 1000);
  const now = all(), over = (performance.now() - from) / 1000, sorted = late.toSorted((a, b) => a - b), at = (q) => sorted[Math.floor(sorted.length * q)]?.toFixed(1);
  const players = rooms.flat(), out = players.filter((p) => p.refused).length;
  check(`${many} rooms, ${players.length} players: ${Math.round(late.length / over)} messages a second of ${players.length * 10 * (+each - 1)}; on the way ${at(0.5)} ms in the middle, 99 % under ${at(0.99)}, longest ${sorted.at(-1)?.toFixed(0)}`,
    !out && +at(0.99) < 200 && late.length / over > players.length * 9.5 * (+each - 1), players.find((p) => p.refused)?.refused);
  console.log(`       ${Object.keys(now).map((k) => `${k} ${now[k].mb.toFixed(1)} MB, ${((now[k].cpu - before[k].cpu) / over * 100).toFixed(1)} % of a processor`).join('; ')}; load ${await load()}`);
}
if (!+seconds) {
  await site.stop(); relay.child.kill(); server.child.kill();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}
const more = await come(-1);
console.log(`       a room more: ${more.joined ? 'there is one' : more.refused}`);
for (const p of [...rooms.flat(), more]) p.leave();
check('all are gone', await until(async () => /^ok 0/.test(await health()), 30000, 500), await health());
// As the relay runs: 64 connections for one address
relay.child.kill();
await sleep(500);
relay = begin();
await until(async () => /^ok/.test(await health()), 10000, 200);
const crowd = [];
while (crowd.length < 70 && !crowd.at(-1)?.refused) crowd.push(await come(-1 + Math.min(1, crowd.length)));
console.log(`       from one address: ${crowd.filter((p) => p.joined && !p.refused).length} are in, then: ${crowd.at(-1).refused || 'no end'}`);
for (const p of crowd) p.leave();
console.log(server.said.filter((l) => /warn|error|timed/i.test(l)).slice(0, 5).map((l) => `  server: ${l.slice(0, 200)}`).join('\n'));
await site.stop(); relay.child.kill(); server.child.kill();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
