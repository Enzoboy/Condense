import { canvasOf, clamp, mix, sst } from './grund.js';

// ---------- Materialkugel, zeigt die Texturen so, wie sie gespeichert werden ----------
// Rechnet Kugel, Würfel und Fläche ohne WebGL. So sieht jeder Browser das gleiche Bild.
export const env = (dx, dy, dz, k, o) => {
  const h = sst(0, 1, dy * 0.5 + 0.5),
    w = mix(0.05, 0.6, k),
    q = 1 - 0.75 * k,
    s = (x) => 1 - sst(-w * 0.3, w, x),
    e =
      0.9 * s(Math.abs(dx - 0.85) - 0.08) * q * sst(-0.4, 0.3, dz) +
      (dz > -0.3 ? 2.6 * s(Math.abs(dx + 0.45) - 0.22) * s(Math.abs(dy - 0.45) - 0.3) * q : 0);
  o[0] = o[1] = o[2] = mix(0.05, 0.32, h) + e;
};
export const get = (t, u, v, o) => {
  const w = t.w,
    x = (u - Math.floor(u)) * w - 0.5,
    y = (v - Math.floor(v)) * t.h - 0.5,
    a = Math.floor(x),
    b = Math.floor(y),
    fx = x - a,
    fy = y - b,
    x0 = (a + w) % w,
    x1 = (a + 1) % w,
    y0 = ((b + t.h) % t.h) * w,
    y1 = ((b + 1) % t.h) * w,
    d = t.d;
  for (let c = 0; c < 3; c++)
    o[c] =
      ((d[(y0 + x0) * 4 + c] * (1 - fx) + d[(y0 + x1) * 4 + c] * fx) * (1 - fy) +
        (d[(y1 + x0) * 4 + c] * (1 - fx) + d[(y1 + x1) * 4 + c] * fx) * fy) /
      255;
};
export function render(M, W0, H0, q) {
  const cy = Math.cos(q.y),
    sy = Math.sin(q.y),
    cp = Math.cos(q.p),
    sp = Math.sin(q.p),
    rot = (x, y, z) => {
      const b = cp * y - sp * z,
        c = sp * y + cp * z;
      return [cy * x + sy * c, b, -sy * x + cy * c];
    },
    back = (x, y, z) => {
      const a = cy * x - sy * z,
        c = sy * x + cy * z;
      return [a, cp * y + sp * c, -sp * y + cp * c];
    },
    Z = q.z,
    S = Math.min(W0, H0),
    al = [0, 0, 0],
    nm = [0, 0, 0],
    mr = [0, 0, 0],
    ev = [0, 0, 0],
    la = (q.l * Math.PI) / 180,
    lx = Math.sin(la) * 0.75,
    lz = Math.cos(la) * 0.75,
    ll = Math.hypot(lx, 0.6, lz),
    L = [lx / ll, 0.6 / ll, lz / ll],
    hl = Math.hypot(L[0], L[1], L[2] + 1),
    H = [L[0] / hl, L[1] / hl, (L[2] + 1) / hl],
    D = rot(0, 0, -1),
    HB = 0.64;
  return canvasOf(W0, H0, (d) => {
    for (let j = 0; j < H0; j++)
      for (let i = 0; i < W0; i++) {
        const X = (((i + 0.5) * 2 - W0) / S) * Z,
          Y = (-((j + 0.5) * 2 - H0) / S) * Z,
          P = (j * W0 + i) * 4;
        let o,
          T,
          B,
          u,
          v,
          A = 1,
          N0;
        if (q.shape === 0) {
          const r2 = X * X + Y * Y,
            r = Math.sqrt(r2);
          A = clamp(((1 - r) * S) / 2 / Z + 0.5, 0, 1);
          if (!A) continue;
          o = rot(X, Y, Math.sqrt(Math.max(0, 1 - r2)));
          N0 = o;
          const t = Math.hypot(o[0], o[2]) || 1e-5;
          T = [o[2] / t, 0, -o[0] / t];
          u = (Math.atan2(o[0], o[2]) / Math.PI) * 2;
          v = 0.5 - (Math.asin(clamp(o[1], -1, 1)) / Math.PI) * 2;
        } else {
          const O = rot(X, Y, 3);
          let t = -1,
            ax = 0,
            sg = 1;
          if (q.shape === 1) {
            let a = -1e9,
              b = 1e9;
            for (let c = 0; c < 3; c++) {
              const k = 1 / (D[c] || 1e-9),
                m = (-HB - O[c]) * k,
                n = (HB - O[c]) * k,
                lo = Math.min(m, n);
              if (lo > a) {
                a = lo;
                ax = c;
              }
              b = Math.min(b, Math.max(m, n));
            }
            if (a > b) continue;
            t = a;
            sg = -Math.sign(D[ax]);
          } else {
            t = -O[2] / (D[2] || 1e-9);
            ax = 2;
            sg = D[2] < 0 ? 1 : -1;
            if (Math.abs(O[0] + D[0] * t) > 0.85 || Math.abs(O[1] + D[1] * t) > 0.85) continue;
          }
          const h = [O[0] + D[0] * t, O[1] + D[1] * t, O[2] + D[2] * t],
            e = q.shape === 1 ? HB : 0.85;
          N0 = [0, 0, 0];
          N0[ax] = sg;
          T = ax === 0 ? [0, 0, -sg] : ax === 1 ? [1, 0, 0] : [sg, 0, 0];
          B = [N0[1] * T[2] - N0[2] * T[1], N0[2] * T[0] - N0[0] * T[2], N0[0] * T[1] - N0[1] * T[0]];
          u = ((h[0] * T[0] + h[1] * T[1] + h[2] * T[2]) / e) * 0.5 + 0.5;
          v = 0.5 - ((h[0] * B[0] + h[1] * B[1] + h[2] * B[2]) / e) * 0.5;
        }
        if (!B) B = [N0[1] * T[2] - N0[2] * T[1], N0[2] * T[0] - N0[0] * T[2], N0[0] * T[1] - N0[1] * T[0]];
        u *= q.t;
        v *= q.t;
        d[P + 3] = A * 255;
        if (q.show) {
          get(M[3], u, v, al);
          d[P] = al[0] * 255;
          d[P + 1] = al[1] * 255;
          d[P + 2] = al[2] * 255;
          continue;
        }
        get(M[0], u, v, al);
        get(M[1], u, v, nm);
        get(M[2], u, v, mr);
        const tx = nm[0] * 2 - 1,
          ty = (nm[1] * 2 - 1) * q.dir,
          tz = Math.max(nm[2] * 2 - 1, 0.05),
          W = back(T[0] * tx + B[0] * ty + N0[0] * tz, T[1] * tx + B[1] * ty + N0[1] * tz, T[2] * tx + B[2] * ty + N0[2] * tz),
          nl0 = Math.hypot(W[0], W[1], W[2]) || 1,
          nx = W[0] / nl0,
          ny = W[1] / nl0,
          nz = W[2] / nl0;
        const R = clamp(mr[1], 0.05, 1),
          a = R * R,
          me = mr[2],
          ao = mr[0],
          nl = Math.max(nx * L[0] + ny * L[1] + nz * L[2], 0),
          nv = Math.max(nz, 0.02),
          nh = Math.max(nx * H[0] + ny * H[1] + nz * H[2], 0),
          f5 = Math.pow(1 - Math.max(H[2], 0), 5),
          g5 = Math.pow(1 - nv, 5),
          dd = nh * nh * (a * a - 1) + 1,
          Dq = (a * a) / (Math.PI * dd * dd),
          k = ((R + 1) * (R + 1)) / 8,
          G = ((nl / (nl * (1 - k) + k)) * nv) / (nv * (1 - k) + k);
        env(2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1, R, ev);
        for (let c = 0; c < 3; c++) {
          const li = Math.pow(al[c], 2.2),
            F0 = mix(0.04, li, me),
            F = F0 + (1 - F0) * f5;
          let x = (((1 - F) * (1 - me) * li) / Math.PI + (Dq * G * F) / (4 * nl * nv + 1e-3)) * nl * 3.1;
          x += ((1 - me) * li * (ny * 0.16 + 0.3) + ev[c] * (F0 + (Math.max(1 - R, F0) - F0) * g5)) * ao;
          d[P + c] = Math.pow(x / (1 + x * 0.35), 1 / 2.2) * 255;
        }
      }
  });
}
export class Ball {
  constructor(cv) {
    this.cv = cv;
    this.k = [];
    this.t = [];
  }
  load(i, key, w, h, d) {
    if (this.k[i] === key) return;
    this.k[i] = key;
    this.t[i] = [{ w, h, d }];
  }
  mip(i, n) {
    const L = this.t[i];
    let m = L[0];
    for (let c = 1; m.w > Math.max(n, 32) * 1.6 && m.h > 32; c++) {
      if (!L[c]) {
        const w = m.w >> 1,
          h = m.h >> 1,
          d = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let k = 0; k < 4; k++) {
              const p = (y * 2 * m.w + x * 2) * 4 + k;
              d[(y * w + x) * 4 + k] = (m.d[p] + m.d[p + 4] + m.d[p + m.w * 4] + m.d[p + m.w * 4 + 4] + 2) >> 2;
            }
        L[c] = { w, h, d };
      }
      m = L[c];
    }
    return m;
  }
  /** Bild in fester Größe, ohne Fenster */
  still(n, q) {
    const s = (n / q.z / q.t) * (q.shape ? 0.75 : 0.64);
    return render(
      [0, 1, 2, 3].map((i) => this.t[i] && this.mip(i, s)),
      n,
      n,
      q,
    );
  }
  draw(cv, q, max) {
    const k = window.devicePixelRatio || 1,
      w0 = cv.clientWidth,
      h0 = cv.clientHeight;
    if (!w0 || !h0) return;
    const f = Math.min(k, Math.sqrt(max / (w0 * h0))),
      W = Math.round(w0 * f),
      H = Math.round(h0 * f),
      key = JSON.stringify([this.k, W, H, q]);
    if (cv.key === key) return;
    cv.key = key;
    const n = (Math.min(W, H) / q.z / q.t) * (q.shape ? 0.75 : 0.64),
      M = [0, 1, 2, 3].map((i) => this.t[i] && this.mip(i, n)),
      im = render(M, W, H, q);
    cv.width = W;
    cv.height = H;
    cv.getContext('2d').drawImage(im, 0, 0);
  }
}
