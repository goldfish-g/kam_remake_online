// Turns one of our TypeScript files into JavaScript a browser can load, using the
// type stripper built into Node (no bundler needed: the sources use erasable syntax only).
// Usage: node transpile.ts <source.ts> <dest.js> [<import prefix>=<replacement> ...]
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [source, dest, ...rewrites] = process.argv.slice(2);
let code = stripTypeScriptTypes(readFileSync(source, 'utf8'));
for (const rule of rewrites) {
  const [from, to] = rule.split('=');
  code = code.split(`'${from}`).join(`'${to}`);
}
// import specifiers, static and dynamic: './x.ts' -> './x.js'
code = code.replace(/(from\s+'[^']+)\.ts'/g, "$1.js'");
code = code.replace(/(\bimport\('[^']+)\.ts'\)/g, "$1.js')");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, code);
