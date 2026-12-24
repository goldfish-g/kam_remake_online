// Decodes the game's MP2 music off the page's main thread (work package P6.3): the page handles
// input and plays sounds, and a second of music takes a few milliseconds to decode, more on a
// phone. The music player (music.ts) opens a track here and asks for it a chunk at a time.
//   { id, op: 'open', bytes }      a track
//   { id, op: 'chunk', frames }    the next frames: answered { id, left, right, sampleRate, done }
//   { id, op: 'close' }
import { Mp2Decoder, FRAME_SAMPLES } from './mp2.ts';

const decoders = new Map<number, Mp2Decoder>();

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data;
  if (m.op === 'open') decoders.set(m.id, new Mp2Decoder(m.bytes));
  else if (m.op === 'close') decoders.delete(m.id);
  else if (m.op === 'chunk') {
    const dec = decoders.get(m.id);
    if (!dec) return;
    const left = new Float32Array(FRAME_SAMPLES * m.frames);
    const right = new Float32Array(FRAME_SAMPLES * m.frames);
    const l = new Float32Array(FRAME_SAMPLES);
    const r = new Float32Array(FRAME_SAMPLES);
    let frames = 0;
    while (frames < m.frames && dec.next(l, r)) {
      left.set(l, frames * FRAME_SAMPLES);
      right.set(r, frames * FRAME_SAMPLES);
      frames++;
    }
    const n = frames * FRAME_SAMPLES;
    const outL = left.slice(0, n);
    const outR = right.slice(0, n);
    (self as unknown as Worker).postMessage({ id: m.id, left: outL, right: outR, sampleRate: dec.sampleRate, done: frames < m.frames },
      [outL.buffer, outR.buffer]);
  }
};
