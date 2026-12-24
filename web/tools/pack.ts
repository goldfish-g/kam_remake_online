// The pack tool (Docs/WebPort/DESIGN.md 7.1 and 7.2; work package P5.6): turns a KaM Remake
// installation into the site's game files. Every file is sorted into a pack, which the page fetches
// before the game starts, or into the on-demand list (`lazy`), fetched the first time the game opens
// it, or is left out. Packs are their files concatenated; packs and on-demand files are written to
// assets/ under their SHA-256, with a .gz copy beside each one that compresses. manifest.json lists
// them all.
//
// Usage: node --no-warnings web/tools/pack.ts <game folder> <site folder> <game revision>
//        node --no-warnings web/tools/pack.ts --add <folder> <site folder> <path in the game folder>
//                                               adds a folder's files to a site, as on-demand files
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const PACKS = ['core', 'game', 'maps', 'maps-mp', 'campaigns'] as const;
export type PackId = (typeof PACKS)[number];
export type Group = PackId | 'lazy' | 'skip';

export interface ManifestFile { path: string; offset: number; size: number; sha256: string }
export interface ManifestPack { id: string; sha256: string; size: number; files: ManifestFile[] }
export interface LazyFile { path: string; size: number; sha256: string }
export interface Manifest { format: 1; gameRevision: string; packs: ManifestPack[]; lazy: LazyFile[] }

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
        if (name === 'guimain.rxx' || name === 'gui_a.rxx') return { group: 'core' };
        if (['houses_a.rxx', 'trees_a.rxx', 'units_a.rxx', 'tileset.rxx'].includes(name)) return { group: 'game' };
        return { group: 'lazy' }; // the plain packs, used with alpha shadows off
      }
      if (p === 'data/sfx/sounds.dat') return { group: 'game' };
      if (p.startsWith('data/sfx/') || p.startsWith('data/gfx/video/')) return { group: 'lazy' };
      return { group: 'core' };
    case 'sounds':
      return { group: 'core' };
    case 'maps':
    case 'tutorials':
      return { group: MISSION.has(ext) ? 'maps' : 'lazy' };
    case 'mapsmp':
      return { group: MISSION.has(ext) ? 'maps-mp' : 'lazy' };
    case 'campaigns':
      // Campaign description and sprites (the campaign map) are needed to list campaigns
      return { group: MISSION.has(ext) || ext === 'cmp' || ext === 'rxx' ? 'campaigns' : 'lazy' };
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

const hash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export interface Report {
  groups: Record<string, { files: number; bytes: number; gzBytes: number }>;
  skipped: Record<string, { files: number; bytes: number }>;
}

/** Writes manifest.json and assets/ into `site` from the game folder `game`. */
export function buildAssets(game: string, site: string, gameRevision: string): { manifest: Manifest; report: Report } {
  const assets = join(site, 'assets');
  mkdirSync(assets, { recursive: true });
  const report: Report = { groups: {}, skipped: {} };
  const count = (key: string, bytes: number, gzBytes: number) => {
    const g = (report.groups[key] ??= { files: 0, bytes: 0, gzBytes: 0 });
    g.files++; g.bytes += bytes; g.gzBytes += gzBytes;
  };
  // Writes an asset under its hash once; returns the bytes it takes compressed (or not)
  const written = new Map<string, number>();
  const put = (sha: string, data: Uint8Array, ext: string): number => {
    const known = written.get(sha);
    if (known !== undefined) return known;
    const file = join(assets, sha);
    writeFileSync(file, data);
    let sent = data.length;
    if (!COMPRESSED.has(ext)) {
      const gz = gzipSync(data, { level: 9 });
      if (gz.length < data.length * 0.9) {
        writeFileSync(`${file}.gz`, gz);
        sent = gz.length;
      }
    }
    written.set(sha, sent);
    return sent;
  };

  const members = new Map<PackId, string[]>(PACKS.map((id) => [id, []]));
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
    } else members.get(group)!.push(path);
  }

  const packs: ManifestPack[] = [];
  for (const [id, list] of members) {
    if (list.length === 0) continue;
    const parts = list.map((path) => readFileSync(join(game, path)));
    const size = parts.reduce((n, b) => n + b.length, 0);
    const bytes = new Uint8Array(size);
    const files: ManifestFile[] = [];
    let offset = 0;
    list.forEach((path, i) => {
      bytes.set(parts[i], offset);
      files.push({ path, offset, size: parts[i].length, sha256: hash(parts[i]) });
      offset += parts[i].length;
    });
    const sha = hash(bytes);
    const sent = put(sha, bytes, 'pack');
    packs.push({ id, sha256: sha, size, files });
    report.groups[id] = { files: files.length, bytes: size, gzBytes: sent };
  }

  const manifest: Manifest = { format: 1, gameRevision, packs, lazy };
  const json = JSON.stringify(manifest);
  writeFileSync(join(site, 'manifest.json'), json);
  writeFileSync(join(site, 'manifest.json.gz'), gzipSync(json, { level: 9 }));
  return { manifest, report };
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
  const json = JSON.stringify(manifest);
  writeFileSync(file, json);
  writeFileSync(`${file}.gz`, gzipSync(json, { level: 9 }));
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
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const [game, site, revision] = process.argv.slice(2);
  if (!game || !site || !revision || !existsSync(game)) {
    console.error('usage: node pack.ts <game folder> <site folder> <game revision>');
    process.exit(2);
  }
  const { report } = buildAssets(game, site, revision);
  for (const [id, g] of Object.entries(report.groups))
    console.log(`${id.padEnd(10)} ${String(g.files).padStart(6)} files  ${MB(g.bytes).padStart(9)}  sent ${MB(g.gzBytes)}`);
  for (const [why, s] of Object.entries(report.skipped))
    console.log(`left out    ${String(s.files).padStart(5)} files  ${MB(s.bytes).padStart(9)}  ${why}`);
}
