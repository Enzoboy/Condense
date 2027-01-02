//! Misst eine Textur, damit Condense Fehler melden kann, die man leicht übersieht.
//! Hier stehen nur Zahlen. Was davon ein Fehler ist, entscheidet die Oberfläche (ui/pruefung.js).

use crate::{Image, Pixels};
use rayon::prelude::*;
use serde::Serialize;

#[derive(Serialize, Debug, Clone, Default)]
pub struct Look {
    /// Je Kanal RGBA kleinster, größter und mittlerer Wert, 0 bis 255
    pub min: [f32; 4],
    pub max: [f32; 4],
    pub mean: [f32; 4],
    /// Anteil der Pixel, deren RGB-Werte fast gleich sind
    pub gray: f32,
    /// Anteil der Pixel, deren RGB-Werte eine Richtung mit Länge 1 sind
    pub unit: f32,
    /// Richtung des Grünkanals, wenn es eine Normal Map ist: 1 ist sicher OpenGL, -1 sicher DirectX, 0 unklar
    pub green: f32,
    /// Anteile sehr dunkler und sehr heller Pixel (sRGB unter 30, über 243)
    pub dark: f32,
    pub bright: f32,
    /// Größte Kante, die noch jedes Detail zeigt. 0: überall derselbe Wert
    pub need: usize,
    /// 16-Bit-Datei, die nur Werte mit 8 Bit enthält
    pub fake16: bool,
}

/// Größte Kante für den Test der Richtung. Kleiner gemittelt stört das Rauschen nicht.
const SMALL: usize = 1024;
/// Ein Pixel darf beim Verkleinern so weit abweichen (von 255), und so viele Pixel dürfen weiter abweichen
const SLACK: f32 = 2.0;
const SHARE: f64 = 0.001;

pub fn inspect(im: &Image) -> Look {
    let mut l = Look::default();
    let (w, h) = (im.w, im.h);
    #[derive(Clone)]
    struct Sum {
        min: [f32; 4],
        max: [f32; 4],
        sum: [f64; 4],
        gray: u64,
        unit: u64,
        dark: u64,
        bright: u64,
    }
    let zero = Sum { min: [255.0; 4], max: [0.0; 4], sum: [0.0; 4], gray: 0, unit: 0, dark: 0, bright: 0 };
    let s = (0..h)
        .into_par_iter()
        .fold(
            || (zero.clone(), vec![vec![0f32; w]; 4]),
            |(mut s, mut r), y| {
                for (c, r) in r.iter_mut().enumerate() {
                    im.row(y, c as u8, r);
                    for &v in r.iter() {
                        s.min[c] = s.min[c].min(v);
                        s.max[c] = s.max[c].max(v);
                        s.sum[c] += v as f64;
                    }
                }
                for x in 0..w {
                    let p = [r[0][x], r[1][x], r[2][x]];
                    let (lo, hi) = (p[0].min(p[1]).min(p[2]), p[0].max(p[1]).max(p[2]));
                    let n = p.map(|v| v / 127.5 - 1.0);
                    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
                    s.gray += (hi - lo <= 4.0) as u64;
                    s.unit += ((len - 1.0).abs() < 0.08 && n[2] > -0.02) as u64;
                    s.dark += (hi < 30.0) as u64;
                    s.bright += (lo > 243.0) as u64;
                }
                (s, r)
            },
        )
        .map(|(s, _)| s)
        .reduce(
            || zero.clone(),
            |a, b| Sum {
                min: std::array::from_fn(|c| a.min[c].min(b.min[c])),
                max: std::array::from_fn(|c| a.max[c].max(b.max[c])),
                sum: std::array::from_fn(|c| a.sum[c] + b.sum[c]),
                gray: a.gray + b.gray,
                unit: a.unit + b.unit,
                dark: a.dark + b.dark,
                bright: a.bright + b.bright,
            },
        );
    let n = (w * h) as f64;
    let part = |v: u64| (v as f64 / n) as f32;
    (l.min, l.max, l.mean) = (s.min, s.max, s.sum.map(|v| (v / n) as f32));
    (l.gray, l.unit, l.dark, l.bright) = (part(s.gray), part(s.unit), part(s.dark), part(s.bright));
    l.fake16 = matches!(&im.px, Pixels::U16(v) if v.par_iter().all(|v| v % 257 == 0));
    if l.unit > 0.9 && l.gray < 0.9 {
        l.green = green(im);
    }
    l.need = if (0..4).all(|c| l.max[c] - l.min[c] < 1.0) { 0 } else { need(im) };
    l
}

/// Mittelwerte von `k` mal `k` Pixeln eines Kanals
fn boxed(im: &Image, ch: u8, k: usize) -> (usize, usize, Vec<f32>) {
    let (w, h) = (im.w.div_ceil(k), im.h.div_ceil(k));
    let mut out = vec![0f32; w * h];
    out.par_chunks_mut(w).enumerate().for_each_init(
        || vec![0f32; im.w],
        |r, (y, o)| {
            let rows = (y * k)..((y + 1) * k).min(im.h);
            let n = rows.len() as f32;
            for sy in rows {
                im.row(sy, ch, r);
                for (o, c) in o.iter_mut().zip(r.chunks(k)) {
                    *o += c.iter().sum::<f32>() / (c.len() as f32 * n);
                }
            }
        },
    );
    (w, h, out)
}

/// Die Steigungen einer Normal Map gehören zu einer einzigen Höhe. Das gilt nur mit der richtigen Richtung von Grün:
/// Ändert sich die Steigung nach rechts beim Gehen nach unten, muss sich die nach unten beim Gehen nach rechts gleich ändern.
fn green(im: &Image) -> f32 {
    let k = im.w.max(im.h).div_ceil(SMALL);
    let (w, h, r) = boxed(im, 0, k);
    let (_, _, g) = boxed(im, 1, k);
    let (_, _, b) = boxed(im, 2, k);
    if w < 4 || h < 4 {
        return 0.0;
    }
    let slope = |a: &[f32], i: usize| (a[i] / 127.5 - 1.0) / (b[i] / 127.5 - 1.0).max(0.2);
    let (ab, aa, bb) = (1..h - 1)
        .into_par_iter()
        .map(|y| {
            let mut s = (0f64, 0f64, 0f64);
            for x in 1..w - 1 {
                let i = y * w + x;
                let p = -(slope(&r, i + w) - slope(&r, i - w)) as f64;
                let q = (slope(&g, i + 1) - slope(&g, i - 1)) as f64;
                s = (s.0 + p * q, s.1 + p * p, s.2 + q * q);
            }
            s
        })
        .reduce(|| (0.0, 0.0, 0.0), |a, b| (a.0 + b.0, a.1 + b.1, a.2 + b.2));
    // Fast flache Maps enthalten nur Rundungsfehler
    let few = ((w * h) as f64) * 1e-5;
    if aa < few || bb < few { 0.0 } else { (ab / (aa * bb).sqrt()) as f32 }
}

/// Verkleinert auf die Hälfte, ein Viertel und so weiter und vergrößert wieder. Solange das fast nichts ändert, fehlt kein Detail.
fn need(im: &Image) -> usize {
    let big = im.w.max(im.h);
    let mut best = big;
    let chans: Vec<u8> = match im.n { 1 => vec![0], 2 => vec![0, 3], 3 => vec![0, 1, 2], _ => vec![0, 1, 2, 3] };
    let mut k = 2;
    while big / k >= 64 && im.w % k == 0 && im.h % k == 0 {
        if chans.iter().any(|&c| lost(im, c, k)) {
            break;
        }
        best = big / k;
        k *= 2;
    }
    best
}

fn lost(im: &Image, ch: u8, k: usize) -> bool {
    let (w, h, s) = boxed(im, ch, k);
    let at = |i: usize, n: usize| {
        let p = ((i as f32 + 0.5) / k as f32 - 0.5).clamp(0.0, (n - 1) as f32);
        (p as usize, (p as usize + 1).min(n - 1), p.fract())
    };
    let cols: Vec<_> = (0..im.w).map(|x| at(x, w)).collect();
    let limit = (im.w as f64 * im.h as f64 * SHARE) as u64;
    // Glatt vergrößert oder in Blöcken: Beides kommt vor
    let (soft, hard) = (0..im.h)
        .into_par_iter()
        .fold(
            || (0u64, 0u64, vec![0f32; im.w]),
            |(mut soft, mut hard, mut r), y| {
                im.row(y, ch, &mut r);
                let (a, b, fy) = at(y, h);
                for (x, &(i, j, fx)) in cols.iter().enumerate() {
                    let mix = |y: usize| s[y * w + i] + (s[y * w + j] - s[y * w + i]) * fx;
                    let (top, bot) = (mix(a), mix(b));
                    soft += ((top + (bot - top) * fy - r[x]).abs() > SLACK) as u64;
                    hard += ((s[y / k * w + x / k] - r[x]).abs() > SLACK) as u64;
                }
                (soft, hard, r)
            },
        )
        .map(|(a, b, _)| (a, b))
        .reduce(|| (0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
    soft.min(hard) > limit
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgb(w: usize, h: usize, f: impl Fn(usize, usize) -> [u8; 3]) -> Image {
        Image { w, h, n: 3, px: Pixels::U8((0..h).flat_map(|y| (0..w).map(move |x| (x, y))).flat_map(|(x, y)| f(x, y)).collect()) }
    }
    /// Normal Map aus einer Höhe, `dx` dreht Grün
    fn normal(n: usize, dx: bool) -> Image {
        let t = |v: usize| v as f32 / n as f32 * 6.2832;
        let hgt = move |x: usize, y: usize| (t(x) * 9.0).sin() * (t(y) * 7.0).cos() * 3.0 + (t(x) * 23.0 + t(y) * 11.0).sin();
        rgb(n, n, |x, y| {
            let (a, b) = (hgt((x + 1) % n, y) - hgt((x + n - 1) % n, y), hgt(x, (y + 1) % n) - hgt(x, (y + n - 1) % n));
            let v = [-a / 2.0, if dx { -b } else { b } / 2.0, 1.0];
            let l = (v[0] * v[0] + v[1] * v[1] + 1.0f32).sqrt();
            v.map(|v| ((v / l + 1.0) * 127.5).round() as u8)
        })
    }
    fn noise(x: usize, y: usize) -> u8 {
        ((x * 7919 + y * 104729 + x * y * 31) % 251) as u8
    }

    #[test]
    fn richtung() {
        let (g, d) = (inspect(&normal(512, false)), inspect(&normal(512, true)));
        assert!(g.green > 0.9 && d.green < -0.9, "{} {}", g.green, d.green);
        assert!(g.unit > 0.99);
        assert_eq!(inspect(&rgb(64, 64, |_, _| [128, 128, 255])).green, 0.0);
        assert_eq!(inspect(&rgb(64, 64, |x, y| [noise(x, y); 3])).green, 0.0);
    }
    #[test]
    fn detail() {
        let hard = rgb(1024, 512, |x, y| [noise(x / 4, y / 4), 0, 9]);
        assert_eq!(inspect(&hard).need, 256);
        assert_eq!(inspect(&rgb(256, 256, |x, y| [noise(x, y); 3])).need, 256);
        assert_eq!(inspect(&rgb(512, 512, |_, _| [7; 3])).need, 0);
        // ein einziger feiner Strich bleibt ein Detail
        assert_eq!(inspect(&rgb(512, 512, |x, _| [if x == 100 { 200 } else { 20 }; 3])).need, 512);
    }
    #[test]
    fn zahlen() {
        let l = inspect(&rgb(64, 64, |x, _| if x < 16 { [10; 3] } else { [250; 3] }));
        assert_eq!((l.min[0], l.max[1], l.dark, l.bright, l.gray, l.max[3]), (10.0, 250.0, 0.25, 0.75, 1.0, 255.0));
        let deep = |f: fn(usize) -> u16| inspect(&Image { w: 64, h: 64, n: 1, px: Pixels::U16((0..4096).map(f).collect()) }).fake16;
        assert!(deep(|i| (i % 256) as u16 * 257) && !deep(|i| i as u16 * 16));
    }
}
