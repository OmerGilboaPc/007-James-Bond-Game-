import * as THREE from 'three';
import { injectGlobals } from '../core/shaderPatch.js';
import { mulberry32 } from '../core/noise.js';

// ---------------------------------------------------------------------------
// Rigid-skinned procedural humanoid. One draw call per character.
// Facing +Z, character's left is +X.
// ---------------------------------------------------------------------------
const BONES = [
  ['root', -1, [0, 0, 0]],
  ['hips', 0, [0, 0.98, 0]],
  ['spine', 1, [0, 0.12, 0]],
  ['chest', 2, [0, 0.2, 0]],
  ['neck', 3, [0, 0.21, 0]],
  ['head', 4, [0, 0.1, 0]],
  ['upperArmL', 3, [0.19, 0.15, 0]],
  ['foreArmL', 6, [0, -0.29, 0]],
  ['handL', 7, [0, -0.26, 0]],
  ['upperArmR', 3, [-0.19, 0.15, 0]],
  ['foreArmR', 9, [0, -0.29, 0]],
  ['handR', 10, [0, -0.26, 0]],
  ['thighL', 1, [0.095, -0.05, 0]],
  ['shinL', 12, [0, -0.44, 0]],
  ['footL', 13, [0, -0.43, 0]],
  ['thighR', 1, [-0.095, -0.05, 0]],
  ['shinR', 15, [0, -0.44, 0]],
  ['footR', 16, [0, -0.43, 0]],
];
const BI = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

// world-space rest joint positions
const JOINT = [];
BONES.forEach(([, parent, p], i) => {
  const v = new THREE.Vector3(...p);
  if (parent >= 0) v.add(JOINT[parent]);
  JOINT.push(v);
});

export const OUTFITS = {
  agent: { jacket: 0x16181c, trousers: 0x16181c, shirt: 0xf2f0ea, tie: 0x0c0c0e, shoes: 0x0a0a0a, skin: 0xc89478, hair: 0x2a1d15, lapel: 0x0d0e10, jacketRough: 0.72 },
  guard: { jacket: 0x23262a, trousers: 0x3a3d40, shirt: 0x23262a, tie: 0x23262a, shoes: 0x1a1612, skin: 0xb58468, hair: 0x1a1410, lapel: 0x23262a, glasses: true, jacketRough: 0.9 },
  contact: { jacket: 0x7a0f18, trousers: 0x7a0f18, shirt: 0x7a0f18, tie: 0x7a0f18, shoes: 0x1a0a0a, skin: 0xd8a888, hair: 0x120c08, lapel: 0x7a0f18, dress: true, longHair: true, jacketRough: 0.5 },
};

const SKIN = [0xe8c0a0, 0xd8a888, 0xc89478, 0xa87458, 0x8a5a40, 0x6a4230];
const HAIR = [0x1a1410, 0x3a2a1c, 0x6a4a2a, 0xb89a6a, 0x2a2a2a, 0x8a8a88];
const SHIRT = [0xf4f1ea, 0x9ec3d8, 0xe8d8b8, 0xd88a7a, 0x7a9a7a, 0xf2e0a0, 0x2a3a5a, 0xffffff, 0xc8a0c8];
const PANTS = [0xd8ccb0, 0x2a3240, 0xf0ece0, 0x5a4a3a, 0x3a3a3a, 0x7a8a9a];

export function randomCivilian(seed) {
  const r = mulberry32(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const female = r() < 0.5;
  const shirt = pick(SHIRT);
  return {
    jacket: shirt, trousers: pick(PANTS), shirt, tie: shirt, shoes: pick([0x3a2a1a, 0x1a1a1a, 0xe8e0d0, 0x6a4a2a]),
    skin: pick(SKIN), hair: pick(HAIR), lapel: shirt, dress: female && r() < 0.6, longHair: female, jacketRough: 0.85,
    hat: r() < 0.15, scale: female ? 0.94 + r() * 0.05 : 0.98 + r() * 0.06,
  };
}

// ---------------------------------------------------------------------------
class PartBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.rm = []; this.si = []; this.idx = []; this.n = 0; }
  add(geo, bone, color, rough = 0.8, metal = 0, matrix = null) {
    const g = geo.index ? geo : geo;
    if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position, nn = g.attributes.normal;
    const c = new THREE.Color(color);
    const b = typeof bone === 'string' ? BI[bone] : bone;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(nn.getX(i), nn.getY(i), nn.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.rm.push(rough, metal);
      this.si.push(b, 0, 0, 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(this.n + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(this.n + i);
    this.n += p.count;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('rm', new THREE.Float32BufferAttribute(this.rm, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    const w = new Float32Array((this.si.length / 4) * 4);
    for (let i = 0; i < w.length; i += 4) w[i] = 1;
    g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.boundingSphere.radius = 2.2;
    g.boundingSphere.center.set(0, 1, 0);
    return g;
  }
}

const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const S = (x, y, z) => new THREE.Matrix4().makeScale(x, y, z);
const RX = (a) => new THREE.Matrix4().makeRotationX(a);
const RZ = (a) => new THREE.Matrix4().makeRotationZ(a);
const RY = (a) => new THREE.Matrix4().makeRotationY(a);
const M = (...ms) => ms.reduce((a, b) => a.multiply(b), new THREE.Matrix4());

function capsule(r, len, seg = 10) { return new THREE.CapsuleGeometry(r, len, 4, seg); }
function sphere(r, w = 14, h = 10) { return new THREE.SphereGeometry(r, w, h); }

function buildBody(o) {
  const b = new PartBuilder();
  const J = JOINT;
  const jr = o.jacketRough ?? 0.75;
  // pelvis & legs
  b.add(capsule(0.145, 0.08), 'hips', o.trousers, 0.85, 0, M(T(0, 0.94, 0), S(1.18, 1, 0.82)));
  if (!o.dress) b.add(new THREE.CylinderGeometry(0.152, 0.152, 0.04, 16), 'hips', 0x111111, 0.4, 0.2, T(0, 1.0, 0));
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const legCol = o.dress ? o.skin : o.trousers;
    b.add(capsule(o.dress ? 0.062 : 0.078, 0.3), 'thigh' + side, legCol, 0.85, 0, M(T(sx * 0.095, 0.71, 0), S(1, 1, 1.05)));
    b.add(sphere(0.066), 'shin' + side, legCol, 0.85, 0, T(sx * 0.095, 0.49, 0));
    b.add(capsule(o.dress ? 0.05 : 0.06, 0.31), 'shin' + side, legCol, 0.85, 0, T(sx * 0.095, 0.27, 0));
    // shoe
    b.add(sphere(0.07, 12, 8), 'foot' + side, o.shoes, 0.25, 0.1, M(T(sx * 0.095, 0.045, 0.055), S(0.75, 0.62, 1.9)));
    b.add(new THREE.BoxGeometry(0.1, 0.025, 0.27), 'foot' + side, 0x080808, 0.6, 0, T(sx * 0.095, 0.012, 0.055));
  }
  if (o.dress) {
    const skirt = new THREE.CylinderGeometry(0.16, 0.3, 0.6, 20, 1, true);
    b.add(skirt, 'hips', o.jacket, 0.6, 0, T(0, 0.74, 0));
    b.add(new THREE.CircleGeometry(0.3, 20).rotateX(Math.PI / 2), 'hips', o.jacket, 0.6, 0, T(0, 0.44, 0));
  }
  // torso
  b.add(capsule(0.15, 0.1), 'spine', o.jacket, jr, 0, M(T(0, 1.13, 0), S(1.06, 1, 0.76)));
  const fem = o.dress || o.longHair;
  b.add(capsule(0.165, 0.16), 'chest', o.jacket, jr, 0, M(T(0, 1.33, 0), S(fem ? 1.0 : 1.16, 1, 0.74)));
  if (o === OUTFITS.agent || o.tie !== o.shirt) {
    // shirt V, tie, lapels
    b.add(new THREE.BoxGeometry(0.1, 0.22, 0.02), 'chest', o.shirt, 0.6, 0, M(T(0, 1.38, 0.118), RX(-0.12)));
    b.add(new THREE.BoxGeometry(0.03, 0.2, 0.012), 'chest', o.tie, 0.4, 0, M(T(0, 1.37, 0.13), RX(-0.12)));
    for (const sx of [1, -1]) b.add(new THREE.BoxGeometry(0.06, 0.26, 0.015), 'chest', o.lapel, 0.35, 0, M(T(sx * 0.07, 1.36, 0.124), RZ(sx * 0.3), RX(-0.12)));
    // jacket hem flare
    b.add(new THREE.CylinderGeometry(0.17, 0.2, 0.16, 18, 1, true), 'hips', o.jacket, jr, 0, M(T(0, 0.98, 0), S(1.1, 1, 0.8)));
  }
  // shoulders
  for (const sx of [1, -1]) b.add(sphere(0.078), 'chest', o.jacket, jr, 0, M(T(sx * 0.18, 1.44, 0), S(1.15, 0.9, 1)));
  // neck & collar
  b.add(new THREE.CylinderGeometry(0.052, 0.058, 0.13, 12), 'neck', o.skin, 0.6, 0, T(0, 1.56, 0.005));
  if (!fem) b.add(new THREE.CylinderGeometry(0.066, 0.07, 0.06, 14), 'neck', o.shirt, 0.6, 0, T(0, 1.515, 0));
  // head
  const hy = 1.71;
  b.add(sphere(0.102, 20, 16), 'head', o.skin, 0.55, 0, M(T(0, hy, 0.005), S(0.9, 1.12, 1.0)));
  b.add(sphere(0.08, 16, 12), 'head', o.skin, 0.55, 0, M(T(0, hy - 0.055, 0.025), S(0.95, 0.85, 0.95)));
  b.add(new THREE.ConeGeometry(0.018, 0.045, 8), 'head', o.skin, 0.5, 0, M(T(0, hy - 0.005, 0.105), RX(Math.PI / 2 - 0.3)));
  for (const sx of [1, -1]) {
    b.add(sphere(0.025, 8, 6), 'head', o.skin, 0.55, 0, M(T(sx * 0.093, hy, 0), S(0.5, 1, 0.8)));
    b.add(sphere(0.012, 8, 6), 'head', 0x1a1410, 0.2, 0, T(sx * 0.034, hy + 0.012, 0.09));
    b.add(new THREE.BoxGeometry(0.035, 0.008, 0.01), 'head', o.hair, 0.8, 0, M(T(sx * 0.035, hy + 0.035, 0.096), RZ(sx * -0.1)));
  }
  b.add(new THREE.BoxGeometry(0.035, 0.006, 0.008), 'head', 0x8a4a40, 0.5, 0, T(0, hy - 0.06, 0.098));
  // hair
  const hairCap = new THREE.SphereGeometry(0.108, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
  b.add(hairCap, 'head', o.hair, 0.7, 0, M(T(0, hy + 0.01, -0.005), S(0.94, 1.12, 1.04), RX(-0.25)));
  if (o.longHair) b.add(capsule(0.09, 0.16), 'head', o.hair, 0.7, 0, M(T(0, hy - 0.09, -0.05), S(1.1, 1, 0.6)));
  if (o.glasses) b.add(new THREE.BoxGeometry(0.17, 0.035, 0.02), 'head', 0x050505, 0.1, 0.5, T(0, hy + 0.012, 0.1));
  if (o.hat) {
    b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.01, 20), 'head', 0xe8dcb8, 0.8, 0, T(0, hy + 0.07, 0));
    b.add(new THREE.CylinderGeometry(0.1, 0.11, 0.09, 16), 'head', 0xe8dcb8, 0.8, 0, T(0, hy + 0.11, 0));
  }
  // arms
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const ax = sx * 0.19;
    const armCol = o.dress ? o.skin : o.jacket;
    b.add(capsule(o.dress ? 0.045 : 0.056, 0.2), 'upperArm' + side, armCol, jr, 0, T(ax, 1.305, 0));
    b.add(sphere(0.052), 'foreArm' + side, armCol, jr, 0, T(ax, 1.16, 0));
    b.add(capsule(o.dress ? 0.038 : 0.048, 0.18), 'foreArm' + side, armCol, jr, 0, T(ax, 1.03, 0));
    if (!o.dress && o.shirt !== o.jacket) b.add(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12), 'foreArm' + side, o.shirt, 0.6, 0, T(ax, 0.915, 0));
    b.add(sphere(0.05, 12, 8), 'hand' + side, o.skin, 0.55, 0, M(T(ax, 0.84, 0.0), S(0.65, 1.35, 0.45)));
    b.add(capsule(0.016, 0.04), 'hand' + side, o.skin, 0.55, 0, M(T(ax - sx * 0.02, 0.86, 0.035), RX(0.4)));
  }
  return b.build();
}

let sharedMat = null;
function humanMaterial() {
  if (sharedMat) return sharedMat;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    injectGlobals(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 rm;\nvarying vec2 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = rm;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      // cloth sheen / rim
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float rim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 3.0); totalEmissiveRadiance += diffuseColor.rgb * rim * 0.08 * vRM.x; }');
  };
  m.customProgramCacheKey = () => 'human';
  sharedMat = m;
  return m;
}

// Pistol model (attached to right hand)
export function makePistol() {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.35, metalness: 0.9 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.17), metal); slide.position.set(0, 0.03, 0.05);
  const gr = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.1, 0.045), grip); gr.position.set(0, -0.02, -0.01); gr.rotation.x = 0.25;
  const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.13, 12).rotateX(Math.PI / 2), metal); sup.position.set(0, 0.03, 0.2);
  g.add(slide, gr, sup);
  g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  g.userData.muzzle = new THREE.Object3D();
  g.userData.muzzle.position.set(0, 0.03, 0.27);
  g.add(g.userData.muzzle);
  return g;
}

// ---------------------------------------------------------------------------
export class Humanoid {
  constructor(outfit, opts = {}) {
    const o = outfit;
    this.outfit = o;
    this.bones = [];
    BONES.forEach(([name, parent, p]) => {
      const bn = new THREE.Bone();
      bn.name = name;
      bn.position.set(...p);
      if (parent >= 0) this.bones[parent].add(bn);
      this.bones.push(bn);
    });
    this.b = Object.fromEntries(BONES.map((bb, i) => [bb[0], this.bones[i]]));
    const geo = buildBody(o);
    this.mesh = new THREE.SkinnedMesh(geo, humanMaterial());
    this.mesh.add(this.bones[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = true;
    this.root = new THREE.Group();
    this.root.add(this.mesh);
    const sc = o.scale || 1;
    this.mesh.scale.setScalar(sc);

    if (opts.pistol) {
      this.pistol = makePistol();
      // bone-local: the hand bone points down (-Y); barrel follows the arm
      this.pistol.rotation.set(Math.PI / 2, 0, 0);
      this.pistol.position.set(0.0, -0.085, 0.025);
      this.b.handR.add(this.pistol);
      this.pistol.visible = false;
    }
    this.phase = Math.random() * 6.28;
    this.t = Math.random() * 10;
    this.cur = {};
    for (const n of Object.keys(this.b)) this.cur[n] = new THREE.Vector3();
    this.hipY = 0;
    this.state = { speed: 0, aim: 0, aimPitch: 0, crouch: 0, air: 0, sit: 0, dead: 0, reload: 0, recoil: 0, swim: 0, flee: 0, talk: 0, hit: 0 };
  }

  // pose targets
  update(dt, st = this.state) {
    this.t += dt;
    const sp = st.speed;
    const run = Math.min(1, Math.max(0, (sp - 2.2) / 3));
    const walkAmt = Math.min(1, sp / 1.2);
    const freq = sp < 0.1 ? 0 : 1.6 + sp * 0.62 - run * 0.4;
    this.phase += dt * freq * Math.PI;
    const p = this.phase;
    const T = {};
    const set = (n, x = 0, y = 0, z = 0) => { T[n] = [x, y, z]; };
    for (const n of Object.keys(this.b)) set(n);
    const legA = (0.42 + run * 0.38) * walkAmt;
    const kneeA = (0.55 + run * 0.9) * walkAmt;
    const armA = (0.32 + run * 0.4) * walkAmt;
    const sL = Math.sin(p), cL = Math.cos(p);
    // legs
    T.thighL[0] = -sL * legA; T.thighR[0] = sL * legA;
    T.shinL[0] = 0.08 + kneeA * Math.max(0, cL) + run * 0.3 * walkAmt;
    T.shinR[0] = 0.08 + kneeA * Math.max(0, -cL) + run * 0.3 * walkAmt;
    T.footL[0] = -T.thighL[0] * 0.3 - T.shinL[0] * 0.4 + 0.1 * walkAmt;
    T.footR[0] = -T.thighR[0] * 0.3 - T.shinR[0] * 0.4 + 0.1 * walkAmt;
    // arms
    T.upperArmL[0] = sL * armA; T.upperArmR[0] = -sL * armA;
    T.upperArmL[2] = 0.07 + run * 0.1; T.upperArmR[2] = -0.07 - run * 0.1;
    T.foreArmL[0] = -0.18 - run * 1.1 - walkAmt * 0.1 - Math.max(0, -sL) * 0.2 * walkAmt;
    T.foreArmR[0] = -0.18 - run * 1.1 - walkAmt * 0.1 - Math.max(0, sL) * 0.2 * walkAmt;
    // torso
    const breath = Math.sin(this.t * 1.7) * 0.015;
    T.spine[0] = run * 0.12 + breath; T.chest[0] = breath + run * 0.05;
    T.hips[1] = sL * 0.07 * walkAmt; T.chest[1] = -sL * 0.1 * walkAmt;
    T.head[0] = -run * 0.1;
    let hipY = -Math.abs(Math.cos(p)) * 0.035 * walkAmt - run * 0.04 + Math.abs(Math.sin(p)) * 0.0 ;
    // idle weight shift
    if (sp < 0.1) {
      T.hips[2] = Math.sin(this.t * 0.5) * 0.02;
      T.head[1] = Math.sin(this.t * 0.3) * 0.15;
    }
    // talking gesture
    if (st.talk > 0) {
      T.upperArmR[0] = -0.5 - Math.sin(this.t * 2.3) * 0.15; T.foreArmR[0] = -0.9; T.upperArmR[2] = -0.25;
      T.head[0] = Math.sin(this.t * 3.1) * 0.05;
    }
    // crouch
    if (st.crouch > 0) {
      const c = st.crouch;
      hipY -= 0.38 * c;
      T.thighL[0] += -1.25 * c; T.thighR[0] += -1.0 * c;
      T.shinL[0] += 1.9 * c; T.shinR[0] += 1.7 * c;
      T.footL[0] += -0.6 * c; T.footR[0] += -0.7 * c;
      T.spine[0] += 0.35 * c;
    }
    // aiming (pistol, two-handed)
    if (st.aim > 0) {
      const a = st.aim, pit = st.aimPitch || 0;
      const blend = (n, x, y, z) => { T[n][0] += (x - T[n][0]) * a; T[n][1] += (y - T[n][1]) * a; T[n][2] += (z - T[n][2]) * a; };
      blend('upperArmR', -1.5 - pit, 0.0, -0.15);
      blend('foreArmR', -0.05, 0, 0);
      blend('handR', 0, 0, 0);
      blend('upperArmL', -1.3 - pit, 0, -0.62);
      blend('foreArmL', -0.55, 0, 0);
      blend('chest', T.chest[0] + pit * 0.3, 0.25, 0);
      blend('head', pit * 0.4, -0.2, 0);
      blend('spine', T.spine[0], 0.1, 0);
      T.upperArmR[0] -= st.recoil * 0.35;
      T.foreArmR[0] -= st.recoil * 0.25;
    }
    if (st.reload > 0) {
      const r = Math.sin(Math.min(1, st.reload) * Math.PI);
      T.upperArmR[0] = -0.8; T.foreArmR[0] = -1.2; T.upperArmR[2] = -0.1;
      T.upperArmL[0] = -0.5 - r * 0.3; T.foreArmL[0] = -1.4 + r * 0.6; T.upperArmL[2] = -0.4;
      T.head[0] = 0.3;
    }
    // airborne
    if (st.air > 0) {
      T.thighL[0] = -0.6; T.thighR[0] = -0.1; T.shinL[0] = 0.9; T.shinR[0] = 0.5;
      T.upperArmL[2] = 0.5; T.upperArmR[2] = -0.5;
    }
    // driving
    if (st.sit > 0) {
      hipY = -0.42;
      T.thighL[0] = T.thighR[0] = -1.45; T.shinL[0] = T.shinR[0] = 1.35; T.footL[0] = T.footR[0] = -0.1;
      T.upperArmL[0] = T.upperArmR[0] = -0.95; T.foreArmL[0] = T.foreArmR[0] = -0.55;
      T.upperArmL[2] = -0.15; T.upperArmR[2] = 0.15;
      T.spine[0] = -0.1; T.chest[0] = 0; T.hips[1] = 0; T.chest[1] = 0;
      T.head[1] = (st.steer || 0) * -0.3;
    }
    // swimming
    if (st.swim > 0) {
      const s = this.t * 3;
      T.upperArmL[0] = -1.6 + Math.sin(s) * 1.4; T.upperArmR[0] = -1.6 - Math.sin(s) * 1.4;
      T.thighL[0] = Math.sin(s * 2) * 0.3; T.thighR[0] = -Math.sin(s * 2) * 0.3;
      T.head[0] = -0.7;
    }
    // hands up when fleeing / scared
    if (st.flee > 0 && sp < 0.5) {
      T.upperArmL[0] = T.upperArmR[0] = -2.6; T.upperArmL[2] = 0.4; T.upperArmR[2] = -0.4;
      T.foreArmL[0] = T.foreArmR[0] = -0.5;
    }
    // hit flinch
    if (st.hit > 0) { T.spine[0] -= st.hit * 0.4; T.head[0] -= st.hit * 0.3; }

    // dead: ragdoll-ish slump
    if (st.dead > 0) {
      const d = Math.min(1, st.dead);
      for (const n of ['upperArmL', 'upperArmR']) T[n] = [-0.3 * d, 0, (n.endsWith('L') ? 1.2 : -1.2) * d];
      T.thighL = [-0.3 * d, 0, 0.1]; T.thighR = [0.1 * d, 0, -0.1]; T.shinL = [0.6 * d, 0, 0]; T.shinR = [0.2, 0, 0];
      T.head = [0, 0.6 * d, 0];
    }

    // apply with smoothing
    const k = Math.min(1, dt * (st.dead > 0 ? 6 : 14));
    for (const n in T) {
      const c = this.cur[n], t = T[n];
      c.x += (t[0] - c.x) * k; c.y += (t[1] - c.y) * k; c.z += (t[2] - c.z) * k;
      this.b[n].rotation.set(c.x, c.y, c.z);
    }
    this.hipY += (hipY - this.hipY) * k;
    this.b.hips.position.y = 0.98 + this.hipY;
    if (this.pistol) this.pistol.visible = !!st.armed && st.sit <= 0;
  }

  dispose() {
    this.mesh.geometry.dispose();
  }
}

export { BI, JOINT };
