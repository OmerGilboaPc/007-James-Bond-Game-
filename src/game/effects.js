import * as THREE from 'three';
import { TEX } from '../core/textures.js';

// Particles (sparks, dust, blood, smoke), tracers, muzzle flashes, decals.
class ParticlePool {
  constructor(scene, n, { size = 0.2, blending = THREE.AdditiveBlending, texture = TEX.glow, gravity = -9.8, drag = 1.5, opacity = 1 } = {}) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    this.gravity = gravity; this.drag = drag;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({ size, map: texture, vertexColors: true, transparent: true, depthWrite: false, blending, sizeAttenuation: true, opacity });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.head = 0;
    this.baseCol = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -9999;
  }
  emit(p, v, color, life) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.baseCol[i * 3] = color.r; this.baseCol[i * 3 + 1] = color.g; this.baseCol[i * 3 + 2] = color.b;
    this.life[i] = life; this.max[i] = life;
  }
  update(dt) {
    const d = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) { this.pos[k + 1] = -9999; continue; }
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d + this.gravity * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const f = this.life[i] / this.max[i];
      this.col[k] = this.baseCol[k] * f; this.col[k + 1] = this.baseCol[k + 1] * f; this.col[k + 2] = this.baseCol[k + 2] * f;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.sparks = new ParticlePool(scene, 600, { size: 0.09, gravity: -12, drag: 2 });
    this.dust = new ParticlePool(scene, 300, { size: 0.9, blending: THREE.NormalBlending, gravity: 0.4, drag: 3, opacity: 0.45 });
    this.blood = new ParticlePool(scene, 200, { size: 0.12, blending: THREE.NormalBlending, gravity: -9, drag: 1 });
    this.tracers = [];
    const tg = new THREE.CylinderGeometry(0.012, 0.012, 1, 6, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    this.tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd8a0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(tg, this.tracerMat.clone());
      m.visible = false; m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ m, life: 0 });
    }
    // muzzle flash
    const fg = new THREE.PlaneGeometry(1, 1);
    this.flashMat = new THREE.MeshBasicMaterial({ map: TEX.glow, color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.flashes = [];
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group();
      const a = new THREE.Mesh(fg, this.flashMat); const b = a.clone(); b.rotation.y = Math.PI / 2;
      const c = a.clone(); c.rotation.x = Math.PI / 2;
      g.add(a, b, c); g.visible = false;
      scene.add(g);
      this.flashes.push({ g, life: 0 });
    }
    this.flashLight = new THREE.PointLight(0xffb060, 0, 14, 2);
    scene.add(this.flashLight);
    this.flashLife = 0;
    // decals
    this.decals = [];
    const dm = new THREE.MeshBasicMaterial({ color: 0x0a0806, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, map: TEX.glow });
    const dg = new THREE.PlaneGeometry(0.12, 0.12);
    for (let i = 0; i < 80; i++) {
      const m = new THREE.Mesh(dg, dm);
      m.visible = false;
      scene.add(m);
      this.decals.push(m);
    }
    this.decalHead = 0;
    this.tmp = new THREE.Vector3();
  }

  muzzle(pos, dir, big = false) {
    const f = this.flashes.find((x) => x.life <= 0) || this.flashes[0];
    f.g.position.copy(pos);
    f.g.lookAt(pos.clone().add(dir));
    f.g.scale.setScalar(big ? 0.55 : 0.22);
    f.g.rotation.z = Math.random() * Math.PI;
    f.g.visible = true; f.life = 0.05;
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = big ? 60 : 18;
    this.flashLife = 0.06;
    for (let i = 0; i < (big ? 6 : 2); i++) {
      this.sparks.emit(pos, this.tmp.copy(dir).multiplyScalar(6 + Math.random() * 6).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3)), new THREE.Color(1.5, 0.9, 0.4), 0.15);
    }
  }

  tracer(from, to) {
    const t = this.tracers.find((x) => x.life <= 0) || this.tracers[0];
    const len = from.distanceTo(to);
    t.m.position.copy(from);
    t.m.lookAt(to);
    t.m.scale.set(1, 1, len);
    t.m.visible = true; t.life = 0.07;
    t.m.material.opacity = 0.9;
  }

  impact(p, n, kind = 'hard') {
    const nn = new THREE.Vector3(n[0], n[1], n[2]);
    if (kind === 'flesh') {
      for (let i = 0; i < 10; i++) {
        const v = nn.clone().multiplyScalar(1.5 + Math.random() * 2).add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2));
        this.blood.emit(p, v, new THREE.Color(0.35, 0.02, 0.02), 0.5 + Math.random() * 0.3);
      }
      return;
    }
    for (let i = 0; i < 12; i++) {
      const v = nn.clone().multiplyScalar(3 + Math.random() * 5).add(new THREE.Vector3((Math.random() - 0.5) * 5, Math.random() * 3, (Math.random() - 0.5) * 5));
      this.sparks.emit(p, v, new THREE.Color(2.2, 1.3, 0.5), 0.25 + Math.random() * 0.25);
    }
    for (let i = 0; i < 3; i++) {
      const v = nn.clone().multiplyScalar(0.6 + Math.random()).add(new THREE.Vector3((Math.random() - 0.5), Math.random() * 0.5, (Math.random() - 0.5)));
      this.dust.emit(p, v, new THREE.Color(0.7, 0.65, 0.58), 0.9 + Math.random() * 0.6);
    }
    // decal
    const d = this.decals[this.decalHead]; this.decalHead = (this.decalHead + 1) % this.decals.length;
    d.position.copy(p).addScaledVector(nn, 0.01);
    d.lookAt(p.clone().add(nn));
    d.visible = true;
  }

  dustBurst(p, count = 6, color = new THREE.Color(0.65, 0.6, 0.52)) {
    for (let i = 0; i < count; i++) {
      this.dust.emit(p, new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 1.5, (Math.random() - 0.5) * 3), color, 1 + Math.random());
    }
  }

  update(dt) {
    this.sparks.update(dt); this.dust.update(dt); this.blood.update(dt);
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.m.material.opacity = Math.max(0, t.life / 0.07) * 0.9;
      if (t.life <= 0) t.m.visible = false;
    }
    for (const f of this.flashes) { if (f.life > 0) { f.life -= dt; if (f.life <= 0) f.g.visible = false; } }
    if (this.flashLife > 0) { this.flashLife -= dt; if (this.flashLife <= 0) this.flashLight.intensity = 0; }
  }
}
