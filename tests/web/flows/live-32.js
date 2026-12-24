// Run in the page by the check's {"run": "live-32"} step (trial T7 item c), once a click has started
// the audio: as many sounds at once as the game ever plays, for six seconds, through the page's own
// engine. Each is a pitch of its own, 300 to 3,400 Hz, so that the recording shows whether every
// one of them sounds from start to end (the flow's "tones"). Answers what the engine and the audio
// context say of their delays.
async () => {
  const engine = globalThis.kmrAudio.engine;
  const rate = 22050, seconds = 6;
  const now = () => performance.timeOrigin + performance.now();
  for (let s = 0; s < 32; s++) {
    const data = new Uint8Array(rate * seconds * 2);
    const dv = new DataView(data.buffer);
    for (let i = 0; i < rate * seconds; i++) dv.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * (300 + 100 * s) * i) / rate) * 30000), true);
    engine.apply({ op: 'buffer', id: 9000 + s, format: 0x1101, freq: rate, data });
  }
  for (let s = 0; s < 32; s++)
    engine.apply({ op: 'play', source: 9000 + s, buffer: 9000 + s, gain: 1 / 32, x: 0, y: 0, z: 0, ref: 4, max: 32, rolloff: 1, loop: false, relative: true, sent: now() });
  await new Promise((ok) => setTimeout(ok, 1000));
  const during = engine.stats();
  await new Promise((ok) => setTimeout(ok, seconds * 1000));
  const { baseLatency, outputLatency, sampleRate } = engine.ctx;
  return { playingAtOnce: during.playing, playingAfter: engine.stats().playing, baseLatencyMs: Math.round(baseLatency * 1000), outputLatencyMs: Math.round((outputLatency ?? 0) * 1000), sampleRate, ...engine.stats() };
}
