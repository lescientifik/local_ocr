// Engine benchmark in real Chrome: page pixels in, recognised words out (PDF rendering excluded).
// usage: pwsh -NoProfile -File bench/pin.ps1 P node bench/engine.mjs <variant> [--set tri] [--workers 4] [--flight 3] [--opt key=value]...
//        [--log "direction|what changed"]  adds a line to bench/experiments.csv     [--save name]  keeps the words in bench/out/read/<name>
//        [--short]  warms up with one page instead of measuring the latency (slow variants)
//        [--bare]  skips the two-page latency measure (quality runs)
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { busy, clock, EVERY, guard } from './guard.mjs';
import { append } from './journal.mjs';
import { group, judge } from './judge.ts';
import { COLD, pages } from './sets.mjs';

const { positionals: [variant], values: o } = parseArgs({ allowPositionals: true, options: { set: { type: 'string', default: 'tri' }, workers: { type: 'string', default: '4' }, flight: { type: 'string', default: '3' }, opt: { type: 'string', multiple: true, default: [] }, log: { type: 'string' }, save: { type: 'string' }, repeat: { type: 'string', default: '1' }, flags: { type: 'string', default: '' }, quiet: { type: 'boolean', default: false }, bare: { type: 'boolean', default: false }, short: { type: 'boolean', default: false }, json: { type: 'boolean', default: false } } });
const dir = `bench/out/variants/${variant}`, MASK = +(process.env.PIN_MASK ?? 0);
await guard(`${variant} ${o.set}`);
const began = performance.now(), from = clock(), busyBefore = busy(MASK), allBefore = busy(EVERY);
const srv = createServer((q, r) => {
  const path = decodeURIComponent(q.url);
  r.setHeader('cross-origin-resource-policy', 'same-origin');
  if (path === '/favicon.ico') return r.writeHead(204).end();
  if (path === '/') return r.setHeader('content-type', 'text/html; charset=utf-8').end('<script src=/files/page.js></script>');
  if (path.endsWith('.js')) r.setHeader('content-type', 'text/javascript; charset=utf-8');
  try { r.end(readFileSync(path.startsWith('/files/') ? `${dir}/${path.slice(7)}` : `bench/out${path}`)); } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu', ...o.flags.split(' ').filter(Boolean)] }), page = await browser.newPage();
page.on('pageerror', e => console.log('PAGE', e.message)); let noise = 0;
page.on('console', m => { if (noise++ < 5) console.log('CONSOLE', m.text().slice(0, 200)); });
await page.goto(`http://127.0.0.1:${srv.address().port}/`);
// No run may exceed one minute, whatever the variant does.
setTimeout(() => {
  console.log(`${variant} ${o.set} : INTERROMPU après 55 s`);
  if (o.log) append({ direction: o.log.split('|')[0], change: `${o.log.split('|')[1]} [${variant}, ${o.set}, ${o.workers} workers]`, seconds: 55, reason: 'Essai interrompu à 55 s, non terminé' });
  void browser.close().finally(() => process.exit(1));
}, 55000 - (performance.now() - began)).unref();
const options = Object.fromEntries(o.opt.map(s => s.split('=')).map(([k, v]) => [k, Number.isNaN(+v) ? v : +v]));
const boot = await page.evaluate(([w, x]) => boot(w, x), [+o.workers, options]);
const none = { total: NaN }, cold = o.bare || o.short ? none : await page.evaluate(([p, f]) => readAll(p, f), [COLD().flatMap(d => d.pages), +o.flight]);
if (o.short) await page.evaluate(([p, f]) => readAll(p, f), [COLD().flatMap(d => d.pages).slice(0, 1), 1]);
const warm = o.bare || o.short ? none : await page.evaluate(([p, f]) => readAll(p, f), [COLD().flatMap(d => d.pages), +o.flight]);
// Repeated pages lengthen the run of a fast engine; the words of the first pass are judged.
const docs = pages(o.set), once = docs.flatMap(d => d.pages), run = await page.evaluate(([p, f]) => readAll(p, f), [Array.from({ length: +o.repeat }, () => once).flat(), +o.flight]);
const busyDuring = busy(MASK) - busyBefore, allDuring = busy(EVERY) - allBefore, lasted = (performance.now() - began) / 1000, until = clock(), self = process.cpuUsage();
const tree = JSON.parse(execFileSync('pwsh', ['-NoProfile', '-File', 'bench/tree.ps1', String(process.pid)], { encoding: 'utf8' }));
await browser.close(); srv.close();

const n = run.pages.length, ms = {}, tally = {};
for (const p of run.pages) for (const [k, v] of Object.entries(p.ms)) ms[k] = (ms[k] ?? 0) + v / n;
let at = 0;
for (const d of docs) {
  const got = run.pages.slice(at, at += d.pages.length), truth = JSON.parse(readFileSync(d.truth, 'utf8'));
  // The quick set reads first pages only: keep the rows of the pages that were read.
  const v = judge(got, { ...truth, rows: truth.rows.filter(r => r.page <= d.pages.length) }), t = tally[group(truth).startsWith('RÉEL') ? 'real' : 'synth'] ??= { read: 0, numbers: 0, rows: 0, right: 0, silent: 0 };
  t.numbers += v.numbers.length; t.read += v.numbers.filter(x => x.found).length; t.rows += v.rows.length;
  t.right += v.rows.filter(r => r.status === 'juste').length; t.silent += v.rows.filter(r => r.status === 'muet').length;
  if (o.save) { mkdirSync(`bench/out/read/${o.save}`, { recursive: true }); writeFileSync(`bench/out/read/${o.save}/${d.doc}.json`, JSON.stringify({ truth: d.truth, pages: got })); }
}

const masks = [...new Set(tree.filter(p => p.type === 'renderer').map(p => p.mask))].map(m => '0x' + m.toString(16)), seconds = (performance.now() - began) / 1000, speed = (1000 * n) / run.total;
const pct = t => (t ? (100 * t.read) / t.numbers : undefined);
// Share of the pinned processors used by anything but this benchmark (its browser and this process).
const foreign = MASK ? Math.max(0, busyDuring - tree.reduce((s, p) => s + p.cpu, 0) - (self.user + self.system) / 1e6) / (lasted * 4) : undefined;
/** Logical processors kept busy by other programs, on the whole machine. */
const busyElsewhere = Math.max(0, allDuring - tree.reduce((s, p) => s + p.cpu, 0) - (self.user + self.system) / 1e6) / lasted;
console.log(`${variant} ${o.set} w${o.workers} f${o.flight} ${o.opt.join(' ')} | ${n} pages, ${speed.toFixed(3)} pages/s, ${(run.total / n).toFixed(0)} ms/page | démarrage ${boot.toFixed(0)} ms, 2 pages à froid ${cold.total.toFixed(0)} ms, à chaud ${warm.total.toFixed(0)} ms`);
console.log('  ', Object.entries(tally).map(([k, t]) => `${k}: nombres ${t.read}/${t.numbers} = ${pct(t).toFixed(2)} %, lignes ${t.right}/${t.rows}, muets ${t.silent}`).join(' | '));
if (!o.quiet) console.log('   ms/page', JSON.stringify(Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v * 10) / 10]))), 'affinité', masks.join(','), `essai ${seconds.toFixed(0)} s, de ${from.slice(11)} à ${until.slice(11)}, charge étrangère ${(100 * (foreign ?? NaN)).toFixed(1)} %, ailleurs ${busyElsewhere.toFixed(1)} processeur`);
const silent = (tally.synth?.silent ?? 0) + (tally.real?.silent ?? 0);
if (o.json) console.log(JSON.stringify({ pages: n, seconds, speed, cold: cold.total, warm: warm.total, boot, synth: pct(tally.synth), real: pct(tally.real), silent, foreign: 100 * (foreign ?? 0), busyElsewhere, set: o.set, mask: masks.join('+'), ms }));
if (o.log) {
  const [direction, change] = o.log.split('|');
  append({ direction, change: `${change} [${variant}, ${o.set}, ${o.workers} workers, ${o.flight} pages en vol, ${masks.join('+')}]`, pages: n, seconds, speed, synth: pct(tally.synth), real: pct(tally.real), silent, set: o.set, mask: masks.join('+'), from, until, foreign, condition: busyElsewhere > 0.9 ? 'chargée' : 'libre' });
}
