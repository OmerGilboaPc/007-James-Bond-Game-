import * as THREE from 'three';

// Shared uniforms injected into every built-in material (atmospheric fog etc.)
export const G = {
  uTime: { value: 0 },
  fogSunDir: { value: new THREE.Vector3(0, 1, 0) },
  fogSunColor: { value: new THREE.Color(1, 0.8, 0.6) },
  fogHeightFalloff: { value: 0.012 },
  fogSkyColor: { value: new THREE.Color(0.5, 0.6, 0.7) },
};

let patched = false;
export function patchShaders() {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk;

  C.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying vec3 vFogRay;
#endif
`;
  C.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif
`;
  C.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform vec3 fogSunDir;
  uniform vec3 fogSunColor;
  uniform vec3 fogSkyColor;
  uniform float fogHeightFalloff;
  varying vec3 vFogRay;
  vec3 applyAtmosphere( vec3 col, vec3 ray ) {
    float dist = length( ray );
    vec3 dir = ray / max( dist, 1e-3 );
    float k = fogHeightFalloff;
    float h0 = max( cameraPosition.y, 0.0 );
    float dy = ray.y;
    float kdy = k * dy;
    float hterm = exp( -k * h0 ) * ( abs( kdy ) > 1e-3 ? ( 1.0 - exp( -kdy ) ) / kdy : 1.0 );
    float amount = 1.0 - exp( -fogDensity * dist * hterm );
    // in-scattering: haze is warm toward the sun, sky-tinted elsewhere
    float sunAmt = pow( max( dot( dir, fogSunDir ), 0.0 ), 6.0 );
    vec3 fc = mix( fogColor, fogSkyColor, clamp( dir.y * 2.0 + 0.2, 0.0, 1.0 ) * 0.5 );
    fc = mix( fc, fogSunColor, sunAmt * 0.85 );
    // aerial perspective: light extinction toward blue
    vec3 ext = exp( -dist * fogDensity * hterm * vec3( 1.0, 1.25, 1.6 ) * 0.6 );
    col *= mix( vec3( 1.0 ), ext, 0.35 );
    return mix( col, fc, clamp( amount, 0.0, 1.0 ) );
  }
#endif
`;
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
  gl_FragColor.rgb = applyAtmosphere( gl_FragColor.rgb, vFogRay );
#endif
`;

  // Every built-in material shares the global uniforms.
  const proto = THREE.Material.prototype;
  proto.onBeforeCompile = function (shader) { injectGlobals(shader); };
}

export function injectGlobals(shader) {
  for (const k in G) shader.uniforms[k] = G[k];
}

// Helper to add custom shader code to a standard material while keeping globals
export function extendMaterial(mat, { uniforms = {}, vertexPars = '', vertexBegin = '', vertexEnd = '', fragmentPars = '', fragmentMap = '', fragmentColor = '', fragmentEmissive = '', fragmentRough = '', fragmentNormal = '', key = '' } = {}) {
  mat.onBeforeCompile = (shader) => {
    injectGlobals(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + vertexPars)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertexBegin)
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n' + vertexEnd);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + fragmentPars)
      .replace('#include <map_fragment>', fragmentMap || '#include <map_fragment>')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + fragmentColor)
      .replace('#include <roughnessmap_fragment>', fragmentRough || '#include <roughnessmap_fragment>')
      .replace('#include <normal_fragment_maps>', fragmentNormal || '#include <normal_fragment_maps>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + fragmentEmissive);
  };
  mat.customProgramCacheKey = () => 'ext_' + key;
  return mat;
}

// Wind sway for foliage: displaces vertices by height within the instance
export const WIND_VERTEX = /* glsl */`
  {
    float hgt = max( position.y, 0.0 );
    vec3 ip = vec3( 0.0 );
    #ifdef USE_INSTANCING
      ip = instanceMatrix[3].xyz;
    #endif
    float ph = ip.x * 0.07 + ip.z * 0.05;
    float sway = sin( uTime * 1.3 + ph ) * 0.6 + sin( uTime * 2.7 + ph * 1.7 ) * 0.25;
    float flutter = sin( uTime * 7.0 + position.x * 3.0 + position.z * 2.0 + ph ) * 0.04;
    transformed.x += ( sway * 0.012 * hgt * hgt ) * windStrength + flutter * hgt * 0.1 * windStrength;
    transformed.z += ( sway * 0.008 * hgt * hgt ) * windStrength;
  }
`;
