// Score the extracted table against the truth. usage: node bench/score.ts <dir of saved words> [filter] [-v]
import { readFileSync, readdirSync } from 'node:fs';
import type { Word } from '../src/types.ts';
import { group, judge, type Truth } from './judge.ts';

const [dir, filter = '.', verbose] = process.argv.slice(2);
const sum: Record<string, Record<string, number>> = {};

for (const f of readdirSync(dir).filter(f => new RegExp(filter).test(f))) {
  const saved = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { truth: string; pages: { words: Word[] }[] };
  const truth = JSON.parse(readFileSync(saved.truth, 'utf8')) as Truth, v = judge(saved.pages, truth);
  const s = (sum[group(truth)] ??= { lignes: 0, valeur: 0, unite: 0, norme: 0, anterieurs: 0, anterieursTot: 0, muettes: 0, signalees: 0, enTrop: 0, alertesATort: 0 });
  for (const r of v.rows) {
    s.lignes++; s.anterieursTot += r.priors.length;
    s.valeur += +(r.status === 'juste'); s.muettes += +(r.status === 'muet'); s.signalees += +(r.status === 'signalé');
    s.alertesATort += +(r.status === 'juste' && r.warned); s.unite += +r.unit; s.norme += +r.range; s.anterieurs += r.priors.filter(Boolean).length;
  }
  s.enTrop += v.extra.length;
  const bad = [...v.rows.flatMap(r => r.notes), ...v.extra.map(r => `EN TROP ${r.id} "${r.label}" = ${r.value} ${r.unit}`)];
  if (verbose && bad.length) console.log(`--- ${f} (${truth.profile})\n  ${bad.join('\n  ')}`);
}
const total: Record<string, number> = {};
for (const s of Object.values(sum)) for (const [k, v] of Object.entries(s)) total[k] = (total[k] ?? 0) + v;
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
console.table(Object.fromEntries(Object.entries({ ...sum, TOTAL: total }).map(([k, s]) => [k, { lignes: s.lignes, valeur: pct(s.valeur, s.lignes), unité: pct(s.unite, s.lignes), norme: pct(s.norme, s.lignes), antérieurs: pct(s.anterieurs, s.anterieursTot), 'faux muets': s.muettes, 'faux signalés': s.signalees, 'en trop': s.enTrop, 'alertes à tort': s.alertesATort }])));
