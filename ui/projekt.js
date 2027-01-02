// Projektdatei: aus dem Zustand der Oberfläche wird ein JSON-Dokument und umgekehrt.
// Kanäle nennen ihre Textur nach der Nummer in der Liste, nicht nach der id, denn ids gelten nur für einen Programmlauf.
// Neue Felder dürfen alte Projekte nicht unlesbar machen: Fehlt ein Feld oder ist es falsch, gilt der Vorgabewert.
import { clamp } from './grund.js';
import { FMT, KIND, PRESET, empty, ids, outputs } from './model.js';

export const FORMAT = 1;

export function toFile(s) {
  const mats = s.mats
    .filter((m) => !m.leer)
    .map((m) => ({
      name: m.name,
      src: m.src,
      preset: m.preset,
      on: m.on,
      pat: m.pat || '',
      okay: m.okay || [],
      tex: m.tex.map((t) => ({ path: t.path, name: t.name, kind: t.kind, dir: t.dir })),
      outs: m.outs.map(({ id, slots, ...o }) => ({
        ...o,
        slots: slots.map((y) => {
          const i = m.tex.findIndex((t) => t.id === y.tex);
          return { tex: i < 0 ? null : i, ch: y.ch, inv: !!y.inv, val: y.val, used: !!y.used };
        }),
      })),
    }));
  const { all, tree, dir, lay, view, r1, r2, light, tile } = s;
  return { format: FORMAT, dir, mats, all, tree, ansicht: { lay, view, r1, r2, light, tile, cur: s.cur } };
}

const arr = (x) => (Array.isArray(x) ? x : []);
const str = (x, d) => (typeof x === 'string' ? x : d);
const num = (x, d, a, b) => (Number.isFinite(x) ? clamp(x, a, b) : d);
const int = (x, d, a, b) => Math.round(num(x, d, a, b));
const one = (x, list, d) => (list.includes(x) ? x : d);

/** Bild für eine Datei, die gerade fehlt. Ihre Einstellungen bleiben so erhalten. */
export const lost = {
  fehlt: true,
  w: 0,
  h: 0,
  bits: 8,
  alpha: false,
  bytes: 0,
  stamp: 'fehlt',
  pv: { w: 1, h: 1, d: new Uint8Array([60, 60, 60, 255]) },
};

/** Name, Art, Format und Größe einer Ausgabe, geprüft */
function setup(o) {
  const type = one(o.type, ['color', 'normal', 'pack'], 'pack'),
    fmt = one(
      o.fmt,
      Object.values(FMT).map((f) => f[1]),
      'png',
    );
  return {
    name: str(o.name, 'Maske'),
    type,
    fmt,
    less: fmt === 'jpg' ? false : fmt === 'webp' ? o.less !== false : true,
    q: int(o.q, 90, 1, 99),
    max: int(o.max, 0, 0, 16384),
    dir: one(o.dir, ['gl', 'dx', 'both'], 'gl'),
    bits: o.bits === 16 ? 16 : 8,
  };
}
/** Eigene Vorlagen aus ihrer Datei. Was nicht passt, fällt weg */
export const readPresets = (list) =>
  arr(list)
    .filter((t) => t && typeof t.name === 'string' && t.name && arr(t.outs).length)
    .map((t) => ({
      name: t.name,
      pat: str(t.pat, ''),
      outs: t.outs
        .filter((o) => o && typeof o === 'object')
        .map((o) => ({
          ...setup(o),
          slots: [0, 1, 2, 3].map((c) => {
            const y = arr(o.slots)[c] || {},
              von = one(y.von, [...Object.keys(KIND), 'smooth'], '');
            return von
              ? { von, ch: int(y.ch, 0, 0, 3), inv: !!y.inv, ...(von === 'other' ? { ende: str(y.ende, '') } : {}) }
              : { val: int(y.val, c === 3 ? 255 : 0, 0, 255), used: !!y.used };
          }),
        })),
    }))
    .filter((t) => t.outs.length);

/** `got`: Pfad zu geladener Textur. Was dort fehlt, wird als fehlend eingetragen. */
export function fromFile(doc, got) {
  const mats = arr(doc.mats)
    .filter((m) => m && typeof m === 'object')
    .map((m) => {
      let src = str(m.src, '');
      const tex = arr(m.tex)
        .filter((t) => t && typeof t.path === 'string')
        .map((t) => {
          const f = got.get(t.path) || lost,
            name = f.name || str(t.name, t.path.split(/[\\/]/).pop()),
            was = str(t.old, t.path);
          const old = was.slice(0, -name.length);
          if (was !== t.path && src.startsWith(old + '|')) src = t.path.slice(0, -name.length) + src.slice(old.length); // Ordner wurde verschoben
          return { ...f, id: 't' + ids.n++, name, path: t.path, kind: one(t.kind, Object.keys(KIND), 'other'), dir: one(t.dir, ['gl', 'dx'], 'gl') };
        });
      const preset = one(m.preset, Object.keys(PRESET), '');
      const outs = arr(m.outs)
        .filter((o) => o && typeof o === 'object')
        .map((o) => {
          const slots = [0, 1, 2, 3].map((c) => {
            const y = arr(o.slots)[c];
            if (!y || typeof y !== 'object') return empty(c === 3 ? 255 : 0);
            const t = Number.isInteger(y.tex) ? arr(m.tex)[y.tex] : null,
              hit = t && tex.find((q) => q.path === t.path);
            return { tex: hit ? hit.id : null, ch: int(y.ch, 0, 0, 3), inv: !!y.inv, val: int(y.val, 0, 0, 255), used: !!y.used };
          });
          return {
            id: 'o' + ids.n++,
            ...setup(o),
            slots,
          };
        });
      return {
        id: 'm' + ids.n++,
        name: str(m.name, 'Paket'),
        src,
        preset,
        on: m.on !== false,
        pat: str(m.pat, ''),
        okay: arr(m.okay).filter((x) => typeof x === 'string'),
        tex,
        outs: outs.length ? outs : outputs(tex, preset || 'gltf'),
      };
    });
  const v = doc.ansicht || {};
  return {
    mats,
    cur: int(v.cur, 0, 0, Math.max(0, mats.length - 1)),
    all: doc.all !== false,
    tree: doc.tree !== false,
    dir: str(doc.dir, ''),
    lay: int(v.lay, 0, 0, 2),
    view: int(v.view, 0, 0, 3),
    r1: num(v.r1, 0.52, 0.2, 0.8),
    r2: num(v.r2, 0.5, 0.2, 0.8),
    light: int(v.light, -34, -180, 180),
    tile: int(v.tile, 1, 1, 4),
  };
}
