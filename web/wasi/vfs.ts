// In-memory virtual file system for the WASI layer (Docs/WebPort/DESIGN.md section 6).
//
// First version: one writable tree. Names are matched case-insensitively and '\' is
// accepted as a separator, because the game and its community content assume Windows.
// The read-only base, the overlay and persistence arrive with the second version.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

export interface VDir {
  kind: 'dir';
  name: string; // spelling used at creation, kept for listings
  ino: bigint;
  mtime: bigint; // nanoseconds since the epoch
  children: Map<string, VNode>; // key: lower-cased name
}

export interface VFile {
  kind: 'file';
  name: string;
  ino: bigint;
  mtime: bigint;
  data: Uint8Array; // capacity; may be larger than size
  size: number;
}

export type VNode = VDir | VFile;

let nextIno = 1n;

export const nowNs = (): bigint => BigInt(Date.now()) * 1_000_000n;

export function makeDir(name: string): VDir {
  return { kind: 'dir', name, ino: nextIno++, mtime: nowNs(), children: new Map() };
}

export function makeFile(name: string, data: Uint8Array = new Uint8Array(0)): VFile {
  return { kind: 'file', name, ino: nextIno++, mtime: nowNs(), data, size: data.length };
}

/** Splits a path into components. Accepts '/' and '\', drops '.', resolves '..'. */
export function splitPath(path: string): string[] {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out;
}

const key = (name: string): string => name.toLowerCase();

export class MemFS {
  root: VDir = makeDir('');

  /** Finds the node at `path`, starting from `dir`. */
  resolve(dir: VDir, path: string): VNode | undefined {
    let node: VNode = dir;
    for (const part of splitPath(path)) {
      if (node.kind !== 'dir') return undefined;
      const next = node.children.get(key(part));
      if (!next) return undefined;
      node = next;
    }
    return node;
  }

  /** Finds the directory that holds the last component of `path`, and that component's name. */
  resolveParent(dir: VDir, path: string): { parent: VDir; name: string } | undefined {
    const parts = splitPath(path);
    const name = parts.pop();
    if (name === undefined) return undefined;
    let node: VNode = dir;
    for (const part of parts) {
      if (node.kind !== 'dir') return undefined;
      const next = node.children.get(key(part));
      if (!next) return undefined;
      node = next;
    }
    return node.kind === 'dir' ? { parent: node, name } : undefined;
  }

  child(dir: VDir, name: string): VNode | undefined {
    return dir.children.get(key(name));
  }

  attach(dir: VDir, node: VNode): void {
    dir.children.set(key(node.name), node);
    dir.mtime = nowNs();
  }

  detach(dir: VDir, name: string): void {
    dir.children.delete(key(name));
    dir.mtime = nowNs();
  }

  /** Creates every missing directory along an absolute path. */
  mkdirp(path: string): VDir {
    let dir = this.root;
    for (const part of splitPath(path)) {
      let next = dir.children.get(key(part));
      if (!next) {
        next = makeDir(part);
        this.attach(dir, next);
      }
      if (next.kind !== 'dir') throw new Error(`not a directory: ${path}`);
      dir = next;
    }
    return dir;
  }

  /** Creates or replaces a file at an absolute path, creating directories as needed. */
  writeFile(path: string, data: Uint8Array): VFile {
    const parts = splitPath(path);
    const name = parts.pop();
    if (name === undefined) throw new Error('empty path');
    const dir = this.mkdirp(parts.join('/'));
    const file = makeFile(name, data);
    this.attach(dir, file);
    return file;
  }

  readFile(path: string): Uint8Array | undefined {
    const node = this.resolve(this.root, path);
    return node && node.kind === 'file' ? node.data.subarray(0, node.size) : undefined;
  }
}

/** Grows a file's buffer so that at least `needed` bytes fit. */
export function ensureCapacity(file: VFile, needed: number): void {
  if (needed <= file.data.length) return;
  let capacity = Math.max(64, file.data.length);
  while (capacity < needed) capacity *= 2;
  const grown = new Uint8Array(capacity);
  grown.set(file.data.subarray(0, file.size));
  file.data = grown;
}
