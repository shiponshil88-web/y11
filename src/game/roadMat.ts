import * as THREE from 'three';
import { makeMatte } from './matte';
import { mulberry32 } from './math';

/**
 * Unified PBR asphalt for every paved road.
 *  - dark charcoal tarmac (#12161e) with a procedural aggregate normal map (normalScale 0.65)
 *  - procedural roughnessMap: 0.88 coarse matte grain vs 0.48 worn tyre tracks, strictly matte by day, damp sheen at night
 *  - everything is sampled in WORLD space, so road meshes keep their own geometry / UV layouts
 *  - city avenues additionally get analytic streetlamp + billboard reflections stretched down the wet tyre paths
 */
export const roadUniforms = {
  uWet: { value: 0 },
  uDay: { value: 1 }, // 1 = daylight (strictly matte), 0 = night (wet reflective)
  uLampRefl: { value: 0 },
  uNeonRefl: { value: 0 },
};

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
  uniform float uWet; uniform float uLampRefl; uniform float uNeonRefl; uniform float uDay;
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
  float rdPuddle = smoothstep(0.52, 0.82, rdNoise(rdP * 0.21 + 17.0) * 0.65 + rdNoise(rdP * 0.057) * 0.35);
  // #12161e charcoal (linear), aggregate speckle, tar patches, darker polished tracks
  vec3 rdCol = vec3(0.0065, 0.0082, 0.0130);
  rdCol *= 0.45 + 2.3 * rdA.r;
  rdCol += vec3(0.05, 0.052, 0.058) * smoothstep(0.66, 0.92, rdA.r) * (1.0 - 0.6 * rdTrack);
  rdCol *= (0.82 + 0.36 * rdB.r) * (1.0 - 0.28 * smoothstep(0.66, 0.74, rdPatch));
  rdCol *= 1.0 - 0.3 * rdTrack;
  rdCol *= 1.0 - uWet * (0.12 + 0.3 * rdPuddle);
  diffuseColor.rgb *= rdCol;
`;

const ROUGH = /* glsl */ `
  float rdRough = mix(0.88 + (rdA.g - 0.5) * 0.18, 0.48 + (rdA.g - 0.5) * 0.08, rdTrack);
  rdRough -= uWet * (0.07 + rdPuddle * (0.14 + 0.1 * rdTrack));
  float roughnessFactor = mix(clamp(rdRough, 0.24, 0.95), roughness, uDay);
`;

const NORMAL = /* glsl */ `
  {
    vec3 rdGeoN = inverseTransformDirection(normal, viewMatrix);
    vec2 n1 = texture2D(normalMap, rdP / 3.1).xy * 2.0 - 1.0;
    vec2 n2 = texture2D(normalMap, rdP / 0.93 + 0.37).xy * 2.0 - 1.0;
    float rdFade = mix(0.3, 1.0, 1.0 - smoothstep(18.0, 90.0, length(vViewPosition)));
    vec2 nn = (n1 + n2 * 0.45) * normalScale.x * rdFade * (1.0 - 0.45 * rdTrack) * (1.0 - uWet * rdPuddle * 0.75);
    normal = normalize(mat3(viewMatrix) * normalize(rdGeoN + vec3(nn.x, 0.0, nn.y)));
  }
`;

const REFLECT = /* glsl */ `
  #include <emissivemap_fragment>
  #if ROAD_MODE == 0
  if (uLampRefl > 0.01 && uDay < 0.99) {
    vec3 rdV = normalize(vRoadW - cameraPosition);
    vec3 rdWN = inverseTransformDirection(normal, viewMatrix);
    vec3 rdR = reflect(rdV, rdWN);
    if (rdR.y > 0.015) {
      float gloss = 1.0 - roughnessFactor;
      float fres = 0.05 + 0.95 * pow(1.0 - clamp(dot(-rdV, rdWN), 0.0, 1.0), 4.0);
      // median lamp heads at y = 10: 5 m either side of each axis, 28 / 58 m from the middle of each block
      float t = (10.0 - vRoadW.y) / rdR.y;
      vec2 hit = vRoadW.xz + rdR.xz * t;
      vec2 ax = abs(mod(hit + 100.0, 200.0) - 100.0);
      vec2 al = abs(mod(hit, 200.0) - 100.0);
      float bl = 0.9 + min(t, 120.0) * roughnessFactor * 0.035;
      float aZ = min(abs(al.y - 28.0), abs(al.y - 58.0)), aX = min(abs(al.x - 28.0), abs(al.x - 58.0));
      float lampA = exp(-(pow(ax.x - 5.0, 2.0) + aZ * aZ) / (bl * bl));
      float lampB = exp(-(pow(ax.y - 5.0, 2.0) + aX * aX) / (bl * bl));
      float far = exp(-t * 0.007);
      totalEmissiveRadiance += vec3(1.0, 0.6, 0.28) * (lampA + lampB) * fres * gloss * gloss * 9.0 * uLampRefl * far;
      // billboard glow on the four corner towers of every junction
      float t2 = (17.0 - vRoadW.y) / rdR.y;
      vec2 h2 = vRoadW.xz + rdR.xz * t2;
      vec2 q = abs(mod(h2 + 100.0, 200.0) - 100.0) - 26.0;
      float blob = exp(-dot(q, q) / (90.0 + t2 * 1.5));
      float hue = rdHash(floor((h2 + 100.0) / 200.0) * 7.0 + step(vec2(0.0), mod(h2 + 100.0, 200.0) - 100.0));
      vec3 neonC = hue < 0.33 ? vec3(1.0, 0.1, 0.65) : (hue < 0.66 ? vec3(0.1, 0.8, 1.0) : vec3(1.0, 0.55, 0.1));
      totalEmissiveRadiance += neonC * blob * fres * gloss * gloss * 4.0 * uNeonRefl * exp(-t2 * 0.006);
    }
  }
  #endif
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
  mat.customProgramCacheKey = () => `asphalt-daymatte-${mode}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, roadUniforms, { uLanes, uLat });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoadW;\nvarying vec2 vRoadUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;');
    sh.fragmentShader = `#define ROAD_MODE ${mode}\n` + sh.fragmentShader
      .replace('#include <common>', '#include <common>' + PARS)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <roughnessmap_fragment>', ROUGH)
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace('#include <emissivemap_fragment>', REFLECT);
  };
  mat.needsUpdate = true;
  return mat;
}
