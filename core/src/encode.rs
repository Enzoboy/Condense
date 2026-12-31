//! Speichern und wieder lesen. PNG und TIFF können 16 Bit je Kanal, die anderen Formate 8. Die Werte bleiben, wie sie sind.

use crate::{load, Format, Image, Kind, Pixels, Raster, Spec};
use rayon::prelude::*;
use std::io::{Cursor, Write};

/// Bytes je Kanal in der Datei
fn wide(r: &Raster) -> usize {
    if matches!(r.px, Pixels::U16(_)) { 2 } else { 1 }
}

/// RGB ohne Alpha oder RGBA als Bytes. `big`: das hohe Byte zuerst, so will es PNG.
fn packed(r: &Raster, alpha: bool, big: bool) -> Vec<u8> {
    let n = if alpha { 4 } else { 3 };
    let mut out = vec![0u8; r.w * r.h * n * wide(r)];
    match &r.px {
        Pixels::U8(v) => out.par_chunks_mut(r.w * n).zip(v.par_chunks(r.w * 4)).for_each(|(o, p)| {
            o.chunks_exact_mut(n).zip(p.chunks_exact(4)).for_each(|(o, p)| o.copy_from_slice(&p[..n]))
        }),
        Pixels::U16(v) => out.par_chunks_mut(r.w * n * 2).zip(v.par_chunks(r.w * 4)).for_each(|(o, p)| {
            for (o, p) in o.chunks_exact_mut(n * 2).zip(p.chunks_exact(4)) {
                for (o, v) in o.chunks_exact_mut(2).zip(p) {
                    o.copy_from_slice(&if big { v.to_be_bytes() } else { v.to_le_bytes() });
                }
            }
        }),
    }
    out
}

pub fn encode(spec: &Spec, r: &Raster) -> Result<Vec<u8>, String> {
    let alpha = spec.writes_alpha();
    if spec.deep() != (wide(r) == 2) {
        return Err("Die Farbtiefe passt nicht zum Format.".into());
    }
    let px = packed(r, alpha, spec.fmt == Format::Png);
    match spec.fmt {
        Format::Png => png(spec, r, &px, alpha),
        Format::Tiff => tiff(r, &px, alpha),
        Format::Tga => tga(r, &px, alpha),
        Format::Jpg => jpg(spec, r, &px),
        Format::Webp => webp(spec, r, &px, alpha),
    }
}

/// Liest gespeicherte Bytes so, wie es ein anderes Programm tut
pub fn decode(fmt: Format, data: &[u8]) -> Result<Raster, String> {
    let f = match fmt {
        Format::Png => image::ImageFormat::Png,
        Format::Tiff => image::ImageFormat::Tiff,
        Format::Tga => image::ImageFormat::Tga,
        Format::Webp => image::ImageFormat::WebP,
        Format::Jpg => image::ImageFormat::Jpeg,
    };
    let mut rd = image::ImageReader::with_format(Cursor::new(data), f);
    rd.no_limits();
    let im: Image = load::from_dynamic(rd.decode().map_err(|e| format!("Prüfung fehlgeschlagen: {e}"))?)?;
    let px = if im.bits() == 16 { Pixels::U16(im.rgba()) } else { Pixels::U8(im.rgba()) };
    Ok(Raster { w: im.w, h: im.h, px })
}

/// Filter je Zeile: der mit der kleinsten Summe gewinnt, so rät es die PNG-Norm
fn filter(prev: Option<&[u8]>, cur: &[u8], n: usize, tmp: &mut [Vec<u8>; 5], out: &mut Vec<u8>) {
    let mut best = (u64::MAX, 0);
    for (f, t) in tmp.iter_mut().enumerate() {
        t.clear();
        t.extend((0..cur.len()).map(|i| {
            let a = if i >= n { cur[i - n] as i32 } else { 0 };
            let b = prev.map_or(0, |p| p[i] as i32);
            let c = if i >= n { prev.map_or(0, |p| p[i - n] as i32) } else { 0 };
            let guess = match f {
                0 => 0,
                1 => a,
                2 => b,
                3 => (a + b) / 2,
                _ => {
                    let (pa, pb, pc) = ((b - c).abs(), (a - c).abs(), (a + b - 2 * c).abs());
                    if pa <= pb && pa <= pc { a } else if pb <= pc { b } else { c }
                }
            };
            (cur[i] as i32 - guess) as u8
        }));
        let sum = t.iter().map(|v| (*v as i8).unsigned_abs() as u64).sum::<u64>();
        if sum < best.0 {
            best = (sum, f);
        }
    }
    out.push(best.1 as u8);
    out.extend_from_slice(&tmp[best.1]);
}

/// PNG in Streifen, die gleichzeitig gepackt werden. Zusammen ergeben sie einen normalen Datenstrom.
fn png(spec: &Spec, r: &Raster, px: &[u8], alpha: bool) -> Result<Vec<u8>, String> {
    use flate2::{Compress, Compression, FlushCompress};
    let n = if alpha { 4 } else { 3 } * wide(r);
    let line = r.w * n;
    let rows = (4 * 1024 * 1024 / line).clamp(16, 512);
    let count = r.h.div_ceil(rows);
    let strips: Vec<(Vec<u8>, u32, usize)> = (0..count)
        .into_par_iter()
        .map(|k| {
            let (y0, y1) = (k * rows, ((k + 1) * rows).min(r.h));
            let mut raw = Vec::with_capacity((y1 - y0) * (line + 1));
            let mut tmp: [Vec<u8>; 5] = Default::default();
            for y in y0..y1 {
                let prev = (y > 0).then(|| &px[(y - 1) * line..y * line]);
                filter(prev, &px[y * line..(y + 1) * line], n, &mut tmp, &mut raw);
            }
            let mut z = Compress::new(Compression::new(6), false);
            let mut out = Vec::with_capacity(raw.len() + raw.len() / 100 + 1024);
            let end = if k + 1 == count { FlushCompress::Finish } else { FlushCompress::Sync };
            loop {
                let room = out.capacity();
                z.compress_vec(&raw[z.total_in() as usize..], &mut out, end).map_err(|e| e.to_string())?;
                if z.total_in() as usize == raw.len() && out.len() < room {
                    break;
                }
                out.reserve(64 * 1024);
            }
            Ok((out, adler(&raw), raw.len()))
        })
        .collect::<Result<_, String>>()
        .map_err(|e| format!("PNG nicht speicherbar: {e}"))?;

    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut head = Vec::new();
    head.extend_from_slice(&(r.w as u32).to_be_bytes());
    head.extend_from_slice(&(r.h as u32).to_be_bytes());
    head.extend_from_slice(&[8 * wide(r) as u8, if alpha { 6 } else { 2 }, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &[&head]);
    if spec.kind == Kind::Color {
        chunk(&mut out, b"sRGB", &[&[0]]); // Zahlenwerte bekommen keine Farbangabe
    }
    let sum = strips.iter().fold(1, |s, (_, a, len)| adler_join(s, *a, *len)).to_be_bytes();
    for (k, (z, ..)) in strips.iter().enumerate() {
        let (first, last): (&[u8], &[u8]) = (if k == 0 { &[0x78, 0x9c] } else { &[] }, if k + 1 == count { &sum } else { &[] });
        chunk(&mut out, b"IDAT", &[first, z, last]);
    }
    chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

fn chunk(out: &mut Vec<u8>, name: &[u8; 4], parts: &[&[u8]]) {
    out.extend_from_slice(&(parts.iter().map(|p| p.len()).sum::<usize>() as u32).to_be_bytes());
    let mut crc = flate2::Crc::new();
    for p in std::iter::once(&name[..]).chain(parts.iter().copied()) {
        crc.update(p);
        out.extend_from_slice(p);
    }
    out.extend_from_slice(&crc.sum().to_be_bytes());
}

const ADLER: u32 = 65521;
fn adler(d: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for c in d.chunks(5552) {
        c.iter().for_each(|v| {
            a += *v as u32;
            b += a;
        });
        (a, b) = (a % ADLER, b % ADLER);
    }
    b << 16 | a
}
/// Prüfsumme zweier Teile hintereinander
fn adler_join(x: u32, y: u32, len: usize) -> u32 {
    let (a1, b1, a2, b2, m) = ((x & 0xffff) as u64, (x >> 16) as u64, (y & 0xffff) as u64, (y >> 16) as u64, ADLER as u64);
    let a = (a1 + a2 + m - 1) % m;
    let b = (b1 + b2 + (len as u64 % m) * (a1 + m - 1)) % m;
    (b as u32) << 16 | a as u32
}

fn jpg(spec: &Spec, r: &Raster, px: &[u8]) -> Result<Vec<u8>, String> {
    if r.w.max(r.h) > 65535 {
        return Err("JPG geht nur bis 65535 Pixel.".into());
    }
    let mut out = Vec::new();
    let mut e = jpeg_encoder::Encoder::new(&mut out, spec.q.clamp(1, 100));
    e.set_sampling_factor(jpeg_encoder::SamplingFactor::F_1_1); // 4:4:4, sonst verliert Farbe die halbe Auflösung
    e.set_optimized_huffman_tables(true);
    e.encode(px, r.w as u16, r.h as u16, jpeg_encoder::ColorType::Rgb).map_err(|e| format!("JPG nicht speicherbar: {e}"))?;
    Ok(out)
}

fn tga(r: &Raster, px: &[u8], alpha: bool) -> Result<Vec<u8>, String> {
    if r.w.max(r.h) > 65535 {
        return Err("TGA geht nur bis 65535 Pixel.".into());
    }
    let n = if alpha { 4 } else { 3 };
    let (w, h) = ((r.w as u16).to_le_bytes(), (r.h as u16).to_le_bytes());
    // Unkomprimiert, oben links beginnend
    let mut out = vec![0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w[0], w[1], h[0], h[1], n as u8 * 8, 0x20 | if alpha { 8 } else { 0 }];
    out.reserve(px.len());
    for p in px.chunks_exact(n) {
        out.extend_from_slice(&[p[2], p[1], p[0]]);
        if alpha {
            out.push(p[3]);
        }
    }
    Ok(out)
}

/// TIFF mit Deflate und Zeilenprädiktor. Alpha ist als eigenständiger Kanal markiert, nicht vormultipliziert.
fn tiff(r: &Raster, px: &[u8], alpha: bool) -> Result<Vec<u8>, String> {
    let n = if alpha { 4 } else { 3 };
    let deep = wide(r) == 2;
    let line = r.w * n * wide(r);
    let rows = 256.min(r.h); // Streifen lassen sich gleichzeitig packen
    let strips: Vec<Vec<u8>> = px
        .par_chunks(line * rows)
        .map(|s| {
            let mut d = s.to_vec();
            for l in d.chunks_exact_mut(line) {
                if deep {
                    // Der Unterschied zählt je Wert, nicht je Byte
                    let at = |l: &[u8], i: usize| u16::from_le_bytes([l[i * 2], l[i * 2 + 1]]);
                    for i in (n..line / 2).rev() {
                        let v = at(l, i).wrapping_sub(at(l, i - n));
                        l[i * 2..i * 2 + 2].copy_from_slice(&v.to_le_bytes());
                    }
                } else {
                    for i in (n..line).rev() {
                        l[i] = l[i].wrapping_sub(l[i - n]);
                    }
                }
            }
            let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(6));
            z.write_all(&d)?;
            z.finish()
        })
        .collect::<std::io::Result<_>>()
        .map_err(|e| format!("TIFF nicht speicherbar: {e}"))?;
    let total: usize = strips.iter().map(|s| s.len() + 1).sum();
    if total > u32::MAX as usize - 1_000_000 {
        return Err("Die TIFF-Datei wäre größer als 4 GB.".into());
    }
    let mut out = vec![b'I', b'I', 42, 0, 0, 0, 0, 0];
    let mut at = Vec::new();
    for s in &strips {
        at.push(out.len() as u32);
        out.extend_from_slice(s);
        if out.len() % 2 == 1 {
            out.push(0);
        }
    }
    let shorts = |out: &mut Vec<u8>, v: &[u16]| { let p = out.len() as u32; v.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())); p };
    let longs = |out: &mut Vec<u8>, v: &[u32]| { if v.len() == 1 { return v[0]; } let p = out.len() as u32; v.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())); p };
    let bits = shorts(&mut out, &[8 * wide(r) as u16; 4][..n]);
    let count = strips.len() as u32;
    let offs = longs(&mut out, &at);
    let lens = longs(&mut out, &strips.iter().map(|s| s.len() as u32).collect::<Vec<_>>());
    const S: u16 = 3;
    const L: u16 = 4;
    let mut tags: Vec<(u16, u16, u32, u32)> = vec![
        (256, L, 1, r.w as u32),
        (257, L, 1, r.h as u32),
        (258, S, n as u32, bits),
        (259, S, 1, 8),
        (262, S, 1, 2),
        (273, L, count, offs),
        (277, S, 1, n as u32),
        (278, L, 1, rows as u32),
        (279, L, count, lens),
        (284, S, 1, 1),
        (317, S, 1, 2),
    ];
    if alpha {
        tags.push((338, S, 1, 2));
    }
    let ifd = out.len() as u32;
    out[4..8].copy_from_slice(&ifd.to_le_bytes());
    out.extend_from_slice(&(tags.len() as u16).to_le_bytes());
    for (t, k, c, v) in tags {
        out.extend_from_slice(&t.to_le_bytes());
        out.extend_from_slice(&k.to_le_bytes());
        out.extend_from_slice(&c.to_le_bytes());
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&[0; 4]);
    Ok(out)
}

fn webp(spec: &Spec, r: &Raster, px: &[u8], alpha: bool) -> Result<Vec<u8>, String> {
    use libwebp_sys as w;
    if r.w.max(r.h) > 16383 {
        return Err("WebP geht nur bis 16383 Pixel. Nimm PNG oder TIFF.".into());
    }
    let n = if alpha { 4 } else { 3 };
    // Sicher: `px` hat genau w * h * n Bytes, und beide Strukturen legt die Bibliothek selbst an und frei.
    unsafe {
        let mut c: w::WebPConfig = std::mem::zeroed();
        if w::WebPConfigInitInternal(&mut c, w::WebPPreset::WEBP_PRESET_DEFAULT, spec.q as f32, w::WEBP_ENCODER_ABI_VERSION as _) == 0 {
            return Err("WebP ist nicht verfügbar.".into());
        }
        c.thread_level = 1;
        c.alpha_quality = 100;
        if spec.lossless {
            c.lossless = 1;
            c.exact = 1; // Farbe unter durchsichtigen Pixeln bleibt erhalten
            c.quality = 60.0;
            c.method = 3;
        } else {
            c.use_sharp_yuv = 1;
            c.exact = 1;
        }
        let mut p: w::WebPPicture = std::mem::zeroed();
        if w::WebPPictureInitInternal(&mut p, w::WEBP_ENCODER_ABI_VERSION as _) == 0 {
            return Err("WebP ist nicht verfügbar.".into());
        }
        (p.width, p.height, p.use_argb) = (r.w as _, r.h as _, 1);
        let mut m: w::WebPMemoryWriter = std::mem::zeroed();
        w::WebPMemoryWriterInit(&mut m);
        p.writer = Some(w::WebPMemoryWrite);
        p.custom_ptr = &mut m as *mut _ as *mut _;
        let stride = (r.w * n) as _;
        let ok = if alpha { w::WebPPictureImportRGBA(&mut p, px.as_ptr(), stride) } else { w::WebPPictureImportRGB(&mut p, px.as_ptr(), stride) } != 0
            && w::WebPEncode(&c, &mut p) != 0;
        let out = if ok { Ok(std::slice::from_raw_parts(m.mem, m.size).to_vec()) } else { Err(format!("WebP nicht speicherbar: {:?}", p.error_code)) };
        w::WebPPictureFree(&mut p);
        w::WebPMemoryWriterClear(&mut m);
        out
    }
}
