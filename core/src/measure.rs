//! Vergleich zwischen den berechneten Werten und dem, was in der Datei steht.

use crate::{Kind, Pixels, Raster, Sample};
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
fn error<T: Sample>(kind: Kind, alpha: bool, a: &[T], b: &[T]) -> f32 {
    if a == b {
        return 0.0;
    }
    if kind == Kind::Normal {
        let v = |p: &[T]| [p[0].get() - 127.5, p[1].get() - 127.5, p[2].get() - 127.5];
        let (p, q) = (v(a), v(b));
        let c = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        let dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        return (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt().atan2(dot).to_degrees();
    }
    (0..if alpha { 4 } else { 3 }).map(|c| (a[c].get() - b[c].get()).abs()).fold(0.0, f32::max)
}

/// Normal Maps: Winkel in Grad. Sonst: größter Unterschied je Pixel, 0 bis 255.
pub fn measure(kind: Kind, alpha: bool, a: &Raster, b: &Raster) -> Measure {
    match (&a.px, &b.px) {
        (Pixels::U8(p), Pixels::U8(q)) => compare(kind, alpha, a.w, p, q),
        (Pixels::U16(p), Pixels::U16(q)) => compare(kind, alpha, a.w, p, q),
        // Die Datei hat nicht die verlangte Tiefe, das darf nie als gut gelten
        _ => Measure { max: f32::INFINITY, mean: f32::INFINITY, p99: f32::INFINITY },
    }
}

fn compare<T: Sample>(kind: Kind, alpha: bool, w: usize, a: &[T], b: &[T]) -> Measure {
    const BINS: usize = 2551;
    let row = w * 4;
    let (hist, sum, max) = a
        .par_chunks(row)
        .zip(b.par_chunks(row))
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
    let n = (a.len() / 4) as u64;
    let need = (n * 99).div_ceil(100);
    let mut seen = 0;
    let p99 = hist.iter().position(|c| { seen += c; seen >= need }).unwrap_or(0) as f32 / 10.0;
    Measure { max, mean: (sum / n as f64) as f32, p99 }
}

/// Faktor, mit dem ein Bild in die Vorschau passt
/// Kantenlänge der Quadrate, die `shrink` zu einem Pixel mittelt
pub fn step(w: usize, h: usize, max: usize) -> usize {
    w.max(h).div_ceil(max).max(1)
}

/// Verkleinern für die Anzeige, mit 8 Bit. Bis `max` bleiben alle Pixel erhalten.
pub fn shrink<T: Sample>(px: &[T], w: usize, h: usize, max: usize) -> (usize, usize, Vec<u8>) {
    let k = step(w, h, max);
    if k == 1 {
        return (w, h, px.par_iter().map(|v| u8::of(v.get())).collect());
    }
    let (pw, ph) = (w.div_ceil(k), h.div_ceil(k));
    let mut out = vec![0u8; pw * ph * 4];
    out.par_chunks_mut(pw * 4).enumerate().for_each(|(y, o)| {
        for x in 0..pw {
            let mut s = [0f32; 4];
            let mut n = 0f32;
            for sy in y * k..((y + 1) * k).min(h) {
                for sx in x * k..((x + 1) * k).min(w) {
                    let i = (sy * w + sx) * 4;
                    (0..4).for_each(|c| s[c] += px[i + c].get());
                    n += 1.0;
                }
            }
            (0..4).for_each(|c| o[x * 4 + c] = u8::of(s[c] / n));
        }
    });
    (pw, ph, out)
}

/// Fehlerbild für die Anzeige. Beim Verkleinern zählt der größte Fehler, damit keiner verschwindet.
pub fn error_map(kind: Kind, alpha: bool, a: &Raster, b: &Raster, max: usize) -> Vec<f32> {
    match (&a.px, &b.px) {
        (Pixels::U8(p), Pixels::U8(q)) => errors(kind, alpha, (a.w, a.h), p, q, max),
        (Pixels::U16(p), Pixels::U16(q)) => errors(kind, alpha, (a.w, a.h), p, q, max),
        _ => vec![],
    }
}

fn errors<T: Sample>(kind: Kind, alpha: bool, (w, h): (usize, usize), a: &[T], b: &[T], max: usize) -> Vec<f32> {
    let k = step(w, h, max);
    let (pw, ph) = (w.div_ceil(k), h.div_ceil(k));
    let mut out = vec![0f32; pw * ph];
    out.par_chunks_mut(pw).enumerate().for_each(|(y, o)| {
        for sy in y * k..((y + 1) * k).min(h) {
            for sx in 0..w {
                let i = (sy * w + sx) * 4;
                o[sx / k] = o[sx / k].max(error(kind, alpha, &a[i..i + 4], &b[i..i + 4]));
            }
        }
    });
    out
}
