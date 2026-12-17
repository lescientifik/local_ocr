// Run OCR configurations in real Chrome (CPU only) and store the words read.
// <rec> is the careful reader; "tiny" means the light one works alone.
// usage: node bench/run.mjs <det> <rec> <workers> <maxSide> [filter] [--save dir]
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { bundle, parts } from '../tools/bundle.mjs';
import { charset } from '../tools/charset.mjs';
const [det, rec, size, side, filter = '.', , save] = process.argv.slice(2);
const code = `const PARTS=${JSON.stringify(await parts())};` + await bundle('bench/page.ts');
const srv = createServer((q, r) => {
  if (q.url === '/') return r.setHeader('content-type', 'text/html; charset=utf-8').end('<script src=/b.js></script>');
  if (q.url === '/b.js') return r.setHeader('content-type', 'text/javascript; charset=utf-8').end(code);
  if (q.url === '/ort.wasm') return r.end(readFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'));
  try { r.end(readFileSync('.' + decodeURIComponent(q.url))); } catch { r.writeHead(404).end(); }
}).listen(0);
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] }), p = await b.newPage();
p.on('pageerror', e => console.log('PAGE', e.message)); p.on('console', m => m.type() === 'error' && console.log('CONSOLE', m.text()));
await p.goto(`http://localhost:${srv.address().port}/`);
const table = m => charset(`models/PP-OCRv6_${m}_rec_onnx/inference.yml`).map(c => c ?? null);
const args = [`PP-OCRv6_${det}_det_onnx`, 'PP-OCRv6_tiny_rec_onnx', table('tiny'), +size, +side];
if (rec !== 'tiny') args.push(`PP-OCRv6_${rec}_rec_onnx`, table(rec));
const boot = await p.evaluate(a => start(...a), args);
const num = s => s.replace(/\s/g, '').replace(/,/g, '.').replace(/^[<>]/, '');
let ok = 0, all = 0, n = 0; const ms = { prepare: 0, detect: 0, recognise: 0 }, miss = {};
for (const dir of (process.env.DIRS ?? 'data/synth data/real').split(' ')) for (const f of readdirSync(dir).filter(f => f.endsWith('.scan.pdf') && new RegExp(filter).test(dir + '/' + f))) {
  const r = await p.evaluate(x => read(x), `/${dir}/${f}`), stem = f.replace('.scan.pdf', '');
  const t = JSON.parse(readFileSync(`${dir}/${stem}.json`, 'utf8'));
  const text = r.pages.map(g => g.words.map(w => w.text).join(' ')).join(' ').replace(/,/g, '.');
  const bag = new Map(); for (const m of [...text.matchAll(/\d+(?:\.\d+)?/g)].map(m => m[0])) bag.set(m, (bag.get(m) ?? 0) + 1);
  for (const row of t.rows) for (const v of [row.value, row.lo, row.hi, ...Object.values(row.priors)].filter(Boolean)) for (const part of v.replace(/[<>]/g, '').split(' ')) {
    all++; const k = num(part);
    if (bag.get(k)) { ok++; bag.set(k, bag.get(k) - 1); } else (miss[`${stem} ${t.profile}`] ??= []).push(part);
  }
  for (const g of r.pages) { n++; for (const k in ms) ms[k] += g.ms[k]; }
  if (save) { mkdirSync(save, { recursive: true }); writeFileSync(`${save}/${stem}.json`, JSON.stringify({ truth: `${dir}/${stem}.json`, ms: r.total, pages: r.pages })); }
}
const per = Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v / n)]));
console.log(`det=${det} rec=${rec} workers=${size} side=${side} boot=${Math.round(boot)}ms  nombres lus ${ok}/${all} = ${(100 * ok / all).toFixed(2)}%  ms/page`, JSON.stringify(per), 'total', per.prepare + per.detect + per.recognise);
if (process.env.MISS) for (const [k, v] of Object.entries(miss)) console.log('  ', k, v.join(' | '));
await b.close(); srv.close();
