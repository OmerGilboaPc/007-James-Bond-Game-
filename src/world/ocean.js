import * as THREE from 'three';
import { G } from '../core/shaderPatch.js';
import { TEX } from '../core/textures.js';
import { WORLD } from './layout.js';

// ---------------------------------------------------------------------------
// Ocean: camera-following displaced grid + far flat skirt, planar reflections,
// depth-based colour (turquoise shallows), shoreline foam, sun glitter.
// ---------------------------------------------------------------------------
const WAVES = [
  // dirX, dirZ, steepness, wavelength
  [1.0, 0.35, 0.16, 38],
  [0.6, 1.0, 0.13, 23],
  [-0.4, 1.0, 0.10, 14],
  [0.9, -0.3, 0.08, 9],
  [0.2, 0.9, 0.06, 5.5],
];

const waveGLSL = /* glsl */`
  uniform float uWaveAmp;
  vec3 gerstner(vec2 p, float t, out vec3 tangent, out vec3 binormal) {
    vec3 disp = vec3(0.0);
    tangent = vec3(1.0, 0.0, 0.0);
    binormal = vec3(0.0, 0.0, 1.0);
    ${WAVES.map(([dx, dz, st, wl]) => `
    {
      vec2 d = normalize(vec2(${dx.toFixed(3)}, ${dz.toFixed(3)}));
      float k = 6.28318 / ${wl.toFixed(2)};
      float c = sqrt(9.8 / k);
      float f = k * (dot(d, p) - c * t);
      float a = ${st.toFixed(3)} / k * uWaveAmp;
      float s = sin(f), co = cos(f);
      disp += vec3(d.x * a * co, a * s, d.y * a * co);
      float st = ${st.toFixed(3)} * uWaveAmp;
      tangent += vec3(-d.x * d.x * st * s, d.x * st * co, -d.x * d.y * st * s);
      binormal += vec3(-d.x * d.y * st * s, d.y * st * co, -d.y * d.y * st * s);
    }`).join('')}
    return disp;
  }
`;

export class Ocean {
  constructor(renderer, scene, atmosphere, depthTex, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.atm = atmosphere;
    this.reflect = quality.reflections;
    const rs = quality.reflectionScale;
    const size = new THREE.Vector2();
    renderer.getDrawingBufferSize(size);
    this.rt = new THREE.WebGLRenderTarget(Math.max(256, size.x * rs), Math.max(256, size.y * rs), { type: THREE.HalfFloatType });
    this.rt.texture.generateMipmaps = false;
    this.mirrorCam = new THREE.PerspectiveCamera();
    this.mirrorCam.layers.set(1);
    this.textureMatrix = new THREE.Matrix4();

    this.uniforms = {
      uTime: G.uTime,
      uWaveAmp: { value: 1.0 },
      tReflect: { value: this.rt.texture },
      uReflectOn: { value: this.reflect ? 1 : 0 },
      tNormal: { value: TEX.waterNormal },
      tDepth: { value: depthTex },
      worldSize: { value: WORLD.size },
      sunDir: { value: atmosphere.sunDir },
      lightDir: { value: new THREE.Vector3() },
      sunColor: { value: new THREE.Color() },
      sunI: { value: 1 },
      horizon: { value: new THREE.Color() },
      zenith: { value: new THREE.Color() },
      night: { value: 0 },
      resolution: { value: new THREE.Vector2(size.x, size.y) },
      fogColor: { value: new THREE.Color() },
      fogDensity: { value: 0.001 },
      fogSunDir: G.fogSunDir, fogSunColor: G.fogSunColor, fogSkyColor: G.fogSkyColor, fogHeightFalloff: G.fogHeightFalloff,
      textureMatrix: { value: this.textureMatrix },
      fadeRadius: { value: 380 },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        uniform float uTime;
        uniform float fadeRadius;
        uniform mat4 textureMatrix;
        varying vec3 vWPos;
        varying vec3 vN;
        varying vec4 vMirror;
        varying float vCrest;
        ${waveGLSL}
        void main() {
          vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
          float fade = 1.0 - smoothstep(fadeRadius * 0.6, fadeRadius, length(p.xz - cameraPosition.xz));
          vec3 T, B;
          vec3 d = gerstner(p.xz, uTime, T, B) * fade;
          p += d;
          vN = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(cross(B, T)), fade));
          vCrest = d.y;
          vWPos = p;
          vMirror = textureMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        uniform sampler2D tReflect, tNormal, tDepth;
        uniform float uReflectOn, worldSize, sunI, night, fogDensity, fogHeightFalloff;
        uniform vec3 sunDir, lightDir, sunColor, horizon, zenith, fogColor, fogSunDir, fogSunColor, fogSkyColor;
        uniform vec2 resolution;
        varying vec3 vWPos;
        varying vec3 vN;
        varying vec4 vMirror;
        varying float vCrest;

        vec3 skyCol(vec3 d) {
          float up = clamp(d.y, 0.0, 1.0);
          vec3 c = mix(horizon, zenith, pow(up, 0.5));
          float s = max(dot(d, sunDir), 0.0);
          c += sunColor * (pow(s, 8.0) * 0.6 + pow(s, 64.0) * 1.2) * (1.0 - night);
          return c;
        }

        void main() {
          vec2 uv = vWPos.xz;
          float dist = length(vWPos - cameraPosition);
          vec3 n1 = texture2D(tNormal, uv * 0.045 + vec2(uTime * 0.012, uTime * 0.008)).xzy * 2.0 - 1.0;
          vec3 n2 = texture2D(tNormal, uv * 0.11 + vec2(-uTime * 0.017, uTime * 0.02)).xzy * 2.0 - 1.0;
          vec3 n3 = texture2D(tNormal, uv * 0.011 + vec2(uTime * 0.004, -uTime * 0.003)).xzy * 2.0 - 1.0;
          float detail = mix(1.0, 0.25, smoothstep(50.0, 900.0, dist));
          vec3 n = normalize(vN + vec3(n1.x + n2.x * 0.7 + n3.x * 0.8, 0.0, n1.z + n2.z * 0.7 + n3.z * 0.8) * 0.35 * detail);

          vec3 V = normalize(cameraPosition - vWPos);
          float NdV = max(dot(n, V), 0.0);
          float fres = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
          fres = clamp(fres, 0.0, 1.0);
          vec3 R = reflect(-V, n);
          R.y = abs(R.y);
          vec3 refl = skyCol(R);
          if (uReflectOn > 0.5) {
            vec2 suv = vMirror.xy / vMirror.w;
            suv += n.xz * 0.014 * detail;
            vec4 rc = texture2D(tReflect, suv);
            refl = mix(refl, rc.rgb, 0.92);
          }

          // depth based body colour
          vec2 duv = (vWPos.xz + worldSize * 0.5) / worldSize;
          float raw = texture2D(tDepth, duv).r;
          float depth = max(0.0, (raw * 255.0 - 8.0) / 255.0 * 30.0);
          bool outside = abs(vWPos.x) > worldSize*0.5 || abs(vWPos.z) > worldSize*0.5;
          if (outside) depth = 40.0;
          float shallow = exp(-depth * 0.22);
          vec3 deep = vec3(0.004, 0.035, 0.065);
          vec3 mid = vec3(0.01, 0.12, 0.16);
          vec3 shal = vec3(0.07, 0.38, 0.36);
          vec3 body = mix(deep, mid, exp(-depth * 0.04));
          body = mix(body, shal, shallow);
          vec3 L = normalize(lightDir);
          float diff = max(dot(n, L), 0.0) * 0.5 + 0.5;
          vec3 ambient = mix(horizon, zenith, 0.5);
          body *= (sunColor * sunI * 0.32 * diff + ambient * 0.9);
          // subsurface on wave crests, toward the sun
          float sss = pow(max(dot(V, -L), 0.0), 4.0) * max(vCrest + 0.3, 0.0) * 0.6;
          body += vec3(0.05, 0.3, 0.26) * sss * sunColor * sunI * 0.25;

          vec3 col = mix(body, refl, fres);

          // sun glitter
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(n, H), 0.0), 900.0) * 60.0 + pow(max(dot(n, H), 0.0), 120.0) * 1.2;
          col += sunColor * sunI * spec * (1.0 - night * 0.7) * smoothstep(-0.05, 0.05, L.y);

          // shoreline foam
          float foamN = texture2D(tNormal, uv * 0.2 + uTime * 0.03).r;
          float shore = smoothstep(1.6, 0.0, depth) * (0.6 + 0.4 * sin(uTime * 1.4 - depth * 3.0 + foamN * 6.0));
          // whitecaps: only the very tops of the swell, broken up into fine streaks
          float foamF = texture2D(tNormal, uv * 0.75 + vec2(uTime * 0.05, -uTime * 0.04)).g;
          float crestFoam = smoothstep(0.8, 1.2, vCrest) * smoothstep(0.55, 0.8, foamF) * 0.45;
          float foam = clamp(shore * smoothstep(0.35, 0.6, foamN + shore * 0.3) + crestFoam, 0.0, 1.0);
          col = mix(col, vec3(0.8, 0.83, 0.84) * (sunColor * sunI * 0.22 + ambient * 0.8), foam * 0.75);

          // atmosphere (matches patched fog)
          vec3 ray = vWPos - cameraPosition;
          float k = fogHeightFalloff;
          float h0 = max(cameraPosition.y, 0.0);
          float kdy = k * ray.y;
          float hterm = exp(-k * h0) * (abs(kdy) > 1e-3 ? (1.0 - exp(-kdy)) / kdy : 1.0);
          float amount = 1.0 - exp(-fogDensity * dist * hterm);
          vec3 dir = ray / dist;
          vec3 fc = mix(fogColor, fogSkyColor, 0.1);
          fc = mix(fc, fogSunColor, pow(max(dot(dir, fogSunDir), 0.0), 10.0) * 0.6);
          col = mix(col, fc, clamp(amount, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.material = mat;

    // near displaced grid (follows camera) + far skirt
    const near = new THREE.PlaneGeometry(800, 800, 256, 256).rotateX(-Math.PI / 2);
    this.near = new THREE.Mesh(near, mat);
    this.near.frustumCulled = false;
    this.near.renderOrder = 1;
    const far = new THREE.RingGeometry(398, 16000, 64, 4).rotateX(-Math.PI / 2);
    this.far = new THREE.Mesh(far, mat);
    this.far.frustumCulled = false;
    this.far.renderOrder = 1;
    this.near.receiveShadow = false;
    scene.add(this.near, this.far);
    this.near.onBeforeRender = () => {};
  }

  setQuality(q) {
    this.reflect = q.reflections;
    this.uniforms.uReflectOn.value = q.reflections ? 1 : 0;
    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    this.rt.setSize(Math.max(256, size.x * q.reflectionScale), Math.max(256, size.y * q.reflectionScale));
    this.uniforms.resolution.value.copy(size);
  }

  resize() {
    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    this.uniforms.resolution.value.copy(size);
  }

  update(camera) {
    const s = this.atm.state;
    const u = this.uniforms;
    u.sunColor.value.copy(s.sunColor);
    u.sunI.value = s.sunI;
    u.horizon.value.copy(s.horizon);
    u.zenith.value.copy(s.zenith);
    u.night.value = s.night;
    u.lightDir.value.copy(this.atm.lightDir);
    u.fogColor.value.copy(s.fogColor);
    u.fogDensity.value = s.fogDensity;
    // snap grid to camera
    const snap = 800 / 256;
    this.near.position.set(Math.round(camera.position.x / snap) * snap, 0, Math.round(camera.position.z / snap) * snap);
    this.far.position.copy(this.near.position);
    if (this.reflect) this.renderReflection(camera);
  }

  renderReflection(camera) {
    const mc = this.mirrorCam;
    if (camera.position.y < 0.2) return;
    mc.fov = camera.fov; mc.aspect = camera.aspect; mc.near = camera.near; mc.far = camera.far;
    // mirror about y=0
    mc.position.set(camera.position.x, -camera.position.y, camera.position.z);
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    dir.y = -dir.y;
    mc.up.set(0, -1, 0);
    mc.lookAt(mc.position.clone().add(dir));
    mc.updateProjectionMatrix();
    mc.updateMatrixWorld();
    // oblique clip plane y=0
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.0);
    plane.applyMatrix4(mc.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const proj = mc.projectionMatrix;
    const q = new THREE.Vector4();
    q.x = (Math.sign(clip.x) + proj.elements[8]) / proj.elements[0];
    q.y = (Math.sign(clip.y) + proj.elements[9]) / proj.elements[5];
    q.z = -1.0;
    q.w = (1.0 + proj.elements[10]) / proj.elements[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    proj.elements[2] = clip.x; proj.elements[6] = clip.y; proj.elements[10] = clip.z + 1.0; proj.elements[14] = clip.w;
    mc.projectionMatrixInverse.copy(proj).invert();

    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(mc.projectionMatrix).multiply(mc.matrixWorldInverse);

    const r = this.renderer;
    const prevRT = r.getRenderTarget();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    this.near.visible = this.far.visible = false;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, mc);
    r.setRenderTarget(prevRT);
    this.near.visible = this.far.visible = true;
    r.shadowMap.autoUpdate = prevShadow;
  }
}
