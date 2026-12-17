import type { Box, Gray, RecLine } from '../types.ts';
import { familiar } from './lexicon.ts';
import { textWidth, Wasm, type Chars, type Models, type Options, type Slot } from './wasm.ts';

let wasm: Wasm;

/** Read boxes with one model; inputs are padded to a multiple of 8 pixels. */
function readAll(slot: Slot, id: number, whole: Box[], squeeze: number, o: Options): RecLine[] {
  const boxes = whole.map(b => { const cut = Math.min(o.trim * (b.y1 - b.y0), (b.x1 - b.x0) / 4); return { ...b, x0: b.x0 + cut, x1: b.x1 - cut }; });
  const together = !!o.batchPad, texts = boxes.map(b => textWidth(b, squeeze)), padded = (w: number) => Math.ceil((w + o.margin) / 8) * 8, widest = padded(Math.max(...texts));
  return boxes.map((b, i) => wasm.read(slot, id, b, texts[i], together ? widest : padded(texts[i])));
}

const ops = {
  async init(a: { code: ArrayBuffer; models: Models; chars: Chars }) { wasm = await Wasm.create(a.code, a.models, a.chars); },

  analyse(a: { id: number; rgba: Uint8ClampedArray; w: number; h: number; options: Options }) {
    const t0 = performance.now();
    wasm.prepare(a.id, a.rgba, a.w, a.h);
    const t1 = performance.now(), boxes = wasm.detect(a.id, a.options), t2 = performance.now();
    return { boxes, page: wasm.page(a.id, a.w * a.h), ms: { prepare: t1 - t0, detect: t2 - t1 } };
  },

  turn(a: { id: number; from: number; size: number; turns: number; options: Options }) {
    wasm.turn(a.id, a.from, a.turns);
    return { boxes: wasm.detect(a.id, a.options), page: wasm.page(a.id, a.size), ms: { prepare: 0, detect: 0 } };
  },

  /**
   * The light model reads everything. The careful one reads again what matters: numbers, units
   * and doubtful labels, not long comment lines. Both opinions on numbers are kept for comparison.
   */
  recognise(a: { id: number; boxes: Box[]; options: Options }): { lines: RecLine[]; ms: Record<string, number> } {
    const o = a.options, t0 = performance.now(), lines = readAll('light', a.id, a.boxes, o.squeezeLight, o), t1 = performance.now();
    if (!wasm.hasCareful) return { lines, ms: { light: t1 - t0, careful: 0 } };
    const todo = lines.flatMap((l, i) => {
      const digits = l.chars.some(c => c >= '0' && c <= '9'), sure = l.confs.reduce((x, y) => x + y, 0) / (l.confs.length || 1);
      if (o.lexicon && sure >= o.familiarSure && familiar(l.chars.join(''))) return [];
      return l.chars.length < 60 && (digits || l.chars.length <= o.shortLabel || sure < o.sure) ? [i] : [];
    });
    if (todo.length) {
      const again = readAll('careful', a.id, todo.map(i => a.boxes[i]), o.squeezeCareful, o);
      todo.forEach((i, k) => { lines[i] = { ...again[k], second: lines[i].chars.join('') }; });
    }
    return { lines, ms: { light: t1 - t0, careful: performance.now() - t1, twice: todo.length } };
  },
};

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    const { op, args, page, evict } = data as { op: keyof typeof ops; args: never; page?: { id: number; gray: Gray }; evict?: number[] };
    evict?.forEach(id => wasm.forget(id));
    if (page) wasm.receive(page.id, page.gray);
    const result = await ops[op](args), moved = result && 'page' in result ? [result.page.data.buffer] : [];
    self.postMessage({ result }, { transfer: moved });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
