// Fetches for the game's thread (download.ts): what arrives goes there in large pieces, and at the end
// what it is altogether, its hash and a blob of it, so that the game's thread has next to nothing to do.
import { Sha256 } from '../wasi/sha256.ts';

export interface Asked { id: number; url: string; from: number; headers?: Record<string, string> }
export type Said =
  | { id: number; status: number }
  | { id: number; piece: Uint8Array }
  | { id: number; end: true; whole?: { sha256: string; blob: Blob } }
  | { id: number; error: string };

const PIECE = 512 * 1024;

// A file that comes in several answers, one after another, is still one
let last: { url: string; size: number; hash: Sha256; parts: Blob[] } | undefined;
const under = new Map<number, AbortController>();

async function fetched({ id, url, from, headers }: Asked): Promise<void> {
  const abort = new AbortController();
  under.set(id, abort);
  const say = (m: Said, transfer: Transferable[] = []) => self.postMessage(m, { transfer });
  try {
    const r = await fetch(url, { cache: 'no-store', signal: abort.signal, headers });
    say({ id, status: r.status });
    if (!r.ok) return say({ id, end: true });
    const at = r.status === 206 ? from : 0;
    if (at === 0 || last?.url !== url || last.size !== at)
      last = at === 0 ? { url, size: 0, hash: new Sha256(), parts: [] } : undefined;
    const reader = r.body!.getReader();
    let held: Uint8Array[] = [], bytes = 0;
    const pass = () => {
      if (bytes === 0) return;
      const piece = new Uint8Array(bytes);
      let n = 0;
      for (const h of held) { piece.set(h, n); n += h.length; }
      held = [];
      bytes = 0;
      if (last) {
        last.hash.update(piece);
        last.parts.push(new Blob([piece]));
        last.size += piece.length;
      }
      say({ id, piece }, [piece.buffer]);
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        held.push(value);
        bytes += value.length;
        if (bytes >= PIECE) pass();
      }
    } finally {
      pass(); // also of what broke off: it goes on from there
    }
    say({ id, end: true, whole: last && { sha256: last.hash.copy().digest(), blob: new Blob(last.parts) } });
  } catch (e) {
    say({ id, error: e instanceof Error ? e.message : String(e) });
  } finally {
    under.delete(id);
  }
}

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data as Asked & { stop?: boolean };
  if (m.stop) under.get(m.id)?.abort();
  else void fetched(m);
};
