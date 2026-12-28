// Serves the T3 speed test page and the game's site (tools/web.sh start), and stores the results
// browsers send back: each T3 result in a file of its own; the game's counters (web/shell/stats.ts)
// in one file for each visit, replaced as the visit goes on. A WebSocket on /echo gets back what it
// sends (trial T7 item a: does a hidden page keep its connection?).
// With RELAY=<host:port> the page reaches the relay (services/relay): at /relay/ the list of servers, at /play the
// connections to them, for which each needs a pass (below).
// Usage: node server.ts <web root> <port> <reports directory>
// A file with a .br or .gz copy next to it is sent compressed to browsers that accept that: brotli
// only over HTTPS (or to localhost), gzip everywhere.
import { createServer, request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { Socket } from 'node:net';
import { readFile, readdir, rename, rm, writeFile, mkdir, access, stat } from 'node:fs/promises';
import { join, extname, relative as within, resolve, sep } from 'node:path';

const root = resolve(process.argv[2]);
const port = Number(process.argv[3] ?? 8080);
const reports = resolve(process.argv[4] ?? 'reports');
const relay = process.env.RELAY;
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.tar': 'application/x-tar',
};
let counter = 0;
let parts = 0;

// A visit's report is named <kind>-<date>-<time>-<letters>
const stampOf = (name: string) => name.replace(/^[a-z]+-/, '');
const exists = (path: string) => access(path).then(() => true, () => false);

// A file is known by its contents, not by its date: an update writes every file anew, and only what
// is really new should travel again. Worked out once for each state of a file
const known = new Map<string, { state: string; hash: string }>();
async function hashOf(path: string): Promise<string> {
  const info = await stat(path);
  const state = `${info.size}-${info.mtimeMs}-${info.ino}`;
  const before = known.get(path);
  if (before?.state === state) return before.hash;
  const hash = createHash('sha256').update(await readFile(path)).digest('base64url').slice(0, 22);
  known.set(path, { state, hash });
  return hash;
}

// Safari sends no password with a WebSocket. So a proxy that asks for one leaves /play open (services/relay/README.md),
// and whoever comes there has to bring a pass. The page gets it at /relay/pass, behind the password, right before it
// connects. It is good for one connection within a minute
const PASS_MS = Number(process.env.PASS_MS ?? 60_000);
const PASSES = 1000; // at once; then the oldest make room
const passes = new Map<string, number>(); // until when, the oldest first
function newPass(): string {
  const now = performance.now();
  for (const [old, until] of passes) {
    if (until > now && passes.size < PASSES) break;
    passes.delete(old);
  }
  const pass = randomBytes(32).toString('base64url');
  passes.set(pass, now + PASS_MS);
  return pass;
}
/** Whether this connection may be made: with a pass, which is used up by it, and from a page of this site. */
function admitted(req: IncomingMessage, asked: URLSearchParams): boolean {
  const pass = asked.get('pass') ?? '';
  const until = passes.get(pass);
  passes.delete(pass);
  return until !== undefined && until > performance.now() && req.method === 'GET' && !!req.headers.host
    && URL.parse(req.headers.origin ?? '')?.host === req.headers.host;
}
// Anybody can knock there: all get the same short answer, and the log a line a minute
let refusals = 0;
function refuse(socket: Socket): void {
  if (refusals++ === 0) setTimeout(() => { console.log(`PLAY refused ${refusals} in a minute`); refusals = 0; }, 60_000).unref();
  socket.on('error', () => {});
  socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n', () => socket.destroy());
}

/** The same request to the relay, which learns for whom it is: every proxy adds the address it saw. */
function toRelay(req: IncomingMessage, path: string) {
  const seen = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
  const [host, port] = relay!.split(':');
  // The password before the site is nothing the relay needs to know
  const { authorization: _, ...headers } = req.headers;
  return request({ host, port, method: req.method, path, headers: { ...headers, 'x-forwarded-for': seen } });
}

const server = createServer(async (req, res) => {
  if (relay && req.method === 'GET' && req.url === '/relay/pass') {
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(newPass());
    return;
  }
  if (relay && req.method === 'GET' && /^\/relay\/(health$|master\/)/.test(req.url!)) {
    const on = toRelay(req, req.url!.slice('/relay'.length));
    on.on('response', (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    on.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    on.end();
    return;
  }
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // Asked before anything is counted (web/shell/soundlog.ts): reports are kept here
    if (req.method === 'GET' && url.pathname === '/report') {
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/report') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) throw new Error('report too large');
        chunks.push(chunk);
      }
      const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      await mkdir(reports, { recursive: true });
      if (typeof report.session === 'string') {
        // The server may be reachable from outside: small reports only, and the oldest make room
        if (!/^[a-z0-9-]{1,60}$/.test(report.session) || size > 1024 * 1024) throw new Error('bad report');
        const kept = (await readdir(reports)).filter((n) => !n.startsWith('report-')).sort((a, b) => stampOf(a).localeCompare(stampOf(b)));
        for (const old of kept.slice(0, Math.max(0, kept.length - 500))) await rm(join(reports, old));
        // Put in place whole, so that nobody reads half a report; two of one visit can come at once
        const part = join(reports, `${report.session}.${++parts}.part`);
        await writeFile(part, JSON.stringify(report));
        await rename(part, join(reports, `${report.session}.json`));
        console.log(`REPORT ${report.session} | ${report.minutes} min | ${report.renderer} | ${report.device?.userAgent}`);
        res.writeHead(204).end();
        return;
      }
      if (counter >= 500) throw new Error('enough reports');
      const file = join(reports, `report-${String(++counter).padStart(3, '0')}.json`);
      await writeFile(file, JSON.stringify(report));
      const timing = report.result?.stderr?.find((l: string) => l.includes('timing:')) ?? report.error;
      console.log(`REPORT ${file} | ${report.scenario} | ${report.userAgent} | hidden=${report.hiddenDuringRun} | ${timing}`);
      res.writeHead(204).end();
      return;
    }
    // The controls for fingers were on trial there; who kept the address comes to the game
    if (/^\/touch(\/|$)/.test(url.pathname)) {
      res.writeHead(302, { location: `/${url.search}`, 'cache-control': 'no-cache' }).end();
      return;
    }
    // A folder is its page: a second site can stand in one, for trials
    const relative = decodeURIComponent(url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname);
    const file = resolve(join(root, relative));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    // Typed without the slash at its end, a folder leads to its page
    if (!url.pathname.endsWith('/') && (await stat(file).then((s) => s.isDirectory(), () => false))) {
      const folder = within(root, file).split(sep).map(encodeURIComponent).join('/');
      res.writeHead(302, { location: `/${folder}/${url.search}`, 'cache-control': 'no-cache' }).end();
      return;
    }
    // Kept by the browser but checked on every use: an unchanged file answers 304 (the game's site,
    // Docs/WebPort/DESIGN.md 7, fetches its packs past the browser's cache and keeps them itself)
    // What the site names by its hash never changes
    const named = /^(?:\/trial)?\/(?:assets|open)\/[0-9a-f]{64}$/.test(relative);
    const accepted = String(req.headers['accept-encoding'] ?? '');
    let encoding = '';
    for (const [name, end] of [['br', '.br'], ['gzip', '.gz']])
      if (!encoding && new RegExp(`\\b${name}\\b`).test(accepted) && (await exists(file + end))) encoding = name;
    const sent = encoding === 'br' ? `${file}.br` : encoding ? `${file}.gz` : file;
    const etag = `"${await hashOf(sent)}"`;
    const headers: Record<string, string> = {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'cache-control': named ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag,
      vary: 'accept-encoding',
    };
    if (encoding) headers['content-encoding'] = encoding;
    if (req.headers['if-none-match'] === etag) {
      console.log(`GET ${url.pathname} ${req.socket.remoteAddress} 304 0`);
      res.writeHead(304, headers).end();
      return;
    }
    // Part of a file (web/worker/later.ts)
    const range = named && /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range) {
      const whole = await readFile(file);
      const from = Number(range[1]);
      const part = whole.subarray(from, range[2] ? Number(range[2]) + 1 : undefined);
      if (part.length > 0) {
        console.log(`GET ${url.pathname} ${req.socket.remoteAddress} 206 ${part.length}`);
        delete headers['content-encoding'];
        res.writeHead(206, { ...headers, etag: `"${await hashOf(file)}"`, 'content-range': `bytes ${from}-${from + part.length - 1}/${whole.length}` }).end(part);
        return;
      }
    }
    const body = await readFile(sent);
    console.log(`GET ${url.pathname} ${req.socket.remoteAddress} 200 ${body.length}`);
    res.writeHead(200, headers).end(body);
  } catch (e) {
    if (req.method === 'POST') console.log(`${req.method} ${req.url} failed: ${e}`);
    res.writeHead((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500).end();
  }
});

// WebSocket frames as RFC 6455 has them: short text messages come back, pings are answered, and a
// close is confirmed. Nothing the echo check does not send (long or split messages) is handled
server.on('upgrade', (req, socket: Socket, head: Buffer) => {
  if (relay && /^\/play(\?|$)/.test(req.url!)) {
    const asked = new URLSearchParams(req.url!.slice('/play?'.length));
    if (!admitted(req, asked)) return refuse(socket);
    asked.delete('pass');
    const on = toRelay(req, `/connect?${asked}`);
    const end = () => { socket.destroy(); on.destroy(); };
    socket.on('error', end);
    on.on('error', end);
    on.on('response', end); // no WebSocket: refused
    on.on('upgrade', (r, there: Socket, first: Buffer) => {
      there.on('error', end);
      for (const s of [socket, there]) s.setNoDelay(true);
      const lines = [];
      for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}\r\n`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('')}\r\n`);
      if (first.length) socket.write(first);
      if (head.length) there.write(head);
      socket.pipe(there).pipe(socket);
      socket.on('close', () => there.destroy());
      there.on('close', () => socket.destroy());
    });
    on.end();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (req.url !== '/echo' || !key) return void socket.destroy();
  const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  console.log(`ECHO open ${socket.remoteAddress}`);
  let waiting = Buffer.alloc(0);
  socket.on('data', (d) => {
    waiting = Buffer.concat([waiting, d]);
    while (waiting.length >= 6) {
      const size = waiting[1] & 127;
      if (size > 125) return void socket.destroy();
      if (waiting.length < 6 + size) return;
      const opcode = waiting[0] & 15;
      const text = waiting.subarray(6, 6 + size).map((b, i) => b ^ waiting[2 + (i % 4)]);
      waiting = waiting.subarray(6 + size);
      socket.write(Buffer.concat([Buffer.from([0x80 | (opcode === 9 ? 10 : opcode), size]), text]));
      if (opcode === 8) socket.end();
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => console.log(`ECHO closed ${socket.remoteAddress}`));
});

server.listen(port, '0.0.0.0', () => console.log(`serving ${root} on port ${port}`));
