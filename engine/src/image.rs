//! Grey pages: levels, skew, rotation and resampling. Same arithmetic as the original TypeScript.
use crate::maths::fma;
use core::arch::wasm32::*;

#[derive(Clone, Default)]
pub struct Gray {
    pub data: Vec<u8>,
    pub w: usize,
    pub h: usize,
}

/// Axis-aligned box in page pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(C)]
pub struct Region {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Region {
    pub const fn height(&self) -> f64 {
        self.y1 - self.y0
    }
}

/// Smallest level below which lies the fraction `q` of the pixels.
fn quantile(hist: &[u32; 256], target: f64) -> usize {
    let mut s = 0u32;
    hist.iter()
        .position(|&n| {
            s += n;
            f64::from(s) >= target
        })
        .unwrap_or(255)
}

impl Gray {
    pub fn from_rgba(rgba: &[u8], w: usize, h: usize) -> Self {
        let data = rgba.as_chunks::<4>().0.iter().map(|p| ((u32::from(p[0]) * 77 + u32::from(p[1]) * 150 + u32::from(p[2]) * 29) >> 8) as u8).collect();
        Self { data, w, h }
    }

    /// Stretch levels so that paper becomes white and ink becomes black.
    pub fn normalise_levels(&mut self) {
        let mut hist = [0u32; 256];
        self.data.iter().step_by(3).for_each(|&v| hist[v as usize] += 1);
        let total = self.data.len() as f64 / 3.0;
        let (lo, hi) = (quantile(&hist, 0.004 * total), quantile(&hist, 0.5 * total));
        if hi < lo + 25 || (lo < 12 && hi > 243) {
            return;
        }
        let lut: [u8; 256] = core::array::from_fn(|v| (((v as f64 - lo as f64) / (hi - lo) as f64) * 255.0 + 0.5).floor().clamp(0.0, 255.0) as u8);
        self.data.iter_mut().for_each(|v| *v = lut[*v as usize]);
    }

    /// Skew angle in degrees, found by sharpening the horizontal projection profile.
    pub fn skew(&self) -> f64 {
        const MAX: f64 = 8.0;
        let f = ((self.w as f64 / 800.0 + 0.5).floor() as usize).max(1);
        let (w, h) = (self.w / f, self.h / f);
        let area = (f * f) as f32;
        let mut small = vec![0f32; w * h];
        let mut sums = vec![0u32; w];
        for (y, out) in small.chunks_exact_mut(w).enumerate() {
            sums.fill(0);
            for row in self.data[y * f * self.w..].chunks(self.w).take(f) {
                for (s, part) in sums.iter_mut().zip(row.chunks_exact(f)) {
                    *s += part.iter().map(|&v| u32::from(v)).sum::<u32>();
                }
            }
            out.iter_mut().zip(&sums).for_each(|(o, &s)| *o = s as f32 / area);
        }
        let mut points: Vec<(f32, f32)> = Vec::new();
        for y in 2..h.saturating_sub(2) {
            for x in 8..w.saturating_sub(8) {
                let i = y * w + x;
                // Ink whose surroundings are paper: ignores solid bands and shadows.
                if small[i] < 150.0 && small[i - 8] + small[i + 8] + small[i - 2 * w] > 420.0 {
                    points.push((x as f32 - w as f32 / 2.0, y as f32 + h as f32 / 2.0 + 0.5));
                }
            }
        }
        if points.len() < 200 {
            return 0.0;
        }
        let step = (points.len() / 40000).max(1);
        let mut bins = vec![0u32; h * 2];
        let mut search = |from: f64, to: f64, by: f64, step: usize| {
            let (mut best, mut top) = (0.0, -1.0);
            for i in 0..=((to - from) / by).round() as u32 {
                let deg = from + f64::from(i) * by;
                let t = deg.to_radians().tan() as f32;
                bins.fill(0);
                for &(x, y) in points.iter().step_by(step) {
                    if let Some(b) = bins.get_mut((y - x * t) as usize) {
                        *b += 1;
                    }
                }
                let sharpness = bins.windows(2).map(|p| (f64::from(p[1]) - f64::from(p[0])).powi(2)).sum::<f64>();
                if sharpness > top {
                    (top, best) = (sharpness, deg);
                }
            }
            best
        };
        // A part of the points is enough to find the neighbourhood.
        let c = search(-MAX, MAX, 0.25, step * (points.len() / step / 10000).max(1));
        search(c - 0.25, c + 0.25, 0.05, step)
    }

    /// Rotate around the centre with bilinear sampling; outside is white. Positions and weights are integers (1/65536 and 1/256 pixel).
    pub fn rotate(&self, deg: f64) -> Self {
        let (w, h) = (self.w, self.h);
        let mut out = vec![255u8; w * h];
        let (s, c) = deg.to_radians().sin_cos();
        let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
        let fixed = |v: f64| (v * 65536.0).round() as i64;
        let (dx, dy) = (fixed(c), fixed(s));
        let (right, bottom) = (((w - 1) as i64) << 16, ((h - 1) as i64) << 16);
        for (y, row) in out.chunks_exact_mut(w).enumerate() {
            let v = y as f64 - cy;
            let (sx, sy) = (fixed(-cx * c - v * s + cx), fixed(-cx * s + v * c + cy));
            // Columns whose source lies inside the page: no test is needed in the loop.
            let inside = |x: i64| (0..right).contains(&(sx + x * dx)) && (0..bottom).contains(&(sy + x * dy));
            let first = (0..w as i64).find(|&x| inside(x));
            let last = (0..w as i64).rev().find(|&x| inside(x));
            let (Some(first), Some(last)) = (first, last) else { continue };
            let (mut sx, mut sy) = ((sx + first * dx) as u32, (sy + first * dy) as u32);
            for o in &mut row[first as usize..=last as usize] {
                let (i, fx, fy) = ((sy >> 16) as usize * w + (sx >> 16) as usize, (sx >> 8) & 255, (sy >> 8) & 255);
                let mix = |a: u8, b: u8| u32::from(a) * (256 - fx) + u32::from(b) * fx;
                let (above, below) = (&self.data[i..i + 2], &self.data[i + w..i + w + 2]);
                *o = ((mix(above[0], above[1]) * (256 - fy) + mix(below[0], below[1]) * fy) >> 16) as u8;
                sx = sx.wrapping_add(dx as u32);
                sy = sy.wrapping_add(dy as u32);
            }
        }
        Self { data: out, w, h }
    }

    /// Columns and rows that hold print, with a margin; the whole page when `crop` is false.
    pub fn printed(&self, crop: bool) -> ((usize, usize), (usize, usize)) {
        // Dark pixels that a speck of dust does not reach, and blank border kept around the print.
        const DARK: u8 = 140;
        const ENOUGH: u32 = 6;
        const MARGIN: usize = 48;
        let (mut columns, mut rows) = (vec![0u32; self.w], vec![0u32; self.h]);
        if !crop {
            return ((0, self.w), (0, self.h));
        }
        for (row, n) in self.data.chunks_exact(self.w).zip(&mut rows) {
            for (v, c) in row.iter().zip(&mut columns) {
                let dark = u32::from(*v < DARK);
                *c += dark;
                *n += dark;
            }
        }
        let span = |n: &[u32]| {
            let first = n.iter().position(|&v| v >= ENOUGH).unwrap_or(0);
            let last = n.iter().rposition(|&v| v >= ENOUGH).unwrap_or(n.len() - 1);
            (first.saturating_sub(MARGIN), (last + 1 + MARGIN).min(n.len()))
        };
        (span(&columns), span(&rows))
    }

    pub fn straighten(self) -> Self {
        let angle = self.skew();
        if angle.abs() >= 0.08 { self.rotate(angle) } else { self }
    }

    /// Rotate by a multiple of 90 degrees clockwise.
    pub fn quarter_turns(&self, turns: usize) -> Self {
        let mut cur = self.clone();
        for _ in 0..turns % 4 {
            let (w, h) = (cur.w, cur.h);
            let mut out = vec![0u8; w * h];
            for y in 0..h {
                for x in 0..w {
                    out[x * h + (h - 1 - y)] = cur.data[y * w + x];
                }
            }
            cur = Self { data: out, w: h, h: w };
        }
        cur
    }

    /// Resample a region to `dw` x `dh`: area average when shrinking, bilinear otherwise. `put` receives each output row.
    pub fn resize(&self, b: &Region, dw: usize, dh: usize, mut put: impl FnMut(usize, &[f32])) {
        let (kx, ky) = ((b.x1 - b.x0) / dw as f64, (b.y1 - b.y0) / dh as f64);
        let (nx, ny) = (((kx + 0.5).floor() as usize).max(1), ((ky + 0.5).floor() as usize).max(1));
        let spot = |from: f64, k: f64, n: usize, i: usize, limit: usize| {
            let s = (from + ((i / n) as f64 + ((i % n) as f64 + 0.5) / n as f64) * k - 0.5).max(0.0).min(limit as f64 - 1.001);
            (s as usize, (s - s.floor()) as f32)
        };
        let columns: Vec<(usize, f32)> = (0..dw * nx).map(|i| spot(b.x0, kx, nx, i, self.w)).collect();
        // Source columns actually read, blended vertically before the horizontal pass.
        let (first, last) = (columns[0].0, columns[columns.len() - 1].0 + 1);
        let mut line = vec![0f32; last - first + 1 + 8];
        let mut out = vec![0f32; dw];
        let scale = 1.0 / (nx * ny) as f32;
        for y in 0..dh {
            out.fill(0.0);
            for j in 0..ny {
                let (iy, fy) = spot(b.y0, ky, ny, y * ny + j, self.h);
                blend(&self.data[iy * self.w + first..=iy * self.w + last], &self.data[(iy + 1) * self.w + first..=(iy + 1) * self.w + last], fy, &mut line);
                for (o, spots) in out.iter_mut().zip(columns.chunks_exact(nx)) {
                    for &(ix, fx) in spots {
                        let (a, b) = (line[ix - first], line[ix - first + 1]);
                        *o += (a + (b - a) * fx) * scale;
                    }
                }
            }
            put(y, &out);
        }
    }
}

/// `a + (b - a) * t` for two rows of bytes; `out` has room for whole vectors.
fn blend(a: &[u8], b: &[u8], t: f32, out: &mut [f32]) {
    let k = f32x4_splat(t);
    let whole = a.len() / 8 * 8;
    for ((a, b), o) in a.as_chunks::<8>().0.iter().zip(b.as_chunks::<8>().0).zip(out.as_chunks_mut::<8>().0) {
        // SAFETY: the arrays are exactly the bytes read and the floats written.
        unsafe {
            let (a, b) = (u16x8_load_extend_u8x8(a.as_ptr()), u16x8_load_extend_u8x8(b.as_ptr()));
            let d = i16x8_sub(b, a);
            v128_store(o.as_mut_ptr().cast(), fma(f32x4_convert_i32x4(i32x4_extend_low_i16x8(d)), k, f32x4_convert_i32x4(i32x4_extend_low_i16x8(a))));
            v128_store(o.as_mut_ptr().add(4).cast(), fma(f32x4_convert_i32x4(i32x4_extend_high_i16x8(d)), k, f32x4_convert_i32x4(i32x4_extend_high_i16x8(a))));
        }
    }
    for i in whole..a.len() {
        out[i] = f32::from(a[i]) + (f32::from(b[i]) - f32::from(a[i])) * t;
    }
}

/// Grey levels (background, ink) when a box holds light text on a darker band, such as a coloured table header.
pub fn light_on_dark(g: &Gray, b: &Region) -> Option<(f32, f32)> {
    let mut hist = [0u32; 256];
    let mut n = 0u32;
    let (top, left) = (b.y0.ceil() as usize, b.x0.ceil() as usize);
    for y in (top..g.h).step_by(2).take_while(|&y| (y as f64) < b.y1) {
        let row = &g.data[y * g.w..(y + 1) * g.w];
        for &v in row.iter().take((b.x1.ceil() as usize).min(g.w)).skip(left).step_by(2) {
            hist[v as usize] += 1;
            n += 1;
        }
    }
    let at = |q: f64| quantile(&hist, q * f64::from(n)) as i32;
    let (low, mid, high) = (at(0.05), at(0.5), at(0.95));
    (mid < 200 && f64::from(high - mid) > 1.4 * f64::from(mid - low) && high - mid > 30).then_some((mid as f32, high as f32))
}
