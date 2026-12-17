// Convert the three models for the custom engine. usage: node tools/convert.mjs <out dir> [--float] [--<det|light|careful>=<pruning file>]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { charset } from './charset.mjs';
const [out, ...args] = process.argv.slice(2), flags = args.filter(a => a === '--float');
mkdirSync(out, { recursive: true });
const run = (...a) => execFileSync('uv', ['run', '--no-project', '--with', 'onnx', 'tools/convert.py', ...a, ...flags], { stdio: 'inherit' }), chars = {};
for (const [name, model] of [['det', 'tiny_det'], ['light', 'tiny_rec'], ['careful', 'small_rec']]) {
  const src = `models/PP-OCRv6_${model}_onnx/inference`, extra = [];
  if (name !== 'det') {
    const all = charset(`${src}.yml`), kept = all.flatMap((c, i) => (c === undefined ? [] : [i]));
    chars[name] = kept.map(i => all[i]);
    extra.push(`--classes=${kept.join(',')}`);
  }
  const pruning = args.find(a => a.startsWith(`--${name}=`));
  if (pruning) extra.push(`--prune=${pruning.split('=')[1]}`);
  run(`${src}.onnx`, `${out}/${name}.bin`, ...extra);
}
writeFileSync(`${out}/chars.json`, JSON.stringify(chars));
