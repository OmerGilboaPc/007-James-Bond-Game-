import * as THREE from 'three';
import { Graphics, QUALITY, QUALITY_ORDER } from './core/graphics.js';
import { patchShaders, G } from './core/shaderPatch.js';
import { buildTextures } from './core/textures.js';
import { generateTerrain, heightAt, coastZ, VILLA, WORLD, inlandDist, inCity } from './world/layout.js';
import { baseSplat, buildTerrain, depthTexture } from './world/terrain.js';
import { Atmosphere, PRESETS, PRESET_ORDER } from './world/sky.js';
import { Ocean } from './world/ocean.js';
import { buildCity, updateNight, CITY_STATE, CASINO, VILLA_INFO, MARINA } from './world/city.js';
import { buildVegetation } from './world/vegetation.js';
import { buildYachts, buildSpeedboat, placeParkedCars, buildBeach } from './world/props.js';
import { Car, Fleet, Traffic } from './entities/vehicles.js';
import { Player, CameraRig } from './entities/player.js';
import { NPCSystem } from './entities/npcs.js';
import { Humanoid, OUTFITS } from './entities/humanoid.js';
import { Effects } from './game/effects.js';
import { Mission } from './game/mission.js';
import { HUD } from './ui/hud.js';
import { Input } from './core/input.js';
import { audio } from './core/audio.js';
import { collision } from './core/collision.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const TIPS = [
  'A suppressed pistol carries no further than a raised voice.',
  'Crouching (C) makes you far harder to spot.',
  'Press T to change the time of day. Port Céleste is beautiful at midnight.',
  'Hold Space while driving to slide the rear end around corners.',
  'Press H to hide the HUD, V for a cinematic camera.',
];

class Game {
  constructor() {
    this.canvas = $('game');
    this.gfx = new Graphics(this.canvas);
    this.renderer = this.gfx.renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, 9000);
    this.clock = new THREE.Clock();
    this.time = 0;
    this.state = 'loading';
    this.mode = 'free';
    this.difficulty = 1;
    this.cars = [];
    this.night = 0;
    this.fpsAcc = 0; this.fpsN = 0; this.fpsShow = 0;
    let saved = null;
    try { saved = localStorage.getItem('sp_quality'); } catch (e) { /* storage unavailable */ }
    const q = saved && QUALITY[saved] ? saved : 'high';
    this.gfx.qualityName = q; this.gfx.quality = QUALITY[q];
  }

  progress(p, text) {
    $('load-fill').style.width = Math.round(p * 100) + '%';
    if (text) $('load-text').textContent = text;
  }

  async load() {
    $('load-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    patchShaders();
    const q = this.gfx.quality;
    this.gfx.init(this.scene, this.camera);
    this.progress(0.02, 'Initialising renderer');
    await nextFrame();
    await buildTextures(this.renderer, (p, t) => this.progress(0.02 + p * 0.25, t));
    this.progress(0.28, 'Shaping the coastline');
    await nextFrame();
    generateTerrain();
    baseSplat();
    this.progress(0.34, 'Building Port Céleste');
    await nextFrame();
    const city = await buildCity(this.scene, (p, t) => this.progress(0.34 + p * 0.28, t));
    this.progress(0.63, 'Sculpting terrain');
    await nextFrame();
    this.terrain = buildTerrain(this.scene);
    this.atm = new Atmosphere(this.renderer, this.scene);
    this.ocean = new Ocean(this.renderer, this.scene, this.atm, depthTexture(), q);
    this.gfx.onQuality = (qq) => {
      this.ocean?.setQuality(qq);
      if (this.atm) { this.atm.sun.shadow.mapSize.set(qq.shadow, qq.shadow); this.atm.sun.shadow.map?.dispose(); this.atm.sun.shadow.map = null; }
    };
    this.gfx.onResize = () => this.ocean?.resize();
    this.atm.sun.shadow.mapSize.set(q.shadow, q.shadow);
    this.progress(0.68, 'Planting the hills');
    await nextFrame();
    buildVegetation(this.scene, CITY_STATE.palms, q.foliage);
    buildYachts(this.scene, city.yachts);
    buildBeach(this.scene);
    this.speedboat = buildSpeedboat(this.scene, MARINA.extraction);
    this.progress(0.8, 'Fuelling the cars');
    await nextFrame();
    this.fleet = new Fleet(this.scene, 140);
    this.parked = placeParkedCars(this.fleet, 80);
    this.traffic = new Traffic(this.fleet, 40);
    const blvdZ = coastZ(40) - 34;
    this.heroCar = new Car(this.scene, 0xb9bec2, { lights: true });
    this.heroCar.place(40, blvdZ + 4.6, Math.PI / 2);
    this.cars.push(this.heroCar);

    this.fx = new Effects(this.scene);
    this.player = new Player(this.scene);
    this.rig = new CameraRig(this.camera);
    this.npcs = new NPCSystem(this.scene, this.fx);
    this.contact = new Humanoid(OUTFITS.contact);
    this.scene.add(this.contact.root);
    this.contact.root.position.copy(CASINO.entrance).add(new THREE.Vector3(2.2, 0, -1.5));
    this.contact.root.rotation.y = 0.3;
    this.hud = new HUD();
    this.input = new Input(this.canvas);
    this.mission = new Mission(this);
    this.player.onDeath = () => this.onPlayerDeath();
    // night street-lamp lights
    this.lampLights = [];
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffc27a, 0, 22, 1.8);
      this.scene.add(l);
      this.lampLights.push(l);
    }
    this.lampTimer = 0;

    this.progress(0.88, 'Compiling shaders');
    await nextFrame();
    this.setupMenuCamera(0);
    this.atm.update(0, this.camera.position, this.camera);
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch (e) { this.renderer.compile(this.scene, this.camera); }
    this.progress(0.97, 'Final grade');
    await nextFrame();
    this.applyPresetVisuals();
    this.gfx.render(0.016);
    this.progress(1, 'Ready');
    this.bindUI();
    this.state = 'menu';
    $('loading').classList.add('fade');
    setTimeout(() => $('loading').classList.add('hidden'), 1300);
    $('menu').classList.remove('hidden');
    this.gfx.dofPass.enabled = true;
    this.loop();
  }

  // ------------------------------------------------------------------ UI
  bindUI() {
    const qLabels = () => { $('q-label').textContent = this.gfx.quality.label; $('pq-label').textContent = this.gfx.quality.label; };
    const tLabels = () => { const l = PRESETS[this.atm.presetName].label; $('t-label').textContent = l; $('pt-label').textContent = l; };
    qLabels(); tLabels();
    const cycleQuality = () => {
      const i = QUALITY_ORDER.indexOf(this.gfx.qualityName);
      const n = QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length];
      this.gfx.setQuality(n);
      try { localStorage.setItem('sp_quality', n); } catch (e) { /* storage unavailable */ }
      qLabels();
    };
    const cycleTime = () => { this.atm.nextPreset(); setTimeout(tLabels, 10); };
    $('menu-items').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      audio.init(); audio.blip();
      const a = b.dataset.action;
      if (a === 'story') this.startGame('story');
      if (a === 'free') this.startGame('free');
      if (a === 'graphics') cycleQuality();
      if (a === 'time') cycleTime();
      if (a === 'controls') $('controls').classList.remove('hidden');
    });
    $('menu-items').addEventListener('mouseover', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      for (const x of $('menu-items').children) x.classList.toggle('active', x === b);
    });
    $('controls-close').addEventListener('click', () => $('controls').classList.add('hidden'));
    document.querySelector('#pause .menu-items').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      audio.blip();
      const a = b.dataset.p;
      if (a === 'resume') this.resume();
      if (a === 'graphics') cycleQuality();
      if (a === 'time') cycleTime();
      if (a === 'controls') $('controls').classList.remove('hidden');
      if (a === 'menu') location.reload();
    });
    $('complete-close').addEventListener('click', () => {
      $('complete').classList.add('hidden');
      this.mode = 'free';
      this.state = 'play';
      this.input.requestLock();
    });
    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'play' && !this.input.dragLook && !this.ignoreUnlock) this.pause();
    };
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && this.state === 'paused') this.resume(); });
    this.tLabels = tLabels;
  }

  pause() {
    if (this.state !== 'play') return;
    this.state = 'paused';
    $('pause').classList.remove('hidden');
  }

  resume() {
    $('pause').classList.add('hidden');
    $('controls').classList.add('hidden');
    this.state = 'play';
    this.input.requestLock();
  }

  // ------------------------------------------------------------- startup
  startGame(mode) {
    this.mode = mode;
    $('menu').classList.add('hidden');
    this.input.enabled = true;
    audio.init();
    const spawnX = -26, spawnZ = coastZ(-26) - 7;
    this.player.spawn(spawnX, spawnZ, Math.PI);
    this.rig.yaw = Math.PI; this.rig.pitch = -0.05;
    if (mode === 'story') {
      this.playIntro();
    } else {
      this.beginPlay();
      this.hud.setObjective('Explore Port Céleste. Press T to change the time of day.', 'FREE ROAM');
      this.hud.notify('FREE ROAM', 'Port Céleste', 3);
    }
  }

  beginPlay() {
    this.state = 'play';
    this.gfx.dofPass.enabled = false;
    this.hud.show(true);
    this.hud.setLetterbox(false);
    this.hud.titleCardHide();
    this.input.requestLock();
    if (this.mode === 'story') this.mission.start();
  }

  playIntro() {
    this.state = 'intro';
    this.hud.setLetterbox(true);
    this.gfx.dofPass.enabled = true;
    const cz = CASINO.z, vy = VILLA.y;
    const pz = this.player.pos.z;
    this.shots = [
      { from: [-160, 7, 430], to: [-60, 12, 300], look0: [0, 30, 0], look1: [0, 22, -60], dur: 7, focus: 300, card: ['OPERATION KESTREL', 'Port Céleste', 'The Riviera · 21:04 local'] },
      { from: [70, 10, cz + 75], to: [28, 6, cz + 52], look0: [0, 18, cz], look1: [0, 14, cz], dur: 5.5, focus: 50 },
      { from: [VILLA.x - 170, vy + 40, VILLA.z + 120], to: [VILLA.x - 110, vy + 30, VILLA.z + 70], look0: [VILLA.x, vy + 4, VILLA.z], look1: [VILLA.x, vy + 4, VILLA.z], dur: 5.5, focus: 130, card: ['TARGET', 'Lucien Varga', 'Arms broker · Villa above the Route des Crêtes'] },
      { from: [-22, 3.6, pz - 6], to: [-25, 2.9, pz - 3.2], look0: [-26, 3.5, pz], look1: [-26, 3.7, pz], dur: 5, focus: 3, card: ['DIRECTORATE · SECTION NINE', 'Agent Ash Calder', ''] },
    ];
    this.shotIdx = 0; this.shotT = 0;
    this.hud.setFade(true);
    setTimeout(() => this.hud.setFade(false), 600);
  }

  updateIntro(dt, inp) {
    const s = this.shots[this.shotIdx];
    this.shotT += dt;
    const t = Math.min(1, this.shotT / s.dur);
    const e = t * t * (3 - 2 * t) * 0.6 + t * 0.4;
    const v = (a, b) => new THREE.Vector3(...a).lerp(new THREE.Vector3(...b), e);
    this.camera.position.copy(v(s.from, s.to));
    this.camera.lookAt(v(s.look0, s.look1));
    this.camera.fov = 42; this.camera.updateProjectionMatrix();
    this.gfx.dof.cocMaterial.focusDistance = s.focus;
    this.gfx.dof.cocMaterial.focusRange = Math.max(4, s.focus * 0.6);
    if (s.card && this.shotT > 0.8 && !s.shown) { s.shown = true; this.hud.titleCardShow(...s.card); }
    if (this.shotT > s.dur - 1.0) this.hud.titleCardHide();
    // player idles in last shot
    this.player.char.state.speed = 0;
    this.player.char.state.armed = false;
    this.player.char.update(dt);
    const skip = inp.jump || this.input.hit?.('Enter');
    if (t >= 1 || skip) {
      this.shotIdx++; this.shotT = 0;
      if (this.shotIdx >= this.shots.length || skip) {
        this.hud.titleCardHide();
        this.beginPlay();
      }
    }
  }

  setupMenuCamera(t) {
    const a = t * 0.035;
    const r = 260;
    this.camera.position.set(Math.sin(a) * 90 - 30, 26 + Math.sin(t * 0.1) * 4, 290 + Math.cos(a) * 30);
    this.camera.lookAt(-20 + Math.sin(a * 0.7) * 40, 22, -80);
    this.camera.fov = 45; this.camera.updateProjectionMatrix();
    if (this.gfx.dof) { this.gfx.dof.cocMaterial.focusDistance = r + 60; this.gfx.dof.cocMaterial.focusRange = 380; }
  }

  // ----------------------------------------------------------- cutscenes
  cutscene(name) {
    this.cut = { name, t: 0 };
    this.hud.setLetterbox(true);
    this.state = 'cutscene';
    if (name === 'contact') {
      const e = CASINO.entrance;
      this.player.pos.copy(e).add(new THREE.Vector3(-1.2, 0, 1.6));
      this.player.pos.y = collision.groundAt(this.player.pos.x, this.player.pos.z, e.y + 2);
      this.player.facing = Math.atan2(this.contact.root.position.x - this.player.pos.x, this.contact.root.position.z - this.player.pos.z);
      this.contact.root.rotation.y = Math.atan2(this.player.pos.x - this.contact.root.position.x, this.player.pos.z - this.contact.root.position.z);
    }
    if (name === 'finale') {
      this.hud.setObjective('');
      this.player.car = null;
      this.player.char.root.visible = true;
      this.gfx.dofPass.enabled = true;
    }
  }

  endCutscene() {
    this.cut = null;
    this.hud.setLetterbox(false);
    this.state = 'play';
    this.gfx.dofPass.enabled = false;
  }

  updateCutscene(dt) {
    const c = this.cut;
    c.t += dt;
    if (c.name === 'contact') {
      const p = this.player.pos, k = this.contact.root.position;
      const mid = p.clone().lerp(k, 0.5);
      const side = new THREE.Vector3(k.z - p.z, 0, -(k.x - p.x)).normalize();
      const shot = Math.floor(c.t / 4.5) % 3;
      let cam;
      if (shot === 0) cam = mid.clone().addScaledVector(side, 3.2).add(new THREE.Vector3(0, 1.6, 0));
      else if (shot === 1) cam = p.clone().lerp(k, -0.35).addScaledVector(side, 0.8).add(new THREE.Vector3(0, 1.65, 0));
      else cam = k.clone().lerp(p, -0.35).addScaledVector(side, -0.8).add(new THREE.Vector3(0, 1.65, 0));
      this.camera.position.lerp(cam, c.t < 0.1 ? 1 : Math.min(1, dt * 3));
      const look = shot === 1 ? k : shot === 2 ? p : mid;
      this.camera.lookAt(look.clone().add(new THREE.Vector3(0, 1.55, 0)));
      this.camera.fov = 38; this.camera.updateProjectionMatrix();
      this.gfx.dofPass.enabled = true;
      this.gfx.dof.cocMaterial.focusDistance = this.camera.position.distanceTo(look);
      this.gfx.dof.cocMaterial.focusRange = 2.5;
      const st = this.player.char.state; st.speed = 0; st.aim = 0; st.armed = false;
      this.player.char.root.position.copy(this.player.pos);
      this.player.char.root.rotation.set(0, this.player.facing, 0);
      this.player.char.update(dt);
      this.contact.state.talk = 1;
      this.mission.update(dt);
      if (this.mission.current?.id !== 'contact') { this.contact.state.talk = 0; }
    } else if (c.name === 'finale') {
      const b = this.speedboat;
      if (c.t < 0.05) {
        this.hud.setFade(true);
      }
      if (c.t > 0.9 && !c.boarded) {
        c.boarded = true;
        this.hud.setFade(false);
        b.position.copy(MARINA.extraction); b.position.y = -0.2;
        b.rotation.y = Math.PI * 0.78;
        this.npcs.clearGuards();
        if (this.atm.presetName !== 'golden') this.atm.setPreset('golden');
      }
      if (c.boarded) {
        const sp = Math.min(22, (c.t - 0.9) * 6);
        const dir = new THREE.Vector3(Math.sin(b.rotation.y), 0, Math.cos(b.rotation.y));
        b.position.addScaledVector(dir, sp * dt);
        b.rotation.z = Math.sin(c.t * 2) * 0.03;
        b.rotation.x = -0.06 - Math.min(0.08, sp * 0.004);
        b.position.y = -0.2 + Math.sin(c.t * 3) * 0.05;
        this.player.char.root.position.copy(b.position).add(new THREE.Vector3(0, 0.55, 0));
        this.player.char.root.rotation.set(0, b.rotation.y, 0);
        const st = this.player.char.state; st.sit = 1; st.armed = false;
        this.player.char.update(dt);
        if (Math.random() < sp * dt * 0.6) this.fx.dustBurst(b.position.clone().addScaledVector(dir, -4).setY(0.2), 2, new THREE.Color(0.95, 0.97, 1));
        const cam = b.position.clone().addScaledVector(dir, -14 - c.t * 0.8).add(new THREE.Vector3(6, 4 + c.t * 0.3, 0));
        this.camera.position.lerp(cam, Math.min(1, dt * 2));
        this.camera.lookAt(b.position.clone().add(new THREE.Vector3(0, 1.5, 0)));
        this.camera.fov = 45; this.camera.updateProjectionMatrix();
        this.gfx.dof.cocMaterial.focusDistance = this.camera.position.distanceTo(b.position);
        this.gfx.dof.cocMaterial.focusRange = 12;
        if (c.t > 4 && !c.card) { c.card = true; this.hud.titleCardShow('OPERATION KESTREL', 'Mission Complete', 'The drive is secure. Varga is not.'); }
        if (c.t > 11 && !c.stats) {
          c.stats = true;
          this.hud.titleCardHide();
          this.showStats();
        }
      }
    }
  }

  showStats() {
    const s = this.player.stats;
    const t = this.time - this.mission.startTime;
    const acc = s.shots ? Math.round((s.hits / s.shots) * 100) : 100;
    $('stats').innerHTML = `
      <span>Time</span><b>${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}</b>
      <span>Shots fired</span><b>${s.shots}</b>
      <span>Accuracy</span><b>${acc}%</b>
      <span>Takedowns</span><b>${s.kills}</b>
      <span>Headshots</span><b>${s.headshots}</b>
      <span>Rating</span><b>${acc > 60 && t < 600 ? 'SHADOW' : acc > 40 ? 'OPERATIVE' : 'RECRUIT'}</b>`;
    $('complete').classList.remove('hidden');
    this.hud.setLetterbox(false);
    this.state = 'complete';
    this.input.exitLock();
    this.cut = null;
    this.gfx.dofPass.enabled = false;
    // put the player back on the quay for free roam
    const ex = MARINA.extraction;
    this.player.spawn(ex.x - 6, ex.z - 6, Math.PI);
    this.mission.step = 99;
    this.hud.setObjective('Explore Port Céleste.', 'FREE ROAM');
  }

  // ---------------------------------------------------------- game hooks
  onShot(pos, suppressed) { this.npcs.onShot(pos, suppressed, this); }
  onImpact(pos) { this.npcs.alertNear(pos, 10, this); }
  onAlarm() { this.hud.notify('', 'You\'ve been spotted', 2); audio.targetIntensity = 1; }
  onCivilianHit() { }
  onGuardKilled() { }

  spawnVillaGuards() {
    if (this.npcs.guards.length) return;
    const gs = this.npcs.spawnGuards(10, VILLA_INFO.center, true);
    // two gate guards stand still
    const gate = VILLA_INFO.gate.clone().add(new THREE.Vector3(14, 0, 0));
    const extra = this.npcs.spawnGuards(2, gate, true);
    extra.forEach((g, i) => { g.place(gate.x + 2, gate.z - 6 + i * 12, -Math.PI / 2); g.idleT = 1e9; });
    gs.forEach((g) => g.place(g.pos.x, g.pos.z, g.facing));
  }

  spawnReinforcements() {
    this.npcs.spawnGuards(5, VILLA_INFO.gate.clone().add(new THREE.Vector3(-10, 0, 0)), false).forEach((g) => { g.lastKnown = this.player.pos.clone(); });
  }

  onPlayerDeath() {
    this.hud.notify('', 'Mission Failed', 3);
    audio.targetIntensity = 0;
    setTimeout(() => {
      this.hud.setFade(true);
      setTimeout(() => {
        const cp = this.mission.checkpoint;
        if (this.player.car) this.player.car = null;
        if (cp) this.player.spawn(cp.pos.x, cp.pos.z, cp.facing);
        else this.player.spawn(-26, coastZ(-26) - 7, Math.PI);
        this.player.char.root.rotation.set(0, 0, 0);
        this.player.mag = 12; this.player.reserve = Math.max(this.player.reserve, 48);
        for (const g of this.npcs.guards) if (!g.dead) { g.state = 'patrol'; g.detect = 0; }
        this.npcs.alarm = false;
        this.hud.setFade(false);
      }, 1100);
    }, 2500);
  }

  // ------------------------------------------------------------ vehicles
  nearestCar(pos) {
    let best = null, bd = 3.4;
    for (const c of this.cars) {
      const d = Math.min(c.pos.distanceTo(pos), c.doorPosition(new THREE.Vector3()).setY(c.pos.y).distanceTo(pos));
      if (d < bd) { bd = d; best = { car: c }; }
    }
    for (const f of this.fleet.cars) {
      if (f.hidden) continue;
      const d = Math.hypot(f.x - pos.x, f.z - pos.z);
      if (d < bd) { bd = d; best = { fleet: f }; }
    }
    return best;
  }

  enterCar(near) {
    let car = near.car;
    if (near.fleet) {
      const f = near.fleet;
      f.hidden = true;
      this.fleet.write(f); this.fleet.commit();
      if (f.box) { f.box.hw = 0; f.box.hd = 0; f.box.y1 = -999; }
      car = new Car(this.scene, f.color, { lights: true });
      car.place(f.x, f.z, f.heading);
      if (f.traffic) { car.vel.set(Math.sin(f.heading) * f.speed, Math.cos(f.heading) * f.speed); }
      this.cars.push(car);
      if (this.cars.length > 6) {
        const old = this.cars.find((c) => c !== this.heroCar && c !== car);
        if (old) { this.scene.remove(old.root); this.cars.splice(this.cars.indexOf(old), 1); }
      }
    }
    this.player.car = car;
    this.player.crouch = false;
    this.player.vel.set(0, 0, 0);
    audio.thud(0.25);
  }

  exitCar() {
    const car = this.player.car;
    if (Math.abs(car.speed) > 8) return;
    const door = car.doorPosition(new THREE.Vector3());
    const p = new THREE.Vector3(door.x, car.pos.y, door.z);
    collision.resolveCircle(p, 0.4, p.y, 1.8, 0.5);
    this.player.car = null;
    this.player.pos.set(p.x, collision.groundAt(p.x, p.z, car.pos.y + 1.5), p.z);
    this.player.facing = car.heading;
    this.player.char.state.sit = 0;
    car.speed = 0;
    audio.thud(0.25);
  }

  // -------------------------------------------------------------- update
  updatePlay(dt, inp) {
    const p = this.player;
    if (inp.time) { const l = this.atm.nextPreset(); this.hud.notify('TIME OF DAY', l, 2); setTimeout(() => this.tLabels?.(), 10); }
    if (inp.hud) this.hud.togglePhoto();
    if (inp.cine) this.rig.cine = !this.rig.cine;
    if (inp.pause) { this.input.exitLock(); this.pause(); return; }

    // vehicles
    let prompt = '';
    if (!p.dead) {
      if (p.car) {
        if (inp.enter) this.exitCar();
      } else {
        const near = this.nearestCar(p.pos);
        if (near) {
          prompt = '<kbd>F</kbd> ' + (near.car === this.heroCar ? 'Drive' : near.fleet?.traffic ? 'Commandeer vehicle' : 'Take vehicle');
          if (inp.enter) { this.enterCar(near); prompt = ''; }
        }
      }
    }
    if (this.mission.current?.id !== 'safe') this.hud.setPrompt(prompt);

    p.update(dt, inp, this.rig, this);
    for (const c of this.cars) if (c !== p.car) c.update(dt, null, this.night);
    this.rig.update(dt, inp, p);

    // player car vs traffic
    const center = p.car ? p.car.pos : p.pos;
    for (const t of this.traffic.cars) {
      if (t.hidden) continue;
      const dx = t.x - center.x, dz = t.z - center.z;
      const d = Math.hypot(dx, dz);
      if (p.car && d < 2.8) {
        const nx = dx / (d || 1), nz = dz / (d || 1);
        const vn = p.car.vel.x * nx + p.car.vel.y * nz;
        p.car.pos.x -= nx * (2.8 - d); p.car.pos.z -= nz * (2.8 - d);
        if (vn > 0) { p.car.vel.x -= nx * vn * 1.4; p.car.vel.y -= nz * vn * 1.4; if (vn > 4) { audio.crash(vn); this.rig.shake(Math.min(0.6, vn * 0.04)); } }
        t.stunned = 3; t.speed *= 0.3;
      } else if (!p.car && d < 1.8 && t.speed > 3 && !p.dead) {
        p.damage(25, new THREE.Vector3(t.x, 0, t.z));
        p.vel.x += -Math.sin(t.heading) * -6; p.vel.z += -Math.cos(t.heading) * -6; p.vel.y = 3;
        t.stunned = 3;
      } else if (!p.car && d < 9 && t.speed > 1) {
        // brake for the pedestrian ahead
        const fx = Math.sin(t.heading), fz = Math.cos(t.heading);
        if (-(dx * fx + dz * fz) > 0 && Math.abs(-dx * fz + dz * fx) < 2.5) t.stunned = Math.max(t.stunned || 0, 0.5);
      }
    }

    if (this.mode === 'story') this.mission.update(dt);
    this.inputState = inp;
  }

  updateNightSystems(dt) {
    const n = this.atm.nightFactor;
    if (Math.abs(n - this.night) > 0.001 || !this.nightInit) {
      this.night = n; this.nightInit = true;
      updateNight(n);
      this.fleet.setNight(n);
    }
    const beam = CITY_STATE.beam;
    if (beam) { beam.rotation.y += dt * 0.9; beam.material.opacity = n * 0.12; }
    if (CASINO.jet) CASINO.jet.scale.y = 1 + Math.sin(this.time * 3) * 0.06;
    this.lampTimer -= dt;
    if (this.lampTimer <= 0) {
      this.lampTimer = 0.4;
      const c = this.camera.position;
      const lamps = n > 0.05 ? CITY_STATE.lamps.map((l) => [l, (l.hx - c.x) ** 2 + (l.hz - c.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, this.lampLights.length) : [];
      this.lampLights.forEach((L, i) => {
        const e = lamps[i];
        if (e && e[1] < 120 * 120) { L.position.set(e[0].hx, e[0].hy - 0.3, e[0].hz); L.intensity = n * 55; }
        else L.intensity = 0;
      });
    }
    if (VILLA_INFO.studyLight) VILLA_INFO.studyLight.intensity = 3 + n * 8;
  }

  applyPresetVisuals() {
    const s = this.atm.state;
    this.gfx.setExposure(s.exposure);
    this.gfx.setGrade(s.grade);
    this.gfx.bloom.intensity = s.bloom;
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    let dt = this.clock.getDelta();
    if (dt > 0.1) dt = 0.1;
    this.time += dt;
    G.uTime.value = this.time;
    const inp = this.input.frame();
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) { this.fpsShow = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; }

    if (this.state === 'menu') {
      this.setupMenuCamera(this.time);
      this.player.char.root.visible = false;
    } else if (this.state === 'intro') {
      this.player.char.root.visible = true;
      this.player.char.root.position.copy(this.player.pos);
      this.player.char.root.rotation.set(0, this.player.facing, 0);
      this.updateIntro(dt, inp);
    } else if (this.state === 'play') {
      this.player.char.root.visible = true;
      this.updatePlay(dt, inp);
    } else if (this.state === 'cutscene') {
      this.updateCutscene(dt);
    }

    if (this.state !== 'paused' && this.state !== 'loading') {
      const focus = this.state === 'menu' ? new THREE.Vector3(-20, 0, 120) : (this.player.car ? this.player.car.pos : this.player.pos);
      if (this.state === 'play' || this.state === 'cutscene' || this.state === 'intro') {
        this.npcs.update(dt, this);
        this.traffic.update(dt, focus, [{ x: focus.x, z: focus.z }, ...this.traffic.cars.filter((c) => !c.hidden)]);
        this.contact.update(dt);
      } else {
        this.traffic.update(dt, focus, this.traffic.cars);
      }
      this.fx.update(dt);
      this.atm.update(dt, focus, this.camera);
      if (this.atm.t < 1 || !this.presetApplied) { this.applyPresetVisuals(); this.presetApplied = this.atm.t >= 1; }
      this.updateNightSystems(dt);
    }
    this.atm.sky.position.copy(this.camera.position);

    // HUD + audio
    if (this.state === 'play' || this.state === 'cutscene') {
      const p = this.player;
      const tgt = this.mode === 'story' ? this.mission.target() : null;
      this.hud.waypoint(this.state === 'play' ? tgt : null, this.camera);
      const markers = [];
      if (tgt) markers.push({ type: 'objective', x: tgt.x, z: tgt.z, clamp: true });
      for (const g of this.npcs.guards) if (!g.dead && (g.state === 'combat' || g.pos.distanceTo(p.pos) < 45)) markers.push({ type: 'enemy', x: g.pos.x, z: g.pos.z, alert: g.state === 'combat' });
      if (!p.car) markers.push({ type: 'car', x: this.heroCar.pos.x, z: this.heroCar.pos.z, clamp: false });
      const c = p.car ? p.car.pos : p.pos;
      this.hud.drawMinimap(c, this.rig.yaw, markers, p.car ? 0.6 : 1);
      this.hud.update(dt, {
        health: p.health, ammo: p.mag, reserve: p.reserve, inCar: !!p.car, speed: p.car?.speed || 0, gear: p.car?.gear || 1, rpm: p.car?.rpm || 0,
        showCross: this.state === 'play' && (p.aimBlend > 0.2 || (p.fireHold || 0) > 0), spread: p.spread, alert: this.npcs.alarm && this.mission.current?.id !== 'finale', fps: this.fpsShow + ' FPS',
      });
      const dmg = Math.max(this.hud.damageT * 1.4, (1 - p.health / 100) * 0.6);
      this.gfx.grade.uniforms.get('damage').value = dmg;
      audio.updateEngine(!!p.car, p.car?.rpm || 0, p.carInput?.throttle || 0, p.car?.slip || 0);
    } else {
      audio.updateEngine(false, 0, 0, 0);
      this.gfx.grade.uniforms.get('damage').value = 0;
    }
    if (audio.ctx) {
      const pos = this.state === 'menu' ? this.camera.position : this.player.pos;
      const sea = Math.max(0, 1 - Math.max(0, inlandDist(pos.x, pos.z)) / 200);
      audio.updateAmbience(sea, inCity(pos.x, pos.z) ? 1 : 0.2, pos.y);
    }

    this.ocean.update(this.camera);
    this.gfx.render(dt);
  }
}

const game = new Game();
window.__game = game;
game.load().catch((e) => {
  console.error(e);
  $('load-text').textContent = 'Error: ' + e.message;
});
