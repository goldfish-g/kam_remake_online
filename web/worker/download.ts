// Downloads beside the game (Docs/WebPort/DESIGN.md 7.2). The packs that come while the game runs
// (later.ts) were read by the game's own thread, and a browser hands over what arrives before it asks for
// the next picture: with a quick line, holes of 60 to 90 ms, one after another, for as long as it took.
// So a thread of its own fetches, unpacks, checks and stores them (download-worker.ts).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { Asked, Said } from './download-worker.ts';

/** What `fetch` answers, as far as later.ts needs it. */
export interface Answer {
  ok: boolean;
  status: number;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } } | null;
  /** Once all is read: the file's hash and a blob of it, if whoever fetched it knows them. */
  whole?(): { sha256: string; blob: Blob } | undefined;
}
export type Get = (url: URL, options: { cache?: RequestCache; signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Answer>;

/** Something that answers as download-worker.ts does; for tests. */
export interface Helper {
  postMessage(m: Asked | { id: number; stop: true }): void;
  onmessage: ((e: { data: Said }) => void) | null;
  onerror: ((e: any) => void) | null;
  terminate?(): void;
}

/** `fetch` in a thread of its own; on this one where the browser does not let it have any. */
export function beside(
  start: () => Helper = () => new Worker(new URL('download-worker.js', import.meta.url), { type: 'module' }) as Helper,
  otherwise: Get = fetch as Get,
): Get & { close(): void } {
  let helper: Helper | undefined;
  let gone = false;
  let next = 0;
  const waiting = new Map<number, (m: Said) => void>();
  const failed = (text: string) => {
    gone = true;
    for (const [id, take] of [...waiting]) take({ id, error: text });
  };
  const get: Get = (url, options) => {
    if (!helper && !gone) {
      try {
        helper = start();
        helper.onmessage = (e) => waiting.get(e.data.id)?.(e.data);
        helper.onerror = () => failed('the thread for downloads has failed');
      } catch {
        gone = true;
      }
    }
    if (gone) return otherwise(url, options);
    return new Promise((ok, no) => {
      const id = ++next;
      const said: Said[] = []; // what has not been read yet
      let status = 0;
      let whole: ReturnType<NonNullable<Answer['whole']>>;
      let woken = () => {};
      const read = async (): Promise<{ done: boolean; value?: Uint8Array }> => {
        for (;;) {
          const m = said.shift();
          if (!m) await new Promise<void>((come) => { woken = come; });
          else if ('error' in m) throw new Error(m.error);
          else if ('piece' in m) return { done: false, value: m.piece };
          else if ('end' in m) {
            whole = m.whole;
            return { done: true };
          }
        }
      };
      waiting.set(id, (m) => {
        if ('error' in m || 'end' in m) waiting.delete(id);
        if (!status && 'error' in m) return no(new Error(m.error));
        if ('status' in m) {
          status = m.status;
          ok({ status, ok: status >= 200 && status < 300, body: { getReader: () => ({ read }) }, whole: () => whole });
        } else said.push(m);
        woken();
      });
      options.signal?.addEventListener('abort', () => {
        waiting.get(id)?.({ id, error: 'called off' });
        helper?.postMessage({ id, stop: true });
      });
      const from = Number(/^bytes=(\d+)-/.exec(options.headers?.range ?? '')?.[1] ?? 0);
      helper!.postMessage({ id, url: url.href, from, headers: options.headers });
    });
  };
  // The thread keeps hold of the last file
  return Object.assign(get, { close: () => { helper?.terminate?.(); helper = undefined; } });
}
