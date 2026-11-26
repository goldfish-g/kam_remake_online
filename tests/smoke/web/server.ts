// Serves the browser version of the smoke test and collects the reports browsers send back.
// Usage: node server.ts <web root> <port> <reports directory>
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';

const root = resolve(process.argv[2]);
const port = Number(process.argv[3] ?? 8080);
const reports = resolve(process.argv[4] ?? 'reports');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};
let counter = 0;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/report') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) throw new Error('report too large');
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const report = JSON.parse(body);
      await mkdir(reports, { recursive: true });
      const file = join(reports, `report-${String(++counter).padStart(3, '0')}.json`);
      await writeFile(file, JSON.stringify(report, null, 1));
      const totals = (report.runs ?? []).map((r: any) => `${r.label}:${r.output ? `${r.output.pass}/${r.output.fail}` : 'did-not-run'}`).join(' ');
      console.log(`REPORT ${file} | ${report.userAgent} | pass/fail ${totals}`);
      res.writeHead(204).end();
      return;
    }
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = resolve(join(root, relative));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (e) {
    res.writeHead((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, '0.0.0.0', () => console.log(`serving ${root} on port ${port}`));
