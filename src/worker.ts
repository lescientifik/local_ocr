import * as ort from 'onnxruntime-web/wasm';
import { estimateSkew, normaliseLevels, quarterTurn, rotate, toGray } from './imaging.ts';
import { detect, recognise, type DetOptions } from './ocr.ts';
import type { Box, Gray } from './types.ts';

type Charset = (string | undefined)[];
interface Reader { session: ort.InferenceSession; charset: Charset }

let det: ort.InferenceSession, light: Reader, careful: Reader | undefined;
const pages = new Map<number, Gray>();

function straighten(g: Gray): Gray {
  const angle = estimateSkew(g);
  return Math.abs(angle) >= 0.08 ? rotate(g, angle) : g;
}

const ops = {
  async init(a: { wasm: ArrayBuffer; det: ArrayBuffer; light: ArrayBuffer; lightChars: Charset; careful?: ArrayBuffer; carefulChars?: Charset }) {
    ort.env.wasm.wasmBinary = a.wasm;
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const open = (m: ArrayBuffer) => ort.InferenceSession.create(new Uint8Array(m), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    det = await open(a.det);
    light = { session: await open(a.light), charset: a.lightChars };
    if (a.careful && a.carefulChars) careful = { session: await open(a.careful), charset: a.carefulChars };
  },

  /** Clean the page (grey levels, skew) and find the text boxes. */
  async analyse(a: { rgba: Uint8ClampedArray; w: number; h: number; options: DetOptions }) {
    const t0 = performance.now(), raw = toGray(a.rgba, a.w, a.h);
    normaliseLevels(raw);
    const page = straighten(raw), t1 = performance.now(), boxes = await detect(det, page, a.options);
    return { page, boxes, ms: { prepare: t1 - t0, detect: performance.now() - t1 } };
  },

  async turn(a: { gray: Gray; turns: number; options: DetOptions }) {
    const page = straighten(quarterTurn(a.gray, a.turns));
    return { page, boxes: await detect(det, page, a.options), ms: { prepare: 0, detect: 0 } };
  },

  /**
   * The light model reads everything. The careful one reads again what matters: numbers, units
   * and doubtful labels, not long comment lines. Both opinions on numbers are kept for comparison.
   */
  async recognise(a: { boxes: Box[] }, page: Gray) {
    const lines = await recognise(light.session, page, a.boxes, light.charset);
    if (!careful) return lines;
    const todo = lines.flatMap((l, i) => {
      const digits = l.chars.some(c => c >= '0' && c <= '9'), sure = l.confs.reduce((x, y) => x + y, 0) / (l.confs.length || 1);
      return l.chars.length < 60 && (digits || l.chars.length <= 12 || sure < 0.97) ? [i] : [];
    });
    if (!todo.length) return lines;
    const again = await recognise(careful.session, page, todo.map(i => a.boxes[i]), careful.charset);
    todo.forEach((i, k) => { lines[i] = { ...again[k], second: lines[i].chars.join('') }; });
    return lines;
  },
};

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    const { op, args, page } = data as { op: keyof typeof ops; args: never; page?: { id: number; gray?: Gray; evict?: number } };
    if (page?.gray) pages.set(page.id, page.gray);
    if (page?.evict !== undefined) pages.delete(page.evict);
    self.postMessage({ result: await ops[op](args, pages.get(page?.id ?? -1)!) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
