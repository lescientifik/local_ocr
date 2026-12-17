// Shared bundling steps: every script and binary ends up as text inside one page.
import { build, stop } from 'esbuild';
import { readFileSync } from 'node:fs';
// import.meta.url must not look like file://, or ONNX Runtime resolves URLs against the "null" origin of local pages.
const js = async (entry, opt = {}) => (await build({ entryPoints: [entry], bundle: true, minify: true, write: false, format: 'iife', target: 'chrome110', logLevel: 'error', define: { 'import.meta.url': '"https://inline.invalid/x.js"' }, ...opt })).outputFiles[0].text;
export const parts = async () => ({
  worker: await js('src/worker.ts', { alias: { 'onnxruntime-web/wasm': './node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs' } }),
  pdfWorker: await js('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
  binaries: Object.fromEntries(['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm'].map(f => [f, readFileSync(`node_modules/pdfjs-dist/wasm/${f}`).toString('base64')])),
});
export const bundle = js;
/** End the background compiler, so that a benchmark started by the same script runs alone. */
export const endBundling = stop;
