// Small local server to try the demo before publishing: node tools/demo.mjs [port] -> http://127.0.0.1:8787
// Serves exactly what GitHub Pages serves from main: index.html, dist/bilans.html and the FICTITIOUS reports of exemples/.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf' };
createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = path === '/' ? 'index.html' : /^\/(dist\/bilans\.html|exemples\/\w+\.pdf)$/.exec(path)?.[1];
  if (!file || !existsSync(file)) return res.writeHead(404).end('Introuvable');
  res.setHeader('content-type', TYPES[file.slice(file.lastIndexOf('.'))]).setHeader('cache-control', 'no-cache').end(readFileSync(file));
}).listen(Number(process.argv[2] ?? 8787), '127.0.0.1', () => console.log('Démo prête'));
