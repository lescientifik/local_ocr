// Freeze an engine variant under bench/out/variants/<name>, so that measurements never include a build and can be replayed.
// usage: node bench/variant.mjs baseline   |   node bench/variant.mjs <name>   [models: float|int8]   (current sources)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { bundle } from '../tools/bundle.mjs';
import { charset } from '../tools/charset.mjs';

const name = process.argv[2], dir = `bench/out/variants/${name}`;
mkdirSync(dir, { recursive: true });
if (name.startsWith('baseline')) {
  const worker = await bundle('.variants/baseline/src/worker.ts', { alias: { 'onnxruntime-web/wasm': './node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs' } });
  const table = m => charset(`models/PP-OCRv6_${m}_rec_onnx/inference.yml`).map(c => c ?? null);
  // "baseline-latin": the original engine with PP-OCRv5 latin as careful reader, to judge that model.
  const careful = name === 'baseline-latin' ? 'latin_PP-OCRv5_mobile' : 'PP-OCRv6_small', chars = { light: table('tiny'), careful: charset(`models/${careful}_rec_onnx/inference.yml`).map(c => c ?? null) };
  writeFileSync(`${dir}/page.js`, `const WORKER=${JSON.stringify(worker)},CHARS=${JSON.stringify(chars)};` + await bundle('bench/drive-baseline.ts'));
  for (const [to, from] of Object.entries({ 'ort.wasm': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'det.onnx': 'models/PP-OCRv6_tiny_det_onnx/inference.onnx', 'light.onnx': 'models/PP-OCRv6_tiny_rec_onnx/inference.onnx', 'careful.onnx': `models/${careful}_rec_onnx/inference.onnx` })) copyFileSync(from, `${dir}/${to}`);
} else {
  const models = `bench/out/models/${process.argv[3] ?? 'int8'}`;
  execFileSync('cargo', ['build', '--release', '--quiet'], { cwd: 'engine', stdio: 'inherit' });
  copyFileSync('engine/target/wasm32-unknown-unknown/release/lecture_engine.wasm', `${dir}/engine.wasm`);
  for (const m of ['det', 'light', 'careful']) copyFileSync(`${models}/${m}.bin`, `${dir}/${m}.bin`);
  writeFileSync(`${dir}/page.js`, `const WORKER=${JSON.stringify(await bundle('src/fast/worker.ts'))},CHARS=${readFileSync(`${models}/chars.json`, 'utf8')};` + await bundle('bench/drive-fast.ts'));
}
console.log(dir);
