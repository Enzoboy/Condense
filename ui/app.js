import { Ball } from './ball.js';
import { Log, plain } from './chat.js';
import { change, details, output, overview, packs, pick, texture } from './claude.js';
import { canvasOf, clamp } from './grund.js';
import { IC } from './icons.js';
import { kern } from './kern.js';
import {
  CH,
  FMT,
  KIND,
  LIMIT,
  OK,
  PRESET,
  asPreset,
  checks,
  deep,
  depth,
  empty,
  findPreset,
  fmtName,
  hasA,
  ids,
  joinTex,
  isOwn,
  means,
  fileName,
  relink,
  dims,
  vram,
  short,
  PAT,
  HOLES,
  LAY,
  kb,
  light,
  lossy,
  nf,
  outputs,
  ownId,
  ownPresets,
  preset,
  px,
  setOwn,
  sizes,
  uses,
  withPreset,
  withoutTex,
} from './model.js';
import { guess, guessDir, packName } from './namen.js';
import { fromFile, readPresets, toFile } from './projekt.js';
import { start } from './runtime.js';
import { Fresh } from './frisch.js';
import { Tiles } from './kacheln.js';
import { accept, findings, repair } from './pruefung.js';

const PLAN = { open: 'liegt bereit, nicht gestartet', run: 'läuft', done: 'fertig', part: 'mit Problemen beendet', drop: 'verworfen' };

class App {
  constructor() {
    this.C = new Map();
    this.last = {};
    this.run = {};
    this.hist = [];
    this.redo = [];
    this.el = {};
    this.refs2 = {};
    ['root', 'mid', 'rgt', 'flat', 'ball', 'mini', 'pos', 'ghost', 'talk', 'wire', 'tmp', 'cab'].forEach((k) => {
      this.refs2[k] = (e) => {
        this.el[k] = e;
      };
    });
    this.refs2.cmp = (e) => {
      if (e === this.el.cmp) return;
      this.el.cmp = e;
      if (e)
        e.addEventListener(
          'wheel',
          (w) => {
            w.preventDefault();
            const v = this.v4,
              r = this.full(this.o()),
              n = clamp(v.s * Math.exp(w.deltaY * 0.0015), Math.min(0.03, 60 / ((r && r.W) || 1)), 1);
            v.x += (v.s - n) / 2;
            v.y += (v.s - n) / 2;
            v.s = n;
            this.paint();
          },
          { passive: false },
        );
    };
    this.tiles = new Tiles(() => this.paint());
    this.fresh_ = new Fresh();
    this.wrote = new Map(); // Live-Export: Ausgabe und der Stand, der auf der Festplatte liegt
    this.mine = new Set(); // Dateien, die Condense seit dem Start geschrieben hat
    this.tries = new Map();
    this.log = new Log();
    this.turnNo = 0;
    this.v4 = { x: 0.06, y: 0.06, s: 0.25, cut: 0.5 };
    this.v2 = { z: 0, x: 0, y: 0 };
    this.v3 = { y: 0.5, p: 0.25, z: 1.26 };
    const mats = [this.blank()];
    this.state = {
      mats,
      all: true,
      cur: 0,
      out: mats[0].outs[2].id,
      slot: -1,
      tx: null,
      left: 0,
      dir: localStorage.dir || '',
      side: '',
      mode: 1,
      lay: 0,
      xp: false,
      tree: true,
      fin: {},
      view: 0,
      show: false,
      light: -34,
      tile: 1,
      r1: 0.52,
      r2: 0.5,
      orig: false,
      hot: '',
      pull: '',
      dd: '',
      chat: false,
      cl: '', // Claude Code: '' noch nicht geprüft, missing, signedout, ready
      task: '', // was gerade läuft: check, install, login, ask
      got: 0, // Ergebnis der letzten Installation, 0 heißt gut
      say_: '',
      draft: null,
      tpl: null, // Name der neuen Vorlage, solange das Feld offen ist
      del: '', // Vorlage, die der nächste Klick löscht
      info: '',
      msg: '',
      bad: false,
      prog: 0,
      busy: false,
      live: false,
      file: false,
      tick: 0,
      zoom: this.zoomOf(),
    };
  }
  setState(x) {
    const n = typeof x === 'function' ? x(this.state) : x;
    this.state = { ...this.state, ...n };
    this.redraw();
  }
  blank() {
    const outs = outputs([], 'gltf');
    return { id: 'leer', leer: true, name: '', tex: [], preset: 'gltf', outs, on: false };
  } // vor dem ersten Laden // sofort gültig, auch bei mehreren Aufrufen nacheinander
  zoomOf() {
    return Math.round(clamp((typeof innerWidth === 'number' ? innerWidth : 1600) / 1600, 0.88, 1) * 100) / 100;
  } // 1600 breit wie Matter, darunter rückt alles gemeinsam zusammen
  memo(k, f) {
    if (!this.C.has(k)) {
      if (this.C.size > 220) this.C.delete(this.C.keys().next().value);
      this.C.set(k, f());
    }
    return this.C.get(k);
  }
  big(k, f) {
    const B = (this.big_ = this.big_ || new Map());
    if (B.has(k)) {
      const v = B.get(k);
      B.delete(k);
      B.set(k, v);
      return v;
    }
    if (B.size > 7) B.delete(B.keys().next().value);
    B.set(k, f());
    return B.get(k);
  } // große Bilder, nur wenige zugleich
  m(s) {
    s = s || this.state;
    return s.mats[s.cur];
  }
  o(s) {
    s = s || this.state;
    const m = this.m(s);
    return m.outs.find((x) => x.id === s.out) || m.outs[0];
  }
  find(m) {
    return (id) => (id ? m.tex.find((t) => t.id === id) : null);
  }
  key(m, o) {
    const f = this.find(m);
    return JSON.stringify([
      o.slots,
      o.type,
      o.fmt,
      o.less ? 0 : o.q,
      o.max,
      o.dir,
      deep(o),
      o.slots.map((s) => {
        const t = f(s.tex);
        return t && [t.dir, t.stamp];
      }),
    ]);
  }
  job(m, o, dir) {
    // Auftrag für den Rechenkern
    const f = this.find(m),
      paths = [],
      src = o.slots.map((s) => f(s.tex)),
      g = src[1];
    const slots = o.slots.map((s, i) => {
      const t = src[i];
      if (!t) return { src: null, ch: 0, inv: false, val: s.val };
      let k = paths.indexOf(t.path);
      if (k < 0) k = paths.push(t.path) - 1;
      return { src: k, ch: s.ch, inv: !!s.inv, val: 0 };
    });
    return {
      paths,
      spec: {
        kind: o.type,
        slots,
        alpha: hasA(o),
        fmt: o.fmt,
        lossless: !!o.less,
        q: Math.round(o.q),
        max: o.max,
        bits: deep(o) ? 16 : 8,
        flip: o.type === 'normal' && !!g && g.dir !== (dir || (o.dir === 'dx' ? 'dx' : 'gl')),
      },
    };
  }
  calc(m, o, pixels) {
    const k = this.key(m, o);
    return kern
      .render(this.job(m, o), pixels)
      .catch((e) => ({ W: 0, H: 0, w: 0, h: 0, size: 0, max: 0, mean: 0, p99: 0, fail: String(e) }))
      .then((r) => ({ ...r, k }));
  }
  res(m, o) {
    // letztes Ergebnis sofort, das neue folgt. Pixel bleiben nur beim offenen Paket im Speicher
    if (m.leer) return;
    const k = this.key(m, o),
      h = this.last[o.id],
      me = m.id === this.m().id;
    if (h && h.k === k && (h.out || h.fail || !me)) return h;
    const q = (this.queue = this.queue || []);
    const i = q.findIndex((x) => x[1] === o.id);
    if (this.now === o.id + k) return h;
    if (me && (i < 0 || q.slice(0, i).some((x) => x[0] !== m.id))) {
      if (i >= 0) q.splice(i, 1);
      q.unshift([m.id, o.id]);
    } else if (i < 0) q.push([m.id, o.id]);
    this.work();
    return h;
  }
  async work() {
    if (this.on) return;
    this.on = true;
    while (this.queue.length && !this.busy) {
      const [mi, oi] = this.queue.shift(),
        m = this.state.mats.find((x) => x.id === mi),
        o = m && m.outs.find((x) => x.id === oi);
      if (!o) continue;
      this.now = oi + this.key(m, o);
      const r = await this.calc(m, o, this.m().id === mi),
        me = this.m().id === mi;
      this.now = '';
      this.last[oi] = me ? r : light(r);
      this.setState({ tick: this.state.tick + 1 });
    }
    this.on = false;
  }
  trim() {
    const id = this.m().id;
    this.state.mats.forEach(
      (m) =>
        m.id !== id &&
        m.outs.forEach((o) => {
          const r = this.last[o.id];
          if (r && r.out) this.last[o.id] = light(r);
        }),
    );
  }
  full(o) {
    const r = this.last[o.id];
    return r && r.out ? r : null;
  }
  mini(m, o) {
    // Bild der Ausgabe aus den kleinen Vorschaubildern
    const f = this.find(m);
    return this.memo(
      'm' +
        JSON.stringify([
          o.slots,
          o.slots.map((y) => {
            const t = f(y.tex);
            return t && [t.dir, t.stamp];
          }),
        ]) +
        (o.type === 'normal' && o.dir),
      () => {
        const n = 128,
          c = canvasOf(n, n, (d) => {
            o.slots.slice(0, 3).forEach((y, k) => {
              const t = f(y.tex),
                p = t && t.pv;
              for (let j = 0; j < n; j++)
                for (let i = 0; i < n; i++) {
                  let v = p ? p.d[(Math.floor((j * p.h) / n) * p.w + Math.floor((i * p.w) / n)) * 4 + y.ch] : y.val;
                  if (y.inv || (t && o.type === 'normal' && k === 1 && t.dir !== (o.dir === 'dx' ? 'dx' : 'gl'))) v = 255 - v;
                  d[(j * n + i) * 4 + k] = v;
                }
            });
            for (let i = 3; i < d.length; i += 4) d[i] = 255;
          });
        return 'url(' + c.toDataURL() + ')';
      },
    );
  }
  openP(i) {
    const x = this.state.mats[i];
    if (!x) return;
    this.setState({ cur: i, out: (x.outs.find((o) => o.name === this.o().name) || x.outs[0]).id, slot: -1, tx: null, left: 0 });
    this.trim();
  }
  share(x) {
    // Format, Größe und Richtung: für alle Pakete oder nur für dieses
    const o = this.o(),
      s = this.state;
    this.save();
    this.setState({
      mats: s.mats.map((m, i) =>
        i === s.cur || s.all
          ? { ...m, outs: m.outs.map((q) => (q.id === o.id || (i !== s.cur && q.name === o.name && q.type === o.type) ? { ...q, ...x } : q)) }
          : m,
      ),
    });
  }
  move(tid, i) {
    // Textur in ein anderes Paket legen
    const s = this.state,
      a = this.m(),
      t = a.tex.find((q) => q.id === tid),
      b = s.mats[i];
    if (!t || !b || b === a) return;
    this.save();
    let mats = s.mats.map((m) => (m === a ? withoutTex(m, tid) : m === b ? joinTex(m, [t]) : m));
    if (a.tex.length === 1) mats = mats.filter((m) => m.id !== a.id);
    const cur = mats.findIndex((m) => m.id === (a.tex.length === 1 ? b.id : a.id));
    this.setState({
      mats,
      cur,
      out: (mats[cur].outs.find((o) => o.id === s.out) || mats[cur].outs[0]).id,
      tx: null,
      msg: t.name + ' liegt jetzt in ' + b.name + '.',
      bad: false,
    });
    this.trim();
  }
  thumb(t, ch, inv) {
    return this.memo('t' + t.id + t.stamp + ch + inv, () => {
      const p = t.pv,
        d = canvasOf(p.w, p.h, (q) => {
          for (let i = 0; i < q.length; i += 4) {
            for (let c = 0; c < 3; c++) {
              const v = p.d[i + (ch < 0 ? c : ch)];
              q[i + c] = inv ? 255 - v : v;
            }
            q[i + 3] = 255;
          }
        });
      return 'url(' + d.toDataURL('image/png') + ')';
    });
  }
  // ---------- Verlauf und Änderungen ----------
  snap() {
    const { mats, cur, out, slot, tx } = this.state;
    return { mats, cur, out, slot, tx };
  }
  save() {
    this.hist.push(this.snap());
    if (this.hist.length > 80) this.hist.shift();
    this.redo = [];
  }
  step(a, b, word) {
    const h = a.pop();
    if (!h) return this.say(word === 'z' ? 'Nichts zum Zurücknehmen.' : 'Nichts zum Wiederholen.');
    b.push(this.snap());
    this.setState({ ...h, draft: null, msg: word === 'z' ? 'Rückgängig gemacht.' : 'Wiederholt.', bad: false });
  }
  say(msg, bad) {
    this.setState({ msg, bad: !!bad });
  }
  mat(f, x) {
    this.setState((s) => ({ mats: s.mats.map((m, i) => (i === s.cur ? f(m) : m)), ...x }));
  }
  put(id, x, more) {
    this.mat((m) => ({ ...m, outs: m.outs.map((o) => (o.id === id ? { ...o, ...(typeof x === 'function' ? x(o) : x) } : o)) }), more);
  }
  edit(x) {
    this.share(x);
  }
  slots(id, f, more) {
    this.put(id, (o) => ({ slots: o.slots.map(f) }), more);
    this.mat((m) => ({ ...m, preset: this.o().type === 'pack' ? '' : m.preset }));
  }
  assign(tid, id, c) {
    // Textur auf ein Feld legen
    const m = this.m(),
      t = m.tex.find((q) => q.id === tid),
      o = m.outs.find((q) => q.id === id);
    if (!t || !o) return;
    this.save();
    const whole = o.type !== 'pack' && c < 3;
    this.put(
      id,
      {
        slots: o.slots.map((s, i) =>
          whole && i < 3
            ? { tex: tid, ch: i, inv: false, val: 255, used: true }
            : i === c
              ? { tex: tid, ch: t.kind === 'other' || LAY[t.kind] ? c : 0, inv: false, val: 0, used: true }
              : s,
        ),
        bits: depth(m.tex, o.slots) === 16 ? o.bits : Math.max(o.bits, depth([t], [{ tex: tid }])),
      },
      { out: id, slot: c, tx: null, side: '' },
    );
    this.mat((q) => ({ ...q, preset: o.type === 'pack' ? '' : q.preset }));
    this.say(t.name + ' liegt auf ' + o.name + ' ' + (whole ? 'RGB' : CH[c][0]) + '.');
  }
  unplug(id, c, more) {
    const o = this.m().outs.find((q) => q.id === id),
      w = o.type !== 'pack' && c < 3;
    this.mat(
      (m) => ({
        ...m,
        preset: o.type === 'pack' ? '' : m.preset,
        outs: m.outs.map((q) => (q.id === id ? { ...q, slots: q.slots.map((y, i) => (i === c || (w && i < 3) ? empty(i === 3 ? 255 : 0) : y)) } : q)),
      }),
      more,
    );
  }
  plug(p, to) {
    // Kabel vom Kanal p: umstecken, tauschen, lösen
    const outs = this.m().outs,
      [o, c] = to.split('|'),
      one = (id, i) => outs.find((q) => q.id === id).type === 'pack' || i === 3;
    if (!p.at) {
      if (o === 'tex') this.assign(c, p.o, p.c);
      return;
    }
    if (!to) {
      this.save();
      return this.unplug(p.o, p.c, { out: p.o, slot: -1, tx: null, msg: 'Kabel gelöst.', bad: false });
    }
    if (o === 'tex' || o === 'pkg' || (o === p.o && +c === p.c)) return;
    if (one(p.o, p.c) && one(o, +c)) return this.swap(p.o, p.c, o, +c);
    this.assign(p.at, o, +c);
    this.unplug(p.o, p.c);
  }
  port(id) {
    // Anschluss am linken Rand der Mitte, auf Höhe der Textur in der Liste
    const e = this.el.wire.querySelector('[data-w="' + id + '"]');
    if (!e) return null;
    const v = e.closest('[data-view]').getBoundingClientRect(),
      q = e.getBoundingClientRect(),
      y = q.top + q.height / 2;
    return [this.el.mid.getBoundingClientRect().left + 16 * this.state.zoom, clamp(y, v.top, v.bottom), y >= v.top && y <= v.bottom];
  }
  cables() {
    // zeichnet die Kabel von der Liste zu den Kanälen, nach jeder Änderung und beim Scrollen
    const W = this.el.wire,
      svg = this.el.cab;
    if (!W || !svg) return;
    const b = W.getBoundingClientRect(),
      k = b.width / W.offsetWidth || 1,
      NS = 'http://www.w3.org/2000/svg',
      L = this.state.lay === 2 ? [] : this.lines || [];
    const P = this.state.lay === 2 ? [] : this.ports || [],
      fit = (g, n, tag) => {
        while (g.childNodes.length > n) g.lastChild.remove();
        while (g.childNodes.length < n) g.appendChild(document.createElementNS(NS, tag));
      };
    if (!svg.firstChild) fit(svg, 2, 'g');
    const lines = svg.firstChild,
      dots = svg.lastChild;
    fit(lines, L.length * 2, 'path');
    fit(dots, P.length, 'circle');
    const at = (q) => {
      const e = W.querySelector(q + ' .pt');
      if (!e) return null;
      const v = e.closest('[data-view]').getBoundingClientRect(),
        r = e.getBoundingClientRect(),
        y = r.top + r.height / 2;
      return [(r.left + r.width / 2 - b.left) / k, (clamp(y, v.top, v.bottom) - b.top) / k, y >= v.top && y <= v.bottom];
    };
    const from = (id) => {
      const q = this.port(id);
      return q && [(q[0] - b.left) / k, (q[1] - b.top) / k, q[2]];
    };
    P.forEach((t, i) => {
      const c = dots.childNodes[i],
        q = from(t.id),
        hide = !q || !q[2];
      if (q) {
        c.setAttribute('cx', q[0]);
        c.setAttribute('cy', q[1]);
      }
      c.setAttribute('r', 4);
      c.setAttribute('data-info', t.info);
      c.setAttribute('data-slot', 'tex|' + t.id);
      c.setAttribute(
        'style',
        'fill:' + t.col + ';stroke:transparent;stroke-width:14;cursor:grab;touch-action:none;' + (hide ? 'display:none' : 'pointer-events:all'),
      );
      c.onpointerdown = t.grab;
    });
    L.forEach((l, i) => {
      const p = lines.childNodes[i * 2],
        h = lines.childNodes[i * 2 + 1],
        a = from(l.tex),
        z = at('[data-slot="' + l.to + '"]'),
        off = !a || !z || this.state.pull === l.to,
        x = off ? 0 : (z[0] - a[0]) / 2,
        d = off ? 'M0 0' : 'M' + a[0] + ' ' + a[1] + 'C' + (a[0] + x) + ' ' + a[1] + ' ' + (z[0] - x) + ' ' + z[1] + ' ' + z[0] + ' ' + z[1];
      p.setAttribute('d', d);
      p.setAttribute('style', 'stroke:' + l.col + ';stroke-width:' + (l.on ? 3 : 1.6) + ';opacity:' + (off ? 0 : a[2] && z[2] ? 1 : 0.25));
      h.setAttribute('d', d);
      h.setAttribute('data-info', l.info);
      h.setAttribute(
        'style',
        'stroke:transparent;stroke-width:11;cursor:grab;touch-action:none;pointer-events:' + (off || this.drag ? 'none' : 'stroke'),
      );
      h.onpointerdown = l.grab;
    });
  }
  wires(m, o, f, T) {
    // Texturen der Liste und ihre Kabel
    const s = this.state,
      rank = ['color', 'normal', 'ao', 'rough', 'gloss', 'metal', 'height'],
      k = (t) => (t.kind === 'other' ? 9 : LAY[t.kind] ? 8 : rank.indexOf(t.kind)),
      odd = new Map(findings(m).map((x) => [x.tex, x.t])),
      list = m.tex.slice().sort((a, b) => k(a) - k(b)),
      lines = [],
      used = {};
    m.outs.forEach((x) => {
      const pk = x.type === 'pack',
        cs = pk ? [0, 1, 2, 3] : x.type === 'color' || hasA(x) ? [0, 3] : [0];
      cs.forEach((c) => {
        const y = x.slots[c],
          t = f(y.tex),
          w = !pk && c < 3;
        if (!t) return;
        const col = w ? '#e9e9e9' : CH[c][1];
        (used[y.tex] = used[y.tex] || []).push(col);
        lines.push({
          tex: y.tex,
          to: x.id + '|' + c,
          col,
          on: T ? T.id === y.tex : x.id === o.id && s.slot === c,
          info:
            'Kabel|' +
            KIND[t.kind][0] +
            ' liegt auf ' +
            x.name +
            ' ' +
            (w ? 'RGB' : CH[c][0]) +
            '.|Ziehen steckt das Kabel um. Im leeren Raum löst es sich.',
          grab: (e) => this.grab(e, { o: x.id, c, w, col, at: y.tex }, '', () => this.setState({ out: x.id, slot: c, tx: null, side: '' })),
        });
      });
    });
    this.lines = lines;
    this.ports = list.map((t) => {
      const u = used[t.id],
        col = u ? u[0] : '#757575';
      return {
        id: t.id,
        col,
        info: KIND[t.kind][0] + '|Anschluss der Textur.|Zieh von hier ein Kabel auf einen Kanal.',
        grab: (e) =>
          this.grab(e, { tex: t.id, col: u ? u[0] : '#e9e9e9', at: t.id }, this.thumb(t, -1, false), () =>
            this.setState({ tx: t.id, slot: -1, side: '' }),
          ),
      };
    });
    return {
      texs: list.map((t) => {
        const img = this.thumb(t, -1, false),
          u = used[t.id],
          tap = () => this.setState({ tx: t.id, slot: -1, side: '' }),
          src = s.slot >= 0 && !T && o.slots[s.slot].tex === t.id;
        return {
          px: px(t),
          odd: odd.has(t.id) ? IC.warn : '',
          cls: 'tx' + ((T && T.id === t.id) || src ? ' on' : '') + (s.hot === 'tex|' + t.id ? ' hot' : ''),
          id: 'tex|' + t.id,
          w: t.id,
          img: 'background-image:' + img,
          t: KIND[t.kind][0],
          dot: KIND[t.kind][1],
          icon: IC['k_' + t.kind],
          pc: u ? u[0] : '#595959',
          info:
            KIND[t.kind][0] +
            '|' +
            nf(t.w) +
            ' × ' +
            nf(t.h) +
            '|' +
            (uses(m, t)
              .map((q) => q[0])
              .join(' und ') || 'Zieh ein Kabel auf einen Kanal.') +
            '|' +
            t.id,
          grab: (e) => this.grab(e, { tex: t.id, col: u ? u[0] : '#e9e9e9', at: t.id }, img, tap),
          enter: (e) => {
            if (e.key === 'Enter') tap();
          },
        };
      }),
    };
  }
  swap(a, ai, b, bi) {
    const m = this.m(),
      A = m.outs.find((q) => q.id === a),
      B = m.outs.find((q) => q.id === b),
      x = A.slots[ai],
      y = B.slots[bi];
    this.save();
    this.mat(
      (q) => ({
        ...q,
        preset: '',
        outs: q.outs.map((o) => ({ ...o, slots: o.slots.map((s, i) => (o.id === a && i === ai ? y : o.id === b && i === bi ? x : s)) })),
      }),
      { out: b, slot: bi, tx: null },
    );
    this.say(y.tex ? CH[ai][0] + ' und ' + CH[bi][0] + ' getauscht.' : 'Kabel umgesteckt: ' + CH[ai][0] + ' nach ' + CH[bi][0] + '.');
  }
  preset(p) {
    this.save();
    this.lastPreset = p;
    const s = this.state;
    const mats = s.mats.map((m, i) => {
      if (i !== s.cur && !s.all) return m;
      return withPreset(m, p);
    });
    this.setState({
      mats,
      out: (mats[s.cur].outs[2] || mats[s.cur].outs[0]).id,
      slot: -1,
      tx: null,
      msg: PRESET[p][0] + (s.all ? ' gilt für alle Pakete.' : ' gilt für ' + mats[s.cur].name + '.'),
      bad: false,
    });
  }
  // ---------- Eigene Vorlagen ----------
  nameTpl() {
    if (this.m().leer) return this.say('Öffne zuerst Texturen.', true);
    const p = preset(this.m());
    this.setState({ tpl: isOwn(p) ? PRESET[p][0] : '', dd: '', del: '' });
    setTimeout(() => {
      const e = this.el.root.querySelector('.nm');
      if (e) {
        e.focus();
        e.select();
      }
    }, 40);
  }
  async keepTpl() {
    const name = (this.state.tpl || '').trim().replace(/\s+/g, ' '),
      hit = name && findPreset(name),
      m = this.m();
    if (!name) return this.say('Gib der Vorlage einen Namen.', true);
    if (hit && !isOwn(hit)) return this.say('Der Name „' + name + '“ gehört schon einer festen Vorlage.', true);
    const list = ownPresets()
      .filter((t) => ownId(t.name) !== hit)
      .concat({ name, outs: asPreset(m), pat: m.pat || '' })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    try {
      await kern.savePresets(list);
    } catch (e) {
      return this.say('Die Vorlage ist nicht gespeichert. ' + e, true);
    }
    setOwn(list);
    this.save();
    this.lastPreset = ownId(name);
    this.setState((s) => ({
      mats: s.mats.map((q) => (q.id === m.id ? { ...q, preset: ownId(name) } : q)),
      tpl: null,
      msg: 'Vorlage ' + name + (hit ? ' ersetzt.' : ' gespeichert.'),
      bad: false,
    }));
    this.el.root.focus({ preventScroll: true });
  }
  async dropTpl() {
    // Löschen geht nicht mit Strg + Z zurück, darum zwei Klicks
    const p = preset(this.m());
    if (!isOwn(p)) return;
    clearTimeout(this.delT);
    if (this.state.del !== p) {
      this.setState({ del: p, msg: 'Klick noch einmal, dann ist die Vorlage ' + PRESET[p][0] + ' gelöscht.', bad: true });
      this.delT = setTimeout(() => this.setState({ del: '' }), 4000);
      return;
    }
    const name = PRESET[p][0],
      list = ownPresets().filter((t) => ownId(t.name) !== p);
    try {
      await kern.savePresets(list);
    } catch (e) {
      return this.say('Die Vorlage ist noch da. ' + e, true);
    }
    setOwn(list);
    if (this.lastPreset === p) this.lastPreset = '';
    this.setState({ del: '', msg: 'Vorlage ' + name + ' gelöscht.', bad: false });
  }
  add() {
    if (this.m().leer) return;
    this.save();
    const o = {
      id: 'o' + ids.n++,
      name: 'Maske',
      type: 'pack',
      slots: [empty(0), empty(0), empty(0), empty(255)],
      fmt: 'png',
      q: 90,
      less: true,
      max: 0,
      dir: 'gl',
      bits: 8,
    };
    this.mat((m) => ({ ...m, preset: '', outs: [...m.outs, o] }), {
      out: o.id,
      slot: 0,
      tx: null,
      side: '',
      msg: 'Neue Textur. Zieh Kabel auf R, G, B oder A.',
      bad: false,
    });
    setTimeout(() => {
      const c = this.el.root.querySelector('.out.on');
      if (c) c.scrollIntoView({ block: 'nearest' });
    }, 60);
  }
  drop() {
    const s = this.state,
      m = this.m(),
      o = this.o();
    if (s.tx) {
      this.save();
      let mats = s.mats.map((q) => (q === m ? withoutTex(q, s.tx) : q));
      if (m.tex.length === 1) mats = mats.filter((q) => q.id !== m.id);
      if (!mats.length) mats = [this.blank()];
      const cur = Math.min(s.cur, mats.length - 1);
      this.setState({
        mats,
        cur,
        out: (mats[cur].outs.find((q) => q.id === s.out) || mats[cur].outs[0]).id,
        tx: null,
        xp: s.xp && !mats[0].leer,
        msg: m.tex.length === 1 ? 'Paket ' + m.name + ' entfernt.' : 'Textur entfernt.',
        bad: false,
      });
      return this.trim();
    }
    if (s.slot >= 0) {
      this.save();
      const w = o.type !== 'pack' && s.slot < 3;
      return this.slots(o.id, (y, i) => (i === s.slot || (w && i < 3) ? { ...empty(i === 3 ? 255 : 0) } : y), { msg: 'Kanal geleert.', bad: false });
    }
    if (m.outs.length < 2) return this.say('Eine Ausgabe muss bleiben.', true);
    this.save();
    this.mat((q) => ({ ...q, preset: '', outs: q.outs.filter((x) => x.id !== o.id) }), { msg: o.name + ' entfernt.', bad: false });
  }
  // ---------- Prüfung ----------
  found() {
    // Funde aller Pakete, gleiche Arten zusammen
    const s = this.state,
      G = new Map();
    s.mats.forEach((m, i) =>
      findings(m).forEach((x) => {
        if (!G.has(x.type + x.t)) G.set(x.type + x.t, []);
        G.get(x.type + x.t).push({ ...x, i, m });
      }),
    );
    return [...G.values()];
  }
  settle(list, f, msg) {
    // `f` ändert ein Paket für einen Fund. Ein Klick ist ein Schritt für Strg + Z
    this.save();
    this.setState((s) => ({
      mats: s.mats.map((m) => list.filter((x) => x.m.id === m.id).reduce((q, x) => f(q, x.key), m)),
      fin: {},
      msg,
      bad: false,
    }));
  }
  review() {
    const open = (x) => () => {
      this.openP(x.i);
      this.setState(x.out ? { out: x.out, tx: null, slot: -1 } : { tx: x.tex, slot: -1 });
    };
    const show = (x) => (x.out ? x.m.name + ', ' + x.name : x.name);
    return this.found().map((l) => ({
      t: l[0].t,
      d: l[0].d,
      c: l[0].sure ? '#e9e9e9' : '#e0a845',
      icon: l[0].sure ? IC.warn : IC.help,
      k: l[0].sure ? '' : 'Verdacht',
      fix: l[0].fix ? l[0].fixT + (l.length > 1 ? ' (' + l.length + ')' : '') : '',
      fixI: l[0].fixT + '|Behebt ' + (l.length > 1 ? 'alle ' + l.length + ' Funde dieser Art.' : 'diesen Fund.') + '|Strg + Z nimmt es zurück.',
      go: () => this.settle(l, repair, l[0].fixT + ': ' + (l.length > 1 ? l.length + ' Funde' : show(l[0])) + ' behoben.'),
      no: () => this.settle(l, accept, 'Ausgeblendet. Strg + Z holt es zurück.'),
      rows: l.slice(0, 40).map((x) => ({ t: show(x), go: open(x) })),
      more: l.length > 40 ? 'und ' + (l.length - 40) + ' weitere' : '',
    }));
  }
  // ---------- Live-Export ----------
  async goLive() {
    const s = this.state;
    if (s.live) return this.setState({ live: false, msg: 'Live-Export ist aus.', bad: false });
    if (this.m().leer) return this.say('Öffne zuerst Texturen.', true);
    if (!s.dir && !(await this.folder())) return;
    this.wrote.clear();
    this.tries.clear();
    this.pend = '';
    this.setState({ live: true, msg: 'Live-Export ist an. Jede Änderung geht sofort in den Zielordner.', bad: false });
  }
  sig(m, o) {
    // Alles, was den Inhalt oder den Ort der Datei bestimmt
    const s = this.state;
    return this.key(m, o) + JSON.stringify(this.parts(m, o, s.dir).map((p) => p.target));
  }
  async livePulse() {
    const s = this.state;
    if (!s.live || this.busy || this.loading || this.drag || this.held || s.draft || this.m().leer) return;
    const jobs = s.mats.filter((m) => m.on).flatMap((m) => m.outs.filter((o) => this.wrote.get(o.id) !== this.sig(m, o)).map((o) => [m, o]));
    if (!jobs.length) return;
    // Erst wenn sich eine Runde lang nichts ändert und alles gerechnet ist
    const now = jobs.map(([m, o]) => o.id + this.sig(m, o)).join();
    const calm = now === this.pend && jobs.every(([m, o]) => this.current(m, o));
    this.pend = now;
    if (!calm) return;
    await this.write(
      s.mats.filter((m) => m.on),
      0,
      new Set(jobs.map(([, o]) => o.id)),
    );
    const left = jobs.some(([m, o]) => this.wrote.get(o.id) !== this.sig(m, o) && !this.tries.has(o.id));
    // Nichts geschrieben und kein Fehler: abgelehnt, abgebrochen oder gleiche Namen. Sonst käme die Frage immer wieder
    if (left && s.mats === this.state.mats && s.dir === this.state.dir)
      this.setState({ live: false, msg: 'Live-Export ist aus. ' + this.state.msg, bad: true });
  }
  // ---------- Claude ----------
  openChat() {
    const s = this.state;
    if (this.m().leer) return this.say('Öffne zuerst Texturen.', true);
    this.setState({ chat: !s.chat, lay: !s.chat && s.lay === 1 ? 0 : s.lay });
    if (s.chat) return;
    if (!s.cl && !s.task) this.setup('check');
    this.focusChat();
  }
  focusChat() {
    setTimeout(() => {
      const e = this.el.root.querySelector('.say input'),
        a = document.activeElement;
      if (e && !this.drag && !(a && a.tagName === 'INPUT' && a !== e)) e.focus({ preventScroll: true });
    }, 50);
  }
  async setup(task) {
    // Claude Code suchen, installieren oder anmelden. Danach steht der Zustand neu fest
    if (this.state.task) return;
    this.setState({ task });
    let got = 0;
    try {
      if (task !== 'check') {
        const code = await kern.claudeSetup(task === 'install');
        if (task === 'install') got = code == null ? -1 : code;
      }
    } catch (e) {
      if (task === 'install') got = -1;
      else this.say(String(e), true);
    }
    let cl = 'missing';
    try {
      cl = await kern.claudeState();
    } catch {}
    this.setState({ task: '', cl, got: cl === 'missing' ? got : 0 });
    if (cl === 'ready') this.focusChat();
  }
  async ask(t) {
    t = t.trim();
    if (!t || this.state.task || this.state.cl !== 'ready') return;
    const run = ++this.turnNo;
    this.log.ask(t);
    this.stick = true;
    this.setState({ task: 'ask', say_: '' });
    try {
      await kern.claudeSend(t, this.log.session, run);
    } catch (e) {
      if (run !== this.turnNo) return;
      this.log.does = '';
      this.log.problem(String(e));
      this.setState({ task: '', say_: t });
    }
  }
  heard(e) {
    if (e.run !== this.turnNo) return;
    this.log.line(e.line);
    this.setState({ tick: this.state.tick + 1 });
  }
  done(e) {
    if (e.run !== this.turnNo) return;
    const L = this.log,
      x = { task: '' };
    L.does = '';
    if (L.signedOut) {
      // Die Nachricht geht nicht verloren, sie steht nach dem Anmelden wieder im Feld
      x.cl = 'signedout';
      const i = L.items.map((q) => q.kind).lastIndexOf('me');
      if (i >= 0 && i === L.items.length - 1) x.say_ = L.items.pop().t;
    } else if (e.stopped && !L.ended) L.problem('Angehalten. Was schon geändert ist, bleibt.');
    else if (!L.ended) {
      L.session = '';
      L.problem('Claude Code hat sich unerwartet beendet. ' + plain(e.note || ''));
    }
    this.setState(x);
    this.focusChat();
  }
  newChat() {
    if (this.state.task) return;
    this.log = new Log();
    this.setState({ tick: this.state.tick + 1 });
    this.focusChat();
  }
  async tool({ id, tool, args }) {
    let r;
    try {
      r = await this.use(tool, args || {});
    } catch (e) {
      r = { content: [{ type: 'text', text: (e && e.message) || String(e) }], isError: true };
    }
    if (!r.content) r = { content: [{ type: 'text', text: JSON.stringify(r) }] };
    kern.claudeResult(id, r);
  }
  async until(f, ms) {
    const end = Date.now() + ms;
    while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 60));
    return f();
  }
  async use(tool, a) {
    const now = (m, o) => this.current(m, o),
      calm = (l) => l.every((m) => m.outs.every((o) => now(m, o)));
    if (!(await this.until(() => !this.loading, 20000))) throw new Error('Condense lädt gerade Dateien. Versuch es später noch einmal.');
    if (tool === 'pakete_lesen') {
      const m = a.paket != null && pick(this.state, a.paket);
      if (m && !now(m, m.outs[0])) this.queue = [...m.outs.map((o) => [m.id, o.id]), ...(this.queue || [])];
      this.work();
      await this.until(() => calm(m ? this.state.mats.filter((x) => x.id === m.id) : this.state.mats), 20000);
      return m
        ? details(this.state, a.paket, now)
        : {
            ...overview(this.state, now, a.ab || 0),
            zielordner_gewaehlt: !!this.state.dir,
            live_export: this.state.live ? 'an, jede Änderung wird sofort exportiert' : 'aus',
            exportkarten: this.log.items.filter((x) => x.kind === 'plan').map((x) => PLAN[x.state] + (x.note ? ': ' + x.note : '')),
          };
    }
    if (tool === 'vorschau_ansehen') return this.picture(a);
    // Beim Ziehen und Tippen hat der Nutzer Vorrang
    if (!(await this.until(() => !this.drag && !this.held && !this.state.draft, 20000)))
      throw new Error('Der Nutzer arbeitet gerade selbst. Versuch es noch einmal.');
    if (this.busy) throw new Error('Der Export läuft gerade. Danach geht es weiter.');
    if (tool === 'export_vorschlagen') return this.offer(a);
    if (tool !== 'pakete_aendern') throw new Error('Dieses Werkzeug gibt es nicht.');
    const s = this.state,
      { mats, text, notes } = change(s, a.schritte);
    if (mats === s.mats) return { ergebnis: 'Es war schon alles so eingestellt. Es wurde nichts geändert.' };
    this.save();
    const old = this.m(),
      cur = Math.max(
        0,
        mats.findIndex((m) => m.id === old.id),
      ),
      o = mats[cur].outs.find((x) => x.id === s.out) || mats[cur].outs.find((x) => x.name === this.o().name) || mats[cur].outs[0];
    this.setState({
      mats,
      cur,
      out: o.id,
      slot: o.id === s.out ? s.slot : -1,
      tx: s.tx && mats[cur].tex.some((t) => t.id === s.tx) ? s.tx : null,
      fin: {},
      msg: 'Claude hat etwas geändert.',
      bad: false,
    });
    this.trim();
    this.log.add({ kind: 'change', t: text, before: s.mats, after: mats });
    return {
      ergebnis: 'Geändert.',
      aenderungen: text,
      ...(notes.length ? { hinweise: notes.slice(0, 20) } : {}),
      weiter: 'pakete_lesen zeigt neue Dateigrößen und Fehler.',
    };
  }
  async picture(a) {
    const s = this.state,
      m = pick(s, a.paket),
      n = clamp(Math.round(a.groesse || 512), 128, 1024),
      look = (c, more) => ({
        content: [
          { type: 'image', mimeType: 'image/png', data: c.toDataURL('image/png').split(',')[1] },
          { type: 'text', text: JSON.stringify({ paket: m.name, ...more }) },
        ],
      });
    if (a.ausgabe == null && a.textur == null) {
      const g = {};
      for (const o of m.outs) {
        const r = this.full(o);
        g[o.id] = r && r.k === this.key(m, o) ? r : await this.calc(m, o, true);
      }
      m.outs.forEach((o) => g[o.id].fail && delete g[o.id]);
      const B = new Ball(null),
        dir = this.dress(B, m, g),
        shape = Math.max(0, ['kugel', 'wuerfel', 'flaeche'].indexOf(a.form));
      const c = canvasOf(n, n, (d) => {
        for (let i = 0; i < d.length; i++) d[i] = i % 4 === 3 ? 255 : 34;
      });
      c.getContext('2d').drawImage(B.still(n, { shape, show: 0, y: 0.5, p: 0.25, z: 1.12, l: -34, t: 1, dir }), 0, 0);
      return look(c, { zeigt: 'Material mit allen Ausgaben' });
    }
    let r, name, job, side;
    if (a.ausgabe != null) {
      const o = output(m, a.ausgabe);
      name = o.name;
      r = this.full(o);
      if (!r || r.k !== this.key(m, o)) r = await this.calc(m, o, true);
      if (r.fail) throw new Error(name + ' lässt sich nicht berechnen: ' + r.fail);
      job = this.job(m, o);
      side = lossy(o) ? 'out' : 'raw';
      r = { w: r.w, h: r.h, d: r.out, W: r.W, H: r.H };
    } else {
      const t = texture(m, a.textur);
      if (t.fehlt) throw new Error('Die Datei ' + t.name + ' fehlt.');
      name = t.name;
      const slot = (ch) => ({ tex: t.id, ch, inv: false, val: 0, used: true });
      job = this.job(m, { type: 'pack', slots: [0, 1, 2, 3].map(slot), fmt: 'png', less: true, q: 90, max: 0, dir: 'gl', bits: 8 });
      side = 'before';
      r = await kern.before(job);
    }
    let q = Array.isArray(a.ausschnitt) && a.ausschnitt.length === 4 ? a.ausschnitt : [0, 0, 1, 1];
    if (r.W > r.w && (q[2] < 1 || q[3] < 1)) {
      // Das Vorschaubild ist verkleinert, der Ausschnitt kommt darum aus dem vollen Bild
      const x = Math.floor(clamp(q[0], 0, 1) * (r.W - 1)),
        y = Math.floor(clamp(q[1], 0, 1) * (r.H - 1)),
        p = await kern.part(job, side, x, y, Math.max(1, Math.round(q[2] * r.W)), Math.max(1, Math.round(q[3] * r.H)), 2 * n);
      r = { w: p.w, h: p.h, d: p.d, W: r.W, H: r.H };
      q = [0, 0, 1, 1];
    }
    const ch = 'RGBA'.indexOf(a.kanal && a.kanal !== 'RGB' ? a.kanal : '-'),
      x = Math.floor(clamp(q[0], 0, 1) * (r.w - 1)),
      y = Math.floor(clamp(q[1], 0, 1) * (r.h - 1)),
      w = clamp(Math.round(q[2] * r.w), 1, r.w - x),
      h = clamp(Math.round(q[3] * r.h), 1, r.h - y),
      stat = [0, 1, 2, 3].map(() => [255, 0, 0]);
    const im = canvasOf(w, h, (d) => {
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            const p = ((y + j) * r.w + x + i) * 4,
              e = (j * w + i) * 4;
            for (let c = 0; c < 4; c++) {
              const v = r.d[p + c],
                t = stat[c];
              if (v < t[0]) t[0] = v;
              if (v > t[1]) t[1] = v;
              t[2] += v;
              d[e + c] = c === 3 ? 255 : r.d[p + (ch < 0 ? c : ch)];
            }
          }
      }),
      // Kleine Ausschnitte vergrößern, höchstens achtfach, damit Claude einzelne Pixel erkennt
      k = Math.min(n / Math.max(w, h), 8),
      out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(w * k));
    out.height = Math.max(1, Math.round(h * k));
    const g = out.getContext('2d');
    g.imageSmoothingEnabled = k < 1;
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, out.width, out.height);
    const val = (t) => ({ kleinster: t[0], groesster: t[1], mittel: Math.round(t[2] / (w * h)) });
    return look(out, {
      zeigt: name + (ch < 0 ? '' : ', Kanal ' + a.kanal),
      echte_groesse: r.W + '×' + r.H,
      werte: Object.fromEntries(stat.map((t, i) => ['RGBA'[i], val(t)])),
    });
  }
  // ---------- Exportkarte ----------
  offer(a) {
    const s = this.state,
      on = a.pakete ? a.pakete.map((n) => pick(s, n)) : (pick(s), s.mats.filter((m) => m.on));
    if (!on.length) throw new Error('Kein Paket ist im Export an.');
    const c = { kind: 'plan', state: 'open', ids: [...new Set(on.map((m) => m.id))], note: '' };
    this.log.items.forEach((x) => {
      if (x.kind === 'plan' && x.state === 'open') x.state = 'drop';
    });
    this.log.add(c);
    this.setState({ tick: s.tick + 1 });
    const f = this.files(c);
    return {
      ergebnis: 'Die Karte liegt bereit. Es ist noch nichts gestartet: Der Nutzer prüft sie im Chat und startet selbst.',
      anzahl_dateien: f.go.length,
      dateien: f.go.slice(0, 30).map((p) => p.target.name + '.' + FMT[p.target.fmt][1]),
      ...(f.held.length ? { zurueckgehalten: f.held.slice(0, 30), hinweis: 'Diese Ausgaben haben einen Fehler. Der Export lässt sie weg.' } : {}),
      ...(s.dir ? {} : { zielordner: 'Der Nutzer muss noch einen Ordner wählen.' }),
    };
  }
  files(c) {
    const go = [],
      held = [];
    this.state.mats
      .filter((m) => c.ids.includes(m.id))
      .forEach((m) =>
        m.outs.forEach((o) =>
          checks(o, this.current(m, o), this.find(m)).some((x) => x[0] === 2)
            ? held.push(m.name + '_' + o.name)
            : go.push(...this.parts(m, o, this.state.dir)),
        ),
      );
    return { go, held };
  }
  async startPlan(c) {
    if (c.state !== 'open' || this.busy || this.loading) return;
    c.state = 'run';
    const all = await this.write(
      this.state.mats.filter((m) => c.ids.includes(m.id)),
      c.exists,
    );
    c.state = all ? 'done' : all === false ? 'part' : 'open';
    c.note = this.state.msg;
    if (c.state === 'open') c.seen = null; // abgebrochen, die Karte bleibt
    this.setState({ tick: this.state.tick + 1 });
  }
  planCard(c) {
    const s = this.state,
      open = c.state === 'open',
      f = open ? this.files(c) : { go: [], held: [] },
      n = s.mats.filter((m) => c.ids.includes(m.id)).length,
      names = f.go.map((p) => p.target.name + '.' + FMT[p.target.fmt][1]);
    if (open && s.dir) {
      const seen = JSON.stringify(f.go.map((p) => p.target));
      if (c.seen !== seen) {
        c.seen = seen;
        c.exists = 0;
        c.stop = '';
        kern
          .check(
            f.go.map((p) => p.target),
            this.sources,
          )
          .then((p) => {
            if (c.seen !== seen) return;
            c.exists = p.exists;
            c.stop = this.clash(p);
            this.setState({ tick: this.state.tick + 1 });
          })
          .catch(() => {});
      }
    }
    const stop = !names.length ? 'Hier gibt es nichts zu exportieren.' : c.stop || '';
    return {
      open,
      run: c.state === 'run',
      over: !open && c.state !== 'run',
      ic: c.state === 'done' ? '#3cc28e' : c.state === 'part' ? '#e0a845' : open || c.state === 'run' ? '#e9e9e9' : '#a0a0a0',
      head: 'Export' + (n ? ', ' + packs(n) : ''),
      names: names.slice(0, 6).join('\n') + (names.length > 6 ? '\nund ' + (names.length - 6) + ' weitere' : ''),
      dir: s.dir ? s.dir.split(/[\\/]/).filter(Boolean).pop() || s.dir : 'Ordner wählen',
      dirI: 'Zielordner|' + (s.dir || 'Hier legt Condense die Dateien ab.') + '|Klick wählt einen anderen Ordner.',
      warn:
        stop ||
        (f.held.length
          ? 'Zurückgehalten: ' + f.held.slice(0, 4).join(', ') + (f.held.length > 4 ? ' und ' + (f.held.length - 4) + ' weitere' : '') + '. '
          : '') + (c.exists ? (c.exists === 1 ? '1 vorhandene Datei wird ersetzt.' : c.exists + ' vorhandene Dateien werden ersetzt.') : ''),
      off: !!stop,
      note: c.state === 'drop' ? 'Verworfen.' : c.note,
      nc: c.state === 'part' ? '#e0a845' : '#b4b4b4',
      folder: () => !this.busy && this.folder(),
      go: () => this.startPlan(c),
      no: () => {
        c.state = 'drop';
        this.setState({ tick: s.tick + 1 });
      },
    };
  }
  talk() {
    // Verlauf für die Oberfläche
    const s = this.state,
      kept = new Set([s.mats, ...this.hist.map((h) => h.mats)]),
      gone = new Set(this.redo.map((h) => h.mats));
    return this.log.items.map((x) => {
      if (x.kind === 'change') {
        if (kept.has(x.after)) x.undone = false;
        else if (gone.has(x.after)) x.undone = true;
      }
      const top = this.hist[this.hist.length - 1];
      return {
        me: x.kind === 'me',
        cl: x.kind === 'claude',
        bad: x.kind === 'problem',
        t: x.kind === 'claude' || x.kind === 'problem' ? plain(x.t) : x.t,
        ch: x.kind === 'change',
        cc: x.undone ? '#a0a0a0' : '#e9e9e9',
        ci: x.undone ? '#a0a0a0' : '#3cc28e',
        // Nur die jüngste Änderung geht hier zurück. Sonst ginge eigene Arbeit mit
        can: !x.undone && x.after === s.mats && !!top && top.mats === x.before && !s.task && !this.busy,
        undone: !!x.undone,
        back: () => this.step(this.hist, this.redo, 'z'),
        plans: x.kind === 'plan' ? [this.planCard(x)] : [],
      };
    });
  }
  chatVals() {
    const s = this.state,
      ready = s.cl === 'ready',
      run = s.task === 'ask',
      code =
        s.got === -1
          ? 'Der Windows-Paketmanager winget ließ sich nicht starten oder wurde abgebrochen.'
          : 'Die Installation ist nicht fertig geworden (winget-Code 0x' + (s.got >>> 0).toString(16).toUpperCase() + ').',
      T = {
        install: ['Claude Code wird im schwarzen Fenster installiert. Bestätige dort die Nachfrage mit J oder Y.'],
        login: ['Melde dich jetzt im Browser mit deinem Claude-Konto an. Danach geht es hier von selbst weiter.'],
        check: ['Claude Code wird gesucht.'],
        missing: [
          'Für den Chat braucht Condense einmalig Claude Code von Anthropic auf diesem PC.',
          'Es läuft unsichtbar im Hintergrund, mit deinem Claude-Konto. Der kostenlose Zugang reicht dafür nicht.',
        ],
        signedout: ['Noch ein Schritt: Melde dich mit deinem Claude-Konto an.', 'Der Browser öffnet sich. Condense sieht dein Passwort nicht.'],
      }[run ? '' : s.task || (ready ? '' : s.cl || 'check')] || [''];
    return {
      talk: this.talk(),
      ready,
      setup: !ready && !run,
      set0: T[0],
      set1: T[1] || '',
      setE: s.got && !s.task ? code + ' Es geht auch von Hand mit der Anleitung von Anthropic. Klick danach auf „Erneut prüfen“.' : '',
      bInst: !s.task && s.cl === 'missing',
      bLog: !s.task && s.cl === 'signedout',
      bStop: s.task === 'install' || s.task === 'login',
      bAgain: !s.task && !!s.cl && !ready,
      install: () => this.setup('install'),
      login: () => this.setup('login'),
      again: () => this.setup('check'),
      guide: () => kern.claudeGuide().catch((e) => this.say(String(e), true)),
      halt: () => kern.claudeStop(),
      blank: ready && !this.log.items.length,
      does: run ? this.log.does : '',
      canNew: ready && !s.task && this.log.items.length > 0,
      newChat: () => this.newChat(),
      asks: ['Gibt es Fehler?', 'Alle Normal Maps auf DirectX', 'Alles auf 2K'].map((t) => ({ t, go: () => this.ask(t) })),
      sayV: s.say_,
      sayP: run ? 'Claude arbeitet' : 'Was soll Claude tun?',
      sayC: (e) => this.setState({ say_: e.target.value }),
      sayK: (e) => {
        if (e.key === 'Enter' && !e.isComposing) this.ask(this.state.say_);
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.el.root.focus({ preventScroll: true });
        }
      },
      sayGo: () => (run ? kern.claudeStop() : this.ask(this.state.say_)),
      sayB: 'rb' + (run || s.say_.trim() ? ' on' : ''),
      sayI: run ? 'Anhalten|Claude hört sofort auf. Was schon geändert ist, bleibt.' : 'Senden (Enter)|Schickt die Nachricht an Claude.',
      sayS: run ? IC.halt : IC.send,
      scr: (e) => {
        const t = e.currentTarget;
        this.stick = t.scrollTop + t.clientHeight >= t.scrollHeight - 8;
      },
    };
  }
  // ---------- Dateien ----------
  async pick() {
    if (!this.loading && !this.busy) this.load(await kern.pickFiles());
  }
  async load(paths) {
    // Dateien, Ordner oder ein Projekt. Der Dateiname bestimmt Paket und Typ
    if (!paths || !paths.length) return;
    const project = paths.find((p) => /\.condense$/i.test(p));
    if (project) return this.openProject(project);
    await this.alone(async () => {
      const { files, skipped } = await kern.scan(paths);
      if (!files.length) return this.say('Keine Texturen gefunden. Condense liest PNG, TIFF, TGA, WebP, JPG und BMP.', true);
      const { got, bad } = await this.read(files);
      this.place(files.map((f) => got.get(f)).filter(Boolean), bad, skipped);
    });
  }
  async alone(f) {
    // Laden, Speichern und Export laufen nie zugleich
    if (this.loading || this.busy) return this.say('Warte, bis Condense fertig ist.', true);
    this.loading = true;
    try {
      return await f();
    } catch (e) {
      this.say(String(e), true);
    } finally {
      this.loading = false;
      this.setState({ prog: 0 });
    }
  }
  async read(files) {
    const got = new Map(),
      bad = [];
    let next = 0,
      done = 0;
    const run = async () => {
      while (next < files.length) {
        const f = files[next++];
        try {
          got.set(f, await kern.open(f));
        } catch (e) {
          bad.push(f.split(/[\\/]/).pop() + ': ' + e);
        }
        this.setState({ prog: ++done / files.length, msg: done + ' von ' + files.length + ' Texturen', bad: false });
      }
    };
    await Promise.all([run(), run(), run()]);
    return { got, bad };
  }
  // ---------- Projekt ----------
  mark(s) {
    // Was zum Projekt gehört. mats wird bei jeder Änderung neu angelegt, darum genügt der Vergleich der Verweise
    return [s.mats, s.all, s.tree, s.dir];
  }
  get dirty() {
    const s = this.state;
    if (s.mats[0].leer && !this.file) return false;
    return !this.saved || this.mark(s).some((x, i) => x !== this.saved[i]);
  }
  get title() {
    return this.file
      ? this.file
          .split(/[\\/]/)
          .pop()
          .replace(/\.condense$/i, '')
      : '';
  }
  async saveProject(as) {
    if (this.state.mats[0].leer && !this.file) return this.say('Öffne zuerst Texturen.', true);
    return this.alone(async () => {
      const s = this.state,
        first = s.mats[0];
      const to =
        (!as && this.file) ||
        (await kern.pickSave(this.title || first.name, (this.file || (first.tex[0] ? first.tex[0].path : '')).replace(/[\\/][^\\/]*$/, '')));
      if (!to) return;
      const doc = this.state; // der Dialog kann dauern
      await kern.saveProject(to, toFile(doc));
      this.file = to;
      this.saved = this.mark(doc);
      this.say(this.title + ' gespeichert.');
      return true;
    });
  }
  async leave() {
    // Vor dem Wechsel in ein anderes Projekt
    if (!this.dirty) return true;
    const a = await kern.askSave();
    return a === 'drop' || (a === 'save' && !!(await this.saveProject()));
  }
  async openProject(path) {
    if (this.loading || this.busy) return this.say('Warte, bis Condense fertig ist.', true);
    if (!(await this.leave())) return;
    await this.alone(async () => this.show(await kern.openProject(path), path));
  }
  async show(doc, path, note) {
    const files = [
      ...new Set((Array.isArray(doc.mats) ? doc.mats : []).flatMap((m) => (m && Array.isArray(m.tex) ? m.tex : [])).map((t) => t && t.path)),
    ].filter((p) => typeof p === 'string');
    const { got } = await this.read(files);
    const s = fromFile(doc, got),
      n = files.length - got.size;
    if (!s.mats.length) s.mats = [this.blank()];
    this.hist = [];
    this.redo = [];
    this.last = {};
    this.file = path;
    this.setState({
      ...s,
      out: (s.mats[s.cur].outs[2] || s.mats[s.cur].outs[0]).id,
      slot: -1,
      tx: null,
      left: 0,
      fin: {},
      xp: false,
      show: false,
      side: '',
      msg:
        (note || this.title + ' geöffnet.') +
        (n ? ' ' + (n === 1 ? '1 Textur fehlt.' : n + ' Texturen fehlen.') + ' Zieh ihren Ordner ins Fenster.' : ''),
      bad: n > 0,
    });
    this.saved = note ? null : this.mark(this.state);
    this.trim();
  }
  async fresh() {
    if (this.loading || this.busy || !(await this.leave())) return;
    this.hist = [];
    this.redo = [];
    this.last = {};
    this.file = '';
    this.saved = null;
    const mats = [this.blank()];
    this.setState({ mats, cur: 0, out: mats[0].outs[2].id, slot: -1, tx: null, fin: {}, xp: false, side: '', msg: 'Neues Projekt.', bad: false });
  }
  async watch() {
    // Texturen, die ein anderes Programm geändert hat, neu laden
    if (this.watching || this.loading || this.busy || this.m().leer) return;
    this.watching = true;
    try {
      const all = this.state.mats.flatMap((m) => m.tex),
        by = await this.fresh_.look(all, kern);
      // Nichts dazwischenschieben, während gespeichert, exportiert oder gezogen wird. Die nächste Runde holt es nach
      if (!by.size || this.loading || this.busy || this.drag || this.held) return;
      const s = this.state,
        { put, names, gone } = this.fresh_.apply(by),
        mats = put(s.mats),
        turn = (l) => l.forEach((h) => (h.mats = put(h.mats)));
      turn(this.hist);
      turn(this.redo);
      [this.saved, this.kept].forEach((l) => l && (l[0] = put(l[0])));
      this.log.items.forEach((x) => {
        if (x.kind === 'change') {
          x.before = put(x.before);
          x.after = put(x.after);
        }
      });
      const n = names.size,
        k = gone.size;
      this.setState({
        mats,
        fin: {},
        msg: [
          n && (n === 1 ? [...names][0] : n + ' Texturen') + ' neu geladen.',
          k && (k === 1 ? [...gone][0] + ' fehlt jetzt.' : k + ' Texturen fehlen jetzt.'),
        ]
          .filter(Boolean)
          .join(' '),
        bad: k > 0,
      });
    } catch (e) {
      if (String(e) !== this.wail) this.say((this.wail = String(e)), true); // jeden Fehler nur einmal
    } finally {
      this.watching = false;
    }
  }
  async begin() {
    try {
      setOwn(readPresets(await kern.loadPresets()));
    } catch (e) {
      this.say(String(e), true);
    }
    setInterval(() => this.watch(), 1500);
    setInterval(() => this.livePulse().catch((e) => this.say(String(e), true)), 700);
    kern.onSaveAndQuit(async () => {
      if (await this.saveProject()) kern.quit();
    });
    setInterval(() => this.backup(), 120000);
    const b = await kern.begin();
    if (b.backup) await this.alone(() => this.show(b.backup.doc, b.backup.file || '', 'Der letzte Stand ist wieder da.'));
    else if (b.open) await this.load([b.open]);
  }
  backup() {
    // Sicherung für den Fall eines Absturzes
    const now = this.dirty ? this.mark(this.state) : null;
    if (now ? this.kept && now.every((x, i) => x === this.kept[i]) : !this.kept) return;
    this.kept = now;
    return kern.backup(now && { file: this.file || '', doc: toFile(this.state) }).catch(() => {
      this.kept = null;
    });
  }
  place(list, bad, skipped) {
    // Geladene Texturen auf Pakete verteilen
    const count = list.length;
    if (!count) return this.say(bad[0] || 'Diese Dateien sind nicht lesbar.', true);
    this.save();
    let mats = this.state.mats.filter((m) => !m.leer);
    const G = new Map();
    list = list.filter((f) => {
      // Fehlende Dateien eines Projekts bekommen hier ihren neuen Ort
      const hit = (t) => t.fehlt && t.name.toLowerCase() === f.name.toLowerCase();
      const m = mats.find((q) => q.tex.some(hit));
      if (!m || mats.some((q) => q.tex.some((t) => t.path === f.path && !t.fehlt))) return true;
      const old = m.tex.find(hit);
      mats = mats.map((q) =>
        q !== m
          ? q
          : {
              ...q,
              src: q.src.startsWith(old.path.slice(0, -f.name.length) + '|')
                ? f.path.slice(0, -f.name.length) + q.src.slice(old.path.length - f.name.length)
                : q.src,
              tex: q.tex.map((t) => (t === old ? { ...t, ...f, fehlt: false } : t)),
            },
      );
      return false;
    });
    list.forEach((f) => {
      if (mats.some((m) => m.tex.some((t) => t.path === f.path))) {
        mats = mats.map((m) => ({ ...m, tex: m.tex.map((t) => (t.path === f.path ? { ...t, ...f, fehlt: false } : t)) }));
        return;
      } // schon da: nur auffrischen
      const name = packName(f.name, f.folder),
        dir = f.path.slice(0, -f.name.length),
        k = dir + '|' + name;
      if (!G.has(k)) G.set(k, { name, dir, tex: [] });
      G.get(k).tex.push({ id: 't' + ids.n++, kind: guess(f.name), dir: guessDir(f.name), ...f });
    });
    let first = null;
    G.forEach((g, src) => {
      const i = mats.findIndex((m) => m.src === src);
      if (i < 0) {
        let name = g.name,
          n = 2;
        while (mats.some((m) => m.name.toLowerCase() === name.toLowerCase())) name = g.name + '_' + n++;
        const p = this.lastPreset || 'gltf';
        mats.push({
          id: 'm' + ids.n++,
          src,
          name,
          tex: g.tex,
          preset: p,
          outs: outputs(g.tex, p, name),
          pat: isOwn(p) ? PRESET[p][6] : (mats[0] || {}).pat || '',
          on: true,
        });
        first = first || mats[mats.length - 1].id;
      } else {
        mats[i] = joinTex(mats[i], g.tex);
        first = first || mats[i].id;
      }
    });
    const cur = Math.max(
        0,
        mats.findIndex((m) => m.id === (first || this.m().id)),
      ),
      n = count,
      note = [bad.length ? bad.length + ' nicht lesbar. ' + bad[0] : '', skipped ? skipped + ' andere Dateien übersprungen.' : '']
        .filter(Boolean)
        .join(' ');
    this.setState({
      mats,
      cur,
      out: (mats[cur].outs[2] || mats[cur].outs[0]).id,
      slot: -1,
      tx: null,
      left: 0,
      fin: {},
      msg: (n === 1 ? '1 Textur' : n + ' Texturen') + ' geladen. ' + note,
      bad: bad.length > 0,
    });
    this.trim();
  }
  async folder() {
    const d = await kern.pickFolder(this.state.dir);
    if (d) {
      localStorage.dir = d;
      this.setState({ dir: d, fin: {} });
    }
    return d;
  }
  exp() {
    const s = this.state;
    if (this.busy || this.loading) return;
    if (this.m().leer) return this.say('Öffne zuerst Texturen.', true);
    if (!s.xp) return this.setState({ xp: true, fin: {}, side: '' });
    if (!s.mats.some((m) => m.on)) return this.say('Schalte mindestens ein Paket ein.', true);
    return this.write(s.mats.filter((m) => m.on));
  }
  parts(m, o, dir) {
    // Dateien einer Ausgabe. Eine Normal Map für beide Richtungen sind zwei
    const two = o.type === 'normal' && o.dir === 'both';
    return (two ? ['gl', 'dx'] : [o.dir]).map((d) => ({
      dir: d,
      target: { dir, folder: this.state.tree ? m.name : '', name: fileName(m, o, d), fmt: o.fmt },
    }));
  }
  get sources() {
    return this.state.mats.flatMap((m) => m.tex.map((t) => t.path));
  }
  async write(mats, known, live) {
    // Schreibt alle Ausgaben dieser Pakete. `known`: so viele Dateien darf der Export ohne Frage ersetzen. Liefert true, wenn alles geschrieben ist
    const s = this.state,
      // `live`: nur diese Ausgaben. Eigene Dateien ersetzt der Live-Export dann ohne Frage
      jobs = mats.flatMap((m) => m.outs.filter((o) => !live || live.has(o.id)).map((o) => [m, o])),
      path = (t) => JSON.stringify([t.dir, t.folder, t.name, t.fmt]).toLowerCase(),
      id = (this.busy = {}),
      skip = [],
      fail = [],
      loaded = this.sources;
    let n = 0,
      size = 0;
    try {
      const dir = s.dir || (await this.folder());
      if (!dir) return this.say('Export abgebrochen.');
      const plan = await kern.check(
        mats.flatMap((m) => m.outs.map((o) => [m, o])).flatMap(([m, o]) => this.parts(m, o, dir).map((p) => p.target)),
        loaded,
      );
      const stop = this.clash(plan);
      if (stop) return this.say(stop, true);
      if (live && plan.exists) {
        const other = jobs.flatMap(([m, o]) => this.parts(m, o, dir).map((p) => p.target)).filter((t) => !this.mine.has(path(t)));
        plan.exists = other.length ? (await kern.check(other, loaded)).exists : 0;
      }
      if (plan.exists > (known || 0) && !(await kern.askReplace(plan.exists))) return this.say('Export abgebrochen.');
      if (this.busy !== id) return;
      this.setState({ busy: true, prog: 0, fin: {} });
      const was = new Map(jobs.map(([m, o]) => [o.id, this.sig(m, o)]));
      for (let i = 0; i < jobs.length; i++) {
        const [m, o] = jobs[i],
          name = m.name + '_' + o.name,
          h = this.current(m, o);
        this.setState({ msg: name, bad: false, prog: i / jobs.length });
        let ok = 1;
        if (checks(o, h && !h.fail ? h : null, this.find(m)).some((c) => c[0] === 2)) {
          skip.push(name);
          ok = 2;
        } else
          for (const p of this.parts(m, o, dir)) {
            try {
              const r = await kern.write(this.job(m, o, p.dir), p.target, loaded);
              if (r.held) {
                skip.push(name);
                ok = 2;
              } else {
                n++;
                size += r.size;
                this.mine.add(path(p.target));
              }
            } catch (e) {
              fail.push(name + ': ' + e);
              ok = 3;
            }
            if (this.busy !== id) return;
          }
        // Ein gesperrtes Ziel versucht der Live-Export noch ein paar Mal
        const t = ok === 3 ? (this.tries.get(o.id) || 0) + 1 : 0;
        if (t && t < 5) this.tries.set(o.id, t);
        else {
          this.tries.delete(o.id);
          this.wrote.set(o.id, was.get(o.id));
        }
        this.setState({ fin: { ...this.state.fin, [o.id]: Math.min(ok, 2) } });
      }
      const no = [...new Set(skip)];
      this.setState({
        bad: no.length + fail.length > 0,
        msg:
          (live ? 'Live: ' : '') +
          (n === 1 ? '1 Datei' : n + ' Dateien') +
          ' gespeichert, ' +
          kb(size) +
          '.' +
          (no.length ? ' Zurückgehalten: ' + no.join(', ') + '.' : '') +
          (fail.length ? ' Fehler: ' + fail.join(' ') : ''),
      });
      return !no.length && !fail.length;
    } catch (e) {
      this.say(String(e), true);
    } finally {
      if (this.busy === id) {
        this.busy = null;
        this.setState({ busy: false, prog: 0 });
        this.work();
      }
    }
  }
  clash(plan) {
    if (plan.double.length) return 'Zwei Ausgaben heißen gleich: ' + plan.double.join(', ') + '. Ändere einen Namen.';
    if (plan.source.length) return 'Im Zielordner liegt eine Quelle mit gleichem Namen: ' + plan.source.join(', ') + '. Wähle einen anderen Ordner.';
    return '';
  }
  current(m, o) {
    // Ergebnis, das zu den jetzigen Einstellungen gehört
    const h = this.last[o.id];
    return h && h.k === this.key(m, o) ? h : null;
  }
  table(cls, st) {
    // Export-Tabelle: eine Zeile je Paket, eine Spalte je Ausgabe
    const s = this.state,
      two = (o) => (o.type === 'normal' && o.dir === 'both' ? 2 : 1),
      cols = [];
    s.mats.forEach((m) =>
      m.outs.forEach((o) => {
        if (!cols.some((c) => c[0] === o.name)) cols.push([o.name, o.type]);
      }),
    );
    const g = 'grid-template-columns:18px minmax(110px,1.3fr) repeat(' + cols.length + ',minmax(118px,1fr)) 66px';
    let n = 0,
      after = 0,
      before = 0,
      known = true,
      first = null;
    const held = [],
      loss = (o, R) => !!R && lossy(o) && o.type !== 'color' && R.p99 > LIMIT[o.type];
    const xrows = s.mats.map((m, i) => {
      const f = this.find(m);
      let sum = 0,
        all = true;
      const dim = 'opacity:' + (m.on ? 1 : 0.4),
        F = cols.map(([name]) => {
          const o = m.outs.find((q) => q.name === name);
          if (!o) return { cls: 'xc', st: 'visibility:hidden' };
          const h = this.last[o.id],
            R = h && h.k === this.key(m, o) ? h : null,
            bad = checks(o, R, f).find((c) => c[0] === 2),
            size = R ? R.size * two(o) : 0,
            me = i === s.cur && o.id === s.out && !s.tx && !s.side;
          if (!R) all = false;
          if (!bad) {
            sum += size;
            if (m.on) n += two(o);
          } else if (m.on) {
            held.push([o.id, loss(o, R)]);
            if (!first) first = { i, m, o, R, bad };
          }
          return {
            cls: cls(me, 'xc'),
            on: st(me),
            st: dim,
            fmt: fmtName(o),
            kb: R ? kb(size) : '…',
            c: bad ? '#e0a845' : '#e9e9e9',
            sc: bad ? '#e0a845' : s.fin[o.id] === 1 ? '#3cc28e' : 'transparent',
            si: bad ? IC.warn : IC.check,
            info: m.name + '_' + o.name + '|' + (bad ? bad[1] + '. ' + bad[2] : 'Klick zeigt rechts die Einstellungen.'),
            go: () => {
              this.setState({ cur: i, out: o.id, slot: -1, tx: null, side: '', left: 0 });
              this.trim();
            },
          };
        });
      if (m.on) {
        after += sum;
        m.tex.forEach((t) => {
          if (t.bytes) before += t.bytes;
          else known = false;
        });
        if (!all) known = false;
      }
      return {
        name: m.name,
        f: F,
        sum: all ? kb(sum) : '…',
        g,
        dim,
        on: st(m.on),
        ck: cls(m.on, 'ck'),
        img: 'background-image:' + this.mini(m, m.outs.find((y) => y.type === 'color') || m.outs[0]),
        flip: () => {
          this.save();
          this.setState((q) => ({ fin: {}, mats: q.mats.map((y, j) => (j === i ? { ...y, on: !y.on } : y)) }));
        },
      };
    });
    const p = before && known ? after / before : 0,
      l = first && loss(first.o, first.R),
      ids = held.filter((h) => h[1]).map((h) => h[0]);
    return {
      xrows,
      xk: cols.map((c) => ({ t: c[0], icon: IC['k_' + c[1]] })),
      xg: g,
      xw: 230 + cols.length * 128 + 'px',
      patV: this.m().pat || PAT,
      patF: () => this.save(),
      patC: (e) => this.pattern(e.target.value.replace(/[\\/:*?"<>|]/g, '')),
      patE: (() => {
        const m = this.m(),
          o = m.outs.find((x) => x.type === 'pack') || m.outs[0];
        return fileName(m, o, o.dir === 'dx' ? 'dx' : 'gl') + '.' + FMT[o.fmt][1];
      })(),
      patH: HOLES.filter((h) => !(this.m().pat || PAT).toLowerCase().includes('{' + h + '}')).map((h) => ({
        t: h[0].toUpperCase() + h.slice(1),
        info: h[0].toUpperCase() + h.slice(1) + '|Fügt diesen Teil an den Dateinamen an.',
        go: () => {
          this.save();
          this.pattern((this.m().pat || PAT) + '_{' + h + '}');
        },
      })),
      patO: this.m().pat ? 'visibility:visible' : 'visibility:hidden',
      patR: () => {
        this.save();
        this.pattern('');
      },
      xv: kb(s.mats.filter((m) => m.on).reduce((a, m) => a + m.outs.reduce((b, o) => b + vram(dims(m, o)), 0), 0)),
      xn: n,
      xb: p ? kb(before) : '',
      xa: kb(after),
      xl: p ? (p <= 1 ? '−' : '+') + Math.round(Math.abs(1 - p) * 100) + ' %' : '',
      xlc: p <= 1 ? '#3cc28e' : '#e0a845',
      xsw: clamp(p * 100, 0, 100) + '%',
      xpath: s.dir ? s.dir + (s.tree ? (s.dir.includes('\\') ? '\\' : '/') + 'Paket' : '') : 'Ordner wählen',
      xdir: () => {
        if (!this.busy) this.folder();
      },
      xbad: !!first,
      xfix: ids.length > 0,
      xmore: held.length > 1 ? '+' + (held.length - 1) : '',
      xmsg: first
        ? first.m.name +
          ', ' +
          first.o.name +
          ': ' +
          (l
            ? 'Abweichung ' +
              nf(first.R.p99) +
              (first.o.type === 'normal' ? '°' : '') +
              '. Erlaubt sind ' +
              LIMIT[first.o.type] +
              (first.o.type === 'normal' ? '°' : '') +
              '.'
            : first.bad[1] + '.')
        : '',
      xsafe: () => {
        this.save();
        this.setState((q) => ({
          fin: {},
          mats: q.mats.map((m) => ({
            ...m,
            outs: m.outs.map((o) => (!ids.includes(o.id) ? o : { ...o, less: true, fmt: o.fmt === 'jpg' ? 'png' : o.fmt })),
          })),
        }));
      },
      xs: [
        [true, 'tree', 'Ein Ordner je Paket'],
        [false, 'flat', 'Alles in einen Ordner'],
      ].map((x) => ({
        cls: cls(s.tree === x[0], 'tb'),
        on: st(s.tree === x[0]),
        icon: IC[x[1]],
        info: x[2] + '|Bestimmt, wohin Condense die Dateien legt.',
        go: () => this.setState({ tree: x[0] }),
      })),
    };
  }
  pattern(v) {
    // Muster für Dateinamen, für alle Pakete oder nur für das offene
    const pat = v === PAT ? '' : v;
    this.setState((s) => ({ mats: s.mats.map((m, i) => (i === s.cur || s.all ? { ...m, pat } : m)), fin: {} }));
  }
  stop() {
    this.busy = null;
    this.setState({ busy: false, live: false, prog: 0, fin: {}, msg: 'Export abgebrochen.', bad: false });
  }
  // ---------- Zeichnen ----------
  componentDidMount() {
    this.onSize = () => {
      const z = this.zoomOf();
      if (z !== this.state.zoom || innerHeight !== this.state.high) this.setState({ zoom: z, high: innerHeight });
    };
    window.addEventListener('resize', this.onSize);
    this.onSize();
    this.B = new Ball(this.el.ball);
    this.el.wire.addEventListener('scroll', () => this.cables(), true);
    this.ro = new ResizeObserver(() => {
      this.cables();
      this.paint();
    });
    [this.el.flat, this.el.ball, this.el.wire].forEach((e) => this.ro.observe(e));
    this.el.flat.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = this.xy(e, this.el.flat),
          k = Math.exp(-e.deltaY * 0.0015);
        this.zoom(k, p);
      },
      { passive: false },
    );
    this.el.ball.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.v3.z = clamp(this.v3.z * Math.exp(e.deltaY * 0.001), 0.25, 3);
        this.turn = true;
        clearTimeout(this.tw);
        this.tw = setTimeout(() => {
          this.turn = false;
          this.paint();
        }, 160);
        this.paint();
      },
      { passive: false },
    );
    kern.onDrop(
      (x) => this.setState({ file: x }),
      (paths) => this.load(paths),
    );
    kern
      .onClaude(
        (e) => this.heard(e),
        (e) => this.done(e),
        (e) => this.tool(e),
      )
      .catch(() => {});
    window.addEventListener('pointerdown', () => (this.held = true), true);
    window.addEventListener('pointermove', (e) => (this.held = this.held && e.buttons > 0), true); // außerhalb losgelassen
    ['pointerup', 'pointercancel', 'blur'].forEach((k) => window.addEventListener(k, () => (this.held = false), true));
    window.addEventListener('contextmenu', (e) => {
      if (e.target.type !== 'text') e.preventDefault();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        const k = e.key.toLowerCase();
        if (k === 'f5' || k === 'f3' || k === 'f7' || (e.ctrlKey && 'rpfgjun'.includes(k))) e.preventDefault();
      },
      true,
    );
    this.componentDidUpdate();
  }
  componentDidUpdate() {
    const R = this.el.root;
    if (((this.wasD && !this.state.dd) || this.wasX !== this.state.xp) && R && !R.contains(R.getRootNode().activeElement))
      R.focus({ preventScroll: true });
    this.wasD = this.state.dd;
    this.wasX = this.state.xp;
    const told = this.title + '|' + this.dirty;
    if (this.told !== told) {
      this.told = told;
      kern.report(this.title, this.dirty);
    }
    if (this.at !== this.state.cur) {
      this.at = this.state.cur;
      const c = this.el.root && this.el.root.querySelector('.pk.on');
      if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (this.el.root)
      this.el.root.querySelectorAll('button[data-info],input[data-info],select[data-info]').forEach((b) => {
        if (b.tagName !== 'BUTTON' || !b.textContent.trim()) b.setAttribute('aria-label', b.dataset.info.split('|')[0]);
      });
    const T = this.el.talk;
    // Mitlaufen nur, wenn etwas dazukam. Sonst zöge jede Bewegung der Maus den Verlauf wieder nach unten
    const tall = T ? T.scrollHeight + '/' + T.clientHeight : '';
    if (T && this.stick !== false && (tall !== this.tall || T !== this.tallOf)) T.scrollTop = T.scrollHeight;
    this.tall = tall;
    this.tallOf = T;
    this.cables();
    this.paint();
  }
  paint() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      this.flat();
      this.compare();
      this.sphere();
    });
  }
  xy(e, el) {
    const r = el.getBoundingClientRect(),
      k = r.width / el.clientWidth || 1;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
  }
  fitZ() {
    const c = this.el.flat,
      r = this.full(this.o());
    return r ? Math.min((c.clientWidth - 40) / r.w, (c.clientHeight - 130) / r.h) : 1;
  }
  zoom(k, p) {
    const c = this.el.flat,
      v = this.v2,
      z = v.z || this.fitZ(),
      r = this.full(this.o()),
      n = clamp(z * k, 0.05, 40 * (r ? r.W / r.w : 1)),
      x = p[0] - c.clientWidth / 2 - v.x,
      y = p[1] - c.clientHeight / 2 - v.y;
    v.x += x - (x * n) / z;
    v.y += y - (y * n) / z;
    v.z = n;
    this.paint();
  }
  flat() {
    const c = this.el.flat,
      s = this.state,
      r = this.full(this.o());
    if (!c || !c.clientWidth) return;
    const k = (window.devicePixelRatio || 1) * s.zoom,
      W = Math.round(c.clientWidth * k),
      H = Math.round(c.clientHeight * k);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!r) return;
    const im = this.big('i' + r.k + s.mode + s.orig, () =>
      canvasOf(r.w, r.h, (d) => {
        const a = s.orig ? r.d : r.out,
          lim = LIMIT[this.o().type];
        for (let i = 0; i < d.length; i += 4) {
          if (s.mode === 1) {
            d[i] = a[i];
            d[i + 1] = a[i + 1];
            d[i + 2] = a[i + 2];
          } else if (s.mode < 6) d[i] = d[i + 1] = d[i + 2] = a[i + s.mode - 2];
          else {
            const e = r.err ? r.err[i / 4] / lim : 0,
              q = e <= 0.5 ? [31, 176, 122] : e <= 1 ? [227, 162, 26] : [232, 80, 91],
              l = 0.35 + 0.65 * clamp(e, 0, 1);
            d[i] = q[0] * l;
            d[i + 1] = q[1] * l;
            d[i + 2] = q[2] * l;
          }
          d[i + 3] = 255;
        }
      }),
    );
    const z = this.v2.z || this.fitZ(),
      snap = (v) => Math.round(v * k) / k, // auf ganze Bildschirmpixel, sonst wird das Bild bei 100 % weich
      x = snap(c.clientWidth / 2 + this.v2.x - (r.w * z) / 2),
      y = snap(c.clientHeight / 2 + 12 + this.v2.y - (r.h * z) / 2);
    this.box = [x, y, z, r];
    g.imageSmoothingEnabled = z * k < 2;
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, x, y, r.w * z, r.h * z);
    if (s.mode > 5) return; // die Abweichung gibt es nur in der Vorschau
    const o = this.o(),
      zx = (z * r.w) / r.W,
      zy = (z * r.h) / r.H;
    this.tiles.draw(g, 'f', this.source(o, r, s.orig), s.mode, {
      x: -x / zx,
      y: -y / zy,
      w: W / k / zx,
      h: H / k / zy,
      at: [x, y, zx, zy],
      px: k,
    });
  }
  source(o, r, orig) {
    // Woher ein Ausschnitt in voller Auflösung kommt. Verlustfrei ist die Datei gleich der Rechnung
    return { key: r.k, side: lossy(o) && !orig ? 'out' : 'raw', W: r.W, H: r.H, w: r.w, h: r.h, job: () => this.job(this.m(), o) };
  }
  compare() {
    // links die gepackte Quelle in voller Größe, rechts die gespeicherte Datei
    const c = this.el.cmp,
      m = this.m(),
      o = this.o(),
      r = this.full(o);
    if (!c || !c.clientWidth) return;
    const k = (window.devicePixelRatio || 1) * this.state.zoom,
      W = Math.round(c.clientWidth * k),
      H = Math.round(c.clientHeight * k),
      v = this.v4;
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext('2d');
    g.clearRect(0, 0, W, H);
    if (!r) return;
    const orig = this.first(m, o, r);
    const pic = (w, h, a) =>
        canvasOf(w, h, (d) => {
          for (let i = 0; i < d.length; i += 4) {
            d[i] = a[i];
            d[i + 1] = a[i + 1];
            d[i + 2] = a[i + 2];
            d[i + 3] = 255;
          }
        }),
      A = this.big('c' + orig.k, () => pic(orig.w, orig.h, orig.d)),
      B = this.big('i' + r.k + '1false', () => pic(r.w, r.h, r.out)),
      x = Math.round(v.cut * W);
    const vh = Math.min(1, (((v.s * H) / W) * A.width) / A.height);
    v.x = clamp(v.x, 0, 1 - v.s);
    v.y = clamp(v.y, 0, 1 - vh);
    const DH = (vh / ((((v.s * H) / W) * A.width) / A.height)) * H,
      R = this.source(o, r, false),
      L = orig.k === r.k ? this.source(o, r, true) : { ...R, key: orig.k, side: 'before', W: orig.W, H: orig.H, w: orig.w, h: orig.h };
    [
      [A, 0, x, L, 'l'],
      [B, x, W, R, R.side === L.side ? 'l' : 'r'],
    ].forEach(([im, a, b, src, slot]) => {
      if (b <= a) return;
      g.save();
      g.beginPath();
      g.rect(a, 0, b - a, H);
      g.clip();
      g.imageSmoothingEnabled = im.width * v.s > W / 1.5;
      g.imageSmoothingQuality = 'high';
      g.drawImage(im, v.x * im.width, v.y * im.height, v.s * im.width, vh * im.height, 0, 0, W, DH);
      const zx = W / (v.s * src.W),
        zy = DH / (vh * src.H);
      this.tiles.draw(g, slot, src, 1, {
        x: v.x * src.W,
        y: v.y * src.H,
        w: v.s * src.W,
        h: vh * src.H,
        at: [-v.x * src.W * zx, -v.y * src.H * zy, zx, zy],
        px: 1,
      });
      g.restore();
    });
    g.fillStyle = '#fff';
    g.fillRect(x - k, 0, 2 * k, H);
  }
  first(m, o, r) {
    // linke Seite des Vergleichs. Nur beim Verkleinern ist sie ein eigenes Bild
    const f = this.find(m),
      big = Math.max(
        0,
        ...o.slots
          .map((y) => f(y.tex))
          .filter(Boolean)
          .map((t) => Math.max(t.w, t.h)),
      );
    if (!o.max || o.max >= big) return { k: r.k, w: r.w, h: r.h, d: r.d };
    const k = 'voll' + JSON.stringify([m.id, this.job(m, { ...o, max: 0, fmt: 'png', less: true, q: 90 }), m.tex.map((t) => t.stamp)]);
    if (this.src && this.src.k === k) return this.src.w ? this.src : { k: r.k, w: r.w, h: r.h, d: r.d };
    this.src = { k };
    kern
      .before(this.job(m, o))
      .then((p) => {
        if (this.src.k === k) {
          this.src = { k, ...p };
          this.paint();
        }
      })
      .catch(() => {});
    return { k: r.k, w: r.w, h: r.h, d: r.d };
  }
  cmpDown(e) {
    // Strich ziehen, rechts verschiebt
    this.el.root.focus({ preventScroll: true });
    e.preventDefault();
    const c = this.el.cmp,
      v = this.v4,
      pan = e.button > 0 || this.space,
      set = (q) => {
        const p = this.xy(q, c);
        v.cut = clamp(p[0] / c.clientWidth, 0, 1);
        this.paint();
      };
    let x = e.clientX,
      y = e.clientY;
    if (!pan) set(e);
    this.follow((q) => {
      if (!pan) return set(q);
      const w = c.getBoundingClientRect().width;
      v.x -= ((q.clientX - x) / w) * v.s;
      v.y -= ((q.clientY - y) / w) * v.s;
      x = q.clientX;
      y = q.clientY;
      this.paint();
    });
  }
  gain(m, o, R) {
    // Balken: Dateigröße gegen unkomprimiert, Abweichung gegen die Grenze
    const f = this.find(m),
      src = o.slots.map((y) => f(y.tex)).filter(Boolean),
      raw = Math.max(1, ...src.map((t) => t.w * t.h)) * (hasA(o) ? 4 : 3) * (deep(o) ? 2 : 1),
      ok = R && !R.fail,
      ls = ok && lossy(o),
      lim = LIMIT[o.type],
      bad = ls && R.p99 > lim,
      u = o.type === 'normal' ? '°' : '';
    return {
      szW: ok ? clamp((R.size / raw) * 100, 1, 100).toFixed(1) + '%' : '0%',
      szI: 'Dateigröße|' + (ok ? kb(R.size) + '. Ohne Kompression wären es ' + kb(raw) + '.' : 'Wird berechnet.'),
      dvW: ls ? clamp((R.p99 / lim) * 50, 1, 100).toFixed(1) + '%' : '0%',
      dvC: ls ? (bad ? (o.type === 'color' ? '#e0a845' : '#f0737c') : '#3cc28e') : '#a0a0a0',
      dvT: ls ? nf(R.p99, u ? 1 : 0) + u : ok ? '0' : '…',
      dvI:
        'Abweichung|' +
        (ls
          ? '99 % der Pixel liegen unter ' +
            nf(R.p99, u ? 1 : 0) +
            (u || ' von 255') +
            '. Der kleine Strich ist die Grenze: ' +
            nf(lim) +
            (u || ' von 255') +
            '.'
          : 'Verlustfrei: Alle Werte bleiben exakt.'),
    };
  }
  sphere() {
    const m = this.m(),
      B = this.B;
    if (!B || !this.el.mini || !this.el.mini.clientWidth) return;
    const g = Object.fromEntries(m.outs.map((o) => [o.id, this.full(o)]));
    const wait = B.k.length && m.outs.some((o) => !g[o.id] && !(this.last[o.id] || {}).fail && o.slots.some((y) => y.tex));
    [this.el.ball, this.el.mini].forEach((c) => {
      c.style.opacity = wait ? 0.3 : 1;
    });
    if (wait) return;
    const dir = this.dress(B, m, g),
      s = this.state,
      cur = this.full(this.o()),
      show = s.show && cur ? 1 : 0;
    if (show) B.load(3, cur.k + s.orig, cur.w, cur.h, s.orig ? cur.d : cur.out);
    else B.k[3] = '';
    B.draw(this.el.mini, { shape: 0, show: 0, y: 0.5, p: 0.25, z: 1.12, l: -34, t: 1, dir }, 12000);
    if (s.view < 3)
      B.draw(this.el.ball, { shape: s.view, show, y: this.v3.y, p: this.v3.p, z: this.v3.z, l: s.light, t: s.tile, dir }, this.turn ? 60000 : 640000);
  }
  dress(B, m, g) {
    // Legt die Ausgaben g eines Pakets auf die Form. Liefert die Richtung des Grünkanals
    const f = this.find(m);
    const co = m.outs.find((o) => o.type === 'color' && g[o.id]),
      no = m.outs.find((o) => o.type === 'normal' && g[o.id]),
      one = (i, k, v) => B.load(i, k, 1, 1, new Uint8Array(v));
    if (co) B.load(0, g[co.id].k + m.id, g[co.id].w, g[co.id].h, g[co.id].out);
    else one(0, 'n', [150, 150, 150, 255]);
    if (no) B.load(1, g[no.id].k + m.id, g[no.id].w, g[no.id].h, g[no.id].out);
    else one(1, 'n', [128, 128, 255, 255]);
    const src = [['ao'], ['rough', 'gloss'], ['metal']].map((ks) => {
        for (const o of m.outs)
          if (g[o.id] && o.type === 'pack')
            for (let c = 0; c < 4; c++) {
              const t = f(o.slots[c].tex);
              const k = t && means(t, o.slots[c].ch);
              if (t && ks.includes(k) && !(c === 3 && o.fmt === 'jpg'))
                return { r: g[o.id], c, flip: ks.length > 1 && (k === 'gloss') !== !!o.slots[c].inv };
            }
        return null;
      }),
      b = src.find(Boolean);
    if (!b) one(2, 'n', [255, 160, 0, 255]);
    else {
      const w = b.r.w,
        h = b.r.h;
      B.load(
        2,
        src.map((x) => (x ? x.r.k + x.c + x.flip : '-')).join(),
        w,
        h,
        this.big('b' + src.map((x) => (x ? x.r.k + x.c + x.flip : '-')).join(), () => {
          const d = new Uint8Array(w * h * 4);
          src.forEach((x, c) => {
            for (let i = 0; i < w * h; i++) {
              const v = x
                ? x.r.out[(x.r.w === w ? i : Math.floor((Math.floor(i / w) * x.r.h) / h) * x.r.w + Math.floor(((i % w) * x.r.w) / w)) * 4 + x.c]
                : [255, 160, 0][c];
              d[i * 4 + c] = x && x.flip ? 255 - v : v;
            }
          });
          return d;
        }),
      );
    }
    return no && JSON.parse(g[no.id].k)[5] === 'dx' ? -1 : 1;
  }
  // ---------- Maus ----------
  follow(f, u) {
    const m = (e) => (e.buttons ? f(e) : up(e)),
      up = (e) => {
        window.removeEventListener('pointermove', m);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (u) u(e);
      };
    window.addEventListener('pointermove', m);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  grab(e, pay, img, tap) {
    // Karte oder Kanal ziehen
    if (e.button) return;
    e.preventDefault();
    this.el.root.focus({ preventScroll: true });
    const x0 = e.clientX,
      y0 = e.clientY,
      G = this.el.ghost,
      doc = this.el.root.getRootNode();
    let on = false,
      to = '',
      from = null;
    const W = this.el.wire,
      box = e.currentTarget,
      tmp = this.el.tmp,
      mid = (el) => {
        const q = (el.querySelector('.pt') || el).getBoundingClientRect();
        return [q.left + q.width / 2, q.top + q.height / 2];
      };
    const id = (this.drag = {});
    this.follow(
      (q) => {
        if (this.drag !== id) return;
        if (!on && Math.hypot(q.clientX - x0, q.clientY - y0) < 5) return;
        if (!on) {
          on = true;
          from = (pay.at && this.port(pay.at)) || mid(box);
          tmp.style.display = 'block';
          tmp.style.color = pay.col;
          G.style.backgroundImage = img || 'none';
          if (pay.o) this.setState({ pull: pay.o + '|' + pay.c });
          this.cables();
        }
        const Z = this.state.zoom;
        G.style.left = q.clientX / Z - 28 + 'px';
        G.style.top = q.clientY / Z - 28 + 'px';
        const t = doc.elementFromPoint(q.clientX, q.clientY),
          s = t && t.closest('[data-slot]');
        to = s ? s.dataset.slot : '';
        G.style.display = pay.tex && to.startsWith('pkg|') ? 'block' : 'none';
        if (from) {
          const b = W.getBoundingClientRect(),
            k = b.width / W.offsetWidth,
            snap = s && s.classList.contains('tile') ? mid(s) : [q.clientX, q.clientY],
            [a, c, d, g] = [from[0] - b.left, from[1] - b.top, snap[0] - b.left, snap[1] - b.top].map((v) => v / k),
            h = (d - a) / 2;
          tmp.firstElementChild.setAttribute('d', 'M' + a + ' ' + c + 'C' + (a + h) + ' ' + c + ' ' + (d - h) + ' ' + g + ' ' + d + ' ' + g);
        }
        if (to !== this.state.hot) this.setState({ hot: to });
      },
      () => {
        G.style.display = tmp.style.display = 'none';
        this.setState({ hot: '', pull: '' });
        if (this.drag !== id) return;
        this.drag = null;
        this.cables();
        if (!on) return tap();
        if (pay.o) return this.plug(pay, to);
        if (!to || to.startsWith('tex|')) return;
        const [o, c] = to.split('|');
        if (o === 'pkg') {
          if (pay.tex) this.move(pay.tex, +c);
          return;
        }
        if (pay.tex) this.assign(pay.tex, o, +c);
      },
    );
  }
  fit() {
    if (this.state.view === 3) this.v2 = { z: 0, x: 0, y: 0 };
    else this.v3 = { y: 0.5, p: 0.25, z: 1.26 };
    this.paint();
  }
  flatDown(e) {
    this.el.root.focus({ preventScroll: true });
    if (!e.button && !this.space) return;
    e.preventDefault();
    let x = e.clientX,
      y = e.clientY;
    if (!this.v2.z) this.v2.z = this.fitZ();
    this.follow((q) => {
      this.v2.x += (q.clientX - x) / this.state.zoom;
      this.v2.y += (q.clientY - y) / this.state.zoom;
      x = q.clientX;
      y = q.clientY;
      this.paint();
    });
  }
  flatMove(e) {
    const p = this.xy(e, this.el.flat),
      b = this.box;
    if (!b || !this.el.pos) return;
    const x = Math.floor((p[0] - b[0]) / b[2]),
      y = Math.floor((p[1] - b[1]) / b[2]),
      r = b[3],
      i = (y * r.w + x) * 4,
      full = this.state.orig ? null : this.tiles.at('f', r.k, (((p[0] - b[0]) / b[2]) * r.W) / r.w, (((p[1] - b[1]) / b[2]) * r.H) / r.h),
      q = full || r.out.subarray(i, i + 4);
    this.el.pos.textContent =
      x < 0 || y < 0 || x >= r.w || y >= r.h ? '' : 'R ' + q[0] + '   G ' + q[1] + '   B ' + q[2] + (hasA(this.o()) ? '   A ' + q[3] : '');
  }
  ballDown(e) {
    this.el.root.focus({ preventScroll: true });
    e.preventDefault();
    let x = e.clientX,
      y = e.clientY;
    this.follow(
      (q) => {
        this.v3.y -= (q.clientX - x) * 0.009;
        this.v3.p = clamp(this.v3.p + (q.clientY - y) * 0.009, -1.5, 1.5);
        x = q.clientX;
        y = q.clientY;
        this.turn = true;
        this.paint();
      },
      () => {
        this.turn = false;
        this.paint();
      },
    );
  }
  split(k, col) {
    return (e) => {
      e.preventDefault();
      const r = this.el[k === 'r1' ? 'mid' : 'rgt'].getBoundingClientRect();
      this.turn = true;
      this.follow(
        (q) => this.setState({ [k]: clamp(col ? (q.clientY - r.top) / r.height : (q.clientX - r.left) / r.width, 0.2, 0.8) }),
        () => {
          this.turn = false;
          this.paint();
        },
      );
    };
  }
  // ---------- Tasten ----------
  down(e) {
    const s = this.state,
      k = e.key.toLowerCase(),
      ct = e.ctrlKey || e.metaKey,
      no = () => e.preventDefault();
    if (e.target.tagName === 'INPUT' && e.target.type === 'text' && !(ct && k === 's')) return;
    if (ct && k === 's') e.target.blur();
    if (this.m().leer && !ct && k !== 'f1' && k !== 'escape') return;
    if (s.dd) {
      if (k === 'escape') {
        no();
        e.stopPropagation();
        this.setState({ dd: '' });
      }
      if (k === 'arrowdown' || k === 'arrowup') {
        no();
        const L = [...this.el.root.querySelectorAll('.mn .mi')],
          i = L.findIndex((x) => x.matches(':focus'));
        if (L.length) L[(i + (k === 'arrowdown' ? 1 : -1) + L.length) % L.length].focus();
      }
      return;
    }
    if (ct) {
      if (k === 'z') {
        no();
        return e.shiftKey ? this.step(this.redo, this.hist, 'y') : this.step(this.hist, this.redo, 'z');
      }
      if (k === 'y') {
        no();
        return this.step(this.redo, this.hist, 'y');
      }
      if (k === 'e') {
        no();
        return this.exp();
      }
      if (k === 's') {
        no();
        return this.saveProject(e.shiftKey);
      }
      if (k === 'o') {
        no();
        return this.pick();
      }
      if (k === 'n') {
        no();
        return this.fresh();
      }
      if (/^[1-3]$/.test(k)) {
        no();
        return this.setState({ lay: +k - 1 });
      }
      return;
    }
    if ((k === 'arrowdown' || k === 'arrowup') && e.target.type !== 'range') {
      no();
      return this.openP(s.cur + (k === 'arrowdown' ? 1 : -1));
    }
    if (/^[1-6]$/.test(k)) return this.setState({ mode: +k, view: 3 });
    if (k === 'f') return this.fit();
    if (k === 'c') {
      no();
      return this.openChat();
    }
    if (k === '0') {
      // Ein Pixel der Ausgabe ist ein Pixel des Bildschirms
      const r = this.full(this.o());
      this.v2 = { z: (r ? r.W / r.w : 1) / ((window.devicePixelRatio || 1) * s.zoom), x: 0, y: 0 };
      return this.setState({ view: 3 });
    }
    if (k === 'd') {
      if (s.view < 3) this.was = s.view;
      return this.setState({ view: s.view === 3 ? this.was || 0 : 3, lay: s.lay === 1 ? 0 : s.lay });
    }
    if (k === 'o' && !s.orig) return this.setState({ orig: true });
    if (k === 'delete') return this.drop();
    if (k === 'f1') {
      no();
      return this.setState({ side: s.side === 'hilfe' ? '' : 'hilfe' });
    }
    if (k === ' ' && e.target === this.el.root) {
      no();
      this.space = true;
    }
    if (k === 'escape' && (this.drag || this.busy || s.side || s.xp || s.slot >= 0 || s.tx)) {
      no();
      e.stopPropagation();
      if (e.nativeEvent) e.nativeEvent.stopImmediatePropagation();
      if (this.drag) {
        this.drag = null;
        this.el.ghost.style.display = this.el.tmp.style.display = 'none';
        return this.setState({ hot: '', pull: '' });
      }
      if (this.busy) return this.stop();
      if (s.side) return this.setState({ side: '' });
      if (s.slot >= 0 || s.tx) return this.setState({ slot: -1, tx: null });
      this.setState({ xp: false });
    }
  }
  upKey(e) {
    if (e.key.toLowerCase() === 'o' && this.state.orig) this.setState({ orig: false });
    if (e.key === ' ') this.space = false;
  }
  // Regler: Umschalt beim Ziehen ist zehnmal feiner
  drg(e, val, min, max, put, start) {
    e.preventDefault();
    const el = e.currentTarget,
      r = el.getBoundingClientRect(),
      f = (max - min) / Math.max(1, r.width - 11);
    if (start) start();
    let v = e.shiftKey ? val : min + (e.clientX - r.left - 5.5) * f,
      x = e.clientX;
    const c = () => put(Math.max(min, Math.min(max, v)));
    c();
    el.focus({ preventScroll: true });
    const m = (q) => {
        v = Math.max(min, Math.min(max, v + (q.clientX - x) * f * (q.shiftKey ? 0.1 : 1)));
        x = q.clientX;
        c();
      },
      u = () => {
        window.removeEventListener('pointermove', m);
        window.removeEventListener('pointerup', u);
      };
    window.addEventListener('pointermove', m);
    window.addEventListener('pointerup', u);
  }
  sl(id, icon, val, min, max, txt, info, put, parse) {
    const s = this.state,
      dr = s.draft && s.draft.id === id,
      sv = () => this.save(),
      done = () => {
        if (!this.state.draft || this.state.draft.id !== id) return;
        const x = parseFloat(this.state.draft.v.replace(/\./g, /\.\d{1,2}$/.test(this.state.draft.v) ? '.' : '').replace(',', '.'));
        this.setState({ draft: null });
        if (isFinite(x)) {
          sv();
          put(Math.max(min, Math.min(max, parse ? parse(x) : x)));
        } else this.say('Gib eine Zahl ein, zum Beispiel 20.', true);
      };
    return {
      id,
      icon: IC[icon],
      val,
      min,
      max,
      info,
      fill: '--f:' + (((val - min) / (max - min)) * 100).toFixed(2) + '%',
      txt: dr ? s.draft.v : txt,
      down: (e) => this.drg(e, val, min, max, put, sv),
      chg: (e) => put(+e.target.value),
      type: (e) => this.setState({ draft: { id, v: e.target.value } }),
      blur: done,
      enter: (e) => {
        if (e.key === 'Enter') {
          e.stopPropagation();
          e.target.blur();
        }
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.setState({ draft: null });
        }
      },
    };
  }
  dd(id, icon, cur, list, go, info) {
    // kleines Menü. Eintrag: [Wert, Text, Zusatz, Symbol, Farbpunkt, Bild]
    const s = this.state,
      c = list.find((x) => x[0] === cur) || list[0],
      pic = (x) => ({ hasI: !!x[3], i: IC[x[3]] || '', hasD: !!x[4], d: x[4] || '', hasP: !!x[5], p: x[5] ? 'background-image:' + x[5] : '' });
    return {
      id,
      icon: IC[icon] || '',
      hasIcon: !!icon,
      t: c[1],
      ...pic(c),
      info,
      open: s.dd === id,
      ex: s.dd === id ? 'true' : 'false',
      toggle: () => {
        this.setState({ dd: s.dd === id ? '' : id });
        setTimeout(() => {
          const e = this.el.root.querySelector('.mn .on');
          if (e) e.focus();
        }, 40);
      },
      items:
        s.dd !== id
          ? []
          : list.map((x) => ({
              cls: 'mi' + (x[0] === cur ? ' on' : ''),
              t: x[1],
              sub: x[2] || '',
              ...pic(x),
              go: () => {
                this.setState({ dd: '' });
                if (x[0] !== cur) go(x[0]);
              },
            })),
    };
  }
  renderVals() {
    const s = this.state,
      m = this.m(),
      o = this.o(),
      f = this.find(m),
      cls = (b, x) => (x || 'rb') + (b ? ' on' : ''),
      st = (x) => (x ? 'true' : 'false'),
      T = s.tx && f(s.tx),
      pre = preset(m),
      sl = s.slot >= 0 && !T ? o.slots[s.slot] : null,
      whole = o.type !== 'pack' && s.slot < 3,
      count = s.mats.reduce((n, x) => n + findings(x).length, 0),
      R = this.res(m, o),
      Rn = R && R.k === this.key(m, o) ? R : null;
    m.outs.forEach((x) => this.res(m, x));
    s.mats.forEach((q) => q !== m && q.outs.forEach((x) => this.res(q, x)));
    const LC = ['#3cc28e', '#e0a845', '#f0737c'],
      LI = ['check', 'warn', 'close'],
      lv = (x) => Math.max(...x.map((c) => c[0]));
    const info = (s.info || 'Info|Zeige mit der Maus auf ein Element. Hier steht, was es macht.|Zieh Texturen ins Fenster.').split('|'),
      iT = info[3] && f(info[3]),
      side = s.side || (T ? 'tex' : 'out'),
      sel = (sl ? sl.tex : '') || '',
      on = s.mats.filter((x) => x.on),
      one = (x) => (e) => {
        this.save();
        this.slots(o.id, (y, i) => (i === s.slot || (whole && i < 3) ? { ...y, ...x(e, i) } : y));
      };
    return {
      zoom: s.zoom,
      vh: (s.high || innerHeight) / s.zoom + 'px', // Pixel, denn mit zoom rechnen Browser vh verschieden
      ic: IC,
      ref: this.refs2,
      info0: info[0].replace(/ \([^)]*\)$/, ''),
      infoK: (/ \(([^)]*)\)$/.exec(info[0]) || [])[1] || '',
      info1: info[1],
      infoT: info[2] || '',
      infoP: iT ? 'background-image:' + this.thumb(iT, -1, false) : '',
      infoI: iT ? IC['k_' + iT.kind] : '',
      infoC: iT ? KIND[iT.kind][1] : '',
      infoTI: iT ? IC.link : IC.tip,
      infoTC: iT ? '#a0a0a0' : '#e0a845',
      key: (e) => this.down(e),
      keyUp: (e) => this.upKey(e),
      over: (e) => {
        const t = e.target.closest && e.target.closest('[data-info]'),
          i = t ? t.dataset.info : '';
        if (i !== this.state.info) this.setState({ info: i });
      },
      click: (e) => {
        if (this.state.dd && !(e.target.closest && e.target.closest('[data-dd]'))) this.setState({ dd: '' });
        if (e.target.closest && e.target.closest('.talk') && String(getSelection())) return; // markierter Text bleibt zum Kopieren
        if (e.detail > 0 && !/INPUT/.test(e.target.tagName) && !this.state.dd) this.el.root.focus({ preventScroll: true });
      },
      isFile: s.file,
      pick: () => this.pick(),
      goSave: () => this.saveProject(false),
      saveC: this.dirty ? '#e9e9e9' : 'inherit',
      saveI:
        (this.title ? this.title + ': ' : '') +
        (m.leer && !this.file ? 'Speichert das Projekt.' : this.dirty ? 'Es gibt ungespeicherte Änderungen.' : 'Alles ist gespeichert.'),
      noop: (e) => e.preventDefault(),
      lays: [
        ['la', 'Packen und Vorschau'],
        ['lb', 'Nur Packen'],
        ['lc', 'Nur Vorschau'],
      ].map((l, i) => ({
        cls: cls(s.lay === i, 'lay'),
        icon: IC[l[0]],
        info: l[1] + ' (Strg + ' + (i + 1) + ')|Aufteilung der Fenster.',
        go: () => this.setState({ lay: i }),
      })),
      chat: s.chat,
      chatC: cls(s.chat),
      goChat: () => this.openChat(),
      ...(s.chat ? this.chatVals() : { talk: [], asks: [] }),
      help: () => this.setState({ side: s.side === 'hilfe' ? '' : 'hilfe' }),
      helpC: cls(s.side === 'hilfe'),
      leer: !!m.leer,
      same: sizes(m),
      pkgs2: [
        this.dd(
          'pkg',
          '',
          s.cur,
          s.mats.map((x, i) => [i, x.name, '', '', '', this.mini(x, x.outs.find((y) => y.type === 'color') || x.outs[0])]),
          (i) => this.openP(i),
          'Paket|Wählt das offene Paket.|Pfeil auf und ab wechselt auch.',
        ),
      ],

      mats: s.mats.map((x, i) => {
        const g = this.find(x),
          rs = x.outs.map((y) => {
            const h = this.last[y.id];
            return h && h.k === this.key(x, y) ? h : null;
          }),
          l = Math.max(...x.outs.map((y, j) => lv(checks(y, rs[j], g)))),
          sum = rs.every(Boolean)
            ? kb(rs.reduce((a, h, j) => a + h.size * (x.outs[j].type === 'normal' && x.outs[j].dir === 'both' ? 2 : 1), 0))
            : '…',
          me = i === s.cur;
        return {
          cls: 'pk' + (me ? ' on' : '') + (s.hot === 'pkg|' + i ? ' hot' : ''),
          id: 'pkg|' + i,
          sw: cls(x.on, 'sw'),
          on: st(x.on),
          dim: 'opacity:' + (x.on ? 1 : 0.4),
          name: x.name,
          same: sizes(x),
          open: me,
          sum,
          icon: IC[LI[l]],
          c: l ? LC[l] : '#656565',
          cur: st(me),
          ck: cls(x.on, 'ck'),
          warn: l > 0,
          mix: sizes(x).mix,
          nc: me ? '#fff' : '#a0a0a0',
          img: 'background-image:' + this.mini(x, x.outs.find((y) => y.type === 'color') || x.outs[0]),
          info:
            x.name +
            '|' +
            x.tex.length +
            ' Texturen, ' +
            x.outs.length +
            ' Ausgaben, ' +
            sum +
            ', ' +
            kb(x.outs.reduce((a, y) => a + vram(dims(x, y)), 0)) +
            ' auf der Grafikkarte.' +
            (sizes(x).mix ? ' Gemischte Größen.' : '') +
            '|Klick öffnet das Paket. Pfeil auf und ab wechselt.',
          go: () => this.openP(i),
          flip: () => {
            this.save();
            this.setState((q) => ({ mats: q.mats.map((y, j) => (j === i ? { ...y, on: !y.on } : y)) }));
          },
        };
      }),
      allC: cls(s.all),
      allOn: st(s.all),
      goAll: () =>
        this.setState({
          all: !s.all,
          msg: s.all ? 'Änderungen gelten nur noch für das offene Paket.' : 'Änderungen an Vorlage und Format gelten für alle Pakete.',
          bad: false,
        }),
      scope: s.all ? s.mats.length : 1,
      scC: s.all ? '#e9e9e9' : '#a0a0a0',
      scI:
        'Gilt für|' +
        (s.all ? 'Änderungen gelten für alle ' + s.mats.length + ' Pakete.' : 'Änderungen gelten nur für ' + m.name + '.') +
        '|Klick schaltet um.',
      preset: (s.tpl != null ? [] : [0]).map(() =>
        this.dd(
          'preset',
          'rgb',
          pre,
          Object.keys(PRESET)
            .map((p) => [
              p,
              PRESET[p][0],
              isOwn(p)
                ? ''
                : p === 'gltf'
                  ? 'ORM, OpenGL'
                  : p === 'unreal'
                    ? 'ORM, DirectX'
                    : p === 'unity'
                      ? 'Mask Map, OpenGL'
                      : 'eine Datei je Karte',
            ])
            .concat(pre ? [] : [['', 'Angepasst', '']]),
          (p) => p && this.preset(p),
          'Vorlage|Legt fest, welche Karte in welchem Kanal liegt.|Wähle hier dein Zielprogramm oder deine eigene Vorlage.',
        ),
      ),
      naming: s.tpl != null,
      tplV: s.tpl || '',
      tplC: (e) => this.setState({ tpl: e.target.value }),
      tplK: (e) => {
        if (e.key === 'Enter' && !e.isComposing) this.keepTpl();
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.setState({ tpl: null });
          this.el.root.focus({ preventScroll: true });
        }
      },
      tplB: cls(s.tpl != null),
      tplI: s.tpl != null ? IC.check : IC.keep,
      tplGo: () => (s.tpl != null ? this.keepTpl() : this.nameTpl()),
      tplX: s.tpl == null && isOwn(pre),
      tplXS: s.del && s.del === pre ? 'color:#f0737c' : '',
      tplDel: () => this.dropTpl(),
      add: () => this.add(),
      ...this.wires(m, o, f, T),
      cards: m.outs.map((x) => {
        const r = this.last[x.id],
          L = checks(x, r && r.k === this.key(m, x) ? r : null, f),
          l = lv(L),
          pk = x.type === 'pack',
          isO = x.id === o.id,
          tile = (c, w) => {
            const y = x.slots[c],
              t = f(y.tex),
              mk = t ? (w ? t.kind : means(t, y.ch)) : '',
              hot = s.hot === x.id + '|' + c,
              act = isO && s.slot === c && !T,
              img = t ? this.thumb(t, w ? -1 : y.ch, y.inv) : '',
              bad = t && y.inv && !w,
              lab = t
                ? mk === 'gloss' && y.inv
                  ? 'Roughness'
                  : mk === 'rough' && y.inv
                    ? 'Smoothness'
                    : KIND[mk][0]
                : y.used
                  ? 'Wert ' + y.val
                  : '',
              kk = !t ? '' : mk === 'gloss' && y.inv ? 'rough' : mk === 'rough' && y.inv ? 'gloss' : mk;
            return {
              id: x.id + '|' + c,
              ch: w ? 'RGB' : CH[c][0],
              col: w ? '#e9e9e9' : CH[c][1],
              lab,
              kind: t ? IC['k_' + kk] : '',
              kc: t ? KIND[kk][1] : '',
              num: !t && y.used ? '' + y.val : '',
              cls: 'tile' + (act ? ' on' : '') + (hot ? ' hot' : ''),
              pc: t ? (w ? '#e9e9e9' : CH[c][1]) : y.used ? '#a0a0a0' : '#595959',
              inv: !!bad,
              info:
                (w ? 'RGB' : 'Kanal ' + CH[c][0]) +
                '|' +
                (t
                  ? lab +
                    ': ' +
                    t.name +
                    (w ? '' : ', Kanal ' + CH[y.ch][0]) +
                    (bad ? ', umgekehrt' : '') +
                    '.|Ziehen steckt das Kabel um. Im leeren Raum löst es sich.'
                  : 'Dieser Kanal ist leer.|Zieh von hier ein Kabel zu einer Textur.'),
              grab: (e) =>
                this.grab(e, { o: x.id, c, w, col: t || !w ? (w ? '#e9e9e9' : CH[c][1]) : '#e9e9e9', at: y.tex || '' }, img, () =>
                  this.setState({ out: x.id, slot: c, tx: null, side: '' }),
                ),
              enter: (e) => {
                if (e.key === 'Enter') this.setState({ out: x.id, slot: c, tx: null, side: '' });
              },
            };
          };
        return {
          cls: cls(isO, 'out'),
          name: x.name,
          kind: IC['k_' + x.type],
          kc: '#a0a0a0',
          bad: l > 0,
          sum: r ? kb(r.size * (x.type === 'normal' && x.dir === 'both' ? 2 : 1)) : '…',
          px: r ? nf(r.W) : '',
          fmt: fmtName(x),
          icon: IC[LI[l]],
          c: LC[l],
          info: x.name + '|' + (L.find((q) => q[0] === l) || L[0]).slice(1).join('. '),
          go: () => this.setState({ out: x.id, slot: -1, tx: null, side: '' }),
          tiles: pk ? [0, 1, 2, 3].map((c) => tile(c)) : x.type === 'color' || hasA(x) ? [tile(0, true), tile(3)] : [tile(0, true)],
          ps: pk ? '104px' : '52px',
          img: 'background-image:' + this.mini(m, x),
          isN: x.type === 'normal',
          dt: x.dir === 'gl' ? 'GL' : x.dir === 'dx' ? 'DX' : 'GL + DX',
        };
      }),
      modes: [
        ['rgb', 'RGB', 'Alle Kanäle zusammen.'],
        [0],
        [1],
        [2],
        [3],
        [
          'gauge',
          'Abweichung',
          'Zeigt den Fehler durch das Speichern. Grün ist gut. Rot ist zu viel.|Halte O. Dann siehst du die Werte ohne Kompression.',
        ],
      ].map((x, i) => ({
        cls: cls(s.mode === i + 1),
        on: st(s.mode === i + 1),
        icon: x[1] ? IC[x[0]] : '',
        ltr: x[1] ? '' : CH[i - 1][0],
        c: x[1] ? 'inherit' : CH[i - 1][1],
        info: (x[1] || 'Kanal ' + CH[i - 1][0]) + ' (' + (i + 1) + ')|' + (x[2] || 'Zeigt nur diesen Kanal in Grau.'),
        go: () => this.setState({ mode: i + 1 }),
      })),
      stl: s.orig ? 'Ohne Kompression' : '',
      bs: 'flex:' + (s.lay === 1 ? 1 : s.r1) + ' 1 0;' + (s.lay === 2 ? 'display:none' : ''),
      rs:
        'flex:' +
        (s.lay === 2 ? 1 : 1 - s.r1) +
        ' 1 0;' +
        (s.lay === 1 ? 'display:none;' : '') +
        'flex-direction:' +
        (s.lay === 2 ? 'row' : 'column'),
      fs: 'flex:' + (s.chat ? s.r2 : 1) + ' 1 0',
      gs: 'flex:' + (1 - s.r2) + ' 1 0',
      d1: s.lay === 0,
      is2: s.view === 3 ? '' : 'display:none',
      is3: s.view === 3 ? 'display:none' : '',
      v2d: s.view === 3,
      v3d: s.view !== 3,
      matC: cls(s.view !== 3 && !s.show, 'vb'),
      matOn: st(s.view !== 3 && !s.show),
      goMat: () => this.setState({ show: false, view: s.view === 3 ? this.was || 0 : s.view }),
      views: [
        ['ball', 'Kugel'],
        ['cube', 'Würfel'],
        ['plane', 'Fläche'],
        ['img', '2D-Bild (D)'],
      ].map((x, i) => ({
        cls: cls(s.view === i),
        on: st(s.view === i),
        icon: IC[x[0]],
        info: x[1] + '|' + (i === 3 ? 'Zeigt die Ausgabe flach, auch jeden Kanal allein.' : 'Zeigt das Paket auf dieser Form.'),
        go: () => {
          if (i < 3) this.was = i;
          this.setState({ view: i });
        },
      })),
      shows: m.outs.map((o) => {
        const on = o.id === s.out && (s.show || s.view === 3);
        return {
          t: o.name,
          cls: cls(on, 'vb'),
          on: st(on),
          info: o.name + '|Zeigt nur diese Ausgabe.',
          img: 'background-image:' + this.mini(m, o),
          go: () => this.setState({ out: o.id, show: true, slot: -1, tx: null, side: '' }),
        };
      }),
      light: s.light,
      tile: s.tile,
      lf: '--f:' + ((s.light + 180) / 3.6).toFixed(1) + '%',
      tf: '--f:' + (((s.tile - 1) / 3) * 100).toFixed(1) + '%',
      setL: (e) => this.setState({ light: +e.target.value }),
      setT: (e) => this.setState({ tile: +e.target.value }),
      d2c: s.lay === 2 ? 'dv' : 'dv h',
      sp1: this.split('r1', false),
      sp2: this.split('r2', s.lay !== 2),
      h1: () => this.setState({ r1: 0.5 }),
      h2: () => this.setState({ r2: 0.5 }),
      fd: (e) => this.flatDown(e),
      fm: (e) => this.flatMove(e),
      fo: () => {
        if (this.el.pos) this.el.pos.textContent = '';
      },
      fit: () => this.fit(),
      bd: (e) => this.ballDown(e),
      breset: () => {
        this.v3 = { y: 0.5, p: 0.25, z: 1.26 };
        this.paint();
      },
      title: { out: '', tex: 'Textur', hilfe: 'Kurzanleitung', pruef: 'Prüfung' }[side],
      x: !!s.side || !!T,
      close: () => this.setState({ side: '', tx: null }),
      isO: side === 'out',
      notO: side !== 'out',
      headI: side === 'out' ? IC['k_' + o.type] : side === 'hilfe' ? IC.help : side === 'pruef' ? IC.search : IC.img,
      isX: side === 'tex',
      isH: side === 'hilfe',
      isP: side === 'pruef',
      finds: side === 'pruef' ? this.review() : [],
      fine: side === 'pruef' && !count,
      pruef: () => this.setState({ side: s.side === 'pruef' ? '' : 'pruef', xp: false }),
      pruefC: cls(s.side === 'pruef'),
      count: count ? '' + count : '',
      pruefI:
        'Prüfung|' +
        (count ? (count === 1 ? '1 Fund.' : count + ' Funde.') : 'Keine Funde.') +
        ' Condense sucht Fehler in deinen Texturen.|Klick zeigt alle Funde mit einer Lösung.',
      oddT: T
        ? findings(m)
            .filter((x) => x.tex === T.id)
            .map((x) => ({
              t: x.t,
              info: x.t + '|' + x.d,
              icon: x.sure ? IC.warn : IC.help,
              c: '#e0a845',
              go: () => this.setState({ side: 'pruef' }),
            }))
        : [],
      layT: T && LAY[T.kind] ? LAY[T.kind].map((k, c) => ({ c: CH[c][1], ch: CH[c][0], t: k ? KIND[k][0] : '' })).filter((x) => x.t) : [],
      live: () => this.goLive(),
      liveC: cls(s.live, 'rb big'),
      liveS: s.live ? 'background:#1f5a45;color:#7fe3bd' : '',
      liveI:
        'Live-Export|' +
        (s.live
          ? 'An: Jede Änderung geht sofort in den Zielordner.'
          : 'Aus. An: Condense exportiert jede Änderung sofort, auch aus anderen Programmen.') +
        '|Der erste Export fragt, bevor er fremde Dateien ersetzt.',
      oname: o.name,
      rename: (e) => this.put(o.id, { name: e.target.value.replace(/[\\/:*?"<>|]/g, '') }),
      rsv: () => this.save(),
      trash: () => {
        this.setState({ slot: -1, tx: null });
        setTimeout(() => this.drop(), 0);
      },
      trashT: () => this.drop(),
      hasS: !!sl,
      sch: whole ? 'RGB' : sl ? CH[s.slot][0] : '',
      scol: whole ? '#e9e9e9' : sl ? CH[s.slot][1] : '',
      srcs: sl
        ? [
            this.dd(
              'src',
              '',
              sel,
              [['', 'Fester Wert', '', 'num']].concat(
                m.tex.map((t) => [t.id, KIND[t.kind][0], sizes(m).mix ? px(t) : '', 'k_' + t.kind, '', this.thumb(t, -1, false)]),
              ),
              (v) => (v ? this.assign(v, o.id, s.slot) : one((_, i) => ({ tex: null, used: true, val: s.slot === 3 ? 255 : 0 }))()),
              'Quelle|Welche Textur in diesem Kanal liegt.',
            ),
          ]
        : [],
      isSrc: !!sl && !!sel && !whole,
      isVal: !!sl && !sel,
      chs: sl
        ? [
            this.dd(
              'ch',
              '',
              sl.ch,
              CH.map((c, i) => [i, 'Kanal ' + c[0], '', '', c[1]]),
              (v) => one(() => ({ ch: v }))(),
              'Quellkanal|Dieser Kanal der Quelle wird übernommen.',
            ),
          ]
        : [],
      inv: cls(sl && sl.inv),
      invOn: st(sl && sl.inv),
      goInv: one(() => ({ inv: !sl.inv })),
      vals:
        sl && !sel
          ? [
              this.sl('val', 'num', sl.val, 0, 255, nf(sl.val), 'Fester Wert|0 bis 255. Gilt für die ganze Fläche.', (v) =>
                this.slots(o.id, (y, i) => (i === s.slot || (whole && i < 3) ? { ...y, val: Math.round(v), used: true } : y)),
              ),
            ]
          : [],
      fmt: [
        this.dd(
          'fmt',
          '',
          o.fmt === 'webp' && !o.less ? 'webq' : o.fmt,
          Object.keys(FMT)
            .filter((k) => FMT[k][2] || o.type !== 'normal' || !o.less)
            .map((k) => [k, FMT[k][0], '', FMT[k][2] ? 'exact' : 'q']),
          (v) => this.edit({ fmt: FMT[v][1], less: FMT[v][2] }),
          'Format|Schild: verlustfrei. Balken: kleiner, aber ungenau.|' +
            (o.type === 'normal' && o.less ? 'Normal Maps bleiben exakt. Das Schloss gibt JPG frei.' : 'JPG hat keinen Kanal A.'),
        ),
      ],
      less: cls(o.less),
      lessOn: st(o.less),
      lockD: o.less ? IC.lossless : IC.unlock,
      lockI:
        'Verlustfrei|' +
        (o.less ? 'An: Die Werte bleiben exakt.' : 'Aus: Die Datei ist kleiner, aber ungenau.') +
        '|Gilt für ' +
        (o.type === 'pack' ? 'alle ' + o.name + ' Texturen' : 'alle ' + KIND[o.type][0] + ' Maps') +
        (s.all ? '.' : ' in diesem Paket.'),
      goLess: () =>
        this.edit(o.less ? { less: false, fmt: o.fmt === 'webp' || hasA(o) ? 'webp' : 'jpg' } : { less: true, fmt: o.fmt === 'jpg' ? 'png' : o.fmt }),
      quals: lossy(o)
        ? [
            this.sl(
              'q',
              'q',
              o.q,
              1,
              99,
              nf(o.q),
              'Qualität|Ein hoher Wert ist genauer. Die Datei wird größer.|Halte Umschalt für feine Schritte.',
              (v) => {
                this.setState((z) => ({
                  mats: z.mats.map((x, i) =>
                    i === z.cur || z.all
                      ? {
                          ...x,
                          outs: x.outs.map((y) =>
                            y.id === o.id || (i !== z.cur && y.name === o.name && y.type === o.type) ? { ...y, q: Math.round(v) } : y,
                          ),
                        }
                      : x,
                  ),
                }));
              },
            ),
          ]
        : [],
      size2: [
        this.dd(
          'size',
          'size',
          o.max,
          [[0, 'Original', kb(vram(dims(m, { ...o, max: 0 })))]].concat(
            [16384, 8192, 4096, 2048, 1024, 512, 256, 128, 64].map((v) => [
              v,
              v >= 1024 ? v / 1024 + 'K' : '' + v,
              v < Math.max(...dims(m, { ...o, max: 0 })) ? kb(vram(dims(m, { ...o, max: v }))) : '',
            ]),
          ),
          (v) => this.edit({ max: v }),
          'Größe|Bestimmt die längste Kante in Pixeln. Rechts steht der Speicher auf der Grafikkarte.|Die Ausgabe wird nie größer als die größte Quelle.',
        ),
      ],
      px: R && !R.fail ? nf(R.W) + ' × ' + nf(R.H) : '',
      vr: R && !R.fail ? kb(vram([R.W, R.H])) : '',
      isN: o.type === 'normal',
      bitD:
        o.fmt === 'png' || o.fmt === 'tiff'
          ? [
              this.dd(
                'bits',
                '',
                o.bits,
                [
                  [8, '8 Bit', '256 Stufen'],
                  [16, '16 Bit', '65.536 Stufen'],
                ],
                (v) => this.edit({ bits: v }),
                'Farbtiefe|16 Bit hat feine Stufen, gut für Normal und Höhe. Die Datei wird größer.|Nur PNG und TIFF können 16 Bit.',
              ),
            ]
          : [],
      dirs:
        o.type === 'normal'
          ? [
              this.dd(
                'dir',
                '',
                o.dir,
                [
                  ['gl', 'OpenGL', 'glTF, Unity, Blender', 'up'],
                  ['dx', 'DirectX', 'Unreal', 'dn'],
                  ['both', 'Beide', 'zwei Dateien', 'both'],
                ],
                (v) => this.edit({ dir: v }),
                'Richtung|OpenGL: Grün zeigt nach oben. DirectX: Grün zeigt nach unten.|Condense dreht den Grünkanal selbst um.',
              ),
            ]
          : [],
      oks: checks(o, Rn, f)
        .filter((c) => !c[0] && OK[c[1]])
        .map((c) => ({ icon: IC[OK[c[1]]], c: c[1] === 'Wird berechnet' ? '#656565' : '#a0a0a0', t: c[1], info: c[1] + '|' + c[2] })),
      checks: checks(o, Rn, f)
        .filter((c) => c[0])
        .map((c) => ({ icon: IC[LI[c[0]]], c: LC[c[0]], t: c[1], info: c[1] + '|' + c[2] })),
      fixB: !!Rn && lossy(o) && o.type !== 'color' && Rn.p99 > LIMIT[o.type],
      safe: () => this.edit({ less: true, fmt: o.fmt === 'jpg' ? 'png' : o.fmt }),
      size: R ? kb(R.size) : '…',
      cdown: (e) => this.cmpDown(e),
      ...this.gain(m, o, Rn),
      tname: T ? T.name : '',
      tpx: T ? nf(T.w) + ' × ' + nf(T.h) : '',
      timg: T ? 'background-image:' + this.thumb(T, -1, false) : '',
      kinds: T
        ? [
            this.dd(
              'kind',
              '',
              T.kind,
              Object.keys(KIND).map((k) => [k, KIND[k][0], '', 'k_' + k]),
              (v) => {
                this.save();
                this.mat((q) => relink({ ...q, tex: q.tex.map((t) => (t.id === s.tx ? { ...t, kind: v } : t)) }, q));
              },
              'Typ|Am Dateinamen erkannt. Hier kannst du ihn ändern.',
            ),
          ]
        : [],
      tdirs:
        T && T.kind === 'normal'
          ? [
              this.dd(
                'tdir',
                '',
                T.dir,
                [
                  ['gl', 'OpenGL', 'Grün nach oben', 'up'],
                  ['dx', 'DirectX', 'Grün nach unten', 'dn'],
                ],
                (v) => {
                  this.save();
                  this.mat((q) => ({ ...q, tex: q.tex.map((t) => (t.id === s.tx ? { ...t, dir: v } : t)) }));
                },
                'Richtung der Quelle|In welchem Format diese Datei vorliegt.',
              ),
            ]
          : [],
      xp: s.xp,
      xclose: () => {
        if (this.busy) this.stop();
        this.setState({ xp: false, fin: {} });
      },
      ...(s.xp ? this.table(cls, st) : { xrows: [], xk: [], xs: [] }),
      pkgs: on.length + ' / ' + s.mats.length,
      busy: s.busy,
      stop: () => this.stop(),
      doExp: () => this.exp(),
      prog: 'width:' + (s.prog * 100).toFixed(1) + '%',
      msg: s.msg,
      mc: s.bad ? '#f0737c' : '#e9e9e9',
      legend: Object.keys(KIND)
        .filter((k) => k === 'orm' || !LAY[k])
        .map((k) => ({ icon: IC['k_' + k], c: KIND[k][1], t: KIND[k][0] }))
        .concat(
          [
            ['same', 'Gleiche Größen'],
            ['mixed', 'Gemischte Größen'],
            ['linear', 'Linear'],
            ['exact', 'Verlustfrei'],
            ['q', 'Mit Verlust'],
          ].map((k) => ({ icon: IC[k[0]], c: '#e9e9e9', t: k[1] })),
        ),
      keys: [
        ['Kabel stecken', 'ziehen'],
        ['Kabel lösen', 'ins Leere ziehen'],
        ['Kanal leeren', 'Entf'],
        ['RGB, R, G, B, A', '1 bis 5'],
        ['Abweichung', '6'],
        ['Ohne Kompression', 'O halten'],
        ['Einpassen, 100 %', 'F, 0'],
        ['Zoomen', 'Rad'],
        ['Verschieben', 'rechts ziehen'],
        ['2D-Bild ein, aus', 'D'],
        ['Layout', 'Strg + 1 bis 3'],
        ['Rückgängig', 'Strg + Z'],
        ['Wiederholen', 'Strg + Y'],
        ['Öffnen', 'Strg + O'],
        ['Neues Projekt', 'Strg + N'],
        ['Speichern', 'Strg + S'],
        ['Speichern unter', 'Umschalt + Strg + S'],
        ['Paket wechseln', 'Pfeil auf, ab'],
        ['Export', 'Strg + E'],
        ['Claude', 'C'],
      ].map((k) => ({ a: k[0], b: k[1] })),
    };
  }
}

window.condense = start(App, document.querySelector('#host'));
// Ein Fehler im Programm darf nie still bleiben
['error', 'unhandledrejection'].forEach((k) =>
  window.addEventListener(k, (e) => {
    const x = e.reason || e.error || e.message;
    if (x) window.condense.say('Fehler im Programm: ' + ((x && x.message) || x), true);
  }),
);
window.condense.begin().catch((e) => window.condense.say(String(e), true));
