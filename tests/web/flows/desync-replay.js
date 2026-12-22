// Run in the page by the check's {"run": "desync-replay", "arg": <key>} step: makes a saved
// game's replay fail its consistency check, so that watching it asks the replay question
// (KM_Game.ReplayInconsistency, work package P5.8). The .rpl kept in IndexedDB (kmr-fs) is
// opened, the first command's random check (TKMStoredGIPCommand.Rand) has one bit flipped, and
// the file is written back. Layout (KM_GameInputProcess.SaveToStream, SaveToStreamCompressed):
// the marker as a 2-byte length and text, then a zlib stream holding the revision (2-byte length
// and text), the command count (4 bytes), one extra value (4 bytes) and count + 1 records of
// equal size: tick (4), Rand (4), command.
async (key) => {
  const db = await new Promise((ok, fail) => {
    const r = indexedDB.open('kmr-fs');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  const record = await new Promise((ok, fail) => {
    const r = db.transaction('files').objectStore('files').get(key);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  if (!record) return { error: `no ${key} in kmr-fs` };
  const through = async (bytes, stream) =>
    new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  const file = record.data;
  const head = 2 + (file[0] | (file[1] << 8));
  const raw = await through(file.subarray(head), new DecompressionStream('deflate'));
  const dv = new DataView(raw.buffer);
  const start = 2 + dv.getUint16(0, true) + 4 + 4;
  const count = dv.getInt32(2 + dv.getUint16(0, true), true);
  const size = (raw.length - start) / (count + 1);
  let changed = -1;
  for (let k = 1; k <= count && changed < 0; k++) {
    const at = start + k * size + 4;
    if (dv.getUint32(at, true) !== 0) {
      dv.setUint32(at, dv.getUint32(at, true) ^ 1, true);
      changed = k;
    }
  }
  const packed = await through(raw, new CompressionStream('deflate'));
  const data = new Uint8Array(head + packed.length);
  data.set(file.subarray(0, head));
  data.set(packed, head);
  await new Promise((ok, fail) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put({ ...record, data });
    tx.oncomplete = ok;
    tx.onerror = () => fail(tx.error);
  });
  db.close();
  return { commands: count, recordSize: size, changed };
}
