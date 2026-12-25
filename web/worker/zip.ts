// Zip files, read and written (Docs/WebPort/DESIGN.md 6.5; work package P6.6): what export and
// import pack saves, replays and maps in, as every desktop opens it. The browser does the
// compression (CompressionStream). A file that comes in may be made to do harm: nothing here
// believes a size before the bytes are there, and no entry gets more room than it asked for.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

/** What is wrong with a file, in words for the player. */
export class ZipError extends Error {}

export interface ZipEntry {
  path: string; // as the archive spells it
  size: number; // what the archive says it unpacks to; read() refuses more or less
  read(): Promise<Uint8Array<ArrayBuffer>>;
}

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Unpacks at most `limit` bytes; more is an error, found before they take memory. */
export async function inflate(data: Blob, format: 'deflate-raw' | 'deflate', limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = data.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new ZipError('it unpacks to more than it says');
      chunks.push(value);
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e instanceof ZipError ? e : new ZipError('it is damaged');
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// Names in older archives: the code page of MS-DOS, upper half
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
function nameOf(bytes: Uint8Array, utf8: boolean): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    if (utf8) throw new ZipError('a name in it cannot be read');
    return [...bytes].map((b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join('');
  }
}

const END = 0x06054b50, DIRECTORY = 0x02014b50, LOCAL = 0x04034b50;

/** The files in an archive. Reads its directory only; each file is unpacked by its read(). */
export async function readZip(file: Blob, maxEntries = 20000): Promise<ZipEntry[]> {
  const bytes = async (from: number, to: number) => {
    if (from < 0 || to > file.size || to < from) throw new ZipError('it is damaged or not complete');
    return new Uint8Array(await file.slice(from, to).arrayBuffer());
  };
  // The end of the directory is the last thing in the file, before a comment of up to 64 KB
  const tailFrom = Math.max(0, file.size - 65557);
  const tail = await bytes(tailFrom, file.size);
  const t = new DataView(tail.buffer);
  let end = tail.length - 22;
  while (end >= 0 && !(t.getUint32(end, true) === END && end + 22 + t.getUint16(end + 20, true) === tail.length)) end--;
  if (end < 0) throw new ZipError('it is damaged or not a zip file');
  const count = t.getUint16(end + 10, true);
  const directorySize = t.getUint32(end + 12, true);
  const directoryAt = t.getUint32(end + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryAt === 0xffffffff) throw new ZipError('it is too large');
  if (count > maxEntries) throw new ZipError(`it holds more than ${maxEntries} files`);
  // Something may stand before the archive (a self-extracting one); all places move by as much
  const from = tailFrom + end - directorySize;
  const moved = from - directoryAt;
  const d = await bytes(from, from + directorySize);
  const v = new DataView(d.buffer);
  const entries: ZipEntry[] = [];
  for (let i = 0, at = 0; i < count; i++) {
    if (at + 46 > d.length || v.getUint32(at, true) !== DIRECTORY) throw new ZipError('it is damaged');
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const packed = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nameLength = v.getUint16(at + 28, true);
    const next = at + 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const localAt = v.getUint32(at + 42, true) + moved;
    if (next > d.length) throw new ZipError('it is damaged');
    const path = nameOf(d.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) !== 0);
    at = next;
    if (/[/\\]$/.test(path)) continue; // a folder
    entries.push({
      path, size,
      async read() {
        if (flags & 1) throw new ZipError('it is protected with a password');
        if (method !== 0 && method !== 8) throw new ZipError('it is packed in a way the browser cannot unpack; pack it again as an ordinary zip file');
        const l = new DataView((await bytes(localAt, localAt + 30)).buffer);
        if (l.getUint32(0, true) !== LOCAL) throw new ZipError('it is damaged');
        const dataAt = localAt + 30 + l.getUint16(26, true) + l.getUint16(28, true);
        if (method === 0 && packed !== size) throw new ZipError('it is damaged');
        const data = method === 0 ? await bytes(dataAt, dataAt + size) : await inflate(new Blob([await bytes(dataAt, dataAt + packed)]), 'deflate-raw', size);
        if (data.length !== size || crc32(data) !== crc) throw new ZipError('it is damaged');
        return data;
      },
    });
  }
  return entries;
}

/** Packs files, in this order; each is compressed where that makes it smaller. */
export async function writeZip(files: { path: string; data: Uint8Array<ArrayBuffer>; time?: Date }[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let at = 0;
  let directorySize = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.path);
    const packed = new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const smaller = packed.length < f.data.length;
    const data = smaller ? packed : f.data;
    const time = f.time ?? new Date();
    const year = Math.min(Math.max(time.getFullYear(), 1980), 2107);
    // The fields both headers share, from the version needed to the length of the extra field
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x800, true); // names are UTF-8
    common.setUint16(4, smaller ? 8 : 0, true);
    common.setUint16(6, (time.getHours() << 11) | (time.getMinutes() << 5) | (time.getSeconds() >> 1), true);
    common.setUint16(8, ((year - 1980) << 9) | ((time.getMonth() + 1) << 5) | time.getDate(), true);
    common.setUint32(10, crc32(f.data), true);
    common.setUint32(14, data.length, true);
    common.setUint32(18, f.data.length, true);
    common.setUint16(22, name.length, true);
    const local = new DataView(new ArrayBuffer(4));
    local.setUint32(0, LOCAL, true);
    parts.push(local.buffer, common.buffer, name, data);
    const head = new DataView(new ArrayBuffer(6));
    head.setUint32(0, DIRECTORY, true);
    head.setUint16(4, 20, true);
    const rest = new DataView(new ArrayBuffer(14)); // no comment, first disk, no attributes
    rest.setUint32(10, at, true);
    directory.push(head.buffer, common.buffer, rest.buffer, name);
    at += 30 + name.length + data.length;
    directorySize += 46 + name.length;
  }
  if (files.length >= 0xffff || at + directorySize >= 0xffffffff) throw new ZipError('that is too much for one file');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...directory, end.buffer], { type: 'application/zip' });
}
