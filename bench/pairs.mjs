// Foreign load of each pair of performance cores, with no benchmark running. usage: node bench/pairs.mjs [seconds]
import { busy, guard, MASKS } from './guard.mjs';
await guard('charge des cœurs');
const s = +(process.argv[2] ?? 15), before = Object.fromEntries(Object.entries(MASKS).map(([k, m]) => [k, busy(m)]));
await new Promise(r => setTimeout(r, s * 1000));
for (const [k, m] of Object.entries(MASKS)) console.log(k, '0x' + m.toString(16), `${((100 * (busy(m) - before[k])) / (4 * s)).toFixed(1)} %`);
process.exit(0);
