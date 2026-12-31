import { IC } from './icons.js';

// Texturarten, Vorlagen und Prüfungen
export const ids = { n: 1 };
export const KIND = {
  color: ['Base Color', '#e3a21a'],
  normal: ['Normal', '#8f6be8'],
  rough: ['Roughness', '#1fb07a'],
  gloss: ['Glossiness', '#1fb07a'],
  metal: ['Metallic', '#3a86e8'],
  ao: ['AO', '#e8505b'],
  height: ['Höhe', '#a0a0a0'],
  other: ['Unbekannt', '#656565'],
};
export const PRESET = {
  gltf: ['glTF', 'glTF|ORM: AO auf R, Roughness auf G, Metallic auf B. Normal Map im OpenGL-Format.', 'gl', 'ORM', ['ao', 'rough', 'metal', null]],
  unreal: [
    'Unreal',
    'Unreal Engine|ORM: AO auf R, Roughness auf G, Metallic auf B. Normal Map im DirectX-Format.',
    'dx',
    'ORM',
    ['ao', 'rough', 'metal', null],
  ],
  unity: [
    'Unity HDRP',
    'Unity HDRP|Mask Map: Metallic auf R, AO auf G, Detailmaske auf B, Smoothness auf A. Normal Map im OpenGL-Format.',
    'gl',
    'MaskMap',
    ['metal', 'ao', 0, 'smooth'],
  ],
};
export const empty = (v) => ({ tex: null, ch: 0, inv: false, val: v == null ? 0 : v });
export function link(list, k) {
  // Quelle für eine Bedeutung suchen, Gloss und Roughness dabei umrechnen
  if (typeof k === 'number') return { ...empty(k), used: true };
  if (!k) return empty(255);
  const f = (q) => list.find((t) => t.kind === q),
    a = k === 'rough' ? f('rough') : k === 'smooth' ? f('gloss') : f(k),
    b = k === 'rough' ? f('gloss') : k === 'smooth' ? f('rough') : null,
    t = a || b;
  return t ? { tex: t.id, ch: 0, inv: !a, val: 0, used: true } : { ...empty(k === 'ao' || k === 'rough' ? 255 : 0), used: true };
}
export const rgb = (list, k) => {
  const t = list.find((q) => q.kind === k);
  return [0, 1, 2].map((c) => ({ tex: t ? t.id : null, ch: c, inv: false, val: k === 'normal' && c < 2 ? 128 : 255, used: true })).concat(empty(255));
};
export function outputs(list, p) {
  const P = PRESET[p],
    o = (name, type, slots, x) => ({ id: 'o' + ids.n++, name, type, slots, fmt: 'png', q: 90, less: true, max: 0, dir: P[2], ...x });
  return [
    o('BaseColor', 'color', rgb(list, 'color'), { fmt: 'jpg', q: 92, less: false }),
    o('Normal', 'normal', rgb(list, 'normal')),
    o(
      P[3],
      'pack',
      P[4].map((k) => link(list, k)),
    ),
  ];
}
export function withPreset(m, p) {
  // Kanäle nach Vorlage, Format und Größe bleiben
  return {
    ...m,
    preset: p,
    outs: outputs(m.tex, p).map((o) => {
      const old = m.outs.find((q) => q.type === o.type);
      return old ? { ...o, fmt: old.fmt, q: old.q, less: old.less, max: old.max } : o;
    }),
  };
}
export const withoutTex = (m, tid) => ({
  ...m,
  tex: m.tex.filter((q) => q.id !== tid),
  outs: m.outs.map((o) => ({ ...o, slots: o.slots.map((y) => (y.tex === tid ? { ...y, tex: null } : y)) })),
});
export function joinTex(m, add) {
  // Neue Texturen füllen nur leere Kanäle. Einstellungen bleiben
  const tex = m.tex.concat(add),
    fresh = outputs(tex, m.preset || 'gltf');
  return {
    ...m,
    tex,
    outs: m.outs.map((o) => {
      const n = fresh.find((q) => q.name === o.name);
      return { ...o, slots: o.slots.map((y, c) => (y.tex || !n ? y : n.slots[c])) };
    }),
  };
}
export const hasA = (o) => !!(o.slots[3].tex || o.slots[3].used);
export const lossy = (o) => !o.less; // mit Verlust gibt es nur JPG und WebP, das Menü lässt nichts anderes zu
export const FMT = {
  png: ['PNG', 'png', true],
  tiff: ['TIFF', 'tiff', true],
  tga: ['TGA', 'tga', true],
  webp: ['WebP', 'webp', true],
  jpg: ['JPG', 'jpg', false],
  webq: ['WebP', 'webp', false],
};
export const LIMIT = { normal: 2, pack: 8, color: 12 };
export const nf = (x, d) => x.toLocaleString('de-DE', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
export const kb = (b) => (b >= 1048576 ? nf(b / 1048576, 1) + ' MB' : nf(b / 1024) + ' kB');
export function checks(o, R, find) {
  // [Stufe, Kurztext, Erklärung], Stufe 0 gut, 1 Warnung, 2 Fehler
  const L = [],
    src = o.slots.map((s) => find(s.tex)),
    kinds = src.filter(Boolean).map((t) => t.kind);
  const weg = src.find((t) => t && t.fehlt);
  if (weg) L.push([2, 'Datei fehlt', weg.name + ' ist nicht am alten Ort. Zieh die Datei oder ihren Ordner ins Fenster.']);
  if (o.type === 'color') {
    L.push(
      kinds.length
        ? [0, 'Farbraum sRGB', 'Base Color bleibt sRGB. Verkleinert wird in linearem Licht, damit helle Kanten nicht dunkel werden.']
        : [2, 'Quelle fehlt', 'Zieh eine Base Color auf das Feld RGB.'],
    );
    if (kinds.some((k) => k !== 'color' && k !== 'other')) L.push([1, 'Quelle ist keine Farbtextur', 'Hier gehört eine Base Color hin.']);
  }
  if (o.type === 'normal') {
    if (!kinds.length) L.push([2, 'Quelle fehlt', 'Zieh eine Normal Map auf das Feld RGB.']);
    else if (src.slice(0, 3).some((t) => t && t.kind !== 'normal'))
      L.push([2, 'Quelle ist keine Normal Map', 'Diese Textur enthält keine Richtungen. Zieh eine Normal Map auf RGB.']);
    else L.push([0, 'Linear, ohne Farbprofil', 'Eine Normal Map enthält Richtungen, keine Farben. Sie wird nie als sRGB behandelt.']);
    if (o.max && src.some((t) => t && Math.max(t.w, t.h) > o.max))
      L.push([0, 'Richtungen neu normalisiert', 'Nach dem Verkleinern hat jeder Vektor wieder die Länge 1.']);
  }
  if (o.type === 'pack') {
    L.push([0, 'Linear, ohne Farbprofil', 'Masken sind Zahlenwerte. Sie werden nie als sRGB behandelt.']);
    if (src.some((t) => t && t.kind === 'normal'))
      L.push([1, 'Normal Map in einem Einzelkanal', 'Ein Kanal allein enthält nur eine Achse der Normal Map.']);
  }
  if (o.fmt === 'jpg' && hasA(o)) L.push([2, 'JPG speichert kein Alpha', 'Der Kanal A geht verloren. Nimm PNG, WebP oder TGA.']);
  if (!R) L.push([0, 'Wird berechnet', 'Die Datei wird gerade gespeichert und nachgemessen.']);
  else if (R.fail && weg) return L;
  else if (R.fail) L.push([2, 'Nicht berechnet', R.fail]);
  else if (R && !lossy(o)) L.push([0, 'Verlustfrei gespeichert', 'Die Datei enthält genau die berechneten Werte.']);
  else if (R) {
    const lim = LIMIT[o.type],
      bad = R.p99 > lim,
      t = o.type === 'normal' ? nf(R.p99, 1) + '° Abweichung' : nf(R.p99) + ' von 255 Abweichung';
    L.push([
      bad ? (o.type === 'color' ? 1 : 2) : 0,
      t,
      (o.type === 'normal'
        ? 'Kompression verdreht die Richtungen. '
        : o.type === 'pack'
          ? 'Kompression mischt die Kanäle. '
          : 'Kompression verändert die Farben. ') +
        '99 % der Pixel liegen darunter. Grenze: ' +
        (o.type === 'normal' ? nf(lim) + '°' : nf(lim)) +
        '.',
    ]);
  }
  return L;
}
export const OK = {
  'Farbraum sRGB': 'k_color',
  'Linear, ohne Farbprofil': 'linear',
  'Verlustfrei gespeichert': 'exact',
  'Richtungen neu normalisiert': 'k_normal',
  'Wird berechnet': 'wait',
};
export const px = (t) => {
  if (t.fehlt) return 'fehlt';
  const n = Math.max(t.w, t.h);
  return n >= 1024 && n % 1024 === 0 ? n / 1024 + 'K' : '' + n;
};
export function sizes(m) {
  // Haben alle Texturen eines Pakets die gleiche Größe?
  const g = {};
  m.tex.forEach((t) => {
    if (t.fehlt) return;
    const k = t.w + ' × ' + t.h;
    (g[k] = g[k] || []).push(KIND[t.kind][0]);
  });
  const k = Object.keys(g).sort((a, b) => parseInt(b) - parseInt(a)),
    mix = k.length > 1;
  return {
    mix,
    icon: IC[mix ? 'mixed' : 'same'],
    c: mix ? '#e9e9e9' : '#a0a0a0',
    t: mix ? 'Gemischte Größen' : 'Gleiche Größen',
    info: mix
      ? 'Gemischte Größen|' + k.map((x) => x + ': ' + g[x].join(', ')).join('. ') + '.|Beim Packen gilt die größte Karte.'
      : 'Gleiche Größen|' + (k.length ? 'Alle Texturen haben ' + k[0] + ' Pixel.' : 'Dieses Paket ist leer.'),
  };
}
export const uses = (m, t) =>
  m.outs.flatMap((o) => {
    const c = [0, 1, 2, 3].filter((i) => o.slots[i].tex === t.id);
    return !c.length
      ? []
      : o.type === 'pack'
        ? c.map((i) => [o.name + ', Kanal ' + CH[i][0], CH[i][1]])
        : [[o.name + ', ' + (c.length > 1 ? 'RGB' : 'Kanal ' + CH[c[0]][0]), '#e9e9e9']];
  }); // wo eine Textur liegt
export const CH = [
  ['R', '#e8505b'],
  ['G', '#1fb07a'],
  ['B', '#3a86e8'],
  ['A', '#e9e9e9'],
];
export const light = (r) => ({ k: r.k, W: r.W, H: r.H, size: r.size, max: r.max, mean: r.mean, p99: r.p99, fail: r.fail }); // Ergebnis ohne Bilder
