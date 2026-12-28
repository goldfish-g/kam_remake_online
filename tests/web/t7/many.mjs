// Three to six browsers in one room (Docs/WebPort/trials/T8.md): a game with battles in which one player is locked for
// 15 seconds, as a phone in a pocket is, and one goes for good. The game stays the same for all who are in it, runs at
// full speed, and goes on for the others. Site, relay and game server are in this container, as for multi.mjs, and what
// each takes of memory, processor and line is written down every minute.
//
// Usage: many.mjs [seconds] [players: kinds as in multi.mjs, separated by commas] [who goes] [pictures a second] [undrawn ones]
//   menu   the last one leaves the game by its menu
//   tab    the last one's browser is closed; the first drops them when the game offers it
//   host   the first one's browser is closed; the second is the host then, and drops them
//   stay   nobody goes
// The pictures are drawn by the processor, so each browser draws five a second unless told otherwise. With the last
// number the draw calls are left out from the game's beginning on, as a graphics card would do them, but for the pictures
// the check takes, and there are so many a second: the game's own work for them is all there.
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
// @ts-ignore the site has it
import { writeZip } from '/w/site/worker/zip.js';
import { OUT, load, serve, sleep, until } from './lib.mjs';
import { company, start as startNoted } from './players.mjs';

const [seconds = '300', kinds = 'chromium,firefox,iphone,closed', goes = 'menu', pictures = '5', undrawn] = process.argv.slice(2);
const NAMES = ['Anna', 'Bert', 'Cleo', 'Dora', 'Emil', 'Fina'];
let failures = 0;
const from = Date.now();
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more === undefined ? '' : ` (${typeof more === 'string' ? more.trim() : JSON.stringify(more)})`}`);
  return ok;
};
await mkdir(OUT, { recursive: true });
const clock = () => ((Date.now() - from) / 1000).toFixed(1).padStart(6);
const diary = [];
const note = (who) => (l) => diary.push(`${clock()} ${who}: ${l.slice(0, 300)}`);

process.env.KMR_RELAYED = '1'; // the server takes the relay's word for who comes (-tell)
const server = startNoted('/with/server/KaM_DedicatedServer', [], '/with/server', note);
const relay = startNoted('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Browser games=127.0.0.1:56789', '-tell', '-proxies', '1'], undefined, note);
process.env.RELAY = '127.0.0.1:8090';
const site = await serve();
const health = () => fetch('http://127.0.0.1:8080/relay/health').then((r) => r.text(), (e) => e.message);
const connected = async (n) => new RegExp(`^ok ${n}\\b`).test(await health());

const player = company({ note, all: true, pictures: +pictures, undrawn: +undrawn || undefined });
const players = [];
for (const [i, kind] of kinds.split(',').entries()) players.push({ ...await player(kind, NAMES[i], 8080), kind });
const [host, ...guests] = players;
let present = players;

/** What a process has used so far: seconds of a processor, MB of memory, KB read and written. */
const spent = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    const io = readFileSync(`/proc/${pid}/io`, 'utf8');
    const memory = +/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))[1];
    return { cpu: (+stat[11] + +stat[12]) / 100, mb: memory / 1024, kb: (+/rchar: (\d+)/.exec(io)[1] + +/wchar: (\d+)/.exec(io)[1]) / 1024 };
  } catch { return { cpu: 0, mb: 0, kb: 0 }; }
};
const together = (pids) => pids.map(spent).reduce((a, b) => ({ cpu: a.cpu + b.cpu, mb: a.mb + b.mb, kb: a.kb + b.kb }), { cpu: 0, mb: 0, kb: 0 });
const container = () => {
  const [all, files] = ['current', 'stat'].map((n) => readFileSync(`/sys/fs/cgroup/memory.${n}`, 'utf8'));
  return Math.round((+all - +/^inactive_file (\d+)/m.exec(files)[1]) / 1048576);
};

async function finish() {
  await writeFile(`${OUT}/diary.txt`, [...diary, ...site.requests.filter((l) => l.includes('relay')).map((l) => `site: ${l}`)].join('\n'));
  await Promise.all(players.map((p) => p.close().catch(() => {})));
  await sleep(1500);
  console.log(server.said.slice(-20).map((l) => `  server: ${l.slice(0, 200)}`).join('\n'));
  console.log(relay.said.slice(-10).map((l) => `  relay: ${l.slice(0, 200)}`).join('\n'));
  await site.stop();
  relay.child.kill();
  server.child.kill();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}

// A map for four with towns, under a name of ours, on which soldiers of all meet every half a minute, two sides at a
// time and with every other one in turn, beside the town of one of them
const MAP = 'Neighborhood Clash', OURS = 'A Field of Ours';
const BATTLES = `
procedure OnTick;
var Here: array of Integer; I, N, Turn, A, B, H, X, Y, K, G1, G2: Integer;
begin
  if States.GameTime mod 300 <> 100 then Exit;
  Turn := States.GameTime div 300;
  N := 0;
  SetLength(Here, 12);
  for I := 0 to 11 do
    if States.PlayerEnabled(I) and not States.PlayerDefeated(I) then begin
      Here[N] := I;
      N := N + 1;
    end;
  if N < 2 then Exit;
  for I := 0 to N div 2 - 1 do begin
    A := Here[(Turn + I * 2) mod N];
    B := Here[(Turn + I * 2 + 1 + (Turn div N) mod (N - 1) * (1 - I)) mod N];
    if A = B then Continue;
    H := States.ClosestHouse(A, 1, 1, -1);
    if H <= 0 then Continue;
    X := States.HousePositionX(H);
    Y := States.HousePositionY(H);
    for K := 0 to 1 do begin
      G1 := Actions.GiveGroup(A, 16 + K, X - 6, Y + 5 + K * 3, 2, 8, 4);
      G2 := Actions.GiveGroup(B, 16 + K, X + 6, Y + 5 + K * 3, 6, 8, 4);
      if (G1 > 0) and (G2 > 0) then begin
        Actions.GroupOrderAttackUnit(G1, States.GroupMember(G2, 0));
        Actions.GroupOrderAttackUnit(G2, States.GroupMember(G1, 0));
      end;
    end;
  end;
end;
`;
const { packs } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
const files = [];
for (const pack of packs) for (const f of pack.files) {
  if (!f.path.startsWith(`MapsMP/${MAP}/`)) continue;
  files.push({ path: f.path.replaceAll(MAP, OURS), data: new Uint8Array((await readFile(`/w/site/assets/${pack.sha256}`)).subarray(f.offset, f.offset + f.size)) });
}
files.push({ path: `MapsMP/${OURS}/${OURS}.script`, data: new TextEncoder().encode(BATTLES) });
await host.evaluate((zip) => {
  DataTransferItem.prototype.webkitGetAsEntry = () => null; // WebKit's cannot be read of a file that is made up
  const d = new DataTransfer();
  d.items.add(new File([Uint8Array.from(atob(zip), (c) => c.charCodeAt(0))], 'map.zip'));
  document.getElementById('game').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
}, Buffer.from(await (await writeZip(files)).arrayBuffer()).toString('base64'));
check('the first brings in the map', await until(() => host.log.some((l) => l.startsWith('[files] opened')), 20000, 200));
await host.evaluate(() => { for (const x of document.querySelectorAll('.notice button, .question button')) x.click(); });

for (const p of players) {
  await p.click(512, 395, 2500);  // Multiplayer
  await p.click(753, 85);         // the name
  await p.key('Control+A');
  await p.type(p.name);
}
for (const [i, p] of players.entries()) {
  if (i) await p.click(470, 735, 3000); // the list anew
  await p.click(300, 275);
  await p.click(835, 735, 3000);
  if (!check(`${p.name} (${p.kind}) is in the room`, await until(() => connected(i + 1), 15000, 500), await health())) { await p.shot('1-not-in'); await finish(); }
}
await host.click(850, 150, 1500);  // the list of maps
await host.click(700, 193, 2000);
for (const p of guests) {
  await p.click(860, 178, 1500);   // "Download map"
  if (!check(`${p.name} gets the map`, await until(() => p.log.some((l) => /kept .*MapsDL|MapsDL.*Field of Ours/.test(l)), 60000, 250))) { await p.shot('2-no-map'); await finish(); }
}
for (const p of guests) await p.click(610, 738, 1500);
await Promise.all([host.shot('3-room'), guests.at(-1).shot('3-room')]);
await host.click(610, 738, 3000);
for (const p of players) if (!check(`${p.name}: the game has begun`, await until(p.playing, 120000, 250))) { await p.shot('3-not-begun'); await finish(); }
await sleep(3000);
for (const p of players) if (p.phone) p.sized(await p.tell());
if (undrawn) for (const p of players) await p.drawn(false);

/** The ticks of all who are in the game: near each other, and `more` on since `before`. */
const ticks = async (who = present) => Promise.all(who.map(async (p) => (await p.tell(60000))?.tick ?? -1));
async function same(what, before, more = 1) {
  const at = await ticks();
  check(`${what}: the same game goes on for ${present.map((p) => p.name).join(', ')}`, Math.max(...at) - Math.min(...at) < 40 && Math.min(...at) >= before + more && present.every((p) => p.playing()), at);
  return Math.min(...at);
}
await until(async () => (await ticks()).every((t) => t > 0), 60000, 500);
const began = Date.now();
let at = await same('at the start', 0);
const passed = () => (Date.now() - began) / 1000;

/** Plays until so many seconds after the start, with a line for every minute. */
let last = { time: Date.now(), tick: at, relay: spent(relay.child.pid), server: spent(server.child.pid) };
const speeds = [];
async function play(until_) {
  while (passed() < until_ - 5) {
    await sleep(Math.min(60, until_ - passed()) * 1000);
    const now = await ticks(), r = spent(relay.child.pid), s = spent(server.child.pid), time = Date.now(), over = (time - last.time) / 1000;
    const speed = (Math.min(...now) - last.tick) / over;
    speeds.push(speed);
    const each = players.map((p) => (present.includes(p) ? `${p.name} ${Math.round(together(p.processes()).mb)}` : '')).filter(Boolean).join(', ');
    console.log(`       ${passed().toFixed(0)} s: tick ${Math.min(...now)}, ${speed.toFixed(2)} a second, ${Math.max(...now) - Math.min(...now)} apart; container ${container()} MB: ${each}; `
      + `relay ${r.mb.toFixed(1)} MB, ${((r.cpu - last.relay.cpu) / over * 100).toFixed(2)} % of a processor, ${((r.kb - last.relay.kb) / over).toFixed(2)} KB/s in and out; `
      + `server ${s.mb.toFixed(1)} MB, ${((s.cpu - last.server.cpu) / over * 100).toFixed(2)} %; load ${await load()}`);
    if (Math.max(...now) - Math.min(...now) >= 40 || !present.every((p) => p.playing())) check('all are in the same game', false, now);
    last = { time, tick: Math.min(...now), relay: r, server: s };
  }
}
const again = async () => { last = { time: Date.now(), tick: Math.min(...await ticks()), relay: spent(relay.child.pid), server: spent(server.child.pid) }; };
await play(+seconds * 0.3);
at = await same('before one is locked', at, 100);

// One is locked for 15 seconds, a phone if there is one: the others wait, and all go on
const locked = present.find((p) => p.kind.startsWith('ip')) ?? present[1], others = present.filter((p) => p !== locked);
{
  const all = locked.processes(), before = Math.max(...await ticks());
  for (const pid of all) try { process.kill(pid, 'SIGSTOP'); } catch { /* it has ended by itself */ }
  await sleep(15000);
  const alone = await ticks(others);
  await others.at(-1).shot('4-waiting');
  check(`${locked.name} is locked for 15 s (${all.length} processes); the others wait`, all.length > 0 && Math.max(...alone) < before + 60, [before, alone]);
  for (const pid of all) try { process.kill(pid, 'SIGCONT'); } catch { /* as above */ }
  const woke = Date.now();
  const back = await until(async () => Math.min(...await ticks()) > Math.max(...alone) + 50, 90000, 1000);
  check(`${locked.name} finds back`, !!back, `${((Date.now() - woke) / 1000).toFixed(0)} s later`);
  at = await same('with all of them', at, 50);
}
await again();
await play(+seconds * 0.6);

// One goes for good
if (goes !== 'stay') {
  const gone = goes === 'host' ? host : present.at(-1), before = Math.max(...await ticks()), left = Date.now();
  present = present.filter((p) => p !== gone);
  if (goes === 'menu') await gone.leave();
  else {
    await gone.close();
    // The host may drop them after 15 seconds of waiting: the first of the others, who is it now if the host has gone
    const decides = present[0];
    await sleep(17000);
    await present[1].shot('5-waiting');
    const waited = await ticks(), { size: [wide, high] } = await decides.tell();
    check('the others wait for them', Math.max(...waited) < before + 60, [before, waited]);
    await decides.shot('5-may-drop');
    await decides.click(wide / 2, high / 2 - 200 + 140 + 55);     // "Drop players"
    await decides.shot('5-asks');
    await decides.click(wide / 2, high / 2 - 200 + 180 + 55);     // the same again, as an answer
  }
  const on = await until(async () => Math.min(...await ticks()) > before + 50, 60000, 500);
  await present.at(-1).shot('5-on');
  check(`${gone.name} is gone for good, and the others play on`, !!on, `${((Date.now() - left) / 1000).toFixed(0)} s later`);
  if (goes === 'menu') await gone.close(); // as a player who has left closes the page, sooner or later
  at = await same('without them', at, 50);
  check(`${present.length} are connected`, await until(() => connected(present.length), 30000, 500), await health());
}
await again();
await play(+seconds);
at = await same('at the end', at, 100);
check('at full speed all the time', Math.min(...speeds) > 9.5, speeds.map((s) => +s.toFixed(1)));
await Promise.all(present.map((p) => p.shot('9-end')));
for (const p of players) {
  // A line breaks while its player is stopped, or for good, and the browsers write that down
  const bad = p.log.filter((l) => /PAGE ERROR|mismatch|exception|error|crash/i.test(l) && !/WebSocket connection to .* failed|establish a connection to the server at ws:/.test(l) && !/was not kept: Error preparing Blob/.test(l));
  check(`${p.name}: no errors`, bad.length === 0, bad.slice(0, 3).join(' | '));
}
await finish();
