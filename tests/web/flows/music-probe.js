// Run in the page by {"run": "music-probe"} (work package P6.3): plays the game's first track
// through the page's own music player (kmrAudio.Music) into an OfflineAudioContext at 44.1 kHz
// and compares what comes out with the decoder's own output, sample for sample: the one-second
// chunks must join without a gap, an overlap or a click.
async () => {
  const { Music, Mp2 } = globalThis.kmrAudio;
  const manifest = await (await fetch('manifest.json')).json();
  const track = manifest.lazy.find((f) => /^Music\/.*\.mp2$/i.test(f.path));
  if (!track) return { error: 'no MP2 track on the site' };
  const bytes = new Uint8Array(await (await fetch(`assets/${track.sha256}`)).arrayBuffer());

  // The decoder alone: the reference
  const ref = new Mp2(bytes);
  const l = new Float32Array(1152), r = new Float32Array(1152);
  const want = [];
  while (want.length < 44100 * 3 && ref.next(l, r)) want.push(...l);

  // The player: chunks scheduled two seconds ahead, from 0.05 s
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, rate * 2, rate);
  const player = new Music(() => ctx, () => {});
  player.apply({ op: 'musicPlay', stream: 1, path: track.path, gain: 1, data: bytes });
  // Chunks come from the decode worker: wait until two seconds are queued
  for (let i = 0; i < 200 && !(player.stats()[0]?.queued >= 2); i++) await new Promise((ok) => setTimeout(ok, 25));
  const out = (await ctx.startRendering()).getChannelData(0);
  const start = Math.round(0.05 * rate);
  let maxDiff = 0, at = -1;
  for (let i = 0; i + start < out.length && i < want.length; i++) {
    const d = Math.abs(out[i + start] - want[i]);
    if (d > maxDiff) { maxDiff = d; at = i; }
  }
  const seams = [1, 2].map((k) => k * 38 * 1152);
  return { track: track.path, compared: out.length - start, maxDiff, at, seams, ok: maxDiff < 1e-6 };
}
