import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBuilder } from '../core/geo.js';
import { collision } from '../core/collision.js';
import { heightAt, roads, WORLD } from '../world/layout.js';
import { mulberry32 } from '../core/noise.js';

const R = mulberry32(555);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------
// Procedural grand tourer geometry (length along +z after build)
// ---------------------------------------------------------------------------
let CAR_GEO = null;
export function carGeometries() {
  if (CAR_GEO) return CAR_GEO;
  const WB = 1.42; // half wheelbase
  const WR = 0.36; // wheel radius
  // --- body side profile (x = length, y = height)
  const s = new THREE.Shape();
  const arc = (cx, from, to, r, cy) => {
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI - (i / 12) * Math.PI;
      s.lineTo(cx + Math.cos(a) * r * (from < to ? 1 : -1) * -1 * -1, cy + Math.sin(a) * r);
    }
  };
  s.moveTo(-2.24, 0.3);
  s.lineTo(-WB - 0.47, 0.3);
  // rear arch
  for (let i = 0; i <= 14; i++) { const a = Math.PI - (i / 14) * Math.PI; s.lineTo(-WB + Math.cos(a) * 0.47, 0.32 + Math.sin(a) * 0.47); }
  s.lineTo(WB - 0.47, 0.3);
  for (let i = 0; i <= 14; i++) { const a = Math.PI - (i / 14) * Math.PI; s.lineTo(WB + Math.cos(a) * 0.47, 0.32 + Math.sin(a) * 0.47); }
  s.lineTo(2.22, 0.3);
  s.quadraticCurveTo(2.38, 0.34, 2.36, 0.52);
  s.quadraticCurveTo(2.34, 0.7, 2.12, 0.74);
  s.quadraticCurveTo(1.4, 0.86, 0.62, 0.98);
  s.lineTo(-1.5, 1.0);
  s.quadraticCurveTo(-2.05, 0.99, -2.22, 0.88);
  s.quadraticCurveTo(-2.36, 0.72, -2.3, 0.45);
  s.lineTo(-2.24, 0.3);
  void arc;
  const W = 1.62;
  let body = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.16, bevelSegments: 5, curveSegments: 16 });
  body.translate(0, 0, -W / 2);
  shapeCar(body, 0.98, 0.18);
  // --- greenhouse
  const c = new THREE.Shape();
  c.moveTo(0.7, 0.96);
  c.quadraticCurveTo(0.2, 1.22, -0.15, 1.3);
  c.quadraticCurveTo(-0.6, 1.34, -0.95, 1.28);
  c.quadraticCurveTo(-1.55, 1.1, -1.85, 0.98);
  c.lineTo(0.7, 0.96);
  const CW = 1.2;
  let cabin = new THREE.ExtrudeGeometry(c, { depth: CW, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.1, bevelSegments: 4, curveSegments: 14 });
  cabin.translate(0, 0, -CW / 2);
  shapeCar(cabin, 0.96, 0.55);

  // --- details (dark trim, chrome, lights)
  const dark = new MeshBuilder();
  const m = new THREE.Matrix4();
  dark.geometry(new THREE.BoxGeometry(0.12, 0.2, 0.9).translate(2.38, 0.5, 0), m); // grille
  dark.geometry(new THREE.BoxGeometry(4.5, 0.08, 1.7).translate(0, 0.3, 0), m); // underbody
  dark.geometry(new THREE.BoxGeometry(0.1, 0.12, 1.4).translate(-2.36, 0.4, 0), m); // diffuser
  // side mirrors
  for (const sz of [-1, 1]) dark.geometry(new THREE.BoxGeometry(0.18, 0.1, 0.22).translate(0.55, 1.05, sz * 0.98), m);
  const chrome = new MeshBuilder();
  chrome.geometry(new THREE.BoxGeometry(0.06, 0.03, 0.9).translate(2.41, 0.6, 0), m);
  chrome.geometry(new THREE.BoxGeometry(0.06, 0.03, 0.9).translate(2.41, 0.42, 0), m);
  for (const sz of [-0.35, 0.35]) chrome.geometry(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 10).rotateZ(Math.PI / 2).translate(-2.38, 0.36, sz), m);
  const headL = new MeshBuilder();
  for (const sz of [-1, 1]) headL.geometry(new THREE.SphereGeometry(0.15, 14, 10).scale(0.6, 0.55, 1.4).translate(2.22, 0.7, sz * 0.62), m);
  const tailL = new MeshBuilder();
  for (const sz of [-1, 1]) tailL.geometry(new THREE.BoxGeometry(0.06, 0.07, 0.48).translate(-2.33, 0.78, sz * 0.55), m);

  // --- wheel
  const tire = new THREE.CylinderGeometry(WR, WR, 0.27, 28, 1).rotateZ(Math.PI / 2);
  const rimB = new MeshBuilder();
  rimB.geometry(new THREE.CylinderGeometry(0.25, 0.25, 0.2, 24).rotateZ(Math.PI / 2).translate(0.045, 0, 0), m);
  for (let i = 0; i < 5; i++) {
    const g = new THREE.BoxGeometry(0.05, 0.22, 0.06).translate(0, 0.11, 0).rotateX((i / 5) * Math.PI * 2).translate(0.15, 0, 0);
    rimB.geometry(g, m);
  }
  rimB.geometry(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 10).rotateZ(Math.PI / 2).translate(0.16, 0, 0), m);
  const rim = rimB.build();
  const brake = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 20).rotateZ(Math.PI / 2);

  const toZ = (g) => { g.rotateY(-Math.PI / 2); return g; };
  CAR_GEO = {
    body: toZ(body), cabin: toZ(cabin), dark: toZ(dark.build()), chrome: toZ(chrome.build()),
    headL: toZ(headL.build()), tailL: toZ(tailL.build()),
    tire: tire.rotateY(0), rim, brake,
    wheelPos: [[-0.86, WR, WB], [0.86, WR, WB], [-0.86, WR, -WB], [0.86, WR, -WB]],
    WR,
  };
  return CAR_GEO;
}

function shapeCar(g, belt, tumble) {
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let k = 1;
    k *= 1 - smooth(1.5, 2.45, Math.abs(x)) * 0.16; // plan taper at the ends
    k *= 1 - Math.max(0, y - belt) * tumble; // tumblehome
    k *= 1 + 0.04 * Math.exp(-((Math.abs(x) - 1.42) ** 2) * 6) * (y < 0.9 ? 1 : 0); // fender flare
    p.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------
export function paintMaterial(color) {
  return new THREE.MeshPhysicalMaterial({ color, metalness: 0.65, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.04 });
}
const SHARED = {};
function shared() {
  if (SHARED.glass) return SHARED;
  SHARED.glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0f12, metalness: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 });
  SHARED.dark = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.6, metalness: 0.2 });
  SHARED.chrome = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.12, metalness: 1 });
  SHARED.tire = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92 });
  SHARED.rim = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, roughness: 0.22, metalness: 1 });
  SHARED.brake = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.4, metalness: 0.9 });
  SHARED.head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 0.2, roughness: 0.05 });
  SHARED.tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.2 });
  return SHARED;
}

export const CAR_COLORS = [0xb7bcc0, 0x101214, 0x7a0f14, 0x123a5e, 0xe8e6e0, 0x1f3d2c, 0x8a8f94, 0x2a2a30, 0xc49a4a, 0x5a1a2e];

// ---------------------------------------------------------------------------
// Drivable car
// ---------------------------------------------------------------------------
export class Car {
  constructor(scene, color = 0xb7bcc0, opts = {}) {
    const G = carGeometries();
    const S = shared();
    this.scene = scene;
    this.color = color;
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // pitch/roll
    this.root.add(this.body);
    this.paint = paintMaterial(color);
    this.headMat = S.head.clone();
    this.tailMat = S.tail.clone();
    const parts = [[G.body, this.paint], [G.cabin, S.glass], [G.dark, S.dark], [G.chrome, S.chrome], [G.headL, this.headMat], [G.tailL, this.tailMat]];
    for (const [g, m] of parts) {
      const me = new THREE.Mesh(g, m);
      me.castShadow = true; me.receiveShadow = true;
      this.body.add(me);
    }
    this.wheels = [];
    G.wheelPos.forEach(([x, y, z], i) => {
      const steer = new THREE.Group();
      steer.position.set(x, y, z);
      const spin = new THREE.Group();
      const side = x < 0 ? -1 : 1;
      const t = new THREE.Mesh(G.tire, S.tire); t.castShadow = true;
      const r = new THREE.Mesh(G.rim, S.rim); r.scale.x = side;
      const b = new THREE.Mesh(G.brake, S.brake); b.position.x = -side * 0.06;
      spin.add(t, r);
      steer.add(spin, b);
      this.root.add(steer);
      this.wheels.push({ steer, spin, front: z > 0, side });
    });
    // headlights (only for hero cars)
    this.lights = [];
    if (opts.lights) {
      for (const sx of [-0.62, 0.62]) {
        const sl = new THREE.SpotLight(0xfff0d8, 0, 70, 0.45, 0.5, 1.6);
        sl.position.set(sx, 0.7, 2.2);
        sl.target.position.set(sx * 1.5, -0.5, 14);
        this.body.add(sl, sl.target);
        this.lights.push(sl);
      }
    }
    scene.add(this.root);

    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.vel = new THREE.Vector2();
    this.vy = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.speed = 0;
    this.rpm = 0;
    this.gear = 1;
    this.pitch = 0; this.roll = 0;
    this.visPitch = 0; this.visRoll = 0;
    this.wheelRot = 0;
    this.airborne = false;
    this.slip = 0;
    this.health = 100;
    this.driver = null;
    this.lastImpact = 0;
    this.brakeOn = false;
  }

  place(x, z, heading) {
    this.pos.set(x, collision.groundAt(x, z, 50), z);
    this.heading = heading;
    this.vel.set(0, 0);
    this.sync();
  }

  get forward() { return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); }

  update(dt, input, night) {
    const h = this.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    let vF = this.vel.x * fx + this.vel.y * fz;
    let vS = this.vel.x * rx + this.vel.y * rz;
    const thr = input ? input.throttle : 0;
    const brk = input ? input.brake : 0;
    const hb = input ? input.handbrake : 0;
    const st = input ? input.steer : 0;
    const grounded = !this.airborne;
    let acc = 0;
    if (grounded) {
      const maxV = 72;
      if (thr > 0) acc += thr * (vF < 0 ? 16 : 13.5 * (1 - Math.min(1, vF / maxV)) + 1.5);
      if (brk > 0) {
        if (vF > 0.5) acc -= brk * 16;
        else acc -= brk * (vF > -14 ? 7 : 0);
      }
      if (hb) acc -= Math.sign(vF) * 6;
      acc -= vF * Math.abs(vF) * 0.0019 + vF * 0.08; // drag + rolling
      if (!thr && !brk && Math.abs(vF) < 0.6) vF *= 0.9;
    }
    vF += acc * dt;
    // steering
    const maxSteer = 0.62 / (1 + Math.abs(vF) * 0.045);
    this.steer += (st * maxSteer - this.steer) * Math.min(1, dt * 6);
    // lateral grip
    const grip = grounded ? (hb ? 1.2 : 7.5 - Math.min(3, Math.abs(vF) * 0.03)) : 0.2;
    const slipBefore = Math.abs(vS);
    vS *= Math.exp(-grip * dt);
    this.slip = grounded ? Math.min(1, slipBefore / 6 + (hb && Math.abs(vF) > 5 ? 0.5 : 0)) : 0;
    // yaw
    const yawTarget = grounded ? (vF * Math.tan(this.steer)) / 2.84 * (hb ? 1.45 : 1) : this.yawRate;
    this.yawRate += (yawTarget - this.yawRate) * Math.min(1, dt * (hb ? 5 : 9));
    this.heading += this.yawRate * dt;
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = Math.cos(this.heading), nrz = -Math.sin(this.heading);
    this.vel.set(nfx * vF + nrx * vS, nfz * vF + nrz * vS);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;

    // world bounds
    const lim = WORLD.half - 25;
    if (Math.abs(this.pos.x) > lim) { this.pos.x = Math.sign(this.pos.x) * lim; this.vel.x *= -0.3; }
    if (Math.abs(this.pos.z) > lim) { this.pos.z = Math.sign(this.pos.z) * lim; this.vel.y *= -0.3; }

    // collisions (3 circles along the car)
    let impact = 0;
    for (const off of [1.55, 0, -1.55]) {
      const c = new THREE.Vector3(this.pos.x + nfx * off, 0, this.pos.z + nfz * off);
      const before = c.clone();
      const res = collision.resolveCircle(c, 1.0, this.pos.y, 1.3, 0.45);
      if (res.hit) {
        const dx = c.x - before.x, dz = c.z - before.z;
        this.pos.x += dx; this.pos.z += dz;
        const vn = this.vel.x * res.nx + this.vel.y * res.nz;
        if (vn < 0) {
          this.vel.x -= res.nx * vn * 1.35; this.vel.y -= res.nz * vn * 1.35;
          this.vel.multiplyScalar(0.82);
          impact = Math.max(impact, -vn);
          this.yawRate += (off > 0 ? 1 : -1) * vn * 0.02 * Math.sign(vS || 1);
        }
      }
    }
    this.lastImpact = impact;
    if (impact > 6) this.health = Math.max(0, this.health - impact * 0.6);

    // ground / suspension
    const pts = [[0.85, 1.45], [-0.85, 1.45], [0.85, -1.45], [-0.85, -1.45]];
    const hs = pts.map(([lx, lz]) => collision.groundAt(this.pos.x + nrx * lx + nfx * lz, this.pos.z + nrz * lx + nfz * lz, this.pos.y + 0.3, 0.7));
    const gh = (hs[0] + hs[1] + hs[2] + hs[3]) / 4;
    const targetPitch = Math.atan2(((hs[0] + hs[1]) - (hs[2] + hs[3])) / 2, 2.9);
    const targetRoll = Math.atan2(((hs[1] + hs[3]) - (hs[0] + hs[2])) / 2, 1.7);
    if (this.pos.y > gh + 0.25 || this.vy > 0.5) {
      this.airborne = true;
      this.vy -= 9.8 * 1.6 * dt;
      this.pos.y += this.vy * dt;
      if (this.pos.y <= gh) { this.pos.y = gh; this.airborne = false; this.landing = Math.min(1, -this.vy / 10); this.vy = 0; }
    } else {
      const prev = this.pos.y;
      this.pos.y += (gh - this.pos.y) * Math.min(1, dt * 18);
      // launch when the ground falls away faster than the car can follow
      const fall = (prev - gh) / Math.max(dt, 1e-3);
      this.vy = (this.pos.y - prev) / Math.max(dt, 1e-3);
      if (fall > 9 && Math.abs(vF) > 18) { this.airborne = true; this.vy = Math.max(this.vy, 0); }
      this.airborne = this.airborne && this.pos.y > gh + 0.05;
      this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 10);
      this.roll += (targetRoll - this.roll) * Math.min(1, dt * 10);
    }
    // water: sink and stop
    if (gh < -0.6 && this.pos.y < -0.3) { this.vel.multiplyScalar(Math.exp(-3 * dt)); this.submerged = true; } else this.submerged = false;

    // visual dynamics
    const longAcc = acc;
    const latAcc = vF * this.yawRate;
    this.visPitch += ((-longAcc * 0.004) - this.visPitch) * Math.min(1, dt * 6);
    this.visRoll += ((latAcc * 0.006) - this.visRoll) * Math.min(1, dt * 5);
    this.speed = vF;
    this.wheelRot += (vF / carGeometries().WR) * dt;
    // gears / rpm for HUD + audio
    const sp = Math.abs(vF);
    const gears = [0, 12, 23, 35, 48, 62, 99];
    let g = 1;
    while (g < 6 && sp > gears[g]) g++;
    this.gear = vF < -0.5 ? -1 : g;
    const lo = gears[g - 1], hi = gears[g];
    const target = 0.18 + 0.82 * ((sp - lo) / (hi - lo)) * (g === 1 ? 1 : 0.75) + (g > 1 ? 0.25 : 0);
    this.rpm += ((thr > 0 && sp < 1 ? 0.45 : target) - this.rpm) * Math.min(1, dt * 8);
    this.brakeOn = brk > 0 && vF > 0.5;
    this.night = night;
    this.sync();
  }

  sync() {
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.heading, 0);
    this.body.rotation.set(-this.pitch + this.visPitch, 0, this.roll + this.visRoll, 'YXZ');
    this.body.position.y = 0.0;
    for (const w of this.wheels) {
      w.spin.rotation.x = this.wheelRot;
      w.steer.rotation.y = w.front ? this.steer : 0;
    }
    this.tailMat.emissiveIntensity = (this.brakeOn ? 6 : 0.8) + (this.night || 0) * 1.5;
    this.headMat.emissiveIntensity = 0.3 + (this.night || 0) * 12;
    for (const l of this.lights) l.intensity = (this.night || 0) * 260;
  }

  seatPosition(out) {
    // driver seat (left side), local
    return out.set(0.38, 0.5, -0.3).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading).add(this.pos);
  }

  doorPosition(out) {
    return out.set(1.6, 0, -0.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading).add(this.pos);
  }
}

// ---------------------------------------------------------------------------
// Instanced fleet: parked cars + AI traffic (lightweight)
// ---------------------------------------------------------------------------
export class Fleet {
  constructor(scene, count) {
    const G = carGeometries();
    const S = shared();
    // merged static geometry with wheels baked in
    const bodyPaint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 });
    const wheelB = new MeshBuilder();
    for (const [x, y, z] of G.wheelPos) {
      const m = new THREE.Matrix4().makeTranslation(x, y, z);
      wheelB.geometry(G.tire, m);
    }
    const rimB = new MeshBuilder();
    for (const [x, y, z] of G.wheelPos) {
      const m = new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeScale(x < 0 ? -1 : 1, 1, 1));
      rimB.geometry(G.rim, m);
    }
    const darkB = new MeshBuilder();
    darkB.geometry(G.dark, new THREE.Matrix4());
    darkB.geometry(wheelB.build(), new THREE.Matrix4());
    const lightsB = new MeshBuilder();
    lightsB.geometry(G.headL, new THREE.Matrix4());
    const tailB = new MeshBuilder();
    tailB.geometry(G.tailL, new THREE.Matrix4());
    this.count = count;
    this.meshes = [
      new THREE.InstancedMesh(G.body, bodyPaint, count),
      new THREE.InstancedMesh(G.cabin, S.glass, count),
      new THREE.InstancedMesh(darkB.build(), S.dark, count),
      new THREE.InstancedMesh(rimB.build(), S.rim, count),
      new THREE.InstancedMesh(lightsB.build(), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2dd, emissiveIntensity: 0.2 }), count),
      new THREE.InstancedMesh(tailB.build(), new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a10, emissiveIntensity: 0.8 }), count),
    ];
    this.headMat = this.meshes[4].material;
    this.tailMat = this.meshes[5].material;
    for (const m of this.meshes) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
    this.cars = [];
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.one = new THREE.Vector3(1, 1, 1);
  }

  add(car) {
    const i = this.cars.length;
    if (i >= this.count) return null;
    car.index = i;
    this.cars.push(car);
    this.meshes[0].setColorAt(i, new THREE.Color(car.color));
    this.meshes[0].instanceColor.needsUpdate = true;
    this.write(car);
    return car;
  }

  write(car) {
    this.q.setFromEuler(new THREE.Euler(car.pitch || 0, car.heading, 0, 'YXZ'));
    this.m4.compose(new THREE.Vector3(car.x, car.y, car.z), this.q, car.hidden ? new THREE.Vector3(0, 0, 0) : this.one);
    for (const m of this.meshes) m.setMatrixAt(car.index, this.m4);
  }

  commit() { for (const m of this.meshes) m.instanceMatrix.needsUpdate = true; }

  setNight(n) {
    this.headMat.emissiveIntensity = 0.2 + n * 10;
    this.tailMat.emissiveIntensity = 0.8 + n * 3;
  }
}

// Traffic AI following road polylines in lanes (right-hand traffic)
export class Traffic {
  constructor(fleet, n) {
    this.fleet = fleet;
    this.cars = [];
    const usable = roads.filter((r) => r.type !== 'mountain' || R() < 0.5);
    for (let i = 0; i < n; i++) {
      const road = usable[Math.floor(R() * usable.length)];
      const dir = R() < 0.5 ? 1 : -1;
      const seg = Math.floor(R() * (road.pts.length - 1));
      const car = { road, dir, seg, t: R(), speed: 0, target: 9 + R() * 6, color: CAR_COLORS[Math.floor(R() * CAR_COLORS.length)], x: 0, y: 0, z: 0, heading: 0, pitch: 0, traffic: true };
      this.cars.push(car);
      fleet.add(car);
      this.step(car, 0);
    }
  }

  step(c, dt, playerPos, others) {
    if (c.hidden) return;
    const p = c.road.pts;
    // look ahead for obstacles
    let want = c.target;
    if (playerPos) {
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      for (const o of others) {
        const dx = o.x - c.x, dz = o.z - c.z;
        const along = dx * fx + dz * fz;
        const lat = Math.abs(dx * fz - dz * fx);
        if (along > 0 && along < 16 && lat < 2.4) want = Math.min(want, Math.max(0, (along - 6) * 0.9));
      }
    }
    if (c.stunned > 0) { c.stunned -= dt; want = 0; }
    c.speed += (want - c.speed) * Math.min(1, dt * (want < c.speed ? 3 : 0.8));
    let move = c.speed * dt;
    let guard = 0;
    while (move > 0 && guard++ < 10) {
      const i0 = c.dir > 0 ? c.seg : c.seg + 1, i1 = c.dir > 0 ? c.seg + 1 : c.seg;
      const a = p[i0], b = p[i1];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const remain = (1 - c.t) * L;
      if (move < remain) { c.t += move / L; move = 0; }
      else {
        move -= remain; c.t = 0;
        c.seg += c.dir;
        if (c.seg < 0 || c.seg >= p.length - 1) { c.dir *= -1; c.seg = Math.max(0, Math.min(p.length - 2, c.seg)); }
      }
    }
    const i0 = c.dir > 0 ? c.seg : c.seg + 1, i1 = c.dir > 0 ? c.seg + 1 : c.seg;
    const a = p[i0], b = p[i1];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const dx = (b.x - a.x) / L, dz = (b.z - a.z) / L;
    const lane = c.road.width / 4;
    const x = a.x + (b.x - a.x) * c.t - dz * lane, z = a.z + (b.z - a.z) * c.t + dx * lane;
    const nx = x, nz = z;
    const targetH = Math.atan2(dx, dz);
    let dh = targetH - c.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    c.heading += dh * Math.min(1, dt * 4 + (dt === 0 ? 1 : 0));
    c.x += (nx - c.x) * Math.min(1, dt * 6 + (dt === 0 ? 1 : 0));
    c.z += (nz - c.z) * Math.min(1, dt * 6 + (dt === 0 ? 1 : 0));
    c.y = heightAt(c.x, c.z) + 0.05;
    const hf = heightAt(c.x + Math.sin(c.heading) * 1.4, c.z + Math.cos(c.heading) * 1.4);
    const hr = heightAt(c.x - Math.sin(c.heading) * 1.4, c.z - Math.cos(c.heading) * 1.4);
    c.pitch = -Math.atan2(hf - hr, 2.8);
    this.fleet.write(c);
  }

  update(dt, playerPos, obstacles) {
    for (const c of this.cars) {
      if (c.hidden) continue;
      const d = Math.hypot(c.x - playerPos.x, c.z - playerPos.z);
      if (d > 700 && Math.random() < 0.98) { c.x += 0; continue; }
      this.step(c, dt, playerPos, obstacles);
    }
    this.fleet.commit();
  }
}
