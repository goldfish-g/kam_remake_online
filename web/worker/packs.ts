// Game files for the worker's file system (Docs/WebPort/DESIGN.md 6 and 7). First version: plain
// ustar archives listed in packs.json, fetched whole and unpacked into memory. The manifest with
// content hashes, groups and caching is work package P5.6.
import type { MemFS } from '../wasi/vfs.ts';

// Reads a ustar archive (tar --format=ustar) into the file system under `prefix`; returns the
// number of files.
export function untar(fs: MemFS, bytes: Uint8Array, prefix: string): number {
  const decoder = new TextDecoder();
  const field = (offset: number, length: number): string => {
    const text = decoder.decode(bytes.subarray(offset, offset + length));
    const end = text.indexOf('\0');
    return end >= 0 ? text.slice(0, end) : text;
  };
  let offset = 0;
  let count = 0;
  while (offset + 512 <= bytes.length) {
    const name = field(offset, 100);
    if (name === '') break;
    const size = parseInt(field(offset + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(bytes[offset + 156]);
    const namePrefix = field(offset + 345, 155);
    const path = `${prefix}/${namePrefix ? `${namePrefix}/` : ''}${name}`.replace(/\/+$/, '');
    offset += 512;
    if (type === '0' || type === '\0') {
      fs.writeFile(path, bytes.slice(offset, offset + size));
      count++;
    } else if (type === '5') fs.mkdirp(path);
    offset += Math.ceil(size / 512) * 512;
  }
  return count;
}

export interface PackList {
  packs: { file: string; bytes: number }[];
}

// Fetches every pack, reporting progress in bytes, and unpacks them in order
export async function loadPacks(fs: MemFS, prefix: string, site: URL, progress: (done: number, total: number) => void): Promise<number> {
  const listResponse = await fetch(new URL('packs.json', site));
  if (!listResponse.ok) throw new Error(`packs.json: HTTP ${listResponse.status}`);
  const list = (await listResponse.json()) as PackList;
  const total = list.packs.reduce((sum, p) => sum + p.bytes, 0);
  let done = 0;
  const datas: Uint8Array[] = [];
  for (const pack of list.packs) {
    const response = await fetch(new URL(`packs/${pack.file}`, site));
    if (!response.ok || !response.body) throw new Error(`${pack.file}: HTTP ${response.status}`);
    const data = new Uint8Array(pack.bytes);
    let at = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      data.set(value, at);
      at += value.length;
      done += value.length;
      progress(done, total);
    }
    datas.push(data.subarray(0, at));
  }
  let files = 0;
  for (const data of datas) files += untar(fs, data, prefix);
  return files;
}
