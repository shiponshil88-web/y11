import { applySSS, GRASS_SSS } from './sss';
import * as THREE from 'three';
import { hash2 } from './noise';
import { makeGroundTextures } from './groundTex';

/**
 * 4-LAYER TEXTURE SPLATTING terrain (MeshStandardMaterial patched).
 *   alpine grass · damp forest moss / needle floor · loose scree / gravel · stratified granite
 * Layer weights come from elevation (world y), the slope of the surface normal (dot(normal, up)) and the erosion
 * delta (gullies stay damp, alluvial deposits turn to gravel), then are sharpened by each layer's height map.
 * Granite is triplanar-projected so cliffs never stretch. Crevice AO = baked vertex cavity AO + texture height.
 *
 * Geometry needs: position, normal, uv, color (biome tint) and vec4 `aTer` = (rock weight, keep-tint weight, AO, erosion delta).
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

type RGB = [number, number, number];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function dataTex(data: Uint8Array, srgb: boolean) {
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** bake one layer: albedo (rgb) + height (a), and the matching tangent-space normal map */
function layer(strength: number, fn: (u: number, v: number, i: number, j: number) => { h: number; c: RGB }) {
  const alb = new Uint8Array(S * S * 4), nrm = new Uint8Array(S * S * 4), H = new Float32Array(S * S);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const { h, c } = fn(i / S, j / S, i, j), k = (j * S + i) * 4;
      H[j * S + i] = h;
      alb[k] = clamp01(c[0] / 255) * 255; alb[k + 1] = clamp01(c[1] / 255) * 255; alb[k + 2] = clamp01(c[2] / 255) * 255; alb[k + 3] = clamp01(h) * 255;
    }
  const at = (i: number, j: number) => H[((j + S) % S) * S + ((i + S) % S)];
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * strength, dy = (at(i, j + 1) - at(i, j - 1)) * strength;
      const il = 1 / Math.hypot(dx, dy, 1), k = (j * S + i) * 4;
      nrm[k] = (-dx * il * 0.5 + 0.5) * 255; nrm[k + 1] = (-dy * il * 0.5 + 0.5) * 255; nrm[k + 2] = (il * 0.5 + 0.5) * 255; nrm[k + 3] = 255;
    }
  return { albedo: dataTex(alb, true), normal: dataTex(nrm, false) };
}

let cache: { grass: ReturnType<typeof layer>; scree: ReturnType<typeof layer>; rock: ReturnType<typeof layer> } | null = null;

function genLayers() {
  if (cache) return cache;
  // alpine grass: fine blade clumps, straw tips, dry patches
  const grass = layer(3.2, (u, v) => {
    const clump = tfbm(u, v, 8, 4, 3), blade = tridge(u + tfbm(u, v, 12, 2, 8) * 0.06, v * 1.0, 48, 2, 4), dry = tfbm(u, v, 3, 3, 12);
    const h = 0.45 * clump + 0.55 * blade;
    let c = mix3([52, 74, 30], [128, 150, 62], h);
    c = mix3(c, [156, 142, 78], clamp01((dry - 0.52) * 3.2) * 0.75);
    return { h, c };
  });
  // loose scree / gravel: jittered angular stones (periodic Voronoi)
  const G = 18;
  const scree = layer(4.2, (u, v) => {
    const x = u * G, y = v * G, ix = Math.floor(x), iy = Math.floor(y);
    let d1 = 9, d2 = 9, id = 0;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox, cy = iy + oy, wx = ((cx % G) + G) % G, wy = ((cy % G) + G) % G;
        const d = Math.hypot(cx + hash2(wx + 11, wy + 5) - x, cy + hash2(wx + 3, wy + 29) - y);
        if (d < d1) { d2 = d1; d1 = d; id = hash2(wx + 71, wy + 13); } else if (d < d2) d2 = d;
      }
    const stone = clamp01((d2 - d1) * 2.2), grit = tfbm(u, v, 40, 3, 6);
    const h = stone * (0.45 + 0.55 * id) * 0.8 + grit * 0.2;
    let c = mix3([118, 108, 94], [178, 168, 150], id);
    c = mix3([70, 62, 52], c, clamp01(stone * 1.6));
    const g = (grit - 0.5) * 40;
    return { h, c: [c[0] + g, c[1] + g, c[2] + g] };
  });
  // stratified granite: warped sedimentary bands, fractured crests, feldspar / mica speckle
  const rock = layer(5.5, (u, v, i, j) => {
    const warp = tfbm(u, v, 3, 4, 9);
    const strata = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 7 + warp * 1.3));
    const ledge = Math.pow(0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 17 + warp * 2.4)), 4);
    const crack = tridge(u, v, 5, 5, 1);
    const h = 0.55 * crack + 0.22 * tfbm(u, v, 9, 4, 2) + 0.16 * strata + 0.07 * ledge;
    let c = mix3([92, 88, 86], [158, 142, 124], strata);
    c = mix3(c, [172, 168, 164], clamp01((tfbm(u, v, 6, 3, 17) - 0.55) * 4));
    const spk = hash2(i + 501, j + 777);
    const s = spk > 0.93 ? 34 : spk < 0.06 ? -34 : 0;
    const shade = 0.55 + 0.6 * clamp01(h * 1.25);
    return { h, c: [c[0] * shade + s, c[1] * shade + s, c[2] * shade + s] };
  });
  cache = { grass, scree, rock };
  return cache;
}

/** the forest / mountain terrain material */
export function makeTerrainMaterial(): THREE.MeshStandardMaterial {
  const tx = genLayers();
  const gt = makeGroundTextures(); // mossy soil + pine needles: the damp forest-moss layer
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: gt.albedo, normalMap: gt.normal, roughness: 1, metalness: 0, envMapIntensity: 0.5 });
  mat.customProgramCacheKey = () => 'terrain-splat4-v1';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.spGrass = { value: tx.grass.albedo }; sh.uniforms.spGrassN = { value: tx.grass.normal };
    sh.uniforms.spScree = { value: tx.scree.albedo }; sh.uniforms.spScreeN = { value: tx.scree.normal };
    sh.uniforms.spRock = { value: tx.rock.albedo }; sh.uniforms.spRockN = { value: tx.rock.normal };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aTer;\nvarying vec4 vTer;\nvarying vec3 vTpPos;\nvarying vec3 vTpNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTer = aTer;\nvTpPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTpNrm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>
        uniform sampler2D spGrass; uniform sampler2D spGrassN; uniform sampler2D spScree; uniform sampler2D spScreeN;
        uniform sampler2D spRock; uniform sampler2D spRockN;
        varying vec4 vTer; varying vec3 vTpPos; varying vec3 vTpNrm;`)
      .replace('#include <map_fragment>', `
        vec3 tpWN = normalize(vTpNrm);
        vec3 tpBW = pow(abs(tpWN), vec3(5.0));
        tpBW /= (tpBW.x + tpBW.y + tpBW.z + 1e-5);
        float slope = 1.0 - clamp(dot(tpWN, vec3(0.0, 1.0, 0.0)), 0.0, 1.0);
        float elev = vTpPos.y;
        vec2 gp = vTpPos.xz;
        vec4 aG = texture2D(spGrass, gp / 4.3);
        vec4 aM = texture2D(map, gp / 8.0);
        vec4 aS = texture2D(spScree, gp / 5.5);
        vec4 aR = texture2D(spRock, vTpPos.zy / 13.0) * tpBW.x + texture2D(spRock, gp / 13.0) * tpBW.y + texture2D(spRock, vTpPos.xy / 13.0) * tpBW.z;
        float macro = texture2D(spRock, gp / 97.0).a;
        float macro2 = texture2D(spGrass, gp / 61.0 + 0.4).a;
        float jitter = (macro - 0.5) * 0.16;

        float wRock = smoothstep(0.17, 0.36, slope + jitter * 0.7);
        wRock = max(wRock, smoothstep(78.0, 125.0, elev + jitter * 120.0) * smoothstep(0.04, 0.16, slope));
        wRock = max(wRock, vTer.x);
        float wScree = smoothstep(0.08, 0.17, slope + jitter * 0.5) * (1.0 - smoothstep(0.3, 0.42, slope)) * smoothstep(22.0, 55.0, elev);
        wScree = max(wScree, smoothstep(0.25, 1.4, vTer.w) * 0.95);                 // alluvial deposits
        wScree *= 1.0 - wRock * 0.6;
        float high = smoothstep(26.0, 52.0, elev + (macro2 - 0.5) * 40.0);
        float damp = smoothstep(0.3, 2.0, -vTer.w);                                  // eroded gullies hold water
        float open = (1.0 - wRock) * (1.0 - wScree * 0.8);
        float wGrass = open * clamp(high + smoothstep(0.55, 0.72, macro2) * 0.6, 0.0, 1.0) * (1.0 - damp * 0.8);
        float wMoss = open * clamp(1.0 - wGrass / max(open, 1e-3), 0.0, 1.0);

        vec4 w = vec4(wGrass, wMoss, wScree, wRock);
        vec4 hb = w * (vec4(aG.a, dot(aM.rgb, vec3(0.333)), aS.a, aR.a) + 0.35);
        hb = hb * hb; hb *= hb;
        w = hb / max(dot(hb, vec4(1.0)), 1e-6);

        vec3 cMoss = aM.rgb * mix(vec3(0.035, 0.085, 0.018), vec3(0.16, 0.14, 0.055), smoothstep(0.35, 0.68, macro2)) * 1.7;
        vec3 cGrass = aG.rgb * (0.8 + 0.45 * macro2);
        vec3 cRock = aR.rgb * mix(vec3(0.86, 0.9, 1.0), vec3(1.14, 1.02, 0.88), smoothstep(0.35, 0.65, 0.5 + 0.5 * sin(elev * 0.16 + macro * 7.0)));
        vec3 splat = cGrass * w.x + cMoss * w.y + aS.rgb * 0.85 * w.z + cRock * w.w;
        // baked crevice AO: terrain cavities (per vertex) x texture cracks
        float crev = mix(1.0, 0.45 + 0.55 * smoothstep(0.12, 0.55, aR.a), w.w) * mix(1.0, 0.65 + 0.35 * smoothstep(0.05, 0.4, aS.a), w.z);
        splat *= vTer.z * crev;
        // shoreline sand, road verges, dirt trails and river banks keep their painted biome tint
        vec3 painted = vColor.rgb * (0.45 + 0.8 * aM.rgb);
        diffuseColor.rgb = mix(splat, painted, vTer.y);
        float tpRockW = w.w * (1.0 - vTer.y);
      `)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = dot(w, vec4(0.92, 0.8, 0.95, 0.74 - 0.14 * aR.a));
        roughnessFactor = mix(roughnessFactor, 0.93, vTer.y) - 0.18 * damp * (1.0 - tpRockW);
      `)
      .replace('#include <normal_fragment_maps>', `
        {
          vec3 nG = texture2D(spGrassN, gp / 4.3).xyz * 2.0 - 1.0;
          vec3 nM = texture2D(normalMap, gp / 8.0).xyz * 2.0 - 1.0;
          vec3 nS = texture2D(spScreeN, gp / 5.5).xyz * 2.0 - 1.0;
          vec2 flatN = nG.xy * w.x + nM.xy * w.y + nS.xy * w.z;
          vec3 topN = normalize(tpWN + vec3(flatN.x, 0.0, flatN.y) * 0.9);
          vec3 tnx = texture2D(spRockN, vTpPos.zy / 13.0).xyz * 2.0 - 1.0;
          vec3 tny = texture2D(spRockN, gp / 13.0).xyz * 2.0 - 1.0;
          vec3 tnz = texture2D(spRockN, vTpPos.xy / 13.0).xyz * 2.0 - 1.0;
          vec3 bump = vec3(0.0, tnx.y, tnx.x) * tpBW.x + vec3(tny.x, 0.0, tny.y) * tpBW.y + vec3(tnz.x, tnz.y, 0.0) * tpBW.z;
          vec3 rockN = normalize(tpWN + bump * 1.15);
          vec3 wn = normalize(mix(topN, rockN, tpRockW));
          normal = normalize(mat3(viewMatrix) * wn);
        }
      `);
  };
  return applySSS(mat, { ...GRASS_SSS, mask: '(w.x + 0.45 * w.y) * (1.0 - vTer.y)' });
}
