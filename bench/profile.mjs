// Where the time goes, one thread, in real Chrome. usage: pwsh -NoProfile -File bench/pin.ps1 P node bench/profile.mjs [models dir] [lines]
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { bundle, endBundling } from '../tools/bundle.mjs';
import { guard } from './guard.mjs';
import { pages } from './sets.mjs';

const models = process.argv[2] ?? 'bench/out/models/int8', lines = +(process.argv[3] ?? 25);
execFileSync('cargo', ['build', '--release', '--quiet', '--features', 'profile', '--target-dir', 'target/profile'], { cwd: 'engine', stdio: 'inherit' });
const code = `const CHARS=${readFileSync(`${models}/chars.json`, 'utf8')};` + await bundle('bench/profile.ts');
const srv = createServer((q, r) => {
  const path = decodeURIComponent(q.url);
  if (path === '/') return r.setHeader('content-type', 'text/html; charset=utf-8').end('<script src=/b.js></script>');
  if (path === '/b.js') return r.setHeader('content-type', 'text/javascript; charset=utf-8').end(code);
  try { r.end(readFileSync(path === '/files/engine.wasm' ? 'engine/target/profile/wasm32-unknown-unknown/release/lecture_engine.wasm' : path.startsWith('/files/') ? `${models}/${path.slice(7)}` : `bench/out${path}`)); } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await endBundling();
await guard('profil');
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu', '--enable-blink-features=ForceEagerMeasureMemory'] }), p = await b.newPage();
p.on('pageerror', e => console.log('PAGE', e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/`);
const r = await p.evaluate(x => profile(x, 2), pages('tri').slice(0, 5).flatMap(d => d.pages));
await b.close(); srv.close();
console.log(`${r.boxes} boîtes et ${Math.round(r.width)} px de texte par page`);
for (const [k, ms, n] of r.stages) console.log(`${ms.toFixed(1).padStart(8)} ms/page  ${String(Math.round(n)).padStart(5)} x  ${k}`);
const per = {}; for (const [k, ms] of r.ops) { const [m, , kind] = k.split(/ +/).length > 3 ? [k.slice(0, 2), 0, k.slice(5).trim().split(' ')[0]] : [k, 0, '']; per[`${m} ${kind}`] = (per[`${m} ${kind}`] ?? 0) + ms; }
console.log(Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' | '));
for (const [k, ms] of r.ops.slice(0, lines)) console.log(`${ms.toFixed(1).padStart(8)} ms/page  ${k}`);
