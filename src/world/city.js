import * as THREE from 'three';
import { MeshBuilder } from '../core/geo.js';
import { TEX, FACADE_TILE } from '../core/textures.js';
import { collision } from '../core/collision.js';
import { mulberry32, smoothstep } from '../core/noise.js';
import {
  roads, heightAt, WORLD, N, worldToGrid, roadMaskAt, inCity, inlandDist, coastZ, WALK_W, VILLA, LIGHTHOUSE,
} from './layout.js';
import { paintRect, paintDisc } from './terrain.js';
import { extendMaterial } from '../core/shaderPatch.js';

const R = mulberry32(2024);
const FLOOR_H = 3.3, GROUND_H = 4.4;

// Occupancy grid (2m) for lot placement
const OCC = new Uint8Array(N * N);
function occRect(cx, cz, hw, hd, ang, test, margin = 1) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const RR = Math.hypot(hw, hd) + margin;
  const [i0, j0] = worldToGrid(cx - RR, cz - RR), [i1, j1] = worldToGrid(cx + RR, cz + RR);
  for (let j = Math.floor(j0); j <= Math.ceil(j1); j++) for (let i = Math.floor(i0); i <= Math.ceil(i1); i++) {
    if (i < 0 || j < 0 || i >= N || j >= N) { if (test) return false; continue; }
    const x = -WORLD.half + i * WORLD.res - cx, z = -WORLD.half + j * WORLD.res - cz;
    const lx = x * c - z * s, lz = x * s + z * c;
    if (Math.abs(lx) > hw + margin || Math.abs(lz) > hd + margin) continue;
    const id = j * N + i;
    if (test) { if (OCC[id]) return false; } else OCC[id] = 1;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------
export const MATS = {};
const nightMats = []; // materials whose emissive follows night

function facadeMat(t, { metal = 1, normalScale = 1, emissive = 1 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.ormMap, metalnessMap: t.ormMap,
    emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0,
    roughness: 1, metalness: metal, vertexColors: true,
  });
  m.normalScale.set(normalScale, normalScale);
  m.userData.nightEmissive = 3.2 * emissive;
  nightMats.push(m);
  return m;
}

function initMaterials() {
  MATS.med = facadeMat(TEX.facadeMed[0]);
  MATS.med2 = facadeMat(TEX.facadeMed[1]);
  MATS.stone = facadeMat(TEX.facadeStone);
  MATS.glass = facadeMat(TEX.facadeGlass, { emissive: 0.8 });
  MATS.modern = facadeMat(TEX.facadeModern);
  MATS.hotel = facadeMat(TEX.facadeHotel);
  MATS.shops = facadeMat(TEX.facadeShops, { emissive: 1.4 });
  MATS.trim = new THREE.MeshStandardMaterial({ color: 0xddd7cb, roughness: 0.85, vertexColors: true, map: TEX.concrete.map, normalMap: TEX.concrete.normalMap });
  MATS.roof = new THREE.MeshStandardMaterial({ map: TEX.roof.map, normalMap: TEX.roof.normalMap, roughness: 0.82, vertexColors: true });
  MATS.flatRoof = new THREE.MeshStandardMaterial({ map: TEX.concrete.map, normalMap: TEX.concrete.normalMap, roughness: 0.95, color: 0xb8b2a8, vertexColors: true });
  MATS.road = new THREE.MeshStandardMaterial({ map: TEX.road.map, normalMap: TEX.road.normalMap, roughnessMap: TEX.road.ormMap, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  MATS.roadPatch = MATS.road.clone(); MATS.roadPatch.polygonOffsetFactor = -3; MATS.roadPatch.polygonOffsetUnits = -8;
  MATS.sidewalk = new THREE.MeshStandardMaterial({ map: TEX.pavers.map, normalMap: TEX.pavers.normalMap, roughnessMap: TEX.pavers.ormMap, roughness: 1, color: 0xa8a298 });
  MATS.curb = new THREE.MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.8, map: TEX.concrete.map });
  MATS.concrete = new THREE.MeshStandardMaterial({ map: TEX.concrete.map, normalMap: TEX.concrete.normalMap, roughness: 0.9, color: 0xd8d4cc });
  MATS.stoneWall = new THREE.MeshStandardMaterial({ map: TEX.stoneWall.map, normalMap: TEX.stoneWall.normalMap, roughness: 0.9 });
  MATS.wood = new THREE.MeshStandardMaterial({ map: TEX.wood.map, normalMap: TEX.wood.normalMap, roughness: 0.7 });
  MATS.darkMetal = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.45, metalness: 0.85 });
  MATS.brass = new THREE.MeshStandardMaterial({ color: 0xc9a25a, roughness: 0.3, metalness: 1 });
  MATS.white = new THREE.MeshStandardMaterial({ color: 0xd9d5cd, roughness: 0.6 });
  MATS.verdigris = new THREE.MeshStandardMaterial({ color: 0x5f9a86, roughness: 0.55, metalness: 0.55 });
  MATS.copperGold = new THREE.MeshStandardMaterial({ color: 0xd8b26a, roughness: 0.25, metalness: 1 });
  MATS.casinoStone = new THREE.MeshStandardMaterial({ map: TEX.facadeStone.map, normalMap: TEX.facadeStone.normalMap, roughness: 0.85, color: 0xfff6e6 });
  MATS.pool = new THREE.MeshStandardMaterial({ color: 0x2aa6b8, roughness: 0.04, metalness: 0.1, emissive: 0x0a4a55, emissiveIntensity: 0.4 });
  MATS.glassClear = new THREE.MeshPhysicalMaterial({ color: 0x9fb8c4, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.35, envMapIntensity: 1.5 });
  MATS.bulb = new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.3 });
  MATS.bulb.userData.nightEmissive = 14; nightMats.push(MATS.bulb);
  MATS.water = new THREE.MeshStandardMaterial({ color: 0x3b8fa0, roughness: 0.03, metalness: 0.2, normalMap: TEX.waterNormal });
  MATS.awning = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, vertexColors: true });
  MATS.lightPool = new THREE.MeshBasicMaterial({ map: TEX.lightPool, color: 0xffc27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -16 });
}

export function updateNight(night) {
  for (const m of nightMats) m.emissiveIntensity = night * m.userData.nightEmissive;
  MATS.lightPool.opacity = night * 0.55;
  if (CITY_STATE.halos) CITY_STATE.halos.material.opacity = night * 0.9;
}

export const CITY_STATE = { lamps: [], palms: [], parked: [], benches: [], sidewalkPaths: [], buildings: [], interest: {} };

// ---------------------------------------------------------------------------
// Roads, sidewalks, intersections
// ---------------------------------------------------------------------------
function buildRoads(scene) {
  const rb = new MeshBuilder();
  const sb = new MeshBuilder();
  const cb = new MeshBuilder();
  for (const r of roads) {
    const p = r.pts;
    const hw = r.width / 2;
    let v = 0;
    // per-point tangents
    const tang = p.map((q, i) => {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      return { x: dx / l, z: dz / l };
    });
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      const ta = tang[i], tb = tang[i + 1];
      const na = { x: -ta.z, z: ta.x }, nb = { x: -tb.z, z: tb.x };
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const v0 = v / 14, v1 = (v + len) / 14;
      v += len;
      const pt = (q, n, off, lift) => new THREE.Vector3(q.x + n.x * off, heightAt(q.x + n.x * off, q.z + n.z * off) + lift, q.z + n.z * off);
      // asphalt: split across width into 4 strips for terrain-following
      const strips = 4;
      for (let k = 0; k < strips; k++) {
        const o0 = -hw + (k / strips) * r.width, o1 = -hw + ((k + 1) / strips) * r.width;
        const A = pt(a, na, o0, 0.06), B = pt(a, na, o1, 0.06), C = pt(b, nb, o1, 0.06), D = pt(b, nb, o0, 0.06);
        const u0 = k / strips, u1 = (k + 1) / strips;
        rb.quad(A, B, C, D, [u0, v0], [u1, v0], [u1, v1], [u0, v1]);
      }
      if (!r.sidewalks) continue;
      for (const side of [-1, 1]) {
        const o0 = side * hw, o1 = side * (hw + WALK_W);
        // skip where this sidewalk crosses another road's asphalt
        const mid = { x: (a.x + b.x) / 2 + (na.x + nb.x) / 2 * (o0 + o1) / 2, z: (a.z + b.z) / 2 + (na.z + nb.z) / 2 * (o0 + o1) / 2 };
        if (roadMaskAt(mid.x, mid.z) === 1) continue;
        const ma = { x: a.x + na.x * (o0 + o1) / 2, z: a.z + na.z * (o0 + o1) / 2 };
        const mb = { x: b.x + nb.x * (o0 + o1) / 2, z: b.z + nb.z * (o0 + o1) / 2 };
        if (roadMaskAt(ma.x, ma.z) === 1 || roadMaskAt(mb.x, mb.z) === 1) continue;
        const lift = 0.18;
        const A = pt(a, na, o0, lift), B = pt(a, na, o1, lift), C = pt(b, nb, o1, lift), D = pt(b, nb, o0, lift);
        const uv = (q) => [q.x * 0.28, q.z * 0.28];
        if (side > 0) sb.quad(A, B, C, D, uv(A), uv(B), uv(C), uv(D));
        else sb.quad(A, D, C, B, uv(A), uv(D), uv(C), uv(B));
        // curb face
        const A0 = pt(a, na, o0, 0.0), D0 = pt(b, nb, o0, 0.0);
        if (side > 0) cb.quad(D0, A0, A, D, [0, 0], [len / 2, 0], [len / 2, 0.1], [0, 0.1]);
        else cb.quad(A0, D0, D, A, [0, 0], [len / 2, 0], [len / 2, 0.1], [0, 0.1]);
        // record walk path for pedestrians
        CITY_STATE.sidewalkPaths.push({ ax: ma.x, az: ma.z, bx: mb.x, bz: mb.z });
      }
    }
  }
  // intersections: plain asphalt patches hiding crossing markings
  const pb = new MeshBuilder();
  const segs = [];
  roads.forEach((r, ri) => r.pts.forEach((q, i) => { if (i < r.pts.length - 1) segs.push({ ri, a: q, b: r.pts[i + 1], w: r.width }); }));
  const found = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s1 = segs[i], s2 = segs[j];
    if (s1.ri === s2.ri) continue;
    const ip = segIntersect(s1.a, s1.b, s2.a, s2.b);
    if (!ip) continue;
    if (found.some((f) => Math.hypot(f.x - ip.x, f.z - ip.z) < 8)) continue;
    const ang = Math.atan2(s1.b.x - s1.a.x, s1.b.z - s1.a.z);
    found.push({ x: ip.x, z: ip.z, ang, size: Math.max(s1.w, s2.w) });
  }
  for (const f of found) {
    const half = f.size / 2 + 0.2;
    const n = 6;
    const c = Math.cos(f.ang), s = Math.sin(f.ang);
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const P = (lx, lz) => {
        const x = f.x + lx * c + lz * s, z = f.z - lx * s + lz * c;
        return new THREE.Vector3(x, heightAt(x, z) + 0.07, z);
      };
      const x0 = -half + (a / n) * half * 2, x1 = -half + ((a + 1) / n) * half * 2;
      const z0 = -half + (b / n) * half * 2, z1 = -half + ((b + 1) / n) * half * 2;
      const u = (lx) => 0.1 + ((lx + half) / (half * 2)) * 0.3;
      const vv = (lz) => (lz + half) / 14;
      pb.quad(P(x0, z0), P(x0, z1), P(x1, z1), P(x1, z0), [u(x0), vv(z0)], [u(x0), vv(z1)], [u(x1), vv(z1)], [u(x1), vv(z0)]);
    }
    CITY_STATE.interest.intersections = found;
  }
  const meshes = [
    [rb, MATS.road], [sb, MATS.sidewalk], [cb, MATS.curb], [pb, MATS.roadPatch],
  ];
  for (const [b, m] of meshes) {
    if (b.empty) continue;
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}

function segIntersect(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.z - p3.z) - (p2.z - p1.z) * (p4.x - p3.x);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p3.x - p1.x) * (p4.z - p3.z) - (p3.z - p1.z) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.z - p1.z) - (p3.z - p1.z) * (p2.x - p1.x)) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: p1.x + (p2.x - p1.x) * t, z: p1.z + (p2.z - p1.z) * t };
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------
const B = {}; // builders per material key
function bld(key) { return B[key] || (B[key] = new MeshBuilder()); }

const TINTS = {
  med: ['#f2e6cf', '#f0d9b5', '#eac8a6', '#f5e9da', '#f2d1b3', '#efe2c4', '#e8c59a', '#f6efe2', '#f1d4c4', '#e9dcc0'],
  stone: ['#fff4e2', '#f6ead6', '#fbf1e3'],
  hotel: ['#ffe7c4', '#f9d6a8', '#ffeed6', '#f4caa0'],
  glass: ['#ffffff', '#e8f2ff', '#f0fff8'],
  modern: ['#ffffff', '#f6f4ef', '#f0eee8'],
};

function pickStyle(x, z, floorsHint) {
  const tower = (x > 120 && x < 470 && z > -330 && z < -10) || (x < -190 && x > -440 && z > -310 && z < -110);
  const harbor = Math.hypot(x, z - 30) < 260;
  const r = R();
  if (tower && r < 0.5) return { style: r < 0.22 ? 'glass' : 'modern', floors: 10 + Math.floor(R() * 16) };
  if (harbor) {
    if (r < 0.35) return { style: 'stone', floors: 5 + Math.floor(R() * 3) };
    if (r < 0.6) return { style: 'hotel', floors: 4 + Math.floor(R() * 4) };
    return { style: R() < 0.5 ? 'med' : 'med2', floors: 4 + Math.floor(R() * 4) };
  }
  if (r < 0.12) return { style: 'modern', floors: 5 + Math.floor(R() * 6) };
  if (r < 0.25) return { style: 'stone', floors: 4 + Math.floor(R() * 3) };
  return { style: R() < 0.5 ? 'med' : 'med2', floors: (z < -300 ? 2 : 3) + Math.floor(R() * 4) + (floorsHint || 0) };
}

const roofClutter = [];

function addBuilding(cx, cz, w, d, ang, opts = {}) {
  const { style, floors } = opts.style ? opts : pickStyle(cx, cz, opts.floorsHint);
  // sample terrain
  const c = Math.cos(ang), s = Math.sin(ang);
  let hmin = Infinity, hmax = -Infinity;
  for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [0, 0]]) {
    const h = heightAt(cx + lx * c + lz * s, cz - lx * s + lz * c);
    hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
  }
  const base = hmax;
  const y0 = hmin - 1.5;
  const hw = w / 2, hd = d / 2;
  const tint = new THREE.Color((TINTS[style.replace('2', '')] || TINTS.med)[Math.floor(R() * 10) % (TINTS[style.replace('2', '')] || TINTS.med).length]);
  const T = FACADE_TILE;
  const hasShops = style !== 'glass' && style !== 'modern' && (opts.shops ?? R() < 0.75);
  const yG = base + GROUND_H;
  const yTop = yG + floors * FLOOR_H;
  const uOff = Math.floor(R() * 4) * 3.6;
  // ground floor
  if (hasShops) {
    bld('shops').box(cx, cz, y0, yG, hw, hd, ang, { tileW: 14.4, tileH: GROUND_H, vBase: base, top: false, uOff: Math.floor(R() * 4) * 3.6 });
  } else {
    bld(style).box(cx, cz, y0, yG, hw, hd, ang, { tileW: T.w, tileH: T.h, vBase: yG - FLOOR_H * 2, top: false, col: tint, uOff });
  }
  // upper floors
  bld(style).box(cx, cz, yG, yTop, hw, hd, ang, { tileW: T.w, tileH: T.h, vBase: yG, top: false, col: tint, uOff });
  // cornices
  const trimCol = new THREE.Color(0xf2ede4);
  if (style !== 'glass') {
    bld('trim').box(cx, cz, yG - 0.1, yG + 0.35, hw + 0.25, hd + 0.25, ang, { col: trimCol, tileW: 4, tileH: 4 });
    bld('trim').box(cx, cz, yTop, yTop + 0.7, hw + 0.4, hd + 0.4, ang, { col: trimCol, tileW: 4, tileH: 4 });
  } else {
    bld('trim').box(cx, cz, yTop, yTop + 1.4, hw + 0.05, hd + 0.05, ang, { col: new THREE.Color(0x9aa2a8), tileW: 4, tileH: 4 });
  }
  // modern balconies: slabs on front & back
  if (style === 'modern') {
    for (let f = 1; f <= floors; f++) {
      const y = yG + f * FLOOR_H - 0.25;
      for (const side of [1, -1]) {
        const off = side * (hd + 0.75);
        const bx = cx + off * s, bz = cz + off * c;
        bld('trim').box(bx, bz, y - 0.22, y, hw + 0.3, 0.8, ang, { col: trimCol, tileW: 4, tileH: 4, bottom: true });
        const off2 = side * (hd + 1.5);
        bld('trim').box(cx + off2 * s, cz + off2 * c, y, y + 1.0, hw + 0.3, 0.06, ang, { col: trimCol, tileW: 4, tileH: 4 });
      }
    }
  }
  // ground floor awnings over shop fronts
  if (hasShops && R() < 0.7) {
    const aw = new THREE.Color().setHSL(R(), 0.45, 0.3 + R() * 0.15);
    const off = hd + 1.0;
    bld('awning').box(cx + off * s, cz + off * c, yG - 1.3, yG - 1.1, hw - 0.5, 1.0, ang, { col: aw, bottom: true });
  }
  // roof
  if ((style === 'med' || style === 'med2' || style === 'hotel') && R() < 0.55 && w < 40 && d < 40) {
    bld('roof').hipRoof(cx, cz, yTop + 0.7, hw, hd, ang, Math.min(hw, hd) * 0.55, 0.5, new THREE.Color(1, 1, 1));
  } else {
    bld('flatRoof').box(cx, cz, yTop + 0.1, yTop + 0.45, hw - 0.3, hd - 0.3, ang, { tileW: 4, tileH: 4, sides: [0, 0, 0, 0] });
    // rooftop clutter
    const n = Math.floor(R() * 4);
    for (let k = 0; k < n; k++) {
      const lx = (R() - 0.5) * (w - 4), lz = (R() - 0.5) * (d - 4);
      roofClutter.push({ x: cx + lx * c + lz * s, z: cz - lx * s + lz * c, y: yTop + 0.45, ang, type: R() < 0.7 ? 0 : 1, sc: 0.7 + R() * 0.8 });
    }
    if (style === 'modern' && R() < 0.35 && w > 14 && d > 12) {
      bld('pool').box(cx, cz, yTop + 0.3, yTop + 0.5, Math.min(hw - 2, 5), Math.min(hd - 2, 3), ang, { sides: [0, 0, 0, 0] });
    }
  }
  collision.addBox(cx, cz, hw + (style === 'modern' ? 0.1 : 0), hd + (style === 'modern' ? 1.4 : 0), ang, y0, yTop + 1, 'building');
  CITY_STATE.buildings.push({ x: cx, z: cz, hw, hd, ang, top: yTop, style });
  occRect(cx, cz, hw, hd, ang, false, 1.5);
  return yTop;
}

function lotsAlongRoads() {
  for (const r of roads) {
    if (r.type === 'mountain') continue;
    const p = r.pts;
    for (const side of [-1, 1]) {
      let i = 0, along = 0;
      let segLen = Math.hypot(p[1].x - p[0].x, p[1].z - p[0].z);
      const advance = (dist) => {
        along += dist;
        while (i < p.length - 2 && along > segLen) { along -= segLen; i++; segLen = Math.hypot(p[i + 1].x - p[i].x, p[i + 1].z - p[i].z); }
      };
      while (i < p.length - 2 || along < segLen) {
        if (i >= p.length - 1) break;
        const bays = 3 + Math.floor(R() * 5);
        const w = bays * 3.6;
        advance(w / 2);
        if (i >= p.length - 1) break;
        const a = p[i], b = p[i + 1];
        const t = Math.min(1, along / segLen);
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        const dx = (b.x - a.x) / segLen, dz = (b.z - a.z) / segLen;
        const nx = -dz * side, nz = dx * side;
        const d = 12 + Math.floor(R() * 4) * 3.6;
        const off = r.width / 2 + WALK_W + 0.6 + d / 2;
        const cx = x + nx * off, cz = z + nz * off;
        // building's local +z must face the road: ang such that local +z == -n
        const ang = Math.atan2(-nx, -nz);
        advance(w / 2 + 0.2 + (R() < 0.1 ? 6 : 0));
        if (r.type === 'boulevard' && inlandDist(cx, cz) < inlandDist(x, z)) continue; // sea side
        if (!inCity(cx, cz) || inlandDist(cx, cz) < 50) continue;
        if (!lotOK(cx, cz, w / 2, d / 2, ang)) continue;
        addBuilding(cx, cz, w, d, ang, { shops: r.type === 'boulevard' || R() < 0.7, floorsHint: r.type === 'boulevard' ? 1 : 0 });
      }
    }
  }
  // infill
  for (let k = 0; k < 2600; k++) {
    const x = (R() * 2 - 1) * 520, z = -430 + R() * 600;
    if (!inCity(x, z) || inlandDist(x, z) < 60) continue;
    const w = (3 + Math.floor(R() * 4)) * 3.6, d = 12 + Math.floor(R() * 3) * 3.6;
    const ang = Math.round(R() * 4) * (Math.PI / 2);
    if (!lotOK(x, z, w / 2, d / 2, ang)) continue;
    addBuilding(x, z, w, d, ang, { shops: false });
  }
}

function lotOK(cx, cz, hw, hd, ang) {
  if (!occRect(cx, cz, hw, hd, ang, true, 1.5)) return false;
  const c = Math.cos(ang), s = Math.sin(ang);
  let hmin = Infinity, hmax = -Infinity;
  for (let a = -1; a <= 1; a += 0.5) for (let b = -1; b <= 1; b += 0.5) {
    const lx = a * (hw + 1), lz = b * (hd + 1);
    const x = cx + lx * c + lz * s, z = cz - lx * s + lz * c;
    if (roadMaskAt(x, z)) return false;
    const h = heightAt(x, z);
    hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
  }
  if (hmax - hmin > 7 || hmin < 1.2) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------
function mesh(geo, mat, x, y, z, ry = 0, opts = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.y = ry;
  m.castShadow = opts.cast ?? true; m.receiveShadow = true;
  if (opts.reflect) m.layers.enable(1);
  return m;
}

export const CASINO = { x: 0, z: -140, w: 72, d: 32 };

function buildCasino(scene) {
  const g = new THREE.Group();
  const { x, z } = CASINO;
  const base = heightAt(x, z) + 0.2;
  CASINO.y = base;
  // reserve
  occRect(x, z + 20, 60, 50, 0, false, 2);
  paintRect(x, z + 30, 48, 40, 0, 1, 255); // lawn around
  paintRect(x, z + 30, 10, 40, 0, 0, 255); // central paved axis
  paintRect(x, z + 42, 40, 6, 0, 0, 255);
  // podium + steps
  const pod = mesh(new THREE.BoxGeometry(CASINO.w + 8, 2.2, CASINO.d + 8), MATS.casinoStone, x, base - 0.6, z, 0, { reflect: true });
  g.add(pod);
  for (let i = 0; i < 6; i++) {
    g.add(mesh(new THREE.BoxGeometry(30, 0.2 * (i + 1), 1.2), MATS.casinoStone, x, base - 1.7 + 0.1 * (i + 1), z + CASINO.d / 2 + 4 + (5 - i) * 0.9));
  }
  collision.addBox(x, z, CASINO.w / 2 + 4, CASINO.d / 2 + 4, 0, base - 3, base + 0.5, 'platform');
  for (let i = 0; i < 6; i++) collision.addBox(x, z + CASINO.d / 2 + 4 + (5 - i) * 0.9, 15, 0.6, 0, base - 3, base - 1.7 + 0.2 * (i + 1), 'platform');
  const y0 = base + 0.5;
  // main hall: stone-textured box with arched windows (hotel facade style looks right)
  const hall = new MeshBuilder();
  hall.box(x, z, y0, y0 + 17, CASINO.w / 2 - 12, CASINO.d / 2, 0, { tileW: 14.4, tileH: 13.2, vBase: y0, top: true });
  const hallMesh = new THREE.Mesh(hall.build(), MATS.stone);
  hallMesh.castShadow = hallMesh.receiveShadow = true; hallMesh.layers.enable(1);
  g.add(hallMesh);
  // wings / corner pavilions with domes
  for (const sx of [-1, 1]) {
    const wx = x + sx * (CASINO.w / 2 - 6);
    const wing = new MeshBuilder();
    wing.box(wx, z, y0, y0 + 22, 6.5, CASINO.d / 2 + 1, 0, { tileW: 14.4, tileH: 13.2, vBase: y0, top: true });
    const wm = new THREE.Mesh(wing.build(), MATS.hotel);
    wm.castShadow = wm.receiveShadow = true; wm.layers.enable(1);
    g.add(wm);
    // tower + dome
    const tower = mesh(new THREE.CylinderGeometry(4.2, 4.6, 8, 24), MATS.casinoStone, wx, y0 + 26, z + CASINO.d / 2 - 4, 0, { reflect: true });
    g.add(tower);
    const dome = mesh(new THREE.SphereGeometry(4.6, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), MATS.verdigris, wx, y0 + 30, z + CASINO.d / 2 - 4, 0, { reflect: true });
    dome.scale.y = 1.5;
    g.add(dome);
    g.add(mesh(new THREE.ConeGeometry(0.4, 4, 8), MATS.copperGold, wx, y0 + 38.5, z + CASINO.d / 2 - 4));
    collision.addBox(wx, z, 6.5, CASINO.d / 2 + 1, 0, y0 - 1, y0 + 30, 'building');
  }
  collision.addBox(x, z, CASINO.w / 2 - 12, CASINO.d / 2, 0, y0 - 1, y0 + 17, 'building');
  // central dome
  const drum = mesh(new THREE.CylinderGeometry(9, 9, 5, 40), MATS.casinoStone, x, y0 + 19.5, z, 0, { reflect: true });
  g.add(drum);
  const cdome = mesh(new THREE.SphereGeometry(9.3, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), MATS.verdigris, x, y0 + 22, z, 0, { reflect: true });
  cdome.scale.y = 0.95;
  g.add(cdome);
  g.add(mesh(new THREE.CylinderGeometry(1.2, 1.5, 3, 16), MATS.copperGold, x, y0 + 31.5, z));
  // portico with columns
  const colGeo = new THREE.CylinderGeometry(0.55, 0.62, 11, 16);
  const front = z + CASINO.d / 2 + 3.2;
  const colInst = new THREE.InstancedMesh(colGeo, MATS.casinoStone, 10);
  for (let i = 0; i < 10; i++) {
    const m4 = new THREE.Matrix4().makeTranslation(x - 13.5 + i * 3, y0 + 5.5, front);
    colInst.setMatrixAt(i, m4);
    collision.addBox(x - 13.5 + i * 3, front, 0.6, 0.6, 0, y0 - 1, y0 + 11, 'solid');
  }
  colInst.castShadow = colInst.receiveShadow = true;
  g.add(colInst);
  g.add(mesh(new THREE.BoxGeometry(32, 1.4, 4.4), MATS.casinoStone, x, y0 + 11.7, front - 0.8));
  // pediment
  const ped = new THREE.Shape();
  ped.moveTo(-16, 0); ped.lineTo(16, 0); ped.lineTo(0, 4.2); ped.closePath();
  const pedGeo = new THREE.ExtrudeGeometry(ped, { depth: 3.6, bevelEnabled: false });
  g.add(mesh(pedGeo, MATS.casinoStone, x, y0 + 12.4, front - 2.6));
  // entrance glow + doors
  const door = mesh(new THREE.PlaneGeometry(8, 6), new THREE.MeshStandardMaterial({ color: 0x2a1c10, emissive: 0xffb860, emissiveIntensity: 1.2, roughness: 0.4 }), x, y0 + 3, z + CASINO.d / 2 + 0.05);
  g.add(door);
  // gold lettering band
  g.add(mesh(new THREE.BoxGeometry(14, 0.8, 0.1), MATS.brass, x, y0 + 9.6, front + 0.45));
  CASINO.entrance = new THREE.Vector3(x, y0, z + CASINO.d / 2 + 7);

  // fountain plaza
  const fz = z + 48;
  const fy = heightAt(x, fz);
  g.add(mesh(new THREE.CylinderGeometry(9, 9.4, 0.9, 48), MATS.casinoStone, x, fy + 0.45, fz));
  const water = mesh(new THREE.CylinderGeometry(8.4, 8.4, 0.1, 48), MATS.water, x, fy + 0.8, fz, 0, { cast: false });
  g.add(water);
  g.add(mesh(new THREE.CylinderGeometry(1.2, 2, 2.2, 24), MATS.casinoStone, x, fy + 1.6, fz));
  g.add(mesh(new THREE.CylinderGeometry(2.6, 1.0, 0.5, 24), MATS.casinoStone, x, fy + 2.9, fz));
  collision.addBox(x, fz, 9, 9, 0, fy - 1, fy + 0.95, 'platform');
  CASINO.fountain = { x, z: fz, y: fy };
  // water jets (simple tapered translucent columns)
  const jetMat = new THREE.MeshStandardMaterial({ color: 0xd8f0ff, transparent: true, opacity: 0.45, roughness: 0.1, emissive: 0x335566, emissiveIntensity: 0.3 });
  const jet = mesh(new THREE.CylinderGeometry(0.06, 0.35, 5, 12, 1, true), jetMat, x, fy + 5.6, fz, 0, { cast: false });
  g.add(jet);
  CASINO.jet = jet;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const j2 = mesh(new THREE.CylinderGeometry(0.03, 0.12, 2.4, 8, 1, true), jetMat, x + Math.cos(a) * 6, fy + 1.9, fz + Math.sin(a) * 6, 0, { cast: false });
    j2.rotation.z = Math.cos(a) * 0.4; j2.rotation.x = -Math.sin(a) * 0.4;
    g.add(j2);
  }
  // topiary + hedges
  const topi = new THREE.SphereGeometry(1, 16, 12);
  const hedgeMat = new THREE.MeshStandardMaterial({ map: TEX.lawn.map, normalMap: TEX.lawn.normalMap, color: 0x5c7a3a, roughness: 0.95 });
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const tx = x + sx * 14, tz = z + 24 + i * 8;
      const ty = heightAt(tx, tz);
      const tm = mesh(topi, hedgeMat, tx, ty + 1.3, tz);
      tm.scale.set(1.3, 1.6, 1.3);
      g.add(tm);
      g.add(mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.6, 16), MATS.casinoStone, tx, ty + 0.3, tz));
    }
    const hx = x + sx * 26;
    const hg = mesh(new THREE.BoxGeometry(1.6, 1.4, 44), hedgeMat, hx, heightAt(hx, z + 42) + 0.7, z + 42);
    g.add(hg);
    CITY_STATE.palms.push(...[0, 1, 2, 3].map((i) => ({ x: x + sx * 34, z: z + 22 + i * 13 })));
  }
  scene.add(g);
}

export const MARINA = { boatSpots: [], extraction: null };

function buildMarina(scene) {
  // quay wall along the bay + piers into the water
  const g = new THREE.Group();
  const qb = new MeshBuilder();
  const wb = new MeshBuilder();
  const x0 = -230, x1 = 230;
  for (let x = x0; x < x1; x += 4) {
    const z = coastZ(x) + 2, z2 = coastZ(x + 4) + 2;
    const a = new THREE.Vector3(x, 2.2, z), b = new THREE.Vector3(x + 4, 2.2, z2);
    // quay top (deck 14 m wide promenade)
    const dz = 15;
    qb.quad(new THREE.Vector3(x, 2.2, z - dz), new THREE.Vector3(x, 2.2, z), new THREE.Vector3(x + 4, 2.2, z2), new THREE.Vector3(x + 4, 2.2, z2 - dz), [x * 0.28, (z - dz) * 0.28], [x * 0.28, z * 0.28], [(x + 4) * 0.28, z2 * 0.28], [(x + 4) * 0.28, (z2 - dz) * 0.28]);
    // stone wall face down into water
    wb.quad(new THREE.Vector3(x, -6, z), new THREE.Vector3(x + 4, -6, z2), b, a, [0, 0], [1, 0], [1, 2], [0, 2]);
    collision.addBox(x + 2, z - dz / 2, 2.1, dz / 2, Math.atan2(z2 - z, 4) * -1 * 0, -10, 2.2, 'platform');
  }
  const qm = new THREE.Mesh(qb.build(), MATS.sidewalk); qm.receiveShadow = true; qm.layers.enable(1);
  const wm = new THREE.Mesh(wb.build(), MATS.stoneWall); wm.receiveShadow = true; wm.layers.enable(1);
  g.add(qm, wm);
  // terrain under quay: mark sand off, pavers on
  for (let x = x0; x < x1; x += 8) paintRect(x, coastZ(x) - 6, 6, 9, 0, 0, 255);

  // piers
  const pierXs = [-160, -95, -30, 35, 100, 165];
  const yachts = [];
  for (const px of pierXs) {
    const pz0 = coastZ(px) + 2;
    const len = 70 + R() * 40;
    const pz = pz0 + len / 2;
    const pier = mesh(new THREE.BoxGeometry(5, 0.5, len), MATS.wood, px, 1.4, pz, 0, { reflect: true });
    g.add(pier);
    collision.addBox(px, pz, 2.5, len / 2, 0, -8, 1.65, 'platform');
    // posts
    const postGeo = new THREE.CylinderGeometry(0.18, 0.18, 6, 8);
    for (let k = 0; k < len; k += 8) {
      for (const sx of [-1, 1]) g.add(mesh(postGeo, MATS.wood, px + sx * 2.6, -1.5, pz0 + k, 0, { cast: false }));
    }
    // moored yachts
    for (let k = 14; k < len - 8; k += 20) {
      for (const sx of [-1, 1]) {
        if (R() < 0.25) continue;
        yachts.push({ x: px + sx * (5 + R() * 1.5), z: pz0 + k, ang: (R() - 0.5) * 0.05, size: 14 + R() * 14 });
      }
    }
    MARINA.boatSpots.push({ x: px, z: pz0 + len - 4 });
  }
  // extraction speedboat at the end of the central pier
  const ep = MARINA.boatSpots[3];
  MARINA.extraction = new THREE.Vector3(ep.x + 6, 1.7, ep.z + 4);

  // breakwater + lighthouse
  const bwb = new MeshBuilder();
  const bw = [{ x: 60, z: 175 }, { x: 110, z: 195 }, { x: LIGHTHOUSE.x, z: LIGHTHOUSE.z }];
  for (let i = 0; i < bw.length - 1; i++) {
    const a = bw[i], b = bw[i + 1];
    const ang = Math.atan2(b.x - a.x, b.z - a.z);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    bwb.box((a.x + b.x) / 2, (a.z + b.z) / 2, -8, 2.4, 4, len / 2 + 3, ang, { tileW: 4, tileH: 4, topScale: 0.25 });
    collision.addBox((a.x + b.x) / 2, (a.z + b.z) / 2, 4, len / 2 + 3, ang, -8, 2.4, 'platform');
  }
  const bwm = new THREE.Mesh(bwb.build(), MATS.stoneWall); bwm.castShadow = bwm.receiveShadow = true; bwm.layers.enable(1);
  g.add(bwm);
  const lh = new THREE.Group();
  lh.position.set(LIGHTHOUSE.x, 2.4, LIGHTHOUSE.z);
  lh.add(mesh(new THREE.CylinderGeometry(6, 6.5, 1.2, 32), MATS.stoneWall, 0, 0.6, 0));
  lh.add(mesh(new THREE.CylinderGeometry(2.2, 3.2, 18, 24), MATS.white, 0, 10, 0, 0, { reflect: true }));
  const band = new THREE.MeshStandardMaterial({ color: 0xb8312a, roughness: 0.6 });
  lh.add(mesh(new THREE.CylinderGeometry(2.45, 2.75, 3, 24), band, 0, 12, 0));
  lh.add(mesh(new THREE.CylinderGeometry(2.9, 2.9, 0.4, 24), MATS.darkMetal, 0, 19.2, 0));
  const lantern = mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.4, 16), new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffe2a0, emissiveIntensity: 0, roughness: 0.2 }), 0, 20.6, 0);
  lantern.material.userData.nightEmissive = 12; nightMats.push(lantern.material);
  lh.add(lantern);
  lh.add(mesh(new THREE.ConeGeometry(2, 1.6, 16), band, 0, 22.6, 0));
  g.add(lh);
  collision.addBox(LIGHTHOUSE.x, LIGHTHOUSE.z, 3.2, 3.2, 0, 0, 22, 'building');
  // beam
  const beamGeo = new THREE.ConeGeometry(6, 120, 24, 1, true);
  beamGeo.translate(0, -60, 0); beamGeo.rotateZ(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 20.6, 0);
  lh.add(beam);
  CITY_STATE.beam = beam;

  scene.add(g);
  return yachts;
}

export const VILLA_INFO = {};

function buildVilla(scene) {
  const g = new THREE.Group();
  const { x, z } = VILLA;
  const y = VILLA.y;
  paintDisc(x, z, VILLA.r + 6, 1, 255);
  paintRect(x + 8, z + 4, 26, 18, 0, 0, 255);
  occRect(x, z, VILLA.r, VILLA.r, 0, false, 4);
  // modernist villa: stacked white volumes with glass
  const vb = new MeshBuilder();
  const tb = new MeshBuilder();
  const volumes = [
    { cx: x + 6, cz: z - 8, hw: 18, hd: 9, y0: y, y1: y + 4.2 },
    { cx: x + 12, cz: z - 6, hw: 13, hd: 8, y0: y + 4.2, y1: y + 8.2 },
  ];
  for (const v of volumes) {
    vb.box(v.cx, v.cz, v.y0, v.y1, v.hw, v.hd, 0, { tileW: 14.4, tileH: 13.2, vBase: v.y0 - FLOOR_H * 0.0, top: false });
    tb.box(v.cx, v.cz, v.y1, v.y1 + 0.4, v.hw + 0.6, v.hd + 0.6, 0, { col: new THREE.Color(0xf6f4ef), tileW: 4, tileH: 4 });
    collision.addBox(v.cx, v.cz, v.hw, v.hd, 0, v.y0 - 2, v.y1 + 0.4, v.y0 > y ? 'building' : 'building');
  }
  const vm = new THREE.Mesh(vb.build(), MATS.modern); vm.castShadow = vm.receiveShadow = true; vm.layers.enable(1);
  const tm = new THREE.Mesh(tb.build(), MATS.trim); tm.castShadow = tm.receiveShadow = true;
  g.add(vm, tm);
  // terrace + infinity pool
  const terrace = mesh(new THREE.BoxGeometry(46, 0.6, 22), MATS.sidewalk, x + 4, y - 0.2, z + 12);
  g.add(terrace);
  collision.addBox(x + 4, z + 12, 23, 11, 0, y - 3, y + 0.1, 'platform');
  const poolMat = new THREE.MeshStandardMaterial({ color: 0x23b0c8, roughness: 0.02, metalness: 0.1, normalMap: TEX.waterNormal, emissive: 0x0b5866, emissiveIntensity: 0.5 });
  poolMat.userData.nightEmissive = 2.5; nightMats.push(poolMat);
  const pool = mesh(new THREE.BoxGeometry(22, 0.2, 7), poolMat, x + 6, y + 0.02, z + 17, 0, { cast: false });
  g.add(pool);
  VILLA_INFO.pool = pool;
  // loungers
  for (let i = 0; i < 4; i++) {
    g.add(mesh(new THREE.BoxGeometry(0.8, 0.35, 2.0), MATS.white, x - 8 + i * 2.2, y + 0.4, z + 9));
  }
  // perimeter wall with gate
  const wallH = 2.6;
  const segs = [
    [x - VILLA.r, z - VILLA.r, x + VILLA.r, z - VILLA.r],
    [x + VILLA.r, z - VILLA.r, x + VILLA.r, z + VILLA.r * 0.4],
    [x - VILLA.r, z - VILLA.r, x - VILLA.r, z - 12],
    [x - VILLA.r, z + 16, x - VILLA.r, z + VILLA.r * 0.4],
  ];
  const wallB = new MeshBuilder();
  for (const [ax, az, bx, bz] of segs) {
    const len = Math.hypot(bx - ax, bz - az), ang = Math.atan2(bx - ax, bz - az);
    const n = Math.ceil(len / 6);
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const cx = ax + (bx - ax) * (t0 + t1) / 2, cz = az + (bz - az) * (t0 + t1) / 2;
      const h = heightAt(cx, cz);
      wallB.box(cx, cz, h - 2, h + wallH, 0.35, len / n / 2 + 0.05, ang, { tileW: 4, tileH: 4 });
      collision.addBox(cx, cz, 0.35, len / n / 2 + 0.05, ang, h - 2, h + wallH, 'solid');
    }
  }
  const wallM = new THREE.Mesh(wallB.build(), MATS.stoneWall); wallM.castShadow = wallM.receiveShadow = true;
  g.add(wallM);
  // gate pillars
  for (const dz of [-12, 16]) {
    const gx = x - VILLA.r, gz = z + dz;
    const gy = heightAt(gx, gz);
    g.add(mesh(new THREE.BoxGeometry(1.2, 3.4, 1.2), MATS.stoneWall, gx, gy + 1.7, gz));
    g.add(mesh(new THREE.BoxGeometry(1.45, 0.22, 1.45), MATS.white, gx, gy + 3.5, gz));
    g.add(mesh(new THREE.SphereGeometry(0.32, 14, 10), MATS.white, gx, gy + 3.85, gz));
  }
  VILLA_INFO.gate = new THREE.Vector3(x - VILLA.r - 10, 0, z + 2);
  VILLA_INFO.gate.y = heightAt(VILLA_INFO.gate.x, VILLA_INFO.gate.z);
  // study pavilion: three walls + roof, open doorway on the south face
  const sx = x - 14, sz = z - 14;
  const pv = new MeshBuilder();
  const pw = (cx, cz, hw, hd) => { pv.box(cx, cz, y - 0.5, y + 4.2, hw, hd, 0, { tileW: 14.4, tileH: 13.2, vBase: y - 1 }); collision.addBox(cx, cz, hw, hd, 0, y - 1, y + 4.2, 'solid'); };
  pw(sx, sz - 5.8, 6, 0.3);
  pw(sx - 5.8, sz, 0.3, 6);
  pw(sx + 5.8, sz, 0.3, 6);
  pw(sx - 3.8, sz + 5.8, 2.2, 0.3);
  const pvm = new THREE.Mesh(pv.build(), MATS.modern); pvm.castShadow = pvm.receiveShadow = true; pvm.layers.enable(1);
  g.add(pvm);
  g.add(mesh(new THREE.BoxGeometry(13.2, 0.4, 13.2), MATS.trim, sx, y + 4.4, sz));
  g.add(mesh(new THREE.BoxGeometry(12, 0.05, 12), MATS.wood, sx, y + 0.03, sz, 0, { cast: false }));
  g.add(mesh(new THREE.BoxGeometry(3, 0.1, 1.4), MATS.wood, sx - 1, y + 0.8, sz - 1));
  g.add(mesh(new THREE.BoxGeometry(0.1, 0.8, 1.2), MATS.darkMetal, sx - 2.3, y + 0.4, sz - 1));
  g.add(mesh(new THREE.BoxGeometry(0.1, 0.8, 1.2), MATS.darkMetal, sx + 0.3, y + 0.4, sz - 1));
  const studyLight = new THREE.PointLight(0xffc488, 6, 14, 1.6);
  studyLight.position.set(sx, y + 3.2, sz);
  g.add(studyLight);
  VILLA_INFO.studyLight = studyLight;
  const safe = mesh(new THREE.BoxGeometry(1.0, 1.2, 0.8), MATS.darkMetal, sx + 3.5, y + 0.6, sz - 5.0);
  g.add(safe);
  collision.addBox(sx + 3.5, sz - 5.0, 0.5, 0.4, 0, y - 1, y + 1.2, 'solid');
  const panel = mesh(new THREE.PlaneGeometry(0.3, 0.2), new THREE.MeshBasicMaterial({ color: 0xff4030 }), sx + 3.5, y + 0.9, sz - 4.59, 0, { cast: false });
  g.add(panel);
  VILLA_INFO.safePanel = panel;
  VILLA_INFO.safe = new THREE.Vector3(sx + 3.5, y, sz - 3.6);
  // palms & cypress around the villa
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    CITY_STATE.palms.push({ x: x + Math.cos(a) * 34, z: z + Math.sin(a) * 30 });
  }
  // guard patrol route
  VILLA_INFO.patrol = [
    [x - 30, z - 30], [x + 30, z - 30], [x + 34, z + 20], [x - 20, z + 26], [x - 34, z + 4],
  ].map(([a, b]) => new THREE.Vector3(a, heightAt(a, b), b));
  VILLA_INFO.center = new THREE.Vector3(x, y, z);
  scene.add(g);
}

// ---------------------------------------------------------------------------
// Street lamps (instanced) + halos + light pools
// ---------------------------------------------------------------------------
function buildLamps(scene) {
  const lamps = [];
  for (const r of roads) {
    const p = r.pts;
    let acc = 0;
    const spacing = r.type === 'boulevard' ? 26 : 32;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
      for (let t = acc; t < len; t += spacing) {
        const side = r.type === 'boulevard' ? 1 : (lamps.length % 2 ? 1 : -1);
        const off = r.width / 2 + (r.sidewalks ? WALK_W - 0.7 : 1.2);
        for (const sd of r.type === 'boulevard' ? [1, -1] : [side]) {
          const x = a.x + dx * t - dz * off * sd, z = a.z + dz * t + dx * off * sd;
          if (roadMaskAt(x, z) === 1) continue;
          lamps.push({ x, z, y: heightAt(x, z) + (r.sidewalks ? 0.18 : 0), ang: Math.atan2(dz * sd, -dx * sd) });
        }
      }
      acc = (acc - len) % spacing; if (acc < 0) acc += spacing;
    }
  }
  CITY_STATE.lamps = lamps;
  // post geometry
  const post = new MeshBuilder();
  const m = new THREE.Matrix4();
  post.geometry(new THREE.CylinderGeometry(0.09, 0.14, 6.5, 10).translate(0, 3.25, 0), m);
  post.geometry(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 12).translate(0, 0.25, 0), m);
  post.geometry(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6).rotateZ(Math.PI / 2).translate(0.75, 6.4, 0), m);
  post.geometry(new THREE.ConeGeometry(0.42, 0.45, 12, 1, true).translate(1.45, 6.2, 0), m);
  const postGeo = post.build();
  const bulbGeo = new THREE.SphereGeometry(0.2, 12, 8).translate(1.45, 6.0, 0);
  const n = lamps.length;
  const posts = new THREE.InstancedMesh(postGeo, MATS.darkMetal, n);
  const bulbs = new THREE.InstancedMesh(bulbGeo, MATS.bulb, n);
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), MATS.lightPool, n);
  const haloPos = new Float32Array(n * 3);
  lamps.forEach((l, i) => {
    m.makeRotationY(l.ang).setPosition(l.x, l.y, l.z);
    posts.setMatrixAt(i, m); bulbs.setMatrixAt(i, m);
    const hx = l.x + Math.cos(l.ang) * 1.45, hz = l.z - Math.sin(l.ang) * 1.45;
    l.hx = hx; l.hz = hz; l.hy = l.y + 6.0;
    haloPos[i * 3] = hx; haloPos[i * 3 + 1] = l.y + 6.0; haloPos[i * 3 + 2] = hz;
    const m2 = new THREE.Matrix4().makeTranslation(hx, heightAt(hx, hz) + 0.25, hz);
    pools.setMatrixAt(i, m2);
    collision.addBox(l.x, l.z, 0.2, 0.2, 0, l.y - 1, l.y + 6, 'prop');
  });
  posts.castShadow = true; posts.receiveShadow = true;
  pools.renderOrder = 2;
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
  const halos = new THREE.Points(hg, new THREE.PointsMaterial({ map: TEX.glow, color: 0xffc98a, size: 5.5, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  halos.renderOrder = 3;
  CITY_STATE.halos = halos;
  scene.add(posts, bulbs, pools, halos);
}

// rooftop clutter (AC units / water tanks)
function buildClutter(scene) {
  const n = roofClutter.length;
  if (!n) return;
  const ac = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 1.1, 1.2).translate(0, 0.55, 0), MATS.concrete, n);
  const tank = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.8, 0.8, 1.8, 12).translate(0, 0.9, 0), MATS.white, n);
  let a = 0, t = 0;
  const m = new THREE.Matrix4();
  for (const c of roofClutter) {
    m.makeRotationY(c.ang).scale(new THREE.Vector3(c.sc, c.sc, c.sc)).setPosition(c.x, c.y, c.z);
    if (c.type === 0) ac.setMatrixAt(a++, m); else tank.setMatrixAt(t++, m);
  }
  ac.count = a; tank.count = t;
  ac.castShadow = tank.castShadow = true;
  scene.add(ac, tank);
}

// ---------------------------------------------------------------------------
export async function buildCity(scene, progress) {
  initMaterials();
  // reserve landmark areas before lots
  buildCasino(scene);
  progress?.(0.15, 'Raising the Grand Casino');
  const yachts = buildMarina(scene);
  occRect(0, 60, 240, 30, 0, false, 0);
  buildVilla(scene);
  progress?.(0.3, 'Building Port Céleste');
  await new Promise((r) => setTimeout(r, 0));
  buildRoads(scene);
  progress?.(0.45, 'Paving streets');
  await new Promise((r) => setTimeout(r, 0));
  lotsAlongRoads();
  progress?.(0.75, 'Raising ' + CITY_STATE.buildings.length + ' buildings');
  await new Promise((r) => setTimeout(r, 0));
  for (const key in B) {
    const mat = MATS[key] || MATS.med;
    const meshB = new THREE.Mesh(B[key].build(), mat);
    meshB.castShadow = true; meshB.receiveShadow = true;
    meshB.layers.enable(1);
    scene.add(meshB);
  }
  buildLamps(scene);
  buildClutter(scene);
  // promenade palms along the boulevard (sea side)
  for (const r of roads) {
    if (r.type !== 'boulevard') continue;
    let acc = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
      for (let t = acc; t < len; t += 18) {
        const off = r.width / 2 + WALK_W + 2.5;
        const x = a.x + dx * t - dz * off * -1, z = a.z + dz * t + dx * off * -1;
        const xs = a.x + dx * t + dz * off, zs = a.z + dz * t - dx * off;
        // choose seaward side
        const [px, pz] = inlandDist(x, z) < inlandDist(xs, zs) ? [x, z] : [xs, zs];
        if (Math.abs(px) < 235 && inlandDist(px, pz) < 20) continue; // quay area has its own
        if (heightAt(px, pz) < 1.0) continue;
        CITY_STATE.palms.push({ x: px, z: pz });
      }
      acc = (acc - len) % 18; if (acc < 0) acc += 18;
    }
  }
  // quay palms
  for (let x = -220; x < 220; x += 16) CITY_STATE.palms.push({ x, z: coastZ(x) - 8, y: 2.2 });
  progress?.(1, 'City complete');
  return { yachts };
}

export { smoothstep };
