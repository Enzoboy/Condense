//! Vergleich zwischen den berechneten Werten und dem, was in der Datei steht.

use crate::{Kind, Raster};
use rayon::prelude::*;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Measure {
    pub max: f32,
    pub mean: f32,
    /// 99 % aller Pixel weichen höchstens so weit ab
    pub p99: f32,
}

#[inline]
fn error(kind: Kind, alpha: bool, a: &[u8], b: &[u8]) -> f32 {
    if a == b {
        return 0.0;
    }
    if kind == Kind::Normal {
        let v = |p: &[u8]| [p[0] as f32 - 127.5, p[1] as f32 - 127.5, p[2] as f32 - 127.5];
        let (p, q) = (v(a), v(b));
        let c = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        let dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        return (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt().atan2(dot).to_degrees();
    }
    (0..if alpha { 4 } else { 3 }).map(|c| a[c].abs_diff(b[c])).max().unwrap_or(0) as f32
}

/// Normal Maps: Winkel in Grad. Sonst: größter Unterschied je Pixel, 0 bis 255.
pub fn measure(kind: Kind, alpha: bool, a: &Raster, b: &Raster) -> Measure {
    const BINS: usize = 2551;
    let row = a.w * 4;
    let (hist, sum, max) = a
        .px
        .par_chunks(row)
        .zip(b.px.par_chunks(row))
        .fold(
            || (vec![0u64; BINS], 0f64, 0f32),
            |(mut h, mut s, mut m), (p, q)| {
                for (p, q) in p.chunks_exact(4).zip(q.chunks_exact(4)) {
                    let e = error(kind, alpha, p, q);
                    h[((e * 10.0).round() as usize).min(BINS - 1)] += 1;
                    s += e as f64;
                    m = m.max(e);
                }
                (h, s, m)
            },
        )
        .reduce(
            || (vec![0u64; BINS], 0f64, 0f32),
            |(mut h, s, m), (h2, s2, m2)| {
                h.iter_mut().zip(h2).for_each(|(a, b)| *a += b);
                (h, s + s2, m.max(m2))
            },
        );
    let n = (a.w * a.h) as u64;
    let need = (n * 99).div_ceil(100);
    let mut seen = 0;
    let p99 = hist.iter().position(|c| { seen += c; seen >= need }).unwrap_or(0) as f32 / 10.0;
    Measure { max, mean: (sum / n as f64) as f32, p99 }
}

/// Faktor, mit dem ein Bild in die Vorschau passt
fn step(w: usize, h: usize, max: usize) -> usize {
    w.max(h).div_ceil(max).max(1)
}

/// Verkleinern für die Anzeige. Bis `max` bleiben alle Pixel unverändert.
pub fn shrink(px: &[u8], w: usize, h: usize, max: usize) -> (usize, usize, Vec<u8>) {
    let k = step(w, h, max);
    if k == 1 {
        return (w, h, px.to_vec());
    }
    let (pw, ph) = (w.div_ceil(k), h.div_ceil(k));
    let mut out = vec![0u8; pw * ph * 4];
    out.par_chunks_mut(pw * 4).enumerate().for_each(|(y, o)| {
        for x in 0..pw {
            let mut s = [0u32; 4];
            let mut n = 0;
            for sy in y * k..((y + 1) * k).min(h) {
                for sx in x * k..((x + 1) * k).min(w) {
                    let i = (sy * w + sx) * 4;
                    (0..4).for_each(|c| s[c] += px[i + c] as u32);
                    n += 1;
                }
            }
            (0..4).for_each(|c| o[x * 4 + c] = ((s[c] + n / 2) / n) as u8);
        }
    });
    (pw, ph, out)
}

/// Fehlerbild für die Anzeige. Beim Verkleinern zählt der größte Fehler, damit keiner verschwindet.
pub fn error_map(kind: Kind, alpha: bool, a: &Raster, b: &Raster, max: usize) -> Vec<f32> {
    let k = step(a.w, a.h, max);
    let (pw, ph) = (a.w.div_ceil(k), a.h.div_ceil(k));
    let mut out = vec![0f32; pw * ph];
    out.par_chunks_mut(pw).enumerate().for_each(|(y, o)| {
        for sy in y * k..((y + 1) * k).min(a.h) {
            for sx in 0..a.w {
                let i = (sy * a.w + sx) * 4;
                o[sx / k] = o[sx / k].max(error(kind, alpha, &a.px[i..i + 4], &b.px[i..i + 4]));
            }
        }
    });
    out
}
