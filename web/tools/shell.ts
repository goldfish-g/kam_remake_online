// shell.json (Docs/WebPort/DESIGN.md 7.5): the files the page needs to start without a connection, and
// their SHA-256, for the service worker (web/shell/sw.ts). Everything of the site but the game's files,
// which the browser keeps elsewhere, what only an update or a report needs, and the icons, which a device keeps
// itself once the game is on its home screen.
//
// Usage: node --no-warnings web/tools/shell.ts <site folder>    a site with its manifest.json
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Shell } from '../shell/sw.ts';

const hash = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const NOT = /^(assets|icons|open|reports)\/|\.(gz|br)$|^(earlier\.json|kmr\.symbols|shell\.json|sw\.js)$/;

export function shellOf(site: string): Shell {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of readdirSync(join(site, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = dir + e.name;
      if (NOT.test(e.isDirectory() ? `${path}/` : path)) continue;
      if (e.isDirectory()) walk(`${path}/`);
      else files[path] = hash(readFileSync(join(site, path)));
    }
  };
  walk('');
  return { version: hash(JSON.stringify(files)).slice(0, 16), files };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const site = process.argv[2];
  const shell = shellOf(site);
  writeFileSync(join(site, 'shell.json'), JSON.stringify(shell));
  console.log(`shell ${shell.version}: ${Object.keys(shell.files).length} files`);
}
