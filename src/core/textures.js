import * as THREE from 'three';
import { tileFbm, tileWorley, mulberry32 } from './noise.js';

// ---------------------------------------------------------------------------
// Procedural texture factory. Everything in the game is generated at runtime.
// ---------------------------------------------------------------------------

export const TEX = {};
let maxAniso = 8;

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function finishTex(tex, { srgb = false, repeat = true, aniso = true } = {}) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = aniso ? maxAniso : 1;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function canvasTex(c, opts) { return finishTex(new THREE.CanvasTexture(c), opts); }

function dataTex(data, w, h, opts) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  return finishTex(t, opts);
}

// height (Float32, any range) -> tangent space normal map (Uint8 RGBA), tileable
function normalFromHeight(hf, w, h, strength = 2) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = hf[y * w + ((x - 1 + w) % w)], r = hf[y * w + ((x + 1) % w)];
      const u = hf[((y - 1 + h) % h) * w + x], d = hf[((y + 1) % h) * w + x];
      let nx = (l - r) * strength, ny = (d - u) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * w + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

function heightFromCanvas(c) {
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const hf = new Float32Array(c.width * c.height);
  for (let i = 0; i < hf.length; i++) hf[i] = d[i * 4] / 255;
  return hf;
}

function noiseCanvas(size, period, oct, seed, lo = 0, hi = 255, gain = 0.55) {
  const n = tileFbm(size, size, period, oct, seed, gain);
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < n.length; i++) {
    const v = lo + (hi - lo) * Math.min(1, Math.max(0, n[i] * 0.5 + 0.5));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------------------
// Multi-channel painter: albedo / height / ORM (r=ao,g=rough,b=metal) / emissive
// ---------------------------------------------------------------------------
class Painter {
  constructor(w, h = w) {
    this.w = w; this.h = h;
    this.al = canvas(w, h).getContext('2d');
    this.ht = canvas(w, h).getContext('2d');
    this.orm = canvas(w, h).getContext('2d');
    this.em = canvas(w, h).getContext('2d');
    this.em.fillStyle = '#000'; this.em.fillRect(0, 0, w, h);
  }
  rect(x, y, w, h, o) {
    if (o.a) { this.al.fillStyle = o.a; this.al.fillRect(x, y, w, h); }
    if (o.h !== undefined) { const g = Math.round(o.h * 255); this.ht.fillStyle = `rgb(${g},${g},${g})`; this.ht.fillRect(x, y, w, h); }
    if (o.r !== undefined) { this.orm.fillStyle = `rgb(255,${Math.round(o.r * 255)},${Math.round((o.m || 0) * 255)})`; this.orm.fillRect(x, y, w, h); }
    if (o.e) { this.em.fillStyle = o.e; this.em.fillRect(x, y, w, h); }
  }
  path(fn, o) {
    for (const [ctx, style] of [[this.al, o.a], [this.ht, o.h !== undefined ? `rgb(${o.h * 255 | 0},${o.h * 255 | 0},${o.h * 255 | 0})` : null], [this.orm, o.r !== undefined ? `rgb(255,${o.r * 255 | 0},${(o.m || 0) * 255 | 0})` : null], [this.em, o.e]]) {
      if (!style) continue;
      ctx.beginPath(); fn(ctx); ctx.fillStyle = style; ctx.fill();
    }
  }
  overlay(src, alpha, op = 'multiply', target = 'al') {
    const ctx = this[target];
    ctx.save(); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = op;
    ctx.fillStyle = ctx.createPattern(src, 'repeat');
    ctx.fillRect(0, 0, this.w, this.h); ctx.restore();
  }
  gradient(x, y, w, h, c0, c1, target = 'al', op = 'source-over') {
    const ctx = this[target];
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, c0); g.addColorStop(1, c1);
    ctx.save(); ctx.globalCompositeOperation = op; ctx.fillStyle = g; ctx.fillRect(x, y, w, h); ctx.restore();
  }
  build(normalStrength = 3) {
    const hf = heightFromCanvas(this.ht.canvas);
    const n = normalFromHeight(hf, this.w, this.h, normalStrength);
    return {
      map: canvasTex(this.al.canvas, { srgb: true }),
      normalMap: dataTex(n, this.w, this.h),
      ormMap: canvasTex(this.orm.canvas),
      emissiveMap: canvasTex(this.em.canvas, { srgb: true }),
    };
  }
}

// ---------------------------------------------------------------------------
// Facades. Each tile spans 4 bays x 4 floors. Bay = 3.6m, floor = 3.3m.
// ---------------------------------------------------------------------------
export const FACADE_TILE = { w: 14.4, h: 13.2, bays: 4, floors: 4 };

const WARM_LIGHTS = ['#ffcf8a', '#ffd9a0', '#ffc070', '#ffe2b8', '#ffb860', '#f8e8d0'];
const COOL_LIGHTS = ['#d8ecff', '#eaf4ff', '#cfe0ff', '#fff6e8'];

function windowGlass(p, x, y, w, h, r, lit, litColor, curtains = true) {
  // glass with sky reflection gradient
  const g = p.al.createLinearGradient(x, y, x + w * 0.3, y + h);
  g.addColorStop(0, '#5b6b78'); g.addColorStop(0.45, '#1d252c'); g.addColorStop(1, '#2b3339');
  p.al.fillStyle = g; p.al.fillRect(x, y, w, h);
  p.rect(x, y, w, h, { h: 0.12, r: 0.06, m: 0.0 });
  if (curtains && r() < 0.6) {
    const cw = w * (0.2 + r() * 0.25);
    const cc = ['#d8cdb8', '#efe6d4', '#b9a58a', '#8c7b6a'][Math.floor(r() * 4)];
    p.rect(x, y, cw, h, { a: cc, r: 0.8 });
    p.rect(x + w - cw * (0.6 + r() * 0.5), y, cw, h, { a: cc, r: 0.8 });
  }
  if (lit) {
    const eg = p.em.createRadialGradient(x + w / 2, y + h * 0.3, 2, x + w / 2, y + h / 2, Math.max(w, h) * 0.8);
    eg.addColorStop(0, litColor); eg.addColorStop(1, shade(litColor, 0.45));
    p.em.fillStyle = eg; p.em.fillRect(x + 2, y + 2, w - 4, h - 4);
  }
}

function shade(hex, f) {
  const c = new THREE.Color(hex).multiplyScalar(f);
  return '#' + c.getHexString();
}

function facadeMediterranean(seed) {
  const S = 1024, P = new Painter(S);
  const r = mulberry32(seed);
  const bw = S / 4, fh = S / 4;
  P.rect(0, 0, S, S, { a: '#ebe3d3', h: 0.5, r: 0.92, m: 0 });
  P.overlay(noiseCanvas(256, 6, 5, seed, 150, 255), 0.35, 'multiply');
  P.overlay(noiseCanvas(256, 24, 3, seed + 3, 90, 170), 0.25, 'source-over', 'ht');
  const shutterCols = ['#3f6150', '#4d6f84', '#5f7a52', '#7a8f8a', '#425a6e', '#8a5a3c'];
  const shutter = shutterCols[Math.floor(r() * shutterCols.length)];
  for (let f = 0; f < 4; f++) {
    const y0 = f * fh;
    // string course
    P.rect(0, y0 + fh - 10, S, 10, { a: '#d9cfbd', h: 0.72, r: 0.85 });
    P.rect(0, y0 + fh - 10, S, 2, { a: '#bfb39e', h: 0.8 });
    for (let b = 0; b < 4; b++) {
      const x0 = b * bw;
      const ww = bw * 0.36, wh = fh * 0.56;
      const wx = x0 + (bw - ww) / 2, wy = y0 + fh * 0.18;
      const lit = r() < 0.42, closed = r() < 0.25;
      const lc = WARM_LIGHTS[Math.floor(r() * WARM_LIGHTS.length)];
      // lintel and sill
      P.rect(wx - 10, wy - 12, ww + 20, 12, { a: '#f3ede2', h: 0.78, r: 0.8 });
      P.rect(wx - 12, wy + wh, ww + 24, 10, { a: '#f1ebe0', h: 0.85, r: 0.8 });
      // frame + recess
      P.rect(wx - 5, wy - 2, ww + 10, wh + 4, { a: '#f6f2ea', h: 0.55, r: 0.5 });
      windowGlass(P, wx, wy, ww, wh, r, lit && !closed, lc);
      // mullions
      P.rect(wx + ww / 2 - 2, wy, 4, wh, { a: '#f4f1ea', h: 0.5, r: 0.5 });
      P.rect(wx, wy + wh * 0.38, ww, 3, { a: '#f4f1ea', h: 0.5, r: 0.5 });
      // shutters (louvered)
      const sw = ww / 2 + 2;
      const drawShutter = (sx) => {
        P.rect(sx, wy - 2, sw, wh + 4, { a: shutter, h: 0.62, r: 0.55 });
        for (let k = 6; k < wh; k += 9) {
          P.rect(sx + 3, wy + k, sw - 6, 4, { a: shade(shutter, 0.7), h: 0.56 });
          P.rect(sx + 3, wy + k + 4, sw - 6, 2, { a: shade(shutter, 1.2), h: 0.66 });
        }
        if (lit) P.rect(sx + 4, wy + 6, sw - 8, wh - 10, { e: shade(lc, 0.18) });
      };
      if (closed) { drawShutter(wx - 1); drawShutter(wx + ww / 2 - 1); }
      else { drawShutter(wx - sw - 4); drawShutter(wx + ww + 4); }
      // rain streak / dirt under sill
      P.gradient(wx - 8, wy + wh + 10, ww + 16, 60, 'rgba(90,80,65,0.25)', 'rgba(90,80,65,0)');
    }
  }
  // weathering top-down
  P.gradient(0, 0, S, S, 'rgba(120,105,90,0.0)', 'rgba(120,105,90,0.12)');
  return P.build(4);
}

function facadeStone(seed) {
  const S = 1024, P = new Painter(S);
  const r = mulberry32(seed);
  const bw = S / 4, fh = S / 4;
  P.rect(0, 0, S, S, { a: '#d9cbb0', h: 0.55, r: 0.88 });
  // ashlar blocks
  for (let y = 0; y < S; y += 32) {
    const off = (y / 32) % 2 ? 0 : 48;
    for (let x = -96; x < S; x += 96) {
      const v = 200 + r() * 30;
      P.rect(x + off + 2, y + 2, 92, 28, { a: `rgb(${v | 0},${(v * 0.94) | 0},${(v * 0.82) | 0})`, h: 0.58 + r() * 0.04 });
    }
    P.rect(0, y, S, 2, { a: '#a69a85', h: 0.42 });
  }
  P.overlay(noiseCanvas(256, 8, 5, seed, 160, 255), 0.4, 'multiply');
  for (let f = 0; f < 4; f++) {
    const y0 = f * fh;
    P.rect(0, y0 + fh - 18, S, 18, { a: '#e4d8c2', h: 0.85, r: 0.8 });
    P.rect(0, y0 + fh - 18, S, 4, { a: '#f0e6d4', h: 0.95 });
    P.rect(0, y0 + fh - 4, S, 4, { a: '#b3a68f', h: 0.7 });
    for (let b = 0; b < 4; b++) {
      const x0 = b * bw;
      const ww = bw * 0.42, wh = fh * 0.62;
      const wx = x0 + (bw - ww) / 2, wy = y0 + fh * 0.12;
      const lit = r() < 0.45;
      const lc = WARM_LIGHTS[Math.floor(r() * WARM_LIGHTS.length)];
      // pediment
      P.path((c) => { c.moveTo(wx - 18, wy - 10); c.lineTo(wx + ww / 2, wy - 38); c.lineTo(wx + ww + 18, wy - 10); c.closePath(); }, { a: '#eadfcb', h: 0.9, r: 0.8 });
      P.rect(wx - 18, wy - 12, ww + 36, 8, { a: '#efe5d2', h: 0.95 });
      P.rect(wx - 10, wy - 4, ww + 20, wh + 8, { a: '#e8dcc6', h: 0.75, r: 0.8 });
      windowGlass(P, wx, wy, ww, wh, r, lit, lc);
      P.rect(wx + ww / 2 - 3, wy, 6, wh, { a: '#efe9dd', h: 0.6, r: 0.5 });
      for (let k = 1; k < 4; k++) P.rect(wx, wy + (wh * k) / 4, ww, 3, { a: '#efe9dd', h: 0.6, r: 0.5 });
      // wrought iron balcony railing
      const ry = wy + wh - 46;
      P.rect(wx - 16, ry, ww + 32, 4, { a: '#1c1d1f', h: 0.9, r: 0.45, m: 0.8 });
      P.rect(wx - 16, wy + wh, ww + 32, 8, { a: '#cbbfa8', h: 0.95, r: 0.8 });
      for (let k = wx - 14; k < wx + ww + 16; k += 9) P.rect(k, ry, 2.5, 46, { a: '#1c1d1f', h: 0.85, r: 0.45, m: 0.8 });
    }
  }
  P.gradient(0, 0, S, S, 'rgba(70,60,50,0.0)', 'rgba(70,60,50,0.15)');
  return P.build(3);
}

function facadeGlass(seed) {
  const S = 1024, P = new Painter(S);
  const r = mulberry32(seed);
  const cols = 8, rows = 4;
  const cw = S / cols, rh = S / rows;
  P.rect(0, 0, S, S, { a: '#30373d', h: 0.5, r: 0.35, m: 0.6 });
  for (let j = 0; j < rows; j++) {
    const litFloor = r() < 0.5;
    for (let i = 0; i < cols; i++) {
      const x = i * cw, y = j * rh;
      // spandrel
      P.rect(x, y + rh - 46, cw, 46, { a: '#3c4650', h: 0.55, r: 0.25, m: 0.85 });
      // glass panel: reflective, tinted
      const tint = 60 + r() * 25;
      const g = P.al.createLinearGradient(x, y, x + cw, y + rh);
      g.addColorStop(0, `rgb(${tint * 0.75 | 0},${tint * 1.05 | 0},${tint * 1.2 | 0})`);
      g.addColorStop(1, `rgb(${tint * 0.45 | 0},${tint * 0.6 | 0},${tint * 0.72 | 0})`);
      P.al.fillStyle = g; P.al.fillRect(x + 4, y + 4, cw - 8, rh - 54);
      P.rect(x + 4, y + 4, cw - 8, rh - 54, { h: 0.45, r: 0.04 + r() * 0.04, m: 0.92 });
      if (litFloor && r() < 0.8) {
        const lc = COOL_LIGHTS[Math.floor(r() * COOL_LIGHTS.length)];
        P.rect(x + 6, y + 6, cw - 12, rh - 58, { e: shade(lc, 0.75) });
        // ceiling light strips
        P.rect(x + 6, y + 10, cw - 12, 4, { e: lc });
      }
      // mullions
      P.rect(x, y, 4, rh, { a: '#8a939b', h: 0.62, r: 0.3, m: 1 });
      P.rect(x, y + rh - 50, cw, 4, { a: '#8a939b', h: 0.62, r: 0.3, m: 1 });
    }
  }
  return P.build(2);
}

function facadeModern(seed) {
  const S = 1024, P = new Painter(S);
  const r = mulberry32(seed);
  const bw = S / 4, fh = S / 4;
  P.rect(0, 0, S, S, { a: '#ecebe6', h: 0.55, r: 0.75 });
  P.overlay(noiseCanvas(256, 10, 4, seed, 200, 255), 0.35, 'multiply');
  for (let f = 0; f < 4; f++) {
    const y0 = f * fh;
    for (let b = 0; b < 4; b++) {
      const x0 = b * bw;
      const lit = r() < 0.4;
      const lc = WARM_LIGHTS[Math.floor(r() * WARM_LIGHTS.length)];
      // floor-to-ceiling sliding doors
      windowGlass(P, x0 + 14, y0 + 26, bw - 28, fh - 70, r, lit, lc);
      P.rect(x0 + bw / 2 - 3, y0 + 26, 6, fh - 70, { a: '#55595c', h: 0.5, r: 0.35, m: 0.9 });
      P.rect(x0 + 10, y0 + 22, bw - 20, 4, { a: '#55595c', h: 0.5, r: 0.35, m: 0.9 });
      if (r() < 0.4) { // sun blind
        const bh = (fh - 70) * (0.2 + r() * 0.6);
        P.rect(x0 + 14, y0 + 26, bw - 28, bh, { a: ['#d8d2c4', '#c9b79a', '#9aa7a8'][Math.floor(r() * 3)], h: 0.52, r: 0.85 });
      }
    }
    // slab edge (geometry also adds balconies)
    P.rect(0, y0 + fh - 40, S, 40, { a: '#f4f3ef', h: 0.8, r: 0.7 });
    P.gradient(0, y0 + fh, S, 30, 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0)', 'al');
  }
  return P.build(3);
}

function facadeHotel(seed) {
  const S = 1024, P = new Painter(S);
  const r = mulberry32(seed);
  const bw = S / 4, fh = S / 4;
  P.rect(0, 0, S, S, { a: '#e2c79c', h: 0.5, r: 0.9 });
  P.overlay(noiseCanvas(256, 7, 5, seed, 160, 255), 0.35, 'multiply');
  for (let f = 0; f < 4; f++) {
    const y0 = f * fh;
    P.rect(0, y0 + fh - 12, S, 12, { a: '#f2ead9', h: 0.85, r: 0.8 });
    for (let b = 0; b < 4; b++) {
      const x0 = b * bw;
      const ww = bw * 0.44, wh = fh * 0.6;
      const wx = x0 + (bw - ww) / 2, wy = y0 + fh * 0.16;
      const lit = r() < 0.5;
      const lc = WARM_LIGHTS[Math.floor(r() * WARM_LIGHTS.length)];
      // arched surround
      P.path((c) => { c.rect(wx - 12, wy + ww / 2, ww + 24, wh - ww / 2 + 6); c.moveTo(wx - 12, wy + ww / 2); c.arc(wx + ww / 2, wy + ww / 2, ww / 2 + 12, Math.PI, 0); }, { a: '#f6efe2', h: 0.8, r: 0.8 });
      P.path((c) => { c.rect(wx, wy + ww / 2, ww, wh - ww / 2); c.moveTo(wx, wy + ww / 2); c.arc(wx + ww / 2, wy + ww / 2, ww / 2, Math.PI, 0); }, { a: '#1f272e', h: 0.15, r: 0.05 });
      if (lit) P.path((c) => { c.rect(wx + 3, wy + ww / 2, ww - 6, wh - ww / 2 - 3); c.moveTo(wx + 3, wy + ww / 2); c.arc(wx + ww / 2, wy + ww / 2, ww / 2 - 3, Math.PI, 0); }, { e: lc });
      P.rect(wx + ww / 2 - 2, wy + 6, 4, wh - 6, { a: '#f6efe2', h: 0.5 });
      // balcony
      P.rect(wx - 20, wy + wh - 40, ww + 40, 3, { a: '#2a2a2a', h: 0.9, r: 0.4, m: 0.8 });
      for (let k = wx - 18; k < wx + ww + 20; k += 8) P.rect(k, wy + wh - 40, 2, 40, { a: '#2a2a2a', h: 0.85, r: 0.4, m: 0.8 });
      P.rect(wx - 22, wy + wh, ww + 44, 9, { a: '#efe6d4', h: 0.95 });
    }
  }
  P.gradient(0, 0, S, S, 'rgba(110,70,40,0.0)', 'rgba(110,70,40,0.12)');
  return P.build(4);
}

function facadeShops(seed) {
  // 4 shop units wide, one floor (3.3m) tall -> texture 1024x256 mapped to 14.4m x 4.4m
  const W = 1024, H = 320, P = new Painter(W, H);
  const r = mulberry32(seed);
  P.rect(0, 0, W, H, { a: '#d8d2c6', h: 0.6, r: 0.85 });
  P.overlay(noiseCanvas(256, 8, 4, seed, 170, 255), 0.4, 'multiply');
  const signCols = ['#1d2b3a', '#5a1e1e', '#1e3a2b', '#2b2b2b', '#6b4b1e', '#203a5a'];
  const signLight = ['#ffd38a', '#ffffff', '#ffe9c2', '#9fd6ff', '#ffb0a0'];
  const awn = ['#7a1f24', '#1f3d5a', '#2d4a35', '#cfc7b8', '#2a2a2a', '#7a5a2a'];
  for (let i = 0; i < 4; i++) {
    const x = i * 256;
    const sc = signCols[Math.floor(r() * signCols.length)];
    // sign band
    P.rect(x + 8, 18, 240, 44, { a: sc, h: 0.7, r: 0.4 });
    const tl = signLight[Math.floor(r() * signLight.length)];
    const nLetters = 4 + Math.floor(r() * 5);
    for (let k = 0; k < nLetters; k++) {
      const lx = x + 128 - nLetters * 9 + k * 18;
      P.rect(lx, 30, 12, 20, { a: '#e8dcc0', h: 0.8, r: 0.3, m: 0.6, e: tl });
    }
    // awning shadow / awning drawn
    if (r() < 0.6) {
      const ac = awn[Math.floor(r() * awn.length)];
      for (let k = 0; k < 240; k += 24) P.rect(x + 8 + k, 66, 12, 26, { a: ac, h: 0.85, r: 0.9 });
      for (let k = 12; k < 240; k += 24) P.rect(x + 8 + k, 66, 12, 26, { a: shade(ac, 1.6), h: 0.85, r: 0.9 });
    }
    // display window
    const lit = r() < 0.85;
    P.rect(x + 12, 96, 232, 214, { a: '#2a2420', h: 0.3, r: 0.5, m: 0.8 });
    const g = P.al.createLinearGradient(x, 100, x + 120, 310);
    g.addColorStop(0, '#6c7680'); g.addColorStop(0.5, '#262c30'); g.addColorStop(1, '#3a3530');
    P.al.fillStyle = g; P.al.fillRect(x + 18, 102, 150, 204);
    P.rect(x + 18, 102, 150, 204, { h: 0.2, r: 0.05, m: 0 });
    // shop door
    P.rect(x + 178, 102, 60, 204, { a: '#1c2024', h: 0.22, r: 0.08 });
    P.rect(x + 206, 180, 4, 40, { a: '#c9a86a', h: 0.4, r: 0.25, m: 1 });
    if (lit) {
      const lc = WARM_LIGHTS[Math.floor(r() * WARM_LIGHTS.length)];
      P.rect(x + 20, 104, 146, 200, { e: shade(lc, 0.9) });
      P.rect(x + 180, 104, 56, 200, { e: shade(lc, 0.55) });
    }
    // goods silhouettes
    for (let k = 0; k < 5; k++) P.rect(x + 26 + k * 28, 230 + r() * 30, 18, 70, { a: shade('#bfa58a', 0.6 + r() * 0.6), h: 0.25 });
    // pilaster
    P.rect(x, 0, 10, H, { a: '#c8c0b0', h: 0.8, r: 0.8 });
  }
  return P.build(3);
}

// ---------------------------------------------------------------------------
// Ground materials
// ---------------------------------------------------------------------------
function makeColorNoiseTex(size, period, oct, seed, colA, colB, { contrast = 1, normalStr = 2, rough = [0.8, 0.95], extra } = {}) {
  const n = tileFbm(size, size, period, oct, seed);
  const n2 = tileFbm(size, size, period * 4, 3, seed + 7);
  const col = new Uint8Array(size * size * 4);
  const orm = new Uint8Array(size * size * 4);
  const hf = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    let t = Math.min(1, Math.max(0, (n[i] * contrast) * 0.5 + 0.5));
    let h = t * 0.7 + (n2[i] * 0.5 + 0.5) * 0.3;
    if (extra) { const e = extra(i, t, n2[i]); t = e.t ?? t; h = e.h ?? h; }
    hf[i] = h;
    const fine = 0.9 + 0.2 * (n2[i] * 0.5 + 0.5);
    col[i * 4] = Math.min(255, (colA[0] + (colB[0] - colA[0]) * t) * fine * 255);
    col[i * 4 + 1] = Math.min(255, (colA[1] + (colB[1] - colA[1]) * t) * fine * 255);
    col[i * 4 + 2] = Math.min(255, (colA[2] + (colB[2] - colA[2]) * t) * fine * 255);
    col[i * 4 + 3] = 255;
    orm[i * 4] = 255;
    orm[i * 4 + 1] = (rough[0] + (rough[1] - rough[0]) * (1 - t)) * 255;
    orm[i * 4 + 2] = 0; orm[i * 4 + 3] = 255;
  }
  return {
    map: dataTex(col, size, size, { srgb: true }),
    normalMap: dataTex(normalFromHeight(hf, size, size, normalStr), size, size),
    ormMap: dataTex(orm, size, size),
  };
}

function makeRoadTex() {
  // u across road width (14m), v along length: 512 x 512 = 14m x 14m
  const W = 512, H = 512;
  const P = new Painter(W, H);
  P.rect(0, 0, W, H, { a: '#3a3a3c', h: 0.5, r: 0.88 });
  P.overlay(noiseCanvas(256, 6, 4, 41, 170, 255), 0.45, 'multiply');
  P.overlay(noiseCanvas(256, 80, 2, 43, 185, 255), 0.35, 'multiply');
  P.overlay(noiseCanvas(256, 96, 2, 42, 118, 140), 0.25, 'source-over', 'ht');
  // aggregate speckles
  const r = mulberry32(5);
  for (let i = 0; i < 14000; i++) {
    const v = 55 + r() * 50;
    P.rect(r() * W, r() * H, 1.5, 1.5, { a: `rgb(${v | 0},${v | 0},${(v * 1.02) | 0})`, h: 0.5 + r() * 0.06 });
  }
  // tyre wear lanes (darker, smoother)
  for (const cx of [0.27, 0.73]) {
    for (const off of [-0.07, 0.07]) {
      const x = (cx + off) * W;
      const g = P.al.createLinearGradient(x - 26, 0, x + 26, 0);
      g.addColorStop(0, 'rgba(20,20,22,0)'); g.addColorStop(0.5, 'rgba(20,20,22,0.35)'); g.addColorStop(1, 'rgba(20,20,22,0)');
      P.al.fillStyle = g; P.al.fillRect(x - 26, 0, 52, H);
      P.orm.fillStyle = 'rgba(255,170,0,0.5)'; P.orm.fillRect(x - 14, 0, 28, H);
    }
  }
  // patches
  for (let i = 0; i < 4; i++) {
    const x = r() * W * 0.8, y = r() * H * 0.8;
    P.rect(x, y, 30 + r() * 80, 20 + r() * 60, { a: 'rgba(30,30,32,0.5)', r: 0.75 });
  }
  // edge lines
  P.rect(18, 0, 7, H, { a: '#d8d6cf', h: 0.62, r: 0.55 });
  P.rect(W - 25, 0, 7, H, { a: '#d8d6cf', h: 0.62, r: 0.55 });
  // dashed centre line
  for (let y = 0; y < H; y += 128) P.rect(W / 2 - 4, y + 16, 8, 72, { a: '#e9e5da', h: 0.62, r: 0.55 });
  P.overlay(noiseCanvas(256, 16, 4, 43, 140, 255), 0.5, 'multiply');
  // curb gutter darkening
  const g1 = P.al.createLinearGradient(0, 0, 18, 0); g1.addColorStop(0, 'rgba(0,0,0,0.5)'); g1.addColorStop(1, 'rgba(0,0,0,0)');
  P.al.fillStyle = g1; P.al.fillRect(0, 0, 18, H);
  const g2 = P.al.createLinearGradient(W - 18, 0, W, 0); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.5)');
  P.al.fillStyle = g2; P.al.fillRect(W - 18, 0, 18, H);
  return P.build(1.4);
}

function makePavers() {
  // running-bond limestone setts with varied tone, thin sandy joints
  const S = 512, P = new Painter(S);
  const r = mulberry32(77);
  P.rect(0, 0, S, S, { a: '#7d766a', h: 0.34, r: 0.95 });
  const rows = 16, cols = 8, sh = S / rows, sw = S / cols;
  for (let j = 0; j < rows; j++) {
    const off = (j % 2) * sw * 0.5;
    for (let i = -1; i < cols; i++) {
      const w = sw * (0.8 + r() * 0.2);
      const x = i * sw + off;
      const v = 150 + r() * 55, t = r() * 12;
      const col = `rgb(${(v + t) | 0},${(v * 0.95 + t * 0.5) | 0},${(v * 0.86) | 0})`;
      const o = { a: col, h: 0.58 + r() * 0.08, r: 0.62 + r() * 0.25 };
      P.rect(x + 1.5, j * sh + 1.5, w - 3, sh - 3, o);
      if (x + w > S) P.rect(x - S + 1.5, j * sh + 1.5, w - 3, sh - 3, o);
    }
  }
  P.overlay(noiseCanvas(256, 14, 5, 78, 140, 255), 0.5, 'multiply');
  P.overlay(noiseCanvas(128, 4, 3, 79, 190, 255), 0.35, 'multiply');
  return P.build(3);
}

function makeRoofTiles() {
  const S = 512, P = new Painter(S);
  const r = mulberry32(31);
  P.rect(0, 0, S, S, { a: '#8a3f22', h: 0.3, r: 0.8 });
  const rows = 16, cols = 12;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * (S / cols) + ((j % 2) * S) / cols / 2, y = j * (S / rows);
      const base = new THREE.Color().setHSL(0.03 + r() * 0.025, 0.55 + r() * 0.15, 0.36 + r() * 0.12);
      for (let k = 0; k < S / rows; k++) {
        const t = k / (S / rows);
        const c = base.clone().multiplyScalar(0.7 + 0.5 * Math.sin(t * Math.PI * 0.9));
        const g = Math.round((0.3 + 0.6 * Math.sin(t * Math.PI)) * 255);
        P.al.fillStyle = '#' + c.getHexString();
        P.al.fillRect(x - S, y + k, S / cols - 3, 1); P.al.fillRect(x, y + k, S / cols - 3, 1);
        P.ht.fillStyle = `rgb(${g},${g},${g})`;
        P.ht.fillRect(x - S, y + k, S / cols - 3, 1); P.ht.fillRect(x, y + k, S / cols - 3, 1);
      }
    }
  }
  P.overlay(noiseCanvas(256, 8, 5, 33, 140, 255), 0.5, 'multiply');
  return P.build(4);
}

function makeWood() {
  const S = 512, P = new Painter(S);
  const r = mulberry32(9);
  const planks = 8;
  for (let i = 0; i < planks; i++) {
    const y = (i * S) / planks;
    const base = new THREE.Color().setHSL(0.07 + r() * 0.02, 0.45, 0.32 + r() * 0.1);
    P.rect(0, y, S, S / planks, { a: '#' + base.getHexString(), h: 0.6, r: 0.55 });
    for (let k = 0; k < 40; k++) {
      const yy = y + r() * (S / planks);
      P.rect(0, yy, S, 1, { a: `rgba(40,25,10,${0.1 + r() * 0.2})` });
    }
    P.rect(0, y, S, 3, { a: '#1b120a', h: 0.1 });
    const jx = r() * S;
    P.rect(jx, y, 3, S / planks, { a: '#1b120a', h: 0.1 });
  }
  P.overlay(noiseCanvas(256, 4, 4, 10, 170, 255), 0.4, 'multiply');
  return P.build(2);
}

function makeConcrete() {
  return makeColorNoiseTex(512, 8, 6, 55, [0.55, 0.54, 0.51], [0.72, 0.71, 0.68], { normalStr: 1.5, rough: [0.8, 0.95] });
}

function makeStoneWall() {
  const S = 512, P = new Painter(S);
  const r = mulberry32(19);
  P.rect(0, 0, S, S, { a: '#6d6458', h: 0.2, r: 0.95 });
  for (let y = 0; y < S; y += 40) {
    let x = -r() * 60;
    while (x < S) {
      const w = 40 + r() * 60;
      const v = 140 + r() * 60;
      P.rect(x + 3, y + 3, w - 6, 34, { a: `rgb(${v | 0},${(v * 0.93) | 0},${(v * 0.82) | 0})`, h: 0.55 + r() * 0.2, r: 0.85 });
      x += w;
    }
  }
  P.overlay(noiseCanvas(256, 8, 5, 20, 120, 255), 0.5, 'multiply');
  return P.build(4);
}

function makeBark() {
  const W = 256, H = 512, P = new Painter(W, H);
  P.rect(0, 0, W, H, { a: '#6b5a48', h: 0.5, r: 0.95 });
  const r = mulberry32(3);
  for (let y = 0; y < H; y += 22) {
    P.rect(0, y, W, 8, { a: '#4a3e32', h: 0.2 });
    P.rect(0, y + 8, W, 4, { a: '#8a7864', h: 0.8 });
    for (let k = 0; k < 10; k++) P.rect(r() * W, y + r() * 22, 10 + r() * 30, 2, { a: 'rgba(40,30,20,0.4)' });
  }
  P.overlay(noiseCanvas(256, 8, 4, 4, 150, 255), 0.4, 'multiply');
  return P.build(4);
}

function makeFrond() {
  // palm frond: central rachis with leaflets, alpha
  const W = 256, H = 1024;
  const c = canvas(W, H), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const r = mulberry32(12);
  for (let i = 0; i < 70; i++) {
    const t = i / 70;
    const y = 20 + t * (H - 40);
    const len = (W / 2 - 6) * Math.sin(Math.min(1, t * 1.15) * Math.PI) * (0.85 + r() * 0.15);
    for (const side of [-1, 1]) {
      const g = 0.32 + r() * 0.12;
      ctx.strokeStyle = `rgb(${(g * 120) | 0},${(g * 330) | 0},${(g * 95) | 0})`;
      ctx.lineWidth = 5 + 4 * (1 - t);
      ctx.beginPath();
      ctx.moveTo(W / 2, y);
      ctx.quadraticCurveTo(W / 2 + side * len * 0.6, y - 6, W / 2 + side * len, y + 26 + r() * 10);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#7d7a3a'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
  const t = canvasTex(c, { srgb: true, repeat: false });
  return t;
}

function makeLeaves(seed = 4, hue = 0.25) {
  const S = 512;
  const c = canvas(S), ctx = c.getContext('2d');
  const r = mulberry32(seed);
  for (let i = 0; i < 900; i++) {
    const x = S / 2 + (r() - 0.5) * S * 0.92 * Math.sqrt(r());
    const y = S / 2 + (r() - 0.5) * S * 0.92 * Math.sqrt(r());
    const d = Math.hypot(x - S / 2, y - S / 2) / (S / 2);
    if (d > 0.95) continue;
    const l = 0.18 + r() * 0.18 + (1 - d) * 0.05;
    ctx.fillStyle = `hsl(${(hue + (r() - 0.5) * 0.05) * 360},${45 + r() * 20}%,${l * 100}%)`;
    ctx.save(); ctx.translate(x, y); ctx.rotate(r() * Math.PI * 2);
    ctx.beginPath(); ctx.ellipse(0, 0, 6 + r() * 6, 2.5 + r() * 2.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  return canvasTex(c, { srgb: true, repeat: false });
}

function makeGlow() {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  return canvasTex(c, { srgb: true, repeat: false, aniso: false });
}

function makeLightPool() {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  return canvasTex(c, { srgb: true, repeat: false, aniso: false });
}

function makeWaterNormal() {
  const S = 256;
  const a = tileFbm(S, S, 8, 5, 91, 0.5);
  const b = tileFbm(S, S, 16, 3, 92, 0.5);
  const hf = new Float32Array(S * S);
  for (let i = 0; i < hf.length; i++) hf[i] = a[i] * 0.7 + b[i] * 0.3;
  return dataTex(normalFromHeight(hf, S, S, 6), S, S);
}

function makeRailing() {
  const W = 256, H = 64, c = canvas(W, H), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#222';
  ctx.fillRect(0, 0, W, 6); ctx.fillRect(0, H - 4, W, 4);
  for (let x = 4; x < W; x += 14) ctx.fillRect(x, 0, 3, H);
  return canvasTex(c, { srgb: true, repeat: true });
}

function makeLawn() {
  return makeColorNoiseTex(512, 16, 6, 66, [0.16, 0.26, 0.08], [0.32, 0.42, 0.14], { normalStr: 3, rough: [0.85, 1.0] });
}

// ---------------------------------------------------------------------------
export async function buildTextures(renderer, progress) {
  maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const steps = [
    ['facadeMed', () => [facadeMediterranean(11), facadeMediterranean(12)]],
    ['facadeStone', () => facadeStone(21)],
    ['facadeGlass', () => facadeGlass(31)],
    ['facadeModern', () => facadeModern(41)],
    ['facadeHotel', () => facadeHotel(51)],
    ['facadeShops', () => facadeShops(61)],
    ['road', makeRoadTex],
    ['pavers', makePavers],
    ['roof', makeRoofTiles],
    ['wood', makeWood],
    ['concrete', makeConcrete],
    ['stoneWall', makeStoneWall],
    ['bark', makeBark],
    ['lawn', makeLawn],
    ['sand', () => makeColorNoiseTex(512, 12, 6, 71, [0.72, 0.63, 0.47], [0.86, 0.79, 0.64], { normalStr: 2, rough: [0.85, 1] })],
    ['grass', () => makeColorNoiseTex(512, 10, 6, 72, [0.29, 0.31, 0.15], [0.55, 0.5, 0.3], { contrast: 1.6, normalStr: 3, rough: [0.85, 1] })],
    ['rock', () => {
      const S = 512;
      const w = tileWorley(S, S, 9, 5);
      return makeColorNoiseTex(S, 6, 6, 73, [0.42, 0.4, 0.36], [0.74, 0.71, 0.65], {
        contrast: 1.3, normalStr: 7, rough: [0.75, 0.95],
        extra: (i, t) => { const e = Math.min(1, w[i] * 3); return { h: t * 0.5 + e * 0.5, t: t * (0.6 + 0.4 * e) }; },
      });
    }],
    ['dirt', () => makeColorNoiseTex(512, 10, 6, 74, [0.3, 0.24, 0.17], [0.5, 0.42, 0.3], { normalStr: 3 })],
    ['frond', makeFrond],
    ['leaves', () => makeLeaves(4, 0.24)],
    ['pineLeaves', () => makeLeaves(8, 0.29)],
    ['glow', makeGlow],
    ['lightPool', makeLightPool],
    ['waterNormal', makeWaterNormal],
    ['railing', makeRailing],
  ];
  for (let i = 0; i < steps.length; i++) {
    const [name, fn] = steps[i];
    TEX[name] = fn();
    progress?.((i + 1) / steps.length, 'Painting textures · ' + name);
    await new Promise((r) => setTimeout(r, 0));
  }
  return TEX;
}
