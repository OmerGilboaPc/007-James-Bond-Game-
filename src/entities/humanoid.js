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
  constructor() { this.pos = []; this.nor = []; this.col = []; this.rm = []; this.si = []; this.sw = []; this.idx = []; this.n = 0; }
  // bone: name | index | fn(x,y,z) -> [boneA, boneB, weightB]  (two-bone soft skinning)
  add(geo, bone, color, rough = 0.8, metal = 0, matrix = null) {
    const g = geo;
    if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position, nn = g.attributes.normal;
    const c = new THREE.Color(color);
    const fixed = typeof bone === 'function' ? -1 : (typeof bone === 'string' ? BI[bone] : bone);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      this.pos.push(x, y, z);
      this.nor.push(nn.getX(i), nn.getY(i), nn.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.rm.push(rough, metal);
      if (fixed >= 0) { this.si.push(fixed, 0, 0, 0); this.sw.push(1, 0, 0, 0); }
      else {
        const [b0, b1, w] = bone(x, y, z);
        this.si.push(BI[b0], BI[b1], 0, 0); this.sw.push(1 - w, w, 0, 0);
      }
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
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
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

// Smooth body-of-revolution from a [y, radius] profile (bottom → top). Profile
// points are spline-interpolated so silhouettes read as cloth, not primitives.
function lathe(profile, seg = 18, closeBottom = true, closeTop = true) {
  const curve = new THREE.SplineCurve(profile.map(([y, r]) => new THREE.Vector2(r, y)));
  const pts = curve.getPoints(Math.max(8, profile.length * 4));
  if (closeBottom) pts.unshift(new THREE.Vector2(0.0001, pts[0].y - 0.002));
  if (closeTop) pts.push(new THREE.Vector2(0.0001, pts[pts.length - 1].y + 0.002));
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return g;
}

// soft blend between two bones across a joint at height j (width w)
const joint = (lower, upper, j, w) => (x, y) => {
  const t = THREE.MathUtils.smoothstep(y, j - w, j + w);
  return t <= 0 ? [lower, lower, 0] : t >= 1 ? [upper, upper, 0] : [lower, upper, t];
};

function buildBody(o) {
  const b = new PartBuilder();
  const jr = o.jacketRough ?? 0.75;
  const fem = !!(o.dress || o.longHair);
  const suit = o === OUTFITS.agent || o.tie !== o.shirt;
  const shoulderX = fem ? 0.165 : 0.185;

  // --- legs: one continuous tapered tube per leg, soft knee
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const bare = o.dress;
    const legCol = bare ? o.skin : o.trousers;
    const prof = bare
      ? [[0.07, 0.034], [0.16, 0.036], [0.3, 0.05], [0.42, 0.045], [0.5, 0.044], [0.62, 0.058], [0.8, 0.072], [0.97, 0.08]]
      : [[0.06, 0.055], [0.12, 0.054], [0.28, 0.058], [0.4, 0.06], [0.5, 0.062], [0.62, 0.072], [0.78, 0.084], [0.97, 0.092]];
    const leg = lathe(prof, 16, true, false);
    leg.applyMatrix4(S(1, 1, 1.04));
    const fn = joint('shin' + side, 'thigh' + side, 0.5, 0.05);
    b.add(leg, (x, y, z) => (y > 0.9 ? ['thigh' + side, 'hips', THREE.MathUtils.smoothstep(y, 0.9, 0.99) * 0.6] : fn(x, y, z)), legCol, bare ? 0.55 : 0.82, 0, T(sx * 0.095, 0, 0));
    // shoe: rounded toe, heel, sole
    const shoe = lathe([[0, 0.0], [0.02, 0.045], [0.06, 0.05], [0.09, 0.04]], 14, false, true);
    shoe.applyMatrix4(S(0.95, 1, 2.3));
    b.add(shoe, 'foot' + side, o.shoes, 0.22, 0.05, T(sx * 0.095, 0.012, 0.055));
    b.add(new THREE.BoxGeometry(0.1, 0.022, 0.27), 'foot' + side, 0x0a0806, 0.7, 0, T(sx * 0.095, 0.011, 0.055));
  }

  // --- pelvis / torso as one shaped volume with soft waist and neck
  const torsoProf = fem
    ? [[0.84, 0.11], [0.92, 0.158], [1.0, 0.165], [1.1, 0.135], [1.2, 0.14], [1.3, 0.16], [1.4, 0.158], [1.46, 0.13], [1.5, 0.07]]
    : [[0.84, 0.12], [0.92, 0.158], [1.0, 0.162], [1.1, 0.152], [1.2, 0.165], [1.32, 0.19], [1.42, 0.195], [1.47, 0.16], [1.51, 0.075]];
  const torso = lathe(torsoProf, 22);
  torso.applyMatrix4(S(1.06, 1, 0.66));
  const torsoBone = (x, y) => {
    if (y < 1.04) { const t = THREE.MathUtils.smoothstep(y, 0.96, 1.08); return ['hips', 'spine', t]; }
    if (y < 1.3) { const t = THREE.MathUtils.smoothstep(y, 1.14, 1.26); return ['spine', 'chest', t]; }
    return ['chest', 'chest', 0];
  };
  // trousers below the belt, jacket above
  b.add(torso, (x, y, z) => torsoBone(x, y, z), o.jacket, jr, 0);
  if (!o.dress) {
    const pelvis = lathe([[0.83, 0.118], [0.9, 0.158], [0.99, 0.163]], 20);
    pelvis.applyMatrix4(S(1.075, 1, 0.68));
    b.add(pelvis, 'hips', o.trousers, 0.82, 0);
  } else {
    const skirt = lathe([[0.42, 0.3], [0.55, 0.26], [0.75, 0.2], [0.92, 0.165], [1.0, 0.16]], 24, true, false);
    skirt.applyMatrix4(S(1.0, 1, 0.8));
    b.add(skirt, 'hips', o.jacket, 0.55, 0);
  }
  if (suit) {
    // jacket skirt flaring over the hips, shirt front, tie, lapels, pocket square
    const hem = lathe([[0.84, 0.178], [0.92, 0.172], [1.0, 0.166], [1.06, 0.158]], 22, false, false);
    hem.applyMatrix4(S(1.07, 1, 0.72));
    b.add(hem, (x, y) => ['hips', 'spine', THREE.MathUtils.smoothstep(y, 0.96, 1.06)], o.jacket, jr, 0);
    const shirtV = new THREE.BufferGeometry();
    shirtV.setAttribute('position', new THREE.Float32BufferAttribute([-0.055, 1.47, 0, 0.055, 1.47, 0, 0, 1.24, 0], 3));
    shirtV.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0.2, 1, 0, 0.2, 1, 0, 0.2, 1], 3));
    b.add(shirtV, 'chest', o.shirt, 0.6, 0, M(T(0, 0, 0.131), RX(-0.1)));
    b.add(new THREE.BoxGeometry(0.032, 0.21, 0.01), 'chest', o.tie, 0.35, 0, M(T(0, 1.355, 0.134), RX(-0.1)));
    b.add(new THREE.BoxGeometry(0.03, 0.025, 0.014), 'chest', o.tie, 0.35, 0, T(0, 1.462, 0.124));
    for (const sx of [1, -1]) {
      b.add(new THREE.BoxGeometry(0.055, 0.25, 0.012), 'chest', o.lapel, 0.3, 0, M(T(sx * 0.062, 1.355, 0.132), RZ(sx * 0.32), RX(-0.1)));
    }
    b.add(new THREE.BoxGeometry(0.05, 0.018, 0.008), 'chest', o.shirt, 0.6, 0, T(0.1, 1.38, 0.128));
    // buttons
    b.add(sphere(0.008, 6, 4), 'spine', 0x050505, 0.3, 0.2, T(0, 1.15, 0.104));
  } else if (!fem) {
    b.add(new THREE.CylinderGeometry(0.162, 0.162, 0.035, 20).applyMatrix4(S(1.07, 1, 0.68)), 'hips', 0x111111, 0.4, 0.2, T(0, 0.985, 0));
  }

  // --- shoulders (jacket caps) and arms with soft elbows
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const ax = sx * 0.19;
    const bare = o.dress;
    const armCol = bare ? o.skin : o.jacket;
    b.add(sphere(0.066, 16, 12), 'chest', o.jacket, jr, 0, M(T(sx * (shoulderX - 0.01), 1.44, 0), S(1.05, 0.68, 0.95)));
    const prof = bare
      ? [[0.92, 0.032], [1.0, 0.037], [1.1, 0.04], [1.16, 0.038], [1.26, 0.045], [1.38, 0.05], [1.47, 0.05]]
      : [[0.905, 0.047], [0.95, 0.046], [1.05, 0.05], [1.16, 0.052], [1.28, 0.058], [1.38, 0.062], [1.47, 0.062]];
    const arm = lathe(prof, 14);
    b.add(arm, joint('foreArm' + side, 'upperArm' + side, 1.16, 0.04), armCol, bare ? 0.55 : jr, 0, T(ax, 0, 0));
    if (!bare && o.shirt !== o.jacket) {
      b.add(new THREE.CylinderGeometry(0.041, 0.043, 0.028, 12, 1, true), 'foreArm' + side, o.shirt, 0.6, 0, T(ax, 0.9, 0));
    }
    // hand: palm, fingers, thumb
    b.add(sphere(0.045, 12, 8), 'hand' + side, o.skin, 0.5, 0, M(T(ax, 0.845, 0.0), S(0.6, 1.25, 0.95)));
    b.add(capsule(0.02, 0.05, 8), 'hand' + side, o.skin, 0.5, 0, M(T(ax, 0.79, 0.005), S(0.95, 1, 1.9)));
    b.add(capsule(0.012, 0.035, 6), 'hand' + side, o.skin, 0.5, 0, M(T(ax - sx * 0.002, 0.845, 0.035), RX(0.5)));
  }

  // --- neck, head, face
  const neck = lathe([[1.47, 0.056], [1.55, 0.05], [1.62, 0.052]], 14);
  b.add(neck, joint('neck', 'head', 1.6, 0.03), o.skin, 0.55, 0);
  if (suit || (!fem && o.shirt !== o.jacket)) {
    const collar = lathe([[1.49, 0.07], [1.535, 0.064]], 16, false, false);
    b.add(collar, 'neck', o.shirt, 0.6, 0, M(T(0, 0, 0.005), S(1, 1, 0.95)));
  }
  const hy = 1.71;
  const skin = o.skin;
  // cranium + face mass + jaw
  b.add(sphere(0.1, 22, 18), 'head', skin, 0.5, 0, M(T(0, hy + 0.01, -0.005), S(0.86, 1.06, 1.02)));
  b.add(sphere(0.082, 18, 14), 'head', skin, 0.5, 0, M(T(0, hy - 0.045, 0.022), S(fem ? 0.86 : 0.94, 0.95, 0.94)));
  b.add(sphere(0.04, 12, 8), 'head', skin, 0.5, 0, M(T(0, hy - 0.098, 0.05), S(fem ? 0.9 : 1.15, 0.7, 0.9)));
  // brow ridge, cheekbones, nose, lips, ears
  b.add(capsule(0.016, 0.07, 8), 'head', skin, 0.5, 0, M(T(0, hy + 0.028, 0.083), RZ(Math.PI / 2), S(1, 1, 0.7)));
  for (const sx of [1, -1]) b.add(sphere(0.026, 10, 8), 'head', skin, 0.5, 0, T(sx * 0.045, hy - 0.022, 0.07));
  const nose = new THREE.ConeGeometry(0.019, 0.055, 4, 1);
  b.add(nose, 'head', skin, 0.45, 0, M(T(0, hy - 0.012, 0.099), RX(0.32), RY(Math.PI / 4), S(0.9, 1, 0.75)));
  b.add(sphere(0.013, 8, 6), 'head', skin, 0.45, 0, M(T(0, hy - 0.038, 0.105), S(1.3, 0.8, 1)));
  b.add(capsule(0.008, 0.028, 6), 'head', fem ? 0x9a3a3a : 0x8a5048, 0.45, 0, M(T(0, hy - 0.065, 0.094), RZ(Math.PI / 2)));
  for (const sx of [1, -1]) {
    b.add(sphere(0.024, 10, 8), 'head', skin, 0.55, 0, M(T(sx * 0.088, hy - 0.005, 0.0), S(0.45, 1, 0.75)));
    // eyes: socket shadow, iris; brows
    b.add(sphere(0.016, 10, 8), 'head', 0xd8d0c8, 0.15, 0, M(T(sx * 0.033, hy + 0.008, 0.08), S(1.1, 0.75, 0.6)));
    b.add(sphere(0.0075, 8, 6), 'head', 0x1a120c, 0.1, 0, T(sx * 0.033, hy + 0.008, 0.088));
    b.add(new THREE.BoxGeometry(0.036, 0.008, 0.012), 'head', o.hair, 0.8, 0, M(T(sx * 0.036, hy + 0.034, 0.091), RZ(sx * -0.12)));
  }
  // hair: volume cap swept back, side part
  const hairCap = new THREE.SphereGeometry(0.108, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
  b.add(hairCap, 'head', o.hair, 0.65, 0, M(T(0, hy + 0.018, -0.01), S(0.92, 1.0, 1.06), RX(-0.32)));
  b.add(sphere(0.06, 12, 8), 'head', o.hair, 0.65, 0, M(T(0.02, hy + 0.085, 0.045), S(1.4, 0.55, 0.9)));
  if (!o.longHair) b.add(sphere(0.098, 16, 10), 'head', o.hair, 0.7, 0, M(T(0, hy - 0.015, -0.035), S(0.93, 0.9, 0.8)));
  if (o.longHair) {
    const hairBack = lathe([[-0.2, 0.07], [-0.12, 0.1], [-0.02, 0.108], [0.08, 0.1]], 18, true, false);
    b.add(hairBack, 'head', o.hair, 0.6, 0, M(T(0, hy, -0.025), S(1.05, 1, 0.85)));
  }
  if (o.glasses) {
    for (const sx of [1, -1]) b.add(new THREE.BoxGeometry(0.05, 0.03, 0.008), 'head', 0x050505, 0.05, 0.3, T(sx * 0.034, hy + 0.008, 0.1));
    b.add(new THREE.BoxGeometry(0.17, 0.006, 0.006), 'head', 0x111111, 0.2, 0.8, T(0, hy + 0.022, 0.1));
  }
  if (o.hat) {
    b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.01, 22), 'head', 0xe8dcb8, 0.8, 0, T(0, hy + 0.075, 0));
    b.add(new THREE.CylinderGeometry(0.1, 0.112, 0.09, 18), 'head', 0xe8dcb8, 0.8, 0, T(0, hy + 0.115, 0));
    b.add(new THREE.CylinderGeometry(0.113, 0.113, 0.02, 18), 'head', 0x3a2a1a, 0.8, 0, T(0, hy + 0.085, 0));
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
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float rim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 3.0); totalEmissiveRadiance += diffuseColor.rgb * rim * 0.025 * vRM.x; }');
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
