//! The two transformer layers of the small recogniser (width 120, 8 heads of 15).
use crate::dense::{Dense, TILE, floats, up};
use crate::maths::{Act, exp, fma, hsum, splat};
use core::arch::wasm32::*;

const WIDTH: usize = 120;
const HEADS: usize = 8;
const HEAD: usize = WIDTH / HEADS;

struct Norm {
    gain: Vec<f32>,
    shift: Vec<f32>,
    eps: f32,
}

struct Layer {
    before: Norm,
    qkv: Dense,
    project: Dense,
    middle: Norm,
    wide: Dense,
    narrow: Dense,
}

pub struct Encoder {
    layers: Vec<Layer>,
    last: Norm,
}

/// Sequential reader of 16-byte aligned arrays.
struct Reader<'a> {
    blob: &'a [u8],
    at: usize,
    float: bool,
}

impl Reader<'_> {
    fn norm(&mut self, eps: f32) -> Norm {
        let mut take = || {
            let v = floats(&self.blob[self.at..self.at + WIDTH * 4]);
            self.at += up(WIDTH * 4, 16);
            v
        };
        Norm { gain: take(), shift: take(), eps }
    }
    fn linear(&mut self, inputs: usize, outputs: usize) -> Dense {
        let d = Dense::read(self.blob, self.at, inputs, outputs, self.float);
        let (weights, rows) = if self.float { (4 * inputs * outputs, 1) } else { (inputs * outputs, 2) };
        self.at += up(weights, 16) + rows * up(outputs * 4, 16);
        d
    }
}

impl Norm {
    fn run(&self, x: &[f32], y: &mut [f32]) {
        for (x, y) in x.chunks_exact(WIDTH).zip(y.chunks_exact_mut(WIDTH)) {
            let mean = x.iter().sum::<f32>() / WIDTH as f32;
            let var = x.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / WIDTH as f32;
            let k = 1.0 / (var + self.eps).sqrt();
            for ((y, x), (g, s)) in y.iter_mut().zip(x).zip(self.gain.iter().zip(&self.shift)) {
                *y = (x - mean) * k * g + s;
            }
        }
    }
}

fn apply(d: &mut Dense, x: &[f32], steps: usize, y: &mut [f32]) {
    let (c, n) = (d.inputs, d.outputs);
    for t in (0..steps).step_by(TILE) {
        // SAFETY: both slices hold `steps` rows.
        unsafe { d.run(x.as_ptr().add(t * c), c, TILE.min(steps - t), y.as_mut_ptr().add(t * n), n, 0..n / 8) };
    }
}

impl Encoder {
    pub fn read(blob: &[u8], at: usize, float: bool) -> Self {
        let mut r = Reader { blob, at, float };
        let layers = (0..2)
            .map(|_| Layer {
                before: r.norm(1e-5),
                qkv: r.linear(WIDTH, 3 * WIDTH),
                project: r.linear(WIDTH, WIDTH),
                middle: r.norm(1e-5),
                wide: r.linear(WIDTH, 2 * WIDTH),
                narrow: r.linear(2 * WIDTH, WIDTH),
            })
            .collect();
        Self { layers, last: r.norm(1e-6) }
    }

    pub fn run(&mut self, x: &[f32], steps: usize, out: &mut [f32]) {
        let n = steps * WIDTH;
        let mut x = x[..n].to_vec();
        let (mut a, mut b, mut wide) = (vec![0f32; n], vec![0f32; n], vec![0f32; 3 * n]);
        for l in &mut self.layers {
            l.before.run(&x, &mut a);
            apply(&mut l.qkv, &a, steps, &mut wide);
            attention(&wide, steps, &mut a);
            apply(&mut l.project, &a, steps, &mut b);
            x.iter_mut().zip(&b).for_each(|(x, b)| *x += b);
            l.middle.run(&x, &mut a);
            apply(&mut l.wide, &a, steps, &mut wide);
            // SAFETY: 2 * n values, a multiple of four.
            unsafe { Act::Swish.apply(wide.as_mut_ptr(), 2 * n) };
            apply(&mut l.narrow, &wide, steps, &mut b);
            x.iter_mut().zip(&b).for_each(|(x, b)| *x += b);
        }
        self.last.run(&x, &mut out[..n]);
    }
}

/// Scaled dot-product attention from interleaved queries, keys and values.
fn attention(qkv: &[f32], steps: usize, out: &mut [f32]) {
    let scale = splat(1.0 / (HEAD as f32).sqrt());
    let groups = steps.div_ceil(4);
    let mut score = vec![splat(0.0); groups];
    // By groups of four steps: [group][dimension][4 steps].
    let mut keys = vec![splat(0.0); groups * HEAD];
    // One head's values, padded from 15 to 16 floats.
    let mut values = vec![splat(0.0); steps * 4];
    let present = i32x4_lt(i32x4(0, 1, 2, 3), i32x4_splat((steps - 4 * (groups - 1)) as i32));
    for head in 0..HEADS {
        let row = |t: usize, k: usize| &qkv[t * 3 * WIDTH + k * WIDTH + head * HEAD..][..HEAD];
        let key = |t: usize, d: usize| if t < steps { row(t, 1)[d] } else { 0.0 };
        for (g, keys) in keys.as_chunks_mut::<HEAD>().0.iter_mut().enumerate() {
            for (d, k) in keys.iter_mut().enumerate() {
                *k = f32x4(key(4 * g, d), key(4 * g + 1, d), key(4 * g + 2, d), key(4 * g + 3, d));
            }
        }
        for (t, to) in values.chunks_exact_mut(4).enumerate() {
            let mut padded = [0f32; 16];
            padded[..HEAD].copy_from_slice(row(t, 2));
            for (to, v) in to.iter_mut().zip(padded.as_chunks::<4>().0) {
                *to = f32x4(v[0], v[1], v[2], v[3]);
            }
        }
        for t in 0..steps {
            let q: [v128; HEAD] = core::array::from_fn(|d| f32x4_mul(splat(row(t, 0)[d]), scale));
            for (s, keys) in score.iter_mut().zip(keys.as_chunks::<HEAD>().0) {
                *s = q.iter().zip(keys).fold(splat(0.0), |s, (q, k)| fma(*q, *k, s));
            }
            // Missing steps of the last group get no weight.
            score[groups - 1] = v128_bitselect(score[groups - 1], splat(-1e9), present);
            let top = score.iter().fold(splat(f32::NEG_INFINITY), |m, s| f32x4_pmax(m, *s));
            let top = f32x4_pmax(top, i32x4_shuffle::<2, 3, 0, 1>(top, top));
            let top = splat(f32x4_extract_lane::<0>(top).max(f32x4_extract_lane::<1>(top)));
            let mut total = splat(0.0);
            for s in &mut score {
                *s = exp(f32x4_sub(*s, top));
                total = f32x4_add(total, *s);
            }
            let norm = 1.0 / hsum(total);
            // SAFETY: `score` holds at least `steps` consecutive floats.
            let weights = unsafe { core::slice::from_raw_parts(score.as_ptr().cast::<f32>(), steps) };
            let mut sum = [splat(0.0); 4];
            for (w, v) in weights.iter().zip(values.as_chunks::<4>().0) {
                let w = splat(w * norm);
                for (s, v) in sum.iter_mut().zip(v) {
                    *s = fma(w, *v, *s);
                }
            }
            // SAFETY: four vectors are sixteen floats.
            let done = unsafe { core::slice::from_raw_parts(sum.as_ptr().cast::<f32>(), HEAD) };
            out[t * WIDTH + head * HEAD..][..HEAD].copy_from_slice(done);
        }
    }
}
