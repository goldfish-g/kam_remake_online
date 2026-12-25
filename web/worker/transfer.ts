// Saves, replays and maps out of the browser and in again (Docs/WebPort/DESIGN.md 6.5; work package
// P6.6). Out: a folder of the game, or everything the player has made, as a zip file whose paths
// are those of the game's folder, so that it can be unpacked into the desktop game. In: such a
// file, or the files and folders of the desktop game as they are.
//
// Files that come in may be a stranger's. They are sorted into saved games, maps and campaign
// progress by what they are, and nothing else is taken; names and contents are checked against what
// the game itself would write; each thing goes into the one folder it belongs in; and what is there
// already is replaced only when the player has said so (`Choice`).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { pathKey } from '../wasi/vfs.ts';
import type { MemFS, VDir } from '../wasi/vfs.ts';
import { ZipError, inflate, readZip, writeZip } from './zip.ts';

export const GAME = '/kmr';
export type Folder = 'Saves' | 'SavesMP' | 'SavesCMP' | 'Maps' | 'MapsMP' | 'MapsDL';
const FOLDERS: Folder[] = ['Saves', 'SavesMP', 'SavesCMP', 'Maps', 'MapsMP', 'MapsDL'];
/** A folder as the game's code numbers it (KMR_FOLDER_ in KM_HostAPI). */
export const folderNumber = (folder: Folder): number => FOLDERS.indexOf(folder);
export type Kind = 'save' | 'map' | 'progress';
const kindOf = (folder: Folder): Kind => (folder === 'SavesCMP' ? 'progress' : folder.startsWith('Saves') ? 'save' : 'map');

/** A saved game is these, all named after it; the game lists it only with the first three. */
const SAVE_NEEDS = ['sav', 'bas', 'rpl'];
const SAVE_FILES = [...SAVE_NEEDS, 'spt', 'sloc'];
/** What the game itself passes on with a map (KM_NetFileTransfer), and nothing else. */
const MAP_FILES = ['dat', 'map', 'txt', 'script', 'libx', 'wav', 'ogg', 'pdf', 'tiles'];

const MB = 1048576;
const LIMITS = { things: 1000, file: 64 * MB, all: 256 * MB, header: 8 * MB, progress: MB, mapSize: 256, hands: 27 };

export interface Offered {
  path: string; // the file's name, or its path within the folder the player chose
  blob: Blob;
}

/** One saved game, map or campaign's progress that came in, checked but not stored. */
export interface Item {
  kind: Kind;
  folder: Folder;
  name: string;
  about: string; // what the player can tell it by
  /** new; the very same is there; another of this name is there; the game's own map has the name. */
  state: 'new' | 'same' | 'exists' | 'game';
  there?: string; // `about` of the one that is there
  files: { name: string; data: Uint8Array<ArrayBuffer> }[]; // name: from the item's folder on
}
export interface Refused { name: string; why: string }
export type Choice = 'bring' | 'replace' | 'both' | 'skip';

/** A reason to refuse something, in words for the player. */
class Refusal extends Error {}

const low = (s: string) => s.toLowerCase();
const extension = (name: string) => /\.([^.]*)$/.exec(low(name))?.[1] ?? '';
const without = (name: string) => name.replace(/\.[^.]*$/, '');

/**
 * Whether a file or folder of the game may have this name. The game's own rule is
 * TKMFilenameEdit's (KM_ControlsEdit); besides, a name must work on Windows, where an exported
 * save may go, and must not read as another than it is.
 */
export function nameProblem(name: string, longest = 100): string | undefined {
  if (name.trim() === '') return 'it has no name';
  if (name.length > longest) return 'its name is too long';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f<>\u00b0|"\\/:*?]/.test(name)) return 'its name has characters a file cannot have';
  if (/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|\p{Cs}/u.test(name)) return 'its name has hidden characters';
  if (/^\s|^\.|[\s.]$/.test(name)) return 'its name begins or ends with a space or a dot';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) return 'Windows does not allow its name';
  return undefined;
}
const LONGEST_SAVE = 50; // MAX_SAVENAME_LENGTH

/** Saves the game keeps for itself, none of the player's. */
const internal = (name: string) => /^(basesave|downloaded$|crashreport$)/i.test(name);
/** The game's automatic saves, which it renames and deletes as it makes new ones. */
const automatic = (name: string) => /^autosave(\d+|_after_pt_end)$/i.test(name);

/** Reads what the game's streams write (KM_CommonClasses); reading past the end refuses the file. */
class Reader {
  at = 0;
  private v: DataView;
  private data: Uint8Array;
  constructor(data: Uint8Array) {
    this.data = data;
    this.v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private take(n: number): number {
    const at = this.at;
    if (at + n > this.data.length) throw new Refusal('it is damaged or not complete');
    this.at += n;
    return at;
  }
  skip(n: number): void { this.take(n); }
  byte(): number { return this.data[this.take(1)]; }
  word(): number { return this.v.getUint16(this.take(2), true); }
  cardinal(): number { return this.v.getUint32(this.take(4), true); }
  double(): number { return this.v.getFloat64(this.take(8), true); }
  bytes(n: number): Uint8Array { const at = this.take(n); return this.data.subarray(at, at + n); }
  ansi(): string { return String.fromCharCode(...this.bytes(this.word())); }
  wide(): string {
    const n = this.word();
    const at = this.take(n * 2);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.v.getUint16(at + i * 2, true));
    return s;
  }
  left(): number { return this.data.length - this.at; }
}

/** Whether a stream begins with this marker (PlaceMarker). */
const marked = (data: Uint8Array, marker: string) => data.length >= marker.length + 2 && new Reader(data).word() === marker.length
  && String.fromCharCode(...data.subarray(2, 2 + marker.length)) === marker;

const printable = (s: string) => s.replace(/[^\p{L}\p{N}\p{P}\p{S}\p{Zs}]/gu, '').slice(0, 80);
const clock = (ticks: number) => {
  const s = Math.floor(ticks / 10);
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export interface SaveHead { version: string; title: string; ticks: number; saved: Date }

/**
 * Checks the beginning of a .sav or .bas file as the game reads it when it lists saves
 * (TKMSaveInfo.ScanSave, TKMGameInfo.Load), and that its parts are as long as they say. The number
 * of players matters most: the game fills arrays by it and checks nothing.
 */
export async function readSave(data: Uint8Array<ArrayBuffer>): Promise<SaveHead> {
  const file = new Reader(data);
  if (file.byte() > 1 || file.ansi() !== 'Header') throw new Refusal('it is not a saved game of this game');
  const packed = file.byte();
  const size = file.cardinal();
  let head = file.bytes(size) as Uint8Array<ArrayBuffer>;
  if (packed > 1) throw new Refusal('it is damaged');
  if (packed === 1) head = await inflate(new Blob([head]), 'deflate', LIMITS.header);
  if (file.ansi() !== 'BodyCompressed' || file.byte() > 1 || file.cardinal() > file.left()) throw new Refusal('it is damaged or not complete');

  const h = new Reader(head);
  if (h.ansi() !== 'KaM_GameInfo') throw new Refusal('it is not a saved game of this game');
  const version = h.ansi();
  if (!/^r\d{1,6}$/.test(version)) throw new Refusal('it does not say which version of the game made it');
  h.skip(12);
  const title = h.wide();
  const ticks = h.cardinal();
  const saved = new Date(Math.round((h.double() - 25569) * 86400000)); // days since 1899-12-30, UTC
  h.skip(2);
  const [x, y] = [h.cardinal(), h.cardinal()];
  const hands = h.byte();
  if (x < 1 || x > LIMITS.mapSize || y < 1 || y > LIMITS.mapSize || hands > LIMITS.hands) throw new Refusal('it is damaged');
  for (let i = 0; i < hands; i++) {
    h.skip(4);
    h.skip(h.word()); // the player's name
    h.skip(9);
  }
  return { version, title: printable(title), ticks, saved };
}

const describeSave = (h: SaveHead, zone?: string) => {
  const when = Number.isNaN(h.saved.getTime()) || h.saved.getFullYear() < 2000 ? '' : `, saved ${h.saved.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })}`;
  return `${h.title || 'a game'}, ${clock(h.ticks)} played${when}`;
};

/** The size of a map, from the beginning of its .map file (LoadMapHeader). */
export function readMap(data: Uint8Array): { x: number; y: number } {
  const r = new Reader(data);
  let x = r.cardinal();
  if (x === 0) {
    if (!/^r\d{1,6}$/.test(r.wide())) throw new Refusal('its .map file is damaged');
    r.skip(4);
    x = r.cardinal();
  }
  const y = r.cardinal();
  if (x < 1 || x > LIMITS.mapSize || y < 1 || y > LIMITS.mapSize) throw new Refusal('its .map file is damaged or from another game');
  return { x, y };
}

/** A mission file is text, plain or hidden with one byte (ReadMissionFile), and holds commands. */
function checkMission(data: Uint8Array): void {
  const has = (key: number) => {
    const wanted = [...'!SET'].map((c) => c.charCodeAt(0) ^ key);
    for (let i = 0; i + 4 <= data.length; i++) if (wanted.every((w, k) => data[i + k] === w)) return true;
    return false;
  };
  if (!has(0) && !has(239)) throw new Refusal('its .dat file is not a mission of this game');
}

/**
 * A campaign's progress is a small XML file of the game's own (TKMCampaignSavedData.SaveProgress):
 * elements and attributes only, all of names it knows. Anything else is refused, as the game reads
 * the file while it starts. Returns what the player can tell it by.
 */
export function checkProgress(data: Uint8Array, id: string): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new Refusal('it is damaged');
  }
  const open: string[] = [];
  let rest = text.replace(/^\ufeff?\s*(<\?xml [^<>?]*\?>)?\s*/, '');
  let own: Map<string, string> | undefined;
  let elements = 0;
  while (rest !== '') {
    const m = /^<(\/?)([A-Za-z]\w{0,40})((?:\s+[A-Za-z]\w{0,40}="[^"<>]*")*)\s*(\/?)>\s*/.exec(rest);
    if (!m || (open.length === 0 && elements > 0)) throw new Refusal('it is damaged or not a campaign\'s progress');
    rest = rest.slice(m[0].length);
    if (m[1]) {
      if (open.pop() !== m[2] || m[3] || m[4]) throw new Refusal('it is damaged');
      continue;
    }
    if (++elements > 300 || open.length > 3 || !/^(root|campaign|missions|mission\d{1,3}|scriptData)$/i.test(open.length ? m[2] : 'root'))
      throw new Refusal('it is not a campaign\'s progress');
    const attributes = new Map([...m[3].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    for (const [name, value] of attributes)
      // The game writes the number of missions as $0000000E
      if (/^(unlockedMission|count|bestCompletedDifficulty)$/.test(name) && !/^(-?\d{1,4}|\$0{0,6}[\dA-F]{1,2})$/i.test(value)) throw new Refusal('it is damaged');
    if (m[2] === 'campaign') own = attributes;
    if (!m[4]) open.push(m[2]);
  }
  if (open.length > 0 || low(own?.get('id') ?? '') !== low(id)) throw new Refusal('it is damaged or not a campaign\'s progress');
  const missions = Number(own!.get('unlockedMission') ?? 0) + 1;
  return `progress in the campaign ${printable(own!.get('name') ?? '') || id}: ${missions === 1 ? 'the first mission is' : `${missions} missions are`} open`;
}

interface Found {
  segments: string[];
  size: number;
  read(): Promise<Uint8Array<ArrayBuffer>>;
}

const why = (e: unknown) => {
  if (e instanceof Refusal || e instanceof ZipError) return e.message;
  return `the browser could not read it (${e instanceof Error ? e.message : e})`;
};

const partsOf = (path: string) => path.normalize('NFC').replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');

/** Every file offered, those in zip files too. The first part of a path says which file it was in. */
async function openAll(offered: Offered[], refused: Refused[]): Promise<Found[]> {
  const found: Found[] = [];
  let zips = 0;
  for (const { path, blob } of offered) {
    const start = new Uint8Array(await blob.slice(0, 4).arrayBuffer().catch(() => new ArrayBuffer(0)));
    const begins = (...b: number[]) => b.every((v, i) => start[i] === v);
    if (begins(0x52, 0x61, 0x72, 0x21) || begins(0x37, 0x7a, 0xbc, 0xaf)) {
      refused.push({ name: path, why: 'only zip files can be opened here; unpack it and choose the files in it' });
      continue;
    }
    if (!begins(0x50, 0x4b, 3, 4) && !begins(0x50, 0x4b, 5, 6)) {
      if (low(path).endsWith('.zip')) refused.push({ name: path, why: 'it is damaged or not a zip file' });
      else found.push({ segments: ['', ...partsOf(path)], size: blob.size, read: async () => new Uint8Array(await blob.arrayBuffer()) });
      continue;
    }
    try {
      zips++;
      for (const e of await readZip(blob)) {
        const segments = partsOf(e.path);
        // An archive that points out of its own folder is not an accident
        if (segments.includes('..') || /^[/\\]|^[A-Za-z]:/.test(e.path)) throw new Refusal('it tries to write outside the game\'s folders');
        // What macOS adds to an archive is not the player's
        if (segments[0] !== '__MACOSX') found.push({ segments: [`zip ${zips}`, ...segments], size: e.size, read: e.read });
      }
    } catch (e) {
      refused.push({ name: path, why: why(e) });
      // Nothing of a file refused as a whole is taken
      for (let i = found.length; i-- > 0;) if (found[i].segments[0] === `zip ${zips}`) found.splice(i, 1);
    }
  }
  return found;
}

/** A group of files that belong together, by name only: nothing of them has been read. */
interface Group { kind: Kind; folder: Folder; name: string; files: { name: string; file: Found }[] }

function sortOut(found: Found[], refused: Refused[]): { groups: Group[]; left: number } {
  const dirs = new Map<string, Map<string, Found>>(); // folder, lower case -> file name, lower case -> file
  for (const f of found) {
    const dir = low(f.segments.slice(0, -1).join('/'));
    if (!dirs.has(dir)) dirs.set(dir, new Map());
    const files = dirs.get(dir)!;
    const name = low(f.segments[f.segments.length - 1]);
    if (!files.has(name)) files.set(name, f);
  }
  const hasMap = (files: Map<string, Found>) => [...files.keys()].some((k) => extension(k) === 'map' && files.has(`${without(k)}.dat`));
  const mapDirs = [...dirs].filter(([, files]) => hasMap(files)).map(([dir]) => dir);
  const groups: Group[] = [];
  const used = new Set<Found>();
  // The folder of the game something lay in, if its path says so
  const lay = (dir: string): Folder | undefined => {
    const parts = dir.split('/');
    return FOLDERS.find((f) => low(f) === parts[parts.length - 2]) ?? FOLDERS.find((f) => low(f) === parts[parts.length - 1]);
  };
  for (const [dir, files] of dirs) {
    const base = (f: Found) => without(f.segments[f.segments.length - 1]);
    // Maps: a folder with a .dat and a .map of one name. All that is in it, and in the folders
    // within it, belongs to the map; loose files belong to it by name
    for (const [key, file] of files) {
      if (extension(key) !== 'map') continue;
      const name = base(file);
      if (!files.has(`${without(key)}.dat`)) {
        refused.push({ name, why: `the map's .dat file is missing; choose the map's whole folder or all its files` });
        used.add(file);
        continue;
      }
      const parent = dir.split('/').slice(0, -1).join('/');
      const loose = !dir.includes('/') && !dir.startsWith('zip');
      const files_: Group['files'] = [];
      for (const [d, inside] of dirs) {
        if (d !== dir && (loose || !d.startsWith(`${dir}/`) || mapDirs.some((m) => m.length > dir.length && `${d}/`.startsWith(`${m}/`)))) continue;
        for (const [k, f] of inside) {
          if (!MAP_FILES.includes(extension(k)) || used.has(f)) continue;
          if (loose && !k.startsWith(`${without(key)}.`) && extension(k) !== 'script') continue;
          // Another map in the same folder keeps its own files
          if (d === dir && /\.(dat|map)$/.test(k) && without(k) !== without(key)) continue;
          files_.push({ name: f.segments.slice(file.segments.length - 1).join('/'), file: f });
        }
      }
      files_.forEach((f) => used.add(f.file));
      if (dirs.get(parent)?.has('info.cmp')) {
        refused.push({ name, why: 'it is part of a campaign, which cannot be brought in yet' });
        continue;
      }
      // Not MapsDL, where the game keeps what a multiplayer host sent: from there its list of single
      // maps shows only those made for it
      const folder = lay(dir);
      groups.push({ kind: 'map', folder: folder && kindOf(folder) === 'map' ? folder : 'Maps', name, files: files_ });
    }
    // Saved games: files of one name
    for (const key of new Set([...files.keys()].filter((k) => SAVE_NEEDS.includes(extension(k))).map(without))) {
      const some = files.get(`${key}.sav`) ?? files.get(`${key}.bas`) ?? files.get(`${key}.rpl`)!;
      const name = base(some);
      const own = SAVE_FILES.flatMap((e) => files.get(`${key}.${e}`) ?? []);
      own.forEach((f) => used.add(f));
      if (internal(name)) continue;
      const missing = SAVE_NEEDS.filter((e) => !files.has(`${key}.${e}`));
      if (missing.length > 0) {
        refused.push({ name, why: `its .${missing.join(' and .')} file is missing; a saved game is a .sav, a .bas and an .rpl file, choose all of them` });
        continue;
      }
      const folder = lay(dir);
      groups.push({
        kind: 'save', name, folder: folder && kindOf(folder) === 'save' ? folder : files.has(`${key}.sloc`) ? 'SavesMP' : 'Saves',
        files: own.map((f) => ({ name: f.segments[f.segments.length - 1], file: f })),
      });
    }
    if (dir.split('/').pop() === 'savescmp') {
      for (const [key, file] of files) {
        if (extension(key) !== 'xml') continue;
        used.add(file);
        groups.push({ kind: 'progress', folder: 'SavesCMP', name: base(file), files: [{ name: file.segments[file.segments.length - 1], file }] });
      }
    }
  }
  return { groups, left: found.filter((f) => !used.has(f)).length };
}

const filesAt = (fs: MemFS, dir: VDir) => [...fs.files(dir)];
const placeOf = (item: { kind: Kind; folder: Folder; name: string }) =>
  (item.kind === 'progress' ? `${GAME}/${item.folder}/${item.name}.xml` : `${GAME}/${item.folder}/${item.name}`);
const bytesAt = (fs: MemFS, path: string) => fs.readFile(path);

const equal = (a: Uint8Array, b: Uint8Array | undefined) => {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Says of an item whether something is in its place, and what. */
async function compare(fs: MemFS, item: Item, zone?: string): Promise<void> {
  const place = placeOf(item);
  const there = fs.resolve(fs.root, place);
  if (!there) return;
  const pathIn = (name: string) => (item.kind === 'progress' ? place : `${place}/${name}`);
  if (item.files.every((f) => equal(f.data, bytesAt(fs, pathIn(f.name))))) {
    item.state = 'same';
    return;
  }
  item.state = there.kind === 'dir' && filesAt(fs, there).some(({ path }) => fs.base.has(pathKey(path))) ? 'game' : 'exists';
  if (item.kind === 'save') {
    const sav = bytesAt(fs, `${place}/${item.name}.sav`);
    item.there = sav && await readSave(sav.slice()).then((h) => describeSave(h, zone), () => undefined);
  } else if (item.kind === 'progress') {
    try {
      item.there = checkProgress(bytesAt(fs, place)!, item.name);
    } catch { /* it cannot be described */ }
  } else {
    try {
      const { x, y } = readMap(bytesAt(fs, `${place}/${item.name}.map`)!);
      item.there = `a map of ${x} x ${y}`;
    } catch { /* it cannot be described */ }
  }
}

/**
 * Looks through what the player offers. Nothing is stored; `items` can be, `refused` says what is
 * wrong with the rest, and `left` counts files that are none of these things.
 */
export async function examine(offered: Offered[], fs: MemFS, version: string, zone?: string): Promise<{ items: Item[]; refused: Refused[]; left: number }> {
  const refused: Refused[] = [];
  const { groups, left } = sortOut(await openAll(offered, refused), refused);
  const items: Item[] = [];
  let all = 0;
  for (const g of groups) {
    try {
      const problem = nameProblem(g.name, g.kind === 'save' ? LONGEST_SAVE : undefined);
      if (problem) throw new Refusal(problem);
      if (items.length >= LIMITS.things) throw new Refusal('there are too many things at once');
      if (g.kind === 'progress' && !/^\w{1,20}$/.test(g.name)) throw new Refusal('it is not a campaign\'s progress');
      const files: Item['files'] = [];
      for (const { name, file } of g.files) {
        for (const part of name.split('/')) {
          const p = nameProblem(part);
          if (p) throw new Refusal(`one of its files cannot be taken: ${p}`);
        }
        all += file.size;
        if (file.size > (g.kind === 'progress' ? LIMITS.progress : LIMITS.file)) throw new Refusal('it is too large');
        if (all > LIMITS.all) throw new Refusal(`more than ${LIMITS.all / MB} MB at once; choose fewer files at a time`);
        files.push({ name, data: await file.read() });
      }
      // An automatic save would soon make room for a newer one of that name
      const name = automatic(g.name) ? `${g.name} imported` : g.name;
      const item: Item = { kind: g.kind, folder: g.folder, name, about: '', state: 'new', files: renamed(files, g.name, name) };
      const file = (e: string) => item.files.find((f) => low(f.name) === low(`${name}.${e}`))!.data;
      if (g.kind === 'save') {
        const head = await readSave(file('sav'));
        const first = await readSave(file('bas'));
        const other = [head, first].find((h) => h.version !== version);
        if (other) throw new Refusal(`version ${other.version} of the game made it, and this is ${version}, which cannot open it`);
        if (!marked(file('rpl'), 'GIPCompressed')) throw new Refusal('its .rpl file is damaged');
        const points = item.files.find((f) => extension(f.name) === 'spt');
        if (points && !marked(points.data, 'SavePoints')) throw new Refusal('its .spt file is damaged');
        item.about = describeSave(head, zone);
      } else if (g.kind === 'map') {
        const { x, y } = readMap(file('map'));
        checkMission(file('dat'));
        item.about = `a map of ${x} x ${y}`;
      } else {
        item.about = checkProgress(files[0].data, g.name);
      }
      await compare(fs, item, zone);
      items.push(item);
    } catch (e) {
      refused.push({ name: g.name, why: why(e) });
    }
  }
  return { items, refused, left };
}

/** The files of an item under another name: the game finds them by it. */
function renamed(files: Item['files'], from: string, to: string): Item['files'] {
  return files.map((f) => (low(f.name).startsWith(`${low(from)}.`) ? { ...f, name: to + f.name.slice(from.length) } : f));
}

function freeName(fs: MemFS, item: Item): string {
  for (let n = 2; ; n++) {
    const end = ` (${n})`;
    const name = item.name.slice(0, (item.kind === 'save' ? LONGEST_SAVE : 100) - end.length).trimEnd() + end;
    if (!fs.resolve(fs.root, placeOf({ ...item, name }))) return name;
  }
}

/** Puts an item into the game's folders as the player chose. Returns its name there. */
export function store(fs: MemFS, item: Item, choice: Choice): string | undefined {
  if (choice === 'skip' || item.state === 'same') return undefined;
  const there = fs.resolve(fs.root, placeOf(item));
  // Without the player's word nothing is replaced: another import may have taken the place since.
  // The game's own maps never are
  const own = there?.kind === 'dir' && filesAt(fs, there).some(({ path }) => fs.base.has(pathKey(path)));
  const replace = there !== undefined && choice === 'replace' && !own;
  if (there && !replace && item.kind === 'progress') return undefined; // one file for each campaign
  const name = there && !replace ? freeName(fs, item) : item.name;
  if (there && replace) {
    fs.mark(there);
    fs.detach(there.parent!, there.name);
  }
  const files = name === item.name ? item.files : renamed(item.files, item.name, name);
  const place = placeOf({ ...item, name });
  for (const f of files) fs.mark(fs.writeFile(item.kind === 'progress' ? place : `${place}/${f.name}`, f.data));
  return name;
}

/** The files of one save or map, with their paths in the game's folder. */
function filesOf(fs: MemFS, folder: Folder, dir: VDir): { path: string; data: Uint8Array<ArrayBuffer>; time: Date }[] {
  const wanted = kindOf(folder) === 'save' ? SAVE_FILES : MAP_FILES;
  return filesAt(fs, dir).filter(({ path }) => wanted.includes(extension(path))).map(({ path, file }) => {
    if (!fs.materialize(file)) throw new Error(`${file.name} could not be fetched; are you offline?`);
    return { path: path.slice(GAME.length + 1), data: file.data.slice(0, file.size) as Uint8Array<ArrayBuffer>, time: new Date(Number(file.mtime / 1_000_000n)) };
  });
}

/** One save or map, by its folder: `/kmr/Saves/My game`. */
export async function exportOne(fs: MemFS, path: string): Promise<{ name: string; blob: Blob }> {
  const parts = path.replace(/\\/g, '/').split('/').filter((p) => p !== '');
  const folder = FOLDERS.find((f) => low(f) === low(parts[parts.length - 2] ?? ''));
  const dir = fs.resolve(fs.root, path);
  if (!folder || kindOf(folder) === 'progress' || dir?.kind !== 'dir') throw new Error('there is nothing to save to a file');
  return { name: `KaM ${kindOf(folder)} - ${dir.name}.zip`, blob: await writeZip(filesOf(fs, folder, dir)) };
}

/** Whether the player has made or changed this file; `kept` has the keys of what the browser keeps. */
type Kept = (key: string) => boolean;

function own(fs: MemFS, kept: Kept): { folder: Folder; dir?: VDir; path?: string }[] {
  const list: { folder: Folder; dir?: VDir; path?: string }[] = [];
  for (const folder of FOLDERS) {
    const at = fs.resolve(fs.root, `${GAME}/${folder}`);
    if (at?.kind !== 'dir') continue;
    for (const node of at.children.values()) {
      if (folder === 'SavesCMP') {
        if (node.kind === 'file' && extension(node.name) === 'xml') list.push({ folder, path: fs.pathOf(node) });
      } else if (node.kind === 'dir' && !(kindOf(folder) === 'save' && internal(node.name))) {
        const names = filesAt(fs, node).filter(({ path }) => (kindOf(folder) === 'save' ? SAVE_FILES : MAP_FILES).includes(extension(path)));
        const whole = kindOf(folder) === 'save' ? SAVE_NEEDS : ['dat', 'map'];
        if (whole.every((e) => node.children.has(low(`${node.name}.${e}`))) && names.some(({ path }) => kept(pathKey(path)))) list.push({ folder, dir: node });
      }
    }
  }
  return list;
}

/** How much the player has: for the window that offers to take it along. */
export function count(fs: MemFS, kept: Kept): { saves: number; maps: number; progress: number; bytes: number } {
  const r = { saves: 0, maps: 0, progress: 0, bytes: 0 };
  for (const o of own(fs, kept)) {
    if (o.dir) {
      r[kindOf(o.folder) === 'save' ? 'saves' : 'maps']++;
      for (const { path, file } of fs.files(o.dir)) if ([...SAVE_FILES, ...MAP_FILES].includes(extension(path))) r.bytes += file.size;
    } else r.progress++;
  }
  return r;
}

/** Everything the player has made: saves, maps and how far the campaigns are. */
export async function exportAll(fs: MemFS, kept: Kept, now = new Date()): Promise<{ name: string; blob: Blob }> {
  const files = own(fs, kept).flatMap((o) => (o.dir ? filesOf(fs, o.folder, o.dir)
    : [{ path: o.path!.slice(GAME.length + 1), data: fs.readFile(o.path!)!.slice() as Uint8Array<ArrayBuffer> }]));
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return { name: `KaM saves and maps ${day}.zip`, blob: await writeZip(files) };
}
