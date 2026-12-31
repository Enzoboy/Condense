//! Speichern und wieder lesen. Alle Formate schreiben 8 Bit je Kanal, ohne die Werte anzutasten.

use crate::{load, Format, Image, Kind, Raster, Spec};
use rayon::prelude::*;
use std::io::{Cursor, Write};

/// RGB ohne Alpha oder RGBA, je nach Ausgabe
fn packed(r: &Raster, alpha: bool) -> Vec<u8> {
    if alpha {
        return r.px.clone();
    }
    let mut out = vec![0u8; r.w * r.h * 3];
    out.par_chunks_mut(r.w * 3).zip(r.px.par_chunks(r.w * 4)).for_each(|(o, p)| {
        o.chunks_exact_mut(3).zip(p.chunks_exact(4)).for_each(|(o, p)| o.copy_from_slice(&p[..3]))
    });
    out
}

pub fn encode(spec: &Spec, r: &Raster) -> Result<Vec<u8>, String> {
    let alpha = spec.writes_alpha();
    let px = packed(r, alpha);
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
    let (w, h, px) = im.preview(usize::MAX);
    Ok(Raster { w, h, px })
}

fn png(spec: &Spec, r: &Raster, px: &[u8], alpha: bool) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, r.w as u32, r.h as u32);
    e.set_color(if alpha { png::ColorType::Rgba } else { png::ColorType::Rgb });
    e.set_depth(png::BitDepth::Eight);
    e.set_compression(png::Compression::Balanced);
    e.set_filter(png::Filter::Adaptive);
    if spec.kind == Kind::Color {
        e.set_source_srgb(png::SrgbRenderingIntent::Perceptual); // Zahlenwerte bekommen keine Farbangabe
    }
    let fail = |e: png::EncodingError| format!("PNG nicht speicherbar: {e}");
    let mut w = e.write_header().map_err(fail)?;
    w.write_image_data(px).map_err(fail)?;
    w.finish().map_err(fail)?;
    Ok(out)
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
    let line = r.w * n;
    let rows = 256.min(r.h); // Streifen lassen sich gleichzeitig packen
    let strips: Vec<Vec<u8>> = px
        .par_chunks(line * rows)
        .map(|s| {
            let mut d = s.to_vec();
            for l in d.chunks_exact_mut(line) {
                for i in (n..line).rev() {
                    l[i] = l[i].wrapping_sub(l[i - n]);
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
    let bits = shorts(&mut out, &[8, 8, 8, 8][..n]);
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
