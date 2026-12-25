// The game's files from the player's own KaM Remake installation (Docs/WebPort/DESIGN.md 7.3, local
// import; work package P5.7). The player chooses its folder, or a zip file of it. Each file the
// site's manifest names is looked up in it, whatever the case of its name, and checked against its
// hash; the packs are put together here and kept in the cache assets.ts reads, under the hashes they
// have on the site. Nothing is fetched from the site's assets/, and nothing is sent anywhere.
//
// What the folder lacks: a few files belong to this project and are newer than any release, such as
// the game's texts; the site gives those itself (own.json and open/, web/tools/open.ts). Without any
// other file of a pack that is not one of maps or campaigns the game does not start. A map or campaign
// that is not whole is left out, and so are on-demand files. The player is told of each.
//
// On-demand files are kept in bundles: there are thousands, most of them small, and one write into the
// browser's storage for each took nearly all the time of the import.
//
// What was brought in is written down in the cache (RECORD): the manifest of what there is, and what
// is in which bundle. When the site changes, its new packs are made from the old ones and the
// project's own files, and the player is asked again only if that is not enough.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { hashOf, namedBy, readManifest } from './assets.ts';
import type { AssetCache } from './assets.ts';
import type { LazyFile, Manifest, ManifestFile, ManifestPack } from '../tools/pack.ts';
import { ZipError, readZip } from './zip.ts';

/** The record's place in the cache; everything else in it is named by a hash. */
export const RECORD = 'own';

/** On-demand files kept as one; its name in the cache is the hash of theirs. */
interface Bundle { name: string; files: ManifestFile[] }
const BUNDLE_FILES = 150;
const BUNDLE_BYTES = 8 << 20;

interface OwnRecord {
  format: 1;
  wanted: string; // the hash of the site's manifest this was made for
  manifest: Manifest; // what there is of it
  bundles: Bundle[]; // where its on-demand files are
  without: string[]; // maps and campaigns that were left out
}
/** own.json: the release whose files the site's are, and the hashes of the files it gives itself. */
export interface OwnSite { release: string; open: string[] }

export interface Chosen { path: string; file: Blob }
/** A file the player offers, by its path in what was chosen. */
interface Piece { path: string; size: number; blob?: Blob; read(): Promise<Uint8Array> }

type Why = 'missing' | 'different' | 'unreadable' | 'not kept';
export interface Absent { path: string; why: Why }

/** What came of the player's choice, for the page to say. */
export interface Said {
  why?: string; // nothing could be done with it, in words for the player
  needed: Absent[]; // the game does not start without these
  maps: { name: string; why: Why }[]; // left out whole
  others: Absent[]; // on-demand files done without
  notKept?: string; // why the browser did not keep the files
}

/** Why a choice is of no use, in words for the player. */
class Unusable extends Error {}

const low = (path: string) => path.replace(/\\/g, '/').toLowerCase();

async function piecesOf(chosen: Chosen[]): Promise<Piece[]> {
  if (chosen.length === 1) {
    const { file } = chosen[0];
    const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 2).arrayBuffer()));
    if (head === 'PK') return (await readZip(file, 65000)).map((e) => ({ path: e.path, size: e.size, read: () => e.read() }));
    if (head === 'MZ') throw new Unusable('That is a program. If it is the installer of KaM Remake, run it on a Windows PC first, then choose the folder it has made.');
    throw new Unusable('That is a single file, and not a .zip file. Choose the folder KaM Remake is installed in, or a .zip file of it.');
  }
  return chosen.map(({ path, file }) => ({ path, size: file.size, blob: file, read: async () => new Uint8Array(await file.arrayBuffer()) }));
}

// Any of these tells where the game's folder begins
const MARKS = ['data/defines/unit.dat', 'data/sprites/guimain.rxx', 'data/text/text.eng.libx'];

/** The game's files in what was chosen, by lower-cased path in the game's folder. */
function findGame(pieces: Piece[], want: Manifest): Map<string, Piece> {
  const all = new Map(pieces.map((p) => [low(p.path), p]));
  const roots = new Set([...all.keys()].flatMap((k) => MARKS.filter((m) => k === m || k.endsWith(`/${m}`)).map((m) => k.slice(0, k.length - m.length))));
  const wanted = want.packs.flatMap((p) => p.files).map((f) => low(f.path));
  // The folder may hold more than one installation; the one that has most of what is needed counts
  let best: { root: string; has: number } | undefined;
  for (const root of roots) {
    const has = wanted.filter((w) => all.get(root + w)).length;
    if (!best || has > best.has) best = { root, has };
  }
  if (!best) throw new Unusable('There is no KaM Remake in it. Choose the folder that has KaM_Remake.exe in it.');
  const { root } = best;
  const inside = [...all].filter(([k]) => k.startsWith(root)).map(([k, p]) => [k.slice(root.length), p] as const);
  if (!inside.some(([k]) => k.startsWith('data/sprites/')) && inside.some(([k]) => k.startsWith('data/gfx/res/')))
    throw new Unusable('That is the original Knights and Merchants. The files needed are those of KaM Remake: choose the folder that has KaM_Remake.exe in it.');
  if (root === '' && inside.every(([k]) => k.startsWith('data/')))
    throw new Unusable('That is only the folder "data" of the game. Choose the one it is in, which has KaM_Remake.exe in it.');
  return new Map(inside);
}

// A file's bytes, checked: as they were read, as a handle that reads them, or both
interface Got { data?: Uint8Array; blob?: Blob }
type Source = (f: LazyFile & Pick<ManifestFile, 'part'>) => Promise<Got | Why>;

const fromFolder = (files: Map<string, Piece>): Source => async (f) => {
  const piece = files.get(low(f.path));
  if (!piece) return 'missing';
  const { at, of } = f.part ?? { at: 0, of: f.size };
  if (piece.size !== of) return 'different';
  try {
    const data = (await piece.read()).subarray(at, at + f.size);
    return (await hashOf(data)) === f.sha256 ? { data, blob: f.part ? undefined : piece.blob } : 'different';
  } catch {
    return 'unreadable';
  }
};

/** What was brought in before, by hash. */
function fromBefore({ manifest, bundles }: OwnRecord, cache: AssetCache): Source {
  const inside = [...manifest.packs.map((p) => ({ name: p.sha256, files: p.files })), ...bundles];
  const packed = new Map(inside.flatMap((p) => p.files.map((f) => [f.sha256, { pack: p.name, offset: f.offset }] as const)));
  const packs = new Map<string, Promise<Blob | undefined>>();
  const packOf = (sha: string) => packs.get(sha) ?? packs.set(sha, cache.get(sha)).get(sha)!;
  return async (f) => {
    const at = packed.get(f.sha256);
    const blob = at && (await packOf(at.pack))?.slice(at.offset, at.offset + f.size);
    return blob?.size === f.size ? { blob } : 'missing';
  };
}

/** The project's own files, from the site. */
const fromSite = (site: URL, open: Set<string>, get: typeof fetch): Source => async (f) => {
  if (!open.has(f.sha256)) return 'missing';
  const r = await get(new URL(`open/${f.sha256}`, site));
  const data = r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined;
  return data && (await hashOf(data)) === f.sha256 ? { data } : 'missing';
};

/** Several at once: reading a small file is mostly waiting. */
async function each<T>(items: T[], act: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (next < items.length) await act(items[next++]); }));
}

/** The map or campaign a file belongs to: its folder within Maps, MapsMP, Campaigns or Tutorials. */
const mapOf = (path: string): string | undefined => /^(?:Maps|MapsMP|Campaigns|Tutorials)\/[^/]+(?=\/)/i.exec(path)?.[0];
/** The game does not start without a pack that holds other files than those of maps and campaigns. */
const isNeeded = (p: ManifestPack) => p.files.some((f) => mapOf(f.path) === undefined);

interface Gathered { said: Said; own: { manifest: Manifest; blobs: Map<string, Blob> }; bundles: Bundle[] }

/** The files of these bundles, each as a handle into the bundle it is in. */
async function filesIn(bundles: Bundle[], cache: AssetCache): Promise<Map<string, Blob>> {
  const blobs = await cache.many(bundles.map((b) => b.name));
  return new Map(bundles.flatMap(({ name, files }) => files.flatMap((f) => {
    const blob = blobs.get(name);
    return blob ? [[f.sha256, blob.slice(f.offset, f.offset + f.size)] as const] : [];
  })));
}

/** Gets every file of `want` from the first source that has it, and keeps what came of it. */
async function gather(want: Manifest, sources: Source[], before: Bundle[], cache: AssetCache, progress: (part: number) => void): Promise<Gathered> {
  const said: Said = { needed: [], maps: [], others: [] };
  const own = { manifest: { ...want, packs: [], lazy: [] } as Manifest, blobs: new Map<string, Blob>() };
  const bundles: Bundle[] = [];
  const cached = new Set(await cache.keys());
  const onDemand = want.lazy.filter((f) => !/^bench\//i.test(f.path)); // the speed test's saves are the site's
  const total = [...want.packs, ...onDemand].reduce((n, f) => n + f.size, 0);
  let done = 0;

  const obtain: Source = async (f) => {
    let why: Why = 'missing';
    for (const source of sources) {
      const got = await source(f);
      if (typeof got !== 'string') return got;
      if (why === 'missing') why = got;
    }
    return why;
  };
  // Once the browser refuses one, the rest is not tried: it has no more room
  const keep = async (name: string, data: Blob | Uint8Array): Promise<boolean> => {
    if (cached.has(name)) return true;
    if (said.notKept !== undefined) return false;
    try {
      await cache.put(name, data);
      cached.add(name);
      return true;
    } catch (e) {
      said.notKept = e instanceof Error ? e.message || e.name : String(e);
      return false;
    }
  };

  const without = new Map<string, Why>(); // lower-cased path of a map -> why it is left out
  // What the game needs first: it tells what is wrong without looking at the rest. The list of
  // campaigns last: it leaves out those whose own pack is not whole
  const needed = want.packs.filter(isNeeded);
  const list = want.packs.filter((p) => p.id === 'campaigns');
  for (const pack of [...needed, ...want.packs.filter((p) => !needed.includes(p) && !list.includes(p)), ...list]) {
    const data = new Uint8Array(pack.size);
    await each(pack.files, async (f) => {
      const got = await obtain(f);
      done += f.size;
      progress(done / total);
      if (typeof got !== 'string') return data.set(got.data ?? new Uint8Array(await got.blob!.arrayBuffer()), f.offset);
      if (mapOf(f.path) === undefined) return void said.needed.push({ path: f.path, why: got });
      const map = mapOf(f.path) ?? f.path;
      if (!without.has(low(map))) {
        without.set(low(map), got);
        said.maps.push({ name: map, why: got });
      }
    });
    if (said.needed.length > 0) {
      if (pack === needed[needed.length - 1]) return { said, own, bundles };
      continue;
    }
    let mine = pack;
    let bytes = data;
    const files = pack.files.filter((f) => !without.has(low(mapOf(f.path) ?? f.path)));
    if (files.length === 0) continue;
    if (files.length < pack.files.length) {
      // A pack of its own, of the maps that are whole
      bytes = new Uint8Array(files.reduce((n, f) => n + f.size, 0));
      let offset = 0;
      const moved = files.map((f): ManifestFile => {
        bytes.set(data.subarray(f.offset, f.offset + f.size), offset);
        offset += f.size;
        return { ...f, offset: offset - f.size };
      });
      mine = { ...pack, sha256: await hashOf(bytes), size: bytes.length, files: moved };
    }
    if (!(await keep(mine.sha256, bytes))) own.blobs.set(mine.sha256, new Blob([bytes]));
    own.manifest.packs.push(mine);
  }

  // Files that are in a bundle from before stay there
  const there = new Map(before.filter((b) => cached.has(b.name)).flatMap((b) => b.files.map((f) => [f.sha256, { name: b.name, offset: f.offset }] as const)));
  const staying = new Map<string, ManifestFile[]>();
  const coming: LazyFile[][] = [];
  let room = 0;
  for (const f of onDemand) {
    const at = there.get(f.sha256);
    if (without.has(low(mapOf(f.path) ?? ''))) done += f.size;
    else if (at) {
      staying.set(at.name, [...staying.get(at.name) ?? [], { ...f, offset: at.offset }]);
      own.manifest.lazy.push(f);
      done += f.size;
    } else {
      if (coming.length === 0 || coming[coming.length - 1].length >= BUNDLE_FILES || room < f.size) {
        coming.push([]);
        room = BUNDLE_BYTES;
      }
      coming[coming.length - 1].push(f);
      room -= f.size;
    }
  }
  for (const [name, files] of staying) bundles.push({ name, files });
  for (const group of coming) {
    const got = new Map<LazyFile, Got>();
    await each(group, async (f) => {
      const g = await obtain(f);
      if (typeof g === 'string') said.others.push({ path: f.path, why: g });
      else got.set(f, g);
      done += f.size;
      progress(done / total);
    });
    const found = group.filter((f) => got.has(f));
    if (found.length === 0) continue;
    let offset = 0;
    const files = found.map((f): ManifestFile => ({ ...f, offset: (offset += f.size) - f.size }));
    const name = await hashOf(new TextEncoder().encode(files.map((f) => f.sha256).join()));
    const parts = found.map((f) => got.get(f)!).map((g) => (g.data ?? g.blob!) as BlobPart);
    if (await keep(name, new Blob(parts))) {
      bundles.push({ name, files });
      own.manifest.lazy.push(...found);
      continue;
    }
    // Not kept: for this visit there are the player's files themselves, but not those in a zip file
    for (const [f, { blob }] of got) {
      if (blob) {
        own.blobs.set(f.sha256, blob);
        own.manifest.lazy.push(f);
      } else said.others.push({ path: f.path, why: 'not kept' });
    }
  }
  progress(1);
  for (const [sha, blob] of await filesIn(bundles, cache)) own.blobs.set(sha, blob);
  for (const list of [said.needed, said.others]) list.sort((a, b) => (a.path < b.path ? -1 : 1));
  said.maps.sort((a, b) => (a.name < b.name ? -1 : 1));
  return { said, own, bundles };
}

async function readRecord(cache: AssetCache): Promise<OwnRecord | undefined> {
  try {
    const record = JSON.parse(await (await cache.get(RECORD))!.text()) as OwnRecord;
    return record.format === 1 ? record : undefined;
  } catch {
    return undefined;
  }
}

/** The names in the cache of all there is of the player's files. */
const inCache = ({ manifest, bundles }: { manifest: Manifest; bundles: Bundle[] }) => [...manifest.packs.map((p) => p.sha256), ...bundles.map((b) => b.name)];

/** What an ordinary visit leaves in the cache for those the player plays from own files. */
export async function keptForOwn(cache: AssetCache): Promise<string[]> {
  const record = await readRecord(cache);
  return record ? [RECORD, ...inCache(record)] : [RECORD];
}

export interface OwnHost {
  /** Asks the player for the folder; `said` is what came of the choice before. */
  choose(site: OwnSite, said?: Said): Promise<Chosen[]>;
  /** Shows what the game will do without, until the player has read it. */
  show(site: OwnSite, said: Said): Promise<void>;
  progress(part: number): void;
}

export interface OwnFiles {
  own: { manifest: Manifest; blobs: Map<string, Blob> };
  keep: string[]; // the record, and what an ordinary visit uses
  asked: boolean; // the player has just chosen
  news: string[]; // maps new on the site which are not in the player's files
}

/** The player's own files, brought in earlier or now. `again`: ask even if they are here. */
export async function ownFiles(site: URL, cache: AssetCache, host: OwnHost, again = false, get: typeof fetch = fetch): Promise<OwnFiles> {
  const want = await readManifest(site, get);
  const wanted = await hashOf(new TextEncoder().encode(JSON.stringify(want)));
  const keep = [RECORD, ...namedBy(want)];
  const record = await readRecord(cache);
  const cached = new Set(await cache.keys());
  const intact = record && inCache(record).every((name) => cached.has(name));
  if (intact && record.wanted === wanted && !again)
    return { own: { manifest: record.manifest, blobs: await filesIn(record.bundles, cache) }, keep: [...keep, ...inCache(record)], asked: false, news: [] };

  const r = await get(new URL('own.json', site), { cache: 'no-cache' });
  if (!r.ok) throw new Error(`own.json: HTTP ${r.status}`);
  const about = (await r.json()) as OwnSite;
  const others = [...(record ? [fromBefore(record, cache)] : []), fromSite(site, new Set(about.open), get)];
  const finish = async ({ said, own, bundles }: Gathered, asked: boolean): Promise<OwnFiles> => {
    const without = said.maps.map((m) => m.name);
    if (said.notKept === undefined) {
      const text = JSON.stringify({ format: 1, wanted, manifest: own.manifest, bundles, without } satisfies OwnRecord);
      await cache.put(RECORD, new Blob([text])).catch((e) => { said.notKept = String(e); });
    }
    return { own, keep: [...keep, ...inCache({ manifest: own.manifest, bundles })], asked, news: record ? without.filter((m) => !record.without.includes(m)) : [] };
  };

  let said: Said | undefined;
  if (record && !again) {
    const made = await gather(want, others, record.bundles, cache, host.progress);
    if (made.said.needed.length === 0) return finish(made, false);
    said = { why: 'This page has been updated and needs files it did not need before. Please choose the folder again.', needed: [], maps: [], others: [] };
  }
  for (;;) {
    const chosen = await host.choose(about, said);
    try {
      const made = await gather(want, [fromFolder(findGame(await piecesOf(chosen), want)), ...others], record?.bundles ?? [], cache, host.progress);
      said = made.said;
      if (said.needed.length > 0) continue;
      const files = await finish(made, true);
      if (said.maps.length > 0 || said.others.length > 0 || said.notKept !== undefined) await host.show(about, said);
      return files;
    } catch (e) {
      if (!(e instanceof Unusable || e instanceof ZipError)) throw e;
      said = { why: e instanceof ZipError ? `That file cannot be used: ${e.message}.` : e.message, needed: [], maps: [], others: [] };
    }
  }
}
