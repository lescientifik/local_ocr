//! Runs the fused program written by tools/convert.py on channel-last float tensors, one image at a time.
use crate::dense::{Dense, STRIDE, TILE, WIDE, floats, quantise, up};
use crate::encoder::Encoder;
use crate::maths::{Act, exp, fma, hsum, splat};
use core::arch::wasm32::*;

/// Floats kept readable after the end of every tensor, for whole-vector loops.
const SLACK: usize = 8;

#[derive(Default)]
pub struct Tensor {
    pub h: usize,
    pub w: usize,
    pub c: usize,
    pub data: Vec<f32>,
}

impl Tensor {
    const unsafe fn at(&self, r: usize, q: usize) -> *const f32 {
        unsafe { self.data.as_ptr().add((r * self.w + q) * self.c) }
    }
    const unsafe fn to(&mut self, r: usize, q: usize) -> *mut f32 {
        unsafe { self.data.as_mut_ptr().add((r * self.w + q) * self.c) }
    }
}

/// Kernel, stride and padding of a spatial operation.
struct Window {
    kh: usize,
    kw: usize,
    sh: usize,
    sw: usize,
    top: usize,
    left: usize,
    bottom: usize,
    right: usize,
}

impl Window {
    fn read(o: &[u32]) -> Self {
        let g = |i: usize| o[i] as usize;
        Self { kh: g(0), kw: g(1), sh: g(2), sw: g(3), top: g(4), left: g(5), bottom: g(6), right: g(7) }
    }
    const fn size(&self, h: usize, w: usize) -> (usize, usize) {
        ((h + self.top + self.bottom - self.kh) / self.sh + 1, (w + self.left + self.right - self.kw) / self.sw + 1)
    }
    /// First input row and column of an output pixel; "negative" values wrap and fail every bound check.
    const fn corner(&self, r: usize, q: usize) -> (usize, usize) {
        ((r * self.sh).wrapping_sub(self.top), (q * self.sw).wrapping_sub(self.left))
    }
}

enum Kind {
    Conv { win: Window, w: Dense, act: Act },
    Depthwise { win: Window, w: Vec<f32>, b: Vec<f32>, act: Act },
    Squeeze { a: Dense, b: Dense, alpha: f32, plus: f32 },
    /// Expand, GELU, reduce, residual: evaluated tile by tile so that the wide tensor never reaches memory.
    Expand { wide: Dense, narrow: Dense, residual: bool },
    Add,
    UpAdd { factor: usize },
    Concat { factors: Vec<usize> },
    MaxPool,
    AvgPool,
    Deconv { w: Dense, c: usize, act: Act },
    Encoder(Encoder),
    Head { w: Dense, allowed: usize },
}

#[cfg(feature = "profile")]
impl Kind {
    const fn number(&self) -> usize {
        match self {
            Self::Conv { win, .. } => {
                if win.kh * win.kw == 1 {
                    0
                } else {
                    1
                }
            }
            Self::Depthwise { .. } => 2,
            Self::Squeeze { .. } => 3,
            Self::Expand { .. } => 4,
            Self::Encoder(_) => 5,
            Self::Head { .. } => 6,
            Self::Deconv { .. } => 7,
            _ => 8,
        }
    }
}

struct Op {
    kind: Kind,
    ins: Vec<usize>,
    out: usize,
}

impl Op {
    fn read(o: &[u32], blob: &[u8], float: bool) -> Self {
        let g = |i: usize| o[i] as usize;
        let dense = |at: usize, inputs: usize, outputs: usize| Dense::read(blob, at, inputs, outputs, float);
        let simple = |kind: Kind| Self { ins: vec![g(1)], out: g(2), kind };
        match o[0] {
            0 => {
                let win = Window::read(&o[3..11]);
                let w = dense(g(14), g(11) * win.kh * win.kw, g(12));
                simple(Kind::Conv { win, w, act: Act::from_code(o[13]) })
            }
            1 => {
                let (win, c, at) = (Window::read(&o[3..11]), g(11), g(13));
                let n = win.kh * win.kw * c * 4;
                // [group of 4 channels][tap][4 channels]: read in order by the inner loop.
                let (taps, flat) = (win.kh * win.kw, floats(&blob[at..at + n]));
                let w = (0..c / 4).flat_map(|g| (0..taps).flat_map(move |t| (0..4).map(move |k| t * c + g * 4 + k))).map(|i| flat[i]).collect();
                simple(Kind::Depthwise { win, w, b: floats(&blob[at + up(n, 16)..][..c * 4]), act: Act::from_code(o[12]) })
            }
            2 => {
                let (c, r, at) = (g(3), g(4), g(7));
                let second = at + up(c * r * 4, 16) + up(r * 4, 16);
                simple(Kind::Squeeze { a: Dense::read(blob, at, c, r, true), b: Dense::read(blob, second, r, c, true), alpha: f32::from_bits(o[5]), plus: o[6] as f32 })
            }
            3 => simple(Kind::Expand { wide: dense(g(7), g(3), g(4)), narrow: dense(g(8), g(4), g(5)), residual: o[6] != 0 }),
            4 => Self { ins: vec![g(1), g(2)], out: g(3), kind: Kind::Add },
            5 => Self { ins: vec![g(1), g(2)], out: g(3), kind: Kind::UpAdd { factor: g(4) } },
            6 => Self { ins: (0..g(2)).map(|k| g(3 + 2 * k)).collect(), out: g(1), kind: Kind::Concat { factors: (0..g(2)).map(|k| g(4 + 2 * k)).collect() } },
            7 => simple(Kind::MaxPool),
            8 => simple(Kind::AvgPool),
            9 => simple(Kind::Deconv { w: Dense::read(blob, g(6), g(3), g(4) * 4, true), c: g(4), act: Act::from_code(o[5]) }),
            10 => simple(Kind::Encoder(Encoder::read(blob, g(3), float))),
            11 => simple(Kind::Head { w: dense(g(6), g(3), g(4)), allowed: g(5) }),
            k => panic!("unknown operation {k}"),
        }
    }
}

/// Buffers that outlive one operation.
#[derive(Default)]
struct Scratch {
    pool: Vec<Vec<f32>>,
    mid: Vec<f32>,
    codes: Vec<u8>,
    patch: Vec<u8>,
    zeros: Vec<f32>,
}

impl Scratch {
    /// A tensor with unspecified contents, reusing the smallest free buffer that fits.
    fn tensor(&mut self, h: usize, w: usize, c: usize) -> Tensor {
        let n = h * w * c + SLACK;
        let best = (0..self.pool.len()).filter(|&i| self.pool[i].len() >= n).min_by_key(|&i| self.pool[i].len());
        let mut data = best.map(|i| self.pool.swap_remove(i)).or_else(|| self.pool.pop()).unwrap_or_default();
        if data.len() < n {
            data.clear();
            data.resize(n, 0.0);
        }
        Tensor { h, w, c, data }
    }
    fn recycle(&mut self, t: Tensor) {
        if !t.data.is_empty() {
            self.pool.push(t.data);
        }
    }
    fn mid(&mut self, n: usize) -> *mut f32 {
        if self.mid.len() < n {
            self.mid.resize(n, 0.0);
        }
        self.mid.as_mut_ptr()
    }
}

pub struct Model {
    ops: Vec<Op>,
    last_use: Vec<usize>,
    source: usize,
    result: usize,
    tensors: Vec<Tensor>,
    scratch: Scratch,
    /// Class and confidence of each time step, filled by a recogniser.
    pub classes: Vec<u32>,
    pub confidences: Vec<f32>,
}

/// Milliseconds and products per operation, for `cargo build --features profile` (see bench/profile.mjs).
#[cfg(feature = "profile")]
pub mod profile {
    #[link(wasm_import_module = "env")]
    unsafe extern "C" {
        pub safe fn now() -> f64;
        pub safe fn record(model: usize, op: usize, ms: f64, kind: usize, h: usize, w: usize, c_in: usize, c_out: usize);
    }
}

impl Model {
    pub fn read(file: &[u8]) -> Self {
        assert!(&file[..4] == b"LEN1", "not an engine model");
        let words: Vec<u32> = file.as_chunks::<4>().0.iter().map(|c| u32::from_le_bytes(*c)).collect();
        let (n_ops, n_tensors, float) = (words[1] as usize, words[2] as usize, words[5] != 0);
        let blob = &file[up(24 + n_ops * 80, 16)..];
        let ops: Vec<Op> = words[6..6 + n_ops * 20].chunks_exact(20).map(|o| Op::read(o, blob, float)).collect();
        let mut last_use = vec![0; n_tensors];
        for (i, op) in ops.iter().enumerate() {
            op.ins.iter().for_each(|&t| last_use[t] = i);
        }
        Self { ops, last_use, source: words[3] as usize, result: words[4] as usize, tensors: (0..n_tensors).map(|_| Tensor::default()).collect(), scratch: Scratch::default(), classes: Vec::new(), confidences: Vec::new() }
    }

    /// Input tensor, to be filled before `run`.
    pub fn input(&mut self, h: usize, w: usize, c: usize) -> &mut [f32] {
        self.scratch.recycle(core::mem::take(&mut self.tensors[self.source]));
        self.tensors[self.source] = self.scratch.tensor(h, w, c);
        &mut self.tensors[self.source].data[..h * w * c]
    }

    pub fn output(&self) -> &Tensor {
        &self.tensors[self.result]
    }

    pub fn run(&mut self) {
        for i in 0..self.ops.len() {
            #[cfg(feature = "profile")]
            let (start, n_ops) = (profile::now(), self.ops.len());
            let Op { kind, ins, out } = &mut self.ops[i];
            let old = core::mem::take(&mut self.tensors[*out]);
            self.scratch.recycle(old);
            let y = if let Kind::Head { w, allowed } = kind {
                // SAFETY: as below.
                unsafe { head(w, *allowed, &self.tensors[ins[0]], &mut self.scratch, &mut self.classes, &mut self.confidences) };
                Tensor::default()
            } else {
                // SAFETY: every pointer stays inside buffers sized from the same dimensions, plus SLACK.
                unsafe { step(kind, ins, &self.tensors, &mut self.scratch) }
            };
            #[cfg(feature = "profile")]
            {
                let (x, k) = (&self.tensors[ins[0]], kind.number());
                profile::record(n_ops, i, profile::now() - start, k, if y.h > 0 { y.h } else { x.h }, if y.w > 0 { y.w } else { x.w }, x.c, y.c);
            }
            self.tensors[*out] = y;
            for &t in &*ins {
                if self.last_use[t] == i {
                    self.scratch.recycle(core::mem::take(&mut self.tensors[t]));
                }
            }
        }
    }
}

unsafe fn step(kind: &mut Kind, ins: &[usize], tensors: &[Tensor], scratch: &mut Scratch) -> Tensor {
    let x = &tensors[ins[0]];
    let (h, w, c) = (x.h, x.w, x.c);
    unsafe {
        match kind {
            Kind::Conv { win, w: d, act } => {
                let (oh, ow) = win.size(h, w);
                let mut y = scratch.tensor(oh, ow, d.outputs);
                if win.kh * win.kw == 1 {
                    pointwise(d, *act, x, &mut y);
                } else {
                    spatial(win, d, *act, x, &mut y, scratch);
                }
                y
            }
            Kind::Depthwise { win, w: k, b, act } => {
                let (oh, ow) = win.size(h, w);
                let mut y = scratch.tensor(oh, ow, c);
                if scratch.zeros.len() < w * c {
                    scratch.zeros.resize(w * c, 0.0);
                }
                depthwise(win, k, b, x, &scratch.zeros, &mut y);
                act.apply(y.data.as_mut_ptr(), oh * ow * c);
                y
            }
            Kind::Squeeze { a, b, alpha, plus } => {
                let mut y = scratch.tensor(h, w, c);
                squeeze(a, b, *alpha, *plus, x, &mut y);
                y
            }
            Kind::Expand { wide, narrow, residual } => {
                let (m, n) = (wide.outputs, narrow.outputs);
                let mut y = scratch.tensor(h, w, n);
                let mid = scratch.mid(TILE * m);
                for p in (0..h * w).step_by(TILE) {
                    let k = TILE.min(h * w - p);
                    let (src, dst) = (x.at(0, p), y.to(0, p));
                    wide.run(src, c, k, mid, m, 0..m / 8);
                    narrow.run_gelu(mid, k, dst);
                    if *residual {
                        sum(dst, src, dst, k * n);
                    }
                }
                y
            }
            Kind::Add => {
                let mut y = scratch.tensor(h, w, c);
                sum(x.at(0, 0), tensors[ins[1]].at(0, 0), y.to(0, 0), h * w * c);
                y
            }
            Kind::UpAdd { factor } => {
                let mut y = scratch.tensor(h, w, c);
                for r in 0..h {
                    for q in 0..w {
                        sum(x.at(r, q), tensors[ins[1]].at(r / *factor, q / *factor), y.to(r, q), c);
                    }
                }
                y
            }
            Kind::Concat { factors } => {
                let (h, w) = (h * factors[0], w * factors[0]);
                let mut y = scratch.tensor(h, w, ins.iter().map(|&t| tensors[t].c).sum());
                let mut at = 0;
                for (&t, &f) in ins.iter().zip(&*factors) {
                    let s = &tensors[t];
                    for r in 0..h {
                        for q in 0..w {
                            let (a, o) = (s.at(r / f, q / f), y.to(r, q).add(at));
                            for i in (0..s.c).step_by(4) {
                                v128_store(o.add(i).cast(), v128_load(a.add(i).cast()));
                            }
                        }
                    }
                    at += s.c;
                }
                y
            }
            Kind::MaxPool => {
                // 2x2, stride 1; the window is cut at the right and bottom edges.
                let mut y = scratch.tensor(h, w, c);
                for r in 0..h {
                    let down = if r + 1 < h { w * c } else { 0 };
                    for q in 0..w {
                        let right = if q + 1 < w { c } else { 0 };
                        let (a, o) = (x.at(r, q), y.to(r, q));
                        for i in (0..c).step_by(4) {
                            let v = |d: usize| v128_load(a.add(d + i).cast());
                            v128_store(o.add(i).cast(), f32x4_pmax(f32x4_pmax(v(0), v(right)), f32x4_pmax(v(down), v(down + right))));
                        }
                    }
                }
                y
            }
            Kind::AvgPool => {
                // 3x2 windows over the three remaining rows.
                let mut y = scratch.tensor(h / 3, w / 2, c);
                for q in 0..w / 2 {
                    for i in (0..c).step_by(4) {
                        let mut s = splat(0.0);
                        for r in 0..3 {
                            for k in 0..2 {
                                s = f32x4_add(s, v128_load(x.at(r, 2 * q + k).add(i).cast()));
                            }
                        }
                        v128_store(y.to(0, q).add(i).cast(), f32x4_mul(s, splat(1.0 / 6.0)));
                    }
                }
                y
            }
            Kind::Deconv { w: d, c: oc, act } => {
                let oc = *oc;
                let mut y = scratch.tensor(2 * h, 2 * w, oc);
                let n = d.outputs;
                let t = scratch.mid(TILE * n);
                for r in 0..h {
                    for q in (0..w).step_by(TILE) {
                        let k = TILE.min(w - q);
                        d.run(x.at(r, q), c, k, t, n, 0..n / 8);
                        act.apply(t, k * n);
                        for p in 0..k {
                            for row in 0..2 {
                                core::ptr::copy_nonoverlapping(t.add(p * n + row * 2 * oc).cast::<[f32; 2]>(), y.to(2 * r + row, 2 * (q + p)).cast(), oc);
                            }
                        }
                    }
                }
                y
            }
            Kind::Encoder(e) => {
                let mut y = scratch.tensor(h, w, c);
                e.run(&x.data, w, &mut y.data);
                y
            }
            Kind::Head { .. } => Tensor::default(),
        }
    }
}

#[inline(always)]
unsafe fn sum(a: *const f32, b: *const f32, o: *mut f32, n: usize) {
    for i in (0..n).step_by(4) {
        unsafe { v128_store(o.add(i).cast(), f32x4_add(v128_load(a.add(i).cast()), v128_load(b.add(i).cast()))) };
    }
}

/// Pointwise convolution with its activation, tile by tile.
unsafe fn pointwise(d: &mut Dense, act: Act, x: &Tensor, y: &mut Tensor) {
    let (pixels, n) = (x.h * x.w, d.outputs);
    for p in (0..pixels).step_by(TILE) {
        let k = TILE.min(pixels - p);
        unsafe {
            let o = y.to(0, p);
            d.run(x.at(0, p), x.c, k, o, n, 0..n / 8);
            act.apply(o, k * n);
        }
    }
}

/// Convolution over several pixels: the whole input is quantised once, then each window is gathered as one long pixel.
unsafe fn spatial(win: &Window, d: &mut Dense, act: Act, x: &Tensor, y: &mut Tensor, scratch: &mut Scratch) {
    let (n, width) = (d.outputs, up(d.inputs, 4));
    unsafe {
        if d.is_float() {
            let patch = scratch.mid(TILE * width + 4);
            for r in 0..y.h {
                for q in (0..y.w).step_by(TILE) {
                    let k = TILE.min(y.w - q);
                    for p in 0..k {
                        gather(win, x.data.as_ptr(), (x.h, x.w, x.c), (r, q + p), patch.add(p * width), 0.0);
                    }
                    let o = y.to(r, q);
                    d.run(patch, width, k, o, n, 0..n / 8);
                    act.apply(o, k * n);
                }
            }
            return;
        }
        let size = x.h * x.w * x.c;
        if scratch.codes.len() < size + 16 {
            scratch.codes.resize(size + 16, 0);
        }
        let range = quantise(x.data.as_ptr(), size, scratch.codes.as_mut_ptr(), true);
        let zero = if range.step > 0.0 { (0.5 - range.low / range.step) as u8 } else { 0 };
        scratch.patch.clear();
        scratch.patch.resize(TILE * STRIDE + 16, 0);
        let (codes, patch) = (scratch.codes.as_ptr(), scratch.patch.as_mut_ptr());
        for r in 0..y.h {
            for q in (0..y.w).step_by(TILE) {
                let k = TILE.min(y.w - q);
                for p in 0..k {
                    gather(win, codes, (x.h, x.w, x.c), (r, q + p), patch.add(p * STRIDE), zero);
                }
                let o = y.to(r, q);
                d.run_codes(patch, &[range; TILE], k, o, n, 0..n / 8);
                act.apply(o, k * n);
            }
        }
    }
}

/// Short copy by whole vectors (a `memory.copy` costs a call); both buffers have 16 spare bytes.
#[inline(always)]
unsafe fn copy<T: Copy>(from: *const T, to: *mut T, n: usize) {
    for i in (0..n * size_of::<T>()).step_by(16) {
        unsafe { v128_store(to.cast::<u8>().add(i).cast(), v128_load(from.cast::<u8>().add(i).cast())) };
    }
}

/// Copy the window of one output pixel into consecutive memory; outside the image is `blank`.
#[inline(always)]
unsafe fn gather<T: Copy>(win: &Window, x: *const T, (h, w, c): (usize, usize, usize), (r, q): (usize, usize), to: *mut T, blank: T) {
    let (row, col) = win.corner(r, q);
    let inside = col < w && col + win.kw <= w;
    for i in 0..win.kh {
        let y = row.wrapping_add(i);
        unsafe {
            let o = to.add(i * win.kw * c);
            if y < h && inside {
                copy(x.add((y * w + col) * c), o, win.kw * c);
                continue;
            }
            for j in 0..win.kw {
                let z = col.wrapping_add(j);
                for k in 0..c {
                    *o.add(j * c + k) = if y < h && z < w { *x.add((y * w + z) * c + k) } else { blank };
                }
            }
        }
    }
}

/// Each output pixel mixes the pixels of its window, channel by channel. Rows outside the image are read from `zeros`.
unsafe fn depthwise(win: &Window, k: &[f32], b: &[f32], x: &Tensor, zeros: &[f32], y: &mut Tensor) {
    let mut taps = [zeros.as_ptr(); 25];
    let row_of = |r: usize| if r < x.h { unsafe { x.at(r, 0) } } else { zeros.as_ptr() };
    for r in 0..y.h {
        let top = win.corner(r, 0).0;
        for q in 0..y.w {
            let col = win.corner(r, q).1;
            let inside = col < x.w && col + win.kw <= x.w;
            unsafe {
                let o = y.to(r, q);
                if inside && win.kh == win.kw {
                    if win.kw == 3 {
                        let rows: [*const f32; 3] = core::array::from_fn(|i| row_of(top.wrapping_add(i)).add(col * x.c));
                        match x.c {
                            32 => mix_inside::<3, 9, 32>(&rows, k, b, o),
                            48 => mix_inside::<3, 9, 48>(&rows, k, b, o),
                            64 => mix_inside::<3, 9, 64>(&rows, k, b, o),
                            96 => mix_inside::<3, 9, 96>(&rows, k, b, o),
                            160 => mix_inside::<3, 9, 160>(&rows, k, b, o),
                            192 => mix_inside::<3, 9, 192>(&rows, k, b, o),
                            384 => mix_inside::<3, 9, 384>(&rows, k, b, o),
                            c => panic!("unexpected width {c}"),
                        }
                    } else {
                        let rows: [*const f32; 5] = core::array::from_fn(|i| row_of(top.wrapping_add(i)).add(col * x.c));
                        mix_inside::<5, 25, 64>(&rows, k, b, o);
                    }
                    continue;
                }
                for i in 0..win.kh {
                    for j in 0..win.kw {
                        let xx = col.wrapping_add(j);
                        taps[i * win.kw + j] = if xx < x.w { row_of(top.wrapping_add(i)).add(xx * x.c) } else { zeros.as_ptr() };
                    }
                }
                match win.kh * win.kw {
                    9 => mix::<9>(&taps, k, b, o),
                    25 => mix::<25>(&taps, k, b, o),
                    7 => mix::<7>(&taps, k, b, o),
                    _ => mix::<5>(&taps, k, b, o),
                }
            }
        }
    }
}

/// Square window of side `S` (`A` taps) over `C` channels, whose columns are all inside the image. The sizes are constants so that
/// the addresses of a row share one register. One chain per row: less waiting on the previous product.
#[inline(always)]
unsafe fn mix_inside<const S: usize, const A: usize, const C: usize>(rows: &[*const f32; S], k: &[f32], b: &[f32], o: *mut f32) {
    unsafe {
        for i in (0..C).step_by(4) {
            let k = k.as_ptr().add(i * A);
            let chains: [v128; S] = core::array::from_fn(|r| {
                let x = rows[r].add(i);
                let tap = |j: usize| (v128_load(x.add(j * C).cast()), v128_load(k.add((r * S + j) * 4).cast()));
                let (x0, w0) = tap(0);
                (1..S).fold(f32x4_mul(x0, w0), |s, j| fma(tap(j).0, tap(j).1, s))
            });
            let sum = chains.iter().fold(v128_load(b.as_ptr().add(i).cast()), |s, v| f32x4_add(s, *v));
            v128_store(o.add(i).cast(), sum);
        }
    }
}

#[inline(always)]
unsafe fn mix<const N: usize>(taps: &[*const f32; 25], k: &[f32], b: &[f32], o: *mut f32) {
    let c = b.len();
    unsafe {
        for i in (0..c).step_by(4) {
            let mut s = v128_load(b.as_ptr().add(i).cast());
            let k = k.as_ptr().add(i * N);
            for (t, x) in taps.iter().enumerate().take(N) {
                s = fma(v128_load(x.add(i).cast()), v128_load(k.add(t * 4).cast()), s);
            }
            v128_store(o.add(i).cast(), s);
        }
    }
}

/// Squeeze-excitation: scale each channel by `plus + clamp(alpha * g + 0.5)`.
unsafe fn squeeze(a: &mut Dense, b: &mut Dense, alpha: f32, plus: f32, x: &Tensor, y: &mut Tensor) {
    let (pixels, c) = (x.h * x.w, x.c);
    let (mut mean, mut mid) = ([0f32; 400], [0f32; 112]);
    unsafe {
        let m = mean.as_mut_ptr();
        for p in 0..pixels {
            sum(m, x.at(0, p), m, c);
        }
        mean[..c].iter_mut().for_each(|v| *v /= pixels as f32);
        a.run(mean.as_ptr(), c, 1, mid.as_mut_ptr(), a.outputs, 0..a.outputs / 8);
        Act::Relu.apply(mid.as_mut_ptr(), a.outputs);
        b.run(mid.as_ptr(), a.outputs, 1, mean.as_mut_ptr(), c, 0..b.outputs / 8);
        mean[..c].iter_mut().for_each(|v| *v = plus + (alpha * *v + 0.5).clamp(0.0, 1.0));
        for p in 0..pixels {
            let (s, o) = (x.at(0, p), y.to(0, p));
            for i in (0..c).step_by(4) {
                v128_store(o.add(i).cast(), f32x4_mul(v128_load(s.add(i).cast()), v128_load(mean.as_ptr().add(i).cast())));
            }
        }
    }
}

/// Below this distance from the best class, `exp` no longer counts in the confidence.
const NEGLIGIBLE: f32 = 18.0;

/// Best allowed class of each time step and, when it is a character, its softmax confidence among all classes.
unsafe fn head(d: &mut Dense, allowed: usize, x: &Tensor, scratch: &mut Scratch, classes: &mut Vec<u32>, confidences: &mut Vec<f32>) {
    let (steps, few, c) = (x.h * x.w, allowed.div_ceil(8), x.c);
    let y = scratch.mid(TILE * (few * 8).max(WIDE * 8) + TILE * c);
    let picked = unsafe { y.add(TILE * (few * 8).max(WIDE * 8)) };
    classes.clear();
    confidences.clear();
    confidences.resize(steps, 0.0);
    let mut tops = vec![0f32; steps];
    for t in (0..steps).step_by(TILE) {
        let n = TILE.min(steps - t);
        unsafe { d.run(x.at(0, t), c, n, y, few * 8, 0..few) };
        for p in 0..n {
            let scores = unsafe { core::slice::from_raw_parts(y.add(p * few * 8), allowed) };
            let (best, top) = scores.iter().enumerate().fold((0, f32::NEG_INFINITY), |m, (i, &v)| if v > m.1 { (i, v) } else { m });
            classes.push(best as u32);
            tops[t + p] = top;
        }
    }
    // The other classes only matter for the confidence of the steps that hold a character.
    let characters: Vec<usize> = (0..steps).filter(|&t| classes[t] > 0).collect();
    for group in characters.chunks(TILE) {
        let mut sums = [splat(0.0); TILE];
        unsafe {
            for (p, &t) in group.iter().enumerate() {
                copy(x.at(0, t), picked.add(p * c), c);
            }
            d.run_wide(picked, group.len(), 0..d.outputs / 8, y, |y| {
                for (p, &t) in group.iter().enumerate() {
                    let (scores, top) = (y.add(p * WIDE * 8), splat(tops[t]));
                    for i in (0..WIDE * 8).step_by(8) {
                        let (a, b) = (f32x4_sub(v128_load(scores.add(i).cast()), top), f32x4_sub(v128_load(scores.add(i + 4).cast()), top));
                        if v128_any_true(f32x4_gt(f32x4_pmax(a, b), splat(-NEGLIGIBLE))) {
                            sums[p] = f32x4_add(sums[p], f32x4_add(exp(a), exp(b)));
                        }
                    }
                }
            });
        }
        for (s, &t) in sums.iter().zip(group) {
            confidences[t] = 1.0 / hsum(*s);
        }
    }
}
