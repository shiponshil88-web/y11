import { applySSS, LEAF_SSS } from './sss';
import * as THREE from 'three';
import { mulberry32, makeCanvas } from './math';

/**
 * PROCEDURAL FRACTAL TREES (no cones, no spheres)
 *
 *  - broadleaf : lush forest tree - flared trunk, recursive trunk -> limb -> branch -> twig tapering bark, leaf-sprig clusters
 *  - pine      : high-altitude mountain pine - straight leader, whorls of drooping limbs that fork into needle twigs
 *  - mangrove  : coastal mangrove - short crooked trunk, wide crown and RECURSIVE ARCHED PROP ROOTS (+ pneumatophores)
 *
 * Every species is generated once per (variant, LOD) into two template geometries (bark + foliage) and drawn with THREE.InstancedMesh:
 *  - bark   : vertex-coloured, root ambient occlusion baked into the vertex colours
 *  - foliage: alpha-masked leaf textures (alphaTest 0.5, DoubleSide), crown AO baked into vertex colours, soft outward normals
 *  - per-instance colour variation (instanceColor) and a cheap vertex wind sway (bending grows with height, leaves flutter)
 *  - 3 distance LODs, re-binned a few times per second from the camera position (no per-frame CPU cost)
 */
export type Species = 'broadleaf' | 'pine' | 'mangrove';
export const SPECIES: Species[] = ['broadleaf', 'pine', 'mangrove'];

export interface TreeSpot { x: number; y: number; z: number; s: number; w: number; yaw: number; tint: number; species: Species }

/** written by the engine every frame (camera world position) */
export const treeView = { x: 1e9, z: 1e9 };
const windU = { value: 0 };

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
type V3 = THREE.Vector3;
type Rng = () => number;

/* ------------------------------------------------------------------ geometry accumulator */
class Acc {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; idx: number[] = [];
  get n() { return this.pos.length / 3; }
  v(p: V3, n: V3, r: number, g: number, b: number, u = 0, w = 0) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(r, g, b); this.uv.push(u, w);
    return this.n - 1;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/* ------------------------------------------------------------------ bark limb: tapered tube along a curved path */
interface LimbOpt { sides: number; c0: THREE.Color; c1: THREE.Color; ridge?: number }
function limb(a: Acc, path: V3[], radii: number[], o: LimbOpt, rng: Rng, aoH = 1.7) {
  const K = path.length, S = o.sides;
  const T: V3[] = [], N: V3[] = [], B: V3[] = [];
  for (let k = 0; k < K; k++) T.push(path[Math.min(K - 1, k + 1)].clone().sub(path[Math.max(0, k - 1)]).normalize());
  let n = (Math.abs(T[0].y) < 0.95 ? UP : V(1, 0, 0)).clone().cross(T[0]).normalize();
  for (let k = 0; k < K; k++) {
    if (k) { n = n.clone().sub(T[k].clone().multiplyScalar(n.dot(T[k]))).normalize(); }
    N.push(n); B.push(T[k].clone().cross(n));
  }
  const base = a.n, col = new THREE.Color(), ph = rng() * 6.28, rid = o.ridge ?? 0;
  for (let k = 0; k < K; k++) {
    const t = K > 1 ? k / (K - 1) : 0;
    col.copy(o.c0).lerp(o.c1, t);
    for (let s = 0; s < S; s++) {
      const th = (s / S) * Math.PI * 2, c = Math.cos(th), si = Math.sin(th);
      const dir = N[k].clone().multiplyScalar(c).addScaledVector(B[k], si);
      const rm = 1 + rid * Math.sin(th * 3 + ph + k * 0.9);
      const p = path[k].clone().addScaledVector(dir, radii[k] * rm);
      // baked root ambient occlusion: bark is dark and damp where it meets the ground, brighter up the stem + crevice noise
      const ao = (0.5 + 0.5 * ss(-0.2, aoH, p.y)) * (0.88 + 0.2 * Math.sin(th * 5 + k * 1.7 + ph) * 0.5 + 0.06 * rng());
      a.v(p, dir, col.r * ao, col.g * ao, col.b * ao);
    }
  }
  for (let k = 0; k < K - 1; k++)
    for (let s = 0; s < S; s++) {
      const s1 = (s + 1) % S, i0 = base + k * S + s, i1 = base + k * S + s1, i2 = base + (k + 1) * S + s, i3 = base + (k + 1) * S + s1;
      a.idx.push(i0, i1, i2, i1, i3, i2);
    }
}

/** a gently wandering curve (growth direction bends: random wobble, phototropism `up`, drooping `droop`) */
function curve(start: V3, dir: V3, len: number, segs: number, wob: number, rng: Rng, up = 0, droop = 0): V3[] {
  const pts = [start.clone()], d = dir.clone().normalize(), p = start.clone(), step = len / segs;
  for (let i = 0; i < segs; i++) {
    d.x += (rng() - 0.5) * wob; d.y += (rng() - 0.5) * wob + up * 0.25 - droop * 0.28; d.z += (rng() - 0.5) * wob;
    d.normalize();
    p.addScaledVector(d, step);
    pts.push(p.clone());
  }
  return pts;
}
const endDir = (p: V3[]) => p[p.length - 1].clone().sub(p[p.length - 2]).normalize();
function pointAt(p: V3[], t: number): { pos: V3; dir: V3; k: number; f: number } {
  const x = Math.min(p.length - 1.0001, Math.max(0, t * (p.length - 1))), k = Math.floor(x), f = x - k;
  return { pos: p[k].clone().lerp(p[k + 1], f), dir: p[k + 1].clone().sub(p[k]).normalize(), k, f };
}
function branchDir(parent: V3, ang: number, az: number): V3 {
  const u = (Math.abs(parent.y) < 0.95 ? UP : V(1, 0, 0)).clone().cross(parent).normalize(), v = parent.clone().cross(u);
  return parent.clone().multiplyScalar(Math.cos(ang)).addScaledVector(u, Math.sin(ang) * Math.cos(az)).addScaledVector(v, Math.sin(ang) * Math.sin(az)).normalize();
}
const radiiLine = (n: number, r0: number, r1: number) => Array.from({ length: n }, (_, i) => r0 + (r1 - r0) * (n > 1 ? i / (n - 1) : 0));

/* ------------------------------------------------------------------ foliage clusters (leaf sprigs: crossed alpha-masked cards) */
interface Cluster { p: V3; d: V3; size: number; col: THREE.Color }
interface FoliageStyle { quads: number; aspect: number; horiz: boolean; light: number }

function emitFoliage(L: Acc, list: Cluster[], st: FoliageStyle, rng: Rng) {
  if (!list.length) return;
  const ctr = V();
  for (const c of list) ctr.add(c.p);
  ctr.multiplyScalar(1 / list.length);
  let R = 0.01;
  for (const c of list) R = Math.max(R, c.p.distanceTo(ctr));
  const col = new THREE.Color();
  for (const c of list) {
    const d = c.d.clone().normalize();
    const v0 = d.clone().cross(UP);
    if (v0.lengthSq() < 1e-4) v0.set(1, 0, 0);
    v0.normalize();
    const out = c.p.clone().addScaledVector(d, c.size * 0.5).sub(ctr);
    const rim = Math.min(1, out.length() / R);
    out.normalize();
    // baked crown AO: the inside / underside of the canopy is darker, sun-facing outer shell brighter
    const ao = (0.52 + 0.48 * ss(0.15, 1.0, rim)) * (0.8 + 0.2 * ss(0.5, 4.5, c.p.y)) * (0.92 + 0.16 * Math.max(0, out.y)) * st.light;
    col.copy(c.col).multiplyScalar(ao * (0.9 + 0.2 * rng()));
    const roll0 = st.horiz ? 0 : rng() * Math.PI;
    for (let q = 0; q < st.quads; q++) {
      const roll = roll0 + (q * Math.PI) / st.quads;
      const v = v0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(d.clone().cross(v0), Math.sin(roll));
      const nc = d.clone().cross(v);
      if (nc.dot(out) < 0) nc.negate();
      const n = out.clone().multiplyScalar(0.8).addScaledVector(nc, 0.2).normalize(); // soft, volumetric shading
      const i0 = L.n, hw = c.size * 0.5 * st.aspect;
      for (const iu of [0, 1]) for (const iv of [-1, 1]) {
        const p = c.p.clone().addScaledVector(d, iu * c.size).addScaledVector(v, iv * hw);
        L.v(p, n, col.r, col.g, col.b, iu, (iv + 1) / 2);
      }
      L.idx.push(i0, i0 + 1, i0 + 2, i0 + 2, i0 + 1, i0 + 3);
    }
  }
}

/* ------------------------------------------------------------------ LOD parameter sets */
interface Lod { id: 0 | 1 | 2 }
const P = (lod: Lod, a: number, b: number, c: number) => [a, b, c][lod.id];

const BARK = { dark: new THREE.Color('#2e2018'), mid: new THREE.Color('#4a3524'), light: new THREE.Color('#6b5240'), pine: new THREE.Color('#4a3020'), pineTop: new THREE.Color('#7a4f35'), mang: new THREE.Color('#4b3226'), mangRoot: new THREE.Color('#5d3d2c') };

/* ------------------------------------------------------------------ broadleaf */
function genBroadleaf(bark: Acc, leaf: Acc, rng: Rng, lod: Lod, variant: number) {
  const H = 3.4 + rng() * 1.2 + variant * 0.5, clusters: Cluster[] = [];
  const palette = ['#3c7a2b', '#4a8a30', '#58953a', '#6aa23c', '#2f6e2e'].map((c) => new THREE.Color(c));
  const lean = V((rng() - 0.5) * 0.22, 1, (rng() - 0.5) * 0.22).normalize();
  const tSegs = P(lod, 4, 3, 2);
  const trunk = curve(V(0, -0.3, 0), lean, H + 0.3, tSegs, 0.16, rng, 0.1);
  const r0 = 0.34 + rng() * 0.08;
  const tr = radiiLine(trunk.length, r0, 0.14);
  tr[0] *= 1.35; if (tr.length > 2) tr[1] *= 1.12; // root flare
  limb(bark, trunk, tr, { sides: P(lod, 9, 6, 5), c0: BARK.dark, c1: BARK.mid, ridge: 0.08 }, rng);
  if (lod.id === 0) // buttress roots
    for (let i = 0; i < 4; i++) {
      const az = (i / 4) * 6.28 + rng();
      const d = V(Math.cos(az), -0.45, Math.sin(az)).normalize();
      const rp = curve(V(Math.cos(az) * 0.2, 0.55, Math.sin(az) * 0.2), d, 1.1 + rng() * 0.5, 2, 0.1, rng);
      limb(bark, rp, [0.13, 0.09, 0.04], { sides: 4, c0: BARK.dark, c1: BARK.dark }, rng);
    }
  const maxD = P(lod, 3, 2, 1);
  const addLeafAt = (pos: V3, dir: V3, size: number) => clusters.push({ p: pos.clone(), d: dir.clone(), size, col: palette[Math.floor(rng() * palette.length)] });

  const grow = (start: V3, dir: V3, len: number, rad: number, depth: number) => {
    const segs = depth === 1 ? P(lod, 3, 2, 2) : 2;
    const path = curve(start, dir, len, segs, 0.34, rng, 0.35 - depth * 0.07, 0.05 + depth * 0.12);
    const sides = depth === 1 ? P(lod, 6, 5, 4) : depth === 2 ? P(lod, 5, 4, 3) : 3;
    const rEnd = rad * 0.5;
    if (depth >= 3 && lod.id === 0) path.splice(2); // twig: a single segment
    limb(bark, path, radiiLine(path.length, rad, rEnd), { sides, c0: BARK.mid, c1: BARK.light }, rng);
    const end = path[path.length - 1], ed = endDir(path);
    if (depth < maxD) {
      const nChild = depth === 1 ? 2 : 2;
      for (let i = 0; i < nChild; i++) {
        const pa = pointAt(path, 0.4 + 0.5 * ((i + 0.5) / nChild));
        const cd = branchDir(pa.dir, 0.55 + rng() * 0.6, i * 2.4 + rng() * 2 + depth);
        cd.y += 0.12; cd.normalize();
        grow(pa.pos, cd, len * (0.5 + 0.17 * rng()), rad * (0.55 - 0.05 * rng()), depth + 1);
      }
      grow(end, branchDir(ed, 0.28, rng() * 6), len * 0.66, rEnd * 0.95, depth + 1);
    } else {
      const big = P(lod, 2.5, 3.4, 4.6);
      addLeafAt(pointAt(path, 0.55).pos, ed, big * (0.85 + 0.4 * rng()));
      if (lod.id < 2) addLeafAt(pointAt(path, 0.95).pos, branchDir(ed, 0.7, rng() * 6), big * 0.85);
      if (lod.id === 0) addLeafAt(pointAt(path, 0.3).pos, branchDir(ed, 1.25, rng() * 6), big * 0.75);
    }
  };
  const nPrim = P(lod, 6, 5, 4) + (variant ? 1 : 0);
  for (let i = 0; i < nPrim; i++) {
    const t = 0.5 + 0.5 * (i / nPrim), pa = pointAt(trunk, t);
    const dir = branchDir(pa.dir, 0.72 + rng() * 0.45, i * 2.4 + rng());
    grow(pa.pos, dir, 3.1 + rng() * 1.5, 0.17 * (1.05 - 0.4 * t) + 0.03, 1);
  }
  grow(trunk[trunk.length - 1], branchDir(endDir(trunk), 0.2, rng() * 6), 3.0, 0.1, 1);
  emitFoliage(leaf, clusters, { quads: 2, aspect: 0.95, horiz: false, light: 1.18 }, rng);
}

/* ------------------------------------------------------------------ mountain pine */
function genPine(bark: Acc, leaf: Acc, rng: Rng, lod: Lod, variant: number) {
  const H = 9.8 + rng() * 1.6 + variant * 0.8, clusters: Cluster[] = [];
  const palette = ['#1c4a2a', '#235633', '#2b6338', '#1a4126', '#31703c'].map((c) => new THREE.Color(c));
  const trunk = curve(V(0, -0.3, 0), V((rng() - 0.5) * 0.06, 1, (rng() - 0.5) * 0.06), H, P(lod, 4, 3, 2), 0.05, rng, 0.2);
  const r0 = 0.36 + rng() * 0.06;
  const tr = radiiLine(trunk.length, r0, 0.05); tr[0] *= 1.3;
  limb(bark, trunk, tr, { sides: P(lod, 8, 6, 5), c0: BARK.pine, c1: BARK.pineTop, ridge: 0.09 }, rng, 2.2);
  const y0 = 1.9, y1 = H * 0.97;
  const nWh = P(lod, 10, 7, 4), nBr = P(lod, 4, 3, 3);
  const needle = P(lod, 3.0, 4.0, 6.0);
  for (let w = 0; w < nWh; w++) {
    const f = w / Math.max(1, nWh - 1), y = y0 + (y1 - y0) * f;
    const pa = pointAt(trunk, (y + 0.3) / (H + 0.3));
    const maxL = 3.3 * Math.pow(1 - f, 0.85) + 0.55;
    const rot = rng() * 6.28;
    for (let b = 0; b < nBr; b++) {
      const az = rot + (b / nBr) * 6.28 + (rng() - 0.5) * 0.5;
      const d = V(Math.cos(az), -0.38 + 0.55 * f + (rng() - 0.5) * 0.18, Math.sin(az)).normalize(); // droops low, lifts toward the crown
      const len = maxL * (0.78 + 0.3 * rng());
      const path = curve(pa.pos, d, len, P(lod, 2, 1, 1), 0.18, rng, 0.35 * f, 0.18);
      limb(bark, path, radiiLine(path.length, 0.075 * (1 - 0.6 * f) + 0.025, 0.02), { sides: P(lod, 4, 3, 3), c0: BARK.pine, c1: BARK.pineTop }, rng, 2.4);
      const ed = endDir(path);
      const pick = () => palette[Math.floor(rng() * palette.length)];
      // needle spray anchored part-way along the limb and reaching just past its tip
      clusters.push({ p: pointAt(path, 0.4).pos, d: ed, size: lod.id === 0 ? len * 0.52 + 0.9 : len * 0.62 + 1.2, col: pick() });
      if (lod.id === 0) // fractal step: two side twigs, each ending in a needle spray
        for (const sd of [-1, 1]) {
          const q = pointAt(path, 0.55 + 0.1 * sd);
          const td = branchDir(q.dir, 0.95, sd > 0 ? 0 : Math.PI);
          td.y -= 0.12; td.normalize();
          const tp = curve(q.pos, td, len * 0.4, 1, 0.1, rng, 0, 0.2);
          limb(bark, tp, [0.022, 0.01], { sides: 3, c0: BARK.pine, c1: BARK.pineTop }, rng, 2.4);
          clusters.push({ p: tp[0].clone().lerp(tp[1], 0.3), d: endDir(tp), size: needle * 0.62 + len * 0.15, col: pick() });
        }
      if (lod.id === 1) clusters.push({ p: pointAt(path, 0.6).pos, d: branchDir(ed, 0.9, rng() * 6), size: len * 0.45 + 0.9, col: pick() });
    }
  }
  clusters.push({ p: trunk[trunk.length - 1].clone().addScaledVector(UP, -1.1), d: UP.clone(), size: needle * 1.2, col: palette[2] });
  emitFoliage(leaf, clusters, { quads: 2, aspect: 0.8, horiz: true, light: 1.25 }, rng);
}

/* ------------------------------------------------------------------ coastal mangrove with recursive arched prop roots */
function genMangrove(bark: Acc, leaf: Acc, rng: Rng, lod: Lod, variant: number) {
  const clusters: Cluster[] = [];
  const palette = ['#2f6c3a', '#3a7a3c', '#2a6240', '#468542'].map((c) => new THREE.Color(c));
  const H = 2.7 + rng() * 0.8 + variant * 0.3;
  const lean = V((rng() - 0.5) * 0.5, 1, (rng() - 0.5) * 0.5).normalize();
  const trunk = curve(V(0, 0.3, 0), lean, H, P(lod, 3, 2, 2), 0.3, rng, 0.05);
  limb(bark, trunk, radiiLine(trunk.length, 0.27, 0.13), { sides: P(lod, 8, 6, 5), c0: BARK.mang, c1: BARK.mang, ridge: 0.07 }, rng, 1.4);

  // recursive arched prop roots: arch up and out of the stem, bend down, bury their tips in the mud; each forks again (fractal)
  const root = (start: V3, az: number, reach: number, rad: number, depth: number) => {
    const n = P(lod, depth === 0 ? 6 : depth === 1 ? 4 : 3, 4, 3);
    const hx = Math.cos(az), hz = Math.sin(az), path: V3[] = [];
    const arch = 0.35 + reach * 0.22 + rng() * 0.3, yEnd = -0.4;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const y = start.y * (1 - t) + yEnd * t + arch * 4 * t * (1 - t) * (depth === 0 ? 1 : 0.7);
      const wob = (rng() - 0.5) * 0.12 * reach;
      path.push(V(start.x + hx * reach * Math.pow(t, 0.9) + wob, y, start.z + hz * reach * Math.pow(t, 0.9) + wob));
    }
    limb(bark, path, radiiLine(path.length, rad, rad * 0.35), { sides: P(lod, depth === 0 ? 5 : 4, 4, 3), c0: BARK.mangRoot, c1: BARK.dark }, rng, 1.0);
    if (depth < P(lod, 2, 1, 0))
      for (let i = 0; i < (depth === 0 ? 2 : 1); i++) {
        const pa = pointAt(path, 0.34 + 0.2 * i + rng() * 0.1);
        root(pa.pos, az + (i ? 1 : -1) * (0.7 + rng() * 0.5), reach * (0.5 + 0.2 * rng()), rad * 0.55, depth + 1);
      }
  };
  const nRoots = P(lod, 6, 5, 4);
  for (let i = 0; i < nRoots; i++) {
    const az = (i / nRoots) * 6.28 + rng() * 0.6, pa = pointAt(trunk, 0.1 + 0.35 * rng());
    root(V(pa.pos.x + Math.cos(az) * 0.15, pa.pos.y + 0.25 + rng() * 0.9, pa.pos.z + Math.sin(az) * 0.15), az, 1.5 + rng() * 1.2, 0.085, 0);
  }
  if (lod.id === 0) // pneumatophores: breathing roots poking out of the mud
    for (let i = 0; i < 12; i++) {
      const a = rng() * 6.28, r = 0.7 + rng() * 2.4, hh = 0.25 + rng() * 0.35;
      const base = V(Math.cos(a) * r, -0.3, Math.sin(a) * r);
      limb(bark, [base, base.clone().add(V((rng() - 0.5) * 0.06, hh, (rng() - 0.5) * 0.06))], [0.03, 0.012], { sides: 3, c0: BARK.dark, c1: BARK.mangRoot }, rng, 0.9);
    }

  // crown: wide, dense, shallow
  const maxD = P(lod, 2, 1, 1);
  const addLeafAt = (pos: V3, dir: V3, size: number) => clusters.push({ p: pos.clone(), d: dir.clone(), size, col: palette[Math.floor(rng() * palette.length)] });
  const grow = (start: V3, dir: V3, len: number, rad: number, depth: number) => {
    const path = curve(start, dir, len, depth === 1 ? P(lod, 3, 2, 2) : 2, 0.4, rng, 0.12, 0.12);
    limb(bark, path, radiiLine(path.length, rad, rad * 0.5), { sides: depth === 1 ? P(lod, 5, 4, 3) : 3, c0: BARK.mang, c1: BARK.mid }, rng, 1.4);
    const end = path[path.length - 1], ed = endDir(path);
    if (depth < maxD) {
      for (let i = 0; i < 2; i++) {
        const pa = pointAt(path, 0.45 + 0.4 * i);
        grow(pa.pos, branchDir(pa.dir, 0.6 + rng() * 0.5, rng() * 6), len * 0.62, rad * 0.55, depth + 1);
      }
      grow(end, branchDir(ed, 0.3, rng() * 6), len * 0.6, rad * 0.45, depth + 1);
    } else {
      const big = P(lod, 2.3, 3.1, 4.2);
      addLeafAt(pointAt(path, 0.55).pos, ed, big * (0.85 + 0.4 * rng()));
      if (lod.id < 2) addLeafAt(pointAt(path, 0.95).pos, branchDir(ed, 0.8, rng() * 6), big * 0.8);
      if (lod.id <= 1) addLeafAt(pointAt(path, 0.3).pos, branchDir(ed, 1.2, rng() * 6), big * 0.7);
    }
  };
  const top = trunk[trunk.length - 1];
  const nL = P(lod, 5, 4, 3);
  for (let i = 0; i < nL; i++) {
    const pa = pointAt(trunk, 0.55 + 0.45 * (i / nL));
    grow(pa.pos, branchDir(pa.dir, 1.0 + rng() * 0.4, i * 2.4 + rng()), 2.2 + rng() * 1.1, 0.1, 1);
  }
  grow(top, branchDir(endDir(trunk), 0.3, rng() * 6), 1.8, 0.09, 1);
  emitFoliage(leaf, clusters, { quads: 2, aspect: 1.0, horiz: false, light: 1.2 }, rng);
}

/* ------------------------------------------------------------------ far LOD crown: a few oversized sprig cards around the trunk top */
function genFarCrown(leaf: Acc, rng: Rng, species: Species) {
  const cl: Cluster[] = [];
  if (species === 'pine') {
    const pal = ['#1c4a2a', '#235633', '#2b6338'].map((c) => new THREE.Color(c));
    for (let t = 0; t < 4; t++) for (let i = 0; i < 4; i++) {
      const f = t / 3, az = (i / 4) * 6.28 + t * 0.9 + rng() * 0.4, len = 3.0 * (1 - f * 0.8) + 0.5;
      const y = 2.6 + f * 7.2, d = V(Math.cos(az), -0.2 + f * 0.4, Math.sin(az)).normalize();
      cl.push({ p: V(0, y, 0), d, size: len * 1.25 + 1.4, col: pal[(t + i) % 3] });
    }
    emitFoliage(leaf, cl, { quads: 2, aspect: 0.85, horiz: true, light: 1.25 }, rng);
  } else {
    const mg = species === 'mangrove';
    const pal = (mg ? ['#2f6c3a', '#3a7a3c', '#468542'] : ['#3c7a2b', '#4a8a30', '#58953a']).map((c) => new THREE.Color(c));
    const H = mg ? 3.2 : 4.6, R = mg ? 3.3 : 4.2;
    for (let i = 0; i < (mg ? 12 : 16); i++) {
      const az = (i / 9) * 6.28 + rng(), r = R * (0.25 + 0.75 * rng()), y = H + (rng() - 0.2) * R * 0.75;
      const p = V(Math.cos(az) * r * 0.45, y, Math.sin(az) * r * 0.45);
      cl.push({ p, d: V(Math.cos(az), 0.25 + rng() * 0.5, Math.sin(az)).normalize(), size: R * 1.05, col: pal[i % 3] });
    }
    emitFoliage(leaf, cl, { quads: 2, aspect: 1.0, horiz: false, light: 1.18 }, rng);
  }
}

/* ------------------------------------------------------------------ template cache */
interface Template { bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry }
const templates = new Map<string, Template>();
function template(sp: Species, variant: number, lodId: 0 | 1 | 2): Template {
  const key = `${sp}:${variant}:${lodId}`;
  let t = templates.get(key);
  if (t) return t;
  const rng = mulberry32(90210 + SPECIES.indexOf(sp) * 1013 + variant * 77 + lodId * 5);
  const bark = new Acc(), leaf = new Acc(), lod: Lod = { id: lodId };
  if (lodId === 2) {
    // trunk + a handful of big cards
    if (sp === 'pine') genPineTrunkOnly(bark, rng);
    else if (sp === 'mangrove') genMangrove(bark, new Acc(), rng, lod, variant);
    else genBroadleaf(bark, new Acc(), rng, lod, variant);
    genFarCrown(leaf, rng, sp);
  } else if (sp === 'broadleaf') genBroadleaf(bark, leaf, rng, lod, variant);
  else if (sp === 'pine') genPine(bark, leaf, rng, lod, variant);
  else genMangrove(bark, leaf, rng, lod, variant);
  t = { bark: bark.geo(), leaf: leaf.geo() };
  templates.set(key, t);
  return t;
}
function genPineTrunkOnly(bark: Acc, rng: Rng) {
  const H = 10.4;
  const trunk = curve(V(0, -0.3, 0), V(0, 1, 0), H, 2, 0.04, rng, 0.2);
  limb(bark, trunk, radiiLine(trunk.length, 0.4, 0.05), { sides: 5, c0: BARK.pine, c1: BARK.pineTop }, rng, 2.2);
}

/* ------------------------------------------------------------------ alpha-masked leaf textures */
const leafTex = new Map<Species, THREE.DataTexture>();
function leafTexture(sp: Species): THREE.DataTexture {
  let t = leafTex.get(sp);
  if (t) return t;
  const W = 256, H = 128, c = makeCanvas(W, H), g = c.getContext('2d')!, r = mulberry32(555 + SPECIES.indexOf(sp) * 31);
  g.clearRect(0, 0, W, H);
  g.lineCap = 'round';
  const shade = (v: number) => `rgb(${Math.round(v)},${Math.round(v)},${Math.round(v)})`;
  const leaf = (x: number, y: number, ang: number, len: number, wid: number, sh: number, round = 1) => {
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = shade(sh);
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.35, -wid * round, len, 0); g.quadraticCurveTo(len * 0.35, wid * round, 0, 0); g.fill();
    g.strokeStyle = shade(sh - 55); g.lineWidth = 1.3; g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.9, 0); g.stroke();
    g.restore();
  };
  g.strokeStyle = shade(120); g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W - 18, H / 2); g.stroke();
  if (sp === 'pine') {
    for (let i = 0; i < 130; i++) {
      const x = 4 + r() * (W - 34), side = r() < 0.5 ? -1 : 1, ang = side * (0.3 + r() * 0.95);
      const len = (22 + r() * 40) * (1 - (x / W) * 0.45);
      g.strokeStyle = shade(190 + r() * 62); g.lineWidth = 2 + r() * 0.9;
      g.beginPath(); g.moveTo(x, H / 2 + (r() - 0.5) * 2); g.lineTo(x + Math.cos(ang) * len, H / 2 + Math.sin(ang) * len); g.stroke();
    }
  } else if (sp === 'broadleaf') {
    for (let i = 0; i < 10; i++) {
      const x = 12 + i * ((W - 80) / 9), side = i % 2 ? -1 : 1;
      leaf(x, H / 2, side * (0.62 + r() * 0.4), 56 + r() * 20, 17 + r() * 6, 205 + r() * 48);
    }
    leaf(W - 66, H / 2, 0, 62, 18, 238);
  } else {
    for (let i = 0; i < 6; i++) {
      const x = 14 + i * ((W - 96) / 5), side = i % 2 ? -1 : 1;
      leaf(x, H / 2, side * (0.55 + r() * 0.35), 70 + r() * 14, 24 + r() * 5, 215 + r() * 40, 1.25);
    }
    leaf(W - 80, H / 2, 0, 74, 25, 245, 1.25);
  }
  const img = g.getImageData(0, 0, W, H), d = new Uint8Array(img.data.buffer.slice(0));
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 10) { d[i] = d[i + 1] = d[i + 2] = 215; } // no dark fringes when mip-mapped
  t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  leafTex.set(sp, t);
  return t;
}

/* ------------------------------------------------------------------ materials (shared wind sway, per-instance colour) */
const SWAY_VERT = (flutter: boolean) => `
  #include <begin_vertex>
  {
    float swH = max(position.y, 0.0);
    #ifdef USE_INSTANCING
      vec3 swI = instanceMatrix[3].xyz;
    #else
      vec3 swI = vec3(0.0);
    #endif
    float swPh = swI.x * 0.11 + swI.z * 0.07;
    float swG = sin(uWind * 1.25 + swPh) * 0.6 + sin(uWind * 2.1 + swPh * 1.7 + position.y * 0.2) * 0.4;
    float swK = swH * swH * 0.0012;
    transformed.x += swG * swK;
    transformed.z += swG * swK * 0.55;
    ${flutter ? 'transformed += vec3(sin(uWind * 4.3 + position.x * 3.1 + position.z * 2.3 + swPh), 0.0, cos(uWind * 3.7 + position.z * 3.3 + position.y * 2.1 + swPh)) * (0.012 + swH * 0.004);' : ''}
  }
`;
const mats = new Map<Species, { bark: THREE.MeshStandardMaterial; leaf: THREE.MeshStandardMaterial }>();
function materials(sp: Species) {
  let m = mats.get(sp);
  if (m) return m;
  const bark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
  bark.customProgramCacheKey = () => 'tree-bark-sway';
  bark.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', SWAY_VERT(false));
  };
  const leaf = new THREE.MeshStandardMaterial({
    map: leafTexture(sp), vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: sp === 'mangrove' ? 0.5 : 0.78, metalness: 0,
  });
  leaf.customProgramCacheKey = () => 'tree-leaf-sway';
  leaf.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', SWAY_VERT(true));
    // the baked outward normals are valid on both faces: undo the automatic back-face flip
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n normal *= faceDirection;\n#endif');
  };
  applySSS(leaf, LEAF_SSS);
  m = { bark, leaf };
  mats.set(sp, m);
  return m;
}

/* ------------------------------------------------------------------ instanced field with distance LODs */
const LOD_D = [58, 170, 450];
const LOD_CAP = [480, 2200, 1e9];
const VARIANTS = 2;

interface Pool { bark: THREE.InstancedMesh; leaf: THREE.InstancedMesh; n: number; cap: number; mat: Float32Array; col: Float32Array; matA: THREE.InstancedBufferAttribute; colA: THREE.InstancedBufferAttribute }

const systems = new Set<TreeSystem>();
/** call once per frame (engine -> city.nature.update); rebinning only happens when the camera moved / every ~2 s */
export function updateTrees(time: number) {
  windU.value = time % 3600;
  for (const s of systems) s.update(treeView.x, treeView.z, time);
}

export class TreeSystem {
  readonly count: number;
  private readonly mats: Float32Array;
  private readonly cols: Float32Array;
  private readonly kind: Uint8Array;
  private readonly px: Float32Array;
  private readonly pz: Float32Array;
  private readonly pools: (Pool | null)[][] = [];
  private readonly group = new THREE.Group();
  private lx = 1e9; private lz = 1e9; private lt = -1e9;

  constructor(parent: THREE.Object3D, spots: TreeSpot[]) {
    const N = this.count = spots.length;
    this.mats = new Float32Array(N * 16); this.cols = new Float32Array(N * 3); this.kind = new Uint8Array(N);
    this.px = new Float32Array(N); this.pz = new Float32Array(N);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    const per = new Array(SPECIES.length * VARIANTS).fill(0), perSp = new Array(SPECIES.length).fill(0);
    spots.forEach((t, i) => {
      const sp = SPECIES.indexOf(t.species), v = (Math.floor(t.tint * 977) + i) % VARIANTS;
      this.kind[i] = sp * VARIANTS + v; per[sp * VARIANTS + v]++; perSp[sp]++;
      q.setFromEuler(e.set(((t.tint * 13.7) % 1 - 0.5) * 0.06, t.yaw, ((t.tint * 31.3) % 1 - 0.5) * 0.06));
      mt.compose(p.set(t.x, t.y, t.z), q, sc.set(t.s * t.w, t.s * (0.95 + 0.2 * t.tint), t.s * t.w));
      mt.toArray(this.mats, i * 16);
      const m = 0.82 + 0.38 * t.tint, a = (t.yaw * 7.1) % 1, b = (t.yaw * 3.7) % 1;
      this.cols[i * 3] = m * (0.9 + 0.2 * a); this.cols[i * 3 + 1] = m; this.cols[i * 3 + 2] = m * (0.88 + 0.2 * b);
      this.px[i] = t.x; this.pz[i] = t.z;
    });
    for (let k = 0; k < SPECIES.length * VARIANTS; k++) {
      const sp = Math.floor(k / VARIANTS), v = k % VARIANTS;
      const row: (Pool | null)[] = [];
      for (let l = 0; l < 3; l++) {
        if (l === 2 && v > 0) { row.push(this.pools[sp * VARIANTS][2]); continue; } // far LOD is shared by both variants
        const cnt = l === 2 ? perSp[sp] : per[k];
        row.push(cnt ? this.makePool(SPECIES[sp], v, l as 0 | 1 | 2, Math.min(cnt, LOD_CAP[l])) : null);
      }
      this.pools.push(row);
    }
    parent.add(this.group);
    systems.add(this);
  }

  private makePool(sp: Species, variant: number, lod: 0 | 1 | 2, cap: number): Pool {
    const tpl = template(sp, variant, lod), m = materials(sp);
    const bark = new THREE.InstancedMesh(tpl.bark, m.bark, cap), leaf = new THREE.InstancedMesh(tpl.leaf, m.leaf, cap);
    const matA = bark.instanceMatrix, colA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    colA.setUsage(THREE.DynamicDrawUsage); matA.setUsage(THREE.DynamicDrawUsage);
    leaf.instanceMatrix = matA; bark.instanceColor = colA; leaf.instanceColor = colA;
    for (const o of [bark, leaf]) {
      o.frustumCulled = false; o.count = 0;
      o.castShadow = lod === 0; o.receiveShadow = lod < 2;
      this.group.add(o);
    }
    return { bark, leaf, n: 0, cap, mat: matA.array as Float32Array, col: colA.array as Float32Array, matA, colA };
  }

  update(vx: number, vz: number, time: number) {
    if (Math.hypot(vx - this.lx, vz - this.lz) < 8 && time - this.lt < 2) return;
    this.lx = vx; this.lz = vz; this.lt = time;
    const pools = this.pools, N = this.count, kind = this.kind, mats = this.mats, cols = this.cols;
    for (const row of pools) for (const p of row) if (p) p.n = 0;
    const d0 = LOD_D[0] * LOD_D[0], d1 = LOD_D[1] * LOD_D[1], d2 = LOD_D[2] * LOD_D[2];
    for (let i = 0; i < N; i++) {
      const dx = this.px[i] - vx, dz = this.pz[i] - vz, d = dx * dx + dz * dz;
      if (d > d2) continue;
      let lod = d < d0 ? 0 : d < d1 ? 1 : 2;
      let pool: Pool | null = null;
      for (; lod < 3; lod++) {
        const pl: Pool | null = pools[kind[i]][lod];
        if (pl && pl.n < pl.cap) { pool = pl; break; }
      }
      if (!pool) continue;
      const o = pool.n++, a = o * 16, b = i * 16;
      for (let k = 0; k < 16; k++) pool.mat[a + k] = mats[b + k];
      pool.col[o * 3] = cols[i * 3]; pool.col[o * 3 + 1] = cols[i * 3 + 1]; pool.col[o * 3 + 2] = cols[i * 3 + 2];
    }
    const done = new Set<Pool>();
    for (const row of pools) for (const p of row) {
      if (!p || done.has(p)) continue;
      done.add(p);
      p.bark.count = p.leaf.count = p.n;
      p.matA.clearUpdateRanges(); p.colA.clearUpdateRanges();
      if (p.n) { p.matA.addUpdateRange(0, p.n * 16); p.colA.addUpdateRange(0, p.n * 3); }
      p.matA.needsUpdate = true; p.colA.needsUpdate = true;
    }
  }

  dispose() {
    systems.delete(this);
    this.group.removeFromParent();
  }
}
