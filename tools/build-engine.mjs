// Build the fast engine: node tools/build-engine.mjs -> engine/dist (code, three models, characters, bundled worker)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { bundle, endBundling } from './bundle.mjs';

const out = 'engine/dist';
mkdirSync(out, { recursive: true });
execFileSync('node', ['tools/convert.mjs', out], { stdio: 'inherit' });
execFileSync('cargo', ['build', '--release', '--quiet'], { cwd: 'engine', stdio: 'inherit' });
copyFileSync('engine/target/wasm32-unknown-unknown/release/lecture_engine.wasm', `${out}/engine.wasm`);
writeFileSync(`${out}/worker.js`, await bundle('src/fast/worker.ts'));
await endBundling();
const size = ['engine.wasm', 'det.bin', 'light.bin', 'careful.bin', 'chars.json', 'worker.js'].reduce((n, f) => n + statSync(`${out}/${f}`).size, 0);
console.log(`${out} : ${(size / 1e6).toFixed(2)} Mo, ${((size * 4) / 3e6).toFixed(1)} Mo une fois en texte (base64) dans une page`, readFileSync(`${out}/engine.wasm`).length, 'octets de code');
