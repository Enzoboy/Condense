use condense_core::*;
use std::path::Path;

fn noise(w: usize, h: usize, n: usize, seed: u32) -> Image {
    let mut s = seed | 1;
    let px = (0..w * h * n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; (s >> 8) as u8 }).collect();
    Image { w, h, n, px: Pixels::U8(px) }
}
/// Weiche Hügel als Normal Map, OpenGL
fn bumps(n: usize) -> Image {
    let mut px = Vec::new();
    for y in 0..n {
        for x in 0..n {
            let v = [(x as f32 * 0.21).sin() * 0.6, (y as f32 * 0.17).cos() * 0.5, 1.0f32];
            let l = v.iter().map(|a| a * a).sum::<f32>().sqrt();
            v.iter().for_each(|a| px.push(((a / l + 1.0) * 127.5).round() as u8));
        }
    }
    Image { w: n, h: n, n: 3, px: Pixels::U8(px) }
}
fn slot(src: usize, ch: u8) -> Slot { Slot { src: Some(src), ch, inv: false, val: 0.0 } }
fn fixed(val: f32) -> Slot { Slot { src: None, ch: 0, inv: false, val } }
fn spec(kind: Kind, slots: [Slot; 4]) -> Spec {
    Spec { kind, slots, alpha: false, fmt: Format::Png, lossless: true, q: 90, max: 0, flip: false, bits: 8 }
}
fn rgb(kind: Kind) -> Spec { spec(kind, [slot(0, 0), slot(0, 1), slot(0, 2), fixed(255.0)]) }
fn u8s(i: &Image) -> &[u8] { b(&i.px) }
fn b(p: &Pixels) -> &[u8] { match p { Pixels::U8(v) => v, _ => panic!() } }
fn w16(p: &Pixels) -> &[u16] { match p { Pixels::U16(v) => v, _ => panic!() } }

#[test]
fn orm_legt_jede_quelle_auf_ihren_kanal() {
    let (ao, ro, me) = (noise(64, 48, 1, 1), noise(64, 48, 3, 2), noise(64, 48, 4, 3));
    let r = pack(&spec(Kind::Pack, [slot(0, 0), slot(1, 0), slot(2, 0), fixed(255.0)]), &[&ao, &ro, &me]);
    for i in 0..64 * 48 {
        assert_eq!(b(&r.px)[i * 4..i * 4 + 4], [u8s(&ao)[i], u8s(&ro)[i * 3], u8s(&me)[i * 4], 255]);
    }
}

#[test]
fn umkehren_macht_aus_gloss_roughness() {
    let g = noise(32, 32, 1, 5);
    let mut s = rgb(Kind::Pack);
    s.slots[1] = Slot { src: Some(0), ch: 0, inv: true, val: 0.0 };
    let r = pack(&s, &[&g]);
    assert!((0..1024).all(|i| b(&r.px)[i * 4 + 1] == 255 - u8s(&g)[i] && b(&r.px)[i * 4] == u8s(&g)[i]));
}

#[test]
fn directx_dreht_nur_gruen_und_zweimal_ist_das_original() {
    let n = bumps(64);
    let mut s = rgb(Kind::Normal);
    s.flip = true;
    let r = pack(&s, &[&n]);
    assert!((0..64 * 64).all(|i| b(&r.px)[i * 4] == u8s(&n)[i * 3] && b(&r.px)[i * 4 + 1] == 255 - u8s(&n)[i * 3 + 1] && b(&r.px)[i * 4 + 2] == u8s(&n)[i * 3 + 2]));
    let back = Image { w: 64, h: 64, n: 4, px: r.px };
    let r = pack(&s, &[&back]);
    assert!((0..64 * 64).all(|i| b(&r.px)[i * 4..i * 4 + 3] == u8s(&n)[i * 3..i * 3 + 3]));
}

#[test]
fn verlustfreie_formate_sind_bitgenau() {
    let im = noise(131, 301, 4, 9); // ungerade Größe, mehrere TIFF-Streifen, Farbe unter Alpha 0
    for alpha in [false, true] {
        for fmt in [Format::Png, Format::Tiff, Format::Tga, Format::Webp] {
            for kind in [Kind::Color, Kind::Pack] {
                let s = Spec { fmt, alpha, ..spec(kind, [slot(0, 0), slot(0, 1), slot(0, 2), if alpha { slot(0, 3) } else { fixed(255.0) }]) };
                let r = pack(&s, &[&im]);
                let d = decode(fmt, &encode(&s, &r).unwrap()).unwrap();
                assert!((d.w, d.h) == (131, 301) && d.px == r.px, "{fmt:?} alpha {alpha}");
            }
        }
    }
}

#[test]
fn verkleinerte_normal_map_behaelt_laenge_eins() {
    let n = bumps(256);
    let r = pack(&Spec { max: 64, ..rgb(Kind::Normal) }, &[&n]);
    assert_eq!((r.w, r.h), (64, 64));
    for p in b(&r.px).chunks_exact(4) {
        let l = p[..3].iter().map(|v| (*v as f32 / 127.5 - 1.0).powi(2)).sum::<f32>().sqrt();
        assert!((l - 1.0).abs() < 0.012, "{l}");
    }
}

#[test]
fn farbe_wird_in_linearem_licht_verkleinert() {
    // Schachbrett aus Schwarz und Weiß: halbe Lichtmenge ist sRGB 188, nicht 128
    let px = (0..64 * 64).map(|i| if (i % 64 + i / 64) % 2 == 0 { 255 } else { 0 }).collect();
    let im = Image { w: 64, h: 64, n: 1, px: Pixels::U8(px) };
    let go = |k| b(&pack(&Spec { max: 32, ..rgb(k) }, &[&im]).px)[0];
    assert_eq!((go(Kind::Color), go(Kind::Pack)), (188, 128));
}

#[test]
fn condense_vergroessert_nie_und_gleicht_groessen_an() {
    let (big, small) = (noise(128, 64, 1, 1), Image { w: 32, h: 16, n: 1, px: Pixels::U8(vec![77; 512]) });
    let s = Spec { max: 4096, ..spec(Kind::Pack, [slot(0, 0), slot(1, 0), fixed(9.0), fixed(255.0)]) };
    let r = pack(&s, &[&big, &small]);
    assert_eq!((r.w, r.h), (128, 64));
    assert!(b(&r.px).chunks_exact(4).all(|p| p[1] == 77 && p[2] == 9));
}

#[test]
fn sechzehn_bit_wird_gerundet_nicht_abgeschnitten() {
    let im = Image { w: 3, h: 1, n: 1, px: Pixels::U16(vec![0, 32896 + 200, 65535]) };
    let r = pack(&rgb(Kind::Pack), &[&im]);
    assert_eq!((b(&r.px)[0], b(&r.px)[4], b(&r.px)[8]), (0, 129, 255));
}

#[test]
fn jpg_haelt_normal_und_orm_zurueck_aber_nicht_farbe() {
    let im = noise(128, 128, 3, 4);
    for (kind, held) in [(Kind::Normal, true), (Kind::Pack, true), (Kind::Color, false)] {
        let s = Spec { fmt: Format::Jpg, lossless: false, q: 60, ..rgb(kind) };
        let r = pack(&s, &[&im]);
        let m = measure(kind, false, &r, &decode(Format::Jpg, &encode(&s, &r).unwrap()).unwrap());
        assert!(m.p99 > 0.0 && m.max >= m.p99 && s.held(&m) == held, "{kind:?} {m:?}");
    }
}

#[test]
fn winkel_wird_in_grad_gemessen() {
    let a = Raster { w: 1, h: 1, px: Pixels::U8(vec![128, 128, 255, 255]) };
    let b = Raster { w: 1, h: 1, px: Pixels::U8(vec![255, 128, 128, 255]) };
    assert!((measure(Kind::Normal, false, &a, &b).max - 90.0).abs() < 0.6);
}

#[test]
fn webp_sagt_seine_grenze() {
    let s = Spec { fmt: Format::Webp, ..rgb(Kind::Color) };
    assert!(encode(&s, &Raster { w: 16384, h: 1, px: Pixels::U8(vec![0; 16384 * 4]) }).unwrap_err().contains("16383"));
}

#[test]
fn schreiben_ersetzt_ganz_und_laesst_keine_reste() {
    let dir = std::env::temp_dir().join(format!("condense-test-{}", std::process::id()));
    let f = dir.join("unter/ordner/a.png");
    write::write(&f, b"eins").unwrap();
    write::write(&f, b"zwei").unwrap();
    assert_eq!(std::fs::read(&f).unwrap(), b"zwei");
    assert_eq!(std::fs::read_dir(f.parent().unwrap()).unwrap().count(), 1);
    assert!(write::same_file(&f, &dir.join("unter/../unter/ordner/a.png")) && !write::same_file(&f, Path::new("/nicht/da")));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn namen_sind_auf_windows_gueltig() {
    for (a, b) in [("Mauer: alt/neu", "Mauer_ alt_neu"), ("..", "Unbenannt"), ("con", "_con"), ("COM1.x", "_COM1.x"), ("Holz. ", "Holz"), ("Comet", "Comet")] {
        assert_eq!(write::clean(a), b);
    }
}

#[test]
fn png_aus_mehreren_streifen_ist_gueltig() {
    let im = noise(1500, 2100, 3, 11); // mehr als 4 MB, also mehrere Streifen
    let s = rgb(Kind::Color);
    let r = pack(&s, &[&im]);
    let f = encode(&s, &r).unwrap();
    assert!(f.windows(4).filter(|w| w == b"IDAT").count() > 2);
    assert!(decode(Format::Png, &f).unwrap().px == r.px);
}

fn noise16(w: usize, h: usize, n: usize, seed: u32) -> Image {
    let mut s = seed | 1;
    let px = (0..w * h * n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; (s >> 8) as u16 }).collect();
    Image { w, h, n, px: Pixels::U16(px) }
}

#[test]
fn sechzehn_bit_kommen_bitgenau_in_png_und_tiff_an() {
    let im = noise16(131, 1301, 4, 3); // mehrere Streifen
    let src = w16(&im.px);
    for alpha in [false, true] {
        for fmt in [Format::Png, Format::Tiff] {
            let s = Spec { fmt, alpha, bits: 16, ..spec(Kind::Pack, [slot(0, 0), slot(0, 1), slot(0, 2), if alpha { slot(0, 3) } else { fixed(255.0) }]) };
            let r = pack(&s, &[&im]);
            assert!(w16(&r.px).chunks(4).zip(src.chunks(4)).all(|(a, b)| a[..3] == b[..3] && a[3] == if alpha { b[3] } else { 65535 }));
            let d = decode(fmt, &encode(&s, &r).unwrap()).unwrap();
            assert!(d.px == r.px, "{fmt:?} {alpha}");
            assert_eq!(measure(Kind::Pack, alpha, &r, &d).max, 0.0);
        }
    }
    // Umkehren und feste Werte, zweimal umkehren ist das Original
    let mut s = Spec { bits: 16, ..rgb(Kind::Pack) };
    s.slots[0].inv = true;
    s.slots[2] = fixed(128.0);
    let r = pack(&s, &[&im]);
    assert!(w16(&r.px).chunks(4).zip(src.chunks(4)).all(|(a, b)| a[0] == 65535 - b[0] && a[2] == 128 * 257));
    // Die anderen Formate bleiben bei 8 Bit
    let s = Spec { fmt: Format::Tga, bits: 16, ..rgb(Kind::Pack) };
    assert_eq!(decode(Format::Tga, &encode(&s, &pack(&s, &[&im])).unwrap()).unwrap().px, Pixels::U8(im.rgba::<u8>().chunks(4).flat_map(|p| [p[0], p[1], p[2], 255]).collect()));
}

#[test]
fn sechzehn_bit_verkleinern_ohne_stufen() {
    // Sanfter Verlauf über 1024 Pixel und nur zwei Stufen von 8 Bit
    let im = Image { w: 1024, h: 4, n: 1, px: Pixels::U16((0..4096).map(|i| 30000 + (i % 1024) as u16 / 2).collect()) };
    let steps = |bits| {
        let r = pack(&Spec { bits, max: 256, ..rgb(Kind::Pack) }, &[&im]);
        let mut v: Vec<_> = match &r.px { Pixels::U8(v) => v.iter().step_by(4).map(|v| *v as u16).collect(), Pixels::U16(v) => v.iter().step_by(4).copied().collect() };
        v.dedup();
        v.len()
    };
    assert!(steps(8) <= 4 && steps(16) > 200);
    let r = pack(&Spec { bits: 16, max: 64, ..rgb(Kind::Normal) }, &[&bumps(256)]);
    for p in w16(&r.px).chunks_exact(4) {
        let l = p[..3].iter().map(|v| (*v as f32 / 32767.5 - 1.0).powi(2)).sum::<f32>().sqrt();
        assert!((l - 1.0).abs() < 0.0001, "{l}");
    }
}

#[test]
fn ausschnitt_hat_dieselben_werte_wie_das_ganze() {
    let im = noise16(300, 200, 3, 8);
    let a = (17, 31, 40, 25);
    for (kind, max, bits) in [(Kind::Color, 0, 8), (Kind::Normal, 128, 16), (Kind::Pack, 100, 8)] {
        let s = Spec { max, bits, ..rgb(kind) };
        assert!(pack_part(&s, &[&im], a).px == pack(&s, &[&im]).part(a).px);
    }
}

#[test]
fn falsche_tiefe_faellt_auf() {
    let (a, b) = (Raster { w: 1, h: 1, px: Pixels::U8(vec![0; 4]) }, Raster { w: 1, h: 1, px: Pixels::U16(vec![0; 4]) });
    assert!(measure(Kind::Pack, false, &a, &b).max > 0.0);
}
