// Kleine Helfer für Zahlen und Bilder
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  mix = (a, b, t) => a + (b - a) * t,
  sst = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
export const canvasOf = (w, h, f) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }),
    im = g.createImageData(w, h);
  f(im.data);
  g.putImageData(im, 0, 0);
  return c;
};
