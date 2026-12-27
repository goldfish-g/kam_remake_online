// The pack tool (Docs/WebPort/DESIGN.md 7.1 and 7.2; work package P5.6): turns a KaM Remake
// installation into the site's game files. Every file is sorted into a pack, or into the on-demand
// list (`lazy`), fetched the first time the game opens it, or is left out. The page fetches the packs
// the main menu needs before the game starts, the others (`later`) while it runs. Packs are small, so
// that an update brings little: a player who has the others keeps them. They are their files
// concatenated; packs and on-demand files are written to assets/ under their SHA-256, with .gz and .br
// copies beside each one that compresses. manifest.json lists them all.
//
// Usage: node --no-warnings web/tools/pack.ts <game folder> <site folder> <game revision>
//                                               a manifest.json already there is that of the site before:
//                                               the packs it had go into earlier.json, from which players
//                                               who have those make the new ones without fetching them
//        node --no-warnings web/tools/pack.ts --add <folder> <site folder> <path in the game folder>
//                                               adds a folder's files to a site, as on-demand files
//        node --no-warnings web/tools/pack.ts --films <folder> <site folder>
//                                               the films as tools/films.sh makes them, in place of
//                                               all the site has
//        node --no-warnings web/tools/pack.ts --relay <site folder> [no]
//                                               the site has a relay beside it (services/relay), or none:
//                                               then the game offers no multiplayer
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { brotliCompressSync, constants, gzipSync, inflateSync } from 'node:zlib';

// The packs, in the order they are fetched. The menu needs the first four: texts and definitions,
// fonts, the pictures and sounds of the menu itself, and the list of campaigns. The later ones come
// in the order a new player is likely to want them: `units` for any mission, `tutorials`, the original
// two campaigns (campaign/<name>, one each), single `maps`, the sounds of battles won and lost, the
// other campaigns, and the multiplayer maps (maps-mp/<number>). The game reads only
// the beginning of a font, a fifteenth of it, unless the language or the page (the credits) needs Asian
// characters; the rest, fonts-rest/<font>, is fetched when the game asks for it, not before
const START = ['text', 'fonts', 'menu', 'campaigns'];
const LATER = ['units', 'tutorials', 'campaign/the shattered kingdom', 'campaign/the peasants rebellion', 'maps', 'sounds'];
const ASKED = ['fonts-rest'];
/** Multiplayer maps are spread over so many packs, by name, so that a new map changes one of them. */
const MP_PACKS = 12;
/** A pack's name, or `lazy` or `skip`. */
export type Group = string;

const isAsked = (id: string): boolean => ASKED.includes(id.split('/')[0]);
const rank = (id: string): number => {
  const all = [...START, ...LATER];
  const at = all.indexOf(id.toLowerCase());
  return at >= 0 ? at : all.length + (isAsked(id) ? 2 : id.startsWith('campaign/') ? 0 : 1);
};
const inOrder = (a: string, b: string): number => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
/** Which of the multiplayer maps' packs a map is in. */
const mpPack = (map: string): string => {
  let h = 0;
  for (const c of map) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `maps-mp/${String(h % MP_PACKS).padStart(2, '0')}`;
};

/** A file, or a part of one: the `size` bytes from `at` on, of a file of `of` bytes. */
export interface ManifestFile { path: string; offset: number; size: number; sha256: string; part?: { at: number; of: number } }
/** `sent`: its size on the way to the browser, compressed with gzip, where that is less.
 *  `later`: true: fetched after the start; 'asked': only when the game opens a file of it. */
export interface ManifestPack { id: string; sha256: string; size: number; sent?: number; files: ManifestFile[]; later?: true | 'asked' }
export interface LazyFile { path: string; size: number; sha256: string }
export interface Manifest { format: 1; gameRevision: string; packs: ManifestPack[]; lazy: LazyFile[]; relay?: true }

// Mission files: the map scanner reads and checksums them for every map (DESIGN.md 6.4)
const MISSION = new Set(['dat', 'map', 'txt', 'libx', 'script']);
// What gzip cannot shrink
const COMPRESSED = new Set(['mp3', 'ogg', 'avi', 'mp4', 'png', 'jpg', 'jpeg', 'zip']);

const extOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** Where a file goes, by its path relative to the game folder ('/'-separated), and why if left out. */
export function classify(path: string): { group: Group; why?: string } {
  const p = path.toLowerCase();
  const top = p.split('/')[0];
  const ext = extOf(p);
  if (ext === 'rxa') return { group: 'skip', why: 'prebuilt atlases: the game builds them (DESIGN.md 7.4)' };
  if (ext === 'mi') return { group: 'skip', why: 'map cache files: the game writes them' };
  switch (top) {
    case 'data':
      if (p.startsWith('data/sprites/')) {
        const name = p.slice('data/sprites/'.length);
        if (['guimain.rxx', 'gui_a.rxx', 'tileset.rxx'].includes(name)) return { group: 'menu' };
        if (['houses_a.rxx', 'trees_a.rxx', 'units_a.rxx'].includes(name)) return { group: 'units' };
        return { group: 'lazy' }; // the plain packs, used with alpha shadows off
      }
      if (p === 'data/sfx/sounds.dat') return { group: 'menu' };
      if (p.startsWith('data/sfx/') || p.startsWith('data/gfx/video/')) return { group: 'lazy' };
      if (p.startsWith('data/gfx/fonts/')) return { group: ext === 'fntx' ? 'fonts' : 'fonts-rest' }; // .fnt: fonts of the original's kind, unused
      return { group: p.startsWith('data/text/') || p.startsWith('data/defines/') || !p.slice(5).includes('/') ? 'text' : 'menu' };
    case 'sounds':
      return { group: p.startsWith('sounds/ui/') ? 'menu' : 'sounds' };
    case 'maps':
    case 'tutorials':
      return { group: MISSION.has(ext) ? top : 'lazy' };
    case 'mapsmp':
      return { group: MISSION.has(ext) ? mpPack(p.split('/')[1]) : 'lazy' };
    case 'campaigns':
      // The list of campaigns shows their names, and those of their missions; the map of a campaign
      // (its .rxx) and the missions are opened with it
      if (ext === 'cmp' || ext === 'libx' || ext === 'txt') return { group: 'campaigns' };
      return { group: MISSION.has(ext) || ext === 'rxx' ? `campaign/${path.split('/')[1]}` : 'lazy' };
    case 'music':
      // Listed for the game's track scan, fetched by the page when a track plays (DESIGN.md 8.2)
      return { group: 'lazy' };
    default:
      return { group: 'skip', why: 'outside the folders the game reads' };
  }
}

function* walk(root: string, rel = ''): Generator<string> {
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(root, path);
    else if (e.isFile()) yield path;
  }
}

/**
 * How many bytes of a font (.fntx) the game reads for a language that does with its first texture:
 * TKMFontSpec.LoadFontX, fllMinimal. Undefined for a file that is something else, or needed whole.
 */
export function fontHead(data: Uint8Array): number | undefined {
  // The game's decompressor reads this much at once
  const STEP = 16384;
  const LETTER = 24; // SizeOf(TKMLetter)
  for (let n = STEP; n + STEP < data.length; n += STEP) {
    let out: Buffer;
    try {
      out = inflateSync(data.subarray(0, n), { finishFlush: constants.Z_SYNC_FLUSH });
    } catch {
      return undefined;
    }
    if (out.length < 11 + 65536) continue;
    if (out.toString('latin1', 0, 4) !== 'FNTX') return undefined;
    let letters = 0;
    for (let i = 0; i < 65536; i++) if (out[11 + i] !== 0) letters++;
    const at = 11 + 65536 + letters * LETTER;
    if (out.length < at + 5) continue;
    if (out.length >= at + 5 + out.readUInt16LE(at + 1) * out.readUInt16LE(at + 3) * 4) return n + STEP; // a step to spare
  }
  return undefined;
}

const hash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export interface Report {
  groups: Record<string, { files: number; bytes: number; gzBytes: number }>;
  skipped: Record<string, { files: number; bytes: number }>;
}

/** Writes manifest.json and assets/ into `site` from the game folder `game`. What the site `before` had
 *  is not compressed again. */
export function buildAssets(game: string, site: string, gameRevision: string, before = ''): { manifest: Manifest; report: Report } {
  const assets = join(site, 'assets');
  mkdirSync(assets, { recursive: true });
  const report: Report = { groups: {}, skipped: {} };
  const count = (key: string, bytes: number, gzBytes: number) => {
    const g = (report.groups[key] ??= { files: 0, bytes: 0, gzBytes: 0 });
    g.files++; g.bytes += bytes; g.gzBytes += gzBytes;
  };
  // Writes an asset under its hash once; returns the bytes it takes compressed with gzip (or not).
  // Packs get a brotli copy too; on-demand files are many, and few of them shrink
  const written = new Map<string, number>();
  const put = (sha: string, data: Uint8Array, ext: string): number => {
    const known = written.get(sha);
    if (known !== undefined) return known;
    const file = join(assets, sha);
    writeFileSync(file, data);
    let sent = data.length;
    const kept = join(before, 'assets', sha);
    if (before && existsSync(kept) && (ext !== 'pack' || existsSync(`${kept}.br`))) {
      for (const end of ['.gz', '.br']) if (existsSync(kept + end)) copyFileSync(kept + end, file + end);
      if (existsSync(`${kept}.gz`)) sent = statSync(`${kept}.gz`).size;
    } else if (!COMPRESSED.has(ext)) {
      const gz = gzipSync(data, { level: 9 });
      if (gz.length < data.length * 0.9) {
        writeFileSync(`${file}.gz`, gz);
        sent = gz.length;
      }
      if (ext === 'pack') {
        const br = brotli(data);
        if (br.length < Math.min(gz.length, data.length * 0.98)) writeFileSync(`${file}.br`, br);
      }
    }
    written.set(sha, sent);
    return sent;
  };

  const members = new Map<string, { path: string; at: number; end?: number }[]>();
  const join1 = (group: string, member: { path: string; at: number; end?: number }) => members.set(group, [...members.get(group) ?? [], member]);
  const lazy: LazyFile[] = [];
  const paths = [...walk(game)].sort();
  for (const path of paths) {
    const { group, why } = classify(path);
    if (group === 'skip') {
      const s = (report.skipped[why!] ??= { files: 0, bytes: 0 });
      s.files++;
      s.bytes += readFileSync(join(game, path)).length;
    } else if (group === 'lazy') {
      const data = readFileSync(join(game, path));
      const sha = hash(data);
      lazy.push({ path, size: data.length, sha256: sha });
      count('lazy', data.length, put(sha, data, extOf(path)));
    } else {
      const end = group === 'fonts' ? fontHead(readFileSync(join(game, path))) : undefined;
      join1(group, { path, at: 0, end });
      if (end !== undefined) join1(`fonts-rest/${path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.'))}`, { path, at: end });
    }
  }

  const packs: ManifestPack[] = [];
  for (const [id, list] of [...members].sort(([a], [b]) => inOrder(a, b))) {
    const whole = list.map(({ path }) => readFileSync(join(game, path)));
    const parts = list.map(({ at, end }, i) => whole[i].subarray(at, end));
    const size = parts.reduce((n, b) => n + b.length, 0);
    const bytes = new Uint8Array(size);
    const files: ManifestFile[] = [];
    let offset = 0;
    list.forEach(({ path, at, end }, i) => {
      bytes.set(parts[i], offset);
      files.push({ path, offset, size: parts[i].length, sha256: hash(parts[i]), ...(at > 0 || end !== undefined ? { part: { at, of: whole[i].length } } : {}) });
      offset += parts[i].length;
    });
    const sha = hash(bytes);
    const sent = put(sha, bytes, 'pack');
    packs.push({ id, sha256: sha, size, ...(sent < size ? { sent } : {}), files, ...(START.includes(id) ? {} : { later: isAsked(id) ? 'asked' : true }) });
    report.groups[id] = { files: files.length, bytes: size, gzBytes: sent };
  }

  const manifest: Manifest = { format: 1, gameRevision, packs, lazy };
  // What packs the site had before, and before that
  const listed = (name: string): ManifestPack[] => (existsSync(join(site, name)) ? (JSON.parse(readFileSync(join(site, name), 'utf8')) as Earlier).packs : []);
  const now = new Set(packs.map((p) => p.sha256));
  const earlier = new Map([...listed('manifest.json'), ...listed('earlier.json')].filter((p) => !now.has(p.sha256)).map((p) => [p.sha256, p]));
  if (earlier.size > 0) writeList(join(site, 'earlier.json'), { packs: [...earlier.values()].slice(0, EARLIER) } satisfies Earlier);
  writeList(join(site, 'manifest.json'), manifest);
  return { manifest, report };
}

/** earlier.json: packs the site had once, and where in them each file is. */
export interface Earlier { packs: ManifestPack[] }
const EARLIER = 60;

const brotli = (data: Uint8Array | string): Uint8Array =>
  brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });

function writeList(file: string, list: Manifest | Earlier): void {
  const json = JSON.stringify(list);
  writeFileSync(file, json);
  writeFileSync(`${file}.gz`, gzipSync(json, { level: 9 }));
  writeFileSync(`${file}.br`, brotli(json));
}

/** Adds the files of `folder` to a site as on-demand files under `at`, in place of any it has there. */
export function addFiles(folder: string, site: string, at: string): Manifest {
  const file = join(site, 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
  manifest.lazy = manifest.lazy.filter((f) => !f.path.toLowerCase().startsWith(`${at.toLowerCase()}/`));
  mkdirSync(join(site, 'assets'), { recursive: true });
  for (const path of [...walk(folder)].sort()) {
    const data = readFileSync(join(folder, path));
    const sha256 = hash(data);
    writeFileSync(join(site, 'assets', sha256), data);
    manifest.lazy.push({ path: `${at}/${path}`, size: data.length, sha256 });
  }
  writeList(file, manifest);
  return manifest;
}

/** Puts the films of `folder` into a site, at their places in the game folder, and takes out all it has. */
export function putFilms(folder: string, site: string): Manifest {
  const file = join(site, 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
  manifest.lazy = manifest.lazy.filter((f) => !/\.(avi|mp4|mkv|mpg|webm)$/i.test(f.path));
  mkdirSync(join(site, 'assets'), { recursive: true });
  for (const path of [...walk(folder)].filter((p) => p.endsWith('.webm')).sort()) {
    const data = readFileSync(join(folder, path));
    const sha256 = hash(data);
    writeFileSync(join(site, 'assets', sha256), data);
    manifest.lazy.push({ path, size: data.length, sha256 });
  }
  writeList(file, manifest);
  return manifest;
}

const MB = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === '--add') {
  const [folder, site, at] = process.argv.slice(3);
  if (!folder || !site || !at || !existsSync(folder) || !existsSync(join(site, 'manifest.json'))) {
    console.error('usage: node pack.ts --add <folder> <site folder> <path in the game folder>');
    process.exit(2);
  }
  const added = addFiles(folder, site, at).lazy.filter((f) => f.path.startsWith(`${at}/`));
  for (const f of added) console.log(`added ${f.path} (${MB(f.size)})`);
} else if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === '--films') {
  const [folder, site] = process.argv.slice(3);
  if (!folder || !site || !existsSync(folder) || !existsSync(join(site, 'manifest.json'))) {
    console.error('usage: node pack.ts --films <folder> <site folder>');
    process.exit(2);
  }
  const films = putFilms(folder, site).lazy.filter((f) => f.path.endsWith('.webm'));
  console.log(`${films.length} films, ${MB(films.reduce((n, f) => n + f.size, 0))}`);
} else if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === '--relay') {
  const [site, no] = process.argv.slice(3);
  const file = join(site ?? '', 'manifest.json');
  if (!site || !existsSync(file)) {
    console.error('usage: node pack.ts --relay <site folder> [no]');
    process.exit(2);
  }
  const { relay: _, ...manifest } = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
  writeList(file, no ? manifest : { ...manifest, relay: true });
  console.log(no ? 'no relay' : 'with a relay');
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const [game, site, revision, before] = process.argv.slice(2);
  if (!game || !site || !revision || !existsSync(game)) {
    console.error('usage: node pack.ts <game folder> <site folder> <game revision> [<site folder before>]');
    process.exit(2);
  }
  const { report } = buildAssets(game, site, revision, before);
  for (const [id, g] of Object.entries(report.groups))
    console.log(`${id.padEnd(10)} ${String(g.files).padStart(6)} files  ${MB(g.bytes).padStart(9)}  sent ${MB(g.gzBytes)}`);
  for (const [why, s] of Object.entries(report.skipped))
    console.log(`left out    ${String(s.files).padStart(5)} files  ${MB(s.bytes).padStart(9)}  ${why}`);
}
