// Build the single-file application: node build.mjs -> dist/bilans.html
// The optimised engine must have been built first: node tools/build-engine.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { bundle, parts } from './tools/bundle.mjs';
import { charset } from './tools/charset.mjs';

const ORT = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version;
// Pinned commits: the checksum below would refuse any other version anyway.
const hf = (repo, commit) => ({ file: `models/${repo}/inference.onnx`, url: `https://huggingface.co/PaddlePaddle/${repo}/resolve/${commit}/inference.onnx` });
const sources = {
  runtime: { file: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', url: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT}/dist/ort-wasm-simd-threaded.wasm` },
  'det-tiny': hf('PP-OCRv6_tiny_det_onnx', '2ba1506c0380b8f0b03dd142459aac66d4421f6c'),
  'rec-tiny': hf('PP-OCRv6_tiny_rec_onnx', '2612ab37152ae0a677521bae4e1e3d4fb4cf7c30'),
  'rec-small': hf('PP-OCRv6_small_rec_onnx', 'b8f84f0b80c529de40b4fbb3544b84fa7233a513'),
};
const files = Object.entries(sources).map(([key, { file, url }]) => {
  const data = readFileSync(file);
  return { key, url, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
});
const sparse = m => { const c = charset(`models/PP-OCRv6_${m}_rec_onnx/inference.yml`); return { size: c.length, at: c.flatMap((s, i) => (s === undefined ? [] : [[i, s]])) }; };
const data = { ...(await parts()), charsets: { light: sparse('tiny'), careful: sparse('small') } };
if (!existsSync('engine/dist/engine.wasm')) throw new Error("Moteur optimisé absent : lancez d'abord node tools/build-engine.mjs");
const packed = f => gzipSync(readFileSync(`engine/dist/${f}`), { level: 9 }).toString('base64');
const fast = {
  worker: await bundle('src/fast/worker.ts'), chars: JSON.parse(readFileSync('engine/dist/chars.json', 'utf8')),
  files: { code: packed('engine.wasm'), det: packed('det.bin'), light: packed('light.bin'), careful: packed('careful.bin') },
};
const code = `const FAST=${JSON.stringify(fast)},MODEL_FILES=${JSON.stringify(files)},PARTS=${JSON.stringify(data)};\n${await bundle('src/main.ts')}`;
// Nothing inside the inlined script may close the tag; "\/" and "\x3c" are the same characters in JS strings.
const safe = code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3c!--');
const html = readFileSync('src/index.html', 'utf8').replace('/*CSS*/', () => readFileSync('src/style.css', 'utf8')).replace('/*JS*/', () => safe);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/bilans.html', html);
console.log(`dist/bilans.html ${(html.length / 1e6).toFixed(2)} Mo, moteur initial à télécharger ${(files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(0)} Mo`);
