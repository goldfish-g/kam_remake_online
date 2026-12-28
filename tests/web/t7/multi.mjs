// Two browsers play each other on a server of our own (Docs/WebPort/WORK.md P7.1 to P7.4, trial T8):
// the site, the relay (services/relay) and the game server (services/gameserver) all in this container,
// which has no network. WITH=<dir> holds the programs kmr-relay and server/KaM_DedicatedServer; the
// site has to have been made for a relay (tools/web.sh relay).
//
// The game compares a number of its own between the players at every tick and stops with "Random
// check mismatch" when they differ, so a game that goes on is the same game on both sides.
//
// With AT=<address> they play on the site there instead, relay and game server included; a login it asks for comes
// on standard input, as curl's --config has it (tools/web.sh t7 with AT and LOGIN).
//
// Usage: multi.mjs [parts] [seconds] [browser of the first] [browser of the second]
// The second can be a phone that folds as well: open, closed or turned (Chromium, with fingers); or an iphone, an
// iphone-turned or an ipad (WebKit, with fingers). WebKit runs the game in the page instead of a worker (inframe.mjs).
//   delay    no game: how long a small message takes there and back, straight and through site and relay
//   play     both give orders and play for that many seconds
//   drop     the second loses the connection for six seconds and finds back into the game
//   locked   the second one's browser is stopped with everything in it for 15 seconds, then for 60, as an iPhone does
//            when it is locked or another app is opened; they have to have different browsers
//   lockedhost  the same with the first one, who has made the room
//   signal   the second, on a phone, shows the other a place on the map; only allies see it, so both are in one team
//   windows  the second opens the windows for chat and allies, types with the page's keyboard
//   screen   a phone's screen stays on in the room and in the game (a browser without a window never does that)
//   over     the second, on a phone, leaves the game: what it is shown then, and what the first
//   again    ... and the first, on a PC, too; they meet in a new room and play again
//   keyboard a room with a password, and the talk in it, while a phone's keyboard lies over the lower part of the
//            screen: a stand-in of about its size, as browsers here have none
//   pictures the way into a game as both see it, sharper on a phone; either may be on one. Without "signal" and the
//            like it ends before the game
//   keep     at the end what each browser keeps of the game's own saves goes into <out>/<name>/SavesMP
//   saved    both have such saves (WITH=<dir with saves/Anna and saves/Bert>, each with SavesMP), choose the last of
//            them in the room, and play on
//   mixed    the second has the version before (WITH=<dir with site-before>), as somebody whose page was open while a new
//            one went live; both have the same revision number, so the game lets them play together
//            With "folder" the page of before stops at that map, as it does not make its folder: the second loads it
//            anew there, has the new site from then on, and comes back into the room
//   map      they play a map of the first one's own, which the second gets from them
//   battle   ... on which soldiers of both meet beside the first one's town every half a minute, and fight
//   folder   ... with that script in a folder of the map (Scripts/), as four of the game's own maps have it
//   moves    the first looks around on the map all the time, which moves all that is heard
//   hidden   the second looks at another tab for that many seconds, in a browser nothing keeps awake
//   saver    ... that is saving power and hears no sound of the game: Chromium freezes such a tab after five minutes
//   nolock   ... and the page's lock, which is to prevent that, does nothing: the first has to stall then
//   sound    what the first's browser gives to the sound device is recorded and looked through (ears.mjs), for a
//            device at 48 kHz; sound44: at 44.1. With one of these the first has a harder time:
//   slow4    its page's thread is four times as slow
//   stalls   its page's thread stands still for a while now and then
//   uneven   its line to the server is slow, and stands still for up to three seconds now and then
//   first5   the second is here for the first time, on a line of 5 Mbit/s, and joins while most of the game is still
//            to come; firsthost5: the first one, who makes the room
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
// @ts-ignore the site has it
import { writeZip } from '/w/site/worker/zip.js';
import { Ears, STALLS } from './ears.mjs';
import { OUT, line as lineOf, load, serve, sleep, until } from './lib.mjs';
import { company, start as startNoted } from './players.mjs';

const [parts = 'play,drop', seconds = '60', first = 'chromium', second = 'chromium'] = process.argv.slice(2);
let failures = 0;
const from = Date.now();
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more === undefined ? '' : ` (${typeof more === 'string' ? more.trim() : JSON.stringify(more)})`}`);
  return ok;
};
await mkdir(OUT, { recursive: true });

/** What was said, by whom and when. */
const clock = () => ((Date.now() - from) / 1000).toFixed(1).padStart(6);
const diary = [];
const note = (who) => (l) => diary.push(`${clock()} ${who}: ${l.slice(0, 300)}`);
const start = (program, args, cwd) => startNoted(program, args, cwd, note);
if (parts === 'delay') {
  const echo = createServer((s) => { s.setNoDelay(true); s.pipe(s); }).listen(7007, '127.0.0.1');
  const relay = start('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Echo=127.0.0.1:7007']);
  process.env.RELAY = '127.0.0.1:8090';
  const site = await serve();
  const straight = connect(7007, '127.0.0.1').setNoDelay(true);
  await once(straight, 'connect');
  const pass = await (await fetch('http://127.0.0.1:8080/relay/pass')).text();
  const socket = new WebSocket(`ws://127.0.0.1:8080/play?pass=${pass}&host=127.0.0.1&port=7007`, { headers: { origin: 'http://127.0.0.1:8080' } });
  await once(socket, 'message'); // "connected"
  const message = new Uint8Array(60).fill(7);
  const ways = { straight: () => { straight.write(message); return once(straight, 'data'); }, relayed: () => { socket.send(message); return once(socket, 'message'); } };
  for (let round = 0; round < 3; round++) for (const [name, way] of Object.entries(ways)) {
    const times = [];
    for (let i = 0; i < 300; i++) { const t = performance.now(); await way(); times.push(performance.now() - t); await sleep(5); }
    times.sort((x, y) => x - y);
    console.log(`       ${name}: middle ${times[150].toFixed(2)} ms, 95 % under ${times[285].toFixed(2)}, longest ${times[299].toFixed(2)}`);
  }
  socket.close(); straight.destroy(); echo.close(); relay.child.kill();
  await site.stop();
  console.log(`load ${await load()}`);
  process.exit(0);
}
const AT = process.env.AT;
const [, username, password] = (AT && readFileSync(0, 'utf8').match(/user\s*=?\s*"?([^:"\s]+):([^"\n]+)"?/)) || [];
const login = username ? { httpCredentials: { username, password } } : {};
process.env.KMR_RELAYED = '1'; // the server takes the relay's word for who comes (-tell)
const server = AT ? undefined : start('/with/server/KaM_DedicatedServer', [], '/with/server');
const relay = AT ? undefined : start('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Browser games=127.0.0.1:56789', '-tell', '-proxies', '1']);
process.env.RELAY = '127.0.0.1:8090';
const site = AT ? undefined : await serve();
const older = parts.includes('mixed') ? await serve(8084, '/with/site-before') : undefined;
let anew = false; // the second has the new site too
const health = () => fetch(new URL('relay/health', AT ?? 'http://127.0.0.1:8080/'), username ? { headers: { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } } : {}).then((r) => r.text(), (e) => e.message);
check('the relay answers through the site', /^ok/.test(await health()), await health());

// The second player's own line to the site, which can be cut
const lines = new Set();
let cut = false;
const [, slowHost, mbit] = /\bfirst(host)?(\d+)\b/.exec(parts) ?? [];
if (mbit) lineOf(+mbit, 8083, 8080);
createServer((here) => {
  if (cut) return void here.destroy();
  const there = connect(older && !anew ? 8084 : 8080, '127.0.0.1');
  lines.add(here);
  for (const s of [here, there]) { s.setNoDelay(true); s.on('error', () => {}); s.on('close', () => { here.destroy(); there.destroy(); lines.delete(here); }); }
  here.pipe(there).pipe(here);
}).listen(8081, '127.0.0.1');

const listening = /\bsound(44)?\b/.exec(parts);
const ears = listening ? new Ears(listening[1] ? 44100 : 48000, parts.replaceAll(',', '-')) : undefined;
const player = company({ parts, address: AT, login, note, ears });

/** The end of it, early if there is nothing more to see. */
async function finish() {
  await writeFile(`${OUT}/diary.txt`, [...diary, ...(site?.requests ?? []).filter((l) => l.includes('relay')).map((l) => `site: ${l}`)].join('\n'));
  if (server) console.log(server.said.slice(-14).map((l) => `  server: ${l.slice(0, 200)}`).join('\n'));
  if (relay) console.log(relay.said.slice(-14).map((l) => `  relay: ${l.slice(0, 200)}`).join('\n'));
  for (const p of [a, b]) await p.close();
  await site?.stop();
  await older?.stop();
  relay?.child.kill();
  server?.child.kill();
  if (ears?.said && !ears.later) {
    const heard = await ears.judge(parts.replaceAll(',', '-'));
    check('the music is followed to the end', heard.heard.followed > 20 * 0.8 * heard.seconds);
    check('nothing is missing in the sound, and nothing comes twice', heard.holes.length + heard.breaks.length === 0, [heard.holes.length, heard.breaks.length]);
  }
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}

const hiding = parts.includes('hidden');
// The first player's line for "uneven": 60 ms each way, 2 Mbit/s, and every ten seconds or so nothing at all;
// from when both are in the room, as the page itself would take minutes to come through it
let standsUntil = 0, uneven = false;
createServer((here) => {
  const there = connect(8080, '127.0.0.1');
  for (const [from, to] of [[here, there], [there, here]]) {
    let free = 0;
    from.setNoDelay(true); from.on('error', () => {});
    from.on('close', () => setTimeout(() => to.destroy(), Math.max(0, free - Date.now()) + 200)); // once all has arrived
    from.on('data', (d) => {
      if (!uneven) { to.writable && to.write(d); return; }
      const now = Date.now();
      free = Math.max(free, now, standsUntil) + d.length / 250;
      if (free - now > 500) { from.pause(); setTimeout(() => from.resume(), free - now - 400); }
      setTimeout(() => to.writable && to.write(d), free - now + 60);
    });
  }
}).listen(8082, '127.0.0.1');
if (parts.includes('uneven')) setInterval(() => { standsUntil = Date.now() + 500 + Math.random() * 2500; }, 11000);
const SAVED = parts.includes('saved');
/** The saves a player comes with, as the page keeps files (web/worker/idb.ts). */
const bring = async (name) => {
  if (!SAVED) return undefined;
  const files = [];
  for (const f of await readdir(`/with/saves/${name}`, { recursive: true, withFileTypes: true })) if (f.isFile()) {
    const path = `${f.parentPath}/${f.name}`;
    files.push([`/kmr/${path.slice(`/with/saves/${name}/`.length)}`, (await readFile(path)).toString('base64')]);
  }
  return files;
};
const a = await player(first, 'Anna', parts.includes('uneven') ? 8082 : slowHost ? 8083 : 8080, await bring('Anna')), b = await player(hiding ? 'played' : second, 'Bert', mbit && !slowHost ? 8083 : 8081, await bring('Bert'));
// A map of the first one's own: one of the game's under another name, dropped on the page
const ownMap = parts.includes('map') || parts.includes('battle');
const BATTLE = `
procedure OnTick;
var H, X, Y, I, A, B: Integer;
begin
  if States.GameTime mod 300 <> 100 then Exit;
  H := States.ClosestHouse(0, 1, 1, -1);
  if H <= 0 then Exit;
  X := States.HousePositionX(H);
  Y := States.HousePositionY(H);
  for I := 0 to 2 do begin
    A := Actions.GiveGroup(0, 16 + I, X - 6, Y + 5 + I * 3, 2, 8, 4);
    B := Actions.GiveGroup(1, 16 + I, X + 6, Y + 5 + I * 3, 6, 8, 4);
    if (A > 0) and (B > 0) then begin
      Actions.GroupOrderAttackUnit(A, States.GroupMember(B, 0));
      Actions.GroupOrderAttackUnit(B, States.GroupMember(A, 0));
    end;
  end;
end;
`;
if (ownMap) {
  const { packs } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
  const files = [];
  for (const pack of packs) for (const f of pack.files) {
    if (!f.path.startsWith('MapsMP/A New Dawn/')) continue;
    const data = (await readFile(`/w/site/assets/${pack.sha256}`)).subarray(f.offset, f.offset + f.size);
    files.push({ path: f.path.replaceAll('A New Dawn', 'A Field of Ours'), data: new Uint8Array(data) });
  }
  const script = (path, text) => files.push({ path: `MapsMP/A Field of Ours/${path}.script`, data: new TextEncoder().encode(text) });
  if (parts.includes('folder')) { script('A Field of Ours', '{$I Scripts/battle.script}\r\n'); script('Scripts/battle', BATTLE); }
  else if (parts.includes('battle')) script('A Field of Ours', BATTLE);
  const zip = Buffer.from(await (await writeZip(files)).arrayBuffer()).toString('base64');
  await a.evaluate((zip) => {
    DataTransferItem.prototype.webkitGetAsEntry = () => null; // WebKit's cannot be read of a file that is made up
    const d = new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob(zip), (c) => c.charCodeAt(0))], 'map.zip'));
    document.getElementById('game').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, zip);
  check('the first brings in a map of their own', await until(() => a.log.some((l) => l.startsWith('[files] opened')), 20000, 200));
  await a.shot('0-own-map');
  await a.evaluate(() => { for (const x of document.querySelectorAll('.notice button, .question button')) x.click(); });
}
if (parts.includes('pictures')) await Promise.all([a.shot('0-menu'), b.shot('0-menu')]);
for (const p of [a, b]) {
  await p.click(512, 395, 2500); // Multiplayer
  await p.click(753, 85);        // the name
  await p.key('Control+A');
  await p.type(p.name);
  await p.shot('1-servers');
}
/** Types into a line of the menus as each does it: a phone with its keyboard up, which must not cover the line. */
async function into(p, [x, y], bottom, text, picture) {
  if (p.phone && parts.includes('keyboard')) {
    check(`${p.name}: the keyboard is up, and "${text}" goes in above it`, await p.keyboard() && p.clear(bottom)[0], p.clear(bottom));
    await sleep(300);
  }
  await p.click(x, y);
  await p.type(text);
  if (picture) await p.shot(picture);
}
const away = async (p) => { if (p.phone && parts.includes('keyboard')) check(`${p.name}: and down again`, !await p.keyboard()); };
const line = (p) => p.phone ? [300, 277] : [300, 707];
const row = (p, i) => (p.phone ? 366 : 131) + (i - 1) * 23 + 10;
// The first opens the room, the second finds them in it
await a.click(300, 275);
if (parts.includes('pictures')) await a.shot('2-chosen');
await a.click(835, 735, 3000);
if (parts.includes('keyboard')) {
  await a.click(375, 738);                                   // "Room settings"
  const top = a.phone ? 100 : 250;
  await into(a, [562, top + 130], top + 140, 'river', '2-password');
  await away(a);
  await a.click(470, top + 315, 1500);
}
await b.click(470, 735, mbit ? 10000 : 3000); // the list anew, which takes its time on a line that is busy
await b.click(300, 275);
await b.shot('2-chosen');
await b.click(835, 735, 3000);
if (mbit) await until(async () => /^ok 2/.test(await health()), 20000, 500);
if (parts.includes('keyboard')) {
  const top = b.phone ? 100 : 250;
  await into(b, [440, top + 80], top + 90, 'river', '2-asked');
  await away(b);
  await b.click(522, top + 125, 3000);
}
if (!check('both are connected', /^ok 2/.test(await health()), await health())) {
  for (const p of [a, b]) await p.shot('3-not-together');
  await finish();
}
uneven = parts.includes('uneven');
await into(a, line(a), 291, 'Hello Bert');
await a.key('Enter');
await sleep(1500);
if (parts.includes('pictures')) {
  await b.click(...line(b));
  await b.type('Hello Anna');
  await b.key('Enter');
  await sleep(1500);
  await a.shot('3-chat');
}
await b.shot('3-chat');
const LONG = 'Shall we meet at the river, or behind the hills?';
if (parts.includes('keyboard')) {
  await into(b, line(b), 291, LONG);
  await b.key('Enter');
  await sleep(1500);
  await b.shot('3-chat-keyboard');
  await away(b);
  await a.shot('3-chat-keyboard');
  await away(a);
  if (a.phone) {
    // The last place's list opens upwards. It can be opened once those before it are closed: "Closed", "All"
    await a.click(120, row(a, 3)); await a.shot('3-list-first');
    await a.click(205, row(a, 3) + 40);
    await a.click(120, row(a, 12)); await a.shot('3-list-last');
    await a.click(120, row(a, 12));
  }
}
// The first chooses a map; both press the button below. Somebody new has to wait until the first of them are here
if (slowHost) check('maps come while the first is in the room', await until(() => a.log.some((l) => /^\[files\] kept .*MapsMP\/.*\.mi/.test(l)), 120000, 250));
if (SAVED) await a.click(745, 127, 2500);  // "Saved Game"
await a.click(850, 150, 1500); // the list of maps
// A phone's screen stays on with others in the room already (screen.mjs has the rest)
const keptOn = async (where) => { for (const p of [a, b]) if (p.phone && parts.includes('screen')) check(`${p.name}: the phone's screen stays on ${where}`, await p.evaluate(() => (globalThis.kmrScreen ? kmrScreen.on : false)), await p.evaluate(() => globalThis.kmrScreen?.counts)); };
await keptOn('in the room');
await a.click(SAVED ? 500 : 700, SAVED ? 190 : ownMap ? 193 : 210, 2000);
await a.shot('4-map');
if (ownMap) {
  await b.shot('4-map');
  await b.click(860, 178, 1500);  // "Download map"
  if (older && parts.includes('folder')) {
    const stopped = () => b.evaluate(() => /stopped with an error[^]*Reload/.test(document.getElementById('notices').textContent));
    check('the page of before stops there and offers to load it anew', await until(stopped, 30000, 250), b.log.filter((l) => /crashed/.test(l)).at(-1));
    await b.shot('4-stopped');
    anew = true;
    for (const s of lines) s.destroy();
    await b.evaluate(() => { [...document.querySelectorAll('.notice button')].find((x) => x.textContent === 'Reload').click(); });
    await sleep(2000);
    check('it comes as the new one', await until(() => b.evaluate(() => !document.getElementById('status')).catch(() => false), 60000, 250), await b.evaluate(() => document.querySelector('link[rel=code-repository]').href.slice(-40, -31)));
    b.log.length = 0;
    await sleep(1500);
    await b.click(512, 395, 2500);  // Multiplayer, the same room
    await b.click(470, 735, 3000);
    await b.click(300, 275);
    await b.click(835, 735, 3000);
    check('and finds the room again', await until(async () => /^ok 2/.test(await health()), 20000, 500), await health());
    await b.shot('4-again');
    await b.click(860, 178, 1500);
  }
  check('the second gets the map', await until(() => b.log.some((l) => /^\[files\] kept .*MapsDL\/.*\.map\b/.test(l)), 40000, 250));
  if (parts.includes('folder')) check('and its script\'s folder', await until(() => b.log.some((l) => /^\[files\] kept .*MapsDL\/.*\/Scripts\/battle\.script/.test(l)), 10000, 250), b.log.filter((l) => /kept/.test(l)).at(-1));
  await b.shot('4-map-here');
}
if (parts.includes('signal')) for (const [p, i] of [[a, 1], [b, 2]]) {
  await p.click(455, row(p, i), 1200); // the list of teams
  await p.click(430, row(p, i) + 40, 1200);
  await p.shot('4-team');
}
if (mbit && !slowHost) {
  await b.shot('5-to-come');
  check('what every game loads comes while the second is in the room', await until(() => b.log.some((l) => /^\[assets\] (units is here|fetched units)/.test(l)), 120000, 250));
  await sleep(500);
}
await b.click(610, 738, 1500);
await b.shot('5-ready');
if (parts.includes('pictures')) {
  await a.shot('5-ready');
  if (parts === 'pictures') await finish();
}
await a.click(610, 738, 3000);
for (const p of [a, b]) if (!check(`${p.name}: the game has begun`, await until(p.playing, 90000, 250))) await finish();
await sleep(3000);
if (b.phone) b.sized(await b.tell());

/** Both games are where they should be: near each other, and `more` ticks on. */
async function together(what, before = [0, 0], more = 1) {
  const t = await Promise.all([a.tell(), b.tell()]);
  const at = t.map((x) => x?.tick ?? -1);
  check(`${what}: the same game goes on for both`, Math.abs(at[0] - at[1]) < 40 && at.every((x, i) => x >= before[i] + more) && a.playing() && b.playing(), at);
  return at;
}

/** A road, and a house where there is room for it. */
async function orders(p) {
  let t = await p.tell();
  if (p.phone) return void await p.shot('6-phone'); // building with fingers: fingers.mjs
  const [x, y] = t.controls, was = t;
  await p.click(26, 390);                                    // the page for building
  await p.click(x + 9 + 16, y + 124 + 16);                   // roads
  const at = SAVED ? 590 : 500; // the first road is there already in a game that goes on
  await p.pull([590, at], [790, at]);
  // Counted at once: on a busy machine the builders have dug the road by the time the house is there
  const roads = await until(async () => { const { fieldPlans } = await p.tell(); return fieldPlans > was.fieldPlans && fieldPlans; }, 25000, 200);
  let house = false;
  for (const [mx, my] of [[420, 520], [820, 380], [420, 300], [860, 560], [640, 650], [340, 420]]) {
    t = await p.tell();
    if (t.tool === 0) await p.click(26, 390);
    await p.click(x + 9 + 16, y + 164 + 16, 400);            // the first house that can be built
    await p.click(mx, my, 1200);
    t = await p.tell();
    if ((house = t.housePlans > was.housePlans)) break;
  }
  await p.shot('6-orders');
  check(`${p.name} plans a road and a house`, house && !!roads, [roads ?? 0, t.housePlans]);
}

// How long each game takes to answer, all the while: one that stands still is given up by the server after 20 seconds
let watching = true;
const slow = { Anna: [], Bert: [] };
const watch = async (p) => {
  while (watching) {
    const t = Date.now();
    const said = await p.tell(60000).catch(() => undefined);
    if (Date.now() - t > 1500) { note(p.name)(`took ${((Date.now() - t) / 1000).toFixed(1)} s to answer`); slow[p.name].push(`${((t - from) / 1000).toFixed(0)}s: ${((Date.now() - t) / 1000).toFixed(1)} s${said ? `, at ${said.tick}` : ', no answer'}`); }
    await sleep(2000);
  }
};
const watches = [watch(a), watch(b)];
await until(async () => (await a.tell()).tick > 0 && (await b.tell()).tick > 0, 30000, 500); // the first save comes before
let at = await together('at the start');
await keptOn('in the game');
// The second was not there yet for the first line. Either has less than this if one of the two sentences is missing
if (parts.includes('keyboard')) for (const [p, least] of [[a, 140], [b, 100]]) {
  const { said } = await p.tell();
  check(`${p.name} has read what was said in the room`, said >= least, said);
}
if (ears) await ears.start();
const slower = /\bslow(\d+)\b/.exec(parts);
if (slower) await a.slower(+slower[1]);
if (parts.includes('stalls')) await a.evaluate(STALLS, { times: [300, 1000, 2700, 4500], every: 15000 });
if (parts.includes('play')) {
  await Promise.all([orders(a), orders(b)]);
  at = await together('after the orders', at, 30);
  const steps = Math.max(1, Math.round(+seconds / 30));
  if (parts.includes('moves')) (async () => {
    for (let i = 0; watching; i++) { await a.hold(['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'][i % 4], 1200).catch(() => {}); await sleep(1500); }
  })();
  for (let i = 0; i < steps; i++) {
    await sleep(30000);
    if (i % 10 === 9 || i === steps - 1) {
      const now = await together(`after ${(i + 1) * 30} s`, at, 150);
      console.log(`       ${((now[0] - at[0]) / (i % 10 + 1) / 30).toFixed(1)} ticks a second; load ${await load()}; ${(await health()).trim()}`);
      at = now;
    }
  }
}
if (parts.includes('signal')) {
  let t = await b.tell();
  if (check('the phone has a button for signals', !!t.signal, t.signal)) {
    await b.click(...t.signal); t = await b.tell();
    await b.shot('6-signal');
    check('it stays pressed', t.signalling === 1 && t.signals === 0, [t.signalling, t.signals]);
    await b.click(...t.signal); t = await b.tell();
    check('a second tap lets go of it', t.signalling === 0);
    await b.click(...t.signal);
    const [x, y] = [t.size[0] / 2 + 60, t.size[1] / 2 - 40];
    await b.click(x, y, 200);
    // It lasts for a few seconds only
    const seen = await until(async () => { const both = await Promise.all([a.tell(), b.tell()]); return both.every((one) => one.signals === 1) && both; }, 6000, 100);
    check('both see the signal', !!seen, seen && seen.map((one) => one.tick));
    await Promise.all([a.shot('6-signal'), b.shot('6-signal-sent')]);
    t = await b.tell();
    check('and the button is free again', t.signalling === 0);
  }
}
if (parts.includes('pictures') && !a.phone) {
  await a.key('Enter');
  await a.type('Shall we attack together?');
  await a.key('Enter');
  await sleep(1000);
  await a.shot('6-chat');
}
if (parts.includes('windows')) {
  let t = await b.tell();
  const [wide, high] = t.size, { chat, allies } = t, before = (await a.tell()).said;
  const keyboard = () => b.evaluate(() => [getComputedStyle(document.getElementById('touch-bar')).display !== 'none', document.activeElement?.id === 'typed']);
  await b.click(...chat); t = await b.tell();
  let [left, top, right, bottom] = t.window;
  await b.shot('6-chat');
  // A phone's keyboard takes about half of the screen
  check('the chat is on the screen, above the keyboard', right > left && left >= 0 && top >= 0 && right <= wide && bottom - 22 <= Math.max(high * 0.45, 150), [t.window, t.size]);
  check('there is a button for the keyboard', (await keyboard())[0]);
  await b.evaluate(() => { document.getElementById('keyboard').click(); });
  await b.type('Hello Anna'); await b.key('Enter'); await sleep(1500);
  await b.shot('6-chat-said');
  const heard = (await a.tell()).said;
  check('what is typed reaches the other', heard > before + 10, [before, heard]);
  await b.click(left + 32 + 30, bottom - 22 - 14); await b.shot('6-chat-to');
  await b.click(left + 32 + 30, bottom - 22 - 14); // away with the list, or its last line
  await b.click(right - 36, top + 26); t = await b.tell();
  check('the cross closes it, and the keyboard goes', t.window[2] === 0 && String(await keyboard()) === 'false,false', [t.window, await keyboard()]);
  await b.click(...allies); t = await b.tell();
  [left, top, right, bottom] = t.window;
  await b.shot('6-allies');
  check('the players are on the screen', right > left && left >= 0 && top >= 0 && right <= wide && bottom <= high, [t.window, t.size]);
  await b.click(right - 36, top + 26); t = await b.tell();
  check('and the cross closes them', t.window[2] === 0, t.window);
}
if (parts.includes('drop')) {
  cut = true;
  for (const s of lines) s.destroy();
  await sleep(6000);
  const alone = [(await a.tell())?.tick, (await b.tell())?.tick];
  await a.shot('7-alone');
  await b.shot('7-alone');
  check('without the second the first waits', alone[0] < at[0] + 300, [at, alone]);
  cut = false;
  const back = await until(async () => { const t = await b.tell(); return t && t.tick > (alone[1] ?? 0) + 100; }, 90000, 1000);
  await a.shot('8-back');
  await b.shot('8-back');
  if (check('the second finds back', !!back)) at = await together('and then', at, 100);
}
if (parts.includes('locked')) for (const rest of [15, 60]) {
  const [gone, stays, who, other] = parts.includes('lockedhost') ? [a, b, 'the first', 'the second'] : [b, a, 'the second', 'the first'];
  const all = gone.processes();
  const before = [(await gone.tell())?.tick, (await stays.tell())?.tick];
  for (const pid of all) process.kill(pid, 'SIGSTOP');
  await sleep(rest * 1000);
  const alone = (await stays.tell())?.tick;
  await stays.shot(`7-locked-${rest}`);
  check(`${who} is locked for ${rest} s (${all.length} processes); ${other} waits`, all.length > 0 && alone < before[1] + 300, [before, alone]);
  for (const pid of all) process.kill(pid, 'SIGCONT');
  const woke = Date.now();
  const back = await until(async () => { const t = await gone.tell(); return t && t.tick > alone + 50; }, 90000, 1000);
  await a.shot(`8-woken-${rest}`);
  await b.shot(`8-woken-${rest}`);
  if (!check(`${who} finds back after ${rest} s`, !!back, `${((Date.now() - woke) / 1000).toFixed(0)} s later`)) break;
  at = await together('and then', at, 50);
}
if (hiding) {
  const uncover = await b.cover();
  await sleep(2000);
  check('the second looks at another tab', await b.evaluate(() => document.visibilityState) === 'hidden');
  const start = Date.now(), was = (await a.tell()).tick;
  let last = was, slowest = Infinity;
  while (Date.now() - start < +seconds * 1000) {
    await sleep(20000);
    const now = (await a.tell()).tick;
    slowest = Math.min(slowest, (now - last) / 20);
    last = now;
  }
  check('the first plays on at full speed meanwhile', slowest > 9, [slowest, (last - was) / ((Date.now() - start) / 1000)]);
  await uncover();
  await sleep(3000);
  check('and it is seen again', await b.evaluate(() => document.visibilityState) === 'visible');
  at = await together('back at the game', at, 100);
}
/** The results on a phone: laid out for its screen (KM_GUIGameResultsMP.fingers.web.inc), every part of them looked at. */
async function resultsOf(p) {
  await sleep(1500);
  const [w, h] = (await p.tell()).size;
  p.sized({ size: [w, h] });
  check('the results are laid out for fingers', await p.evaluate(() => document.body.classList.contains('results')), [w, h]);
  // As the page places them: statistics, army, economy, wares, by players, by teams
  const columns = w >= 780 ? 6 : w >= 640 ? 3 : 2, top = h < 560 ? 34 : 60;
  const tab = (i) => [w * (i % columns + 0.5) / columns, top + 40 * Math.floor(i / columns) + 10];
  for (const [i, what] of ['figures', 'army', 'economy', 'wares', 'by-players', 'by-teams'].entries()) {
    await p.click(...tab(i), 1000);
    await p.shot(`8-results-${what}`);
  }
  await p.click(...tab(0), 1000);
  await p.click(40, top + 40 * (6 / columns) + 14, 1000); // what had no room, if anything
  await p.shot('8-results-more');
  await p.click(w / 2, h - 28, 2500);                      // back to the rooms
  p.sized();
}

if (parts.includes('over') || parts.includes('again')) {
  const inGame = () => b.evaluate(() => document.body.classList.contains('mission') && !document.body.classList.contains('results'));
  await b.leave();
  check('the second has left', !await inGame() && !b.playing(), [await inGame(), b.playing()]);
  await Promise.all([a.shot('8-left'), b.shot('8-left')]);
  if (b.phone) await resultsOf(b);
  else await b.click(235, 723, 2500);
  await b.shot('8-after');
}
if (parts.includes('again')) {
  await a.shot('8-won');                                     // "You've won!", as nobody else is left
  await a.click(508, 437, 3000);                             // "Victory"
  check('the first has left too', !a.playing());
  await a.click(235, 723, 2500);
  for (const p of [a, b]) { await p.click(235, 723, 3000); await p.shot('A-servers'); } // back to the list of servers
  check('nobody is in a room', await until(async () => /^ok 0/.test(await health()), 15000, 500), await health());
  await a.click(470, 735, 3000); await a.click(300, 275); await a.click(835, 735, 3000);
  await b.click(470, 735, 3000); await b.click(300, 275); await b.click(835, 735, 3000);
  check('both are in a new room', /^ok 2/.test(await health()), await health());
  await a.click(850, 150, 1500); await a.click(700, 210, 2000);
  await b.click(610, 738, 1500); await b.shot('A-ready');
  await a.click(610, 738);
  check('and play again', await until(() => a.playing() && b.playing(), 60000, 250));
  if (b.phone) b.sized(await b.tell());
  await until(async () => (await a.tell()).tick > 50 && (await b.tell()).tick > 50, 45000, 500);
  await together('in the second game', [0, 0], 50);
}
watching = false;
await Promise.race([Promise.all(watches), sleep(5000)]);
if (ears) {
  await ears.stop(a.evaluate);
  console.log(`       effects: ${JSON.stringify(await a.evaluate(() => kmrAudio.engine.stats()))}`);
}
for (const [name, times] of Object.entries(slow)) console.log(`       ${name} took long to answer: ${times.join('; ') || 'never'}`);
if (mbit) check('the server has given nobody up', !server?.said.some((l) => l.includes('timed out')));
await a.shot('9-end');
await b.shot('9-end');
if (parts.includes('keep')) for (const p of [a, b]) {
  const files = await p.evaluate(async () => {
    const db = await new Promise((ok) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); });
    const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return all.filter((r) => r.key.startsWith('/kmr/savesmp/')).map((r) => {
      let text = '';
      for (let i = 0; i < r.data.length; i += 32768) text += String.fromCharCode(...r.data.subarray(i, i + 32768));
      return [r.path, btoa(text)];
    });
  });
  for (const [path, data] of files) {
    const to = `${OUT}/${p.name}/${path.replace(/^\/kmr\//, '')}`;
    await mkdir(to.replace(/\/[^/]*$/, ''), { recursive: true });
    await writeFile(to, Buffer.from(data, 'base64'));
  }
  check(`${p.name}: saves are kept`, files.some(([path]) => path.endsWith('.sav')), files.map(([path]) => path.replace(/.*\//, '')).join(', '));
}
for (const p of [a, b]) {
  // While the connection is cut there are some: Firefox writes down each line it could not open, and the game each pass
  // it did not get, a "NetworkError" there. WebKit writes down that one broke while it was stopped
  const known = parts.includes('drop') ? /establish a connection to the server at ws:|gets no pass/ : parts.includes('locked') ? /WebSocket connection to .* failed/ : /(?!)/;
  const bad = p.log.filter((l) => /PAGE ERROR|mismatch|exception|error|crash/i.test(l) && !known.test(l) && !/was not kept: Error preparing Blob/.test(l)); // a private window of WebKit's
  check(`${p.name}: no errors`, bad.length === 0, bad.slice(0, 3).join(' | '));
}
await finish();
