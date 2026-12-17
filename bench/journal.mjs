// The experiment log, bench/experiments.csv. One line per experiment; a field that was not measured stays empty.
// usage: node bench/journal.mjs add "direction" "what changed" <decision> "reason"     an idea judged without a benchmark
//        node bench/journal.mjs decide <number> <gardé|rejeté|non concluant> "reason"  the verdict of a logged run
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FILE = 'bench/experiments.csv';
export const FIELDS = ['numero', 'date_heure', 'direction', 'changement', 'commit', 'pages', 'duree_s', 'pages_par_s', 'ms_par_page', 'gain_vs_baseline', 'nombres_lus_synth_pct', 'nombres_lus_reel_pct', 'erreurs_muettes', 'decision', 'raison', 'debut', 'fin', 'charge_etrangere_pct', 'masque', 'machine', 'temoin', 'gain_vs_temoin', 'dispersion_gain'];
const quote = v => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export function rows() {
  if (!existsSync(FILE)) return [];
  return readFileSync(FILE, 'utf8').trim().split('\n').slice(1).map(l => {
    const cells = [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]));
    return Object.fromEntries(FIELDS.map((f, i) => [f, cells[i] ?? '']));
  });
}
export const write = all => writeFileSync(FILE, [FIELDS.join(','), ...all.map(r => FIELDS.map(f => quote(String(r[f] ?? ''))).join(','))].join('\n') + '\n');
const git = () => execFileSync('git', ['describe', '--always', '--dirty', '--exclude=*'], { encoding: 'utf8' }).trim();
const now = () => new Date().toLocaleString('sv-SE');
const fix = (v, d) => (v === undefined ? '' : v.toFixed(d));

export function append(e) {
  const all = rows();
  all.push({ numero: all.length + 1, date_heure: now(), direction: e.direction, changement: e.change, commit: git(), pages: e.pages ?? '', duree_s: fix(e.seconds, 0), pages_par_s: fix(e.speed, 3), ms_par_page: e.speed ? (1000 / e.speed).toFixed(0) : '', gain_vs_baseline: e.gain ? `x${e.gain.toFixed(2)}` : '', nombres_lus_synth_pct: fix(e.synth, 2), nombres_lus_reel_pct: fix(e.real, 2), erreurs_muettes: e.silent ?? '', decision: e.decision ?? '', raison: e.reason ?? '', debut: e.from ?? '', fin: e.until ?? '', charge_etrangere_pct: e.foreign === undefined ? '' : (100 * e.foreign).toFixed(1), masque: e.mask ?? '', machine: e.condition ?? '', temoin: e.witness ?? '', gain_vs_temoin: e.versus ? `x${e.versus.toFixed(3)}` : '', dispersion_gain: e.spread ?? '' });
  write(all);
  console.log(`expérience n° ${all.length}`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  if (cmd === 'add') append({ direction: a, change: b, decision: c, reason: d });
  if (cmd === 'decide') { const all = rows(), r = all[a - 1]; r.decision = b; r.raison = c; write(all); }
}
