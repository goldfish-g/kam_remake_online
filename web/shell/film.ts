// The original game's short films (Docs/WebPort/DESIGN.md 8.3), above the game's picture. The game says
// which and when (src/web/KM_Video.web.inc), and goes on when one has ended or could not be shown. A
// press or a key goes to the game as always, which stops the film.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/** What the game's worker says of its film with this number. */
export type FilmOp =
  | { op: 'play'; number: number; url?: string; data?: Blob; volume: number; stretch: boolean }
  | { op: 'stop' | 'pause' | 'resume' | 'back' | 'forward'; number: number };

// A film that does not come, or stands still, for so long is over: the game waits for nothing
export const PATIENCE_MS = 4000;

type Over = (number: number, late: boolean) => void;
/** Where the page mixes its sounds, if a film's is to go there (audio.ts, `shared`). */
type Shared = () => AudioContext | undefined;
let now: { number: number; video: HTMLVideoElement; stop: () => void } | undefined;

/** `over`: the film with this number is over; `late`: because it did not come in time. */
export function film(m: FilmOp, over: Over, shared: Shared = () => undefined): void {
  if (m.op === 'play') return play(m, over, shared);
  if (m.number !== now?.number) return;
  const { video, stop } = now;
  switch (m.op) {
    case 'stop': return stop();
    case 'pause': return video.pause();
    case 'resume': return void video.play().catch(() => {});
    case 'back': video.currentTime = Math.max(0, video.currentTime - 1); break;
    case 'forward': video.currentTime = Math.min(video.duration || 0, video.currentTime + 1);
  }
}

function play(m: FilmOp & { op: 'play' }, over: Over, shared: Shared): void {
  now?.stop();
  const video = document.createElement('video');
  const url = m.data ? URL.createObjectURL(m.data) : m.url!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ctx = shared();
  const sound = ctx?.createMediaElementSource(video);
  sound?.connect(ctx!.destination);
  const stop = () => {
    clearTimeout(timer);
    sound?.disconnect();
    document.removeEventListener('visibilitychange', seen);
    now = undefined;
    video.removeAttribute('src');
    video.load(); // lets go of the file
    video.remove();
    if (m.data) URL.revokeObjectURL(url);
  };
  const end = (late = false) => {
    if (now?.video !== video) return;
    stop();
    over(m.number, late);
  };
  const wait = () => {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => end(true), PATIENCE_MS);
  };
  // Behind another window the film stands still
  let resume = false;
  const seen = () => {
    if (document.hidden) {
      clearTimeout(timer);
      resume = !video.paused;
      video.pause();
    } else if (resume) begin();
  };
  const begin = () => {
    wait();
    video.play().catch((e) => {
      // Before the first press or key a page may show films, but not be heard
      if (e.name !== 'NotAllowedError' || video.muted) throw e;
      video.muted = true;
      return video.play();
    }).catch((e) => { if (e.name !== 'AbortError') end(); });
  };
  now = { number: m.number, video, stop };
  document.addEventListener('visibilitychange', seen);
  video.className = m.stretch ? 'film' : 'film small';
  video.playsInline = true;
  video.disableRemotePlayback = true;
  video.volume = Math.min(1, Math.max(0, m.volume));
  video.onplaying = () => clearTimeout(timer);
  video.onwaiting = wait;
  video.onended = video.onerror = () => end();
  video.src = url;
  document.body.append(video);
  if (document.hidden) resume = true;
  else begin();
}
