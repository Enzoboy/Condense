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
/** Eigene Vorlagen heißen "eigen:Name" und stehen neben den festen in PRESET, an Stelle 5 liegt ihr Inhalt */
const OWN = 'eigen:';
export const isOwn = (p) => !!p && p.startsWith(OWN);
export const ownId = (name) => OWN + name;
export const ownPresets = () =>
  Object.keys(PRESET)
    .filter(isOwn)
    .map((k) => ({ name: PRESET[k][0], outs: PRESET[k][5] }));
export function setOwn(list) {
  Object.keys(PRESET)
    .filter(isOwn)
    .forEach((k) => delete PRESET[k]);
  list.forEach((t) => {
    PRESET[ownId(t.name)] = [t.name, t.name + '|Deine Vorlage.', 'gl', '', [], t.outs];
  });
}
/** Name oder Kürzel zu einer Vorlage, sonst nichts */
export const findPreset = (x) =>
  Object.keys(PRESET).find((k) => k === x) || Object.keys(PRESET).find((k) => PRESET[k][0].toLowerCase() === String(x).toLowerCase());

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
/** Nur PNG und TIFF speichern 16 Bit */
export const deep = (o) => o.bits === 16 && (o.fmt === 'png' || o.fmt === 'tiff');
/** Normal und Höhe brauchen Zwischenwerte. Kommt eine davon mit 16 Bit, bleibt sie bei 16 Bit */
export const depth = (list, slots) =>
  slots.some((y) => {
    const t = list.find((q) => q.id === y.tex);
    return t && t.bits === 16 && (t.kind === 'normal' || t.kind === 'height');
  })
    ? 16
    : 8;

const tail = (m, t) => {
  // Unbekannte Texturen erkennt eine Vorlage am Ende des Dateinamens
  const n = t.name.replace(/\.\w+$/, '').toLowerCase();
  return n.startsWith(m.name.toLowerCase()) ? n.slice(m.name.length) : n;
};
/** Belegung und Format eines Pakets als Vorlage, ohne Verweis auf seine Dateien */
export const asPreset = (m) =>
  m.outs.map(({ id, slots, ...o }) => ({
    ...o,
    slots: slots.map((y) => {
      const t = m.tex.find((q) => q.id === y.tex);
      if (!t) return { val: y.val, used: !!y.used };
      const g = t.kind === 'rough' || t.kind === 'gloss';
      return {
        von: g ? ((t.kind === 'rough') !== !!y.inv ? 'rough' : 'smooth') : t.kind,
        ch: y.ch,
        ...(g ? {} : { inv: !!y.inv }),
        ...(t.kind === 'other' ? { ende: tail(m, t) } : {}),
      };
    }),
  }));
function fill(m, o, y, c) {
  // ein Platz einer eigenen Vorlage
  if (!y.von) return { ...empty(y.val), ...(y.used ? { used: true } : {}) };
  const l = y.von === 'other' ? m.tex.filter((t) => t.kind === 'other' && tail(m, t) === y.ende) : m.tex,
    s = link(l, y.von);
  if (s.tex) return { ...s, ch: y.ch, inv: s.inv !== !!y.inv };
  if (o.type !== 'pack' && c < 3) return { ...empty(o.type === 'normal' && c < 2 ? 128 : 255), used: true };
  return s;
}

export function outputs(list, p, name) {
  const own = PRESET[p][5];
  if (own) return own.map((o) => ({ ...o, id: 'o' + ids.n++, slots: o.slots.map((y, c) => fill({ tex: list, name: name || '' }, o, y, c)) }));
  const P = PRESET[p],
    o = (name, type, slots, x) => ({
      id: 'o' + ids.n++,
      name,
      type,
      slots,
      fmt: 'png',
      q: 90,
      less: true,
      max: 0,
      dir: P[2],
      bits: depth(list, slots),
      ...x,
    });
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
  // Kanäle nach Vorlage. Bei den festen bleiben Format und Größe, eigene bringen sie mit
  if (isOwn(p)) return { ...m, preset: p, outs: outputs(m.tex, p, m.name) };
  return {
    ...m,
    preset: p,
    outs: outputs(m.tex, p).map((o) => {
      const old = m.outs.find((q) => q.type === o.type);
      return old ? { ...o, fmt: old.fmt, q: old.q, less: old.less, max: old.max, bits: old.bits } : o;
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
    own = isOwn(m.preset), // eine eigene Vorlage bestimmt auch die Farbtiefe
    fresh = outputs(tex, PRESET[m.preset] ? m.preset : 'gltf', m.name);
  return {
    ...m,
    tex,
    outs: m.outs.map((o) => {
      const n = fresh.find((q) => q.name === o.name);
      const slots = o.slots.map((y, c) => (y.tex || !n ? y : n.slots[c]));
      return { ...o, slots, bits: Math.max(o.bits, own || o.slots.some((y) => y.tex) ? 8 : depth(tex, slots)) };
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
export const fmtName = (o) => FMT[o.fmt][0] + (deep(o) ? ' 16' : '');
/** Zeigt das Paket noch genau seine eigene Vorlage? Feste Vorlagen legen nur die Kanäle fest */
export function preset(m) {
  if (!isOwn(m.preset) || !PRESET[m.preset]) return PRESET[m.preset] ? m.preset : '';
  const bare = (l) =>
    JSON.stringify(
      l.map((o) => [
        o.name,
        o.type,
        o.fmt,
        o.less,
        o.less || o.q,
        o.max,
        o.dir,
        deep(o),
        o.slots.map((y) => [y.tex, y.ch, !!y.inv, y.tex ? 0 : y.val]),
      ]),
    );
  return bare(m.outs) === bare(outputs(m.tex, m.preset, m.name)) ? m.preset : '';
}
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
