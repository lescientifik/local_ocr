// Render scans once, with the product's own PDF code, into raw grey pages: the engine benchmarks then start from pixels.
// usage: node bench/pages.mjs <data dir>...   -> bench/out/pages/<dir name>/<document>.<page>.gray and index.json
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { bundle, parts } from '../tools/bundle.mjs';

const code = `const PARTS=${JSON.stringify(await parts())};` + await bundle('bench/render.ts');
const srv = createServer((q, r) => {
  if (q.url === '/') return r.setHeader('content-type', 'text/html; charset=utf-8').end('<script src=/b.js></script>');
  if (q.url === '/b.js') return r.setHeader('content-type', 'text/javascript; charset=utf-8').end(code);
  const at = /^\/save\/(.+)$/.exec(q.url)?.[1];
  if (at) { const all = []; q.on('data', c => all.push(c)); q.on('end', () => { writeFileSync(`bench/out/pages/${decodeURIComponent(at)}`, Buffer.concat(all)); r.end(); }); return; }
  try { r.end(readFileSync('.' + decodeURIComponent(q.url))); } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] }), p = await b.newPage();
p.on('pageerror', e => console.log('PAGE', e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/`);
for (const dir of process.argv.slice(2)) {
  const to = basename(dir), index = [];
  mkdirSync(`bench/out/pages/${to}`, { recursive: true });
  for (const f of readdirSync(dir).filter(f => f.endsWith('.scan.pdf'))) {
    const stem = f.replace('.scan.pdf', ''), pages = await p.evaluate(a => render(...a), [`/${dir}/${f}`, `${to}/${stem}`]);
    index.push({ doc: stem, truth: `${dir}/${stem}.json`, pages });
  }
  writeFileSync(`bench/out/pages/${to}/index.json`, JSON.stringify(index));
  console.log(to, index.length, 'documents', index.reduce((n, d) => n + d.pages.length, 0), 'pages');
}
await b.close(); srv.close();
