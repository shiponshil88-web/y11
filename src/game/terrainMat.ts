import * as THREE from 'three';
import { hash2 } from './noise';
import { makeGroundTextures } from './groundTex';

/**
 * Procedural PBR terrain material.
 *  - CPU-generated, perfectly tileable rock albedo / normal / roughness maps (stratified granite + fractured crests)
 *  - a MeshStandardMaterial patched with a TRIPLANAR blend: steep faces sample the rock maps on three world axes
 *    (no stretching on cliffs), flat ground samples the soil/moss map from above
 *  - the soil <-> rock blend follows the slope of the interpolated normal AND the baked `aRock` vertex weight (altitude / massif)
 *  - vertex colours carry the biome tint and the baked ambient occlusion (crevices, valley floors)
 */
const S = 256;

/** periodic value noise on an f x f lattice (tiles seamlessly at u,v in [0,1)) */
function tn(u: number, v: number, f: number, seed: number) {
  const x = u * f, y = v * f, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const w = (a: number) => ((a % f) + f) % f;
  const h = (a: number, b: number) => hash2(w(a) + seed * 97, w(b) + seed * 53);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const tfbm = (u: number, v: number, f0: number, oct: number, seed: number) => {
  let a = 0.5, s = 0, n = 0, f = f0;
  for (let i = 0; i < oct; i++) { s += a * tn(u, v, f, seed + i * 7); n += a; a *= 0.5; f *= 2; }
  return s / n;
};
const tridge = (u: number, v: number, f0: number, oct: number, seed: number) => {
  let a = 0.5, s = 0, n = 0, f = f0;
  for (let i = 0; i < oct; i++) { const r = 1 - Math.abs(tn(u, v, f, seed + i * 5) * 2 - 1); s += a * r * r; n += a; a *= 0.5; f *= 2; }
  return s / n;
};

let cache: { albedo: THREE.DataTexture; normal: THREE.DataTexture; rough: THREE.DataTexture } | null = null;

function genTextures() {
  if (cache) return cache;
  const alb = new Uint8Array(S * S * 4), nrm = new Uint8Array(S * S * 4), rgh = new Uint8Array(S * S * 4);
  const H = new Float32Array(S * S);
  const strataV = new Float32Array(S * S);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const u = i / S, v = j / S;
      const warp = tfbm(u, v, 3, 3, 9);
      const strata = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 7 + warp * 0.9)); // horizontal sedimentary bands on the cliff faces
      const crack = Math.pow(tridge(u, v, 5, 5, 1), 1.2);
      const k = j * S + i;
      H[k] = 0.58 * crack + 0.27 * tfbm(u, v, 9, 4, 2) + 0.15 * strata;
      strataV[k] = strata;
    }
  const at = (i: number, j: number) => H[((j + S) % S) * S + ((i + S) % S)];
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const k = (j * S + i) * 4, h = H[j * S + i], st = strataV[j * S + i];
      // albedo: bright-leaning detail (it multiplies the baked vertex tint); strata warm/cool bands, dark crevices
      const base = 0.78 + 0.22 * Math.min(1, h * 1.25);
      const warm = (st - 0.5) * 0.06;
      alb[k] = Math.min(255, (base + warm) * 255); alb[k + 1] = Math.min(255, base * 255 * 0.985); alb[k + 2] = Math.min(255, (base - warm) * 255 * 0.96); alb[k + 3] = 255;
      // normal map from the height field (tangent space, +Z out)
      const dx = (at(i + 1, j) - at(i - 1, j)) * 5.2, dy = (at(i, j + 1) - at(i, j - 1)) * 5.2;
      const il = 1 / Math.hypot(dx, dy, 1);
      nrm[k] = (-dx * il * 0.5 + 0.5) * 255; nrm[k + 1] = (-dy * il * 0.5 + 0.5) * 255; nrm[k + 2] = (il * 0.5 + 0.5) * 255; nrm[k + 3] = 255;
      // roughness: R = rock (crevices rougher, polished crests a touch smoother), G = soil / moss
      const u = i / S, v = j / S;
      rgh[k] = (0.7 + 0.3 * (1 - h)) * 255;
      rgh[k + 1] = (0.86 + 0.14 * tfbm(u, v, 12, 3, 4)) * 255;
      rgh[k + 2] = 255; rgh[k + 3] = 255;
    }
  const mk = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  cache = { albedo: mk(alb, true), normal: mk(nrm, false), rough: mk(rgh, false) };
  return cache;
}

/** the forest / mountain terrain material (needs `position`, `normal`, `uv`, `color` and a float `aRock` attribute) */
export function makeTerrainMaterial(): THREE.MeshStandardMaterial {
  const tx = genTextures();
  // forest floor: procedural canvas PBR set (mossy soil + pine needles + gravel grit + rock crevices): map / normalMap / roughnessMap
  const gt = makeGroundTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: gt.albedo, normalMap: gt.normal, roughnessMap: gt.rough, roughness: 1, metalness: 0 });
  mat.customProgramCacheKey = () => 'terrain-triplanar-pbr-v2';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tpRockTex = { value: tx.albedo };
    sh.uniforms.tpNormTex = { value: tx.normal };
    sh.uniforms.tpRoughTex = { value: tx.rough };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRock;\nvarying float vRock;\nvarying vec3 vTpPos;\nvarying vec3 vTpNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRock = aRock;\nvTpPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTpNrm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>
        uniform sampler2D tpRockTex; uniform sampler2D tpNormTex; uniform sampler2D tpRoughTex;
        varying float vRock; varying vec3 vTpPos; varying vec3 vTpNrm;`)
      .replace('#include <map_fragment>', `
        vec3 tpWN = normalize(vTpNrm);
        vec3 tpBW = pow(abs(tpWN), vec3(5.0));
        tpBW /= (tpBW.x + tpBW.y + tpBW.z + 1e-5);
        float tpRockW = clamp(max(vRock, smoothstep(0.30, 0.52, 1.0 - tpWN.y)), 0.0, 1.0);
        // two scales of the procedural forest-floor albedo (6 m tiles x 1.6 m tiles) break up repetition
        vec2 tpGp = vTpPos.xz;
        vec3 tpSoil = texture2D(map, tpGp * 0.085).rgb * (0.5 + 1.1 * texture2D(map, tpGp * 0.61 + 0.37).rgb);
        vec3 tpRock = texture2D(tpRockTex, vTpPos.zy * 0.085).rgb * tpBW.x
                    + texture2D(tpRockTex, vTpPos.xz * 0.085).rgb * tpBW.y
                    + texture2D(tpRockTex, vTpPos.xy * 0.085).rgb * tpBW.z;
        diffuseColor.rgb *= mix(tpSoil, tpRock, tpRockW);
      `)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = roughness;
        float tpRoughRock = texture2D(tpRoughTex, vTpPos.zy * 0.085).r * tpBW.x
                          + texture2D(tpRoughTex, vTpPos.xz * 0.085).r * tpBW.y
                          + texture2D(tpRoughTex, vTpPos.xy * 0.085).r * tpBW.z;
        float tpSoilR = texture2D(roughnessMap, vTpPos.xz * 0.085).g * (0.55 + 0.6 * texture2D(roughnessMap, vTpPos.xz * 0.61 + 0.37).g);
        roughnessFactor *= mix(clamp(tpSoilR, 0.35, 1.0), tpRoughRock, tpRockW);
      `)
      .replace('#include <normal_fragment_maps>', `
        {
          vec3 gn1 = texture2D(normalMap, vTpPos.xz * 0.085).xyz * 2.0 - 1.0;
          vec3 gn2 = texture2D(normalMap, vTpPos.xz * 0.61 + 0.37).xyz * 2.0 - 1.0;
          vec3 gn3 = texture2D(normalMap, vTpPos.xz * 2.3 + 0.11).xyz * 2.0 - 1.0;
          vec3 tsn = vec3(gn1.xy * 0.5 + gn2.xy * 0.85 + gn3.xy * 0.3, gn1.z * gn2.z);
          vec3 tnx = texture2D(tpNormTex, vTpPos.zy * 0.085).xyz * 2.0 - 1.0;
          vec3 tny = texture2D(tpNormTex, vTpPos.xz * 0.085).xyz * 2.0 - 1.0;
          vec3 tnz = texture2D(tpNormTex, vTpPos.xy * 0.085).xyz * 2.0 - 1.0;
          vec3 sY = vec3(tsn.xy + tpWN.xz, abs(tsn.z) * tpWN.y);
          tnx = vec3(tnx.xy + tpWN.zy, abs(tnx.z) * tpWN.x);
          tny = vec3(tny.xy + tpWN.xz, abs(tny.z) * tpWN.y);
          tnz = vec3(tnz.xy + tpWN.xy, abs(tnz.z) * tpWN.z);
          vec3 soilN = normalize(sY.xzy);
          vec3 rockN = normalize(tnx.zyx * tpBW.x + tny.xzy * tpBW.y + tnz.xyz * tpBW.z);
          vec3 wn = normalize(mix(soilN, rockN, tpRockW));
          normal = normalize(mat3(viewMatrix) * wn);
        }
      `);
  };
  return mat;
}
