// Paired comparison of two variants on the same pages: is B worse than A?
// usage: node bench/paired.ts <A> <B> [document filter] [-v]     (names of directories in bench/out/read)
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import type { Word } from '../src/types.ts';
import { judge, type Truth } from './judge.ts';

const [a, b, filter = '.', verbose] = process.argv.slice(2);
const dir = (v: string) => `bench/out/read/${v}`;
/** Per page: paired outcomes [right in A, right in B]. */
interface Item { page: string; a: boolean; b: boolean }
const measures = ['nombres lus', 'lignes : valeur juste', 'normes justes', 'antérieurs justes'] as const;
const groups: Record<string, Record<string, Item[]>> = {}, silent: Record<string, { a: string[]; b: string[] }> = {}, flagged: Record<string, [number, number, number, number]> = {};

const family = (doc: string) => (doc.startsWith('real_fresh') ? 'RÉEL (scans neufs des 5 extraits)' : doc.startsWith('real_plus') ? 'RÉEL (nouveaux scans des 5 extraits)' : doc.startsWith('real') ? 'RÉEL (10 pages)' : doc.startsWith('synth_fresh') ? 'SYNTHÉTIQUE (série neuve)' : 'SYNTHÉTIQUE');
for (const f of readdirSync(dir(a)).filter(f => new RegExp(filter).test(f) && existsSync(`${dir(b)}/${f}`))) {
  const read = (v: string) => JSON.parse(readFileSync(`${dir(v)}/${f}`, 'utf8')) as { truth: string; pages: { words: Word[] }[] };
  const A = read(a), B = read(b), truth = JSON.parse(readFileSync(A.truth, 'utf8')) as Truth;
  if (A.pages.length !== B.pages.length) { console.log('pages différentes, ignoré :', f); continue; }
  const rows = { ...truth, rows: truth.rows.filter(r => r.page <= A.pages.length) }, va = judge(A.pages, rows), vb = judge(B.pages, rows), g = family(f);
  const items = (groups[g] ??= Object.fromEntries(measures.map(m => [m, []])));
  va.numbers.forEach((n, i) => items['nombres lus'].push({ page: `${f}#${n.page}`, a: n.found, b: vb.numbers[i].found }));
  const s = (silent[g] ??= { a: [], b: [] }), w = (flagged[g] ??= [0, 0, 0, 0]);
  va.rows.forEach((r, i) => {
    const q = vb.rows[i], page = `${f}#${r.page}`;
    items['lignes : valeur juste'].push({ page, a: r.status === 'juste', b: q.status === 'juste' });
    items['normes justes'].push({ page, a: r.range, b: q.range });
    r.priors.forEach((p, k) => items['antérieurs justes'].push({ page, a: p, b: q.priors[k] }));
    if (r.status === 'muet') s.a.push(`${f} ${r.notes[0]}`);
    if (q.status === 'muet') s.b.push(`${f} ${q.notes[0]}`);
    w[0] += +(r.status === 'juste' && r.warned); w[1] += +(q.status === 'juste' && q.warned); w[2] += +(r.status === 'absent'); w[3] += +(q.status === 'absent');
    if (verbose && r.status !== q.status) console.log(`${f} p${r.page} ${r.label} : ${r.status} -> ${q.status}  ${q.notes[0] ?? r.notes[0]}`);
  });
}

/** Small reproducible generator (mulberry32). */
let seed = 12345;
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
/** Two-sided exact McNemar test. */
function mcnemar(lost: number, won: number): number {
  const n = lost + won;
  let p = 0, c = 0.5 ** n;
  if (n > 1000) return NaN;
  for (let k = 0; k <= Math.min(lost, won); k++) { p += c; c = (c * (n - k)) / (k + 1); }
  return Math.min(1, 2 * p);
}
const pct = (x: number, d = 2) => `${(100 * x).toFixed(d).replace('.', ',')} %`;

for (const [g, by] of Object.entries(groups)) {
  console.log(`\n${g}   A = ${a}, B = ${b}`);
  for (const [m, items] of Object.entries(by)) {
    if (!items.length) continue;
    const pages = new Map<string, { n: number; d: number }>();
    for (const i of items) { const p = pages.get(i.page) ?? { n: 0, d: 0 }; p.n++; p.d += +i.b - +i.a; pages.set(i.page, p); }
    const all = [...pages.values()], n = items.length, right = (k: 'a' | 'b') => items.filter(i => i[k]).length / n, lost = items.filter(i => i.a && !i.b).length, won = items.filter(i => !i.a && i.b).length, diff = (won - lost) / n;
    // Numbers of one page are not independent: resample whole pages, and flip the sign of whole pages.
    const draws = Array.from({ length: 4000 }, () => { let d = 0, t = 0; for (let k = 0; k < all.length; k++) { const p = all[(random() * all.length) | 0]; d += p.d; t += p.n; } return d / t; }).sort((x, y) => x - y);
    const moved = all.filter(p => p.d), target = Math.abs(won - lost);
    let extreme = 0;
    for (let k = 0; k < 4000; k++) if (Math.abs(moved.reduce((s, p) => s + (random() < 0.5 ? p.d : -p.d), 0)) >= target) extreme++;
    console.log(`  ${m.padEnd(22)} ${pct(right('a'))} -> ${pct(right('b'))} (n = ${n}, ${all.length} pages) : perdus ${lost}, gagnés ${won} ; écart ${diff >= 0 ? '+' : ''}${pct(diff)} [${pct(draws[100])} ; ${pct(draws[3899])}] ; McNemar p = ${mcnemar(lost, won).toFixed(3)}, par page p = ${(moved.length ? extreme / 4000 : 1).toFixed(3)}`);
  }
  const s = silent[g], w = flagged[g];
  console.log(`  faux muets : ${s.a.length} -> ${s.b.length} ; alertes à tort : ${w[0]} -> ${w[1]} ; lignes absentes : ${w[2]} -> ${w[3]}`);
  for (const x of s.b.filter(x => !s.a.includes(x))) console.log('     NOUVEAU MUET', x);
  for (const x of s.a.filter(x => !s.b.includes(x))) console.log('     muet disparu', x);
}
