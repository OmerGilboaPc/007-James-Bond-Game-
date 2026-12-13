import * as THREE from 'three';
import { WORLD, roads, coastZ, heightAt, VILLA } from '../world/layout.js';
import { CITY_STATE } from '../world/city.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.el = $('hud');
    this.objText = $('obj-text');
    this.objBox = $('objective');
    this.objLabel = $('obj-label');
    this.notifyEl = $('notify');
    this.wp = $('waypoint');
    this.wpDist = $('wp-dist');
    this.cross = $('crosshair');
    this.hit = $('hitmarker');
    this.prompt = $('prompt');
    this.hold = $('hold');
    this.holdRing = $('hold-ring');
    this.sub = $('subtitle');
    this.health = $('health-fill');
    this.ammo = $('ammo');
    this.ammoRes = $('ammo-res');
    this.weapon = $('weapon');
    this.speedo = $('speedo');
    this.spd = $('spd');
    this.gear = $('gear');
    this.rpm = $('rpm-fill');
    this.alertEl = $('alert');
    this.fps = $('fps');
    this.mm = $('minimap');
    this.mctx = this.mm.getContext('2d');
    this.letterbox = $('letterbox');
    this.fade = $('fade');
    this.titleCard = $('title-card');
    this.subQueue = [];
    this.subT = 0;
    this.notifyT = 0;
    this.hitT = 0;
    this.damageT = 0;
    this.photo = false;
    this.buildMap();
  }

  show(v) { this.el.classList.toggle('hidden', !v); }
  togglePhoto() { this.photo = !this.photo; this.el.classList.toggle('photo', this.photo); }

  // pre-rendered world map
  buildMap() {
    const S = 1024;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(S, S);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = -WORLD.half + (i / S) * WORLD.size, z = -WORLD.half + (j / S) * WORLD.size;
      const h = heightAt(x, z);
      const k = (j * S + i) * 4;
      if (h < 0) {
        const d = Math.min(1, -h / 30);
        img.data[k] = 18 - d * 10; img.data[k + 1] = 44 - d * 20; img.data[k + 2] = 58 - d * 22;
      } else {
        const v = Math.min(1, h / 200);
        img.data[k] = 52 + v * 40; img.data[k + 1] = 56 + v * 36; img.data[k + 2] = 52 + v * 30;
      }
      img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const toPx = (x) => ((x + WORLD.half) / WORLD.size) * S;
    // roads
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const pass of [0, 1]) {
      for (const r of roads) {
        ctx.beginPath();
        r.pts.forEach((p, i) => (i ? ctx.lineTo(toPx(p.x), toPx(p.z)) : ctx.moveTo(toPx(p.x), toPx(p.z))));
        ctx.strokeStyle = pass ? (r.type === 'boulevard' ? '#d9cdb0' : '#bdb7aa') : 'rgba(0,0,0,0.5)';
        ctx.lineWidth = (r.width / WORLD.size) * S * (pass ? 1.4 : 2.2);
        ctx.stroke();
      }
    }
    // buildings
    ctx.fillStyle = 'rgba(120,118,110,0.9)';
    for (const b of CITY_STATE.buildings) {
      ctx.save();
      ctx.translate(toPx(b.x), toPx(b.z));
      ctx.rotate(-b.ang);
      const w = (b.hw * 2 / WORLD.size) * S, d = (b.hd * 2 / WORLD.size) * S;
      ctx.fillRect(-w / 2, -d / 2, w, d);
      ctx.restore();
    }
    // villa
    ctx.strokeStyle = 'rgba(212,178,122,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(toPx(VILLA.x), toPx(VILLA.z), (VILLA.r / WORLD.size) * S, 0, Math.PI * 2); ctx.stroke();
    this.map = c;
    this.mapScale = S / WORLD.size;
  }

  drawMinimap(center, yaw, markers, zoom = 1) {
    const ctx = this.mctx, W = this.mm.width, R = W / 2;
    ctx.save();
    ctx.clearRect(0, 0, W, W);
    ctx.beginPath(); ctx.arc(R, R, R, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#0c1418'; ctx.fillRect(0, 0, W, W);
    const ppm = 1.6 * zoom; // pixels per metre on the minimap canvas (440px)
    ctx.translate(R, R);
    ctx.rotate(Math.PI + yaw);
    const s = ppm / this.mapScale;
    ctx.scale(s, s);
    const px = (center.x + WORLD.half) * this.mapScale, pz = (center.z + WORLD.half) * this.mapScale;
    ctx.drawImage(this.map, -px, -pz);
    ctx.restore();
    // markers
    ctx.save();
    ctx.beginPath(); ctx.arc(R, R, R, 0, Math.PI * 2); ctx.clip();
    const cos = Math.cos(Math.PI + yaw), sin = Math.sin(Math.PI + yaw);
    const proj = (wx, wz) => {
      const dx = (wx - center.x) * ppm, dz = (wz - center.z) * ppm;
      return [R + dx * cos - dz * sin, R + dx * sin + dz * cos];
    };
    for (const m of markers) {
      let [x, y] = proj(m.x, m.z);
      const dx = x - R, dy = y - R, d = Math.hypot(dx, dy);
      const edge = R - 16;
      if (d > edge) { if (!m.clamp) continue; x = R + (dx / d) * edge; y = R + (dy / d) * edge; }
      ctx.save();
      ctx.translate(x, y);
      if (m.type === 'objective') {
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#d4b27a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
        ctx.fillRect(-9, -9, 18, 18); ctx.strokeRect(-9, -9, 18, 18);
      } else if (m.type === 'enemy') {
        ctx.fillStyle = m.alert ? '#ff4a3d' : 'rgba(255,120,100,0.8)';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
      } else if (m.type === 'car') {
        ctx.fillStyle = '#8fd3ff';
        ctx.fillRect(-7, -5, 14, 10);
      }
      ctx.restore();
    }
    ctx.restore();
    // player arrow
    ctx.save();
    ctx.translate(R, R);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 6;
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 10); ctx.lineTo(0, 5); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fill();
    ctx.restore();
    // north tick
    const nx = R + Math.sin(-(Math.PI + yaw)) * -(R - 14), ny = R - Math.cos(-(Math.PI + yaw)) * (R - 14);
    ctx.fillStyle = '#d4b27a'; ctx.font = '600 20px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    // ring
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(R, R, R - 1, 0, Math.PI * 2); ctx.stroke();
  }

  setObjective(text, label = 'OBJECTIVE') {
    if (!text) { this.objBox.classList.remove('show'); return; }
    this.objLabel.textContent = label;
    this.objText.textContent = text;
    this.objBox.classList.remove('show');
    void this.objBox.offsetWidth;
    this.objBox.classList.add('show');
  }

  notify(top, main, dur = 3) {
    this.notifyEl.innerHTML = `<div class="n1">${top}</div><div class="n2">${main}</div>`;
    this.notifyEl.classList.add('show');
    this.notifyT = dur;
  }

  say(lines) {
    // lines: [[speaker, text, seconds]]
    for (const l of lines) this.subQueue.push(l);
  }

  get talking() { return this.subQueue.length > 0 || this.subT > 0; }

  hitmarker(kill) {
    this.hit.classList.toggle('kill', !!kill);
    this.hit.style.opacity = 1;
    this.hitT = 0.25;
  }

  damageFlash() { this.damageT = 0.5; }

  setPrompt(html) {
    if (html) { this.prompt.innerHTML = html; this.prompt.classList.add('show'); }
    else this.prompt.classList.remove('show');
  }

  setHold(p) {
    if (p > 0) { this.hold.classList.add('show'); this.holdRing.style.strokeDashoffset = 100.5 * (1 - p); }
    else this.hold.classList.remove('show');
  }

  setLetterbox(on) { this.letterbox.classList.toggle('on', on); document.body.classList.toggle('cine', on); }
  setFade(on) { this.fade.classList.toggle('on', on); }
  titleCardShow(t1, t2, t3) {
    this.titleCard.innerHTML = `<div class="t1">${t1}</div><div class="t2">${t2}</div>${t3 ? `<div class="t3">${t3}</div>` : ''}`;
    this.titleCard.classList.add('show');
  }
  titleCardHide() { this.titleCard.classList.remove('show'); }

  waypoint(world, camera) {
    if (!world) { this.wp.classList.remove('show'); return; }
    const v = world.clone().add(new THREE.Vector3(0, 2.2, 0)).project(camera);
    const behind = v.z > 1;
    let x = (v.x * 0.5 + 0.5) * window.innerWidth, y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    if (behind) { x = window.innerWidth - x; y = window.innerHeight - 40; }
    const m = 50;
    x = Math.max(m, Math.min(window.innerWidth - m, x));
    y = Math.max(m, Math.min(window.innerHeight - m, y));
    this.wp.style.left = x + 'px'; this.wp.style.top = y + 'px';
    const d = world.distanceTo(camera.position);
    this.wpDist.textContent = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
    this.wp.classList.add('show');
  }

  update(dt, s) {
    // s: { health, ammo, reserve, inCar, speed, gear, rpm, aiming, spread, alert, fps }
    this.health.style.width = s.health + '%';
    this.health.classList.toggle('low', s.health < 35);
    this.ammo.textContent = s.ammo;
    this.ammoRes.textContent = '/ ' + s.reserve;
    this.weapon.classList.toggle('hidden', s.inCar);
    this.speedo.classList.toggle('hidden', !s.inCar);
    if (s.inCar) {
      this.spd.textContent = Math.round(Math.abs(s.speed) * 3.6);
      this.gear.textContent = s.gear < 0 ? 'R' : Math.abs(s.speed) < 0.5 ? 'N' : s.gear;
      this.rpm.style.width = Math.min(100, s.rpm * 100) + '%';
    }
    this.cross.classList.toggle('show', !s.inCar && s.showCross);
    this.cross.style.setProperty('--s', 5 + s.spread * 600 + 'px');
    this.alertEl.classList.toggle('hidden', !s.alert);
    if (this.hitT > 0) { this.hitT -= dt; if (this.hitT <= 0) this.hit.style.opacity = 0; }
    if (this.notifyT > 0) { this.notifyT -= dt; if (this.notifyT <= 0) this.notifyEl.classList.remove('show'); }
    // subtitles
    if (this.subT > 0) {
      this.subT -= dt;
      if (this.subT <= 0) this.sub.classList.remove('show');
    } else if (this.subQueue.length) {
      const [who, text, sec] = this.subQueue.shift();
      this.sub.innerHTML = (who ? `<b>${who}</b>` : '') + text;
      this.sub.classList.add('show');
      this.subT = sec || Math.max(2.5, text.length * 0.065);
    }
    this.damageT = Math.max(0, this.damageT - dt);
    if (s.fps !== undefined) this.fps.textContent = s.fps;
  }
}
