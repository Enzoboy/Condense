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
    Spec { kind, slots, alpha: false, fmt: Format::Png, lossless: true, q: 90, max: 0, flip: false }
}
fn rgb(kind: Kind) -> Spec { spec(kind, [slot(0, 0), slot(0, 1), slot(0, 2), fixed(255.0)]) }
fn u8s(i: &Image) -> &[u8] { match &i.px { Pixels::U8(v) => v, _ => panic!() } }

#[test]
fn orm_legt_jede_quelle_auf_ihren_kanal() {
    let (ao, ro, me) = (noise(64, 48, 1, 1), noise(64, 48, 3, 2), noise(64, 48, 4, 3));
    let r = pack(&spec(Kind::Pack, [slot(0, 0), slot(1, 0), slot(2, 0), fixed(255.0)]), &[&ao, &ro, &me]);
    for i in 0..64 * 48 {
        assert_eq!(r.px[i * 4..i * 4 + 4], [u8s(&ao)[i], u8s(&ro)[i * 3], u8s(&me)[i * 4], 255]);
    }
}

#[test]
fn umkehren_macht_aus_gloss_roughness() {
    let g = noise(32, 32, 1, 5);
    let mut s = rgb(Kind::Pack);
    s.slots[1] = Slot { src: Some(0), ch: 0, inv: true, val: 0.0 };
    let r = pack(&s, &[&g]);
    assert!((0..1024).all(|i| r.px[i * 4 + 1] == 255 - u8s(&g)[i] && r.px[i * 4] == u8s(&g)[i]));
}

#[test]
fn directx_dreht_nur_gruen_und_zweimal_ist_das_original() {
    let n = bumps(64);
    let mut s = rgb(Kind::Normal);
    s.flip = true;
    let r = pack(&s, &[&n]);
    assert!((0..64 * 64).all(|i| r.px[i * 4] == u8s(&n)[i * 3] && r.px[i * 4 + 1] == 255 - u8s(&n)[i * 3 + 1] && r.px[i * 4 + 2] == u8s(&n)[i * 3 + 2]));
    let back = Image { w: 64, h: 64, n: 4, px: Pixels::U8(r.px) };
    let r = pack(&s, &[&back]);
    assert!((0..64 * 64).all(|i| r.px[i * 4..i * 4 + 3] == u8s(&n)[i * 3..i * 3 + 3]));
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
    for p in r.px.chunks_exact(4) {
        let l = p[..3].iter().map(|v| (*v as f32 / 127.5 - 1.0).powi(2)).sum::<f32>().sqrt();
        assert!((l - 1.0).abs() < 0.012, "{l}");
    }
}

#[test]
fn farbe_wird_in_linearem_licht_verkleinert() {
    // Schachbrett aus Schwarz und Weiß: halbe Lichtmenge ist sRGB 188, nicht 128
    let px = (0..64 * 64).map(|i| if (i % 64 + i / 64) % 2 == 0 { 255 } else { 0 }).collect();
    let im = Image { w: 64, h: 64, n: 1, px: Pixels::U8(px) };
    let go = |k| pack(&Spec { max: 32, ..rgb(k) }, &[&im]).px[0];
    assert_eq!((go(Kind::Color), go(Kind::Pack)), (188, 128));
}

#[test]
fn condense_vergroessert_nie_und_gleicht_groessen_an() {
    let (big, small) = (noise(128, 64, 1, 1), Image { w: 32, h: 16, n: 1, px: Pixels::U8(vec![77; 512]) });
    let s = Spec { max: 4096, ..spec(Kind::Pack, [slot(0, 0), slot(1, 0), fixed(9.0), fixed(255.0)]) };
    let r = pack(&s, &[&big, &small]);
    assert_eq!((r.w, r.h), (128, 64));
    assert!(r.px.chunks_exact(4).all(|p| p[1] == 77 && p[2] == 9));
}

#[test]
fn sechzehn_bit_wird_gerundet_nicht_abgeschnitten() {
    let im = Image { w: 3, h: 1, n: 1, px: Pixels::U16(vec![0, 32896 + 200, 65535]) };
    let r = pack(&rgb(Kind::Pack), &[&im]);
    assert_eq!((r.px[0], r.px[4], r.px[8]), (0, 129, 255));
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
    let a = Raster { w: 1, h: 1, px: vec![128, 128, 255, 255] };
    let b = Raster { w: 1, h: 1, px: vec![255, 128, 128, 255] };
    assert!((measure(Kind::Normal, false, &a, &b).max - 90.0).abs() < 0.6);
}

#[test]
fn webp_sagt_seine_grenze() {
    let s = Spec { fmt: Format::Webp, ..rgb(Kind::Color) };
    assert!(encode(&s, &Raster { w: 16384, h: 1, px: vec![0; 16384 * 4] }).unwrap_err().contains("16383"));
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
