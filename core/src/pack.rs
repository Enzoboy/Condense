//! Kanäle zusammensetzen und verkleinern, Zeile für Zeile. So passen auch 16K-Texturen in den Speicher.

use crate::{Image, Kind, Pixels, Sample, Spec};
use rayon::prelude::*;
use std::sync::OnceLock;

pub struct Raster {
    pub w: usize,
    pub h: usize,
    /// RGBA mit 8 oder 16 Bit
    pub px: Pixels,
}

impl Raster {
    /// Werte mit 8 Bit für die Anzeige, höchstens `max` Pixel lang
    pub fn view(&self, max: usize) -> (usize, usize, Vec<u8>) {
        match &self.px {
            Pixels::U8(v) => crate::measure::shrink(v, self.w, self.h, max),
            Pixels::U16(v) => crate::measure::shrink(v, self.w, self.h, max),
        }
    }
    pub fn part(&self, (x, y, w, h): (usize, usize, usize, usize)) -> Raster {
        fn cut<T: Sample>(v: &[T], line: usize, (x, y, w, h): (usize, usize, usize, usize)) -> Vec<T> {
            (y..y + h).flat_map(|r| &v[(r * line + x) * 4..(r * line + x + w) * 4]).copied().collect()
        }
        let a = (x, y, w, h);
        Raster { w, h, px: match &self.px { Pixels::U8(v) => Pixels::U8(cut(v, self.w, a)), Pixels::U16(v) => Pixels::U16(cut(v, self.w, a)) } }
    }
}

pub(crate) fn to_linear(v: f32) -> f32 {
    static LUT: OnceLock<Vec<f32>> = OnceLock::new();
    let f = |c: f32| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
    let lut = LUT.get_or_init(|| (0..256).map(|i| f(i as f32 / 255.0)).collect());
    if v.fract() == 0.0 { lut[v as usize] } else { f(v / 255.0) }
}
fn to_srgb(l: f32) -> f32 {
    255.0 * if l <= 0.0031308 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 }
}

/// Eine Zeile eines Zielkanals in der Größe der größten Quelle
struct Source<'a> {
    im: &'a Image,
    ch: u8,
    inv: bool,
    c: usize,
}

impl Source<'_> {
    fn row(&self, y: usize, w0: usize, h0: usize, a: &mut Vec<f32>, b: &mut Vec<f32>, out: &mut [f32]) {
        let im = self.im;
        a.resize(im.w, 0.0);
        let put = |x: usize, v: f32, out: &mut [f32]| out[x * 4 + self.c] = if self.inv { 255.0 - v } else { v };
        if im.w == w0 && im.h == h0 {
            im.row(y, self.ch, a);
            for x in 0..w0 {
                put(x, a[x], out);
            }
            return;
        }
        // Kleinere Quelle: zwischen den Pixeln mitteln
        let near = |i: usize, n: usize, m: usize| {
            let p = ((i as f32 + 0.5) * m as f32 / n as f32 - 0.5).clamp(0.0, (m - 1) as f32);
            (p as usize, (p as usize + 1).min(m - 1), p.fract())
        };
        let (r0, r1, fy) = near(y, h0, im.h);
        b.resize(im.w, 0.0);
        im.row(r0, self.ch, a);
        im.row(r1, self.ch, b);
        for x in 0..w0 {
            let (i, j, fx) = near(x, w0, im.w);
            let top = a[i] + (a[j] - a[i]) * fx;
            let bot = b[i] + (b[j] - b[i]) * fx;
            put(x, top + (bot - top) * fy, out);
        }
    }
}

/// Anteile der Quellpixel an einem Zielpixel (Flächenmittel)
fn span(i: usize, n: usize, from: usize) -> impl Iterator<Item = (usize, f32)> {
    let (a, b) = (i as f64 * from as f64 / n as f64, (i + 1) as f64 * from as f64 / n as f64);
    let last = ((b - 1e-6).floor() as usize).min(from - 1);
    (a.floor() as usize..=last).map(move |q| (q, ((b.min(q as f64 + 1.0) - a.max(q as f64)) / (b - a)) as f32))
}

/// Größe der Ausgabe. Condense vergrößert nie.
pub fn size(spec: &Spec, src: &[&Image]) -> ((usize, usize), (usize, usize)) {
    let used = spec.slots.iter().filter_map(|s| s.src).map(|i| src[i]).max_by_key(|im| im.w);
    let (w0, h0) = used.map_or((512, 512), |im| (im.w, im.h));
    let (big, max) = (w0.max(h0), spec.max as usize);
    if max == 0 || max >= big {
        return ((w0, h0), (w0, h0));
    }
    let k = |v: usize| ((v * max) as f64 / big as f64).round().max(1.0) as usize;
    ((w0, h0), (k(w0), k(h0)))
}

pub fn pack(spec: &Spec, src: &[&Image]) -> Raster {
    let (_, (w, h)) = size(spec, src);
    let px = if spec.deep() { Pixels::U16(rows(spec, src, 0, h)) } else { Pixels::U8(rows(spec, src, 0, h)) };
    Raster { w, h, px }
}

/// Nur ein Ausschnitt der Ausgabe, mit genau denselben Werten wie in `pack`. Er muss in der Ausgabe liegen.
pub fn pack_part(spec: &Spec, src: &[&Image], (x, y, w, h): (usize, usize, usize, usize)) -> Raster {
    let (_, (full, _)) = size(spec, src);
    let px = if spec.deep() { Pixels::U16(rows(spec, src, y, h)) } else { Pixels::U8(rows(spec, src, y, h)) };
    Raster { w: full, h, px }.part((x, 0, w, h))
}

/// Rechnet `count` Zeilen der Ausgabe ab `first`
fn rows<T: Sample>(spec: &Spec, src: &[&Image], first: usize, count: usize) -> Vec<T> {
    let ((w0, h0), (w, h)) = size(spec, src);
    let sources: Vec<Source> = spec
        .slots
        .iter()
        .enumerate()
        .filter_map(|(c, s)| s.src.map(|i| Source { im: src[i], ch: s.ch, inv: s.inv ^ (spec.flip && c == 1), c }))
        .collect();
    let fixed: [f32; 4] = std::array::from_fn(|c| spec.slots[c].val);
    let color = spec.kind == Kind::Color;
    let same = w == w0 && h == h0;
    let spans: Vec<Vec<(usize, f32)>> = if same { vec![] } else { (0..w).map(|x| span(x, w, w0).collect()) .collect() };

    let mut px = vec![T::default(); w * count * 4];
    px.par_chunks_mut(w * 4).enumerate().for_each_init(
        || (vec![0f32; w0 * 4], vec![0f32; w * 4], Vec::new(), Vec::new()),
        |(row, sum, a, b), (y, out)| {
            let y = y + first;
            row.chunks_exact_mut(4).for_each(|p| p.copy_from_slice(&fixed));
            if same {
                sources.iter().for_each(|s| s.row(y, w0, h0, a, b, row));
                out.iter_mut().zip(row.iter()).for_each(|(o, v)| *o = T::of(*v));
                return;
            }
            sum.fill(0.0);
            for (sy, gy) in span(y, h, h0) {
                sources.iter().for_each(|s| s.row(sy, w0, h0, a, b, row));
                if color {
                    // Farben in linearem Licht mitteln, sonst werden helle Kanten zu dunkel
                    row.chunks_exact_mut(4).for_each(|p| p[..3].iter_mut().for_each(|v| *v = to_linear(*v)));
                }
                for (x, list) in spans.iter().enumerate() {
                    for &(sx, gx) in list {
                        for c in 0..4 {
                            sum[x * 4 + c] += row[sx * 4 + c] * gx * gy;
                        }
                    }
                }
                if color {
                    row.chunks_exact_mut(4).for_each(|p| p.copy_from_slice(&fixed));
                }
            }
            for (o, p) in out.chunks_exact_mut(4).zip(sum.chunks_exact(4)) {
                let v = match spec.kind {
                    Kind::Color => [to_srgb(p[0]), to_srgb(p[1]), to_srgb(p[2])],
                    Kind::Pack => [p[0], p[1], p[2]],
                    Kind::Normal => {
                        // Der Mittelwert mehrerer Richtungen ist kürzer als 1
                        let n = [p[0] / 127.5 - 1.0, p[1] / 127.5 - 1.0, p[2] / 127.5 - 1.0];
                        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
                        if l < 1e-4 { [127.5, 127.5, 255.0] } else { n.map(|v| (v / l + 1.0) * 127.5) }
                    }
                };
                for c in 0..3 {
                    o[c] = T::of(v[c]);
                }
                o[3] = T::of(p[3]);
            }
        },
    );
    px
}
