import { Engine } from '../src/engine.ts';
import { readFile, setupPdf } from '../src/input.ts';

declare const PARTS: { worker: string; pdfWorker: string; binaries: Record<string, string> };
const url = (s: string) => URL.createObjectURL(new Blob([s], { type: 'text/javascript' }));
const get = async (p: string) => (await fetch(p)).arrayBuffer();
setupPdf(url(PARTS.pdfWorker), Object.fromEntries(Object.entries(PARTS.binaries).map(([k, v]) => [k, Uint8Array.from(atob(v), c => c.charCodeAt(0))])));
let engine: Engine;

Object.assign(window, {
  async start(det: string, light: string, lightChars: (string | null)[], size: number, maxSide: number, careful?: string, carefulChars?: (string | null)[]) {
    engine?.stop();
    const t = performance.now(), chars = (c: (string | null)[]) => c.map(x => x ?? undefined), model = (m: string) => get(`/models/${m}/inference.onnx`);
    engine = await Engine.start(url(PARTS.worker), {
      wasm: await get('/ort.wasm'), det: await model(det), light: await model(light), lightChars: chars(lightChars),
      ...(careful ? { careful: await model(careful), carefulChars: chars(carefulChars!) } : {}),
    }, size);
    engine.options.maxSide = maxSide;
    return performance.now() - t;
  },
  async read(path: string) {
    const f = new File([await get(path)], path), pages = [];
    const t = performance.now();
    for await (const p of readFile(f)) {
      const t1 = performance.now(), r = await engine.read(p.rgba, p.w, p.h);
      pages.push({ words: r.words, ms: r.ms, ocr: performance.now() - t1 });
    }
    return { pages, total: performance.now() - t };
  },
});
