//! Matrix product applied to a few pixels at a time: the heart of the engine.
//!
//! Weights are int8 with one scale per output. Inputs are float; each pixel is quantised to 7 bits with its own range just
//! before the product, so no calibration is needed. Seven bits keep the product exact on processors without VNNI.
use crate::maths::{Act, fma, rough_gelu, splat};
use core::arch::wasm32::*;
use core::ops::Range as Span;

/// Pixels quantised together.
pub const TILE: usize = 8;

/// Bytes between the codes of two pixels: a constant, so that the kernel needs a single pointer. No layer has more inputs.
pub const STRIDE: usize = 896;
/// Output blocks computed at once by `run_wide`.
pub const WIDE: usize = 32;

enum Weights {
    /// `[block of 8 outputs][group of 4 inputs][8 outputs][4 inputs]`
    Int8 { w: Vec<v128>, scale: Vec<f32>, sum: Vec<f32> },
    /// `[block of 8 outputs][input][8 outputs]`
    Float(Vec<v128>),
}

pub struct Dense {
    pub inputs: usize,
    /// Rounded up to a multiple of 8.
    pub outputs: usize,
    weights: Weights,
    bias: Vec<f32>,
    q: Vec<u8>,
}

/// Affine map from 7-bit codes back to floats: `x = low + step * code`.
#[derive(Clone, Copy, Default)]
pub struct Range {
    pub low: f32,
    pub step: f32,
}

/// Round up to a multiple of `m`.
pub const fn up(n: usize, m: usize) -> usize {
    n.div_ceil(m) * m
}

/// Smallest and largest value; `n` is rounded up to a multiple of 4 and the buffer must allow it.
unsafe fn extent(x: *const f32, n: usize) -> (f32, f32) {
    let at = |i: usize| unsafe { v128_load(x.add(i).cast()) };
    let whole = n / 16 * 16;
    let first = at(0);
    let (mut lo, mut hi) = ([first; 4], [first; 4]);
    // Four independent chains: one alone would wait for its previous result.
    for i in (0..whole).step_by(16) {
        let v = [at(i), at(i + 4), at(i + 8), at(i + 12)];
        lo = [f32x4_pmin(lo[0], v[0]), f32x4_pmin(lo[1], v[1]), f32x4_pmin(lo[2], v[2]), f32x4_pmin(lo[3], v[3])];
        hi = [f32x4_pmax(hi[0], v[0]), f32x4_pmax(hi[1], v[1]), f32x4_pmax(hi[2], v[2]), f32x4_pmax(hi[3], v[3])];
    }
    for i in (whole..n).step_by(4) {
        lo[0] = f32x4_pmin(lo[0], at(i));
        hi[0] = f32x4_pmax(hi[0], at(i));
    }
    let lo = f32x4_pmin(f32x4_pmin(lo[0], lo[1]), f32x4_pmin(lo[2], lo[3]));
    let hi = f32x4_pmax(f32x4_pmax(hi[0], hi[1]), f32x4_pmax(hi[2], hi[3]));
    let lo = f32x4_pmin(lo, i32x4_shuffle::<2, 3, 0, 1>(lo, lo));
    let hi = f32x4_pmax(hi, i32x4_shuffle::<2, 3, 0, 1>(hi, hi));
    (f32x4_extract_lane::<0>(lo).min(f32x4_extract_lane::<1>(lo)), f32x4_extract_lane::<0>(hi).max(f32x4_extract_lane::<1>(hi)))
}

/// Codes of `f(x)` for a range known beforehand; `n` is rounded up to a multiple of 4.
#[inline(always)]
unsafe fn encode(x: *const f32, n: usize, q: *mut u8, low: f32, high: f32, f: impl Fn(v128) -> v128) -> Range {
    let step = (high - low) / 127.0;
    let (inv, shift) = if step > 0.0 { (splat(1.0 / step), splat(0.5 - low / step)) } else { (splat(0.0), splat(0.5)) };
    let code = |i: usize| i32x4_relaxed_trunc_f32x4(fma(f(unsafe { v128_load(x.add(i).cast()) }), inv, shift));
    let whole = n / 16 * 16;
    for i in (0..whole).step_by(16) {
        let a = i16x8_narrow_i32x4(code(i), code(i + 4));
        let b = i16x8_narrow_i32x4(code(i + 8), code(i + 12));
        unsafe { v128_store(q.add(i).cast(), u8x16_narrow_i16x8(a, b)) };
    }
    for i in (whole..n).step_by(4) {
        let a = i16x8_narrow_i32x4(code(i), code(i));
        unsafe { v128_store32_lane::<0>(u8x16_narrow_i16x8(a, a), q.add(i).cast()) };
    }
    Range { low, step }
}

/// Quantise `n` values (rounded up to a multiple of 4) into `q`.
pub unsafe fn quantise(x: *const f32, n: usize, q: *mut u8, with_zero: bool) -> Range {
    unsafe {
        let (lo, hi) = extent(x, n);
        let (lo, hi) = if with_zero { (lo.min(0.0), hi.max(0.0)) } else { (lo, hi) };
        encode(x, n, q, lo, hi, |v| v)
    }
}

/// Quantise the GELU of `n` values. GELU never goes below -0.17 and never above its positive input, which gives the range for free.
unsafe fn quantise_gelu(x: *const f32, n: usize, q: *mut u8) -> Range {
    let at = |i: usize| unsafe { v128_load(x.add(i).cast()) };
    let mut hi = [splat(0.0); 2];
    for i in (0..n).step_by(8) {
        hi = [f32x4_pmax(hi[0], at(i)), f32x4_pmax(hi[1], at(i + 4))];
    }
    let hi = f32x4_pmax(hi[0], hi[1]);
    let hi = f32x4_pmax(hi, i32x4_shuffle::<2, 3, 0, 1>(hi, hi));
    let hi = f32x4_extract_lane::<0>(hi).max(f32x4_extract_lane::<1>(hi));
    unsafe { encode(x, n, q, -0.17, hi, rough_gelu) }
}

impl Dense {
    /// Read a matrix stored by tools/convert.py: rows of outputs, then scales (int8 only), then bias.
    pub fn read(blob: &[u8], mut at: usize, inputs: usize, outputs: usize, float: bool) -> Self {
        assert!(float || inputs <= STRIDE);
        let n8 = up(outputs, 8);
        let mut take = |bytes: usize| {
            let part = &blob[at..at + bytes];
            at += up(bytes, 16);
            part
        };
        let raw = take(inputs * outputs * if float { 4 } else { 1 });
        let weights = if float {
            let m = floats(raw);
            let mut w = vec![0f32; inputs * n8];
            for o in 0..outputs {
                for i in 0..inputs {
                    w[(o / 8 * inputs + i) * 8 + o % 8] = m[o * inputs + i];
                }
            }
            let bytes: Vec<u8> = w.iter().flat_map(|v| v.to_le_bytes()).collect();
            Weights::Float(vectors(&bytes))
        } else {
            let groups = inputs.div_ceil(4);
            let mut w = vec![0u8; groups * 4 * n8];
            let mut sum = vec![0f32; n8];
            for o in 0..outputs {
                let row = &raw[o * inputs..(o + 1) * inputs];
                for (i, &v) in row.iter().enumerate() {
                    w[((o / 8 * groups + i / 4) * 8 + o % 8) * 4 + i % 4] = v;
                }
                sum[o] = row.iter().map(|&v| i32::from(v.cast_signed())).sum::<i32>() as f32;
            }
            let mut scale = floats(take(outputs * 4));
            scale.resize(n8, 0.0);
            for (s, k) in sum.iter_mut().zip(&scale) {
                *s *= k;
            }
            Weights::Int8 { w: vectors(&w), scale, sum }
        };
        let mut bias = floats(take(outputs * 4));
        bias.resize(n8, 0.0);
        Self { inputs, outputs: n8, weights, bias, q: vec![0; TILE * STRIDE] }
    }

    pub const fn is_float(&self) -> bool {
        matches!(self.weights, Weights::Float(_))
    }

    /// Multiply `n <= TILE` pixels, `stride_x` and `stride_y` floats apart. Only the output blocks in `blocks` are computed.
    pub unsafe fn run(&mut self, x: *const f32, stride_x: usize, n: usize, y: *mut f32, stride_y: usize, blocks: Span<usize>) {
        unsafe {
            if let Weights::Float(w) = &self.weights {
                for b in blocks {
                    let wb = w.as_ptr().add(b * self.inputs * 2);
                    let bias = self.bias.as_ptr().add(b * 8).cast::<v128>();
                    let mut p = 0;
                    while p < n {
                        let (xp, yp) = (x.add(p * stride_x), y.add(p * stride_y + b * 8));
                        if n - p >= 4 {
                            float_kernel::<4>(xp, stride_x, self.inputs, wb, bias, yp, stride_y);
                            p += 4;
                        } else {
                            float_kernel::<1>(xp, stride_x, self.inputs, wb, bias, yp, stride_y);
                            p += 1;
                        }
                    }
                }
                return;
            }
            let ranges = self.quantise_pixels(x, stride_x, n);
            self.run_codes(self.q.as_ptr(), &ranges, n, y, stride_y, blocks);
        }
    }

    /// Multiply the GELU of `n <= TILE` pixels, stored one after the other; `x` is scratch.
    pub unsafe fn run_gelu(&mut self, x: *mut f32, n: usize, y: *mut f32) {
        let (c, m) = (self.inputs, self.outputs);
        unsafe {
            if self.is_float() {
                Act::Gelu.apply(x, n * c);
                return self.run(x, c, n, y, m, 0..m / 8);
            }
            let mut ranges = [Range::default(); TILE];
            for (p, r) in ranges.iter_mut().enumerate().take(n) {
                *r = quantise_gelu(x.add(p * c), c, self.q.as_mut_ptr().add(p * STRIDE));
            }
            self.run_codes(self.q.as_ptr(), &ranges, n, y, m, 0..m / 8);
        }
    }

    /// Codes of `n <= TILE` pixels, kept in `self.q`.
    unsafe fn quantise_pixels(&mut self, x: *const f32, stride_x: usize, n: usize) -> [Range; TILE] {
        let mut ranges = [Range::default(); TILE];
        for (p, r) in ranges.iter_mut().enumerate().take(n) {
            // Codes read past the end of a pixel meet zero weights.
            *r = unsafe { quantise(x.add(p * stride_x), self.inputs, self.q.as_mut_ptr().add(p * STRIDE), false) };
        }
        ranges
    }

    /// Call `f(first block, results)` for a few output blocks at a time, so that very wide results stay in cache.
    pub unsafe fn run_wide(&mut self, x: *const f32, n: usize, blocks: Span<usize>, y: *mut f32, mut f: impl FnMut(*const f32)) {
        let c = self.inputs;
        let ranges = if self.is_float() { [Range::default(); TILE] } else { unsafe { self.quantise_pixels(x, c, n) } };
        for b in blocks.clone().step_by(WIDE) {
            let part = b..(b + WIDE).min(blocks.end);
            // Results of block `b` start at `y`; missing blocks of the last part read as "impossible".
            let base = y.wrapping_sub(b * 8);
            if part.len() < WIDE {
                unsafe { core::slice::from_raw_parts_mut(y, n * WIDE * 8) }.fill(-1e9);
            }
            unsafe {
                if self.is_float() { self.run(x, c, n, base, WIDE * 8, part) } else { self.run_codes(self.q.as_ptr(), &ranges, n, base, WIDE * 8, part) }
            }
            f(y);
        }
    }

    /// Same product from already quantised pixels, `STRIDE` bytes apart.
    #[allow(clippy::too_many_arguments)]
    pub unsafe fn run_codes(&self, q: *const u8, ranges: &[Range; TILE], n: usize, y: *mut f32, stride_y: usize, blocks: Span<usize>) {
        let Weights::Int8 { w, scale, sum } = &self.weights else { return };
        let groups = self.inputs.div_ceil(4);
        unsafe {
            for b in blocks {
                let wb = w.as_ptr().add(b * groups * 2);
                let at = |v: &Vec<f32>| v.as_ptr().add(b * 8).cast::<v128>();
                let (scale, sum, bias) = (at(scale), at(sum), at(&self.bias));
                let mut tail = [splat(0.0); 6];
                for h in 0..2 {
                    tail[3 * h] = v128_load(scale.add(h));
                    tail[3 * h + 1] = v128_load(sum.add(h));
                    tail[3 * h + 2] = v128_load(bias.add(h));
                }
                let mut p = 0;
                while p + 4 <= n {
                    let a = kernel4(q.add(p * STRIDE), groups, wb);
                    for (k, a) in a.iter().enumerate() {
                        finish(a, ranges[p + k], &tail, y.add((p + k) * stride_y + b * 8));
                    }
                    p += 4;
                }
                while p < n {
                    finish(&kernel1(q.add(p * STRIDE), groups, wb), ranges[p], &tail, y.add(p * stride_y + b * 8));
                    p += 1;
                }
            }
        }
    }
}

/// Back to floats: `step * scale * sum(codes * weights) + low * sum(weights) + bias`.
#[inline(always)]
unsafe fn finish(a: &[v128; 2], r: Range, t: &[v128; 6], y: *mut f32) {
    let (low, step) = (splat(r.low), splat(r.step));
    let half = |a: v128, scale: v128, sum: v128, bias: v128| fma(f32x4_mul(f32x4_convert_i32x4(a), step), scale, fma(low, sum, bias));
    unsafe {
        v128_store(y.cast(), half(a[0], t[0], t[1], t[2]));
        v128_store(y.add(4).cast(), half(a[1], t[3], t[4], t[5]));
    }
}

/// Four pixels, eight outputs. Written out so that the eight sums stay in registers.
#[inline(always)]
unsafe fn kernel4(q: *const u8, groups: usize, w: *const v128) -> [[v128; 2]; 4] {
    let zero = i32x4_splat(0);
    let (mut a0, mut a1, mut b0, mut b1, mut c0, mut c1, mut d0, mut d1) = (zero, zero, zero, zero, zero, zero, zero, zero);
    let (mut q, mut w) = (q, w);
    for _ in 0..groups {
        unsafe {
            let (w0, w1) = (v128_load(w), v128_load(w.add(1)));
            let x = v128_load32_splat(q.cast());
            a0 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x, a0);
            a1 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x, a1);
            let x = v128_load32_splat(q.add(STRIDE).cast());
            b0 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x, b0);
            b1 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x, b1);
            let x = v128_load32_splat(q.add(2 * STRIDE).cast());
            c0 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x, c0);
            c1 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x, c1);
            let x = v128_load32_splat(q.add(3 * STRIDE).cast());
            d0 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x, d0);
            d1 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x, d1);
            q = q.add(4);
            w = w.add(2);
        }
    }
    [[a0, a1], [b0, b1], [c0, c1], [d0, d1]]
}

/// One pixel, eight outputs.
#[inline(always)]
unsafe fn kernel1(q: *const u8, groups: usize, w: *const v128) -> [v128; 2] {
    let mut a = [i32x4_splat(0); 2];
    for g in 0..groups {
        unsafe {
            let x = v128_load32_splat(q.add(4 * g).cast());
            a = [i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w.add(2 * g)), x, a[0]), i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w.add(2 * g + 1)), x, a[1])];
        }
    }
    a
}

#[inline(always)]
unsafe fn float_kernel<const P: usize>(x: *const f32, stride_x: usize, inputs: usize, w: *const v128, bias: *const v128, y: *mut f32, stride_y: usize) {
    unsafe {
        let mut a = [[v128_load(bias), v128_load(bias.add(1))]; P];
        for i in 0..inputs {
            let (w0, w1) = (v128_load(w.add(2 * i)), v128_load(w.add(2 * i + 1)));
            for (p, a) in a.iter_mut().enumerate() {
                let x = v128_load32_splat(x.add(p * stride_x + i).cast());
                a[0] = fma(x, w0, a[0]);
                a[1] = fma(x, w1, a[1]);
            }
        }
        for (p, a) in a.iter().enumerate() {
            v128_store(y.add(p * stride_y).cast(), a[0]);
            v128_store(y.add(p * stride_y + 4).cast(), a[1]);
        }
    }
}

/// Little-endian floats of a byte slice.
pub fn floats(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect()
}

fn vectors(b: &[u8]) -> Vec<v128> {
    // SAFETY: each chunk is sixteen readable bytes.
    b.as_chunks::<16>().0.iter().map(|c| unsafe { v128_load(c.as_ptr().cast()) }).collect()
}
