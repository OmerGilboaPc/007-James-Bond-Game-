import { fbm, ridged, smoothstep, clamp } from '../core/noise.js';

// ---------------------------------------------------------------------------
// World layout: Port Céleste, a Riviera town on a bay. +Z is south (the sea).
// ---------------------------------------------------------------------------
export const WORLD = { size: 2000, half: 1000, res: 2 };
export const N = WORLD.size / WORLD.res + 1; // samples per side

export function coastZ(x) {
  return 170 + 45 * Math.sin(x * 0.0045 + 0.6) - 115 * Math.exp(-((x / 170) ** 2)) + 30 * smoothstep(500, 900, x);
}

export const CITY = { x0: -520, x1: 520, zNorth: -430 };
export const VILLA = { x: 360, z: -655, r: 46 };
export const LIGHTHOUSE = { x: 160, z: 205 };

function rawHeight(x, z) {
  const d = coastZ(x) - z; // inland distance
  let h;
  if (d < 0) {
    // shelf: steady slope with gentle bumps that never break the surface
    h = Math.max(-38, d * 0.24 - 0.6) + fbm(x * 0.01, z * 0.01, 3, 5) * 1.5 * smoothstep(0, -25, d);
    // dredged marina basin in front of the quay
    const basin = smoothstep(300, 230, Math.abs(x)) * smoothstep(-260, -200, d);
    h = Math.min(h, h * (1 - basin) + (-7 + d * 0.02) * basin);
    // cliffs plunge to the east
    h -= smoothstep(450, 700, x) * 6 * smoothstep(0, -40, d);
  } else {
    const beach = smoothstep(0, 26, d) * 3.2;
    const city = Math.max(0, d - 26) * 0.032;
    h = beach + city;
    // hills inland (north)
    const hillMask = smoothstep(-400, -720, z);
    const r = ridged(x * 0.0028, z * 0.0028, 5, 9);
    const hill = hillMask * (70 + r * 120 + fbm(x * 0.006, z * 0.006, 4, 3) * 25);
    h += hill;
    // east headland cliffs
    const east = smoothstep(480, 720, x);
    h += east * (smoothstep(0, 50, d) * (34 + 20 * fbm(x * 0.01, z * 0.01, 3, 7)) + Math.max(0, -z - 100) * 0.08);
    // west: low dunes + pines
    const west = smoothstep(-560, -800, x);
    h += west * fbm(x * 0.012, z * 0.012, 4, 11) * 6 * smoothstep(20, 120, d);
    // general rolling noise outside the city core
    const outside = 1 - smoothstep(60, 0, Math.max(Math.abs(x) - CITY.x1, -z + CITY.zNorth, 0));
    h += fbm(x * 0.008, z * 0.008, 4, 2) * 3 * outside;
    // far mountain wall to close the world
    const edge = Math.max(Math.abs(x), -z);
    h += smoothstep(820, 1000, edge) * smoothstep(-100, 60, d) * 140 * (0.7 + 0.3 * r);
  }
  return h;
}

// ---------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------
export const ROAD_W = 12; // asphalt width
export const WALK_W = 3.5; // sidewalk width each side

export const roads = []; // { pts:[{x,z}], width, type, sidewalks }

function addRoad(pts, opts = {}) {
  const r = { pts, width: opts.width ?? ROAD_W, type: opts.type ?? 'street', sidewalks: opts.sidewalks ?? true, name: opts.name || '' };
  roads.push(r);
  return r;
}

function densify(pts, step = 6) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * (k / n), z: a.z + (b.z - a.z) * (k / n) });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// Catmull-Rom smoothing for curvy roads
function smoothPath(pts, seg = 8) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export const STREETS_X = [-420, -300, -180, -60, 60, 180, 300, 420];
export const STREETS_Z = [-60, -170, -280, -390];

function buildRoads() {
  roads.length = 0;
  // Coastal boulevard
  const blvd = [];
  for (let x = -960; x <= 960; x += 16) blvd.push({ x, z: coastZ(x) - 34 - smoothstep(500, 800, x) * 10 });
  addRoad(blvd, { type: 'boulevard', name: 'Boulevard de la Mer', width: 14 });

  // E-W streets
  for (const z of STREETS_Z) addRoad(densify([{ x: CITY.x0 + 20, z }, { x: CITY.x1 - 20, z }], 16), { name: 'Rue' });
  // N-S streets
  for (const x of STREETS_X) {
    const zs = coastZ(x) - 34;
    addRoad(densify([{ x, z: STREETS_Z[STREETS_Z.length - 1] }, { x, z: zs }], 16), { name: 'Avenue' });
  }
  // Mountain road to the villa (switchbacks)
  const mtn = smoothPath([
    { x: 300, z: -390 }, { x: 300, z: -440 }, { x: 250, z: -490 }, { x: 175, z: -510 }, { x: 170, z: -548 },
    { x: 260, z: -560 }, { x: 330, z: -575 }, { x: 345, z: -605 }, { x: 300, z: -628 }, { x: 322, z: -652 },
  ], 10);
  addRoad(mtn, { type: 'mountain', name: 'Route des Crêtes', width: 10, sidewalks: false });
  // West coastal road out of town, east road to the headland/lighthouse cliffs
  addRoad(densify([{ x: -420, z: -390 }, { x: -520, z: -430 }, { x: -640, z: -400 }, { x: -760, z: -300 }, { x: -840, z: -120 }], 10).map((p) => p), { type: 'mountain', name: 'Route Ouest', width: 10, sidewalks: false });
}

// ---------------------------------------------------------------------------
// Height field generation (with road flattening)
// ---------------------------------------------------------------------------
export const HF = new Float32Array(N * N);
export const ROADMASK = new Uint8Array(N * N); // 1 = road, 2 = sidewalk

function idx(i, j) { return j * N + i; }

export function worldToGrid(x, z) {
  return [(x + WORLD.half) / WORLD.res, (z + WORLD.half) / WORLD.res];
}

export function heightAt(x, z) {
  let [gx, gz] = worldToGrid(x, z);
  gx = clamp(gx, 0, N - 1.001); gz = clamp(gz, 0, N - 1.001);
  const i = Math.floor(gx), j = Math.floor(gz);
  const fx = gx - i, fz = gz - j;
  const a = HF[idx(i, j)], b = HF[idx(i + 1, j)], c = HF[idx(i, j + 1)], d = HF[idx(i + 1, j + 1)];
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

export function normalAt(x, z, e = 1.5) {
  const hx = heightAt(x + e, z) - heightAt(x - e, z);
  const hz = heightAt(x, z + e) - heightAt(x, z - e);
  const nx = -hx, ny = 2 * e, nz = -hz;
  const l = Math.hypot(nx, ny, nz);
  return { x: nx / l, y: ny / l, z: nz / l };
}

export function roadMaskAt(x, z) {
  const [gx, gz] = worldToGrid(x, z);
  const i = Math.round(gx), j = Math.round(gz);
  if (i < 0 || j < 0 || i >= N || j >= N) return 0;
  return ROADMASK[idx(i, j)];
}

// distance from point to segment
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const L2 = dx * dx + dz * dz || 1;
  let t = ((px - ax) * dx + (pz - az) * dz) / L2;
  t = clamp(t, 0, 1);
  const qx = ax + dx * t, qz = az + dz * t;
  return { d: Math.hypot(px - qx, pz - qz), t };
}

export function nearestRoad(x, z, maxD = 60) {
  let best = { d: maxD, road: null, i: 0, t: 0 };
  for (const r of roads) {
    const p = r.pts;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      if (Math.abs(a.x - x) > maxD + 40 && Math.abs(b.x - x) > maxD + 40) continue;
      if (Math.abs(a.z - z) > maxD + 40 && Math.abs(b.z - z) > maxD + 40) continue;
      const s = segDist(x, z, a.x, a.z, b.x, b.z);
      if (s.d < best.d) best = { d: s.d, road: r, i, t: s.t };
    }
  }
  return best;
}

export function generateTerrain(progress) {
  buildRoads();
  // 1. raw heights
  for (let j = 0; j < N; j++) {
    const z = -WORLD.half + j * WORLD.res;
    for (let i = 0; i < N; i++) {
      const x = -WORLD.half + i * WORLD.res;
      HF[idx(i, j)] = rawHeight(x, z);
    }
  }
  progress?.(0.4);

  // 2. villa plateau
  const villaH = rawHeightSmoothed(VILLA.x, VILLA.z, 30) + 2;
  VILLA.y = villaH;
  flattenDisc(VILLA.x, VILLA.z, VILLA.r, 40, villaH);

  // 3. roads: compute smoothed profile then flatten
  for (const r of roads) {
    const p = r.pts;
    const raw = p.map((q) => Math.max(1.2, sampleHF(q.x, q.z)));
    // cumulative distance
    const s = [0];
    for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
    const win = r.type === 'mountain' ? 50 : 28;
    r.h = raw.map((_, i) => {
      let acc = 0, wsum = 0;
      for (let k = 0; k < p.length; k++) {
        const dd = Math.abs(s[k] - s[i]);
        if (dd > win) continue;
        const w = 1 - dd / win;
        acc += raw[k] * w; wsum += w;
      }
      return acc / wsum;
    });
    // ends of mountain road join villa plateau
    if (r.name === 'Route des Crêtes') {
      const n = p.length;
      for (let i = 0; i < n; i++) {
        const t = smoothstep(n - 14, n - 1, i);
        r.h[i] = r.h[i] * (1 - t) + villaH * t;
      }
    }
    r.s = s;
  }
  // apply flatten: closest road wins
  const half = (r) => r.width / 2 + (r.sidewalks ? WALK_W : 1.5);
  const blend = 14;
  const best = new Float32Array(N * N).fill(1e9);
  const target = new Float32Array(N * N);
  for (const r of roads) {
    const p = r.pts;
    for (let k = 0; k < p.length - 1; k++) {
      const a = p[k], b = p[k + 1];
      const reach = half(r) + blend;
      const minx = Math.min(a.x, b.x) - reach, maxx = Math.max(a.x, b.x) + reach;
      const minz = Math.min(a.z, b.z) - reach, maxz = Math.max(a.z, b.z) + reach;
      const [i0, j0] = worldToGrid(minx, minz), [i1, j1] = worldToGrid(maxx, maxz);
      for (let j = Math.max(0, Math.floor(j0)); j <= Math.min(N - 1, Math.ceil(j1)); j++) {
        for (let i = Math.max(0, Math.floor(i0)); i <= Math.min(N - 1, Math.ceil(i1)); i++) {
          const x = -WORLD.half + i * WORLD.res, z = -WORLD.half + j * WORLD.res;
          const sd = segDist(x, z, a.x, a.z, b.x, b.z);
          if (sd.d > reach) continue;
          const id = idx(i, j);
          if (sd.d < best[id]) {
            best[id] = sd.d - half(r);
            target[id] = r.h[k] + (r.h[k + 1] - r.h[k]) * sd.t;
            if (sd.d <= r.width / 2 + 0.5) ROADMASK[id] = 1;
            else if (r.sidewalks && sd.d <= r.width / 2 + WALK_W) ROADMASK[id] = Math.max(ROADMASK[id], 2);
          }
        }
      }
    }
  }
  for (let id = 0; id < N * N; id++) {
    if (best[id] > 1e8) continue;
    const t = smoothstep(blend, 0, best[id]);
    HF[id] = HF[id] * (1 - t) + target[id] * t;
  }
  progress?.(0.8);
  // lightly smooth everything (removes stair-stepping)
  smoothHF(1);
  progress?.(1);
}

function sampleHF(x, z) { return heightAt(x, z); }

function rawHeightSmoothed(x, z, r) {
  let a = 0, n = 0;
  for (let dz = -r; dz <= r; dz += r / 3) for (let dx = -r; dx <= r; dx += r / 3) { a += heightAt(x + dx, z + dz); n++; }
  return a / n;
}

function flattenDisc(cx, cz, r, blend, h) {
  const [i0, j0] = worldToGrid(cx - r - blend, cz - r - blend);
  const [i1, j1] = worldToGrid(cx + r + blend, cz + r + blend);
  for (let j = Math.floor(j0); j <= Math.ceil(j1); j++) for (let i = Math.floor(i0); i <= Math.ceil(i1); i++) {
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    const x = -WORLD.half + i * WORLD.res, z = -WORLD.half + j * WORLD.res;
    const d = Math.hypot(x - cx, z - cz);
    const t = smoothstep(r + blend, r, d);
    HF[idx(i, j)] = HF[idx(i, j)] * (1 - t) + h * t;
  }
}

function smoothHF(iter) {
  const tmp = new Float32Array(N * N);
  for (let it = 0; it < iter; it++) {
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const id = idx(i, j);
      if (ROADMASK[id]) { tmp[id] = HF[id]; continue; }
      tmp[id] = (HF[id] * 4 + HF[id - 1] + HF[id + 1] + HF[id - N] + HF[id + N]) / 8;
    }
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) HF[idx(i, j)] = tmp[idx(i, j)];
  }
}

// Region helpers
export function inCity(x, z) {
  return x > CITY.x0 && x < CITY.x1 && z > CITY.zNorth && z < coastZ(x) - 20;
}
export function inlandDist(x, z) { return coastZ(x) - z; }
