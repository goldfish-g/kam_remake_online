// The game's connections (src/web/net; Docs/WebPort/DESIGN.md 9.1). A page can open no TCP connection, so
// each one is a WebSocket to the relay beside the site, which holds the connection to the game server
// (services/relay). The relay says "connected" once the server has answered; everything after that is
// the server's bytes, and ours. The game asks for what has arrived when it is ready for it.
//
// Before each connection the page asks the site for a pass, which lets it in once: Safari sends no password with a
// WebSocket, so the site cannot ask for one there (tests/bench/web/server.ts). It is the same in every browser.
//
// The master server is asked through the relay as well: of the address the game asks for, only the
// page's name and its question are used, so nothing but the relay is ever spoken to from here.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/** What a connection is doing, as KM_HostNet numbers it. */
export const CONNECTING = 0, OPEN = 1, CLOSED = 2, REFUSED = 3, NO_ANSWER = 4, NO_LINE = 5;
export const WAITING = -1, FAILED = -2;
/** The relay's close codes (services/relay/relay.go). */
const REASONS: Record<number, number> = { 4001: REFUSED, 4002: NO_ANSWER, 4003: NO_LINE };
const PAGES = ['serverquery.php', 'announcements.php', 'maps.php'];
const PATIENCE = 10000;

interface Line {
  socket?: WebSocket; // once the page has its pass
  state: number;
  arrived: Uint8Array[];
  used: number; // of the first of them
  asked: number; // when the game last asked for its state
  quiet: number; // ms without a word from the server, as far as the game was there to hear it
  gone?: () => void;
}

export class Net {
  private readonly relay: URL;
  private readonly lines = new Map<number, Line>();
  private readonly answers = new Map<number, Uint8Array | undefined>(); // undefined: not here yet. One that failed is not in it
  private readonly say: (line: string) => void;
  private readonly online: (on: boolean) => void;
  private on = false;
  private last = 0;
  /**
   * After so many ms without a word a connection is given up, and the game makes another. The game's server says
   * something every second. After an iPhone was locked, the page may have a connection that says it is open and is not.
   */
  silence = 15000;

  /** `say` hears of every connection and every page asked for, with the time it took; `online` whether there is a
   *  connection at all. */
  constructor(site: string | URL, say: (line: string) => void = () => {}, online: (on: boolean) => void = () => {}) {
    this.say = say;
    this.online = online;
    this.relay = new URL('relay/', site);
  }

  open(host: string, port: number): number {
    const id = ++this.last;
    const started = performance.now();
    const tell = (what: string) => this.say(`${host}:${port} (${id}) ${what} after ${Math.round(performance.now() - started)} ms`);
    const line: Line = { state: CONNECTING, arrived: [], used: 0, asked: 0, quiet: 0 };
    this.lines.set(id, line);
    fetch(new URL('pass', this.relay), { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const pass = await r.text();
        if (this.lines.get(id) === line) this.connect(line, { pass, host, port: String(port) }, tell); // not given up meanwhile
      })
      .catch((e) => { line.state = NO_LINE; tell(`gets no pass (${e?.message ?? e})`); });
    return id;
  }

  private connect(line: Line, asked: Record<string, string>, tell: (what: string) => void): void {
    const at = new URL('../play', this.relay);
    at.protocol = at.protocol === 'https:' ? 'wss:' : 'ws:';
    at.search = new URLSearchParams(asked).toString();
    const socket = line.socket = new WebSocket(at);
    socket.binaryType = 'arraybuffer';
    socket.onmessage = ({ data }) => {
      line.quiet = 0;
      if (typeof data === 'string') { line.state = OPEN; tell('is there'); this.count(); }
      else if (data.byteLength > 0) line.arrived.push(new Uint8Array(data));
    };
    socket.onclose = ({ code }) => { line.state = line.state === OPEN ? CLOSED : REASONS[code] ?? NO_LINE; tell(`closed with ${code}`); this.count(); };
    line.gone = () => {
      socket.onmessage = socket.onclose = null;
      socket.close();
      line.state = CLOSED;
      tell('given up: not a word any more');
      this.count();
    };
  }

  /** The game asks this all the time. Time in which it did not, as the page was stopped or it was loading, does not count. */
  state(id: number): number {
    const line = this.lines.get(id);
    if (line?.state === OPEN) {
      const now = performance.now();
      if (line.asked) line.quiet += Math.min(now - line.asked, 1000);
      line.asked = now;
      if (line.quiet > this.silence) line.gone!();
    }
    return line?.state ?? NO_LINE;
  }

  /** `bytes` may be the game's own memory: the browser takes a copy. */
  send(id: number, bytes: Uint8Array<ArrayBuffer>): void {
    const line = this.lines.get(id);
    if (line?.state === OPEN) line.socket!.send(bytes);
  }

  unsent(id: number): number {
    return this.lines.get(id)?.socket?.bufferedAmount ?? 0;
  }

  /** Fills `into` with what has arrived, as far as it goes; returns how many bytes that are. */
  read(id: number, into: Uint8Array): number {
    const line = this.lines.get(id);
    let n = 0;
    while (line && n < into.length && line.arrived.length > 0) {
      const first = line.arrived[0];
      const part = first.subarray(line.used, line.used + into.length - n);
      into.set(part, n);
      n += part.length;
      line.used += part.length;
      if (line.used === first.length) {
        line.arrived.shift();
        line.used = 0;
      }
    }
    return n;
  }

  /** What was sent before still goes out. */
  close(id: number): void {
    const line = this.lines.get(id);
    this.lines.delete(id);
    this.count();
    if (line?.state === CONNECTING) this.say(`(${id}) given up before the server answered`);
    if (!line?.socket) return;
    line.socket.onmessage = line.socket.onclose = null;
    line.socket.close();
  }

  /** Whether somebody may be waiting for the game's word. */
  get busy(): boolean {
    return [...this.lines.values()].some((l) => l.state === CONNECTING || l.state === OPEN);
  }

  private count(): void {
    const on = [...this.lines.values()].some((l) => l.state === OPEN);
    if (on !== this.on) this.online(on);
    this.on = on;
  }

  /** Asks the master server; the answer is UTF-8, whatever it came in. */
  get(address: string, utf8: boolean): number {
    const id = ++this.last;
    const [, page, question] = /([^/?]*)(\?.*)?$/.exec(address)!;
    if (!PAGES.includes(page)) return id;
    this.answers.set(id, undefined);
    const started = performance.now();
    const tell = (what: string) => this.say(`${page} (${id}) ${what} after ${Math.round(performance.now() - started)} ms`);
    fetch(new URL(`master/${page}${question ?? ''}`, this.relay), { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const bytes = new Uint8Array(await r.arrayBuffer());
        tell(`has ${bytes.length} bytes`);
        if (this.answers.has(id)) this.answers.set(id, utf8 ? bytes : new TextEncoder().encode(new TextDecoder('windows-1252').decode(bytes)));
      })
      .catch((e) => { tell(`failed (${e?.message ?? e})`); this.answers.delete(id); });
    return id;
  }

  /** How long the answer is, or WAITING, or FAILED. */
  got(id: number): number {
    return this.answers.has(id) ? this.answers.get(id)?.length ?? WAITING : FAILED;
  }

  take(id: number): Uint8Array | undefined {
    const answer = this.answers.get(id);
    this.answers.delete(id);
    return answer;
  }
}

/** The module's "net" imports. `there`: the site has a relay. */
export function netImports(net: Net, there: () => boolean, bytes: (ptr: number, len: number) => Uint8Array<ArrayBuffer>): Record<string, (...a: any[]) => any> {
  const text = (ptr: number, len: number) => new TextDecoder().decode(bytes(ptr, len));
  return {
    net_available: () => (there() ? 1 : 0),
    net_open: (ptr: number, len: number, port: number) => net.open(text(ptr, len), port),
    net_state: (id: number) => net.state(id),
    net_send: (id: number, ptr: number, size: number) => net.send(id, bytes(ptr, size)),
    net_unsent: (id: number) => net.unsent(id),
    net_read: (id: number, ptr: number, most: number) => net.read(id, bytes(ptr, most)),
    net_close: (id: number) => net.close(id),
    net_get: (ptr: number, len: number, utf8: number) => net.get(text(ptr, len), utf8 !== 0),
    net_got: (id: number) => net.got(id),
    net_take: (id: number, ptr: number) => {
      const answer = net.take(id);
      if (answer && ptr) bytes(ptr, answer.length).set(answer);
    },
  };
}
