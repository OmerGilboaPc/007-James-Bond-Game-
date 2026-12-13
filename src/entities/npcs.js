import * as THREE from 'three';
import { Humanoid, OUTFITS, randomCivilian } from './humanoid.js';
import { collision } from '../core/collision.js';
import { audio } from '../core/audio.js';
import { CITY_STATE, VILLA_INFO } from '../world/city.js';
import { heightAt } from '../world/layout.js';

const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const tmp = new THREE.Vector3();

// ray vs sphere -> t or -1
function raySphere(o, d, c, r) {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - cc;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t;
}

class NPC {
  constructor(scene, kind, outfit) {
    this.kind = kind;
    this.h = new Humanoid(outfit, { pistol: kind === 'guard' });
    scene.add(this.h.root);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.facing = 0;
    this.health = kind === 'guard' ? 100 : 40;
    this.dead = false;
    this.deadT = 0;
    this.state = 'idle';
    this.scale = outfit.scale || 1;
  }

  place(x, z, facing = 0) {
    this.pos.set(x, collision.groundAt(x, z, 200), z);
    this.facing = facing;
    this.h.root.position.copy(this.pos);
  }

  hitSpheres() {
    const p = this.pos, s = this.scale;
    if (this.dead) return [];
    const crouch = this.h.state.crouch * 0.38;
    return [
      { c: tmp.set(p.x, p.y + (1.72 - crouch) * s, p.z).clone(), r: 0.13, head: true },
      { c: new THREE.Vector3(p.x, p.y + (1.33 - crouch) * s, p.z), r: 0.26 },
      { c: new THREE.Vector3(p.x, p.y + (0.98 - crouch) * s, p.z), r: 0.24 },
      { c: new THREE.Vector3(p.x, p.y + 0.5 * s, p.z), r: 0.22 },
    ];
  }

  takeHit(dmg, hit, from, game) {
    if (this.dead) return false;
    this.health -= dmg;
    this.h.state.hit = 1;
    this.lastHitFrom = from.clone();
    if (this.health <= 0) { this.die(game, hit); return true; }
    this.onHurt?.(game, from);
    return false;
  }

  die(game, hit) {
    this.dead = true;
    this.deadT = 0;
    this.fallDir = hit?.dir ? Math.atan2(hit.dir.x, hit.dir.z) : this.facing;
    this.h.state.speed = 0;
    this.onDie?.(game);
  }

  animateDeath(dt) {
    this.deadT += dt;
    const k = Math.min(1, this.deadT * 1.8);
    const e = k * k;
    this.h.state.dead = k;
    this.h.root.rotation.set(-e * 1.5, this.facing, 0, 'YXZ');
    this.h.root.position.y = this.pos.y + Math.sin(k * Math.PI) * 0.05;
  }

  move(dt, target, speed) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const sp = d > 0.2 ? speed : 0;
    const vx = d > 0.01 ? (dx / d) * sp : 0, vz = d > 0.01 ? (dz / d) * sp : 0;
    this.vel.x += (vx - this.vel.x) * Math.min(1, dt * 6);
    this.vel.z += (vz - this.vel.z) * Math.min(1, dt * 6);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    const r = collision.resolveCircle(this.pos, 0.34, this.pos.y, 1.8, 0.55);
    this.blocked = r.hit;
    this.pos.y = collision.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.3, 0.6);
    return d;
  }

  face(dt, angle, rate = 8) { this.facing += wrap(angle - this.facing) * Math.min(1, dt * rate); }

  sync(dt) {
    this.h.root.position.copy(this.pos);
    this.h.root.rotation.set(0, this.facing, 0);
    this.h.state.speed = Math.hypot(this.vel.x, this.vel.z);
    this.h.update(dt);
  }
}

// ---------------------------------------------------------------------------
export class NPCSystem {
  constructor(scene, fx) {
    this.scene = scene;
    this.fx = fx;
    this.civs = [];
    this.guards = [];
    this.all = [];
    this.alarm = false;
    this.paths = CITY_STATE.sidewalkPaths;
    this.civCount = 34;
    for (let i = 0; i < this.civCount; i++) {
      const o = randomCivilian(1000 + i);
      const n = new NPC(scene, 'civ', o);
      n.speed = 1.1 + Math.random() * 0.5;
      this.civs.push(n);
      this.all.push(n);
      n.active = false;
      n.h.root.visible = false;
    }
    this.lastShot = null;
  }

  // ------------------------------------------------------------- civilians
  respawnCiv(n, center, minR = 40, maxR = 130) {
    for (let k = 0; k < 30; k++) {
      const pi = Math.floor(Math.random() * this.paths.length);
      const p = this.paths[pi];
      const d = Math.hypot(p.ax - center.x, p.az - center.z);
      if (d < minR || d > maxR) continue;
      n.pathIdx = pi; n.dirF = Math.random() < 0.5 ? 1 : -1; n.t = Math.random();
      n.place(p.ax + (p.bx - p.ax) * n.t, p.az + (p.bz - p.az) * n.t);
      n.dead = false; n.health = 40; n.state = 'walk'; n.fleeT = 0; n.active = true;
      n.h.root.visible = true; n.h.state.dead = 0; n.h.state.flee = 0;
      n.h.root.rotation.set(0, 0, 0);
      n.lateral = (Math.random() - 0.5) * 1.6;
      return true;
    }
    return false;
  }

  updateCiv(n, dt, game) {
    if (n.dead) { n.animateDeath(dt); n.h.update(dt); return; }
    if (n.state === 'flee') {
      n.fleeT -= dt;
      const away = n.pos.clone().sub(n.fleeFrom); away.y = 0;
      if (away.lengthSq() < 0.01) away.set(1, 0, 0);
      away.normalize();
      const target = n.pos.clone().addScaledVector(away, 5);
      n.move(dt, target, n.blocked ? 1.5 : 5.2);
      n.face(dt, Math.atan2(away.x, away.z), 6);
      n.h.state.flee = n.blocked ? 1 : 0;
      if (n.fleeT <= 0) { n.state = 'walk'; n.h.state.flee = 0; }
      n.sync(dt);
      return;
    }
    const p = this.paths[n.pathIdx];
    if (!p) { n.active = false; return; }
    const segLen = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
    n.t += (n.dirF * n.speed * dt) / segLen;
    if (n.t > 1 || n.t < 0) {
      // continue on adjoining segment if any
      const endX = n.dirF > 0 ? p.bx : p.ax, endZ = n.dirF > 0 ? p.bz : p.az;
      const ni = n.pathIdx + n.dirF;
      const q = this.paths[ni];
      const ok = q && Math.hypot((n.dirF > 0 ? q.ax : q.bx) - endX, (n.dirF > 0 ? q.az : q.bz) - endZ) < 1.5;
      if (ok) { n.pathIdx = ni; n.t = n.dirF > 0 ? 0 : 1; }
      else { n.dirF *= -1; n.t = Math.max(0, Math.min(1, n.t)); }
    }
    const pp = this.paths[n.pathIdx];
    const dx = (pp.bx - pp.ax), dz = (pp.bz - pp.az);
    const L = Math.hypot(dx, dz) || 1;
    const tx = pp.ax + dx * n.t + (-dz / L) * n.lateral, tz = pp.az + dz * n.t + (dx / L) * n.lateral;
    n.move(dt, { x: tx, z: tz }, n.speed);
    n.face(dt, Math.atan2(dx * n.dirF, dz * n.dirF), 5);
    n.sync(dt);
  }

  // ---------------------------------------------------------------- guards
  spawnGuards(count, around, patrol = true) {
    const made = [];
    for (let i = 0; i < count; i++) {
      const g = new NPC(this.scene, 'guard', OUTFITS.guard);
      g.h.state.armed = true;
      const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 20;
      let x = around.x + Math.cos(a) * r, z = around.z + Math.sin(a) * r;
      g.place(x, z, Math.random() * 6.28);
      g.state = patrol ? 'patrol' : 'combat';
      g.wp = Math.floor(Math.random() * (VILLA_INFO.patrol?.length || 1));
      g.wpOff = new THREE.Vector3((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8);
      g.detect = 0;
      g.fireCd = 1 + Math.random();
      g.burst = 0;
      g.strafe = Math.random() < 0.5 ? 1 : -1;
      g.strafeT = 0;
      g.idleT = 0;
      g.onHurt = (game, from) => this.alertAll(game, from);
      g.onDie = (game) => { game.onGuardKilled?.(g); this.alertNear(g.pos, 25, game); };
      this.guards.push(g);
      this.all.push(g);
      made.push(g);
    }
    return made;
  }

  clearGuards() {
    for (const g of this.guards) { this.scene.remove(g.h.root); g.h.dispose(); }
    this.all = this.all.filter((n) => n.kind !== 'guard');
    this.guards = [];
    this.alarm = false;
  }

  alertAll(game, from) {
    if (!this.alarm) { this.alarm = true; game.onAlarm?.(); }
    for (const g of this.guards) if (!g.dead) { g.state = 'combat'; g.lastKnown = (from || game.player.pos).clone(); }
  }

  alertNear(pos, r, game) {
    for (const g of this.guards) {
      if (g.dead || g.state === 'combat') continue;
      if (g.pos.distanceTo(pos) < r) { g.state = 'search'; g.lastKnown = pos.clone(); g.searchT = 8; g.detect = Math.max(g.detect, 0.6); }
    }
  }

  canSee(g, target, maxD = 60) {
    const eye = g.pos.clone().add(new THREE.Vector3(0, 1.65, 0));
    const to = target.clone().sub(eye);
    const d = to.length();
    if (d > maxD) return false;
    to.divideScalar(d);
    const hit = collision.raycast(eye.x, eye.y, eye.z, to.x, to.y, to.z, d, { noTerrain: false });
    return !hit.hit || hit.t > d - 0.6;
  }

  updateGuard(g, dt, game) {
    if (g.dead) { g.animateDeath(dt); g.h.update(dt); return; }
    const player = game.player;
    const pp = player.car ? player.car.pos.clone() : player.pos.clone();
    const chest = pp.clone().add(new THREE.Vector3(0, player.crouch ? 0.9 : 1.3, 0));
    const toP = pp.clone().sub(g.pos); toP.y = 0;
    const dist = toP.length();
    const ang = Math.atan2(toP.x, toP.z);
    g.h.state.aim += ((g.state === 'combat' ? 1 : 0) - g.h.state.aim) * Math.min(1, dt * 5);
    g.h.state.recoil = Math.max(0, (g.h.state.recoil || 0) - dt * 8);
    g.h.state.hit = Math.max(0, g.h.state.hit - dt * 4);

    if (g.state !== 'combat' && !player.dead) {
      // perception
      const fovOK = Math.abs(wrap(ang - g.facing)) < 1.0 || dist < 4;
      if (dist < 50 && fovOK && (g.losT = (g.losT || 0) - dt) <= 0) {
        g.losT = 0.2;
        g.seen = this.canSee(g, chest);
      }
      if (dist >= 50 || !fovOK) g.seen = false;
      if (g.seen) {
        let rate = (1.4 - dist / 50) * 1.2;
        if (player.crouch) rate *= 0.45;
        if (player.sprinting) rate *= 1.4;
        if (player.car) rate *= 1.5;
        g.detect += rate * dt;
      } else g.detect = Math.max(0, g.detect - dt * 0.15);
      if (g.detect >= 1) { this.alertAll(game, pp); audio.blip(); }
    }

    const st = g.h.state;
    if (g.state === 'patrol' || g.state === 'idle') {
      const route = VILLA_INFO.patrol;
      const wp = route[g.wp % route.length].clone().add(g.wpOff);
      if (g.idleT > 0) {
        g.idleT -= dt;
        g.move(dt, g.pos, 0);
        g.face(dt, g.facing + Math.sin(game.time * 0.4 + g.wp) * 0.5 * dt, 2);
      } else {
        const d = g.move(dt, wp, 1.35);
        g.face(dt, Math.atan2(wp.x - g.pos.x, wp.z - g.pos.z), 4);
        if (d < 1.2 || (g.blocked && Math.random() < 0.02)) { g.wp++; g.idleT = 1.5 + Math.random() * 3; }
      }
      if (g.detect > 0.25) g.face(dt, ang, 3);
    } else if (g.state === 'search') {
      g.searchT -= dt;
      const d = g.move(dt, g.lastKnown, 2.6);
      g.face(dt, Math.atan2(g.lastKnown.x - g.pos.x, g.lastKnown.z - g.pos.z), 5);
      if (d < 1.5 || g.searchT <= 0) { g.state = 'patrol'; }
    } else if (g.state === 'combat') {
      if (player.dead) { g.move(dt, g.pos, 0); g.sync(dt); return; }
      g.face(dt, ang, 8);
      g.losT = (g.losT || 0) - dt;
      if (g.losT <= 0) { g.losT = 0.25; g.seen = dist < 90 && this.canSee(g, chest, 90); }
      // positioning
      g.strafeT -= dt;
      if (g.strafeT <= 0) { g.strafe *= -1; g.strafeT = 1.5 + Math.random() * 2.5; }
      let target = g.pos.clone();
      let speed = 0;
      if (!g.seen || dist > 26) { target = pp.clone(); speed = 4.4; }
      else if (dist < 7) { target = g.pos.clone().addScaledVector(toP.clone().normalize(), -3); speed = 2.2; }
      else { const side = new THREE.Vector3(toP.z, 0, -toP.x).normalize().multiplyScalar(g.strafe * 3); target = g.pos.clone().add(side); speed = 1.8; }
      g.move(dt, target, speed);
      st.crouch += (((g.strafe > 0 && dist > 12 && g.seen) ? 1 : 0) - st.crouch) * Math.min(1, dt * 3);
      // shooting
      g.fireCd -= dt;
      if (g.seen && g.fireCd <= 0 && dist < 70) {
        this.guardShoot(g, game, chest, dist);
        g.burst++;
        if (g.burst >= 3) { g.burst = 0; g.fireCd = 0.9 + Math.random() * 1.2; } else g.fireCd = 0.16;
      }
    }
    st.aimPitch = 0;
    g.h.root.position.copy(g.pos);
    g.h.root.rotation.set(0, g.facing, 0);
    st.speed = Math.hypot(g.vel.x, g.vel.z);
    g.h.update(dt);
  }

  guardShoot(g, game, chest, dist) {
    const player = game.player;
    const muzzle = new THREE.Vector3();
    g.h.pistol.userData.muzzle.getWorldPosition(muzzle);
    const pmove = player.car ? Math.abs(player.car.speed) / 10 : Math.hypot(player.vel.x, player.vel.z) / 7;
    let p = 0.5 - dist * 0.008 - pmove * 0.25 - (player.crouch ? 0.08 : 0);
    p = Math.max(0.06, Math.min(0.6, p)) * game.difficulty;
    const hit = Math.random() < p;
    const aimPt = chest.clone();
    if (!hit) aimPt.add(new THREE.Vector3((Math.random() - 0.5) * 2.5, (Math.random() - 0.3) * 1.5, (Math.random() - 0.5) * 2.5));
    const dir = aimPt.clone().sub(muzzle).normalize();
    game.fx.muzzle(muzzle, dir, true);
    g.h.state.recoil = 1;
    audio.shot('loud', muzzle.distanceTo(game.camera.position));
    let end;
    if (hit) {
      end = aimPt;
      if (player.car) player.car.health -= 2;
      else player.damage(7 + Math.random() * 6, g.pos);
      game.rig.shake(0.18);
      game.hud.damageFlash();
    } else {
      const far = muzzle.clone().addScaledVector(dir, 80);
      const wh = collision.raycast(muzzle.x, muzzle.y, muzzle.z, dir.x, dir.y, dir.z, 80);
      end = wh.hit ? muzzle.clone().addScaledVector(dir, wh.t) : far;
      if (wh.hit) game.fx.impact(end, wh.normal || [0, 1, 0]);
      if (muzzle.distanceTo(player.pos) < 30 && Math.random() < 0.4) audio.ricochet();
    }
    game.fx.tracer(muzzle, end);
  }

  // ------------------------------------------------------------------ misc
  onShot(pos, suppressed, game) {
    for (const n of this.civs) {
      if (!n.active || n.dead) continue;
      if (n.pos.distanceTo(pos) < (suppressed ? 26 : 60)) { n.state = 'flee'; n.fleeFrom = pos.clone(); n.fleeT = 8 + Math.random() * 4; }
    }
    this.alertNear(pos, suppressed ? 16 : 60, game);
  }

  raycast(origin, dir, maxD) {
    let best = null;
    for (const n of this.all) {
      if (n.dead || (n.kind === 'civ' && !n.active)) continue;
      if (n.pos.distanceTo(origin) > maxD + 3) continue;
      for (const s of n.hitSpheres()) {
        const t = raySphere(origin, dir, s.c, s.r);
        if (t > 0 && t < maxD && (!best || t < best.t)) best = { t, npc: n, head: !!s.head, point: origin.clone().addScaledVector(dir, t), dir: dir.clone() };
      }
    }
    return best;
  }

  update(dt, game) {
    const center = game.player.car ? game.player.car.pos : game.player.pos;
    // civilians: keep a bubble of life around the player
    for (const n of this.civs) {
      if (!n.active || (n.dead && n.deadT > 25) || n.pos.distanceTo(center) > 170) {
        if (game.mode !== 'free' && game.mission?.inVilla?.()) { n.active = false; n.h.root.visible = false; continue; }
        if (!this.respawnCiv(n, center, n.active ? 90 : 25, 150)) { n.active = false; n.h.root.visible = false; }
        continue;
      }
      if (n.pos.distanceTo(game.camera.position) > 140) { n.h.root.visible = false; continue; }
      n.h.root.visible = true;
      this.updateCiv(n, dt, game);
      // vehicle impact
      const car = game.player.car;
      if (car && !n.dead && Math.abs(car.speed) > 4 && n.pos.distanceTo(car.pos) < 1.9) {
        n.die(game, { dir: new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading)) });
        audio.thud(0.6);
        game.onCivilianHit?.();
      } else if (car && !n.dead && n.state !== 'flee' && Math.abs(car.speed) > 3 && n.pos.distanceTo(car.pos) < 14) {
        n.state = 'flee'; n.fleeFrom = car.pos.clone(); n.fleeT = 3;
      }
    }
    for (const g of this.guards) {
      if (g.pos.distanceTo(game.camera.position) > 220 && g.state !== 'combat') { g.h.root.visible = false; continue; }
      g.h.root.visible = true;
      this.updateGuard(g, dt, game);
      const car = game.player.car;
      if (car && !g.dead && Math.abs(car.speed) > 5 && g.pos.distanceTo(car.pos) < 2.0) {
        g.die(game, { dir: new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading)) });
        game.player.stats.kills++;
        audio.thud(0.7);
      }
    }
  }

  get aliveGuards() { return this.guards.filter((g) => !g.dead); }
  maxDetect() { let m = 0; for (const g of this.guards) if (!g.dead && g.state !== 'combat') m = Math.max(m, g.detect); return m; }
}
