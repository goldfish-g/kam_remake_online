// Reading a Blob at once, as a worker does with FileReaderSync, which Node does not have. Import this
// before anything makes a Blob: from then on each one keeps its bytes beside it.
const Real = globalThis.Blob;
const bytes = new WeakMap<Blob, Uint8Array>();

const partBytes = (part: unknown): Uint8Array => {
  if (typeof part === 'string') return new TextEncoder().encode(part);
  if (part instanceof Real) return readNow(part)!;
  if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice();
  return new Uint8Array(part as ArrayBuffer).slice();
};

class KeptBlob extends Real {
  constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
    super(parts, options);
    const all = parts.map(partBytes);
    const mine = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of all) { mine.set(b, at); at += b.length; }
    bytes.set(this, mine);
  }
  slice(from?: number, to?: number): Blob { return new KeptBlob([bytes.get(this)!.slice(from, to) as Uint8Array<ArrayBuffer>]); }
}
globalThis.Blob = KeptBlob as typeof Blob;

export const readNow = (blob: Blob): Uint8Array | undefined => bytes.get(blob)?.slice();
