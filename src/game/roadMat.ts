import * as THREE from 'three';
import { headlightResponse, makeMatte } from './matte';
import { mulberry32 } from './math';

/**
 * Unified PBR asphalt for every paved road: dry, matte dark charcoal (#14171f) at every time of day.
 *  - roughness 0.94, metalness 0, envMapIntensity 0.08 (see matte.ts), almost no specular lobe: never wet, never mirror-like
 *  - procedural aggregate normal map + albedo grain, slightly darker tyre tracks
 *  - everything is sampled in WORLD space, so road meshes keep their own geometry / UV layouts
 *  - the player's headlights get a rough-surface response (HEADLIGHT_GLSL) so tarmac reads at grazing angles
 */

const S = 512;
let cache: { normal: THREE.DataTexture; rough: THREE.DataTexture } | null = null;

function makeTextures() {
  if (cache) return cache;
  const r = mulberry32(91731);
  const H = new Float32Array(S * S), A = new Float32Array(S * S), R = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) { H[i] = r() * 0.16; A[i] = 0.42 + (r() - 0.5) * 0.22; R[i] = 0.5 + (r() - 0.5) * 0.3; }
  // packed crushed-stone aggregate: little domes of random size / shade (wrapped, so the tile is seamless)
  for (let k = 0; k < 9000; k++) {
    const cx = r() * S, cy = r() * S, rad = 1.6 + Math.pow(r(), 2.2) * 4.6, hh = 0.35 + r() * 0.65;
    const shade = r() < 0.07 ? 0.8 + r() * 0.2 : 0.3 + r() * 0.3, rough = 0.35 + r() * 0.55;
    const R2 = Math.ceil(rad);
    for (let dy = -R2; dy <= R2; dy++)
      for (let dx = -R2; dx <= R2; dx++) {
        const d = Math.hypot(dx, dy) / rad;
        if (d >= 1) continue;
        const x = (Math.floor(cx) + dx + S) % S, y = (Math.floor(cy) + dy + S) % S, i = y * S + x;
        const v = hh * Math.sqrt(1 - d * d);
        if (v > H[i]) { H[i] = v; A[i] = shade; R[i] = rough; }
      }
  }
  const nrm = new Uint8Array(S * S * 4), rgh = new Uint8Array(S * S * 4);
  const at = (x: number, y: number) => H[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 1.5, dy = (at(x, y + 1) - at(x, y - 1)) * 1.5;
      const il = 1 / Math.hypot(dx, dy, 1), k = (y * S + x) * 4, i = y * S + x;
      nrm[k] = (-dx * il * 0.5 + 0.5) * 255; nrm[k + 1] = (-dy * il * 0.5 + 0.5) * 255; nrm[k + 2] = (il * 0.5 + 0.5) * 255; nrm[k + 3] = 255;
      // roughnessMap: G = roughness grain (three.js convention), R = albedo grain
      rgh[k] = Math.max(0, Math.min(255, A[i] * 255)); rgh[k + 1] = Math.max(0, Math.min(255, R[i] * 255)); rgh[k + 2] = 0; rgh[k + 3] = 255;
    }
  const mk = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 16;
    t.needsUpdate = true;
    return t;
  };
  cache = { normal: mk(nrm), rough: mk(rgh) };
  return cache;
}

export interface AsphaltOpts {
  /** city = avenue grid + slip lanes (world space); ribbon = lateral offset from uv.x; plain = lots / turnarounds */
  mode: 'city' | 'ribbon' | 'plain';
  /** ribbon mode: lateral metres = (uv.x - latOff) * latScale */
  latScale?: number;
  latOff?: number;
  /** lane-centre offsets from the road axis (m) */
  lanes?: [number, number?, number?];
}

const PARS = /* glsl */ `
  uniform vec3 uLanes; uniform vec2 uLat;
  varying vec3 vRoadW; varying vec2 vRoadUv;
  float rdHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float rdNoise(vec2 p){
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), f.x), mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float rdWheel(float d, float c){ float a = (d - c + 0.92) / 0.42, b = (d - c - 0.92) / 0.42; return exp(-a * a) + exp(-b * b); }
  float rdTracks(float d){
    float w = 0.0;
    if (uLanes.x > 0.0) w += rdWheel(d, uLanes.x);
    if (uLanes.y > 0.0) w += rdWheel(d, uLanes.y);
    if (uLanes.z > 0.0) w += rdWheel(d, uLanes.z);
    return min(w, 1.0);
  }
`;

const MAP = /* glsl */ `
  vec2 rdP = vRoadW.xz;
  float rdTrack = 0.0;
  #if ROAD_MODE == 0
    // distance to the nearest N-S / E-W avenue axis (avenues every 200 m)
    float rdDx = abs(mod(rdP.x + 100.0, 200.0) - 100.0), rdDz = abs(mod(rdP.y + 100.0, 200.0) - 100.0);
    if (rdDx < 13.0) rdTrack = rdTracks(rdDx);
    if (rdDz < 13.0) rdTrack = max(rdTrack, rdTracks(rdDz));
    // rounded slip roads at every junction corner (arc of radius 38 + half the slip width)
    vec2 rdC = vec2(rdDx - 13.0, rdDz - 13.0);
    if (rdC.x > 0.0 && rdC.y > 0.0 && rdC.x < 38.0 && rdC.y < 38.0) rdTrack = max(rdTrack, min(rdWheel(length(38.0 - rdC), 39.9), 1.0));
  #elif ROAD_MODE == 1
    rdTrack = rdTracks(abs((vRoadUv.x - uLat.y) * uLat.x));
  #endif
  vec4 rdA = texture2D(roughnessMap, rdP / 3.1);
  vec4 rdB = texture2D(roughnessMap, rdP / 13.7 + 0.31);
  float rdPatch = rdNoise(rdP * 0.085);
  // #14171f charcoal (linear), fine aggregate speckle, tar patches, darker polished tracks
  vec3 rdCol = vec3(0.0070, 0.0086, 0.0137);
  rdCol *= 0.6 + 0.9 * rdA.r;
  rdCol += vec3(0.012, 0.0125, 0.014) * smoothstep(0.66, 0.92, rdA.r) * (1.0 - 0.6 * rdTrack);
  rdCol *= (0.88 + 0.24 * rdB.r) * (1.0 - 0.18 * smoothstep(0.66, 0.74, rdPatch));
  rdCol *= 1.0 - 0.2 * rdTrack;
  diffuseColor.rgb *= rdCol;
`;

// dry stone: kill the grazing-angle Fresnel sheen that a low sun / moon / lamp would otherwise smear along the road
const DRY = /* glsl */ `
  #include <lights_physical_fragment>
  material.specularColor = vec3(0.01);
  material.specularColorBlended = vec3(0.01);
  material.specularF90 = 0.04;
`;

const NORMAL = /* glsl */ `
  {
    vec3 rdGeoN = inverseTransformDirection(normal, viewMatrix);
    vec2 n1 = texture2D(normalMap, rdP / 3.1).xy * 2.0 - 1.0;
    vec2 n2 = texture2D(normalMap, rdP / 0.93 + 0.37).xy * 2.0 - 1.0;
    float rdFade = mix(0.3, 1.0, 1.0 - smoothstep(18.0, 90.0, length(vViewPosition)));
    vec2 nn = (n1 + n2 * 0.45) * normalScale.x * rdFade * (1.0 - 0.45 * rdTrack);
    normal = normalize(mat3(viewMatrix) * normalize(rdGeoN + vec3(nn.x, 0.0, nn.y)));
  }
`;

/** patch a MeshStandardMaterial into the unified asphalt (keeps side / polygonOffset settings) */
export function applyAsphalt(mat: THREE.MeshStandardMaterial, opts: AsphaltOpts): THREE.MeshStandardMaterial {
  const tx = makeTextures();
  const mode = opts.mode === 'city' ? 0 : opts.mode === 'ribbon' ? 1 : 2;
  const l = opts.lanes ?? [0];
  const uLanes = { value: new THREE.Vector3(l[0] ?? -100, l[1] ?? -100, l[2] ?? -100) };
  const uLat = { value: new THREE.Vector2(opts.latScale ?? 5, opts.latOff ?? 0) };
  mat.map = null;
  mat.bumpMap = null;
  mat.color.set(0xffffff);
  mat.normalMap = tx.normal;
  mat.normalScale.set(0.65, 0.65);
  mat.roughnessMap = tx.rough;
  makeMatte(mat); // roughness / metalness / envMapIntensity / emissive
  mat.customProgramCacheKey = () => `asphalt-dry-${mode}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uLanes, uLat });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoadW;\nvarying vec2 vRoadUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;');
    sh.fragmentShader = `#define ROAD_MODE ${mode}\n` + sh.fragmentShader
      .replace('#include <common>', '#include <common>' + PARS)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <lights_physical_fragment>', DRY)
      .replace('#include <lights_fragment_begin>', headlightResponse(1.4))
      .replace('#include <normal_fragment_maps>', NORMAL);
  };
  mat.needsUpdate = true;
  return mat;
}
