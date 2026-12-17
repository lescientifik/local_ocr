import type { Box, Gray } from './types.ts';

export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const data = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { data, w, h };
}

/** Stretch levels so that paper becomes white and ink becomes black. */
export function normaliseLevels(g: Gray): void {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i += 3) hist[g.data[i]]++;
  const total = g.data.length / 3;
  const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s >= q * total) return v; } return 255; };
  const lo = at(0.004), hi = at(0.5);
  if (hi - lo < 25 || (lo < 12 && hi > 243)) return;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round(((v - lo) / (hi - lo)) * 255)));
  for (let i = 0; i < g.data.length; i++) g.data[i] = lut[g.data[i]];
}

/** Skew angle in degrees, found by sharpening the horizontal projection profile. */
export function estimateSkew(g: Gray, max = 8): number {
  const f = Math.max(1, Math.round(g.w / 800));
  const w = Math.floor(g.w / f), h = Math.floor(g.h / f);
  const small = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) s += g.data[(y * f + b) * g.w + x * f + a];
    small[y * w + x] = s / (f * f);
  }
  const xs: number[] = [], ys: number[] = [];
  for (let y = 2; y < h - 2; y++) for (let x = 8; x < w - 8; x++) {
    const i = y * w + x;
    // Ink whose surroundings are paper: ignores solid bands and shadows.
    if (small[i] < 150 && small[i - 8] + small[i + 8] + small[Math.max(0, i - 2 * w)] > 420) { xs.push(x - w / 2); ys.push(y); }
  }
  const step = Math.max(1, Math.floor(xs.length / 40000));
  const score = (deg: number) => {
    const t = Math.tan((deg * Math.PI) / 180), bins = new Float32Array(h * 2);
    for (let i = 0; i < xs.length; i += step) bins[Math.round(ys[i] - xs[i] * t + h / 2)]++;
    let s = 0;
    for (let i = 1; i < bins.length; i++) s += (bins[i] - bins[i - 1]) ** 2;
    return s;
  };
  const search = (from: number, to: number, by: number) => {
    let best = 0, top = -1;
    for (let a = from; a <= to + 1e-9; a += by) { const s = score(a); if (s > top) { top = s; best = a; } }
    return best;
  };
  if (xs.length < 200) return 0;
  const c = search(-max, max, 0.25);
  return search(c - 0.25, c + 0.25, 0.05);
}

/** Rotate around the centre with bilinear sampling; outside is white. */
export function rotate(g: Gray, deg: number): Gray {
  const { w, h, data } = g, out = new Uint8Array(w * h).fill(255);
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180), cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    let sx = -cx * c - (y - cy) * s + cx, sy = -cx * s + (y - cy) * c + cy;
    for (let x = 0; x < w; x++, sx += c, sy += s) {
      const ix = Math.floor(sx), iy = Math.floor(sy);
      if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= h - 1) continue;
      const fx = sx - ix, fy = sy - iy, i = iy * w + ix;
      out[y * w + x] = (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy;
    }
  }
  return { data: out, w, h };
}

/** Rotate by a multiple of 90 degrees clockwise. */
export function quarterTurn(g: Gray, turns: number): Gray {
  let cur = g;
  for (let t = 0; t < ((turns % 4) + 4) % 4; t++) {
    const { w, h, data } = cur, out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = data[y * w + x];
    cur = { data: out, w: h, h: w };
  }
  return cur;
}

/** Resize a region to dw x dh: area average when shrinking, bilinear otherwise. */
export function resizeRegion(g: Gray, b: Box, dw: number, dh: number, put: (i: number, v: number) => void, stride = dw): void {
  const kx = (b.x1 - b.x0) / dw, ky = (b.y1 - b.y0) / dh;
  const nx = Math.max(1, Math.round(kx)), ny = Math.max(1, Math.round(ky));
  const W = g.w - 1, H = g.h - 1, d = g.data;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let sum = 0;
    for (let j = 0; j < ny; j++) {
      const sy = Math.min(H - 0.001, Math.max(0, b.y0 + (y + (j + 0.5) / ny) * ky - 0.5)), iy = sy | 0, fy = sy - iy;
      for (let i = 0; i < nx; i++) {
        const sx = Math.min(W - 0.001, Math.max(0, b.x0 + (x + (i + 0.5) / nx) * kx - 0.5)), ix = sx | 0, fx = sx - ix, p = iy * g.w + ix;
        sum += (d[p] * (1 - fx) + d[p + 1] * fx) * (1 - fy) + (d[p + g.w] * (1 - fx) + d[p + g.w + 1] * fx) * fy;
      }
    }
    put(y * stride + x, sum / (nx * ny));
  }
}
