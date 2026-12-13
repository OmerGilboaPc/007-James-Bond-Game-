import * as THREE from 'three';
import { MeshBuilder } from '../core/geo.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { extendMaterial } from '../core/shaderPatch.js';
import { mulberry32 } from '../core/noise.js';
import { TEX } from '../core/textures.js';
import { collision } from '../core/collision.js';
import { roads, heightAt, roadMaskAt, coastZ, inCity, WALK_W } from './layout.js';
import { CAR_COLORS } from '../entities/vehicles.js';

const R = mulberry32(99);

// Loft a yacht hull along +z. Returns geometry in local space (length L).
function hullGeometry(L, W, H) {
  const b = new MeshBuilder();
  const N = 24;
  const sections = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N; // 0 stern .. 1 bow
    const z = -L / 2 + t * L;
    const bowT = Math.max(0, (t - 0.6) / 0.4);
    const w = W * (1 - Math.pow(bowT, 1.8)) * (t < 0.05 ? 0.96 : 1) + 0.02;
    const deckY = H + bowT * 0.5;
    const keelY = bowT * H * 0.55;
    sections.push([
      new THREE.Vector3(-w, deckY, z), new THREE.Vector3(-w * 0.94, H * 0.35 + keelY * 0.5, z), new THREE.Vector3(0, keelY, z),
      new THREE.Vector3(w * 0.94, H * 0.35 + keelY * 0.5, z), new THREE.Vector3(w, deckY, z),
    ]);
  }
  for (let i = 0; i < N; i++) {
    const a = sections[i], c = sections[i + 1];
    for (let k = 0; k < 4; k++) {
      b.quad(a[k], a[k + 1], c[k + 1], c[k], [0, 0], [0, 1], [1, 1], [1, 0]);
    }
  }
  // transom
  const s0 = sections[0];
  b.quad(s0[4], s0[3], s0[1], s0[0], [0, 0], [1, 0], [1, 1], [0, 1]);
  b.tri(s0[3], s0[2], s0[1], [0, 0], [1, 0], [0.5, 1]);
  let g = b.build();
  g.deleteAttribute('uv'); g.deleteAttribute('color');
  g = mergeVertices(g, 1e-3);
  g.computeVertexNormals();
  // deck
  const d = new MeshBuilder();
  for (let i = 0; i < N; i++) {
    const a = sections[i], c = sections[i + 1];
    d.quad(a[4], a[0], c[0], c[4], [a[4].x * 0.5, a[4].z * 0.5], [a[0].x * 0.5, a[0].z * 0.5], [c[0].x * 0.5, c[0].z * 0.5], [c[4].x * 0.5, c[4].z * 0.5]);
  }
  return { hull: g, deck: d.build() };
}

// Swept deckhouse: plan with a rounded, raked bow; sides lean inward toward the top.
function deckhouse(len, wid, h, y0, z0, taper = 0.93) {
  const sh = new THREE.Shape();
  const hw = wid / 2, hl = len / 2;
  sh.moveTo(-hw * 0.92, -hl);
  sh.lineTo(hw * 0.92, -hl);
  sh.quadraticCurveTo(hw, -hl, hw, -hl * 0.8);
  sh.lineTo(hw, hl * 0.15);
  sh.quadraticCurveTo(hw * 0.9, hl * 0.85, 0, hl);
  sh.quadraticCurveTo(-hw * 0.9, hl * 0.85, -hw, hl * 0.15);
  sh.lineTo(-hw, -hl * 0.8);
  sh.quadraticCurveTo(-hw, -hl, -hw * 0.92, -hl);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 8 });
  // shape is in XY, extruded along +Z: make Y up and plan in XZ (bow toward +z)
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / h;
    const k = 1 - (1 - taper) * t;
    p.setX(i, p.getX(i) * k);
    // raked front: pull the top of the bow aft
    const zz = -p.getZ(i);
    p.setZ(i, zz * k - Math.max(0, zz) * 0.18 * t);
  }
  // the z mirror above flips winding: swap two vertices of every triangle
  const nonIdx = g.index ? g.toNonIndexed() : g;
  const pa = nonIdx.attributes.position;
  for (let i = 0; i < pa.count; i += 3) {
    for (let c = 0; c < 3; c++) {
      const t = pa.array[(i + 1) * 3 + c];
      pa.array[(i + 1) * 3 + c] = pa.array[(i + 2) * 3 + c];
      pa.array[(i + 2) * 3 + c] = t;
    }
  }
  nonIdx.deleteAttribute('uv');
  nonIdx.translate(0, y0, z0);
  nonIdx.computeVertexNormals();
  return nonIdx;
}

function yachtParts(size) {
  const L = size, W = size * 0.13, H = size * 0.09;
  const { hull, deck } = hullGeometry(L, W, H);
  const white = new MeshBuilder(), glass = new MeshBuilder();
  const m = new THREE.Matrix4();
  // superstructure tiers: solid base, recessed glass band, overhanging roof
  const tiers = size > 22 ? 3 : 2;
  let topY = H;
  for (let t = 0; t < tiers; t++) {
    const len = L * (0.52 - t * 0.12), wid = W * 2 * (0.86 - t * 0.12), h = H * 0.95;
    const z = -L * 0.04 - t * L * 0.045;
    const y = H + t * h;
    white.geometry(deckhouse(len, wid, h * 0.48, y, z, 0.98), m);
    glass.geometry(deckhouse(len * 0.985, wid * 0.975, h * 0.32, y + h * 0.48, z - len * 0.004, 0.95), m);
    white.geometry(deckhouse(len * 1.06, wid * 1.04, h * 0.12, y + h * 0.8, z - len * 0.01, 1.0), m);
    white.geometry(deckhouse(len * 0.94, wid * 0.93, h * 0.08, y + h * 0.92, z - len * 0.03, 0.98), m);
    topY = y + h;
  }
  // flybridge hardtop on slim posts + radar arch
  const ht = deckhouse(L * 0.22, W * 1.5, H * 0.08, topY + H * 0.75, -L * 0.17, 1.0);
  white.geometry(ht, m);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    white.geometry(new THREE.CylinderGeometry(0.05, 0.05, H * 0.75, 6).translate(sx * W * 0.6, topY + H * 0.375, -L * 0.17 + sz * L * 0.08), m);
  }
  white.geometry(new THREE.CylinderGeometry(0.06, 0.08, H * 0.9, 8).translate(0, topY + H * 1.2, -L * 0.2), m);
  white.geometry(new THREE.BoxGeometry(1.6, 0.1, 0.32).translate(0, topY + H * 1.55, -L * 0.2), m);
  white.geometry(new THREE.SphereGeometry(0.35, 12, 8).scale(1, 0.6, 1).translate(0, topY + H * 1.75, -L * 0.2), m);
  // bow and stern rails
  for (const sx of [-1, 1]) {
    white.geometry(new THREE.BoxGeometry(0.04, 0.04, L * 0.3).translate(sx * W * 0.8, H + 0.9, L * 0.25), m);
    for (let k = 0; k < 5; k++) white.geometry(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 4).translate(sx * W * 0.8, H + 0.45, L * 0.12 + k * L * 0.06), m);
  }
  return { hull, deck, white: white.build(), glass: glass.build() };
}

export function buildYachts(scene, list) {
  const hullB = new MeshBuilder(), deckB = new MeshBuilder(), whiteB = new MeshBuilder(), glassB = new MeshBuilder(), stripeB = new MeshBuilder();
  const cache = {};
  for (const y of list) {
    const key = Math.round(y.size / 4) * 4;
    const parts = cache[key] || (cache[key] = yachtParts(key));
    const m = new THREE.Matrix4().makeRotationY(y.ang).setPosition(y.x, -key * 0.035, y.z);
    hullB.geometry(parts.hull, m);
    deckB.geometry(parts.deck, m);
    whiteB.geometry(parts.white, m);
    glassB.geometry(parts.glass, m);
    const stripe = new THREE.BoxGeometry(key * 0.13 * 2.02, key * 0.012, key * 0.7).translate(0, key * 0.07, key * 0.02);
    stripeB.geometry(stripe, m);
    collision.addBox(y.x, y.z, key * 0.13, key * 0.5, y.ang, -5, key * 0.09, 'platform');
  }
  const bob = {
    vertexPars: 'uniform float uTime;',
    vertexBegin: `
      float ph = position.x * 0.09 + position.z * 0.05;
      transformed.y += sin(uTime * 0.9 + ph) * 0.12 + sin(uTime * 0.53 + position.z * 0.11) * 0.08;
    `,
  };
  const mats = [
    [hullB, extendMaterial(new THREE.MeshPhysicalMaterial({ color: 0xf4f4f2, roughness: 0.18, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.05 }), { ...bob, key: 'yh' })],
    [deckB, extendMaterial(new THREE.MeshStandardMaterial({ map: TEX.wood.map, normalMap: TEX.wood.normalMap, roughness: 0.6 }), { ...bob, key: 'yd' })],
    [whiteB, extendMaterial(new THREE.MeshStandardMaterial({ color: 0xf6f6f4, roughness: 0.3 }), { ...bob, key: 'yw' })],
    [glassB, extendMaterial(new THREE.MeshPhysicalMaterial({ color: 0x1a2a33, roughness: 0.05, metalness: 0.5, clearcoat: 1 }), { ...bob, key: 'yg' })],
    [stripeB, extendMaterial(new THREE.MeshStandardMaterial({ color: 0x1a2a40, roughness: 0.3, metalness: 0.4 }), { ...bob, key: 'ys' })],
  ];
  for (const [b, mat] of mats) {
    if (b.empty) continue;
    const mesh = new THREE.Mesh(b.build(), mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.layers.enable(1);
    scene.add(mesh);
  }
}

// The extraction speedboat (animated in the finale)
export function buildSpeedboat(scene, pos) {
  const g = new THREE.Group();
  const { hull, deck } = hullGeometry(9, 1.3, 0.8);
  const hullM = new THREE.Mesh(hull, new THREE.MeshPhysicalMaterial({ color: 0x15171a, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, metalness: 0.4 }));
  const deckM = new THREE.Mesh(deck, new THREE.MeshStandardMaterial({ map: TEX.wood.map, roughness: 0.5 }));
  const wind = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.05), new THREE.MeshPhysicalMaterial({ color: 0x223040, transparent: true, opacity: 0.5, roughness: 0.02 }));
  wind.position.set(0, 1.15, 0.8); wind.rotation.x = -0.5;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.4, 1.2), new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.7 }));
  seat.position.set(0, 1.0, -1.4);
  g.add(hullM, deckM, wind, seat);
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.layers.enable(1); } });
  g.position.copy(pos);
  g.position.y = -0.25;
  scene.add(g);
  return g;
}

// Parked cars along streets (instanced via Fleet), benches, beach umbrellas
export function placeParkedCars(fleet, count) {
  const spots = [];
  for (const r of roads) {
    if (r.type !== 'street' && r.type !== 'boulevard') continue;
    const p = r.pts;
    for (let i = 0; i < p.length - 1; i += 1) {
      if (R() > 0.35) continue;
      const a = p[i], b = p[i + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / L, dz = (b.z - a.z) / L;
      const side = R() < 0.5 ? 1 : -1;
      const off = r.width / 2 - 1.2;
      const t = R();
      const x = a.x + (b.x - a.x) * t - dz * off * side, z = a.z + (b.z - a.z) * t + dx * off * side;
      if (!inCity(x, z)) continue;
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 7)) continue;
      // avoid intersections
      let near = false;
      for (const rr of roads) {
        if (rr === r) continue;
        for (const q of rr.pts) if (Math.hypot(q.x - x, q.z - z) < r.width + 6) { near = true; break; }
        if (near) break;
      }
      if (near) continue;
      spots.push({ x, z, heading: Math.atan2(dx * side, dz * side) });
      if (spots.length >= count) break;
    }
    if (spots.length >= count) break;
  }
  const parked = [];
  for (const s of spots) {
    const car = { x: s.x, y: heightAt(s.x, s.z) + 0.04, z: s.z, heading: s.heading, pitch: 0, color: CAR_COLORS[Math.floor(R() * CAR_COLORS.length)], parked: true };
    if (!fleet.add(car)) break;
    car.box = collision.addBox(s.x, s.z, 0.95, 2.3, s.heading, car.y - 0.5, car.y + 1.25, 'car');
    parked.push(car);
  }
  fleet.commit();
  return parked;
}

export function buildBeach(scene) {
  // umbrellas + loungers on the western beach
  const umb = [];
  for (let x = -720; x < -280; x += 9 + R() * 6) {
    for (let k = 0; k < 2; k++) {
      const z = coastZ(x) - 6 - k * 7 - R() * 3;
      const h = heightAt(x, z);
      if (h < 0.4 || roadMaskAt(x, z)) continue;
      umb.push({ x, z, y: h });
    }
  }
  const n = umb.length;
  if (!n) return;
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6).translate(0, 1.2, 0), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.4, metalness: 0.6 }), n);
  const top = new THREE.InstancedMesh(new THREE.ConeGeometry(1.4, 0.5, 12, 1, true).translate(0, 2.4, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), n);
  const lounger = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.3, 1.9).translate(0, 0.25, 1.4), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), n);
  const cols = [0x1f4e79, 0xe8e2d0, 0xc0392b, 0x1f6f5a, 0xf2c14e];
  const m = new THREE.Matrix4();
  umb.forEach((u, i) => {
    m.makeRotationY(R() * 6.28).setPosition(u.x, u.y, u.z);
    pole.setMatrixAt(i, m); top.setMatrixAt(i, m); lounger.setMatrixAt(i, m);
    top.setColorAt(i, new THREE.Color(cols[Math.floor(R() * cols.length)]));
  });
  for (const o of [pole, top, lounger]) { o.castShadow = true; o.receiveShadow = true; scene.add(o); }
}

export { WALK_W };
