// WASI preview 1 over the virtual file system (Docs/WebPort/DESIGN.md section 6).
//
// The Free Pascal runtime reaches files, clocks and random numbers through these
// calls. The same code runs under Node (tests) and in the browser worker.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

import { MemFS, ensureCapacity, makeDir, makeFile, nowNs, splitPath } from './vfs.ts';
import type { VDir, VFile, VNode } from './vfs.ts';

export const ERRNO = {
  SUCCESS: 0,
  ACCES: 2,
  BADF: 8,
  EXIST: 20,
  INVAL: 28,
  IO: 29,
  ISDIR: 31,
  NOENT: 44,
  NOSYS: 52,
  NOTDIR: 54,
  NOTEMPTY: 55,
  SPIPE: 70,
} as const;

const FILETYPE_CHARACTER_DEVICE = 2;
const FILETYPE_DIRECTORY = 3;
const FILETYPE_REGULAR_FILE = 4;

const O_CREAT = 1;
const O_DIRECTORY = 2;
const O_EXCL = 4;
const O_TRUNC = 8;

const FDFLAG_APPEND = 1;

const ALL_RIGHTS = 0xffff_ffff_ffff_ffffn;

/** Thrown by proc_exit so the host can unwind out of the module. */
export class WasiExit extends Error {
  code: number;
  constructor(code: number) {
    super(`proc_exit(${code})`);
    this.code = code;
  }
}

interface OpenFile {
  kind: 'file';
  node: VFile;
  pos: number;
  append: boolean;
}

interface OpenDir {
  kind: 'dir';
  node: VDir;
  preopen?: string; // name reported to the runtime, for preopened directories
  listed?: VNode[]; // what is being listed, as it was when the listing began
}

interface OpenStdio {
  kind: 'stdio';
  sink?: (text: string) => void;
  pending: string;
}

type Open = OpenFile | OpenDir | OpenStdio;

export interface WasiOptions {
  fs: MemFS;
  args?: string[];
  env?: Record<string, string>;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  /** Called after every call with its name, raw arguments and result. For debugging. */
  trace?: (name: string, args: unknown[], result: number) => void;
}

export class Wasi {
  fs: MemFS;
  args: string[];
  env: string[];
  memory: WebAssembly.Memory | undefined;
  fds: Map<number, Open> = new Map();
  nextFd = 4;
  /** How often each call was made; the smoke test reports this. */
  calls: Map<string, number> = new Map();
  /** Every file opened, by the path the program gave (directories left out). */
  opened: Set<string> = new Set();
  imports: Record<string, (...a: any[]) => number>;
  trace: WasiOptions["trace"];

  private decoder = new TextDecoder('utf-8');
  private encoder = new TextEncoder();

  constructor(options: WasiOptions) {
    this.fs = options.fs;
    this.args = options.args ?? ['kmr'];
    this.env = Object.entries(options.env ?? {}).map(([k, v]) => `${k}=${v}`);
    this.trace = options.trace;
    this.fds.set(0, { kind: 'stdio', pending: '' });
    this.fds.set(1, { kind: 'stdio', sink: options.stdout, pending: '' });
    this.fds.set(2, { kind: 'stdio', sink: options.stderr, pending: '' });
    this.fds.set(3, { kind: 'dir', node: this.fs.root, preopen: '/' });
    this.imports = this.buildImports();
  }

  /** Must be called with the instance's memory before any call arrives. */
  bind(memory: WebAssembly.Memory): void {
    this.memory = memory;
  }

  /**
   * Import object for a module. Calls the module wants but this layer does not
   * implement are answered with NOSYS and listed in `unimplemented`.
   */
  unimplemented: Set<string> = new Set();
  importsFor(module: WebAssembly.Module): Record<string, (...a: any[]) => number> {
    const out: Record<string, (...a: any[]) => number> = {};
    for (const imp of WebAssembly.Module.imports(module)) {
      if (imp.module !== 'wasi_snapshot_preview1') continue;
      const known = this.imports[imp.name];
      if (known) {
        out[imp.name] = known;
      } else {
        this.unimplemented.add(imp.name);
        out[imp.name] = () => ERRNO.NOSYS;
      }
    }
    return out;
  }

  // --- memory access. Views are re-created on every use: memory may have grown. ---

  private view(): DataView {
    return new DataView(this.memory!.buffer);
  }

  private bytes(): Uint8Array {
    return new Uint8Array(this.memory!.buffer);
  }

  private str(ptr: number, len: number): string {
    return this.decoder.decode(this.bytes().subarray(ptr, ptr + len));
  }

  private dirAt(fd: number): OpenDir | undefined {
    const open = this.fds.get(fd);
    return open && open.kind === 'dir' ? open : undefined;
  }

  private writeFilestat(buf: number, node: VNode): void {
    const dv = this.view();
    dv.setBigUint64(buf, 1n, true); // dev
    dv.setBigUint64(buf + 8, node.ino, true);
    dv.setUint8(buf + 16, node.kind === 'dir' ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE);
    dv.setBigUint64(buf + 24, 1n, true); // nlink
    dv.setBigUint64(buf + 32, node.kind === 'file' ? BigInt(node.size) : 0n, true);
    dv.setBigUint64(buf + 40, node.mtime, true); // atim
    dv.setBigUint64(buf + 48, node.mtime, true); // mtim
    dv.setBigUint64(buf + 56, node.mtime, true); // ctim
  }

  /** Passes on any unfinished last line of standard output and standard error. */
  flush(): void {
    for (const fd of [1, 2]) {
      const open = this.fds.get(fd);
      if (open && open.kind === 'stdio' && open.pending !== '') {
        open.sink?.(open.pending);
        open.pending = '';
      }
    }
  }

  private emit(open: OpenStdio, text: string): void {
    open.pending += text;
    let nl = open.pending.indexOf('\n');
    while (nl >= 0) {
      open.sink?.(open.pending.slice(0, nl).replace(/\r$/, ''));
      open.pending = open.pending.slice(nl + 1);
      nl = open.pending.indexOf('\n');
    }
  }

  private buildImports(): Record<string, (...a: any[]) => number> {
    const impl: Record<string, (...a: any[]) => number> = {
      args_sizes_get: (countPtr: number, sizePtr: number) => this.listSizes(this.args, countPtr, sizePtr),
      args_get: (argvPtr: number, bufPtr: number) => this.listGet(this.args, argvPtr, bufPtr),
      environ_sizes_get: (countPtr: number, sizePtr: number) => this.listSizes(this.env, countPtr, sizePtr),
      environ_get: (envPtr: number, bufPtr: number) => this.listGet(this.env, envPtr, bufPtr),

      clock_res_get: (_id: number, resPtr: number) => {
        this.view().setBigUint64(resPtr, 1000n, true);
        return ERRNO.SUCCESS;
      },
      clock_time_get: (id: number, _precision: bigint, timePtr: number) => {
        const ns = id === 0 ? nowNs() : BigInt(Math.round(performance.now() * 1e6));
        this.view().setBigUint64(timePtr, ns, true);
        return ERRNO.SUCCESS;
      },
      random_get: (buf: number, len: number) => {
        const target = this.bytes().subarray(buf, buf + len);
        for (let off = 0; off < len; off += 65536) {
          crypto.getRandomValues(target.subarray(off, Math.min(len, off + 65536)));
        }
        return ERRNO.SUCCESS;
      },
      sched_yield: () => ERRNO.SUCCESS,
      proc_exit: (code: number) => {
        throw new WasiExit(code);
      },
      // Sleep: answer at once (DESIGN.md 6.2). One event per subscription.
      poll_oneoff: (inPtr: number, outPtr: number, count: number, neventsPtr: number) => {
        const dv = this.view();
        for (let i = 0; i < count; i++) {
          const sub = inPtr + i * 48;
          const ev = outPtr + i * 32;
          dv.setBigUint64(ev, dv.getBigUint64(sub, true), true); // userdata
          dv.setUint16(ev + 8, 0, true); // error
          dv.setUint8(ev + 10, dv.getUint8(sub + 8)); // type
        }
        dv.setUint32(neventsPtr, count, true);
        return ERRNO.SUCCESS;
      },

      fd_prestat_get: (fd: number, buf: number) => {
        const dir = this.dirAt(fd);
        if (!dir || dir.preopen === undefined) return ERRNO.BADF;
        const dv = this.view();
        dv.setUint8(buf, 0);
        dv.setUint32(buf + 4, this.encoder.encode(dir.preopen).length, true);
        return ERRNO.SUCCESS;
      },
      fd_prestat_dir_name: (fd: number, pathPtr: number, pathLen: number) => {
        const dir = this.dirAt(fd);
        if (!dir || dir.preopen === undefined) return ERRNO.BADF;
        const name = this.encoder.encode(dir.preopen);
        this.bytes().set(name.subarray(0, pathLen), pathPtr);
        return ERRNO.SUCCESS;
      },
      fd_fdstat_get: (fd: number, buf: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        const dv = this.view();
        const type =
          open.kind === 'stdio' ? FILETYPE_CHARACTER_DEVICE : open.kind === 'dir' ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE;
        dv.setUint8(buf, type);
        dv.setUint16(buf + 2, open.kind === 'file' && open.append ? FDFLAG_APPEND : 0, true);
        dv.setBigUint64(buf + 8, ALL_RIGHTS, true);
        dv.setBigUint64(buf + 16, ALL_RIGHTS, true);
        return ERRNO.SUCCESS;
      },
      fd_fdstat_set_flags: (fd: number, flags: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind === 'file') open.append = (flags & FDFLAG_APPEND) !== 0;
        return ERRNO.SUCCESS;
      },
      fd_filestat_get: (fd: number, buf: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind === 'stdio') {
          this.bytes().fill(0, buf, buf + 64);
          this.view().setUint8(buf + 16, FILETYPE_CHARACTER_DEVICE);
          return ERRNO.SUCCESS;
        }
        this.writeFilestat(buf, open.node);
        return ERRNO.SUCCESS;
      },
      fd_filestat_set_size: (fd: number, size: bigint) => {
        const open = this.fds.get(fd);
        if (!open || open.kind !== 'file') return ERRNO.BADF;
        if (!this.fs.complete(open.node)) return ERRNO.IO;
        const n = Number(size);
        ensureCapacity(open.node, n);
        if (n > open.node.size) open.node.data.fill(0, open.node.size, n);
        open.node.size = n;
        open.node.mtime = nowNs();
        this.fs.mark(open.node);
        return ERRNO.SUCCESS;
      },
      fd_filestat_set_times: (fd: number, _atim: bigint, mtim: bigint, _flags: number) => {
        const open = this.fds.get(fd);
        if (!open || open.kind === 'stdio') return ERRNO.BADF;
        open.node.mtime = mtim;
        if (open.kind === 'file') this.fs.mark(open.node);
        return ERRNO.SUCCESS;
      },
      fd_close: (fd: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (fd > 3) this.fds.delete(fd);
        if (open.kind === 'file' && open.node.source && ![...this.fds.values()].some((o) => o.kind === 'file' && o.node === open.node))
          this.fs.closed(open.node);
        return ERRNO.SUCCESS;
      },
      fd_sync: () => ERRNO.SUCCESS,
      fd_datasync: () => ERRNO.SUCCESS,
      fd_advise: () => ERRNO.SUCCESS,
      fd_allocate: () => ERRNO.SUCCESS,

      fd_read: (fd: number, iovs: number, iovsLen: number, nreadPtr: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind === 'dir') return ERRNO.ISDIR;
        const dv = this.view();
        let total = 0;
        if (open.kind === 'file') {
          const mem = this.bytes();
          for (let i = 0; i < iovsLen; i++) {
            const ptr = dv.getUint32(iovs + i * 8, true);
            const len = dv.getUint32(iovs + i * 8 + 4, true);
            const n = Math.max(0, Math.min(len, open.node.size - open.pos));
            if (open.node.rest && open.pos + n > open.node.data.length && !this.fs.complete(open.node)) return ERRNO.IO;
            mem.set(open.node.data.subarray(open.pos, open.pos + n), ptr);
            open.pos += n;
            total += n;
            if (n < len) break;
          }
        }
        dv.setUint32(nreadPtr, total, true);
        return ERRNO.SUCCESS;
      },
      fd_write: (fd: number, iovs: number, iovsLen: number, nwrittenPtr: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind === 'dir') return ERRNO.ISDIR;
        if (open.kind === 'file' && !this.fs.complete(open.node)) return ERRNO.IO;
        const dv = this.view();
        const mem = this.bytes();
        let total = 0;
        for (let i = 0; i < iovsLen; i++) {
          const ptr = dv.getUint32(iovs + i * 8, true);
          const len = dv.getUint32(iovs + i * 8 + 4, true);
          if (len === 0) continue;
          if (open.kind === 'stdio') {
            this.emit(open, this.decoder.decode(mem.subarray(ptr, ptr + len)));
          } else {
            if (open.append) open.pos = open.node.size;
            ensureCapacity(open.node, open.pos + len);
            if (open.pos > open.node.size) open.node.data.fill(0, open.node.size, open.pos);
            open.node.data.set(mem.subarray(ptr, ptr + len), open.pos);
            open.pos += len;
            if (open.pos > open.node.size) open.node.size = open.pos;
            open.node.mtime = nowNs();
          }
          total += len;
        }
        if (open.kind === 'file' && total > 0) this.fs.mark(open.node);
        dv.setUint32(nwrittenPtr, total, true);
        return ERRNO.SUCCESS;
      },
      fd_seek: (fd: number, offset: bigint, whence: number, newOffsetPtr: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind !== 'file') return ERRNO.SPIPE;
        const base = whence === 0 ? 0 : whence === 1 ? open.pos : open.node.size;
        const target = base + Number(offset);
        if (target < 0) return ERRNO.INVAL;
        open.pos = target;
        this.view().setBigUint64(newOffsetPtr, BigInt(target), true);
        return ERRNO.SUCCESS;
      },
      fd_tell: (fd: number, offsetPtr: number) => {
        const open = this.fds.get(fd);
        if (!open) return ERRNO.BADF;
        if (open.kind !== 'file') return ERRNO.SPIPE;
        this.view().setBigUint64(offsetPtr, BigInt(open.pos), true);
        return ERRNO.SUCCESS;
      },
      fd_readdir: (fd: number, buf: number, bufLen: number, cookie: bigint, usedPtr: number) => {
        const dir = this.dirAt(fd);
        if (!dir) return ERRNO.BADF;
        // A program may delete or rename what it is told of, and asks on from the same place
        if (cookie === 0n || !dir.listed) dir.listed = [...dir.node.children.values()];
        const entries = dir.listed;
        const dv = this.view();
        const mem = this.bytes();
        let used = 0;
        for (let i = Number(cookie); i < entries.length && used < bufLen; i++) {
          const entry = entries[i];
          if (this.fs.child(dir.node, entry.name) !== entry) continue; // gone since
          const name = this.encoder.encode(entry.name);
          const record = new Uint8Array(24 + name.length);
          const rv = new DataView(record.buffer);
          rv.setBigUint64(0, BigInt(i + 1), true); // d_next
          rv.setBigUint64(8, entry.ino, true);
          rv.setUint32(16, name.length, true);
          rv.setUint8(20, entry.kind === 'dir' ? FILETYPE_DIRECTORY : FILETYPE_REGULAR_FILE);
          record.set(name, 24);
          const n = Math.min(record.length, bufLen - used); // a truncated last entry is allowed
          mem.set(record.subarray(0, n), buf + used);
          used += n;
        }
        dv.setUint32(usedPtr, used, true);
        return ERRNO.SUCCESS;
      },

      path_open: (
        dirFd: number,
        _dirFlags: number,
        pathPtr: number,
        pathLen: number,
        oflags: number,
        _rightsBase: bigint,
        _rightsInheriting: bigint,
        fdFlags: number,
        fdPtr: number,
      ) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const path = this.str(pathPtr, pathLen);
        let node = this.fs.resolve(dir.node, path);
        if (node) {
          if (oflags & O_CREAT && oflags & O_EXCL) return ERRNO.EXIST;
        } else {
          if (!(oflags & O_CREAT)) return ERRNO.NOENT;
          const where = this.fs.resolveParent(dir.node, path);
          if (!where) return ERRNO.NOENT;
          node = makeFile(where.name);
          this.fs.attach(where.parent, node);
          this.fs.mark(node);
        }
        if (oflags & O_DIRECTORY && node.kind !== 'dir') return ERRNO.NOTDIR;
        if (node.kind !== 'dir') this.opened.add(path);
        const fd = this.nextFd++;
        if (node.kind === 'dir') {
          this.fds.set(fd, { kind: 'dir', node });
        } else {
          // An on-demand file gets its bytes now, unless they are about to be thrown away
          if (node.lazy && oflags & O_TRUNC) {
            node.lazy = undefined;
            node.data = new Uint8Array(0);
          } else if (!this.fs.begin(node)) {
            this.nextFd--;
            return ERRNO.IO;
          }
          if (oflags & O_TRUNC) {
            node.rest = undefined;
            node.size = 0;
            node.mtime = nowNs();
            this.fs.mark(node);
          }
          this.fds.set(fd, { kind: 'file', node, pos: 0, append: (fdFlags & FDFLAG_APPEND) !== 0 });
        }
        this.view().setUint32(fdPtr, fd, true);
        return ERRNO.SUCCESS;
      },
      path_filestat_get: (dirFd: number, _flags: number, pathPtr: number, pathLen: number, buf: number) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const node = this.fs.resolve(dir.node, this.str(pathPtr, pathLen));
        if (!node) return ERRNO.NOENT;
        this.writeFilestat(buf, node);
        return ERRNO.SUCCESS;
      },
      path_filestat_set_times: (
        dirFd: number,
        _flags: number,
        pathPtr: number,
        pathLen: number,
        _atim: bigint,
        mtim: bigint,
        _fstFlags: number,
      ) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const node = this.fs.resolve(dir.node, this.str(pathPtr, pathLen));
        if (!node) return ERRNO.NOENT;
        node.mtime = mtim;
        if (node.kind === 'file') this.fs.mark(node);
        return ERRNO.SUCCESS;
      },
      path_create_directory: (dirFd: number, pathPtr: number, pathLen: number) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const path = this.str(pathPtr, pathLen);
        if (this.fs.resolve(dir.node, path)) return ERRNO.EXIST;
        const where = this.fs.resolveParent(dir.node, path);
        if (!where) return ERRNO.NOENT;
        this.fs.attach(where.parent, makeDir(where.name));
        return ERRNO.SUCCESS;
      },
      path_remove_directory: (dirFd: number, pathPtr: number, pathLen: number) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const path = this.str(pathPtr, pathLen);
        const node = this.fs.resolve(dir.node, path);
        if (!node) return ERRNO.NOENT;
        if (node.kind !== 'dir') return ERRNO.NOTDIR;
        if (node.children.size > 0) return ERRNO.NOTEMPTY;
        const where = this.fs.resolveParent(dir.node, path);
        if (!where) return ERRNO.INVAL;
        this.fs.detach(where.parent, where.name);
        return ERRNO.SUCCESS;
      },
      path_unlink_file: (dirFd: number, pathPtr: number, pathLen: number) => {
        const dir = this.dirAt(dirFd);
        if (!dir) return ERRNO.BADF;
        const path = this.str(pathPtr, pathLen);
        const node = this.fs.resolve(dir.node, path);
        if (!node) return ERRNO.NOENT;
        if (node.kind === 'dir') return ERRNO.ISDIR;
        const where = this.fs.resolveParent(dir.node, path);
        if (!where) return ERRNO.INVAL;
        this.fs.mark(node);
        this.fs.detach(where.parent, where.name);
        return ERRNO.SUCCESS;
      },
      // The file system has no symbolic links
      path_readlink: () => ERRNO.INVAL,
      path_rename: (
        oldFd: number,
        oldPtr: number,
        oldLen: number,
        newFd: number,
        newPtr: number,
        newLen: number,
      ) => {
        const oldDir = this.dirAt(oldFd);
        const newDir = this.dirAt(newFd);
        if (!oldDir || !newDir) return ERRNO.BADF;
        const oldPath = this.str(oldPtr, oldLen);
        const newPath = this.str(newPtr, newLen);
        const node = this.fs.resolve(oldDir.node, oldPath);
        if (!node) return ERRNO.NOENT;
        const from = this.fs.resolveParent(oldDir.node, oldPath);
        const to = this.fs.resolveParent(newDir.node, newPath);
        if (!from || !to) return ERRNO.NOENT;
        const existing = this.fs.child(to.parent, to.name);
        if (existing && existing !== node) {
          if (existing.kind === 'dir' && existing.children.size > 0) return ERRNO.NOTEMPTY;
          if (existing.kind !== node.kind) return existing.kind === 'dir' ? ERRNO.ISDIR : ERRNO.NOTDIR;
        }
        // The old paths and the new ones both change; a file replaced at the new path shares them
        this.fs.mark(node);
        this.fs.detach(from.parent, from.name);
        node.name = to.name;
        this.fs.attach(to.parent, node);
        this.fs.mark(node);
        return ERRNO.SUCCESS;
      },
    };

    // Count every call, so tests can report which ones the runtime really uses.
    const counted: Record<string, (...a: any[]) => number> = {};
    for (const [name, fn] of Object.entries(impl)) {
      counted[name] = (...a: any[]) => {
        this.calls.set(name, (this.calls.get(name) ?? 0) + 1);
        const result = fn(...a);
        this.trace?.(name, a, result);
        return result;
      };
    }
    return counted;
  }

  private listSizes(items: string[], countPtr: number, sizePtr: number): number {
    const dv = this.view();
    let size = 0;
    for (const item of items) size += this.encoder.encode(item).length + 1;
    dv.setUint32(countPtr, items.length, true);
    dv.setUint32(sizePtr, size, true);
    return ERRNO.SUCCESS;
  }

  private listGet(items: string[], tablePtr: number, bufPtr: number): number {
    const dv = this.view();
    const mem = this.bytes();
    let at = bufPtr;
    items.forEach((item, i) => {
      const data = this.encoder.encode(item);
      dv.setUint32(tablePtr + i * 4, at, true);
      mem.set(data, at);
      mem[at + data.length] = 0;
      at += data.length + 1;
    });
    return ERRNO.SUCCESS;
  }
}

export { MemFS, splitPath };
