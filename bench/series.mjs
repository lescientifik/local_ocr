// Read whole series with one variant, in chunks of less than a minute, one after the other.
// usage: pwsh -NoProfile -File bench/pin.ps1 P node bench/series.mjs <variant> [--pages N per chunk] [--only series,series] [engine.mjs options]
import { spawnSync } from 'node:child_process';
import { guard } from './guard.mjs';
import { pages } from './sets.mjs';
await guard('séries');
const [variant, ...rest] = process.argv.slice(2), take = (k, d) => { const i = rest.indexOf(k); return i < 0 ? d : rest.splice(i, 2)[1]; };
const save = take('--save', variant), size = +take('--pages', 90), only = take('--only', 'synth,synth_final,synth_final2,synth_final3,real,real_plus').split(',');
for (const s of only) {
  const n = pages(s).reduce((t, d) => t + d.pages.length, 0), of = Math.ceil(n / size);
  for (let part = 1; part <= of; part++) {
    const r = spawnSync('node', ['bench/engine.mjs', variant, '--set', of > 1 ? `${s}:${part}/${of}` : s, '--bare', '--quiet', '--save', save, ...rest], { encoding: 'utf8' });
    process.stdout.write(r.stdout + r.stderr);
    if (r.status) process.exit(1);
  }
}
