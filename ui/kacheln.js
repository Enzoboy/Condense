import { canvasOf } from './grund.js';
import { kern } from './kern.js';

// Scharfe Ausschnitte über der Vorschau. Die Vorschau hat höchstens 2048 Pixel je Kante,
// darum holt sich die Anzeige beim Zoomen den sichtbaren Teil der Ausgabe in voller Auflösung.
export class Tiles {
  constructor(paint) {
    this.paint = paint;
    this.slots = {};
  }
  /**
   * `src`: { key, side, W, H, w, h, job } mit voller Größe und Größe der Vorschau.
   * `v`: sichtbarer Teil x, y, w, h in Pixeln der Ausgabe, `at` legt die Ausgabe auf die Zeichenfläche: x, y und Maßstab,
   * `px`: Bildschirmpixel je Einheit der Zeichenfläche.
   */
  draw(g, slot, src, mode, v) {
    if (src.W <= src.w && src.H <= src.h) return;
    const S = (this.slots[slot] = this.slots[slot] || {}),
      id = src.key + src.side,
      [ax, ay, zx, zy] = v.at,
      scale = zx * v.px; // Bildschirmpixel je Pixel der Ausgabe
    if (S.id !== id) {
      clearTimeout(S.wait);
      Object.assign(S, { id, tile: null, want: null, wait: 0, done: '' });
    }
    const t = S.tile;
    if (t && t.x < v.x + v.w && t.x + t.fw > v.x && t.y < v.y + v.h && t.y + t.fh > v.y) {
      const s = scale * t.k;
      g.imageSmoothingEnabled = s < 2;
      g.imageSmoothingQuality = 'high';
      g.drawImage(this.image(t, mode), ax + t.x * zx, ay + t.y * zy, t.w * t.k * zx, t.h * t.k * zy);
    }
    if (scale <= (src.w / src.W) * 1.02) return; // die Vorschau ist fein genug
    const x0 = Math.max(0, Math.floor(v.x)),
      y0 = Math.max(0, Math.floor(v.y)),
      x1 = Math.min(src.W, Math.ceil(v.x + v.w)),
      y1 = Math.min(src.H, Math.ceil(v.y + v.h));
    if (x1 <= x0 || y1 <= y0) return;
    if (t && t.x <= x0 && t.y <= y0 && t.x + t.fw >= x1 && t.y + t.fh >= y1 && 1 / t.k >= Math.min(1, scale) * 0.98) return;
    // etwas Rand, damit kleines Verschieben nichts nachlädt
    const mx = Math.ceil((x1 - x0) * 0.12),
      my = Math.ceil((y1 - y0) * 0.12),
      x = Math.max(0, x0 - mx),
      y = Math.max(0, y0 - my),
      w = Math.min(src.W, x1 + mx) - x,
      h = Math.min(src.H, y1 + my) - y;
    S.want = { x, y, w, h, to: Math.ceil(Math.max(w, h) * Math.min(1, scale) * (scale < 1 ? 2 : 1)), src };
    if (S.busy || S.done === this.name(S.want)) return;
    clearTimeout(S.wait);
    S.wait = setTimeout(() => this.fetch(S), 90);
  }
  name(q) {
    return [q.x, q.y, q.w, q.h, q.to].join();
  }
  async fetch(S) {
    const q = S.want,
      id = S.id;
    if (!q || S.busy) return;
    S.busy = true;
    try {
      const t = await kern.part(q.src.job(), q.src.side, q.x, q.y, q.w, q.h, q.to);
      if (S.id === id) {
        // Hat sich die Datei gerade geändert, passt die Größe nicht mehr. Dann kommt gleich ein neues Ergebnis
        if (t.W === q.src.W && t.H === q.src.H) S.tile = t;
      }
    } catch {} // die Vorschau bleibt stehen
    if (S.id === id) S.done = this.name(q); // dieselbe Frage nie zweimal
    S.busy = false;
    this.paint();
  }
  image(t, mode) {
    t.im = t.im || {};
    return (t.im[mode] =
      t.im[mode] ||
      canvasOf(t.w, t.h, (d) => {
        const a = t.d;
        for (let i = 0; i < d.length; i += 4) {
          for (let c = 0; c < 3; c++) d[i + c] = a[i + (mode === 1 ? c : mode - 2)];
          d[i + 3] = 255;
        }
      }));
  }
  /** Werte eines Pixels der Ausgabe, falls er in voller Auflösung da ist */
  at(slot, key, x, y) {
    const S = this.slots[slot],
      t = S && S.tile;
    if (!t || t.k > 1 || !S.id.startsWith(key)) return null;
    const i = Math.floor(x) - t.x,
      j = Math.floor(y) - t.y;
    return i < 0 || j < 0 || i >= t.w || j >= t.h ? null : t.d.subarray((j * t.w + i) * 4, (j * t.w + i) * 4 + 4);
  }
}
