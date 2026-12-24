// Run by {"run": "mp2-probe", "arg": <base64 of an MP2 file's start>}: can this browser play the
// game's music (MPEG-1 Layer II) by itself? Web Audio's decoder, and a media element's answer
async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const ctx = new OfflineAudioContext(2, 44100, 44100);
  const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0)).then((b) => `decoded: ${b.duration.toFixed(2)} s, ${b.numberOfChannels} channels, ${b.sampleRate} Hz`, (e) => `refused: ${e.name}`);
  const a = document.createElement('audio');
  const types = ['audio/mpeg', 'audio/mp2', 'audio/mpeg; codecs="mp2"', 'audio/mpeg; codecs="mp3"', 'audio/ogg; codecs="vorbis"', 'audio/ogg; codecs="opus"'];
  return { decoded, canPlay: Object.fromEntries(types.map((t) => [t, a.canPlayType(t) || 'no'])) };
}
