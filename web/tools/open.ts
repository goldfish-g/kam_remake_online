// The project's own files for players who start the game from their own installation (Docs/WebPort/
// DESIGN.md 7.3; work package P5.7): texts of this repository, which are newer than those of any
// release. They go into the site as open/<sha256>, and own.json names them, with the release the
// other files are from. tools/web.sh chooses them: text files the repository tracks, nothing of the
// original game's.
//
// Usage: node --no-warnings web/tools/open.ts <folder of the files> <site folder> <release>
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const [folder, site, release] = process.argv.slice(2);
if (!folder || !site || !release) {
  console.error('usage: node open.ts <folder of the files> <site folder> <release>');
  process.exit(2);
}
mkdirSync(join(site, 'open'), { recursive: true });
const open = new Set<string>();
for (const path of readdirSync(folder, { recursive: true }) as string[]) {
  if (!statSync(join(folder, path)).isFile()) continue;
  const data = readFileSync(join(folder, path));
  const sha = createHash('sha256').update(data).digest('hex');
  writeFileSync(join(site, 'open', sha), data);
  open.add(sha);
}
writeFileSync(join(site, 'own.json'), JSON.stringify({ release, open: [...open].sort() }));
console.log(`own.json: release ${release}, ${open.size} of the project's own files`);
