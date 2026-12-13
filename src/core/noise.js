// Deterministic noise utilities (value/gradient noise, fbm, tileable variants)

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rand = mulberry32(1337);
export const randRange = (a, b, r = rand) => a + (b - a) * r();
export const pick = (arr, r = rand) => arr[Math.floor(r() * arr.length) % arr.length];

function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

// Gradient noise in [-1,1]; optional period for tiling.
export function gnoise(x, y, seed = 0, px = 0, py = 0) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const g = (ix, iy, dx, dy) => {
    if (px) ix = ((ix % px) + px) % px;
    if (py) iy = ((iy % py) + py) % py;
    const a = hash2(ix, iy, seed) * Math.PI * 2;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const u = fade(xf), v = fade(yf);
  return lerp(
    lerp(g(xi, yi, xf, yf), g(xi + 1, yi, xf - 1, yf), u),
    lerp(g(xi, yi + 1, xf, yf - 1), g(xi + 1, yi + 1, xf - 1, yf - 1), u),
    v
  ) * 1.41;
}

export function fbm(x, y, oct = 5, seed = 0, lac = 2.0, gain = 0.5) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * gnoise(x * f, y * f, seed + i * 31);
    n += a; a *= gain; f *= lac;
  }
  return s / n;
}

export function ridged(x, y, oct = 5, seed = 0) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    const v = 1 - Math.abs(gnoise(x * f, y * f, seed + i * 17));
    s += a * v * v; n += a; a *= 0.5; f *= 2.03;
  }
  return s / n;
}

// Tileable fbm over a w x h grid with base period `p` cells.
export function tileFbm(w, h, period, oct = 5, seed = 0, gain = 0.5) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, a = 0.5, n = 0, p = period;
      for (let o = 0; o < oct; o++) {
        s += a * gnoise((x / w) * p, (y / h) * p, seed + o * 13, p, p);
        n += a; a *= gain; p *= 2;
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

// Tileable Worley (cellular): distance to nearest cell border, ~[0,1]
export function tileWorley(w, h, cells, seed = 0) {
  const r = mulberry32(seed + 99);
  const pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + r()) / cells, (j + r()) / cells]);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const ci = Math.floor(u * cells), cj = Math.floor(v * cells);
      let d1 = 9, d2 = 9;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        let ii = ci + di, jj = cj + dj, ox = 0, oy = 0;
        if (ii < 0) { ii += cells; ox = -1; } else if (ii >= cells) { ii -= cells; ox = 1; }
        if (jj < 0) { jj += cells; oy = -1; } else if (jj >= cells) { jj -= cells; oy = 1; }
        const p = pts[jj * cells + ii];
        const dx = p[0] + ox - u, dy = p[1] + oy - v;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      out[y * w + x] = Math.min(1, (d2 - d1) * cells); // edge distance (0 at cell borders)
    }
  }
  return out;
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export { lerp };
