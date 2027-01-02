import { KIND, LAY, dims, relink, short } from './model.js';

// Sucht Fehler, die man leicht übersieht. Die Zahlen misst der Rechenkern beim Laden (core/src/inspect.rs).
// Ein Fund mit `sure: false` ist ein Verdacht. Der Nutzer kann ihn beheben oder mit „Passt so“ ausblenden.

/** Gemeinsame Werte zweier Graubilder, -1 bis 1. Nimmt die kleinen Vorschaubilder */
function alike(a, b) {
  const N = 64,
    at = (p, x, y) => p.d[(Math.floor((y * p.h) / N) * p.w + Math.floor((x * p.w) / N)) * 4];
  let sa = 0,
    sb = 0,
    aa = 0,
    bb = 0,
    ab = 0;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = at(a, x, y),
        v = at(b, x, y);
      sa += u;
      sb += v;
      aa += u * u;
      bb += v * v;
      ab += u * v;
    }
  const n = N * N,
    va = aa / n - (sa / n) ** 2,
    vb = bb / n - (sb / n) ** 2;
  return va < 20 || vb < 20 ? 0 : (ab / n - (sa * sb) / n / n) / Math.sqrt(va * vb);
}
const memo = new WeakMap(); // je Textur, denn Texturen sind unveränderlich
function pair(a, b) {
  const M = memo.get(a) || memo.set(a, new Map()).get(a);
  if (!M.has(b)) M.set(b, alike(a.pv, b.pv));
  return M.get(b);
}

const setTex = (id, x) => (m) => {
  const n = { ...m, tex: m.tex.map((t) => (t.id === id ? { ...t, ...x } : t)) };
  return x.kind ? relink(n, m) : n;
};
const two = (n) => n > 0 && (n & (n - 1)) === 0;
const gone = new WeakMap();

/** Alle Funde eines Pakets: { key, type, tex, out, sure, t, d, fixT, fix } */
export function findings(m) {
  if (m.leer) return [];
  if (gone.has(m)) return gone.get(m);
  const L = [],
    add = (type, x, t, d, fixT, fix, sure) =>
      L.push({
        type,
        key: type + ':' + x.name,
        name: x.name,
        tex: x.kind ? x.id : '',
        out: x.kind ? '' : x.id,
        t,
        d,
        fixT: fixT || '',
        fix,
        sure: !!sure,
      });
  m.tex.forEach((t) => {
    const l = t.look,
      k = t.kind;
    if (t.fehlt || !l) return;
    const flat = (c) => l.max[c] - l.min[c] < 1;
    if (k === 'normal') {
      const other = t.dir === 'dx' ? 'gl' : 'dx',
        g = other === 'dx' ? -l.green : l.green;
      if (l.unit < 0.5 && l.gray > 0.9)
        add('grau', t, 'Graue Normal Map', 'Das Bild ist grau. Es ist wohl eine Höhe.', 'Typ Höhe', setTex(t.id, { kind: 'height' }));
      else if (l.unit < 0.5 && flat(2))
        add(
          'blau',
          t,
          'Blau fehlt',
          'Diese Normal Map enthält nur Rot und Grün. Condense berechnet Blau nicht. Exportiere sie neu mit drei Kanälen.',
          '',
          null,
          true,
        );
      else if (l.unit < 0.5) add('keine', t, 'Keine Normal Map', 'Die Farben ergeben keine gültigen Richtungen.');
      else if (g > 0.4)
        add(
          'richtung',
          t,
          other === 'dx' ? 'Wohl DirectX, nicht OpenGL' : 'Wohl OpenGL, nicht DirectX',
          'Die Steigungen passen nur mit umgekehrtem Grün zusammen. Falsch herum wirken Dellen wie Beulen.',
          other === 'dx' ? 'Als DirectX lesen' : 'Als OpenGL lesen',
          setTex(t.id, { dir: other }),
        );
      if (/\.jpe?g$/i.test(t.name))
        add('jpg', t, 'Normal Map aus JPG', 'JPG hat die Richtungen schon verändert. Besser ist eine PNG, TIFF oder TGA.', '', null, true);
    } else if (!LAY[k]) {
      if (l.unit > 0.95 && l.gray < 0.5 && l.mean[2] > 180 && !(flat(0) && flat(1)))
        add('normal', t, 'Sieht aus wie eine Normal Map', 'Die Farben sind gültige Richtungen.', 'Typ Normal', setTex(t.id, { kind: 'normal' }));
      else if (k !== 'color' && k !== 'other' && l.gray < 0.5)
        add('farbig', t, KIND[k][0] + ' ist farbig', 'Condense liest nur den Kanal R. Vielleicht ist das eine gepackte Textur. Dann wähle den Typ.');
    }
    if (k === 'ao' && l.max[0] < 1)
      add('schwarz', t, 'AO ist ganz schwarz', 'Das Material wird im Schatten schwarz. Weiß heißt: keine Verdeckung.', 'Weiß verwenden', (q) => ({
        ...q,
        outs: q.outs.map((o) => ({ ...o, slots: o.slots.map((y) => (y.tex === t.id ? { tex: null, ch: 0, inv: false, val: 255, used: true } : y)) })),
      }));
    if ((k === 'rough' || k === 'gloss') && flat(0) && (l.mean[0] < 1 || l.mean[0] > 254))
      add('leer', t, KIND[k][0] + ' ist überall ' + Math.round(l.mean[0]), 'Die Textur ist leer oder nicht fertig.');
    if (k === 'color' && l.dark > 0.3)
      add(
        'dunkel',
        t,
        'Base Color ist sehr dunkel',
        Math.round(l.dark * 100) + ' % der Pixel liegen unter 30. Selbst Kohle ist heller. Vielleicht ist Schatten eingebacken.',
      );
    if (k === 'color' && l.bright > 0.3)
      add('hell', t, 'Base Color ist sehr hell', Math.round(l.bright * 100) + ' % der Pixel liegen über 243. Selbst frischer Schnee ist dunkler.');
    if (!two(t.w) || !two(t.h))
      add(
        'zweier',
        t,
        'Keine Zweierpotenz',
        t.w + ' × ' + t.h + ' Pixel. Viele Engines erstellen dann keine Mip-Maps. Gut sind 512, 1024, 2048 und so weiter.',
        '',
        null,
        true,
      );
    const wide = m.outs.filter((o) => o.bits === 16 && (o.fmt === 'png' || o.fmt === 'tiff') && o.slots.some((y) => y.tex === t.id));
    const src = (o) => o.slots.map((y) => m.tex.find((q) => q.id === y.tex)).filter(Boolean);
    if (l.fake16 && wide.some((o) => !o.max && src(o).every((q) => q.bits === 8 || (q.look && q.look.fake16))))
      add(
        'bit',
        t,
        '16 Bit ohne Zwischenwerte',
        'Die Datei enthält nur Werte mit 8 Bit. Mit 8 Bit ist der Export kleiner und gleich gut.',
        'Mit 8 Bit',
        (q) => ({
          ...q,
          outs: q.outs.map((o) => (wide.some((x) => x.id === o.id) ? { ...o, bits: 8 } : o)),
        }),
        true,
      );
  });
  const ao = m.tex.find((t) => t.kind === 'ao' && !t.fehlt && t.look),
    ro = m.tex.find((t) => (t.kind === 'rough' || t.kind === 'gloss') && !t.fehlt && t.look);
  if (ao && ro && ao.look.gray > 0.9 && ro.look.gray > 0.9) {
    // Vertiefungen sind meist rauer. Ist es genau umgekehrt, sind die Werte wohl verkehrt herum
    const c = pair(ro, ao),
      to = ro.kind === 'rough' ? 'gloss' : 'rough';
    if ((ro.kind === 'rough' ? c : -c) > 0.6)
      add(
        'glanz',
        ro,
        'Vielleicht ' + KIND[to][0],
        'Die Vertiefungen glänzen hier stärker als die Kanten. Meist ist es umgekehrt. Sieh in der Vorschau nach.',
        'Als ' + KIND[to][0] + ' lesen',
        (q) => ({
          ...q,
          tex: q.tex.map((t) => (t.id === ro.id ? { ...t, kind: to } : t)),
          outs: q.outs.map((o) => ({ ...o, slots: o.slots.map((y) => (y.tex === ro.id ? { ...y, inv: !y.inv } : y)) })),
        }),
      );
  }
  m.outs.forEach((o) => {
    const src = [...new Set(o.slots.map((y) => y.tex).filter(Boolean))].map((id) => m.tex.find((t) => t.id === id)).filter(Boolean);
    if (!src.length || src.some((t) => t.fehlt || !t.look)) return;
    const now = Math.max(...dims(m, o)),
      need = Math.max(...src.map((t) => t.look.need));
    if (need >= 64 && now >= 1024 && need <= now / 2)
      add(
        'detail',
        o,
        short(need) + ' reicht',
        short(now) + ' zeigt hier nicht mehr Details als ' + short(need) + '. Gemessen: 99,9 % der Pixel bleiben fast gleich.',
        'Auf ' + short(need),
        (q) => ({
          ...q,
          outs: q.outs.map((x) => (x.id === o.id ? { ...x, max: need } : x)),
        }),
        true,
      );
  });
  const okay = new Set(m.okay || []),
    l = L.filter((x) => !okay.has(x.key));
  gone.set(m, l);
  return l;
}
/** „Passt so“: der Fund kommt für diese Datei nicht wieder */
export const accept = (m, key) => ({ ...m, okay: [...new Set([...(m.okay || []), key])] });
/** Ein Fund nach dem Beheben gilt für dasselbe Paket, auch wenn es inzwischen neu ist */
export const repair = (m, key) => {
  const x = findings(m).find((q) => q.key === key && q.fix);
  return x ? x.fix(m) : m;
};
