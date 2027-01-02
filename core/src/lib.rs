//! Rechenkern von Condense. Er kennt keine Oberfläche und läuft auf Windows, Mac und Linux.
//!
//! Der Weg einer Ausgabe: `load` liest die Quellen, `pack` setzt die Kanäle zusammen und
//! verkleinert, `encode` speichert, `decode` liest die gespeicherten Bytes wieder und `measure`
//! vergleicht beide. So steht vor dem Export fest, was in der Datei wirklich ankommt.

pub mod encode;
pub mod inspect;
pub mod load;
pub mod measure;
pub mod pack;
pub mod write;

pub use encode::{decode, encode};
pub use inspect::{inspect, Look};
pub use load::{load, Image, Pixels, Sample};
pub use measure::{measure, Measure};
pub use pack::{pack, pack_part, Raster};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Color,
    Normal,
    Pack,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Png,
    Tiff,
    Tga,
    Webp,
    Jpg,
}

impl Format {
    pub fn ext(self) -> &'static str {
        match self {
            Format::Png => "png",
            Format::Tiff => "tiff",
            Format::Tga => "tga",
            Format::Webp => "webp",
            Format::Jpg => "jpg",
        }
    }
}

/// Richtung des Grünkanals einer Normal Map
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dir {
    Gl,
    Dx,
}

/// Ein Zielkanal: woher er kommt oder welchen festen Wert er hat
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Slot {
    /// Nummer der Quelle in der Liste, die `pack` bekommt
    pub src: Option<usize>,
    pub ch: u8,
    pub inv: bool,
    pub val: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Spec {
    pub kind: Kind,
    pub slots: [Slot; 4],
    /// Alpha wird gespeichert
    pub alpha: bool,
    pub fmt: Format,
    pub lossless: bool,
    pub q: u8,
    /// Größte Kante in Pixeln, 0 heißt Original
    pub max: u32,
    /// Grün umdrehen, weil Quelle und Ziel verschiedene Richtungen haben
    pub flip: bool,
    /// 16 speichert 16 Bit je Kanal, das können nur PNG und TIFF
    #[serde(default)]
    pub bits: u8,
}

impl Spec {
    pub fn lossy(&self) -> bool {
        self.fmt == Format::Jpg || (self.fmt == Format::Webp && !self.lossless)
    }
    pub fn deep(&self) -> bool {
        self.bits == 16 && matches!(self.fmt, Format::Png | Format::Tiff)
    }
    pub fn writes_alpha(&self) -> bool {
        self.alpha && self.fmt != Format::Jpg
    }
    /// Größte erlaubte Abweichung (99 % aller Pixel): Grad bei Normal Maps, sonst 0 bis 255
    pub fn limit(&self) -> f32 {
        match self.kind {
            Kind::Normal => 2.0,
            Kind::Pack => 8.0,
            Kind::Color => 12.0,
        }
    }
    /// Farbe darf der Nutzer stärker komprimieren, Zahlenwerte und Richtungen nicht
    pub fn held(&self, m: &Measure) -> bool {
        self.kind != Kind::Color && m.p99 > self.limit()
    }
}
