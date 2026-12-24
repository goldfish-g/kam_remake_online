// Run in the page as a probe (work package P6.2, trial T7 item c), so in every browser, the game
// started or not: has the browser decode every OGG file of the site, and plays the test map's
// tones (fixtures/sound-test) through the page's own audio engine into an OfflineAudioContext.
async () => {
  const { Engine } = globalThis.kmrAudio;
  const manifest = await (await fetch('manifest.json')).json();
  const files = manifest.lazy.filter((f) => /\.ogg$/i.test(f.path));
  const load = async (f) => new Uint8Array(await (await fetch(`assets/${f.sha256}`)).arrayBuffer());

  const seconds = {}, refused = [];
  let slowest = 0;
  for (const f of files) {
    const bytes = await load(f);
    const t = performance.now();
    try {
      const b = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.buffer);
      seconds[f.path] = +b.duration.toFixed(3);
      slowest = Math.max(slowest, performance.now() - t);
    } catch (e) { refused.push(`${f.path}: ${e.name}`); }
  }

  const tone = files.find((f) => f.path.endsWith('Sound Test.Follow.ogg'));
  const stereo = files.find((f) => f.path.endsWith('Sound Test.Stereo.ogg'));
  let tones;
  if (tone && stereo) {
    const rate = 44100;
    // The amplitude of a pitch in the middle of what the engine played, left and right
    const played = async (file, hz, change) => {
      const ctx = new OfflineAudioContext(2, rate, rate);
      const e = new Engine();
      e.attach(ctx);
      e.apply({ op: 'listener', x: 50, y: 50, z: 24 });
      e.apply({ op: 'encoded', id: 1, data: await load(file) });
      const play = (o = {}) => e.apply({ op: 'play', source: 1, buffer: 1, gain: 1, x: 0, y: 0, z: 0, ref: 4, max: 32,
        rolloff: 1, loop: false, relative: false, sent: 0, ...o });
      change(e, play);
      await e.settled();
      const out = await ctx.startRendering();
      return [0, 1].map((c) => {
        const x = out.getChannelData(c), n = rate / 2, from = rate / 4;
        let re = 0, im = 0;
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * hz * i) / rate;
          re += x[from + i] * Math.cos(a);
          im += x[from + i] * Math.sin(a);
        }
        return +((2 * Math.hypot(re, im)) / n).toFixed(3);
      });
    };
    tones = {
      follows: await played(tone, 700, (e, play) => play({ relative: true })),
      below: await played(tone, 700, (e, play) => play({ x: 50, y: 50 })),
      right: await played(tone, 700, (e, play) => play({ x: 58, y: 50 })),
      loudNear: await played(tone, 700, (e, play) => play({ x: 50, y: 50, gain: 4, max: 100 })),
      stereoPlaced: await played(stereo, 1200, (e, play) => play({ x: 70, y: 50 })),
      stereoLoud: await played(stereo, 1200, (e, play) => play({ x: 58, y: 50, gain: 3 })),
      // Asked while the browser still decodes the sound: a change of gain counts, a stop too
      quieterMeanwhile: await played(tone, 700, (e, play) => { play({ relative: true }); e.apply({ op: 'gain', source: 1, gain: 0.5 }); }),
      stoppedMeanwhile: await played(tone, 700, (e, play) => { play({ relative: true }); e.apply({ op: 'stop', source: 1 }); }),
    };
  }
  return { files: files.length, refused, slowestMs: Math.round(slowest), tones, seconds };
}
