// Serves the T3 speed test page and stores the results browsers send back.
// Usage: node server.ts <web root> <port> <reports directory>
// A file with a .gz copy next to it is sent compressed to browsers that accept gzip.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';

const root = resolve(process.argv[2]);
const port = Number(process.argv[3] ?? 8080);
const reports = resolve(process.argv[4] ?? 'reports');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.tar': 'application/x-tar',
};
let counter = 0;

const exists = (path: string) => access(path).then(() => true, () => false);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/report') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) throw new Error('report too large');
        chunks.push(chunk);
      }
      const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      await mkdir(reports, { recursive: true });
      const file = join(reports, `report-${String(++counter).padStart(3, '0')}.json`);
      await writeFile(file, JSON.stringify(report));
      const timing = report.result?.stderr?.find((l: string) => l.includes('timing:')) ?? report.error;
      console.log(`REPORT ${file} | ${report.scenario} | ${report.userAgent} | hidden=${report.hiddenDuringRun} | ${timing}`);
      res.writeHead(204).end();
      return;
    }
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = resolve(join(root, relative));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    const headers: Record<string, string> = {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    };
    let body: Buffer;
    if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) && (await exists(`${file}.gz`))) {
      body = await readFile(`${file}.gz`);
      headers['content-encoding'] = 'gzip';
    } else body = await readFile(file);
    console.log(`GET ${url.pathname} ${req.socket.remoteAddress}`);
    res.writeHead(200, headers).end(body);
  } catch (e) {
    res.writeHead((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, '0.0.0.0', () => console.log(`serving ${root} on port ${port}`));
