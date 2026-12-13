import * as THREE from 'three';
import { Humanoid, OUTFITS } from './humanoid.js';
import { collision } from '../core/collision.js';
import { audio } from '../core/audio.js';
import { heightAt, WORLD, roadMaskAt } from '../world/layout.js';

const UP = new THREE.Vector3(0, 1, 0);
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// ---------------------------------------------------------------------------
// Third-person camera
// ---------------------------------------------------------------------------
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = Math.PI; this.pitch = -0.08;
    this.pivot = new THREE.Vector3();
    this.dist = 3.4;
    this.shoulder = 0.5;
    this.fov = 60;
    this.trauma = 0;
    this.t = 0;
    this.carYawTimer = 0;
    this.mode = 'foot';
    this.cine = false;
    this.cineT = 0;
  }

  shake(a) { this.trauma = Math.min(1, this.trauma + a); }

  dir() {
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  update(dt, input, player) {
    this.t += dt;
    const cam = this.camera;
    if (input) {
      this.yaw -= input.lookX;
      this.pitch -= input.lookY;
      if (Math.abs(input.lookX) + Math.abs(input.lookY) > 0.0005) this.carYawTimer = 1.6;
    }
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.25, 0.95);
    this.carYawTimer -= dt;
    let targetPivot, dist, shoulder, fov;
    if (player.car) {
      const car = player.car;
      const sp = Math.abs(car.speed);
      if (this.carYawTimer <= 0 && sp > 2) {
        const want = car.heading + (car.speed < -1 ? Math.PI : 0);
        this.yaw += wrap(want - this.yaw) * Math.min(1, dt * 2.5);
        this.pitch += (-0.16 - this.pitch) * Math.min(1, dt * 1.5);
      }
      targetPivot = car.pos.clone().add(new THREE.Vector3(0, 1.45, 0));
      dist = 6.6 + Math.min(sp, 60) * 0.035;
      shoulder = 0;
      fov = 62 + Math.min(sp, 70) * 0.22;
    } else {
      const crouch = player.crouch ? 0.45 : 0;
      targetPivot = player.pos.clone().add(new THREE.Vector3(0, 1.62 - crouch, 0));
      const aim = player.aimBlend;
      dist = THREE.MathUtils.lerp(player.swimming ? 4 : 3.3, 1.55, aim);
      shoulder = THREE.MathUtils.lerp(0.5, 0.62, aim);
      fov = THREE.MathUtils.lerp(player.sprinting ? 66 : 60, 46, aim);
    }
    if (!this.pivotInit) { this.pivot.copy(targetPivot); this.pivotInit = true; }
    this.pivot.lerp(targetPivot, Math.min(1, dt * (player.car ? 14 : 18)));
    this.dist += (dist - this.dist) * Math.min(1, dt * 8);
    this.shoulder += (shoulder - this.shoulder) * Math.min(1, dt * 8);
    this.fov += (fov - this.fov) * Math.min(1, dt * 6);

    const d = this.dir();
    const right = new THREE.Vector3().crossVectors(d, UP).normalize();
    const pv = this.pivot.clone().addScaledVector(right, this.shoulder);
    // cinematic orbit (photo mode)
    if (this.cine) {
      this.cineT += dt * 0.12;
      const a = this.yaw + this.cineT;
      const p = this.pivot.clone().add(new THREE.Vector3(Math.sin(a) * 6, 0.6 + Math.sin(this.cineT * 0.7) * 0.8, Math.cos(a) * 6));
      cam.position.copy(p);
      cam.lookAt(this.pivot.clone().add(new THREE.Vector3(0, -0.15, 0)));
      cam.fov = 38;
      cam.updateProjectionMatrix();
      return;
    }
    let want = pv.clone().addScaledVector(d, -this.dist);
    // collision
    const dir = want.clone().sub(pv);
    const len = dir.length();
    dir.divideScalar(len);
    const hit = collision.raycast(pv.x, pv.y, pv.z, dir.x, dir.y, dir.z, len + 0.3);
    if (hit.hit) want = pv.clone().addScaledVector(dir, Math.max(0.4, hit.t - 0.3));
    const gh = heightAt(want.x, want.z);
    if (want.y < gh + 0.4) want.y = gh + 0.4;
    if (want.y < 0.3 && !player.car) want.y = Math.max(want.y, 0.3);
    cam.position.copy(want);
    const look = pv.clone().addScaledVector(d, 10);
    cam.lookAt(look);
    // shake
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma;
      cam.rotation.x += Math.sin(this.t * 41) * 0.03 * s;
      cam.rotation.y += Math.sin(this.t * 37 + 1) * 0.03 * s;
      cam.rotation.z += Math.sin(this.t * 29 + 2) * 0.02 * s;
      this.trauma = Math.max(0, this.trauma - dt * 1.6);
    }
    // subtle handheld sway
    cam.rotation.z += Math.sin(this.t * 0.7) * 0.002;
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
  }
}

// ---------------------------------------------------------------------------
export class Player {
  constructor(scene) {
    this.scene = scene;
    this.char = new Humanoid(OUTFITS.agent, { pistol: true });
    scene.add(this.char.root);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.facing = 0;
    this.onGround = true;
    this.crouch = false;
    this.sprinting = false;
    this.health = 100;
    this.maxHealth = 100;
    this.lastDamage = 99;
    this.mag = 12; this.magSize = 12; this.reserve = 84;
    this.reloadT = 0;
    this.fireCd = 0;
    this.aimBlend = 0;
    this.recoil = 0;
    this.car = null;
    this.swimming = false;
    this.dead = false;
    this.stepAcc = 0;
    this.spread = 0;
    this.stats = { shots: 0, hits: 0, kills: 0, headshots: 0 };
    this.noise = 0;
  }

  spawn(x, z, facing = 0) {
    this.pos.set(x, collision.groundAt(x, z, 100), z);
    this.vel.set(0, 0, 0);
    this.facing = facing;
    this.health = this.maxHealth;
    this.dead = false;
    this.char.state.dead = 0;
    this.char.root.rotation.set(0, facing, 0);
  }

  damage(amount, from) {
    if (this.dead) return;
    this.health -= amount;
    this.lastDamage = 0;
    this.hitFrom = from;
    this.char.state.hit = 1;
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.onDeath?.();
    }
  }

  update(dt, input, rig, game) {
    const ch = this.char;
    const st = ch.state;
    this.lastDamage += dt;
    if (this.lastDamage > 5 && this.health < this.maxHealth && !this.dead) this.health = Math.min(this.maxHealth, this.health + dt * 14);
    st.hit = Math.max(0, st.hit - dt * 4);
    st.recoil = this.recoil = Math.max(0, this.recoil - dt * 8);

    if (this.dead) {
      st.dead += dt * 1.5;
      st.speed = 0;
      ch.root.rotation.x = -Math.min(1, st.dead) * 1.45;
      ch.update(dt);
      return;
    }

    if (this.car) {
      const car = this.car;
      const f = input || {};
      const ci = {
        throttle: f.throttle ?? (f.moveY > 0 ? 1 : 0),
        brake: f.brake ?? (f.moveY < 0 ? 1 : 0),
        steer: -(f.moveX || 0),
        handbrake: f.jumpHeld ? 1 : 0,
      };
      if (f.pad && f.throttle === undefined) ci.throttle = Math.max(0, f.moveY);
      this.carInput = ci;
      car.update(dt, input ? ci : null, game.night);
      const seat = car.seatPosition(new THREE.Vector3());
      this.pos.copy(car.pos);
      ch.root.position.copy(seat).add(new THREE.Vector3(0, -0.56, 0));
      ch.root.rotation.set(0, car.heading, 0);
      st.sit = 1; st.speed = 0; st.aim = 0; st.armed = false; st.steer = car.steer;
      ch.update(dt);
      if (car.lastImpact > 3) { rig.shake(Math.min(0.8, car.lastImpact * 0.05)); audio.crash(car.lastImpact); }
      return;
    }
    st.sit = 0;

    // --- on foot
    const inp = input || { moveX: 0, moveY: 0 };
    const yaw = rig.yaw;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const wish = new THREE.Vector3().addScaledVector(fwd, inp.moveY).addScaledVector(right, inp.moveX);
    const wl = Math.min(1, wish.length());
    if (wl > 0) wish.normalize();
    if (inp.crouch) this.crouch = !this.crouch;
    const aiming = !!inp.aim && !this.swimming;
    this.aimBlend += ((aiming ? 1 : 0) - this.aimBlend) * Math.min(1, dt * 10);
    this.sprinting = !!inp.sprint && wl > 0.5 && !aiming && !this.swimming;
    if (this.sprinting) this.crouch = false;
    let speed = this.crouch ? 1.9 : this.sprinting ? 7.4 : 4.2;
    if (aiming) speed = this.crouch ? 1.5 : 2.3;
    if (this.swimming) speed = 1.9;
    const target = wish.multiplyScalar(speed * wl);
    const acc = this.onGround || this.swimming ? 14 : 2.5;
    this.vel.x += (target.x - this.vel.x) * Math.min(1, dt * acc);
    this.vel.z += (target.z - this.vel.z) * Math.min(1, dt * acc);
    // jump
    if (inp.jump && this.onGround && !this.swimming) { this.vel.y = 5.2; this.onGround = false; this.crouch = false; }
    this.vel.y -= 18 * dt;
    this.pos.addScaledVector(this.vel, dt);
    // collisions
    collision.resolveCircle(this.pos, 0.36, this.pos.y, 1.8, 0.55);
    // world bounds
    const lim = WORLD.half - 20;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -lim, lim);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -lim, lim);
    // ground
    const g = collision.groundAt(this.pos.x, this.pos.z, this.pos.y, 0.55);
    this.swimming = false;
    if (g < -1.4 && this.pos.y < -1.0) {
      this.swimming = true;
      this.pos.y = -1.25; this.vel.y = 0; this.onGround = false;
    } else if (this.pos.y <= g + 0.02) {
      if (!this.onGround && this.vel.y < -9) { this.damage(Math.min(60, (-this.vel.y - 9) * 6)); }
      this.pos.y = g; this.vel.y = 0; this.onGround = true;
    } else if (this.onGround && this.pos.y - g < 0.45 && this.vel.y <= 0) {
      this.pos.y = g; this.vel.y = 0;
    } else this.onGround = false;

    // facing
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (this.aimBlend > 0.3) this.facing += wrap(yaw - this.facing) * Math.min(1, dt * 18);
    else if (hs > 0.3) this.facing += wrap(Math.atan2(this.vel.x, this.vel.z) - this.facing) * Math.min(1, dt * 10);
    ch.root.position.copy(this.pos);
    ch.root.rotation.set(this.swimming ? 1.2 : 0, this.facing, 0, 'YXZ');
    if (this.swimming) ch.root.position.y = -0.9;

    // footsteps
    if (this.onGround && hs > 0.5) {
      this.stepAcc += dt * (1.6 + hs * 0.62) * 0.5;
      if (this.stepAcc > 1) { this.stepAcc -= 1; audio.step(roadMaskAt(this.pos.x, this.pos.z) ? 0 : 1); }
    }

    // weapons
    this.fireCd -= dt;
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const need = this.magSize - this.mag;
        const take = Math.min(need, this.reserve);
        this.mag += take; this.reserve -= take;
      }
    }
    if ((inp.reload && this.mag < this.magSize && this.reserve > 0 && this.reloadT <= 0) || (this.mag === 0 && this.reserve > 0 && this.reloadT <= 0 && inp.fire)) {
      this.reloadT = 1.35; audio.reload();
    }
    const moving = hs / 7;
    this.spread += ((aiming ? 0.004 : 0.035) + moving * 0.03 + (this.crouch ? -0.002 : 0) - this.spread) * Math.min(1, dt * 10);
    if (inp.fire && this.fireCd <= 0 && this.reloadT <= 0 && !this.swimming && (inp.firePressed || this.autoFireOK)) {
      if (this.mag > 0) {
        this.fire(rig, game);
        this.fireCd = 0.17;
      } else if (inp.firePressed) audio.click();
    }
    this.autoFireOK = false;

    st.speed = this.onGround || this.swimming ? hs : 0;
    st.air = this.onGround || this.swimming ? 0 : 1;
    st.crouch += ((this.crouch ? 1 : 0) - st.crouch) * Math.min(1, dt * 10);
    st.aim = Math.max(this.aimBlend, this.fireHold > 0 ? 1 : 0);
    this.fireHold = Math.max(0, (this.fireHold || 0) - dt);
    st.aimPitch = -rig.pitch * 0.9;
    st.reload = this.reloadT > 0 ? 1 - this.reloadT / 1.35 : 0;
    st.armed = true;
    st.swim = this.swimming ? 1 : 0;
    ch.update(dt);
  }

  fire(rig, game) {
    this.mag--;
    this.stats.shots++;
    this.recoil = 1;
    this.fireHold = 0.6;
    rig.pitch += 0.012;
    rig.yaw += (Math.random() - 0.5) * 0.006;
    rig.shake(0.08);
    const cam = rig.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const s = this.spread;
    dir.x += (Math.random() - 0.5) * s * 2; dir.y += (Math.random() - 0.5) * s * 2; dir.z += (Math.random() - 0.5) * s * 2;
    dir.normalize();
    const origin = cam.position.clone();
    // muzzle world position
    const muzzle = new THREE.Vector3();
    this.char.pistol.userData.muzzle.getWorldPosition(muzzle);
    if (muzzle.distanceTo(this.pos) > 3) muzzle.copy(this.pos).add(new THREE.Vector3(0, 1.4, 0));
    audio.shot('suppressed');
    game.fx.muzzle(muzzle, dir);
    game.onShot(muzzle, true);
    // world hit
    const maxD = 250;
    const wh = collision.raycast(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxD);
    let hitD = wh.hit ? wh.t : maxD;
    const npcHit = game.npcs.raycast(origin, dir, hitD);
    let end;
    if (npcHit) {
      end = npcHit.point;
      this.stats.hits++;
      const killed = npcHit.npc.takeHit(npcHit.head ? 200 : 45, npcHit, this.pos, game);
      game.fx.impact(end, [-dir.x, -dir.y, -dir.z], 'flesh');
      game.hud.hitmarker(killed);
      if (killed) { this.stats.kills++; if (npcHit.head) this.stats.headshots++; }
      audio.thud(0.3);
    } else {
      end = origin.clone().addScaledVector(dir, hitD);
      if (wh.hit) {
        game.fx.impact(end, wh.normal || [0, 1, 0], 'hard');
        if (Math.random() < 0.3) audio.ricochet();
        game.onImpact(end);
      }
    }
    game.fx.tracer(muzzle, end);
  }
}
