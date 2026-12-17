// Small local server to try the demo site before publishing: node tools/demo.mjs [port] -> http://127.0.0.1:8787
// Same page as GitHub Pages (tools/examples.mjs): the built page plus the FICTITIOUS reports of site/exemples/, nothing else.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { EXAMPLES, demoPage } from './examples.mjs';

const names = new Set(Object.values(EXAMPLES));
createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname, example = /^\/exemples\/(\w+)\.pdf$/.exec(path)?.[1];
  if (path === '/') return res.setHeader('content-type', 'text/html; charset=utf-8').setHeader('cache-control', 'no-cache').end(demoPage(readFileSync('dist/bilans.html', 'utf8')));
  if (path === '/bilans.html') return res.setHeader('content-type', 'application/octet-stream').setHeader('content-disposition', 'attachment; filename="bilans.html"').end(readFileSync('dist/bilans.html'));
  if (path === '/licences.txt') return res.setHeader('content-type', 'text/plain; charset=utf-8').end(readFileSync('THIRD_PARTY_NOTICES.md'));
  if (example && names.has(example)) return res.setHeader('content-type', 'application/pdf').end(readFileSync(`site/exemples/${example}.pdf`));
  res.writeHead(404).end('Introuvable');
}).listen(Number(process.argv[2] ?? 8787), '127.0.0.1', () => console.log('Démo prête'));
