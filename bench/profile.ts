// Single-threaded profile of the engine inside a page: time per stage and per operation.
import { DEFAULTS, Wasm, textWidth, type Chars } from '../src/fast/wasm.ts';

declare const CHARS: Chars;
interface Row { n: number; ms: number }
const get = async (p: string) => (await fetch(p)).arrayBuffer();

Object.assign(window, {
  async profile(pages: { file: string; w: number; h: number }[], rounds: number) {
    const ops = new Map<string, Row>(), stages = new Map<string, Row>();
    let on = false;
    const add = (m: Map<string, Row>, k: string, ms: number) => { if (!on) return; const r = m.get(k) ?? { n: 0, ms: 0 }; r.n++; r.ms += ms; m.set(k, r); };
    const kinds = ['1x1', 'conv', 'dw', 'se', 'mlp', 'encoder', 'head', 'deconv', 'autre'];
    const env = { now: () => performance.now(), record: (model: number, op: number, ms: number, kind: number, h: number, w: number, ci: number, co: number) => add(ops, `${model} ${String(op).padStart(2)} ${kinds[kind]} ${ci}->${co} h${h}${model > 60 ? ` w${w}` : ''}`, ms) };
    const wasm = await Wasm.create(await WebAssembly.compile(await get('/files/engine.wasm')), { det: await get('/files/det.bin'), light: await get('/files/light.bin'), careful: await get('/files/careful.bin') }, CHARS, { env });
    const time = <T>(k: string, f: () => T): T => { const t = performance.now(), r = f(); add(stages, k, performance.now() - t); return r; };
    let boxes = 0, width = 0;
    for (let round = 0; round <= rounds; round++) {
      on = round > 0;
      for (const [id, p] of pages.entries()) {
        const grey = new Uint8Array(await get(`/pages/${p.file}`)), rgba = new Uint8ClampedArray(grey.length * 4);
        grey.forEach((v, i) => rgba.fill(v, 4 * i, 4 * i + 3));
        time('préparation', () => wasm.prepare(id, rgba, p.w, p.h));
        const found = time('détection', () => wasm.detect(id, DEFAULTS));
        if (on) { boxes += found.length; width += found.reduce((n, b) => n + textWidth(b), 0); }
        for (const b of found) { const t = textWidth(b), w = Math.ceil((t + 8) / 8) * 8; time('petit lecteur', () => wasm.read('light', id, b, t, w)); time('grand lecteur', () => wasm.read('careful', id, b, t, w)); }
        wasm.forget(id);
      }
    }
    const n = pages.length * rounds, sort = (m: Map<string, Row>) => [...m].map(([k, r]) => [k, r.ms / n, r.n / n] as const).sort((a, b) => b[1] - a[1]);
    return { ops: sort(ops), stages: sort(stages), boxes: boxes / n, width: width / n };
  },
});
