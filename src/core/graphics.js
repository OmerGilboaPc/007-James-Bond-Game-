import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  SMAAEffect, SMAAPreset, Effect, ChromaticAberrationEffect, DepthOfFieldEffect, BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export const QUALITY = {
  ultra: { label: 'Ultra', pixelRatio: 1.5, shadow: 4096, ao: true, aoHalf: false, reflections: true, reflectionScale: 0.5, bloom: true, foliage: 1.0, ca: true },
  high: { label: 'High', pixelRatio: 1.15, shadow: 4096, ao: true, aoHalf: true, reflections: true, reflectionScale: 0.4, bloom: true, foliage: 0.85, ca: true },
  medium: { label: 'Medium', pixelRatio: 1.0, shadow: 2048, ao: true, aoHalf: true, reflections: true, reflectionScale: 0.28, bloom: true, foliage: 0.6, ca: false },
  low: { label: 'Low', pixelRatio: 0.75, shadow: 1024, ao: false, aoHalf: true, reflections: false, reflectionScale: 0.25, bloom: true, foliage: 0.4, ca: false },
};
export const QUALITY_ORDER = ['ultra', 'high', 'medium', 'low'];

// Scene exposure, applied in linear HDR before bloom and tone mapping
// (the post chain does not honour renderer.toneMappingExposure).
class ExposureEffect extends Effect {
  constructor() {
    super('ExposureEffect', /* glsl */`
      uniform float exposure;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        outputColor = vec4(inputColor.rgb * exposure, inputColor.a);
      }
    `, { uniforms: new Map([['exposure', new THREE.Uniform(1)]]) });
  }
}

// Cinematic grade: filmic split-toning, contrast/saturation, vignette, grain,
// damage/flash overlays, letterbox-friendly.
class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', /* glsl */`
      uniform float warm;
      uniform float sat;
      uniform float contrast;
      uniform float vignette;
      uniform float grain;
      uniform float damage;
      uniform float flash;
      uniform float fadeBlack;
      uniform float gtime;
      float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = max(inputColor.rgb, 0.0);
        vec3 g = pow(c, vec3(1.0 / 2.2));
        float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
        g = mix(vec3(l), g, sat);
        g = (g - 0.5) * contrast + 0.5;
        // split toning: teal shadows / warm highlights
        g += vec3(warm, warm * 0.35, -warm * 0.8) * smoothstep(0.35, 1.0, l);
        g += vec3(-0.012, 0.004, 0.018) * (1.0 - smoothstep(0.0, 0.45, l));
        vec2 d = uv - 0.5;
        d.x *= 1.25;
        float v = 1.0 - dot(d, d) * vignette;
        g *= clamp(v, 0.0, 1.0);
        float r = length(d);
        g = mix(g, vec3(0.42, 0.02, 0.02), damage * smoothstep(0.25, 0.85, r));
        g += vec3(flash);
        float n = hash12(uv * vec2(1920.0, 1080.0) + fract(gtime) * 1000.0) - 0.5;
        g += n * grain * (1.0 - l * 0.6);
        g *= (1.0 - fadeBlack);
        c = pow(max(g, 0.0), vec3(2.2));
        outputColor = vec4(c, inputColor.a);
      }
    `, {
      uniforms: new Map([
        ['warm', new THREE.Uniform(0.05)], ['sat', new THREE.Uniform(1.08)], ['contrast', new THREE.Uniform(1.06)],
        ['vignette', new THREE.Uniform(0.55)], ['grain', new THREE.Uniform(0.035)], ['damage', new THREE.Uniform(0)],
        ['flash', new THREE.Uniform(0)], ['fadeBlack', new THREE.Uniform(0)], ['gtime', new THREE.Uniform(0)],
      ]),
    });
  }
}

export class Graphics {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, alpha: false });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;
    this.renderer = renderer;
    this.qualityName = 'high';
    this.quality = QUALITY.high;
    this.dynamicScale = 1;
  }

  init(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    const r = this.renderer;
    this.setPixelRatio();
    r.setSize(window.innerWidth, window.innerHeight, false);

    const composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer = composer;
    this.renderPass = new RenderPass(scene, camera);
    composer.addPass(this.renderPass);

    this.ao = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
    Object.assign(this.ao.configuration, {
      aoRadius: 3.0, distanceFalloff: 1.2, intensity: 2.6, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 10,
      halfRes: this.quality.aoHalf, screenSpaceRadius: false, color: new THREE.Color(0, 0, 0), gammaCorrection: false,
    });
    try { this.ao.setQualityMode?.('Medium'); } catch (e) { /* optional */ }
    composer.addPass(this.ao);

    this.dof = new DepthOfFieldEffect(camera, { focusDistance: 12, focusRange: 8, bokehScale: 3.5, resolutionScale: 0.5 });
    this.dofPass = new EffectPass(camera, this.dof);
    this.dofPass.enabled = false;
    composer.addPass(this.dofPass);

    this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.35, intensity: 0.85, radius: 0.72, levels: 8 });
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.exposure = new ExposureEffect();
    this.hdrPass = new EffectPass(camera, this.exposure, this.bloom, this.tone);
    composer.addPass(this.hdrPass);

    this.smaa = new SMAAEffect({ preset: SMAAPreset.HIGH });
    composer.addPass(new EffectPass(camera, this.smaa));

    this.grade = new GradeEffect();
    this.ca = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0.0009, 0.0006), radialModulation: true, modulationOffset: 0.25 });
    this.finalPass = new EffectPass(camera, this.ca, this.grade);
    composer.addPass(this.finalPass);
    this.applyQuality();

    window.addEventListener('resize', () => this.resize());
  }

  setPixelRatio() {
    const pr = Math.min(window.devicePixelRatio || 1, 2) * this.quality.pixelRatio * this.dynamicScale;
    this.renderer.setPixelRatio(Math.max(0.5, Math.min(pr, 2)));
  }

  setQuality(name) {
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.applyQuality();
  }

  applyQuality() {
    const q = this.quality;
    this.setPixelRatio();
    this.resize();
    this.ao.enabled = q.ao;
    this.ao.configuration.halfRes = q.aoHalf;
    this.ca.blendMode.opacity.value = q.ca ? 1 : 0;
    this.onQuality?.(q);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.setPixelRatio();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.onResize?.();
  }

  setExposure(e) { this.exposure.uniforms.get('exposure').value = e; }

  setGrade(g) {
    const u = this.grade.uniforms;
    u.get('warm').value = g.warm; u.get('sat').value = g.sat; u.get('contrast').value = g.contrast;
  }

  render(dt) {
    this.grade.uniforms.get('gtime').value += dt;
    this.renderer.info.reset();
    this.composer.render(dt);
  }
}
