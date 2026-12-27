// Saves, replays and maps out of the browser and in again (Docs/WebPort/DESIGN.md 6.5; work packages
// P6.6 and P6.17), and campaigns, music and graphics of the player's own. Out: a folder of the game, or everything the player has made, as a zip file whose paths
// are those of the game's folder, so that it can be unpacked into the desktop game. In: such a
// file, or the files and folders of the desktop game as they are.
//
// Files that come in may be a stranger's. They are sorted into saved games, maps, campaigns,
// a campaign's progress, music and graphics by what they are, and nothing else is taken; names and contents are checked against what
// the game itself would write; each thing goes into the one folder it belongs in; and what is there
// already is replaced only when the player has said so (`Choice`).
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { pathKey } from '../wasi/vfs.ts';
import type { MemFS, VDir, VNode } from '../wasi/vfs.ts';
import { ZipError, inflate, readZip, writeZip } from './zip.ts';

export const GAME = '/kmr';
export type Folder = 'Saves' | 'SavesMP' | 'SavesCMP' | 'Maps' | 'MapsMP' | 'MapsDL' | 'Campaigns' | 'Music' | 'Modding graphics';
const FOLDERS: Folder[] = ['Saves', 'SavesMP', 'SavesCMP', 'Maps', 'MapsMP', 'MapsDL', 'Campaigns', 'Music', 'Modding graphics'];
/** A folder as the game's code numbers it (KMR_FOLDER_ in KM_HostAPI). */
export const folderNumber = (folder: Folder): number => FOLDERS.indexOf(folder);
export type Kind = 'save' | 'map' | 'progress' | 'campaign' | 'music' | 'graphics';
const KINDS: Record<Folder, Kind> = {
  Saves: 'save', SavesMP: 'save', SavesCMP: 'progress', Maps: 'map', MapsMP: 'map', MapsDL: 'map',
  Campaigns: 'campaign', Music: 'music', 'Modding graphics': 'graphics',
};
const kindOf = (folder: Folder): Kind => KINDS[folder];
/** These are one file each in their folder; the others have a folder of their own. */
const isFile = (kind: Kind) => kind === 'progress' || kind === 'music';

/** A saved game is these, all named after it; the game lists it only with the first three. */
const SAVE_NEEDS = ['sav', 'bas', 'rpl'];
const SAVE_FILES = [...SAVE_NEEDS, 'spt', 'sloc'];
/** What the game itself passes on with a map (KM_NetFileTransfer), and nothing else. */
const MAP_FILES = ['dat', 'map', 'txt', 'script', 'libx', 'wav', 'ogg', 'pdf', 'tiles'];
/** A campaign has info.cmp and its pictures, and a folder for each mission, with briefings read aloud. */
const CAMPAIGN_FILES = [...MAP_FILES, 'cmp', 'rxx', 'mp3', 'mp2'];
/** What the game's player of music takes (TKMMusicLib.ScanTracks). */
const MUSIC_FILES = ['mp3', 'mp2', 'mp1', 'ogg', 'wav'];
/** A picture instead of one of the game's: which of its lists and which number, its masks, its offsets, or
 *  no picture at all ("Modding graphics", KM_ResSprites). */
const PICTURE = /^[1-7]_(\d{1,5})([am]?\.png|\.txt)?$/i;
const wantedIn = (kind: Kind, name: string): boolean => (kind === 'graphics' ? PICTURE.test(name)
  : { save: SAVE_FILES, map: MAP_FILES, progress: ['xml'], campaign: CAMPAIGN_FILES, music: MUSIC_FILES }[kind].includes(extension(name)));

const MB = 1048576;
const LIMITS = { things: 1000, file: 64 * MB, all: 256 * MB, header: 8 * MB, progress: MB, mapSize: 256, hands: 27, missions: 64, nodes: 64, picture: 2048, pictures: 30000 };

export interface Offered {
  path: string; // the file's name, or its path within the folder the player chose
  blob: Blob;
}

/** One saved game, map or campaign's progress that came in, checked but not stored. */
export interface Item {
  kind: Kind;
  folder: Folder;
  name: string;
  title: string; // what the player knows it by: the name, or the campaign's
  id?: string; // a campaign's three letters, which its missions and its progress are named after
  /** new; the very same is there; another of this name is there; the game's own map has the name. */
  state: 'new' | 'same' | 'exists' | 'game';
  tells?: Tells;
  there?: Tells; // the one that is there, as far as it can be read
  files: { name: string; data: Uint8Array<ArrayBuffer> }[]; // name: from the item's folder on
}
/** What tells two of one name apart: when a game was saved, which mission of a campaign is open. */
export interface Tells { saved?: number; open?: number }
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

const savedAt = ({ saved }: SaveHead): Tells => (saved.getFullYear() >= 2000 ? { saved: saved.getTime() } : {});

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
 * the file while it starts.
 */
export function checkProgress(data: Uint8Array, id: string): { title: string; open: number } {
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
  return { title: printable(own!.get('name') ?? '') || id, open: Number(own!.get('unlockedMission') ?? 0) + 1 };
}

/** Reads info.cmp (TKMCampaignSpec.LoadCMP), whose numbers the game takes as they are. */
export function readCampaign(data: Uint8Array): { id: string; missions: number } {
  const r = new Reader(data);
  const id = String.fromCharCode(...r.bytes(r.word() === 3 ? 3 : r.left() + 1));
  if (!/^[A-Za-z0-9]{3}$/.test(id)) throw new Refusal('its info.cmp is damaged');
  const missions = r.byte();
  if (missions < 1 || missions > LIMITS.missions) throw new Refusal('its info.cmp is damaged');
  for (let i = 0; i < missions; i++) {
    r.skip(4);
    const nodes = r.byte();
    if (nodes > LIMITS.nodes) throw new Refusal('its info.cmp is damaged');
    r.skip(nodes * 4);
    if (r.byte() > 1) throw new Refusal('its info.cmp is damaged');
  }
  return { id, missions };
}

/** Whether a file is the picture it says it is: a whole PNG of a size the game can take. */
function checkPicture(data: Uint8Array): void {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const is = (at: number, ...b: number[]) => b.every((x, i) => data[at + i] === x);
  if (data.length < 57 || !is(0, 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10) || !is(12, 0x49, 0x48, 0x44, 0x52)) throw new Refusal('a picture in it is not a PNG file');
  if (!is(data.length - 8, 0x49, 0x45, 0x4e, 0x44)) throw new Refusal('a picture in it is not complete');
  const [x, y] = [v.getUint32(16), v.getUint32(20)];
  if (x < 1 || y < 1 || x > LIMITS.picture || y > LIMITS.picture) throw new Refusal('a picture in it is too large');
}

/** Whether a file is the kind of sound its name says, as far as its beginning tells. */
function checkMusic(name: string, data: Uint8Array): void {
  const text = (at: number, n: number) => String.fromCharCode(...data.subarray(at, at + n));
  const good = { ogg: () => text(0, 4) === 'OggS', wav: () => text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE' }[extension(name)]
    // MPEG: a tag before it, or the first frame, maybe after some empty bytes
    ?? (() => text(0, 3) === 'ID3' || data.subarray(0, 4096).some((b, i) => b === 0xff && data[i + 1] >= 0xe0 && data[i + 1] !== 0xff));
  if (data.length < 128 || !good()) throw new Refusal('it is damaged or not music');
}

interface Found {
  source: string; // the zip file it was in, without its extension, or ''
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
      refused.push({ name: path, why: 'only zip files can be opened, so unpack it first' });
      continue;
    }
    if (!begins(0x50, 0x4b, 3, 4) && !begins(0x50, 0x4b, 5, 6)) {
      if (low(path).endsWith('.zip')) refused.push({ name: path, why: 'it is damaged or not a zip file' });
      else found.push({ source: '', segments: ['', ...partsOf(path)], size: blob.size, read: async () => new Uint8Array(await blob.arrayBuffer()) });
      continue;
    }
    try {
      zips++;
      for (const e of await readZip(blob)) {
        const segments = partsOf(e.path);
        // An archive that points out of its own folder is not an accident
        if (segments.includes('..') || /^[/\\]|^[A-Za-z]:/.test(e.path)) throw new Refusal('it tries to write outside the game\'s folders');
        // What macOS adds to an archive is not the player's
        if (segments[0] !== '__MACOSX') found.push({ source: without(partsOf(path).pop() ?? ''), segments: [`zip ${zips}`, ...segments], size: e.size, read: e.read });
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
  // Campaigns: a folder with an info.cmp, and all that is in it
  for (const [dir, files] of dirs) {
    const cmp = files.get('info.cmp');
    if (!cmp || used.has(cmp)) continue;
    const depth = cmp.segments.length - 1;
    const inside = found.filter((f) => !used.has(f) && (dir === '' ? f === cmp : `${low(f.segments.slice(0, -1).join('/'))}/`.startsWith(`${dir}/`)));
    inside.forEach((f) => used.add(f));
    if (dir === '') {
      refused.push({ name: 'info.cmp', why: 'choose a zip file of the whole campaign' });
      continue;
    }
    groups.push({
      kind: 'campaign', folder: 'Campaigns', name: depth > 1 ? cmp.segments[depth - 1] : cmp.source,
      files: inside.filter((f) => wantedIn('campaign', f.segments[f.segments.length - 1])).map((f) => ({ name: f.segments.slice(depth).join('/'), file: f })),
    });
  }
  for (const [dir, files] of dirs) {
    const base = (f: Found) => without(f.segments[f.segments.length - 1]);
    // Maps: a folder with a .dat and a .map of one name. All that is in it, and in the folders
    // within it, belongs to the map; loose files belong to it by name
    for (const [key, file] of files) {
      if (extension(key) !== 'map' || used.has(file)) continue;
      const name = base(file);
      if (!files.has(`${without(key)}.dat`)) {
        refused.push({ name, why: 'choose all files of the map together' });
        used.add(file);
        continue;
      }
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
      // Not MapsDL, where the game keeps what a multiplayer host sent: from there its list of single
      // maps shows only those made for it
      const folder = lay(dir);
      groups.push({ kind: 'map', folder: folder && kindOf(folder) === 'map' ? folder : 'Maps', name, files: files_ });
    }
    // Saved games: files of one name
    for (const key of new Set([...files].filter(([k, f]) => SAVE_NEEDS.includes(extension(k)) && !used.has(f)).map(([k]) => without(k)))) {
      const some = files.get(`${key}.sav`) ?? files.get(`${key}.bas`) ?? files.get(`${key}.rpl`)!;
      const name = base(some);
      const own = SAVE_FILES.flatMap((e) => files.get(`${key}.${e}`) ?? []);
      own.forEach((f) => used.add(f));
      if (internal(name)) continue;
      if (SAVE_NEEDS.some((e) => !files.has(`${key}.${e}`))) {
        refused.push({ name, why: 'choose its .sav, .bas and .rpl files together' });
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
  // What is left may be graphics and music. Those of one zip file, or of one folder, belong together
  const mods = new Map<string, { name: string; files: Found[] }>();
  for (const f of found) {
    if (used.has(f) || !PICTURE.test(f.segments[f.segments.length - 1])) continue;
    const at = f.segments.findIndex((s) => low(s) === 'modding graphics');
    const own = at >= 0 && f.segments.length > at + 2;
    const name = own ? f.segments[at + 1] : f.source || (f.segments.length > 2 && at !== 1 ? f.segments[1] : 'Pictures');
    const key = low(own ? f.segments.slice(0, at + 2).join('/') : f.segments[0] + (f.source ? '' : `/${name}`));
    if (!mods.has(key)) mods.set(key, { name, files: [] });
    mods.get(key)!.files.push(f);
    used.add(f);
  }
  for (const { name, files } of mods.values()) {
    let depth = files[0].segments.length - 1; // what is before the folder they share is not part of it
    for (const f of files) {
      depth = Math.min(depth, f.segments.length - 1);
      while (f.segments.slice(0, depth).some((s, i) => low(s) !== low(files[0].segments[i]))) depth--;
    }
    groups.push({ kind: 'graphics', folder: 'Modding graphics', name, files: files.map((f) => ({ name: f.segments.slice(depth).join('/'), file: f })) });
  }
  for (const f of found) {
    const name = f.segments[f.segments.length - 1];
    if (used.has(f) || !MUSIC_FILES.includes(extension(name))) continue;
    // The game's own sounds, in a folder of the desktop game
    if (f.segments.slice(1, -1).some((s) => /^(data|sounds|campaigns|maps|mapsmp|mapsdl)$/i.test(s))) continue;
    used.add(f);
    groups.push({ kind: 'music', folder: 'Music', name, files: [{ name, file: f }] });
  }
  return { groups, left: found.filter((f) => !used.has(f)).length };
}

const filesAt = (fs: MemFS, dir: VDir) => [...fs.files(dir)];
const placeOf = (item: { kind: Kind; folder: Folder; name: string }) =>
  `${GAME}/${item.folder}/${item.name}${item.kind === 'progress' ? '.xml' : ''}`;
const isBase = (fs: MemFS, node: VNode) =>
  (node.kind === 'dir' ? filesAt(fs, node).some(({ path }) => fs.base.has(pathKey(path))) : fs.base.has(pathKey(fs.pathOf(node))));
const bytesAt = (fs: MemFS, path: string) => fs.readFile(path);

const equal = (a: Uint8Array, b: Uint8Array | undefined) => {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** The campaign with these three letters, whatever its folder is called: the game knows it by them. */
function campaignOf(fs: MemFS, id: string): VDir | undefined {
  const all = fs.resolve(fs.root, `${GAME}/Campaigns`);
  for (const node of all?.kind === 'dir' ? all.children.values() : []) {
    if (node.kind !== 'dir') continue;
    try {
      if (low(readCampaign(bytesAt(fs, `${fs.pathOf(node)}/info.cmp`)!).id) === low(id)) return node;
    } catch { /* it has none, or a damaged one */ }
  }
  return undefined;
}

/** Says of an item whether something is in its place, and what. */
async function compare(fs: MemFS, item: Item): Promise<void> {
  if (item.kind === 'campaign' || item.kind === 'music') {
    const node = item.kind === 'campaign' ? campaignOf(fs, item.id!) : fs.resolve(fs.root, placeOf(item));
    if (!node) {
      if (fs.resolve(fs.root, placeOf(item))) item.name = item.title = freeName(fs, item); // another campaign's folder
      return;
    }
    // The game's own are told by their sizes: to read them, they would have to be fetched first
    const base = isBase(fs, node);
    const same = item.files.every((f) => {
      const file = node.kind === 'file' ? node : fs.resolve(node, f.name);
      return file?.kind === 'file' && (base ? file.size === f.data.length : equal(f.data, bytesAt(fs, fs.pathOf(file))));
    });
    if (!same && base && item.kind === 'campaign') throw new Refusal('the game has this campaign already');
    if (item.kind === 'campaign') item.name = item.title = node.name;
    item.state = same ? 'same' : base ? 'game' : 'exists';
    return;
  }
  const place = placeOf(item);
  const there = fs.resolve(fs.root, place);
  if (!there) return;
  const pathIn = (name: string) => (item.kind === 'progress' ? place : `${place}/${name}`);
  if (item.files.every((f) => equal(f.data, bytesAt(fs, pathIn(f.name))))) {
    item.state = 'same';
    return;
  }
  item.state = isBase(fs, there) ? 'game' : 'exists';
  if (item.kind === 'save') {
    const sav = bytesAt(fs, `${place}/${item.name}.sav`);
    item.there = sav && await readSave(sav.slice()).then(savedAt, () => undefined);
  } else if (item.kind === 'progress') {
    try {
      item.there = { open: checkProgress(bytesAt(fs, place)!, item.name).open };
    } catch { /* it cannot be read */ }
  }
}

/**
 * Looks through what the player offers. Nothing is stored; `items` can be, `refused` says what is
 * wrong with the rest, and `left` counts files that are none of these things.
 */
export async function examine(offered: Offered[], fs: MemFS, version: string): Promise<{ items: Item[]; refused: Refused[]; left: number }> {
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
        if (all > LIMITS.all) throw new Refusal(`these are more than ${LIMITS.all / MB} MB at once`);
        files.push({ name, data: await file.read() });
      }
      // An automatic save would soon make room for a newer one of that name
      const name = automatic(g.name) ? `${g.name} imported` : g.name;
      const item: Item = { kind: g.kind, folder: g.folder, name, title: name, state: 'new', files: renamed(files, g.name, name) };
      const file = (e: string) => item.files.find((f) => low(f.name) === low(`${name}.${e}`))!.data;
      if (g.kind === 'save') {
        const head = await readSave(file('sav'));
        const first = await readSave(file('bas'));
        const other = [head, first].find((h) => h.version !== version);
        if (other) throw new Refusal(`it is from version ${other.version} of the game, and this is ${version}`);
        if (!marked(file('rpl'), 'GIPCompressed')) throw new Refusal('its .rpl file is damaged');
        const points = item.files.find((f) => extension(f.name) === 'spt');
        if (points && !marked(points.data, 'SavePoints')) throw new Refusal('its .spt file is damaged');
        item.tells = savedAt(head);
      } else if (g.kind === 'map') {
        readMap(file('map'));
        checkMission(file('dat'));
      } else if (g.kind === 'campaign') {
        const { id, missions } = readCampaign(item.files.find((f) => low(f.name) === 'info.cmp')!.data);
        item.id = id;
        for (let i = 1; i <= missions; i++) {
          const mission = `${id}${String(i).padStart(2, '0')}`;
          const part = (e: string) => item.files.find((f) => low(f.name) === low(`${mission}/${mission}.${e}`))?.data;
          if (!part('dat') || !part('map')) throw new Refusal(`its mission ${i} is missing`);
          readMap(part('map')!);
          checkMission(part('dat')!);
        }
      } else if (g.kind === 'music') {
        checkMusic(name, files[0].data);
      } else if (g.kind === 'graphics') {
        for (const f of files) {
          const number = Number(PICTURE.exec(f.name.split('/').pop()!)![1]);
          if (number < 1 || number > LIMITS.pictures) throw new Refusal('the number of a picture in it is too high');
          if (extension(f.name) === 'png') checkPicture(f.data);
        }
      } else {
        const { title, open } = checkProgress(files[0].data, g.name);
        Object.assign(item, { title, tells: { open } });
      }
      await compare(fs, item);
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
  const type = item.kind === 'music' ? `.${extension(item.name)}` : '';
  const stem = type ? without(item.name) : item.name;
  for (let n = 2; ; n++) {
    const end = ` (${n})${type}`;
    const name = stem.slice(0, (item.kind === 'save' ? LONGEST_SAVE : 100) - end.length).trimEnd() + end;
    if (!fs.resolve(fs.root, placeOf({ ...item, name }))) return name;
  }
}

/** Puts an item into the game's folders as the player chose. Returns its name there, also if it was there already. */
export function store(fs: MemFS, item: Item, choice: Choice): string | undefined {
  if (choice === 'skip') return undefined;
  const there = fs.resolve(fs.root, placeOf(item));
  if (item.state === 'same' && there) return item.kind === 'progress' ? item.name : there.name;
  // Without the player's word nothing is replaced: another import may have taken the place since.
  // The game's own maps never are
  const replace = there !== undefined && choice === 'replace' && !isBase(fs, there);
  if (there && !replace && (item.kind === 'progress' || item.kind === 'campaign')) return undefined; // one for each campaign
  const name = there && !replace ? freeName(fs, item) : item.name;
  if (there && replace) {
    fs.mark(there);
    fs.detach(there.parent!, there.name);
  }
  const files = name === item.name || (item.kind !== 'save' && item.kind !== 'map') ? item.files : renamed(item.files, item.name, name);
  const place = placeOf({ ...item, name });
  for (const f of files) fs.mark(fs.writeFile(isFile(item.kind) ? place : `${place}/${f.name}`, f.data));
  return name;
}

/** The files of one save or map, with their paths in the game's folder. */
function filesOf(fs: MemFS, folder: Folder, dir: VDir): { path: string; data: Uint8Array<ArrayBuffer>; time: Date }[] {
  return filesAt(fs, dir).filter(({ path }) => wantedIn(kindOf(folder), path.split('/').pop()!)).map(({ path, file }) => {
    if (!fs.materialize(file)) throw new Error('there is no connection');
    return { path: path.slice(GAME.length + 1), data: file.data.slice(0, file.size) as Uint8Array<ArrayBuffer>, time: new Date(Number(file.mtime / 1_000_000n)) };
  });
}

/** One save or map, by its folder: `/kmr/Saves/My game`. */
export async function exportOne(fs: MemFS, path: string): Promise<{ name: string; blob: Blob }> {
  const parts = path.replace(/\\/g, '/').split('/').filter((p) => p !== '');
  const folder = FOLDERS.find((f) => low(f) === low(parts[parts.length - 2] ?? ''));
  const dir = fs.resolve(fs.root, path);
  if (!folder || isFile(kindOf(folder)) || dir?.kind !== 'dir') throw new Error('there is nothing to save to a file');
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
      const kind = kindOf(folder);
      if (isFile(kind)) {
        if (node.kind === 'file' && wantedIn(kind, node.name) && (kind === 'progress' || kept(pathKey(fs.pathOf(node))))) list.push({ folder, path: fs.pathOf(node) });
      } else if (kind === 'campaign' || kind === 'graphics') {
        if (node.kind === 'dir' && filesAt(fs, node).some(({ path }) => kept(pathKey(path)))) list.push({ folder, dir: node });
      } else if (node.kind === 'dir' && !(kindOf(folder) === 'save' && internal(node.name))) {
        const names = filesAt(fs, node).filter(({ path }) => (kindOf(folder) === 'save' ? SAVE_FILES : MAP_FILES).includes(extension(path)));
        const whole = kindOf(folder) === 'save' ? SAVE_NEEDS : ['dat', 'map'];
        if (whole.every((e) => node.children.has(low(`${node.name}.${e}`))) && names.some(({ path }) => kept(pathKey(path)))) list.push({ folder, dir: node });
      }
    }
  }
  return list;
}


/** Whether something in the game's folders is the player's own, by its path. */
export function isOwn(fs: MemFS, path: string): boolean {
  const node = fs.resolve(fs.root, path);
  return node !== undefined && !isBase(fs, node);
}

/** Takes something of the player's own out: a campaign, a track, graphics. Returns the folder it was in. */
export function remove(fs: MemFS, path: string): Folder | undefined {
  const node = fs.resolve(fs.root, path);
  const folder = FOLDERS.find((f) => node?.parent && low(fs.pathOf(node.parent)) === low(`${GAME}/${f}`));
  if (!node || !folder || isBase(fs, node)) return undefined;
  fs.mark(node);
  fs.detach(node.parent!, node.name);
  return folder;
}

/** Everything the player has made or brought in: saves, maps, how far the campaigns are, campaigns, music and graphics. */
export async function exportAll(fs: MemFS, kept: Kept, now = new Date()): Promise<{ name: string; blob: Blob }> {
  const files = own(fs, kept).flatMap((o) => (o.dir ? filesOf(fs, o.folder, o.dir)
    : [{ path: o.path!.slice(GAME.length + 1), data: fs.readFile(o.path!)!.slice() as Uint8Array<ArrayBuffer> }]));
  if (files.length === 0) throw new Error('there is nothing of yours yet');
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return { name: `KaM saves and maps ${day}.zip`, blob: await writeZip(files) };
}
