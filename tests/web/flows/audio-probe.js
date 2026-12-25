// Run in the page by the check's {"run": "audio-probe"} step (work package P6.1, trial T7 item c):
// renders a tone through the page's own audio engine (kmrAudio.Engine) into an
// OfflineAudioContext and compares what comes out with OpenAL's model as the game sets it up:
// linear clamped distance, reference distance 4, maximum 32, rolloff 1, the listener 24 above
// the map, and never louder than 1. A mono sound is shared by left and right at equal power,
// placed or following the listener, so the two together carry its gain; a stereo sound has
// neither distance nor direction. Measured against OpenAL Soft (DESIGN.md 8.1).
async () => {
  const { Engine } = globalThis.kmrAudio;
  const rate = 22050;
  const frames = Math.floor(rate / 4); // a quarter second of 440 Hz, as AL_FORMAT_MONO16
  const pcm = new Uint8Array(frames * 2);
  const dv = new DataView(pcm.buffer);
  for (let i = 0; i < frames; i++) dv.setInt16(i * 2, Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 16000), true);

  const render = async (setup) => {
    const ctx = new OfflineAudioContext(2, rate / 2, rate);
    const e = new Engine();
    e.attach(ctx);
    e.apply({ op: 'buffer', id: 1, format: 0x1101, freq: rate, data: pcm }, 0);
    setup(e);
    const out = await ctx.startRendering();
    const rms = (c) => { const d = out.getChannelData(c); let s = 0; for (const v of d) s += v * v; return Math.sqrt(s / d.length); };
    const peak = [0, 1].reduce((m, c) => out.getChannelData(c).reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
    return { l: rms(0), r: rms(1), peak, playing: e.stats().maxPlaying };
  };
  const play = (e, source, o = {}) => e.apply({ op: 'play', source, buffer: 1, gain: 1, x: 0, y: 0, z: 0, ref: 4, max: 32,
    rolloff: 1, loop: false, relative: false, sent: 0, ...o }, 0);
  const round = (v) => Math.round(v * 1000) / 1000;

  // The tone following the listener, straight ahead: the measure of the others
  const ref = await render((e) => play(e, 1, { relative: true }));
  const mono = Math.hypot(ref.l, ref.r);
  const level = (m) => Math.hypot(m.l, m.r) / mono;

  // Placed east (dx > 0) and west of a listener at (10, 10, 24)
  const placed = [];
  for (const dx of [0, 8, -8, 16, 21, 24]) {
    const m = await render((e) => {
      e.apply({ op: 'listener', x: 10, y: 10, z: 24 }, 0);
      play(e, 1, { x: 10 + dx, y: 10 });
    });
    const d = Math.hypot(dx, 24);
    const want = Math.max(0, 1 - (Math.min(Math.max(d, 4), 32) - 4) / 28);
    placed.push({ dx, distance: round(d), want: round(want), got: round(level(m)), side: m.r > m.l * 1.05 ? 'right' : m.l > m.r * 1.05 ? 'left' : 'centre' });
  }
  const distanceOk = placed.every((p) => Math.abs(p.got - p.want) <= 0.02);
  const directionOk = placed.every((p) => (p.dx > 0 && p.want > 0 ? p.side === 'right' : p.dx < 0 && p.want > 0 ? p.side === 'left' : true))
    && placed.find((p) => p.dx === 0).side === 'centre';

  // Louder than 1 stops at 1: four times the gain of a sound that is heard at 0.79 of it
  const loud = await render((e) => {
    e.apply({ op: 'listener', x: 10, y: 10, z: 24 }, 0);
    play(e, 1, { x: 10, y: 10, gain: 4, max: 100 });
  });
  // Stereo: the tone in the left channel only, placed far to the right
  const both = new Uint8Array(pcm.length * 2);
  for (let i = 0; i < frames; i++) both.set(pcm.subarray(i * 2, i * 2 + 2), i * 4);
  const stereo = await render((e) => {
    e.apply({ op: 'buffer', id: 2, format: 0x1103, freq: rate, data: both }, 0);
    play(e, 1, { buffer: 2, x: 30, y: 10 });
  });

  // Quiet ones add up; together at full volume they bend towards full scale (audio.ts, bent)
  const many = await render((e) => { for (let s = 1; s <= 32; s++) play(e, s, { relative: true, gain: 1 / 32 }); });
  const full = await render((e) => { for (let s = 1; s <= 32; s++) play(e, s, { relative: true }); });
  const half = await render((e) => { play(e, 1, { relative: true }); e.apply({ op: 'gain', source: 1, gain: 0.5 }, 0); });
  const stopped = await render((e) => { play(e, 1, { relative: true }); e.apply({ op: 'stop', source: 1 }, 0); });
  const looped = await render((e) => play(e, 1, { relative: true, loop: true }));

  return {
    placed, distanceOk, directionOk,
    loudest: { level: round(level(loud)), ok: Math.abs(level(loud) - 1) < 0.02 },
    stereo: { left: round(stereo.l / mono), right: round(stereo.r / mono), ok: Math.abs(stereo.l / mono - 1) < 0.02 && stereo.r === 0 },
    sources32: { level: round(level(many) / level(ref)), playing: many.playing, ok: Math.abs(level(many) / level(ref) - 1) < 0.02 && many.playing === 32 },
    full32: { peak: round(full.peak), ok: full.peak <= 1 && full.peak > 0.95 },
    gainHalf: { level: round(level(half) / level(ref)), ok: Math.abs(level(half) / level(ref) - 0.5) < 0.02 },
    stop: { level: round(level(stopped) / level(ref)), ok: level(stopped) / level(ref) < 0.01 },
    loop: { level: round(level(looped) / level(ref)), ok: Math.abs(level(looped) / level(ref) - Math.SQRT2) < 0.05 },
  };
}
