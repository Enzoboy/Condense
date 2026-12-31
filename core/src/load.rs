//! Bilder lesen, ohne die Werte zu verändern: kein Farbprofil, kein vormultipliziertes Alpha.

use image::{DynamicImage, ImageReader};
use std::path::Path;

#[derive(Clone, Debug, PartialEq)]
pub enum Pixels {
    U8(Vec<u8>),
    U16(Vec<u16>),
}

/// Ein gespeicherter Wert. Gerechnet wird immer mit 0 bis 255, 16 Bit nutzen die Nachkommastellen.
pub trait Sample: Copy + Default + PartialEq + Send + Sync {
    fn get(self) -> f32;
    fn of(v: f32) -> Self;
}
impl Sample for u8 {
    #[inline]
    fn get(self) -> f32 {
        self as f32
    }
    #[inline]
    fn of(v: f32) -> u8 {
        v.round() as u8
    }
}
impl Sample for u16 {
    #[inline]
    fn get(self) -> f32 {
        self as f32 / 257.0
    }
    #[inline]
    fn of(v: f32) -> u16 {
        (v * 257.0).round() as u16
    }
}

pub struct Image {
    pub w: usize,
    pub h: usize,
    /// Kanäle in der Datei: 1 Grau, 2 Grau und Alpha, 3 RGB, 4 RGBA
    pub n: usize,
    pub px: Pixels,
}

impl Image {
    pub fn bits(&self) -> u8 {
        if matches!(self.px, Pixels::U8(_)) { 8 } else { 16 }
    }
    pub fn has_alpha(&self) -> bool {
        self.n == 2 || self.n == 4
    }
    pub fn bytes(&self) -> usize {
        match &self.px {
            Pixels::U8(v) => v.len(),
            Pixels::U16(v) => v.len() * 2,
        }
    }
    /// Stelle des Kanals RGBA in den Pixeln der Datei. `None`: Alpha fehlt, also voll deckend.
    #[inline]
    fn at(&self, ch: u8) -> Option<usize> {
        match (self.n, ch) {
            (1, 3) | (3, 3) => None,
            (1, _) => Some(0),
            (2, 3) => Some(1),
            (2, _) => Some(0),
            (_, c) => Some(c as usize),
        }
    }
    /// Eine Zeile eines Kanals als 0 bis 255. 16-Bit-Quellen behalten ihre Zwischenwerte.
    pub fn row(&self, y: usize, ch: u8, out: &mut [f32]) {
        let Some(c) = self.at(ch) else { return out.fill(255.0) };
        let a = y * self.w * self.n;
        let b = a + self.w * self.n;
        match &self.px {
            Pixels::U8(v) => out.iter_mut().zip(v[a..b].chunks_exact(self.n)).for_each(|(o, p)| *o = p[c] as f32),
            Pixels::U16(v) => out.iter_mut().zip(v[a..b].chunks_exact(self.n)).for_each(|(o, p)| *o = p[c] as f32 / 257.0),
        }
    }
    /// Verkleinertes RGBA-Bild nur für die Anzeige
    pub fn preview(&self, max: usize) -> (usize, usize, Vec<u8>) {
        crate::measure::shrink(&self.rgba::<u8>(), self.w, self.h, max)
    }
    /// Alle vier Kanäle, fehlendes Alpha ist deckend
    pub fn rgba<T: Sample>(&self) -> Vec<T> {
        let mut rgba = vec![T::default(); self.w * self.h * 4];
        use rayon::prelude::*;
        rgba.par_chunks_mut(self.w * 4).enumerate().for_each(|(y, o)| {
            let mut r = vec![0f32; self.w];
            for c in 0..4 {
                self.row(y, c, &mut r);
                for x in 0..self.w {
                    o[x * 4 + c as usize] = T::of(r[x]);
                }
            }
        });
        rgba
    }
}

pub fn load(path: &Path) -> Result<Image, String> {
    let mut r = ImageReader::open(path)
        .map_err(|e| format!("Datei nicht lesbar: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("Datei nicht lesbar: {e}"))?;
    r.no_limits(); // 16K mit 16 Bit braucht mehr als die Vorgabe der Bibliothek
    from_dynamic(r.decode().map_err(|e| format!("Bild nicht lesbar: {e}"))?)
}

pub(crate) fn from_dynamic(d: DynamicImage) -> Result<Image, String> {
    let (w, h) = (d.width() as usize, d.height() as usize);
    if w == 0 || h == 0 {
        return Err("Das Bild ist leer.".into());
    }
    let (n, px) = match d {
        DynamicImage::ImageLuma8(b) => (1, Pixels::U8(b.into_raw())),
        DynamicImage::ImageLumaA8(b) => (2, Pixels::U8(b.into_raw())),
        DynamicImage::ImageRgb8(b) => (3, Pixels::U8(b.into_raw())),
        DynamicImage::ImageRgba8(b) => (4, Pixels::U8(b.into_raw())),
        DynamicImage::ImageLuma16(b) => (1, Pixels::U16(b.into_raw())),
        DynamicImage::ImageLumaA16(b) => (2, Pixels::U16(b.into_raw())),
        DynamicImage::ImageRgb16(b) => (3, Pixels::U16(b.into_raw())),
        DynamicImage::ImageRgba16(b) => (4, Pixels::U16(b.into_raw())),
        // Kommazahlen würden hier ohne Rückfrage auf 0 bis 1 beschnitten
        _ => return Err("Bilder mit Kommazahlen (32 Bit) kann Condense noch nicht lesen.".into()),
    };
    Ok(Image { w, h, n, px })
}
