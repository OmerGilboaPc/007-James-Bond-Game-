import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { G } from '../core/shaderPatch.js';

// ---------------------------------------------------------------------------
// Time-of-day presets
// ---------------------------------------------------------------------------
const C = (r, g, b) => new THREE.Color(r, g, b);
export const PRESETS = {
  golden: {
    label: 'Golden Hour', elev: 5.5, azim: -32, turbidity: 6.5, rayleigh: 2.6, mieC: 0.007, mieG: 0.9,
    clouds: 0.38, cloudDensity: 0.5, skyGain: 1.0,
    sunColor: C(1.0, 0.64, 0.36), sunI: 3.6, hemiSky: C(0.5, 0.58, 0.75), hemiGround: C(0.4, 0.28, 0.2), hemiI: 0.2, envI: 0.42,
    fogColor: C(0.62, 0.5, 0.44), fogSky: C(0.42, 0.52, 0.7), fogSun: C(1.0, 0.6, 0.32), fogDensity: 0.00065, fogFalloff: 0.011,
    exposure: 0.95, night: 0, horizon: C(1.0, 0.66, 0.44), zenith: C(0.22, 0.36, 0.62), bloom: 0.85,
    grade: { warm: 0.06, sat: 1.1, contrast: 1.08 },
  },
  midday: {
    label: 'Riviera Noon', elev: 58, azim: -15, turbidity: 3.2, rayleigh: 1.1, mieC: 0.004, mieG: 0.8,
    clouds: 0.28, cloudDensity: 0.45, skyGain: 1.0,
    sunColor: C(1.0, 0.95, 0.88), sunI: 4.4, hemiSky: C(0.6, 0.72, 0.95), hemiGround: C(0.45, 0.38, 0.3), hemiI: 0.2, envI: 0.4,
    fogColor: C(0.62, 0.72, 0.85), fogSky: C(0.55, 0.68, 0.88), fogSun: C(1.0, 0.95, 0.85), fogDensity: 0.00045, fogFalloff: 0.01,
    exposure: 0.52, night: 0, horizon: C(0.75, 0.84, 0.95), zenith: C(0.2, 0.42, 0.8), bloom: 0.5,
    grade: { warm: 0.0, sat: 1.06, contrast: 1.06 },
  },
  dusk: {
    label: 'Blue Hour', elev: -2.2, azim: -36, turbidity: 4, rayleigh: 3.0, mieC: 0.005, mieG: 0.85,
    clouds: 0.32, cloudDensity: 0.45, skyGain: 1.6,
    sunColor: C(0.55, 0.45, 0.6), sunI: 0.5, hemiSky: C(0.3, 0.38, 0.6), hemiGround: C(0.18, 0.14, 0.14), hemiI: 0.45, envI: 1.4,
    fogColor: C(0.18, 0.2, 0.3), fogSky: C(0.2, 0.26, 0.42), fogSun: C(0.7, 0.42, 0.32), fogDensity: 0.0012, fogFalloff: 0.012,
    exposure: 1.9, night: 0.75, horizon: C(0.6, 0.42, 0.42), zenith: C(0.06, 0.1, 0.24), bloom: 1.1,
    grade: { warm: -0.02, sat: 1.08, contrast: 1.1 },
  },
  night: {
    label: 'Midnight', elev: -18, azim: -36, turbidity: 2, rayleigh: 1, mieC: 0.003, mieG: 0.8,
    clouds: 0.25, cloudDensity: 0.4, skyGain: 1.0,
    sunColor: C(0.5, 0.62, 1.0), sunI: 0.42, hemiSky: C(0.2, 0.26, 0.45), hemiGround: C(0.08, 0.07, 0.07), hemiI: 0.4, envI: 1.5,
    fogColor: C(0.035, 0.045, 0.08), fogSky: C(0.04, 0.06, 0.12), fogSun: C(0.1, 0.12, 0.2), fogDensity: 0.0013, fogFalloff: 0.012,
    exposure: 2.6, night: 1, horizon: C(0.07, 0.08, 0.14), zenith: C(0.01, 0.015, 0.04), bloom: 1.25,
    grade: { warm: -0.04, sat: 1.0, contrast: 1.12 },
    moon: true,
  },
};
export const PRESET_ORDER = ['golden', 'dusk', 'night', 'midday'];

function makeSkyMaterial() {
  const sky = new Sky();
  const mat = sky.material;
  mat.uniforms.skyGain = { value: 1 };
  mat.uniforms.nightF = { value: 0 };
  mat.uniforms.nightHorizon = { value: new THREE.Color(0.05, 0.07, 0.13) };
  mat.uniforms.nightZenith = { value: new THREE.Color(0.004, 0.008, 0.02) };
  mat.uniforms.moonDir = { value: new THREE.Vector3(0.3, 0.5, -0.8).normalize() };
  mat.fragmentShader = mat.fragmentShader.replace(
    'gl_FragColor = vec4( texColor, 1.0 );',
    `
    texColor = min( texColor * skyGain, vec3( 14.0 ) );
    if ( nightF > 0.0 ) {
      float up = max( direction.y, 0.0 );
      vec3 ns = mix( nightHorizon, nightZenith, pow( up, 0.45 ) );
      vec3 sd = direction * 380.0;
      vec3 cell = floor( sd );
      float h = fract( sin( dot( cell, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
      float tw = 0.6 + 0.4 * sin( time * 0.0 + h * 80.0 );
      float star = step( 0.9965, h ) * smoothstep( 0.42, 0.0, length( fract( sd ) - 0.5 ) ) * tw * smoothstep( 0.0, 0.25, up );
      float mc = dot( direction, moonDir );
      float moon = smoothstep( 0.99965, 0.99975, mc ) * 6.0 + pow( max( mc, 0.0 ), 400.0 ) * 0.35 + pow( max( mc, 0.0 ), 12.0 ) * 0.03;
      texColor = mix( texColor, ns + vec3( star * 1.6 ) + vec3( 0.85, 0.9, 1.0 ) * moon, nightF );
    }
    gl_FragColor = vec4( texColor, 1.0 );`
  ).replace('uniform float time;', 'uniform float time;\nuniform float skyGain;\nuniform float nightF;\nuniform vec3 nightHorizon;\nuniform vec3 nightZenith;\nuniform vec3 moonDir;');
  return sky;
}

function flareTex(kind) {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  if (kind === 0) {
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,240,220,1)'); g.addColorStop(0.08, 'rgba(255,220,170,0.8)');
    g.addColorStop(0.25, 'rgba(255,170,90,0.18)'); g.addColorStop(1, 'rgba(255,140,60,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    // anamorphic streak
    const sg = ctx.createLinearGradient(0, 0, S, 0);
    sg.addColorStop(0, 'rgba(255,190,140,0)'); sg.addColorStop(0.5, 'rgba(255,220,190,0.7)'); sg.addColorStop(1, 'rgba(255,190,140,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, S / 2 - 1.5, S, 3);
  } else if (kind === 1) {
    const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.0)'); g.addColorStop(0.85, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  } else {
    // hexagonal ghost
    ctx.translate(S / 2, S / 2);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; ctx.lineTo(Math.cos(a) * S * 0.45, Math.sin(a) * S * 0.45); }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
export class Atmosphere {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sky = makeSkyMaterial();
    this.sky.scale.setScalar(20000);
    this.sky.layers.enable(1);
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // separate sky for environment capture
    this.envScene = new THREE.Scene();
    this.envSky = makeSkyMaterial();
    this.envSky.scale.setScalar(900);
    this.envScene.add(this.envSky);
    // warm ground bounce plane in env so reflections aren't black below horizon
    this.envGround = new THREE.Mesh(new THREE.CircleGeometry(800, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3a3028 }));
    this.envGround.position.y = -30;
    this.envScene.add(this.envGround);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2;
    const sc = this.sun.shadow.camera;
    sc.near = 1; sc.far = 900;
    this.shadowExtent = 130;
    sc.left = -this.shadowExtent; sc.right = this.shadowExtent; sc.top = this.shadowExtent; sc.bottom = -this.shadowExtent;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.3);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xffffff, 0.001);
    scene.fog = this.fog;

    // lens flare on the sun
    this.flare = new Lensflare();
    const f0 = flareTex(0), f1 = flareTex(1), f2 = flareTex(2);
    this.flare.addElement(new LensflareElement(f0, 300, 0, new THREE.Color(0.55, 0.45, 0.36)));
    this.flare.addElement(new LensflareElement(f1, 140, 0.35, new THREE.Color(0.3, 0.4, 0.5)));
    this.flare.addElement(new LensflareElement(f2, 70, 0.55, new THREE.Color(1.0, 0.6, 0.35)));
    this.flare.addElement(new LensflareElement(f2, 120, 0.75, new THREE.Color(0.5, 0.9, 0.7)));
    this.flare.addElement(new LensflareElement(f1, 200, 1.0, new THREE.Color(0.4, 0.32, 0.45)));
    this.flareLight = new THREE.Object3D();
    this.flareLight.add(this.flare);
    scene.add(this.flareLight);

    this.sunDir = new THREE.Vector3();
    this.state = {};
    this.from = null; this.to = null; this.t = 1; this.dur = 1;
    this.presetName = 'golden';
    this.envTimer = 0;
    this.envTex = null;
    this.cloudTime = 0;
    this.apply(PRESETS.golden);
    this.regenEnv();
  }

  setPreset(name, instant = false) {
    this.presetName = name;
    const p = PRESETS[name];
    if (instant) { this.apply(p); this.regenEnv(); this.t = 1; return; }
    this.from = this.snapshot();
    this.to = p; this.t = 0; this.dur = 3.5;
  }

  nextPreset() {
    const i = PRESET_ORDER.indexOf(this.presetName);
    const n = PRESET_ORDER[(i + 1) % PRESET_ORDER.length];
    this.setPreset(n);
    return PRESETS[n].label;
  }

  snapshot() {
    const s = {};
    for (const k in this.state) s[k] = this.state[k]?.clone ? this.state[k].clone() : this.state[k];
    s.grade = { ...this.state.grade };
    return s;
  }

  apply(p) {
    for (const k in p) this.state[k] = p[k]?.clone ? p[k].clone() : p[k];
    this.state.grade = { ...p.grade };
    this.commit();
  }

  lerpState(a, b, t) {
    const s = this.state;
    for (const k in b) {
      const va = a[k], vb = b[k];
      if (typeof vb === 'number') s[k] = va + (vb - va) * t;
      else if (vb?.isColor) s[k] = va.clone().lerp(vb, t);
    }
    s.grade = {};
    for (const k in b.grade) s.grade[k] = a.grade[k] + (b.grade[k] - a.grade[k]) * t;
    s.moon = t > 0.5 ? b.moon : a.moon;
    this.commit();
  }

  commit() {
    const s = this.state;
    const el = THREE.MathUtils.degToRad(s.elev), az = THREE.MathUtils.degToRad(s.azim);
    this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    for (const sky of [this.sky, this.envSky]) {
      const u = sky.material.uniforms;
      u.sunPosition.value.copy(this.sunDir);
      u.turbidity.value = s.turbidity; u.rayleigh.value = s.rayleigh;
      u.mieCoefficient.value = s.mieC; u.mieDirectionalG.value = s.mieG;
      u.cloudCoverage.value = s.clouds; u.cloudDensity.value = s.cloudDensity;
      u.cloudElevation.value = 0.6; u.cloudScale.value = 0.00022;
      u.skyGain.value = s.skyGain;
      u.nightF.value = s.night;
    }
    // light direction: sun when up, moon otherwise
    const night = s.night;
    this.lightDir = this.sunDir.clone();
    if (this.sunDir.y < 0.05) {
      const moon = this.sky.material.uniforms.moonDir.value;
      this.lightDir.copy(this.sunDir).lerp(moon, THREE.MathUtils.smoothstep(0.05, -0.12, this.sunDir.y)).normalize();
      if (this.lightDir.y < 0.15) { this.lightDir.y = 0.15; this.lightDir.normalize(); }
    }
    this.sun.color.copy(s.sunColor);
    this.sun.intensity = s.sunI;
    this.hemi.color.copy(s.hemiSky); this.hemi.groundColor.copy(s.hemiGround); this.hemi.intensity = s.hemiI;
    this.scene.environmentIntensity = s.envI;
    this.fog.color.copy(s.fogColor);
    this.fog.density = s.fogDensity;
    G.fogSunDir.value.copy(this.sunDir.y > -0.1 ? this.sunDir : this.lightDir);
    G.fogSunColor.value.copy(s.fogSun);
    G.fogSkyColor.value.copy(s.fogSky);
    G.fogHeightFalloff.value = s.fogFalloff;
    this.envGround.material.color.copy(s.fogColor).multiplyScalar(0.35);
    this.nightFactor = night;
    this.flare.visible = this.sunDir.y > -0.01 && night < 0.5;
  }

  regenEnv() {
    if (this.envTex) this.envTex.dispose();
    this.envTex = this.pmrem.fromScene(this.envScene, 0, 1, 2000).texture;
    this.scene.environment = this.envTex;
  }

  update(dt, focus, camera) {
    this.cloudTime += dt;
    this.sky.material.uniforms.time.value = this.cloudTime * 1.0;
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.dur);
      const e = this.t * this.t * (3 - 2 * this.t);
      this.lerpState(this.from, this.to, e);
      this.envTimer += dt;
      if (this.envTimer > 0.35 || this.t >= 1) { this.envTimer = 0; this.regenEnv(); }
    }
    // shadow camera follows focus with texel snapping
    const ext = this.shadowExtent;
    const dist = 400;
    const texel = (ext * 2) / this.sun.shadow.mapSize.x;
    const ld = this.lightDir;
    // build light basis
    const fwd = ld.clone().negate();
    const up = Math.abs(fwd.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const up2 = new THREE.Vector3().crossVectors(fwd, right).normalize();
    let rx = focus.dot(right), uy = focus.dot(up2);
    const fz = focus.dot(fwd);
    rx = Math.round(rx / texel) * texel; uy = Math.round(uy / texel) * texel;
    const center = right.multiplyScalar(rx).add(up2.multiplyScalar(uy)).add(fwd.clone().multiplyScalar(fz));
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(ld, dist);
    this.sun.target.updateMatrixWorld();

    // flare far along sun dir from camera
    if (camera) this.flareLight.position.copy(camera.position).addScaledVector(this.sunDir, 8000);
  }
}
