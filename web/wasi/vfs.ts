// In-memory virtual file system for the WASI layer (Docs/WebPort/DESIGN.md section 6).
//
// One tree. Names are matched case-insensitively and '\' is accepted as a separator, because the
// game and its community content assume Windows. The base (the game's files from the packs) and
// the overlay (what the game writes) share the tree: the files present when sealBase is called
// are the base, and every change made through the WASI layer afterwards is recorded by path, for
// persist.ts to write back (section 6.3).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

export interface VDir {
  kind: 'dir';
  name: string; // spelling used at creation, kept for listings
  ino: bigint;
  mtime: bigint; // nanoseconds since the epoch
  children: Map<string, VNode>; // key: lower-cased name
  parent?: VDir; // none for the root and for detached nodes
}

export interface VFile {
  kind: 'file';
  name: string;
  ino: bigint;
  mtime: bigint;
  data: Uint8Array; // capacity; may be larger than size
  size: number;
  parent?: VDir;
  // An on-demand file (DESIGN.md 6.4): listed with its size, its bytes fetched when it is first
  // opened (MemFS.materialize), or read from `blob` if the browser has them. Until then data is empty
  lazy?: OnDemand;
  // Where data was read from, as long as nothing has changed it: once the file is closed, its memory
  // can be had back (MemFS.closed)
  source?: OnDemand;
  // data is only the file's beginning; this is what follows (MemFS.complete)
  rest?: OnDemand;
}

export interface OnDemand {
  sha256: string;
  size: number;
  blob?: Blob;
  /** The pack it is part of, by hash (web/worker/later.ts); others are fetched on their own. */
  pack?: string;
  /** This is a file's beginning, which often is all the game reads; the rest of it. */
  rest?: OnDemand;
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

/** The key a path is stored under: absolute, '/'-separated, lower-cased. */
export const pathKey = (path: string): string => key(`/${splitPath(path).join('/')}`);

export class MemFS {
  root: VDir = makeDir('');
  /** Lower-cased paths of the base's files (sealBase). */
  base: Set<string> = new Set();
  /** Paths changed since the last takeChanges: key -> path as spelled when changed. */
  changes: Map<string, string> = new Map();
  /** Called when a change is recorded. */
  onChange: (() => void) | undefined;
  /** Fetches an on-demand file's bytes, synchronously; undefined when they cannot be had. */
  fetchLazy: ((want: OnDemand, path: string, file: VFile) => Uint8Array | undefined) | undefined;
  /** How much of files read from the browser's storage stays in memory after they are closed: the
   *  game opens some several times in a row. */
  keepClosed = 8 << 20;
  private closedFiles: Set<VFile> = new Set(); // the longest closed first
  private closedBytes = 0;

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
    const replaced = dir.children.get(key(node.name));
    if (replaced && replaced !== node) replaced.parent = undefined;
    dir.children.set(key(node.name), node);
    node.parent = dir;
    dir.mtime = nowNs();
  }

  detach(dir: VDir, name: string): void {
    const node = dir.children.get(key(name));
    if (node) node.parent = undefined;
    dir.children.delete(key(name));
    dir.mtime = nowNs();
  }

  /** The absolute path of an attached node, with each name as spelled. */
  pathOf(node: VNode): string {
    const parts: string[] = [];
    for (let n: VNode | undefined = node; n && n !== this.root; n = n.parent) parts.push(n.name);
    return `/${parts.reverse().join('/')}`;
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
    if (!node || node.kind !== 'file' || !this.materialize(node)) return undefined;
    return node.data.subarray(0, node.size);
  }

  /** Lists an on-demand file: its size now, its bytes when first opened. */
  addLazy(path: string, want: OnDemand, size = want.size): VFile {
    const file = this.writeFile(path, new Uint8Array(0));
    file.size = size;
    file.lazy = want;
    return file;
  }

  /** Gives an on-demand file its bytes; false if they cannot be had. Other files are left as they are. */
  materialize(file: VFile): boolean {
    return this.begin(file) && this.complete(file);
  }

  /** The same for reading from the beginning: of a file in two parts this is the first, and the
   *  rest follows when it is read that far (complete). */
  begin(file: VFile): boolean {
    this.unlist(file);
    const want = file.lazy;
    if (!want) return true;
    const data = this.fetchLazy?.(want, this.pathOf(file), file);
    if (!data) return false;
    file.data = data;
    file.rest = want.rest;
    if (!want.rest) file.size = data.length;
    file.lazy = undefined;
    if (want.blob) file.source = want;
    return true;
  }

  complete(file: VFile): boolean {
    if (!file.rest) return true;
    const rest = this.fetchLazy?.(file.rest, this.pathOf(file), file);
    if (!rest) return false;
    const data = new Uint8Array(file.data.length + rest.length);
    data.set(file.data);
    data.set(rest, file.data.length);
    file.data = data;
    file.size = data.length;
    file.rest = undefined;
    return true;
  }

  private unlist(file: VFile): void {
    if (this.closedFiles.delete(file)) this.closedBytes -= file.data.length;
  }

  /** Nobody has the file open any more: what can be read again gives its memory back, the longest closed first. */
  closed(file: VFile): void {
    if (!file.source) return;
    this.unlist(file);
    this.closedFiles.add(file);
    this.closedBytes += file.data.length;
    for (const old of this.closedFiles) {
      if (this.closedBytes <= this.keepClosed) break;
      this.unlist(old);
      old.lazy = old.source;
      old.source = undefined;
      old.rest = undefined;
      old.data = new Uint8Array(0);
    }
  }

  // The file is no longer the one it was read from
  private changed(file: VFile): void {
    this.unlist(file);
    file.source = undefined;
  }

  /** Every file under `dir`, with its absolute path. */
  *files(dir: VDir = this.root): Generator<{ path: string; file: VFile }> {
    for (const node of dir.children.values()) {
      if (node.kind === 'dir') yield* this.files(node);
      else yield { path: this.pathOf(node), file: node };
    }
  }

  /** Takes the files present now as the base, and forgets earlier changes. */
  sealBase(): void {
    this.base = new Set([...this.files()].map(({ path }) => pathKey(path)));
    this.changes.clear();
  }

  /** Records that a file, or every file under a directory, changed (call before detaching). */
  mark(node: VNode): void {
    if (node.kind === 'dir') {
      for (const { path } of this.files(node)) this.changes.set(pathKey(path), path);
    } else {
      this.changed(node);
      const path = this.pathOf(node);
      this.changes.set(pathKey(path), path);
    }
    this.onChange?.();
  }

  /** The changes recorded since the last call, which are then forgotten. */
  takeChanges(): Map<string, string> {
    const taken = this.changes;
    this.changes = new Map();
    return taken;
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
