//! Text detection and recognition for one worker: plain WebAssembly, one thread, no imports.
//!
//! Every exported function is called from src/wasm.ts. Pages and models live in this module's memory between calls.
#![allow(clippy::missing_safety_doc)]

mod boxes;
mod dense;
mod encoder;
mod image;
mod maths;
mod model;

use boxes::{Options, components, mend, split_tall};
use core::cell::RefCell;
use image::{Gray, Region, light_on_dark};
use model::Model;

const DETECTOR: usize = 0;
/// Height of the text lines given to the recognisers.
const LINE: usize = 48;

#[derive(Default)]
struct State {
    models: [Option<Model>; 3],
    /// Recent pages, most recent last.
    pages: Vec<(u32, Gray)>,
    boxes: Vec<Region>,
    /// 1 for each box that seems to hold only a part of its line.
    cut: Vec<u8>,
}

thread_local!(static STATE: RefCell<State> = RefCell::default());

fn with<T>(f: impl FnOnce(&mut State) -> T) -> T {
    STATE.with_borrow_mut(f)
}

impl State {
    fn page(&self, id: u32) -> &Gray {
        &self.pages.iter().find(|(i, _)| *i == id).expect("unknown page").1
    }
    fn keep(&mut self, id: u32, page: Gray) {
        self.pages.push((id, page));
    }
}

/// Memory for the caller to fill; released by `release`.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(bytes: usize) -> *mut u8 {
    Box::into_raw(vec![0u128; bytes.div_ceil(16)].into_boxed_slice()).cast()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn release(p: *mut u8, bytes: usize) {
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(p.cast::<u128>(), bytes.div_ceil(16))) });
}

/// Load a model file: 0 detector, 1 light reader, 2 careful reader.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn load_model(slot: usize, p: *const u8, bytes: usize) {
    let model = Model::read(unsafe { core::slice::from_raw_parts(p, bytes) });
    with(|s| s.models[slot] = Some(model));
}

/// Clean a page given as RGBA (grey levels, skew) and keep it under `id`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prepare(id: u32, rgba: *const u8, w: usize, h: usize) {
    let mut g = Gray::from_rgba(unsafe { core::slice::from_raw_parts(rgba, w * h * 4) }, w, h);
    g.normalise_levels();
    let g = g.straighten();
    with(|s| s.keep(id, g));
}

/// Keep a copy of page `from`, turned clockwise, under `id`.
#[unsafe(no_mangle)]
pub extern "C" fn turn(id: u32, from: u32, turns: usize) {
    with(|s| {
        let g = s.page(from).quarter_turns(turns).straighten();
        s.keep(id, g);
    });
}

/// Pixels of a clean page received from another worker, to be filled by the caller.
#[unsafe(no_mangle)]
pub extern "C" fn receive(id: u32, w: usize, h: usize) -> *mut u8 {
    with(|s| {
        s.keep(id, Gray { data: vec![0; w * h], w, h });
        s.pages.last_mut().map_or(core::ptr::null_mut(), |(_, g)| g.data.as_mut_ptr())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn forget(id: u32) {
    with(|s| s.pages.retain(|(i, _)| *i != id));
}

#[unsafe(no_mangle)]
pub extern "C" fn page_pixels(id: u32) -> *const u8 {
    with(|s| s.page(id).data.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn page_width(id: u32) -> usize {
    with(|s| s.page(id).w)
}

/// Find the text boxes of a page; returns their number, see `boxes_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn detect(id: u32, max_side: f64, thresh: f32, box_thresh: f64, unclip: f64, crop: u32) -> usize {
    with(|s| {
        let mut model = s.models[DETECTOR].take().expect("detector not loaded");
        let g = s.page(id);
        let o = Options { max_side, thresh, box_thresh, unclip };
        let k = (o.max_side / g.w.max(g.h) as f64).min(1.0);
        let side = |n: usize| (((n as f64 * k) / 32.0 + 0.5).floor() as usize * 32).max(32);
        // Pixels of the page per pixel of the network, as if the whole page were given; blank margins are left out.
        let (sx, sy) = (g.w as f64 / side(g.w) as f64, g.h as f64 / side(g.h) as f64);
        let (columns, rows) = g.printed(crop != 0);
        let part = |(from, to): (usize, usize), scale: f64, whole: usize| {
            let n = (((to - from) as f64 / scale / 32.0).ceil() as usize * 32).clamp(32, whole);
            (n, (from as f64).min((whole - n) as f64 * scale))
        };
        let ((w, left), (h, top)) = (part(columns, sx, side(g.w)), part(rows, sy, side(g.h)));
        let input = model.input(h, w, 3);
        g.resize(&Region { x0: left, y0: top, x1: left + w as f64 * sx, y1: top + h as f64 * sy }, w, h, |y, row| {
            for (px, v) in input[y * w * 3..].as_chunks_mut::<3>().0.iter_mut().zip(row) {
                let u = v / 255.0;
                *px = [(u - 0.485) / 0.229, (u - 0.456) / 0.224, (u - 0.406) / 0.225];
            }
        });
        model.run();
        let found = components(&model.output().data, w, h, &o).into_iter().map(|b| Region { x0: left + b.x0 * sx, x1: left + b.x1 * sx, y0: top + b.y0 * sy, y1: top + b.y1 * sy }).collect();
        let (found, cut) = mend(g, split_tall(g, found));
        s.models[DETECTOR] = Some(model);
        s.boxes = found;
        s.cut = cut;
        s.boxes.len()
    })
}

/// Boxes found by the last `detect`: x0, y0, x1, y1 as doubles.
#[unsafe(no_mangle)]
pub extern "C" fn boxes_ptr() -> *const Region {
    with(|s| s.boxes.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn cut_ptr() -> *const u8 {
    with(|s| s.cut.as_ptr())
}

/// Read one box with a recogniser, scaled to `text` pixels wide in an input `total` pixels wide. Returns the time steps.
#[unsafe(no_mangle)]
pub extern "C" fn read(slot: usize, id: u32, x0: f64, y0: f64, x1: f64, y1: f64, text: usize, total: usize) -> usize {
    with(|s| {
        let mut model = s.models[slot].take().expect("reader not loaded");
        let (g, b) = (s.page(id), Region { x0, y0, x1, y1 });
        let band = light_on_dark(g, &b);
        let input = model.input(LINE, total, 1);
        g.resize(&b, text, LINE, |y, row| {
            let (to, rest) = input[y * total..][..total].split_at_mut(text);
            rest.fill(0.0);
            for (o, v) in to.iter_mut().zip(row) {
                // White text on a dark band (coloured table headers) is read better once inverted.
                *o = band.map_or(v / 127.5 - 1.0, |(paper, ink)| (1.0 - 2.0 * (v - paper) / (ink - paper)).clamp(-1.0, 1.0));
            }
        });
        model.run();
        let steps = model.classes.len();
        s.models[slot] = Some(model);
        steps
    })
}

/// Class of each time step of the last reading (0 is "no character").
#[unsafe(no_mangle)]
pub extern "C" fn classes_ptr(slot: usize) -> *const u32 {
    with(|s| s.models[slot].as_ref().map_or(core::ptr::null(), |m| m.classes.as_ptr()))
}

/// Confidence of each time step that holds a character.
#[unsafe(no_mangle)]
pub extern "C" fn confidences_ptr(slot: usize) -> *const f32 {
    with(|s| s.models[slot].as_ref().map_or(core::ptr::null(), |m| m.confidences.as_ptr()))
}

/// Repeated products of one shape, for bench/kernels.mjs. `what`: 0 product, 1 product and GELU, 2 quantisation, 3 GELU.
#[cfg(feature = "profile")]
#[unsafe(no_mangle)]
pub extern "C" fn bench_dense(inputs: usize, outputs: usize, what: u32, rounds: usize) {
    use dense::{Dense, TILE, up};
    let mut blob = vec![3u8; up(inputs * outputs, 16)];
    blob.extend((0..2 * up(outputs, 4)).flat_map(|_| 0.01f32.to_le_bytes()));
    let mut d = Dense::read(&blob, 0, inputs, outputs, false);
    let x: Vec<f32> = (0..TILE * inputs + 8).map(|i| (i % 17) as f32 * 0.1 - 0.5).collect();
    let (mut y, mut q) = (vec![0f32; TILE * outputs + 8], vec![0u8; inputs + 16]);
    for _ in 0..rounds {
        unsafe {
            if what == 0 {
                d.run(x.as_ptr(), inputs, TILE, y.as_mut_ptr(), outputs, 0..outputs / 8);
            }
            if what == 1 {
                d.run_gelu(x.as_ptr().cast_mut(), TILE, y.as_mut_ptr());
            }
            if what == 3 {
                maths::Act::Gelu.apply(y.as_mut_ptr(), TILE * outputs);
            }
            if what == 2 {
                for p in 0..TILE {
                    dense::quantise(x.as_ptr().add(p * inputs), inputs, q.as_mut_ptr(), false);
                }
            }
        }
        core::hint::black_box((&y, &q));
    }
}
