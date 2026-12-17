// In-page side of test/engine.test.ts: a local page that carries the fast engine, like the future application.
import { Engine } from '../src/fast/engine.ts';
import { readFile, setupPdf } from '../src/input.ts';
import { parseDocument } from '../src/parse.ts';

declare const DATA: { worker: string; pdfWorker: string; binaries: Record<string, string>; chars: { light: string[]; careful: string[] }; files: Record<'code' | 'det' | 'light' | 'careful', string> };
const bytes = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0)), url = (s: string) => URL.createObjectURL(new Blob([s], { type: 'text/javascript' }));
setupPdf(url(DATA.pdfWorker), Object.fromEntries(Object.entries(DATA.binaries).map(([k, v]) => [k, bytes(v)])));
const part = (k: keyof typeof DATA.files) => bytes(DATA.files[k]).buffer;
const engine = Engine.start(url(DATA.worker), { code: part('code'), models: { det: part('det'), light: part('light'), careful: part('careful') }, chars: DATA.chars }, 2);

/** Turn RGBA pixels clockwise by quarter turns. */
function turned(p: { rgba: Uint8ClampedArray; w: number; h: number }, turns: number) {
  for (let t = 0; t < turns; t++) {
    const { w, h } = p, from = new Uint32Array(p.rgba.buffer), to = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) to[x * h + (h - 1 - y)] = from[y * w + x];
    p = { rgba: new Uint8ClampedArray(to.buffer), w: h, h: w };
  }
  return p;
}

Object.assign(window, {
  async table(pdf: string, turns = 0) {
    const e = await engine, pages = [];
    for await (const p of readFile(new File([bytes(pdf)], 'x.pdf', { type: 'application/pdf' }))) { const q = turned(p, turns), r = await e.read(q.rgba, q.w, q.h); pages.push({ words: r.words, width: r.gray.w }); }
    return parseDocument(pages).results.map(r => ({ id: r.id, page: r.page, value: r.value, warnings: r.warnings }));
  },
});
