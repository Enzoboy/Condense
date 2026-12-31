// Findet Texturen, die ein anderes Programm geändert hat. Fragt nur nach Datum und Größe der Dateien.
const GONE = 4; // So viele Runden darf eine Datei fehlen. Viele Programme löschen sie kurz, bevor sie neu speichern
const TRIES = 4; // Halb geschriebene Dateien sind nicht lesbar, darum mehrere Versuche

export class Fresh {
  constructor() {
    this.seen = new Map(); // Pfad: letzter Stand und wie oft er gleich war
    this.fails = new Map(); // Pfad: Stand, der sich nicht lesen ließ, und Zahl der Versuche
  }
  /** Eine Runde. Liefert je Pfad die neuen Angaben, oder `null`, wenn die Datei weg ist */
  async look(tex, kern) {
    const know = new Map(tex.map((t) => [t.path, t])),
      paths = [...know.keys()],
      now = await kern.stamps(paths),
      by = new Map(),
      load = [];
    paths.forEach((p, i) => {
      const t = know.get(p),
        old = this.seen.get(p),
        n = old && old.at === now[i] ? old.n + 1 : 1;
      this.seen.set(p, { at: now[i], n });
      if (now[i] === null) {
        if (!t.fehlt && n >= GONE) by.set(p, null);
      } else if ((t.fehlt || now[i] !== t.stamp) && n > 1) load.push([p, now[i]]); // zweimal gleich: Das andere Programm ist fertig
    });
    for (const p of this.seen.keys()) if (!know.has(p)) this.seen.delete(p);
    let error = '';
    for (const [p, at] of load) {
      const f = this.fails.get(p);
      if (f && f.at === at && f.n >= TRIES) continue;
      try {
        by.set(p, await kern.open(p));
        this.fails.delete(p);
      } catch (e) {
        const n = f && f.at === at ? f.n + 1 : 1;
        this.fails.set(p, { at, n });
        if (n === TRIES) error = p.split(/[\\/]/).pop() + ' ist geändert, aber nicht lesbar: ' + e;
      }
    }
    if (error && !by.size) throw error;
    return by;
  }
  /** `put` tauscht die Texturen in einem Stand aus. Gleiche Stände bleiben gleich, davon leben Verlauf und Speicherzeichen */
  apply(by) {
    const done = new Map(),
      names = new Set(),
      gone = new Set();
    const once = (x, f) => {
      if (!done.has(x)) done.set(x, f(x));
      return done.get(x);
    };
    const tex = (t) => {
      if (!by.has(t.path)) return t;
      const n = by.get(t.path);
      (n ? names : gone).add(t.name);
      return n ? { ...t, ...n, fehlt: false } : { ...t, fehlt: true, stamp: 'fehlt' };
    };
    const mat = (m) => (m.tex.some((t) => by.has(t.path)) ? { ...m, tex: m.tex.map((t) => once(t, tex)) } : m);
    const put = (mats) =>
      mats &&
      once(mats, (l) => {
        const n = l.map((m) => once(m, mat));
        return n.some((m, i) => m !== l[i]) ? n : l;
      });
    return {
      put,
      names, // füllen sich erst durch `put`
      gone,
    };
  }
}
