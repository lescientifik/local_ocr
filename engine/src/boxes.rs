//! From the detector's probability map to text boxes. Same rules as the original TypeScript.
use crate::image::{Gray, Region};

pub struct Options {
    pub max_side: f64,
    pub thresh: f32,
    pub box_thresh: f64,
    pub unclip: f64,
}

/// Connected components of the probable pixels, enlarged because the detector marks the core of each line only.
pub fn components(prob: &[f32], w: usize, h: usize, o: &Options) -> Vec<Region> {
    let mut seen = vec![false; w * h];
    let (mut stack, mut boxes) = (Vec::new(), Vec::new());
    for start in 0..w * h {
        if prob[start] < o.thresh || seen[start] {
            continue;
        }
        let (mut x0, mut y0, mut x1, mut y1, mut sum, mut count) = (w, h, 0, 0, 0f64, 0u32);
        stack.push(start);
        seen[start] = true;
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            sum += f64::from(prob[i]);
            count += 1;
            (x0, x1, y0, y1) = (x0.min(x), x1.max(x), y0.min(y), y1.max(y));
            let mut visit = |j: usize| {
                if !seen[j] && prob[j] >= o.thresh {
                    seen[j] = true;
                    stack.push(j);
                }
            };
            if x > 0 {
                visit(i - 1);
            }
            if x < w - 1 {
                visit(i + 1);
            }
            if y > 0 {
                visit(i - w);
            }
            if y < h - 1 {
                visit(i + w);
            }
        }
        let (bw, bh) = ((x1 - x0 + 1) as f64, (y1 - y0 + 1) as f64);
        if count < 8 || bh < 3.0 || sum / f64::from(count) < o.box_thresh {
            continue;
        }
        let d = (bw * bh * o.unclip) / (2.0 * (bw + bh));
        boxes.push(Region { x0: (x0 as f64 - d).max(0.0), y0: (y0 as f64 - d).max(0.0), x1: ((x1 + 1) as f64 + d).min(w as f64), y1: ((y1 + 1) as f64 + d).min(h as f64) });
    }
    boxes
}

/// Dot leaders sometimes glue several lines into one box: cut such boxes at the empty rows.
pub fn split_tall(g: &Gray, boxes: Vec<Region>) -> Vec<Region> {
    if boxes.is_empty() {
        return boxes;
    }
    let mut heights: Vec<f64> = boxes.iter().map(|b| b.y1 - b.y0).collect();
    heights.sort_by(f64::total_cmp);
    let typical = heights[heights.len() / 2];
    boxes.into_iter().flat_map(|b| if b.y1 - b.y0 < 1.5 * typical { vec![b] } else { split(g, b, typical) }).collect()
}

fn split(g: &Gray, b: Region, typical: f64) -> Vec<Region> {
    let (top, left) = (b.y0.floor() as usize, b.x0.floor() as usize);
    let ink: Vec<f64> = (top..g.h)
        .take_while(|&y| (y as f64) < b.y1)
        .map(|y| g.data[y * g.w + left..(y + 1) * g.w].iter().take(b.x1.ceil() as usize - left).map(|&v| 190u32.saturating_sub(u32::from(v))).sum::<u32>().into())
        .collect();
    let at = |i: usize| ink.get(i).copied().unwrap_or(0.0);
    let smooth: Vec<f64> = (0..ink.len()).map(|i| (at(i.wrapping_sub(1)) + ink[i] + at(i + 1)) / 3.0).collect();
    let floor = smooth.iter().copied().fold(f64::INFINITY, f64::min);
    let limit = floor + 0.22 * (smooth.iter().copied().fold(f64::NEG_INFINITY, f64::max) - floor);
    let mut bands: Vec<(usize, usize)> = Vec::new();
    for (i, _) in smooth.iter().enumerate().filter(|(_, v)| **v >= limit) {
        match bands.last_mut() {
            Some(last) if (i - last.1) as f64 <= 0.12 * typical => last.1 = i,
            _ => bands.push((i, i)),
        }
    }
    bands.retain(|(a, z)| (z - a) as f64 > 0.22 * typical);
    if bands.len() < 2 {
        return vec![b];
    }
    let pad = 0.2 * typical;
    bands.iter().map(|&(a, z)| Region { y0: ((top + a) as f64 - pad).max(0.0), y1: ((top + z) as f64 + pad).min(g.h as f64), ..b }).collect()
}

/// On pale or underlined text the detector may mark a piece of a line only. Both readers would then agree on a truncated number
/// ("61" for "161,5"). Boxes lower than usual are therefore compared with the ink around them and extended to the whole run.
/// The second result tells which boxes still leave uncovered ink right next to them: a number read there cannot be trusted.
pub fn mend(g: &Gray, boxes: Vec<Region>) -> (Vec<Region>, Vec<u8>) {
    if boxes.len() < 5 {
        let n = boxes.len();
        return (boxes, vec![0; n]);
    }
    let mut heights: Vec<f64> = boxes.iter().map(Region::height).collect();
    heights.sort_by(f64::total_cmp);
    let usual = heights[heights.len() / 2];
    let (low, mut out): (Vec<Region>, Vec<Region>) = boxes.into_iter().partition(|b| b.height() < 0.8 * usual);
    for b in low {
        let grown = grow(g, &b, usual);
        let longer = b.x0 - grown.x0 > 0.2 * usual || grown.x1 - b.x1 > 0.2 * usual || b.height() < 0.55 * usual;
        let chosen = if longer && !out.iter().any(|o| overlap(o, &grown)) { grown } else { b };
        if !out.iter().any(|o| overlap(o, &chosen) && o.x0 <= chosen.x0 + 2.0 && o.x1 >= chosen.x1 - 2.0) {
            out.push(chosen);
        }
    }
    let cut = (0..out.len()).map(|i| u8::from(is_cut(g, &out, i, usual))).collect();
    (out, cut)
}

/// Same line and common columns.
fn overlap(a: &Region, b: &Region) -> bool {
    let middle = f64::midpoint(b.y0, b.y1);
    a.x0.max(b.x0) < a.x1.min(b.x1) && a.y0 < middle && middle < a.y1
}

/// Darkness of each column (or row) of a window, smoothed over three.
fn profile(g: &Gray, rows: (usize, usize), columns: (usize, usize), by_row: bool) -> Vec<f64> {
    let ink = |x: usize, y: usize| f64::from(200u8.saturating_sub(g.data[y * g.w + x]));
    let raw: Vec<f64> = if by_row {
        (rows.0..rows.1).map(|y| (columns.0..columns.1).map(|x| ink(x, y)).sum::<f64>() / (columns.1 - columns.0).max(1) as f64).collect()
    } else {
        (columns.0..columns.1).map(|x| (rows.0..rows.1).map(|y| ink(x, y)).sum::<f64>() / (rows.1 - rows.0).max(1) as f64).collect()
    };
    (0..raw.len()).map(|i| raw[i.saturating_sub(1)..(i + 2).min(raw.len())].iter().sum::<f64>() / 3.0).collect()
}

/// Follow a run of ink from `start` in one direction, over gaps of at most `gap`.
fn follow(ink: &[f64], start: usize, forward: bool, limit: f64, gap: usize) -> usize {
    let (mut last, mut i) = (start, start);
    while i.abs_diff(last) <= gap {
        if ink[i] > limit {
            last = i;
        }
        if (forward && i + 1 == ink.len()) || (!forward && i == 0) {
            break;
        }
        i = if forward { i + 1 } else { i - 1 };
    }
    last
}

/// Box around the whole run of ink that holds `b`.
fn grow(g: &Gray, b: &Region, usual: f64) -> Region {
    let (reach, high) = ((8.0 * usual) as usize, (0.8 * usual) as usize);
    let (x0, x1, y0, y1) = (b.x0 as usize, (b.x1 as usize).min(g.w - 1), b.y0 as usize, (b.y1 as usize).min(g.h - 1));
    let peak = |v: &[f64]| v.iter().copied().fold(0.0, f64::max);
    let top = y0.saturating_sub(high);
    let rows = profile(g, (top, (y1 + high).min(g.h)), (x0, x1 + 1), true);
    let (middle, limit, gap) = (usize::midpoint(y0, y1) - top, 0.2 * peak(&rows), (0.1 * usual) as usize);
    let (first, last) = (follow(&rows, middle, false, limit, gap) + top, follow(&rows, middle, true, limit, gap) + top);
    let left = x0.saturating_sub(reach);
    let columns = profile(g, (first, last + 1), (left, (x1 + reach).min(g.w)), false);
    let (limit, gap) = (0.2 * peak(&columns[x0 - left..=x1 - left]), (0.3 * usual) as usize);
    let (from, to) = (follow(&columns, x0 - left, false, limit, gap) + left, follow(&columns, x1 - left, true, limit, gap) + left);
    // Same proportions as the detector's own boxes: white borders of a third of the text height.
    let pad = (0.33 * (last + 1 - first) as f64).max(0.15 * usual);
    Region { x0: (from as f64 - pad).max(0.0), x1: ((to + 1) as f64 + pad).min(g.w as f64), y0: (first as f64 - pad).max(0.0), y1: ((last + 1) as f64 + pad).min(g.h as f64) }
}

/// Is there ink just outside the left or right side of a box, that no other box covers? Table rules, which go on above and below
/// the line, and coloured bands do not count.
fn is_cut(g: &Gray, boxes: &[Region], i: usize, usual: f64) -> bool {
    let b = &boxes[i];
    let (quarter, high) = (b.height() / 4.0, g.h as f64);
    let rows = ((b.y0 + quarter) as usize, (b.y1 - quarter) as usize);
    let inside = profile(g, rows, (b.x0 as usize, (b.x1 as usize).min(g.w)), false);
    let (floor, peak) = inside.iter().fold((f64::INFINITY, 0.0), |(a, z), &v| (v.min(a), v.max(z)));
    let limit = floor + 0.4 * (peak - floor);
    let reach = 0.35 * usual;
    [((b.x0 - reach).max(0.0), b.x0), (b.x1, (b.x1 + reach).min(g.w as f64))].into_iter().any(|(from, to)| {
        let columns = (from as usize, to as usize);
        if columns.1 <= columns.0 + 2 || boxes.iter().enumerate().any(|(k, o)| k != i && overlap(o, &Region { x0: from, x1: to, ..*b })) {
            return false;
        }
        let band = |from: f64, to: f64| profile(g, (from.max(0.0) as usize, to.min(high) as usize), columns, false);
        let (line, above, below) = (band(b.y0 + quarter, b.y1 - quarter), band(b.y0 - quarter, b.y0 + quarter / 4.0), band(b.y1 - quarter / 4.0, b.y1 + quarter));
        line.iter().zip(above.iter().zip(&below)).filter(|(l, (a, z))| **l > limit && a.min(**z) < 0.5 * **l).count() >= 2
    })
}
