import * as ort from 'onnxruntime-web/wasm';
import { resizeRegion } from './imaging.ts';
import type { Box, Gray, RecLine } from './types.ts';

export interface DetOptions { maxSide: number; thresh: number; boxThresh: number; unclip: number }
export const DET: DetOptions = { maxSide: 1280, thresh: 0.25, boxThresh: 0.45, unclip: 1.5 };

/** Find text boxes with a DB-type detector. The page must already be straight. */
export async function detect(s: ort.InferenceSession, g: Gray, o: DetOptions): Promise<Box[]> {
  const k = Math.min(1, o.maxSide / Math.max(g.w, g.h));
  const w = Math.max(32, Math.round((g.w * k) / 32) * 32), h = Math.max(32, Math.round((g.h * k) / 32) * 32);
  const n = w * h, input = new Float32Array(n * 3);
  resizeRegion(g, { x0: 0, y0: 0, x1: g.w, y1: g.h }, w, h, (i, v) => {
    const u = v / 255;
    input[i] = (u - 0.485) / 0.229; input[i + n] = (u - 0.456) / 0.224; input[i + 2 * n] = (u - 0.406) / 0.225;
  });
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) });
  const prob = out[s.outputNames[0]].data as Float32Array;
  const boxes = components(prob, w, h, o).map(b => ({ x0: (b.x0 * g.w) / w, x1: (b.x1 * g.w) / w, y0: (b.y0 * g.h) / h, y1: (b.y1 * g.h) / h }));
  return splitTall(g, boxes);
}

/** Dot leaders sometimes glue several lines into one box: cut such boxes at the empty rows. */
function splitTall(g: Gray, boxes: Box[]): Box[] {
  const heights = boxes.map(b => b.y1 - b.y0).sort((a, b) => a - b), typical = heights[heights.length >> 1];
  return boxes.flatMap(b => {
    if (b.y1 - b.y0 < 1.5 * typical) return [b];
    const top = Math.max(0, Math.floor(b.y0)), rows: number[] = [];
    for (let y = top; y < Math.min(g.h, b.y1); y++) {
      let ink = 0;
      for (let x = Math.floor(Math.max(0, b.x0)); x < Math.min(g.w, b.x1); x++) ink += Math.max(0, 190 - g.data[y * g.w + x]);
      rows.push(ink);
    }
    const smooth = rows.map((_, i) => ((rows[i - 1] ?? 0) + rows[i] + (rows[i + 1] ?? 0)) / 3), floor = Math.min(...smooth), limit = floor + 0.22 * (Math.max(...smooth) - floor);
    const bands: [number, number][] = [];
    smooth.forEach((v, i) => {
      if (v < limit) return;
      const last = bands.at(-1);
      if (last && i - last[1] <= 0.12 * typical) last[1] = i; else bands.push([i, i]);
    });
    const kept = bands.filter(([a, z]) => z - a > 0.22 * typical);
    const pad = 0.2 * typical;
    return kept.length < 2 ? [b] : kept.map(([a, z]) => ({ x0: b.x0, x1: b.x1, y0: Math.max(0, top + a - pad), y1: Math.min(g.h, top + z + pad) }));
  });
}

function components(prob: Float32Array, w: number, h: number, o: DetOptions): Box[] {
  const seen = new Uint8Array(w * h), stack: number[] = [], boxes: Box[] = [];
  for (let start = 0; start < prob.length; start++) {
    if (seen[start] || prob[start] < o.thresh) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, count = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i / w) | 0;
      sum += prob[i]; count++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
        if (ok && !seen[j] && prob[j] >= o.thresh) { seen[j] = 1; stack.push(j); }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (count < 8 || bh < 3 || sum / count < o.boxThresh) continue;
    const d = (bw * bh * o.unclip) / (2 * (bw + bh));
    boxes.push({ x0: Math.max(0, x0 - d), y0: Math.max(0, y0 - d), x1: Math.min(w, x1 + 1 + d), y1: Math.min(h, y1 + 1 + d) });
  }
  return boxes;
}

export const REC_H = 48;
export const recWidth = (b: Box): number => Math.max(24, Math.round(((b.x1 - b.x0) * REC_H) / (b.y1 - b.y0)));

/** Grey levels [background, ink] when a box holds light text on a darker band, such as a coloured table header. */
function lightOnDark(g: Gray, b: Box): [number, number] | undefined {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = Math.ceil(b.y0); y < b.y1 && y < g.h; y += 2) for (let x = Math.ceil(b.x0); x < b.x1 && x < g.w; x += 2) { hist[g.data[y * g.w + x]]++; n++; }
  const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s >= q * n) return v; } return 255; };
  const low = at(0.05), mid = at(0.5), high = at(0.95);
  return mid < 200 && high - mid > 1.4 * (mid - low) && high - mid > 30 ? [mid, high] : undefined;
}

/** Read a batch of boxes. `charset[i]` is the character of class i, or undefined when not allowed. */
export async function recognise(s: ort.InferenceSession, g: Gray, boxes: Box[], charset: (string | undefined)[]): Promise<RecLine[]> {
  const widths = boxes.map(recWidth), W = Math.ceil((Math.max(...widths) + 8) / 8) * 8, n = REC_H * W;
  const input = new Float32Array(boxes.length * 3 * n);
  boxes.forEach((b, k) => {
    const base = k * 3 * n;
    // White text on a dark band (coloured table headers) is read better once inverted.
    const band = lightOnDark(g, b);
    resizeRegion(g, b, widths[k], REC_H, (i, v) => {
      const u = band ? Math.max(-1, Math.min(1, 1 - (2 * (v - band[0])) / (band[1] - band[0]))) : v / 127.5 - 1;
      input[base + i] = u; input[base + n + i] = u; input[base + 2 * n + i] = u;
    }, W);
  });
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [boxes.length, 3, REC_H, W]) });
  const t = out[s.outputNames[0]], [, T, C] = t.dims, p = t.data as Float32Array;
  if (C !== charset.length) throw new Error(`Dictionnaire incompatible : ${C} classes, ${charset.length} caractères`);
  const allowed: number[] = [];
  charset.forEach((c, i) => { if (c !== undefined) allowed.push(i); });
  return boxes.map((b, k) => {
    const line: RecLine = { chars: [], xs: [], confs: [], step: 0 };
    const scale = (b.x1 - b.x0) / widths[k];
    let prev = 0;
    for (let i = 0; i < T; i++) {
      const row = (k * T + i) * C;
      let best = 0, top = -Infinity;
      for (const c of allowed) if (p[row + c] > top) { top = p[row + c]; best = c; }
      if (best && best !== prev) {
        line.chars.push(charset[best]!); line.confs.push(top); line.xs.push(b.x0 + ((i + 0.5) * W * scale) / T);
      } else if (best && top > line.confs[line.confs.length - 1]) line.confs[line.confs.length - 1] = top;
      prev = best;
    }
    line.step = (W * scale) / T;
    return line;
  });
}
