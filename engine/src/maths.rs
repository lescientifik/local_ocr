//! Vector versions of the few functions the networks need.
use core::arch::wasm32::*;

/// `a * b + c`.
#[inline(always)]
pub fn fma(a: v128, b: v128, c: v128) -> v128 {
    f32x4_relaxed_madd(a, b, c)
}

#[inline(always)]
pub fn splat(x: f32) -> v128 {
    f32x4_splat(x)
}

/// Natural exponential (degree-6 polynomial after removing the power of two).
#[inline(always)]
pub fn exp(x: v128) -> v128 {
    let x = f32x4_pmin(splat(88.0), f32x4_pmax(splat(-87.0), x));
    let k = f32x4_nearest(f32x4_mul(x, splat(core::f32::consts::LOG2_E)));
    let r = fma(k, splat(-0.693_145_75), x);
    let r = fma(k, splat(-1.428_606_8e-6), r);
    let mut p = splat(1.0 / 720.0);
    for c in [1.0 / 120.0, 1.0 / 24.0, 1.0 / 6.0, 0.5, 1.0, 1.0] {
        p = fma(p, r, splat(c));
    }
    f32x4_mul(p, i32x4_shl(i32x4_add(i32x4_relaxed_trunc_f32x4(k), i32x4_splat(127)), 23))
}

#[inline(always)]
pub fn sigmoid(x: v128) -> v128 {
    f32x4_div(splat(1.0), f32x4_add(splat(1.0), exp(f32x4_neg(x))))
}

/// `x/2 * erf(x/sqrt 2)` as a polynomial of `2 x^2 / GELU_LIMIT - 1`, highest degree first. Written by tools/gelu.py.
const GELU: [f32; 12] = include!("gelu.in");
const GELU_LIMIT: f32 = 20.0;

/// Exact (erf) GELU within 2e-5: x/2 plus an even function, which is |x|/2 for large inputs.
#[inline(always)]
pub fn gelu(x: v128) -> v128 {
    let t = f32x4_mul(x, x);
    let u = fma(t, splat(2.0 / GELU_LIMIT), splat(-1.0));
    let mut p = splat(GELU[0]);
    for c in &GELU[1..] {
        p = fma(p, u, splat(*c));
    }
    let half = f32x4_mul(x, splat(0.5));
    f32x4_add(half, v128_bitselect(f32x4_abs(half), p, f32x4_ge(t, splat(GELU_LIMIT))))
}

/// GELU within 7e-4, for values about to be rounded to 7 bits: `max(x, 0)` minus a bump that depends on |x|.
#[inline(always)]
pub fn rough_gelu(x: v128) -> v128 {
    let a = f32x4_pmin(splat(3.4), f32x4_abs(x));
    let mut p = splat(0.002_053_863_1);
    for c in [-0.019_675_989, 0.049_250_245, 0.069_191_94, -0.457_244_37, 0.515_618_15, -0.000_656_024_6] {
        p = fma(p, a, splat(c));
    }
    f32x4_sub(f32x4_pmax(splat(0.0), x), p)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Act {
    None,
    Relu,
    Gelu,
    HardSwish,
    Swish,
    Sigmoid,
}

impl Act {
    pub fn from_code(c: u32) -> Self {
        [Self::None, Self::Relu, Self::Gelu, Self::HardSwish, Self::Swish, Self::Sigmoid][c as usize]
    }

    /// Apply to `n` floats, rounded up to a whole vector: every buffer of the engine allows for it.
    pub unsafe fn apply(self, p: *mut f32, n: usize) {
        unsafe {
            match self {
                Self::None => {}
                Self::Relu => map(p, n, |x| f32x4_pmax(splat(0.0), x)),
                Self::Gelu => map(p, n, gelu),
                Self::HardSwish => map(p, n, |x| f32x4_mul(x, f32x4_pmin(splat(1.0), f32x4_pmax(splat(0.0), fma(x, splat(1.0 / 6.0), splat(0.5)))))),
                Self::Swish => map(p, n, |x| f32x4_mul(x, sigmoid(x))),
                Self::Sigmoid => map(p, n, sigmoid),
            }
        }
    }
}

#[inline(always)]
unsafe fn map(p: *mut f32, n: usize, f: impl Fn(v128) -> v128) {
    for i in (0..n).step_by(4) {
        unsafe {
            let q = p.add(i).cast::<v128>();
            v128_store(q, f(v128_load(q)));
        }
    }
}

/// Sum of the four lanes.
#[inline(always)]
pub fn hsum(x: v128) -> f32 {
    let y = f32x4_add(x, i32x4_shuffle::<2, 3, 0, 1>(x, x));
    f32x4_extract_lane::<0>(y) + f32x4_extract_lane::<1>(y)
}
