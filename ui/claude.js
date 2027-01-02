// Was Claude lesen und ändern kann. Reine Funktionen: Sie bekommen den Stand und liefern Text oder einen neuen Stand.
// Fehler sind Sätze für Claude, damit der nächste Versuch gelingt.
import {
  CH,
  FMT,
  KIND,
  PRESET,
  checks,
  deep,
  depth,
  empty,
  findPreset,
  fmtName,
  hasA,
  ids,
  joinTex,
  kb,
  link,
  lossy,
  ownPresets,
  preset,
  rgb,
  withPreset,
  withoutTex,
  relink,
  PAT,
  fileName,
} from './model.js';
import { findings } from './pruefung.js';

const TYPE = { color: 'farbe', normal: 'normal', pack: 'gepackt' };
const DIR = { gl: 'opengl', dx: 'directx', both: 'beide' };
const LEVEL = ['', 'Warnung', 'Fehler'];
const PAGE = 60;
const back = (o, v) => Object.keys(o).find((k) => o[k] === v);
const low = (x) => String(x).toLowerCase();
const fail = (t) => {
  throw new Error(t);
};
const list = (a) => a.map((x) => '„' + x + '“').join(', ');
export const packs = (n) => (n === 1 ? '1 Paket' : n + ' Pakete');

const finder = (m) => (id) => (id ? m.tex.find((t) => t.id === id) : null);
const issues = (m, o, R) => checks(o, R, finder(m)).filter((c) => c[0]);
const tex = (t) =>
  KIND[t.kind][0] +
  (t.fehlt ? ' (Datei fehlt)' : ' ' + t.w + '×' + t.h + (t.bits === 16 ? ' 16 Bit' : '')) +
  (t.kind === 'normal' ? ' ' + DIR[t.dir] : '');
const how = (o) =>
  fmtName(o) +
  (deep(o) ? ' Bit' : '') +
  (o.fmt === 'webp' || lossy(o) ? (lossy(o) ? ' mit Verlust, Qualität ' + Math.round(o.q) : ' verlustfrei') : '');

export function pick(s, name) {
  if (s.mats[0].leer) fail('Es sind keine Texturen geöffnet. Öffnen kann sie nur der Nutzer.');
  if (name == null) return s.mats[s.cur];
  return s.mats.find((m) => low(m.name) === low(name)) || fail('Das Paket „' + name + '“ gibt es nicht. pakete_lesen zeigt alle Namen.');
}
export const output = (m, name) =>
  m.outs.find((o) => low(o.name) === low(name)) ||
  fail('„' + m.name + '“ hat keine Ausgabe „' + name + '“, nur ' + list(m.outs.map((o) => o.name)) + '.');
export const texture = (m, name) =>
  m.tex.find((t) => low(t.name) === low(name)) ||
  fail('„' + m.name + '“ hat keine Textur „' + name + '“, nur ' + list(m.tex.map((t) => t.name)) + '.');

// ---------- Lesen ----------
/** `result(m, o)`: aktuelles Ergebnis einer Ausgabe oder nichts, solange gerechnet wird */
export function overview(s, result, from = 0) {
  pick(s);
  const m = s.mats[s.cur],
    page = s.mats.slice(from, from + PAGE);
  return {
    offenes_paket: m.name,
    gewaehlte_ausgabe: (m.outs.find((o) => o.id === s.out) || m.outs[0]).name,
    anzahl_pakete: s.mats.length,
    eigene_vorlagen: ownPresets().map((t) => t.name),
    pakete: page.map((x) => ({
      name: x.name,
      im_export: x.on,
      vorlage: preset(x) ? PRESET[preset(x)][0] : 'keine',
      ...(findings(x).length ? { funde: findings(x).map((f) => f.name + ': ' + f.t) } : {}),
      texturen: x.tex.map(tex).join(', '),
      ausgaben: x.outs.map((o) => {
        const R = result(x, o),
          bad = issues(x, o, R).map((c) => LEVEL[c[0]] + ': ' + c[1]);
        return [
          o.name + ': ' + how(o),
          o.type === 'normal' && DIR[o.dir],
          R && !R.fail ? R.W + '×' + R.H + ', ' + kb(R.size) : !R && 'wird berechnet',
          ...bad,
        ]
          .filter(Boolean)
          .join(', ');
      }),
    })),
    ...(from + PAGE < s.mats.length ? { weiter_ab: from + PAGE } : {}),
  };
}
export function details(s, name, result) {
  const m = pick(s, name),
    f = finder(m);
  return {
    name: m.name,
    im_export: m.on,
    vorlage: preset(m) ? PRESET[preset(m)][0] : 'keine',
    dateinamen: m.pat || PAT,
    funde: findings(m).map((f) => f.name + ': ' + f.t + (f.sure ? '' : ' (Verdacht)') + '. ' + f.d),
    texturen: m.tex.map((t) => ({
      textur: t.name,
      art: t.kind,
      ...(t.fehlt ? { datei_fehlt: true } : { breite: t.w, hoehe: t.h, bit: t.bits, alpha: t.alpha }),
      ...(t.kind === 'normal' ? { richtung: DIR[t.dir] } : {}),
    })),
    ausgaben: m.outs.map((o) => {
      const R = result(m, o),
        slot = (y) => {
          const t = f(y.tex);
          return t ? { textur: t.name, quellkanal: CH[y.ch][0], umgekehrt: !!y.inv } : y.used ? { wert: y.val } : 'leer';
        },
        whole = o.type !== 'pack';
      return {
        ausgabe: o.name,
        datei: fileName(m, o, o.dir === 'dx' ? 'dx' : 'gl') + '.' + FMT[o.fmt][1],
        typ: TYPE[o.type],
        format: o.fmt,
        verlustfrei: !lossy(o),
        bit: deep(o) ? 16 : 8,
        ...(lossy(o) ? { qualitaet: Math.round(o.q) } : {}),
        groesse: o.max || 'Original',
        ...(o.type === 'normal' ? { richtung: DIR[o.dir] } : {}),
        kanaele: whole
          ? { RGB: f(o.slots[0].tex) ? { textur: f(o.slots[0].tex).name } : 'leer', A: slot(o.slots[3]) }
          : Object.fromEntries(o.slots.map((y, i) => [CH[i][0], slot(y)])),
        ergebnis: !R
          ? 'wird berechnet'
          : R.fail
            ? 'Fehler: ' + R.fail
            : {
                breite: R.W,
                hoehe: R.H,
                dateigroesse: kb(R.size),
                ...(lossy(o) ? { abweichung: +R.p99.toFixed(2) + (o.type === 'normal' ? ' Grad' : ' von 255') } : {}),
              },
        pruefung: issues(m, o, R).map((c) => LEVEL[c[0]] + ': ' + c[1] + '. ' + c[2]),
      };
    }),
  };
}

// ---------- Ändern ----------
const kindOf = (o, k) => (k === 'alle' ? true : TYPE[o.type] === k);

/** Neue Einstellungen einer Ausgabe. Die Regeln für Qualität sind die gleichen wie in der Oberfläche. */
function settings(m, o, a) {
  const n = { ...o },
    normal = o.type === 'normal',
    who = '„' + m.name + '“, ' + o.name + ': ';
  if (a.format != null) {
    if (!FMT[a.format]) fail('Das Format „' + a.format + '“ gibt es nicht.');
    const loose = a.format === 'jpg' || (a.format === 'webp' && a.verlustfrei === false);
    if (a.format === 'jpg' && a.verlustfrei === true) fail('JPG speichert nie verlustfrei. Nimm png, tiff, tga oder webp.');
    if (a.verlustfrei === false && a.format !== 'jpg' && a.format !== 'webp')
      fail(FMT[a.format][0] + ' ist immer verlustfrei. Mit Verlust gehen jpg und webp.');
    if (loose && normal && a.verlustfrei !== false)
      fail(who + 'Normal Maps bleiben verlustfrei. Will der Nutzer das ausdrücklich anders, setz verlustfrei auf false.');
    n.fmt = a.format;
    n.less = !loose && (a.format !== 'webp' || a.verlustfrei === true || o.fmt !== 'webp' || o.less);
  } else if (a.verlustfrei === true) {
    n.less = true;
    if (n.fmt === 'jpg') n.fmt = 'png';
  } else if (a.verlustfrei === false && o.less) {
    n.less = false;
    n.fmt = o.fmt === 'webp' || hasA(o) ? 'webp' : 'jpg';
  }
  if (n.fmt === 'jpg' && hasA(n)) fail(who + 'JPG hat keinen Kanal A, er ginge verloren. Nimm webp oder png.');
  if (a.bit != null) {
    if (a.bit !== 8 && a.bit !== 16) fail('„bit“ ist 8 oder 16.');
    if (a.bit === 16 && a.format != null && !deep({ ...n, bits: 16 })) fail('16 Bit gehen nur mit png und tiff.');
    n.bits = a.bit;
  }
  if (a.qualitaet != null && lossy(n)) n.q = Math.min(99, Math.max(1, Math.round(a.qualitaet)));
  if (a.groesse != null) {
    if (a.groesse && ![64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384].includes(a.groesse))
      fail('„groesse“ ist 0 oder eine Zweierpotenz von 64 bis 16384.');
    n.max = a.groesse;
  }
  if (a.richtung != null && normal) n.dir = back(DIR, a.richtung) || fail('„richtung“ ist opengl, directx oder beide.');
  if (a.neuer_name != null) n.name = clean(a.neuer_name);
  return n;
}
const clean = (x) =>
  String(x)
    .replace(/[\\/:*?"<>|]/g, '')
    .trim() || fail('Der Name ist leer.');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function channel(m, o, a, notes) {
  const whole = a.kanal === 'RGB',
    c = whole ? 0 : CH.findIndex((x) => x[0] === a.kanal);
  if (c < 0) fail('„kanal“ ist R, G, B, A oder RGB.');
  if (o.type === 'pack' && whole) fail(o.name + ' ist gepackt. Belege R, G, B und A einzeln.');
  if (o.type !== 'pack' && !whole && c < 3) fail(o.name + ' hat nur die Felder RGB und A.');
  const ways = ['bedeutung', 'textur', 'wert'].filter((k) => a[k] != null).concat(a.leeren ? ['leeren'] : []);
  if (ways.length > 1) fail('Nenne für einen Kanal nur eins von ' + list(ways) + '.');
  const src = a.quellkanal == null ? null : CH.findIndex((x) => x[0] === a.quellkanal);
  if (src != null && src < 0) fail('„quellkanal“ ist R, G, B oder A.');
  if (!ways.length && src == null && a.umkehren == null) fail('Dem Schritt kanal fehlt bedeutung, textur, wert oder leeren.');
  let fresh; // drei Stellen für RGB, sonst eine
  if (a.bedeutung != null) {
    const has = whole ? m.tex.some((t) => t.kind === a.bedeutung) : !!link(m.tex, a.bedeutung).tex;
    if (!has && whole) fail('„' + m.name + '“ hat keine Textur der Art ' + a.bedeutung + '.');
    if (!has)
      notes.push('„' + m.name + '“ hat keine passende Textur für ' + a.bedeutung + '. ' + o.name + ' ' + a.kanal + ' hat jetzt einen festen Wert.');
    fresh = whole ? rgb(m.tex, a.bedeutung).slice(0, 3) : [link(m.tex, a.bedeutung)];
  } else if (a.textur != null) {
    const t = texture(m, a.textur);
    fresh = whole
      ? [0, 1, 2].map((ch) => ({ tex: t.id, ch, inv: false, val: 255, used: true }))
      : [{ tex: t.id, ch: 0, inv: false, val: 0, used: true }];
  } else if (a.wert != null) {
    if (!Number.isInteger(a.wert) || a.wert < 0 || a.wert > 255) fail('„wert“ ist eine ganze Zahl von 0 bis 255.');
    fresh = (whole ? [0, 1, 2] : [c]).map(() => ({ ...empty(a.wert), used: true }));
  } else if (a.leeren) fresh = whole ? [empty(0), empty(0), empty(0)] : [empty(c === 3 ? 255 : 0)];
  else fresh = whole ? o.slots.slice(0, 3) : [o.slots[c]];
  if ((src != null || a.umkehren != null) && fresh.some((y) => !y.tex))
    fail('„quellkanal“ und „umkehren“ brauchen eine Textur im Kanal ' + a.kanal + '.');
  if (src != null && whole) fail('„quellkanal“ geht nur bei einem einzelnen Kanal.');
  fresh = fresh.map((y) => ({ ...y, ...(src != null ? { ch: src } : {}), ...(a.umkehren != null ? { inv: a.umkehren } : {}) }));
  const slots = o.slots.map((y, i) => (i >= c && i < c + fresh.length ? fresh[i - c] : y)),
    had = depth(m.tex, o.slots) === 16; // erst mit einer Normal oder Höhe in 16 Bit wechselt auch die Ausgabe
  return { ...o, slots, bits: had ? o.bits : Math.max(o.bits, depth(m.tex, fresh)) };
}

const NEEDS = {
  vorlage: ['vorlage'],
  kanal: ['ausgabe', 'kanal'],
  ausgabe_neu: ['name'],
  ausgabe_entfernen: ['ausgabe'],
  dateiname: ['muster'],
  im_export: ['an'],
  textur: ['textur'],
  textur_verschieben: ['textur', 'nach'],
  textur_entfernen: ['textur'],
};

function describe(a) {
  // kurzer Text für die Karte im Chat
  const w = a.ausgabe || { farbe: 'Farbe', normal: 'Normal', gepackt: 'Gepackte', alle: 'Alle Ausgaben' }[a.typ] || '';
  if (a.aktion === 'vorlage') return 'Vorlage ' + PRESET[findPreset(a.vorlage) || 'gltf'][0];
  if (a.aktion === 'ausgabe') {
    const x = [
      a.format && FMT[a.format][0],
      a.verlustfrei === true ? 'verlustfrei' : a.verlustfrei === false ? 'mit Verlust' : '',
      a.bit != null && a.bit + ' Bit',
      a.qualitaet != null && 'Qualität ' + a.qualitaet,
      a.groesse != null && (a.groesse ? (a.groesse >= 1024 ? a.groesse / 1024 + 'K' : a.groesse) : 'Originalgröße'),
      a.richtung && { opengl: 'OpenGL', directx: 'DirectX', beide: 'OpenGL und DirectX' }[a.richtung],
      a.neuer_name && 'heißt jetzt ' + a.neuer_name,
    ];
    return w + ': ' + x.filter(Boolean).join(', ');
  }
  if (a.aktion === 'kanal')
    return (
      w +
      ' ' +
      a.kanal +
      ': ' +
      (a.bedeutung
        ? a.bedeutung === 'smooth'
          ? 'Smoothness'
          : KIND[a.bedeutung][0]
        : a.textur || (a.wert != null ? 'Wert ' + a.wert : a.leeren ? 'leer' : a.umkehren != null ? 'umgekehrt' : 'Quellkanal ' + a.quellkanal))
    );
  if (a.aktion === 'ausgabe_neu') return 'Neue Ausgabe ' + a.name;
  if (a.aktion === 'ausgabe_entfernen') return w + ' entfernt';
  if (a.aktion === 'dateiname') return 'Dateinamen: ' + (a.muster || PAT);
  if (a.aktion === 'im_export') return a.an ? 'Im Export' : 'Nicht im Export';
  if (a.aktion === 'textur')
    return a.textur + ': ' + [a.art && KIND[a.art][0], a.richtung && (a.richtung === 'directx' ? 'DirectX' : 'OpenGL')].filter(Boolean).join(', ');
  if (a.aktion === 'textur_verschieben') return a.textur + ' liegt in ' + a.nach;
  return a.textur + ' entfernt';
}

/** Alle Schritte oder keiner. Liefert { mats, text, notes }, `mats` ist unverändert dasselbe Objekt, wenn nichts zu tun war. */
export function change(s, steps) {
  pick(s);
  if (!Array.isArray(steps) || !steps.length) fail('„schritte“ ist leer.');
  let mats = s.mats;
  const notes = [],
    lines = [];
  steps.forEach((a, i) => {
    try {
      const before = mats;
      mats = step(mats, a || {}, notes);
      if (mats === before) return;
      const n = before.filter((m) => !mats.includes(m)).length;
      lines.push(
        describe(a) + (n > 1 ? ' (' + packs(n) + ')' : before.length > 1 ? ' (' + (before.find((m) => !mats.includes(m)) || {}).name + ')' : ''),
      );
    } catch (e) {
      fail('Schritt ' + (i + 1) + ': ' + e.message + ' Es wurde nichts geändert.');
    }
  });
  // Zweimal derselbe Name schreibt zweimal dieselbe Datei
  mats.forEach((m) => {
    const seen = new Set();
    m.outs.forEach((o) => {
      if (seen.has(low(o.name)) && !s.mats.includes(m))
        fail('„' + m.name + '“ hätte zwei Ausgaben mit dem Namen „' + o.name + '“. Es wurde nichts geändert.');
      seen.add(low(o.name));
    });
  });
  const more = lines.length - 3;
  return {
    mats,
    notes,
    text: lines.slice(0, 3).join('\n') + (more > 0 ? '\nund ' + (more === 1 ? 'eine weitere Änderung' : more + ' weitere Änderungen') : ''),
  };
}

function step(mats, a, notes) {
  if (!NEEDS[a.aktion] && a.aktion !== 'ausgabe') fail('Die Aktion „' + a.aktion + '“ gibt es nicht.');
  (NEEDS[a.aktion] || []).forEach((k) => a[k] == null && fail('Es fehlt „' + k + '“.'));
  if (!Array.isArray(a.pakete) || !a.pakete.length) fail('„pakete“ fehlt. Nenne Namen oder ["alle"].');
  const every = a.pakete.length === 1 && low(a.pakete[0]) === 'alle' && !mats.some((m) => low(m.name) === 'alle'),
    on = every ? mats : a.pakete.map((n) => pick({ mats, cur: 0 }, n));
  const each = (f) => {
    let any = false;
    const l = mats.map((m) => {
      if (!on.includes(m)) return m;
      const n = f(m);
      if (n === m || same({ ...n, tex: n.tex.map(bare) }, { ...m, tex: m.tex.map(bare) })) return m;
      any = true;
      return n;
    });
    return any ? l : mats;
  };
  const outs = (f, more) => (m) => {
    let any = false;
    const l = m.outs.map((o) => {
      if (a.ausgabe != null ? low(o.name) !== low(a.ausgabe) : !kindOf(o, a.typ)) return o;
      hit++;
      const n = f(m, o);
      if (same(n, o)) return o;
      any = true;
      return n;
    });
    return any ? { ...m, outs: l, ...more } : m;
  };
  let hit = 0;
  const found = (l) =>
    hit
      ? l
      : fail(
          a.ausgabe != null ? 'Keines dieser Pakete hat eine Ausgabe „' + a.ausgabe + '“.' : 'Es gibt hier keine Ausgabe vom Typ „' + a.typ + '“.',
        );

  switch (a.aktion) {
    case 'vorlage': {
      const p =
        findPreset(a.vorlage) || fail('Die Vorlage „' + a.vorlage + '“ gibt es nicht, nur ' + list(Object.values(PRESET).map((x) => x[0])) + '.');
      return each((m) => {
        const n = withPreset(m, p),
          plain = (x) => x.outs.map((o) => ({ ...o, id: '' }));
        return m.preset === n.preset && same(plain(m), plain(n)) ? m : n;
      });
    }
    case 'ausgabe': {
      if (a.ausgabe == null && a.typ == null) fail('Nenne „ausgabe“ oder „typ“.');
      if (!['format', 'bit', 'verlustfrei', 'qualitaet', 'groesse', 'richtung', 'neuer_name'].some((k) => a[k] != null))
        fail('Es fehlt, was sich ändern soll.');
      let dir = false,
        q = false,
        wide = false;
      const l = found(
        each(
          outs((m, o) => {
            const n = settings(m, o, a);
            dir = dir || o.type === 'normal';
            q = q || lossy(n);
            wide = wide || deep(n);
            return n;
          }),
        ),
      );
      if (a.richtung != null && !dir) fail('„richtung“ gilt nur für Normal Maps.');
      if (a.qualitaet != null && !q) fail('„qualitaet“ wirkt nur beim Speichern mit Verlust.');
      if (a.bit === 16 && !wide) fail('16 Bit gehen nur mit png und tiff.');
      return l;
    }
    case 'kanal':
      return found(
        each((m) =>
          outs((x, o) => channel(x, o, a, notes), m.outs.some((o) => low(o.name) === low(a.ausgabe) && o.type === 'pack') ? { preset: '' } : {})(m),
        ),
      );
    case 'ausgabe_neu': {
      const name = clean(a.name);
      return each((m) => ({
        ...m,
        preset: '',
        outs: [
          ...m.outs,
          {
            id: 'o' + ids.n++,
            name,
            type: 'pack',
            slots: [empty(0), empty(0), empty(0), empty(255)],
            fmt: 'png',
            q: 90,
            less: true,
            max: 0,
            dir: 'gl',
            bits: 8,
          },
        ],
      }));
    }
    case 'ausgabe_entfernen':
      return found(
        each((m) => {
          const l = m.outs.filter((o) => low(o.name) !== low(a.ausgabe));
          if (l.length === m.outs.length) return m;
          hit++;
          if (!l.length) fail('„' + m.name + '“ braucht mindestens eine Ausgabe. im_export schaltet das ganze Paket aus.');
          return { ...m, preset: '', outs: l };
        }),
      );
    case 'dateiname': {
      const pat = a.muster ? clean(a.muster) : '';
      if (pat && !/\{\s*ausgabe\s*\}/i.test(pat)) fail('Das Muster braucht {ausgabe}, sonst heißen mehrere Dateien gleich.');
      return each((m) => ({ ...m, pat: pat === PAT ? '' : pat }));
    }
    case 'im_export':
      return each((m) => (m.on === !!a.an ? m : { ...m, on: !!a.an }));
  }
  if (on.length !== 1) fail('Diese Aktion gilt für genau ein Paket.');
  const m = on[0],
    t = texture(m, a.textur);
  if (a.aktion === 'textur') {
    if (a.art == null && a.richtung == null) fail('Es fehlt „art“ oder „richtung“.');
    if (a.art != null && !KIND[a.art]) fail('Die Art „' + a.art + '“ gibt es nicht.');
    const kind = a.art || t.kind;
    if (a.richtung != null && kind !== 'normal') fail('„richtung“ gilt nur für Normal Maps.');
    if (a.richtung === 'beide') fail('Eine Quelldatei ist opengl oder directx.');
    const dir = a.richtung == null ? t.dir : back(DIR, a.richtung) || fail('„richtung“ ist opengl oder directx.');
    return each((q) => {
      const n = { ...q, tex: q.tex.map((x) => (x === t ? { ...x, kind, dir } : x)) };
      return kind === t.kind ? n : relink(n, q);
    });
  }
  if (a.aktion === 'textur_verschieben') {
    const to = pick({ mats, cur: 0 }, a.nach);
    if (to === m) return mats;
    const l = mats.map((q) => (q === m ? withoutTex(q, t.id) : q === to ? joinTex(q, [t]) : q));
    return m.tex.length === 1 ? l.filter((q) => q.id !== m.id) : l;
  }
  if (m.tex.length === 1 && mats.length === 1) fail('Das ist die letzte Textur im Projekt.');
  return m.tex.length === 1 ? mats.filter((q) => q !== m) : each((q) => withoutTex(q, t.id));
}
const bare = (t) => [t.id, t.kind, t.dir]; // ohne Vorschaubild, der Vergleich bleibt schnell
