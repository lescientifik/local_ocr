// Refresh the table of directions in docs/optimisation-vitesse.md from bench/experiments.csv. usage: node bench/report.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { rows } from './journal.mjs';
const FILE = 'docs/optimisation-vitesse.md', [open, close] = ['<!-- tableau -->', '<!-- fin du tableau -->'];
const times = v => Number((v || '').slice(1)) || 0, cell = (v, unit = '') => (v === '' ? '–' : `${String(v).replace('.', ',').replace(/^x/, '×')}${unit}`);
// Runs compared with the original come first, then those only compared with the engine of the moment, then unmeasured ideas.
const table = rows().sort((a, b) => times(b.gain_vs_baseline) - times(a.gain_vs_baseline) || times(b.gain_vs_temoin) - times(a.gain_vs_temoin) || a.numero - b.numero)
  .map(r => `| ${r.numero} | ${r.direction} : ${r.changement.replace(/ \[[^\]]*\]$/, '').replace(/\|/g, '/')} | ${cell(r.pages_par_s)} | ${r.machine || '–'} | ${cell(r.gain_vs_baseline)} | ${r.gain_vs_temoin ? `${cell(r.gain_vs_temoin)} (${r.temoin.replace(/ \(.*/, '').replace(/--\w+ ?/g, '').trim()})` : '–'} | ${cell(r.nombres_lus_synth_pct, ' %')} | ${cell(r.nombres_lus_reel_pct, ' %')} | ${cell(r.erreurs_muettes)} | ${r.decision || 'en cours'} |`);
const head = ['| n° | Direction | pages/s | machine | gain sur l\'original | gain sur le témoin | synth. | réel | muets | verdict |', '|---|---|---|---|---|---|---|---|---|---|'];
const doc = readFileSync(FILE, 'utf8'), a = doc.indexOf(open), b = doc.indexOf(close);
writeFileSync(FILE, `${doc.slice(0, a + open.length)}\n${[...head, ...table].join('\n')}\n${doc.slice(b)}`);
console.log(table.length, 'lignes');
