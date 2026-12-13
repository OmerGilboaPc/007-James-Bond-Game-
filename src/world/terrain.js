import * as THREE from 'three';
import { WORLD, N, HF, heightAt, coastZ, inCity, roadMaskAt } from './layout.js';
import { TEX } from '../core/textures.js';
import { injectGlobals } from '../core/shaderPatch.js';
import { fbm, smoothstep } from '../core/noise.js';

// Splat map: R = urban paving, G = lawn, B = sand, A = dirt
export const SPLAT_RES = 512;
export const splat = new Uint8Array(SPLAT_RES * SPLAT_RES * 4);

export function paintSplat(fn) {
  // fn(x,z) -> [r,g,b,a] or null
  for (let j = 0; j < SPLAT_RES; j++) for (let i = 0; i < SPLAT_RES; i++) {
    const x = -WORLD.half + (i + 0.5) * (WORLD.size / SPLAT_RES);
    const z = -WORLD.half + (j + 0.5) * (WORLD.size / SPLAT_RES);
    const v = fn(x, z);
    if (!v) continue;
    const k = (j * SPLAT_RES + i) * 4;
    for (let c = 0; c < 4; c++) if (v[c] !== undefined && v[c] !== null) splat[k + c] = v[c];
  }
}

export function paintDisc(cx, cz, r, channel, value = 255) {
  const cell = WORLD.size / SPLAT_RES;
  const i0 = Math.floor((cx - r + WORLD.half) / cell), i1 = Math.ceil((cx + r + WORLD.half) / cell);
  const j0 = Math.floor((cz - r + WORLD.half) / cell), j1 = Math.ceil((cz + r + WORLD.half) / cell);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (i < 0 || j < 0 || i >= SPLAT_RES || j >= SPLAT_RES) continue;
    const x = -WORLD.half + (i + 0.5) * cell, z = -WORLD.half + (j + 0.5) * cell;
    if (Math.hypot(x - cx, z - cz) > r) continue;
    const k = (j * SPLAT_RES + i) * 4;
    for (let c = 0; c < 4; c++) splat[k + c] = 0;
    splat[k + channel] = value;
  }
}

export function paintRect(cx, cz, hw, hd, ang, channel, value = 255) {
  const cell = WORLD.size / SPLAT_RES;
  const R = Math.hypot(hw, hd);
  const i0 = Math.floor((cx - R + WORLD.half) / cell), i1 = Math.ceil((cx + R + WORLD.half) / cell);
  const j0 = Math.floor((cz - R + WORLD.half) / cell), j1 = Math.ceil((cz + R + WORLD.half) / cell);
  const c = Math.cos(ang), s = Math.sin(ang);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (i < 0 || j < 0 || i >= SPLAT_RES || j >= SPLAT_RES) continue;
    const x = -WORLD.half + (i + 0.5) * cell - cx, z = -WORLD.half + (j + 0.5) * cell - cz;
    const lx = x * c - z * s, lz = x * s + z * c;
    if (Math.abs(lx) > hw || Math.abs(lz) > hd) continue;
    const k = (j * SPLAT_RES + i) * 4;
    for (let q = 0; q < 4; q++) splat[k + q] = 0;
    splat[k + channel] = value;
  }
}

export function baseSplat() {
  paintSplat((x, z) => {
    const d = coastZ(x) - z;
    const h = heightAt(x, z);
    const sand = (1 - smoothstep(18, 34, d)) * (h < 6 ? 1 : 0);
    const urban = inCity(x, z) ? 1 : 0;
    const dirt = smoothstep(0.1, 0.5, fbm(x * 0.01, z * 0.01, 3, 21)) * (1 - urban);
    return [urban * 255 * (1 - sand), 0, Math.max(sand * 255, 0), dirt * 200];
  });
}

let splatTex;
export function terrainMaterial() {
  splatTex = new THREE.DataTexture(splat, SPLAT_RES, SPLAT_RES, THREE.RGBAFormat);
  splatTex.magFilter = THREE.LinearFilter; splatTex.minFilter = THREE.LinearFilter;
  splatTex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  const uniforms = {
    tSplat: { value: splatTex },
    tSand: { value: TEX.sand.map }, tSandN: { value: TEX.sand.normalMap },
    tGrass: { value: TEX.grass.map }, tGrassN: { value: TEX.grass.normalMap },
    tRock: { value: TEX.rock.map }, tRockN: { value: TEX.rock.normalMap },
    tPave: { value: TEX.pavers.map }, tPaveN: { value: TEX.pavers.normalMap },
    worldSize: { value: WORLD.size },
  };
  mat.onBeforeCompile = (shader) => {
    injectGlobals(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec3 vWNrm;
        uniform sampler2D tSplat, tSand, tSandN, tGrass, tGrassN, tRock, tRockN, tPave, tPaveN;
        uniform float worldSize;
        vec4 W; vec3 terrN; float terrRough;
        vec3 rockBiplanar(sampler2D t, vec3 p, vec3 n, float s){
          vec3 bw = pow(abs(n), vec3(4.0)); bw /= (bw.x+bw.y+bw.z);
          return texture2D(t, p.zy*s).rgb*bw.x + texture2D(t, p.xz*s).rgb*bw.y + texture2D(t, p.xy*s).rgb*bw.z;
        }
      `)
      .replace('#include <map_fragment>', `
        vec2 suv = (vWPos.xz + worldSize*0.5) / worldSize;
        vec4 sp = texture2D(tSplat, suv);
        vec3 wn = normalize(vWNrm);
        float slope = 1.0 - wn.y;
        vec2 uv = vWPos.xz;
        // anti-tiling: two scales
        vec3 grassA = texture2D(tGrass, uv*0.11).rgb;
        vec3 grassB = texture2D(tGrass, uv*0.013).rgb;
        vec3 grass = grassA * (grassB*1.6);
        // lawn = greener, irrigated
        vec3 lawn = grassA * vec3(0.55,0.95,0.45) * 1.15;
        vec3 dirt = grassA * vec3(0.95,0.78,0.6) * 0.85;
        vec3 sand = texture2D(tSand, uv*0.09).rgb * (0.85 + 0.3*texture2D(tSand, uv*0.011).r);
        vec3 pave = texture2D(tPave, uv*0.25).rgb * vec3(0.62, 0.6, 0.58);
        vec3 rock = rockBiplanar(tRock, vWPos, wn, 0.06) * (0.8 + 0.4*grassB.g) * vec3(0.6, 0.58, 0.55);
        float rockW = smoothstep(0.3, 0.55, slope + (grassB.r-0.4)*0.35);
        // maquis scrub: dark olive patches on the hills
        float scrubN = texture2D(tGrass, uv*0.004).g;
        float scrubW = smoothstep(0.12, 0.3, slope) * smoothstep(0.35, 0.6, scrubN + slope * 0.4) * (1.0 - sp.r);
        grass = mix(grass, grassA * vec3(0.42, 0.5, 0.26), scrubW * 0.85);
        float sandW = sp.b;
        float paveW = sp.r;
        float lawnW = sp.g;
        float dirtW = sp.a * (1.0 - paveW);
        vec3 col = grass;
        col = mix(col, dirt, dirtW);
        col = mix(col, lawn, lawnW);
        col = mix(col, sand, sandW);
        col = mix(col, pave, paveW);
        col = mix(col, rock, rockW * (1.0 - paveW*0.9));
        // wet sand near waterline
        col *= mix(1.0, 0.62, smoothstep(1.2, 0.2, vWPos.y) * sandW);
        diffuseColor.rgb *= col;
        W = vec4(rockW, sandW, paveW, lawnW);
        terrRough = mix(0.95, 0.85, paveW);
        terrRough = mix(terrRough, 0.55, smoothstep(1.2, 0.2, vWPos.y) * sandW);
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = terrRough;')
      .replace('#include <normal_fragment_maps>', `
        {
          vec3 ng = texture2D(tGrassN, uv*0.11).xyz*2.0-1.0;
          vec3 ns = texture2D(tSandN, uv*0.09).xyz*2.0-1.0;
          vec3 np = texture2D(tPaveN, uv*0.25).xyz*2.0-1.0;
          vec3 nr = texture2D(tRockN, (abs(wn.x)>abs(wn.z)? vWPos.zy : vWPos.xy)*0.06).xyz*2.0-1.0;
          vec3 nm = ng;
          nm = mix(nm, ns, W.y);
          nm = mix(nm, np, W.z);
          nm = mix(nm, nr * 1.6, W.x);
          vec3 T = normalize(vec3(1.0,0.0,0.0) - wn * wn.x);
          vec3 B = normalize(cross(wn, T));
          vec3 nw = normalize(wn + (T * nm.x - B * nm.y) * 0.9);
          normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
        }
      `);
  };
  mat.customProgramCacheKey = () => 'terrain';
  return mat;
}

export function buildTerrain(scene) {
  const mat = terrainMaterial();
  const chunks = 8;
  const seg = 62; // per chunk
  const csize = WORLD.size / chunks;
  const group = new THREE.Group();
  for (let cj = 0; cj < chunks; cj++) {
    for (let ci = 0; ci < chunks; ci++) {
      const x0 = -WORLD.half + ci * csize, z0 = -WORLD.half + cj * csize;
      const g = new THREE.BufferGeometry();
      const n = seg + 1;
      const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3);
      const index = [];
      let allUnder = true;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = x0 + (i / seg) * csize, z = z0 + (j / seg) * csize;
        const h = heightAt(x, z);
        if (h > -6) allUnder = false;
        const k = (j * n + i) * 3;
        pos[k] = x; pos[k + 1] = h; pos[k + 2] = z;
        const e = 2;
        const nx = heightAt(x - e, z) - heightAt(x + e, z), nz = heightAt(x, z - e) - heightAt(x, z + e);
        const l = Math.hypot(nx, 2 * e, nz);
        nor[k] = nx / l; nor[k + 1] = (2 * e) / l; nor[k + 2] = nz / l;
      }
      if (allUnder) {
        // deep water chunk: still needed for sea floor depth look? skip, ocean covers it
      }
      for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
        const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
        index.push(a, c, b, b, c, d);
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(index);
      g.computeBoundingSphere(); g.computeBoundingBox();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.castShadow = true;
      m.layers.enable(1);
      group.add(m);
    }
  }
  scene.add(group);

  // Far terrain ring (beyond the playable world) to close the horizon.
  const far = buildFarTerrain(mat);
  scene.add(far);
  return { group, material: mat, splatTex };
}

function farHeight(x, z) {
  const ax = Math.abs(x);
  if (ax < WORLD.half - 20 && z > -WORLD.half + 20 && z < WORLD.half) return heightAt(x, z) - 4;
  const d = coastZ(Math.max(-990, Math.min(990, x))) - z;
  if (d < 0) return -40;
  const edge = Math.max(ax - 600, -z - 600, 0);
  return 20 + edge * 0.35 + fbm(x * 0.002, z * 0.002, 5, 77) * 140 * smoothstep(0, 400, edge) + 60 * smoothstep(0, 500, d);
}

function buildFarTerrain(mat) {
  const size = 9000, seg = 180;
  const g = new THREE.PlaneGeometry(size, size, seg, seg);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const inner = Math.abs(x) < WORLD.half - 30 && Math.abs(z) < WORLD.half - 30;
    p.setY(i, inner ? -60 : farHeight(x, z));
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = false;
  m.layers.enable(1);
  return m;
}

// Encoded depth texture for the ocean shader (shallows / foam)
export function depthTexture() {
  const R = 512;
  const data = new Uint8Array(R * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const x = -WORLD.half + (i + 0.5) * (WORLD.size / R), z = -WORLD.half + (j + 0.5) * (WORLD.size / R);
    const h = heightAt(x, z);
    data[j * R + i] = Math.max(0, Math.min(255, (-h / 30) * 255 + 8));
  }
  const t = new THREE.DataTexture(data, R, R, THREE.RedFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
