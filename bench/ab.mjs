// Alternate variants (A B A B…), one run at a time, and compare medians within this session only.
// usage: pwsh -NoProfile -File bench/pin.ps1 P2 node bench/ab.mjs <rounds> "<variant> [engine.mjs options]" "<variant> [options] [:: direction | change]"...
// The first arm is the witness. An arm with "::" gets one line in bench/experiments.csv. A round whose arms met clearly different
// foreign loads is thrown away and done again, because the load varied, not because it was high.
import { spawnSync } from 'node:child_process';
import { append } from './journal.mjs';
import { clock, guard } from './guard.mjs';

/** Largest gap between the foreign loads of the arms of a round, in points of the four pinned processors. */
const GAP = 6;
await guard('comparaison alternée');
const [rounds, ...args] = process.argv.slice(2), arms = args.map(a => { const [run, log] = a.split('::').map(s => s.trim()); return { run, log, got: [] }; }), from = clock();
const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
let spare = Math.ceil(+rounds / 2), uneven = 0;
for (let r = 0; r < +rounds; r++) {
  const round = arms.map(arm => {
    const p = spawnSync('node', ['bench/engine.mjs', ...arm.run.split(' ').filter(Boolean), '--json'], { encoding: 'utf8' }), line = p.stdout.split('\n').find(l => l.startsWith('{'));
    if (!line) { console.log(p.stdout, p.stderr); process.exit(1); }
    return JSON.parse(line);
  }), loads = round.map(x => x.foreign), gap = Math.max(...loads) - Math.min(...loads);
  if (gap > GAP && spare > 0) { spare--; r--; console.log(`tour recommencé : charges inégales (${loads.map(x => x.toFixed(0)).join(', ')} %), vitesses ${round.map(x => x.speed.toFixed(3)).join(' ')}`); continue; }
  if (gap > GAP) uneven++;
  round.forEach((x, i) => arms[i].got.push(x));
}
const until = clock(), witness = arms[0], original = arms.find(a => a.run.startsWith('baseline ') || a.run === 'baseline');
// Gains come from the ratio inside each round: neighbours in time met the same load.
const ratio = (arm, to) => median(arm.got.map((x, i) => x.speed / to.got[i].speed));
for (const arm of arms) {
  const { run, log, got } = arm, of = k => got.map(r => r[k]), s = of('speed'), { pages, synth, real, silent, set, mask } = got[0], q = got.map((x, i) => x.speed / witness.got[i].speed);
  const spread = `${Math.min(...q).toFixed(3)} à ${Math.max(...q).toFixed(3)}`, condition = of('busyElsewhere').some(x => x > 0.9) ? 'chargée' : 'libre';
  console.log(`${run.padEnd(34)} médiane ${median(s).toFixed(3)} pages/s, x${ratio(arm, witness).toFixed(3)} (${spread})${original ? `, x${ratio(arm, original).toFixed(2)} l'original` : ''} | 2 pages : ${median(of("cold"))?.toFixed(0) ?? "–"} puis ${median(of("warm"))?.toFixed(0) ?? "–"} ms | synth ${synth?.toFixed(2)} réel ${real?.toFixed(2)} muets ${silent} | étranger ${of('foreign').map(x => x.toFixed(0)).join(' ')} % | machine ${condition}`);
  if (!log) continue;
  const [direction, change] = log.split('|').map(x => x.trim());
  append({ direction, change: `${change} [${run}, ${set}, ${rounds} tours alternés]`, pages, seconds: median(of('seconds')), speed: median(s), synth, real, silent, mask, from, until, foreign: median(of('foreign')) / 100, condition, witness: `${witness.run} (${median(witness.got.map(x => x.speed)).toFixed(3)})`, versus: ratio(arm, witness), spread, gain: original && arm !== original ? ratio(arm, original) : undefined });
}
if (uneven) console.log(`${uneven} tour(s) gardé(s) malgré des charges inégales`);
