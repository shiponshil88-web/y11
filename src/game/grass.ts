import { applySSS, GRASS_SSS } from './sss';
import * as THREE from 'three';
import { terrainH, naturalH, queryRoute, BULB, ISLAND } from './route';
import { dirtDist, mtnWeight, mtnRise, mtnRoadDist, PADS, DIRT_HW, MT_HW } from './offroad';
import { riverEdgeDist, onBridge } from './rivers';
import { vnoise, hash2 } from './noise';
import { treeView } from './trees';
import { mulberry32 } from './math';

/**
 * INSTANCED GRASS BLADES + WILD FERN / SHRUB TUFTS.
 *  - 3 `THREE.InstancedMesh`es (grass tufts of 6 tapered blades, 5-frond ferns, leafy shrubs) = 35 000+ instances, 150 000+ blades
 *  - streamed in cells around the camera (deterministic per cell, cached), so the density is high wherever the player actually is
 *  - strictly skips asphalt, dirt trails, the mountain road, the riverbed + bridge decks, steep rock and the bare summit
 *  - every vertex carries a root-to-tip colour gradient with baked root ambient occlusion; the per-instance colour adds meadow variation
 *  - a vertex-shader wind field (`onBeforeCompile`): travelling wave fronts, gusts and flutter, roots stay anchored; far blades shrink away
 */
const CELL = 15, RADIUS = 98, CAP = { grass: 28500, fern: 5200, shrub: 4300 };
const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };

type Kind = 'grass' | 'fern' | 'shrub';

/* ------------------------------------------------------------------ tuft geometries (unit height, root at the origin) */
class Builder {
  pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: number, r: number, g: number, b: number): number {
    const l = Math.hypot(nx, ny, nz) || 1;
    this.pos.push(x, y, z); this.nor.push(nx / l, ny / l, nz / l); this.col.push(r * c, g * c, b * c);
    return this.pos.length / 3 - 1;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}
/** root ambient occlusion: dark in the thatch, bright at the tip */
const ao = (t: number) => 0.2 + 0.8 * Math.pow(t, 0.75);

function grassTuft(): THREE.BufferGeometry {
  const b = new Builder(), r = mulberry32(2024);
  const N = 6;
  for (let k = 0; k < N; k++) {
    const a = r() * 6.283, r0 = 0.02 + r() * 0.15;
    const bx = Math.cos(a) * r0, bz = Math.sin(a) * r0;
    const ld = a + (r() - 0.5) * 0.9, lx = Math.cos(ld), lz = Math.sin(ld);
    const h = 0.62 + r() * 0.5, lean = 0.16 + r() * 0.34, w0 = 0.022 + r() * 0.014, tone = 0.84 + r() * 0.26;
    const wx = -lz, wz = lx;
    const pt = (t: number) => ({ x: bx + lx * lean * h * t * t, z: bz + lz * lean * h * t * t, y: h * (t - 0.1 * lean * t * t) });
    const rows = [0, 0.5];
    const ids: number[] = [];
    for (const t of rows) {
      const p = pt(t), w = w0 * (1 - t * 0.55);
      ids.push(b.vert(p.x - wx * w, p.y, p.z - wz * w, lx * 0.45, 1, lz * 0.45, ao(t) * tone, 0.34, 0.5, 0.2));
      ids.push(b.vert(p.x + wx * w, p.y, p.z + wz * w, lx * 0.45, 1, lz * 0.45, ao(t) * tone, 0.34, 0.5, 0.2));
    }
    const tp = pt(1);
    const tip = b.vert(tp.x, tp.y, tp.z, lx * 0.45, 1, lz * 0.45, 1.0 * tone, 0.9, 0.96, 0.62); // sun-bleached tip
    b.idx.push(ids[0], ids[1], ids[2], ids[1], ids[3], ids[2], ids[2], ids[3], tip);
  }
  return b.geo();
}
function fernTuft(): THREE.BufferGeometry {
  const b = new Builder(), r = mulberry32(777);
  const N = 5, TS = [0.12, 0.4, 0.68, 0.9], WS = [0.55, 1.0, 0.78, 0.38];
  for (let k = 0; k < N; k++) {
    const a = (k / N) * 6.283 + (r() - 0.5) * 0.6, dx = Math.cos(a), dz = Math.sin(a);
    const len = 0.85 + r() * 0.3, wmax = 0.17 + r() * 0.06, arch = 0.55 + r() * 0.35, tone = 0.86 + r() * 0.24;
    const wx = -dz, wz = dx;
    const pt = (t: number) => ({ x: dx * len * arch * t + dx * 0.03, z: dz * len * arch * t + dz * 0.03, y: 0.08 + len * (0.62 * t - 0.5 * t * t * arch) });
    const ids: number[] = [];
    TS.forEach((t, i) => {
      const p = pt(t), w = wmax * WS[i] * (i % 2 ? 1 : 0.8);
      const nx = -dx * 0.3, nz = -dz * 0.3;
      ids.push(b.vert(p.x - wx * w, p.y + 0.02 * t, p.z - wz * w, nx, 1, nz, ao(t) * tone, 0.2, 0.42, 0.15));
      ids.push(b.vert(p.x + wx * w, p.y + 0.02 * t, p.z + wz * w, nx, 1, nz, ao(t) * tone, 0.2, 0.42, 0.15));
    });
    const tp = pt(1), tip = b.vert(tp.x, tp.y, tp.z, -dx * 0.3, 1, -dz * 0.3, 0.95 * tone, 0.55, 0.85, 0.35);
    for (let i = 0; i < TS.length - 1; i++) { const q = i * 2; b.idx.push(ids[q], ids[q + 1], ids[q + 2], ids[q + 1], ids[q + 3], ids[q + 2]); }
    const q = (TS.length - 1) * 2; b.idx.push(ids[q], ids[q + 1], tip);
  }
  return b.geo();
}
function shrubTuft(): THREE.BufferGeometry {
  const b = new Builder(), r = mulberry32(31337);
  const N = 12;
  for (let k = 0; k < N; k++) {
    const ring = k < 7 ? 0 : 1, a = (k / (ring ? 5 : 7)) * 6.283 + r() * 0.8, dx = Math.cos(a), dz = Math.sin(a);
    const len = (ring ? 0.5 : 0.72) + r() * 0.22, wd = 0.17 + r() * 0.08, up = ring ? 0.9 : 0.55, tone = 0.8 + r() * 0.3;
    const wx = -dz, wz = dx, ox = dx * 0.05, oz = dz * 0.05;
    const base = b.vert(ox, 0.04 + (ring ? 0.12 : 0), oz, dx * 0.3, 1, dz * 0.3, 0.22 * tone, 0.2, 0.36, 0.12);
    const mx = ox + dx * len * 0.42 * (1 - up * 0.45), my = 0.04 + len * up * 0.5 + (ring ? 0.12 : 0), mz = oz + dz * len * 0.42 * (1 - up * 0.45);
    const L = b.vert(mx - wx * wd, my, mz - wz * wd, dx * 0.4, 1, dz * 0.4, 0.7 * tone, 0.22, 0.4, 0.13);
    const R = b.vert(mx + wx * wd, my, mz + wz * wd, dx * 0.4, 1, dz * 0.4, 0.7 * tone, 0.22, 0.4, 0.13);
    const tipx = ox + dx * len * 0.78 * (1 - up * 0.3), tipy = 0.04 + len * (up * 0.95 + 0.15) + (ring ? 0.12 : 0), tipz = oz + dz * len * 0.78 * (1 - up * 0.3);
    const tip = b.vert(tipx, Math.min(tipy, 1.05), tipz, dx * 0.3, 1, dz * 0.3, 1.0 * tone, 0.55, 0.78, 0.3);
    b.idx.push(base, L, R, L, tip, R);
  }
  return b.geo();
}

/* ------------------------------------------------------------------ material with the vertex wind-sway shader */
const U = { uTime: { value: 0 }, uFar: { value: RADIUS }, uWind: { value: 1 } };
function makeMat(emissive: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, emissive, emissiveIntensity: 0.35 });
  m.customProgramCacheKey = () => 'grass-wind-v1';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uFar = U.uFar; sh.uniforms.uWind = U.uWind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uFar; uniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          // instance root in world space: drives the wind phase so wave fronts roll coherently across whole meadows
          vec3 gp = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float tip = clamp(position.y, 0.0, 1.2);
          float w1 = sin(dot(gp.xz, vec2(0.052, 0.037)) + uTime * 1.35);
          float w2 = sin(dot(gp.xz, vec2(-0.13, 0.09)) + uTime * 2.3 + position.x * 2.0);
          float w3 = sin(uTime * 4.1 + gp.x * 0.7 + gp.z * 0.5 + position.z * 3.0);
          float gust = 0.55 + 0.45 * sin(dot(gp.xz, vec2(0.021, 0.016)) + uTime * 0.45);
          float sway = (w1 * 0.6 + w2 * 0.28 + w3 * 0.12) * gust;
          vec2 wd = vec2(0.86, 0.5);
          float bend = tip * tip * uWind;
          transformed.xz += wd * sway * bend * 0.34 + vec2(-wd.y, wd.x) * w2 * bend * 0.08;
          transformed.y -= abs(sway) * bend * 0.07;
          float gd = distance(gp.xz, cameraPosition.xz);
          transformed *= 1.0 - smoothstep(uFar * 0.74, uFar, gd);
        }`);
    // both faces of a blade are lit like the upward-facing one (no black backs)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n normal = normal * faceDirection;\n#endif');
  };
  return applySSS(m, GRASS_SSS);
}

/* ------------------------------------------------------------------ per-cell placement (cached) */
interface CellData { grass: Float32Array; fern: Float32Array; shrub: Float32Array } // 8 floats / instance: x y z sx sy r g b

const col = new THREE.Color();
export function genCell(cx: number, cz: number): CellData {
  const rng = mulberry32((hash2(cx, cz) * 4294967296) >>> 0);
  const out: Record<Kind, number[]> = { grass: [], fern: [], shrub: [] };
  const CAND = 400;
  for (let n = 0; n < CAND; n++) {
    const x = (cx + rng()) * CELL, z = (cz + rng()) * CELL;
    const r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng();
    if (x > ISLAND.xE - 40 || x < ISLAND.xW - 10) continue;
    if (naturalH(x, z) < 1.7) continue; // beach, mud and the sea
    const gy = terrainH(x, z);
    if (gy < 1.2 || gy > 82) continue;
    // ---- keep off asphalt, dirt trails, the mountain road and turnouts, bridge decks and the riverbed
    const q = queryRoute(x, z);
    const roadEdge = q ? q.d - q.hw : 1e9; // (queryRoute returns a shared object: read it now, terrainH below reuses it)
    if (roadEdge < 1.5) continue;
    if (Math.hypot(x - BULB.x, z - BULB.z) < BULB.r + 1.2) continue;
    const dd = dirtDist(x, z);
    if (dd < DIRT_HW + 0.55) continue;
    if (mtnWeight(x, z) > 0) {
      if (mtnRoadDist(x, z) < MT_HW + 0.9) continue;
      if (mtnRise(x, z) > 26) continue;
      let blocked = false;
      for (const p of PADS) if (p.paved && Math.hypot(x - p.x, z - p.z) < p.r + 1.2) { blocked = true; break; }
      if (blocked) continue;
    }
    const re = riverEdgeDist(x, z);
    if (re < 0.9 || onBridge(x, z)) continue;
    // ---- no grass on steep rock
    const sx = terrainH(x + 1.6, z) - gy, sz = terrainH(x, z + 1.6) - gy;
    const slope = Math.hypot(sx, sz) / 1.6;
    if (slope > 0.62) continue;
    // ---- density: open meadows and clearings are lush, deep forest floor and rocky ground are sparse
    const glade = vnoise(x / 70 + 3, z / 70 - 9), patch = vnoise(x / 11 + 8, z / 11 + 1);
    let dens = 0.16 + 0.84 * ss(0.14, 0.62, glade);
    dens *= 0.55 + 0.7 * patch;
    if (re < 9) dens += 0.55 * (1 - ss(0.9, 9, re)); // lush river banks
    if (roadEdge < 9) dens += 0.22 * (1 - ss(1.5, 9, roadEdge)); // road verge
    if (dd < DIRT_HW + 4.5) dens *= 0.35 + 0.65 * ss(DIRT_HW + 0.5, DIRT_HW + 4.5, dd); // trails fray into grass
    dens *= 1 - ss(0.38, 0.62, slope) * 0.8;
    dens *= 1 - ss(55, 82, gy) * 0.8;
    if (r1 > dens) continue;
    // ---- species: ferns + shrubs thrive in shade and by the water
    const damp = (1 - ss(0.18, 0.5, glade)) * 0.5 + (re < 10 ? 0.35 : 0);
    const kind: Kind = r2 < 0.1 + damp * 0.22 ? 'fern' : r2 < 0.18 + damp * 0.3 ? 'shrub' : 'grass';
    // ---- scale + colour
    const lush = Math.min(1, (re < 10 ? 0.6 : 0) + patch * 0.5);
    const dry = ss(30, 70, gy) * 0.7 + (1 - lush) * 0.2 * r3;
    const hscale = kind === 'grass' ? 0.4 + 0.58 * r3 + 0.2 * lush : kind === 'fern' ? 0.7 + 0.65 * r3 : 0.6 + 0.8 * r3;
    const wscale = (0.85 + 0.55 * r4) * (kind === 'grass' ? 1 : 1.1);
    if (kind === 'grass') col.setRGB(0.42, 0.74, 0.22).lerp(col.clone().setRGB(0.78, 0.7, 0.28), dry).lerp(col.clone().setRGB(0.16, 0.6, 0.3), lush * 0.35);
    else if (kind === 'fern') col.setRGB(0.26, 0.66, 0.2).lerp(col.clone().setRGB(0.12, 0.5, 0.26), r4);
    else col.setRGB(0.5, 0.66, 0.2).lerp(col.clone().setRGB(0.62, 0.34, 0.14), r4 > 0.86 ? 0.8 : 0.0).lerp(col.clone().setRGB(0.18, 0.48, 0.2), r3 * 0.4);
    const v = 0.86 + 0.28 * r4;
    out[kind].push(x, gy - 0.04, z, wscale, hscale, col.r * v, col.g * v, col.b * v);
  }
  return { grass: new Float32Array(out.grass), fern: new Float32Array(out.fern), shrub: new Float32Array(out.shrub) };
}

/* ------------------------------------------------------------------ system */
export interface Grass { update: (t: number) => void; count: () => { instances: number; blades: number } }

export function buildGrass(root: THREE.Group): Grass {
  const kinds: { k: Kind; geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; blades: number }[] = [
    { k: 'grass', geo: grassTuft(), mat: makeMat(0x0b1604), blades: 6 },
    { k: 'fern', geo: fernTuft(), mat: makeMat(0x06140a), blades: 5 },
    { k: 'shrub', geo: shrubTuft(), mat: makeMat(0x0c1405), blades: 12 },
  ];
  const meshes = kinds.map(({ k, geo, mat }) => {
    const m = new THREE.InstancedMesh(geo, mat, CAP[k]);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP[k] * 3), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 1;
    root.add(m);
    return m;
  });

  const cache = new Map<number, CellData>();
  const key = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
  let lastCx = NaN, lastCz = NaN, dirty = true, order: [number, number][] = [], total = { instances: 0, blades: 0 };
  const R = Math.ceil(RADIUS / CELL) + 1;

  function plan(cx: number, cz: number) {
    order = [];
    for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
      const d = Math.hypot(i, j) * CELL;
      if (d < RADIUS + CELL * 0.6) order.push([cx + i, cz + j]);
    }
    order.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cz) - Math.hypot(b[0] - cx, b[1] - cz));
  }
  function rebuild() {
    const n = [0, 0, 0];
    const arrs = meshes.map((m) => ({ mat: m.instanceMatrix.array as Float32Array, col: (m.instanceColor as THREE.InstancedBufferAttribute).array as Float32Array }));
    for (const [cx, cz] of order) {
      const c = cache.get(key(cx, cz));
      if (!c) continue;
      kinds.forEach(({ k }, ki) => {
        const src = c[k], dst = arrs[ki], cap = CAP[k];
        for (let o = 0; o < src.length && n[ki] < cap; o += 8) {
          const i = n[ki]++, m = i * 16;
          dst.mat[m] = src[o + 3]; dst.mat[m + 1] = 0; dst.mat[m + 2] = 0; dst.mat[m + 3] = 0;
          dst.mat[m + 4] = 0; dst.mat[m + 5] = src[o + 4]; dst.mat[m + 6] = 0; dst.mat[m + 7] = 0;
          dst.mat[m + 8] = 0; dst.mat[m + 9] = 0; dst.mat[m + 10] = src[o + 3]; dst.mat[m + 11] = 0;
          dst.mat[m + 12] = src[o]; dst.mat[m + 13] = src[o + 1]; dst.mat[m + 14] = src[o + 2]; dst.mat[m + 15] = 1;
          dst.col[i * 3] = src[o + 5]; dst.col[i * 3 + 1] = src[o + 6]; dst.col[i * 3 + 2] = src[o + 7];
        }
      });
    }
    let inst = 0, bl = 0;
    meshes.forEach((m, ki) => {
      m.count = n[ki]; m.instanceMatrix.needsUpdate = true; (m.instanceColor as THREE.InstancedBufferAttribute).needsUpdate = true;
      inst += n[ki]; bl += n[ki] * kinds[ki].blades;
    });
    total = { instances: inst, blades: bl };
  }

  return {
    count: () => total,
    update(t: number) {
      U.uTime.value = t % 3600;
      const on = treeView.x < ISLAND.xE + 30 && treeView.x > ISLAND.xW - 30;
      for (const m of meshes) m.visible = on;
      if (!on) return;
      const cx = Math.floor(treeView.x / CELL), cz = Math.floor(treeView.z / CELL);
      if (cx !== lastCx || cz !== lastCz) { lastCx = cx; lastCz = cz; plan(cx, cz); dirty = true; }
      // stream in missing cells on a ~6 ms/frame budget (14 ms while the first ring is still empty) (nearest first)
      const t0 = performance.now();
      let made = 0;
      for (const [x, z] of order) {
        const k = key(x, z);
        if (cache.has(k)) continue;
        cache.set(k, genCell(x, z)); made++; dirty = true;
        if (performance.now() - t0 > (cache.size < 70 ? 14 : 6) && made >= 1) break;
      }
      if (cache.size > 900) for (const k of [...cache.keys()]) { if (cache.size <= 640) break; if (!order.some(([x, z]) => key(x, z) === k)) cache.delete(k); }
      if (dirty) { rebuild(); dirty = made > 0; }
    },
  };
}
