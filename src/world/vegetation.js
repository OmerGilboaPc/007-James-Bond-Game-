import * as THREE from 'three';
import { MeshBuilder } from '../core/geo.js';
import { TEX } from '../core/textures.js';
import { extendMaterial, WIND_VERTEX } from '../core/shaderPatch.js';
import { mulberry32, fbm } from '../core/noise.js';
import { heightAt, normalAt, roadMaskAt, inCity, inlandDist, VILLA, WORLD } from './layout.js';
import { collision } from '../core/collision.js';

const R = mulberry32(77);

function foliageMat(map, color, wind = 1) {
  const m = new THREE.MeshStandardMaterial({ map, color, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  extendMaterial(m, { uniforms: {}, vertexPars: `uniform float uTime;\nconst float windStrength = ${wind.toFixed(2)};`, vertexBegin: WIND_VERTEX, key: 'fol' + wind,
    // fake translucency: brighten back-lit leaves
    fragmentEmissive: 'totalEmissiveRadiance += diffuseColor.rgb * 0.06;' });
  return m;
}

function barkMat(color = 0xffffff) {
  const m = new THREE.MeshStandardMaterial({ map: TEX.bark.map, normalMap: TEX.bark.normalMap, roughness: 0.95, color });
  extendMaterial(m, { vertexPars: 'uniform float uTime;\nconst float windStrength = 0.35;', vertexBegin: WIND_VERTEX, key: 'bark' });
  return m;
}

// curved tapered trunk along a quadratic bezier
function trunkGeometry(height, r0, r1, lean, segs = 14, radial = 10) {
  const b = new MeshBuilder();
  const P = (t) => new THREE.Vector3(lean * t * t, height * t, 0);
  const rings = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const c = P(t);
    const r = r0 + (r1 - r0) * t + (i % 2 ? 0.015 : 0);
    const ring = [];
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      ring.push({ p: new THREE.Vector3(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r), u: k / radial, v: t * height * 0.5 });
    }
    rings.push(ring);
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < radial; k++) {
    const a = rings[i][k], bb = rings[i][k + 1], c = rings[i + 1][k + 1], d = rings[i + 1][k];
    b.quad(a.p, d.p, c.p, bb.p, [a.u, a.v], [d.u, d.v], [c.u, c.v], [bb.u, bb.v]);
  }
  const g = b.build();
  g.computeVertexNormals();
  return { geo: g, top: P(1) };
}

function palmGeometries(variant) {
  const h = variant ? 11 : 8.5;
  const lean = variant ? 1.4 : 0.8;
  const trunk = trunkGeometry(h, 0.3, 0.2, lean);
  // fronds: bent strips
  const fb = new MeshBuilder();
  const nF = 16;
  const top = trunk.top;
  for (let i = 0; i < nF; i++) {
    const yaw = (i / nF) * Math.PI * 2 + R() * 0.3;
    const pitch = 0.35 + R() * 0.5 + (i % 3 === 0 ? -0.5 : 0);
    const len = 4.2 + R() * 1.3, wid = 1.5;
    const segs = 8;
    const pts = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const along = t * len;
      const droop = t * t * 2.4 * (1.0 - pitch * 0.4);
      pts.push({ along, y: Math.sin(pitch) * along * (1 - t * 0.6) - droop, t });
    }
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    for (let s = 0; s < segs; s++) {
      const a = pts[s], c = pts[s + 1];
      const w0 = wid * (0.3 + 0.7 * Math.sin(Math.min(1, a.t * 1.2) * Math.PI)) * 0.5 + 0.05;
      const w1 = wid * (0.3 + 0.7 * Math.sin(Math.min(1, c.t * 1.2) * Math.PI)) * 0.5 + 0.05;
      // V-fold: leaflets angle down from the rachis
      const fold = 0.35;
      const mk = (q, w, side) => new THREE.Vector3(
        top.x + cy * q.along * Math.cos(pitch * 0.3) - sy * w * side,
        top.y + q.y - Math.abs(w) * fold,
        top.z + sy * q.along * Math.cos(pitch * 0.3) + cy * w * side,
      );
      const A = mk(a, w0, -1), B = mk(a, w0, 1), C = mk(c, w1, 1), D = mk(c, w1, -1);
      const M0 = mk(a, 0, 0), M1 = mk(c, 0, 0);
      M0.y += 0.0; M1.y += 0.0;
      fb.quad(A, M0, M1, D, [0, 1 - a.t], [0.5, 1 - a.t], [0.5, 1 - c.t], [0, 1 - c.t]);
      fb.quad(M0, B, C, M1, [0.5, 1 - a.t], [1, 1 - a.t], [1, 1 - c.t], [0.5, 1 - c.t]);
    }
  }
  const fg = fb.build();
  // spherical-ish normals for soft canopy lighting
  const pos = fg.attributes.position, nor = fg.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i) - top.x, pos.getY(i) - top.y + 1.5, pos.getZ(i) - top.z).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  // coconuts / frond base
  const nuts = new THREE.SphereGeometry(0.5, 10, 8).scale(1, 0.7, 1).translate(top.x, top.y - 0.25, top.z);
  return { trunk: trunk.geo, fronds: fg, nuts };
}

// canopy made of crossed leaf cards in a volume
function cardCanopy(cx, cy, cz, rx, ry, rz, count, cardSize, flatten = 1) {
  const b = new MeshBuilder();
  for (let i = 0; i < count; i++) {
    let x, y, z;
    do { x = R() * 2 - 1; y = R() * 2 - 1; z = R() * 2 - 1; } while (x * x + y * y + z * z > 1);
    const p = new THREE.Vector3(cx + x * rx, cy + y * ry * flatten, cz + z * rz);
    const s = cardSize * (0.7 + R() * 0.6);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * Math.PI, R() * Math.PI, R() * Math.PI));
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => new THREE.Vector3(u * s, v * s, 0).applyQuaternion(q).add(p));
    b.quad(corners[0], corners[1], corners[2], corners[3], [0, 0], [1, 0], [1, 1], [0, 1]);
  }
  const g = b.build();
  const pos = g.attributes.position, nor = g.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3((pos.getX(i) - cx) / rx, (pos.getY(i) - cy) / ry, (pos.getZ(i) - cz) / rz).normalize();
    nor.setXYZ(i, v.x, v.y * 1.2 + 0.2, v.z);
  }
  return g;
}

function stonePine() {
  const trunk = trunkGeometry(9, 0.35, 0.18, 1.2);
  const top = trunk.top;
  const parts = [];
  const blobs = [[0, 0, 0, 4.2], [2.2, -0.4, 1.0, 3.0], [-2.0, -0.3, -1.4, 3.2], [0.8, 0.3, -2.4, 2.8], [-1.0, 0.2, 2.2, 2.8]];
  for (const [x, y, z, r] of blobs) parts.push(cardCanopy(top.x + x, top.y + 0.8 + y, top.z + z, r, 1.3, r, 60, 1.3));
  const inner = new THREE.SphereGeometry(1, 12, 8).scale(4.5, 1.0, 4.5).translate(top.x, top.y + 0.7, top.z);
  return { trunk: trunk.geo, cards: mergeGeos(parts), inner };
}

function cypress() {
  const trunk = trunkGeometry(2, 0.2, 0.15, 0);
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const y = 1.5 + i * 1.45;
    const r = 1.25 * (1 - i / 8);
    parts.push(cardCanopy(0, y, 0, r, 0.9, r, 26, 0.9));
  }
  const inner = new THREE.ConeGeometry(1.1, 10, 10).translate(0, 6, 0);
  return { trunk: trunk.geo, cards: mergeGeos(parts), inner };
}

function bush() {
  const cards = cardCanopy(0, 0.8, 0, 1.4, 0.9, 1.4, 40, 0.75);
  const inner = new THREE.SphereGeometry(1, 10, 8).scale(1.2, 0.75, 1.2).translate(0, 0.7, 0);
  return { cards, inner };
}

function mergeGeos(geos) {
  const b = new MeshBuilder();
  for (const g of geos) b.geometry(g, new THREE.Matrix4());
  return b.build();
}

// Instances are split into spatial chunks so each chunk can be frustum culled
// (in the main view and, more importantly, in the tight shadow-map frustum).
const CHUNK = 400;
function instanced(geo, mat, list, castShadow = true) {
  const cells = new Map();
  for (const t of list) {
    const k = Math.floor(t.x / CHUNK) + ',' + Math.floor(t.z / CHUNK);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(t);
  }
  const grp = new THREE.Group();
  const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const items of cells.values()) {
    const m = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      s.setScalar(t.scale);
      p.set(t.x, t.y, t.z);
      mat4.compose(p, q, s);
      m.setMatrixAt(i, mat4);
    });
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    grp.add(m);
  }
  return grp;
}

export function buildVegetation(scene, palms, density = 1) {
  const group = new THREE.Group();
  // ---- palms
  const palmList = [[], []];
  for (const p of palms) {
    const y = p.y ?? heightAt(p.x, p.z);
    palmList[R() < 0.5 ? 0 : 1].push({ x: p.x, y: y - 0.2, z: p.z, rot: R() * Math.PI * 2, scale: 0.85 + R() * 0.35 });
    collision.addBox(p.x, p.z, 0.3, 0.3, 0, y - 1, y + 8, 'prop');
  }
  const frondMat = foliageMat(TEX.frond, 0xd8e0b0, 1.0);
  const trunkMat = barkMat(0xd8c8b0);
  const nutMat = new THREE.MeshStandardMaterial({ color: 0x4a3a1e, roughness: 0.8 });
  for (let v = 0; v < 2; v++) {
    if (!palmList[v].length) continue;
    const g = palmGeometries(v);
    group.add(instanced(g.trunk, trunkMat, palmList[v]));
    group.add(instanced(g.fronds, frondMat, palmList[v]));
    group.add(instanced(g.nuts, nutMat, palmList[v], false));
  }

  // ---- hills: stone pines, cypress, bushes
  const pines = [], cyps = [], bushes = [];
  const tries = Math.floor(38000 * density);
  for (let i = 0; i < tries; i++) {
    const x = (R() * 2 - 1) * (WORLD.half - 30), z = (R() * 2 - 1) * (WORLD.half - 30);
    const h = heightAt(x, z);
    if (h < 3.5) continue;
    if (inCity(x, z) && R() < 0.97) continue;
    if (roadMaskAt(x, z)) continue;
    if (Math.hypot(x - VILLA.x, z - VILLA.z) < VILLA.r + 4) continue;
    const n = normalAt(x, z);
    if (n.y < 0.62) continue;
    if (inlandDist(x, z) < 30) continue;
    // keep clear of road edges
    if (roadMaskAt(x + 6, z) || roadMaskAt(x - 6, z) || roadMaskAt(x, z + 6) || roadMaskAt(x, z - 6)) continue;
    const forest = fbm(x * 0.006, z * 0.006, 3, 404) * 0.5 + 0.5;
    const r = R();
    if (r < forest * 0.25) pines.push({ x, y: h - 0.3, z, rot: R() * 6.28, scale: 0.75 + R() * 0.6 });
    else if (r < forest * 0.32) cyps.push({ x, y: h - 0.2, z, rot: R() * 6.28, scale: 0.7 + R() * 0.5 });
    else if (r < 0.3 + forest * 0.3) bushes.push({ x, y: h - 0.2, z, rot: R() * 6.28, scale: 0.6 + R() * 0.9 });
  }
  // villa cypress avenue
  for (let i = 0; i < 9; i++) {
    const x = VILLA.x - VILLA.r - 6, z = VILLA.z - 40 + i * 9;
    if (Math.abs(z - (VILLA.z + 2)) < 14) continue;
    cyps.push({ x, y: heightAt(x, z) - 0.2, z, rot: R() * 6.28, scale: 0.9 });
  }
  const pineLeaf = foliageMat(TEX.pineLeaves, 0x9fb07a, 0.5);
  const leafMat = foliageMat(TEX.leaves, 0xb8c48e, 0.8);
  const innerPine = new THREE.MeshStandardMaterial({ color: 0x2e3d22, roughness: 1 });
  const innerBush = new THREE.MeshStandardMaterial({ color: 0x2a3418, roughness: 1 });
  const pineBark = barkMat(0x9a7a62);

  const sp = stonePine();
  if (pines.length) {
    group.add(instanced(sp.trunk, pineBark, pines));
    group.add(instanced(sp.cards, pineLeaf, pines));
    group.add(instanced(sp.inner, innerPine, pines, false));
    for (const p of pines) collision.addBox(p.x, p.z, 0.4, 0.4, 0, p.y - 1, p.y + 9, 'prop');
  }
  const cy = cypress();
  if (cyps.length) {
    group.add(instanced(cy.cards, pineLeaf, cyps));
    group.add(instanced(cy.inner, innerPine, cyps));
    group.add(instanced(cy.trunk, pineBark, cyps, false));
    for (const p of cyps) collision.addBox(p.x, p.z, 0.6, 0.6, 0, p.y - 1, p.y + 9, 'prop');
  }
  const bu = bush();
  if (bushes.length) {
    group.add(instanced(bu.cards, leafMat, bushes));
    group.add(instanced(bu.inner, innerBush, bushes, false));
  }
  scene.add(group);
  return { count: palms.length + pines.length + cyps.length + bushes.length };
}
