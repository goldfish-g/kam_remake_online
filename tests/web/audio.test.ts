// Samples from the game's OpenAL formats to Web Audio's floats (web/shell/audio.ts, work package
// P6.1), how loud OpenAL would play a source, and OGG sounds still being decoded (P6.2). Run by
// tools/web.sh test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine, bent, levelOf, toChannels } from '../../web/shell/audio.ts';
import type { PlayOp } from '../../web/shell/audio.ts';

const near = (a: Float32Array, b: number[]) => {
  assert.equal(a.length, b.length);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `sample ${i}: ${v}, want ${b[i]}`));
};

test('mono 8-bit is unsigned around 128', () => {
  const [c] = toChannels(0x1100, new Uint8Array([0, 128, 255, 64]));
  near(c, [-1, 0, 127 / 128, -0.5]);
});

test('mono 16-bit is signed little-endian', () => {
  const [c] = toChannels(0x1101, new Uint8Array([0x00, 0x80, 0x00, 0x00, 0xff, 0x7f, 0x00, 0x40]));
  near(c, [-1, 0, 32767 / 32768, 0.5]);
});

test('stereo 8-bit interleaves left and right', () => {
  const [l, r] = toChannels(0x1102, new Uint8Array([0, 255, 128, 64]));
  near(l, [-1, 0]);
  near(r, [127 / 128, -0.5]);
});

test('stereo 16-bit interleaves, and a trailing partial frame is dropped', () => {
  const [l, r] = toChannels(0x1103, new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0x01]));
  near(l, [0.5]);
  near(r, [-0.5]);
});

const play = (o: Partial<PlayOp> = {}): PlayOp => ({
  op: 'play', source: 1, buffer: 1, gain: 1, x: 0, y: 0, z: 0, ref: 4, max: 32, rolloff: 1, loop: false, relative: false, sent: 0, ...o,
});
const EAR = { x: 10, y: 10, z: 0 };
const level = (o: Partial<PlayOp>, channels = 1) => +levelOf(play({ x: 10, y: 10, ...o }), channels, EAR).toFixed(4);

test('a placed mono sound fades evenly from its reference to its greatest distance', () => {
  assert.equal(level({ x: 12 }), 1);
  assert.equal(level({ x: 28 }), 0.5);
  assert.equal(level({ x: 42 }), 0);
  assert.equal(level({ x: 90 }), 0);
  assert.equal(level({ x: 28, gain: 0.5 }), 0.25);
});

test('no source plays louder than 1, and the distance counts before that', () => {
  assert.equal(level({ gain: 4 }), 1);
  assert.equal(level({ gain: 4, x: 28 }), 1);
  assert.equal(level({ gain: 4, x: 39 }), 0.4286);
  assert.equal(level({ gain: -1 }), 0);
});

test('a stereo sound has no distance; a mono one at the ear shares its power between the sides', () => {
  assert.equal(level({ x: 90 }, 2), 1);
  assert.equal(level({ relative: true }, 2), 1);
  assert.equal(level({ relative: true, x: 0, y: 0 }), 0.7071);
});

test('the mix bends towards full scale, and only where it is loud', () => {
  assert.deepEqual([0, 0.5, -0.8].map(bent), [0, 0.5, -0.8]);
  assert.ok(bent(0.9) < 0.9 && bent(0.9) > 0.87);
  let last = 0;
  for (let x = 0; x <= 4; x += 0.01) {
    assert.ok(bent(x) >= last && bent(x) <= 1);
    assert.equal(bent(-x), -bent(x));
    last = bent(x);
  }
});

// A stand-in for the browser's audio, whose decoding ends when the test says
function fakeContext() {
  const started: { gain: number; loop: boolean }[] = [];
  const decodes: { done(channels?: number): void; fail(): void }[] = [];
  const node = (extra = {}) => ({ connect: (to: unknown) => to, disconnect() {}, ...extra });
  const param = () => ({ value: 0 });
  let gain = param(); // of the source being started: the engine makes it after the source's node
  const ctx = {
    destination: node(),
    listener: { positionX: param(), positionY: param(), positionZ: param() },
    createGain: () => { gain = { value: 1 }; return node({ gain }); },
    createWaveShaper: () => node(),
    createPanner: () => node({ positionX: param(), positionY: param(), positionZ: param() }),
    createBufferSource: () => {
      const s = { ...node(), loop: false, start() { started.push({ gain: gain.value, loop: s.loop }); }, stop() {} };
      return s;
    },
    decodeAudioData: () => new Promise((resolve, reject) => decodes.push({
      done: (channels = 1) => resolve({ numberOfChannels: channels }),
      fail: () => reject(new Error('EncodingError')),
    })),
  };
  return { ctx: ctx as unknown as BaseAudioContext, started, decodes };
}

function oggEngine() {
  const f = fakeContext();
  const e = new AudioEngine();
  e.attach(f.ctx);
  e.apply({ op: 'encoded', id: 1, data: new Uint8Array([1, 2, 3]) });
  return { ...f, e };
}

test('an OGG sound starts when it is decoded, as it was asked for last', async () => {
  const { e, started, decodes } = oggEngine();
  e.apply(play({ relative: true, loop: true }));
  e.apply(play({ relative: true, source: 2 }));
  e.apply({ op: 'gain', source: 2, gain: 0.5 });
  assert.equal(decodes.length, 1, 'one sound is decoded once');
  assert.equal(started.length, 0);
  decodes[0].done(2);
  await e.settled();
  assert.deepEqual(started.map((s) => s.loop), [true, false]);
  assert.equal(started[1].gain, 0.5);
  e.apply(play({ relative: true, source: 3 }));
  assert.equal(started.length, 3, 'decoded by now: at once');
  assert.equal(decodes.length, 1);
  assert.equal(e.counts.played, 3);
});

test('an OGG sound stopped before it is decoded never starts', async () => {
  const { e, started, decodes } = oggEngine();
  e.apply(play());
  e.apply({ op: 'stop', source: 1 });
  decodes[0].done();
  await e.settled();
  assert.equal(started.length, 0);
});

test('an OGG sound the browser cannot decode is dropped, and said once', async (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  const { e, started, decodes } = oggEngine();
  e.apply(play());
  decodes[0].fail();
  await e.settled();
  e.apply(play());
  assert.equal(started.length, 0);
  assert.equal(decodes.length, 1, 'not tried again');
  assert.equal(warned.mock.callCount(), 1);
  assert.deepEqual([e.counts.dropped, e.counts.undecodable], [2, 1]);
});
